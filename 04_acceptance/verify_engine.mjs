#!/usr/bin/env node
/**
 * EmberTactics Deterministic Engine Acceptance Verifier (ClawHunt Order #15393)
 *
 * Directly imports the pure TypeScript engine (`03_reference_solution/src/engine/index.ts`)
 * via Node's native TypeScript execution (Node >= 22.18) with ZERO browser dependencies.
 * Verifies REQ-01..REQ-10, REQ-12..REQ-17, and REQ-24.
 *
 * Usage:
 *   node 04_acceptance/verify_engine.mjs [--project <dir>] [--out <report_dir>]
 *
 * `--project` grades any implementation of 01_prompt/engine_api_contract.md
 * (default: 03_reference_solution).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exitOnBadArgs, parseArgs } from './args.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const { values: options, error: argError } = parseArgs({ project: 'path', out: 'path' });
const outDir = options.out ?? path.join(__dirname, 'eval_artifacts');
const reportFile = path.join(outDir, 'engine_report.json');
// Bad arguments, a crash or an endless loop must not leave an older PASS behind.
fs.rmSync(reportFile, { force: true });
exitOnBadArgs(argError);

const referenceDir = path.join(repoRoot, '03_reference_solution');
const projectDir = options.project ?? referenceDir;
/** Only the reference has to match the exact numbers printed in its own documents. */
const isReference = path.relative(referenceDir, projectDir) === '';
const engineDir = path.join(projectDir, 'src', 'engine');
const starterDataDir = path.join(repoRoot, '02_starter_project', 'data');

let E = {};
let importError = null;
try {
  E = await import(pathToFileURL(path.join(engineDir, 'index.ts')).href);
} catch (err) {
  importError = `Cannot import ${path.join(engineDir, 'index.ts')}: ${err instanceof Error ? err.message : String(err)}`;
}

const results = [];

function check(id, reqId, title, fn) {
  const t0 = performance.now();
  try {
    if (importError) throw new Error(importError);
    const detail = fn();
    results.push({ id, reqId, title, passed: true, durationMs: Number((performance.now() - t0).toFixed(2)), detail });
  } catch (err) {
    results.push({
      id,
      reqId,
      title,
      passed: false,
      durationMs: Number((performance.now() - t0).toFixed(2)),
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/** JSON with sorted object keys: equal content compares equal whatever the property order. */
function canon(value) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v,
  );
}

const clone = (value) => JSON.parse(JSON.stringify(value));

/** Passes turns until `unitId` acts; a battle that ends or stalls first fails the check. */
function passUntil(state, unitId, limit = 200) {
  for (let i = 0; state.activeId !== unitId; i++) {
    assert(i < limit && state.outcome === 'ongoing', `${unitId} never got a turn (outcome ${state.outcome})`);
    const res = E.applyCommand(state, { t: 'end', unitId: state.activeId });
    assert(res.ok, `end turn rejected: ${res.error}`);
  }
}

/** The published damage formula, worked out here so that the engine is not its own judge. */
function damageByRule(atk, multiplier, power, resist, def) {
  const raw = atk * power * multiplier * resist;
  return raw <= 0 ? 0 : Math.max(1, Math.round(raw) - def);
}

/** First seed from `from` on that the project's own AI wins: another random stream or AI may lose a given one. */
function winningBattle(encounter, from) {
  for (let seed = from; seed < from + 30; seed++) {
    const battle = E.autoBattle(E.createBattle(encounter, seed));
    if (battle.outcome === 'victory') return { seed, battle };
  }
  throw new Error(`no victory in Encounter ${encounter} on seeds ${from}..${from + 29}`);
}

// ── REQ-01: Starter JSON parity with pure engine content tables ──────────────
check('engine_01_data_parity', 'REQ-01', 'Starter JSON datasets match engine constants & 3 encounters', () => {
  // The data files are the answer key; a project built in place of the starter must not have edited them
  const { files } = JSON.parse(fs.readFileSync(path.join(__dirname, 'manifest_fingerprint.json'), 'utf8'));
  for (const name of ['classes.json', 'encounters.json']) {
    const text = fs.readFileSync(path.join(starterDataDir, name), 'utf8').replace(/\r\n/g, '\n');
    const actual = crypto.createHash('sha256').update(text).digest('hex');
    assertEq(actual, files[`02_starter_project/data/${name}`]?.sha256, `${name} is the delivered file`);
  }
  const classesJson = JSON.parse(fs.readFileSync(path.join(starterDataDir, 'classes.json'), 'utf8'));
  const encountersJson = JSON.parse(fs.readFileSync(path.join(starterDataDir, 'encounters.json'), 'utf8'));
  assertEq(canon(classesJson.heroes), canon(E.HERO_CLASSES), 'HERO_CLASSES parity');
  assertEq(canon(classesJson.enemies), canon(E.ENEMY_TYPES), 'ENEMY_TYPES parity');
  assertEq(canon(classesJson.skills), canon(E.SKILLS), 'SKILLS parity');
  assertEq(canon(classesJson.bossPhase2), canon(E.BOSS_PHASE2), 'BOSS_PHASE2 parity');
  assertEq(canon(classesJson.statuses), canon(E.STATUS_DEFS), 'STATUS_DEFS parity');
  assertEq(classesJson.constants.burnDotRatio, E.BURN_DOT_RATIO, 'BURN_DOT_RATIO parity');
  assertEq(classesJson.constants.steamAccuracyPenalty, E.STEAM_ACCURACY_PENALTY, 'STEAM_ACCURACY_PENALTY parity');
  assertEq(classesJson.constants.electrifyRadius, E.ELECTRIFY_RADIUS, 'ELECTRIFY_RADIUS parity');
  assertEq(classesJson.constants.electrifyPower, E.ELECTRIFY_POWER, 'ELECTRIFY_POWER parity');
  assertEq(classesJson.constants.bossPhaseThreshold, E.BOSS_PHASE_THRESHOLD, 'BOSS_PHASE_THRESHOLD parity');
  assertEq(classesJson.constants.ticksPerRound, E.TICKS_PER_ROUND, 'TICKS_PER_ROUND parity');
  assertEq(canon(classesJson.constants.surfaceDuration), canon(E.SURFACE_DURATION), 'SURFACE_DURATION parity');
  assertEq(canon(encountersJson.encounters), canon(E.ENCOUNTERS), 'ENCOUNTERS parity');
  assertEq(Object.keys(encountersJson.terrainLegend || {}).sort().join(','), '#,,,.,b,o,r,w', 'terrainLegend keys parity');
  assertEq(encountersJson.encounters.length, 3, 'encounter count');
  return {
    heroes: Object.keys(E.HERO_CLASSES).length,
    enemies: Object.keys(E.ENEMY_TYPES).length,
    skills: Object.keys(E.SKILLS).length,
    encounters: E.ENCOUNTERS.length,
  };
});

// ── REQ-02: Hex axial coordinates & pixel rounding ───────────────────────────
check('engine_02_hex_axial', 'REQ-02', 'Hex axial math, odd-r conversion, rings & pixel round-trip', () => {
  for (let row = 0; row < 9; row++) {
    for (let col = 0; col < 13; col++) {
      const ax = E.offsetToAxial(col, row);
      const back = E.axialToOffset(ax);
      assertEq(back.col, col, `col round-trip (${col},${row})`);
      assertEq(back.row, row, `row round-trip (${col},${row})`);
      const px = E.hexToPixel(ax, 36);
      const h2 = E.pixelToHex(px.x + 1.5, px.y - 1.2, 36);
      assert(E.hexEquals(ax, h2), `pixelToHex round-trip failed for (${col},${row})`);
    }
  }
  // Any pixel belongs to the hex whose centre is nearest, also close to an edge
  let pixels = 0;
  for (let x = -30; x <= 830; x += 7.3) {
    for (let y = -30; y <= 460; y += 6.1) {
      const h = E.pixelToHex(x, y, 36);
      const away = (c) => Math.hypot(E.hexToPixel(c, 36).x - x, E.hexToPixel(c, 36).y - y);
      assert(E.hexNeighbors(h).every((n) => away(h) <= away(n) + 1e-6), `pixel ${x.toFixed(1)},${y.toFixed(1)} falls into the wrong hex`);
      pixels++;
    }
  }
  assertEq(E.hexNeighbors({ q: 0, r: 0 }).length, 6, 'neighbor count');
  assertEq(E.hexesWithin({ q: 2, r: 3 }, 1).length, 7, 'radius-1 hex count');
  assertEq(E.hexesWithin({ q: 2, r: 3 }, 2).length, 19, 'radius-2 hex count');
  assertEq(E.hexRing({ q: 0, r: 0 }, 2).length, 12, 'ring-2 hex count');
  assertEq(E.hexDistance({ q: 0, r: 0 }, { q: 2, r: -1 }), 2, 'axial distance');
  return { tilesVerified: 13 * 9, pixelsVerified: pixels, radius1: 7, radius2: 19, ring2: 12 };
});

// ── REQ-03: Hex A* pathfinding with terrain costs & unit blocking ────────────
check('engine_03_astar_terrain', 'REQ-03', 'Hex A* honors plain/brush/rubble/water/wall costs and unit blocking', () => {
  const customEnc = {
    id: 'test-astar',
    index: 99,
    name: 'AStar Test',
    nameZh: '寻路测试',
    intro: '',
    map: [
      '.......',
      '..#r#..',
      '..b.w..',
      '.......',
    ],
    heroes: [{ type: 'ironclad', col: 1, row: 2 }],
    enemies: [{ type: 'ash_grunt', col: 3, row: 2 }],
    victory: 'rout',
    turnLimit: 10,
  };
  const st = E.createBattle(customEnc, 7);
  const hero = E.getUnit(st, 'ironclad');
  const enemy = E.getUnit(st, 'ash_grunt-1');

  // Every terrain glyph in encounters.json must cost exactly what the data file says
  const terrain = JSON.parse(fs.readFileSync(path.join(starterDataDir, 'encounters.json'), 'utf8'));
  const terrainCosts = {};
  for (const [glyph, def] of Object.entries(terrain.terrainLegend)) {
    const lane = E.createBattle(
      { ...customEnc, map: [`.${glyph}..`], heroes: [{ type: 'ranger', col: 0, row: 0 }], enemies: [{ type: 'ash_grunt', col: 3, row: 0 }] },
      1,
    );
    const at = E.offsetToAxial(1, 0);
    const tile = lane.tiles[E.hexKey(at)];
    assertEq(tile.base, def.base, `terrain '${glyph}' base`);
    assertEq(tile.surface, def.surface, `terrain '${glyph}' surface`);
    const base = terrain.baseMoveCost[def.base];
    const expected = base === null ? null : base + (def.surface === 'water' ? terrain.baseMoveCost.waterSurfaceExtra : 0);
    const found = E.findPath(lane, E.getUnit(lane, 'ranger'), at, { moverId: 'ranger' });
    assertEq(found ? found.cost : null, expected, `terrain '${glyph}' move cost`);
    assertEq(E.reachableTiles(lane, E.getUnit(lane, 'ranger'), 4).get(E.hexKey(at))?.cost ?? null, expected, `terrain '${glyph}' Dijkstra cost`);
    terrainCosts[glyph] = expected;
  }

  // Cannot enter wall or enemy tile
  assertEq(E.findPath(st, hero, E.offsetToAxial(2, 1), { moverId: hero.id }), null, 'wall must be impassable');
  assertEq(E.findPath(st, hero, enemy, { moverId: hero.id }), null, 'occupied tile must be blocked');

  // Moving into brush (col 2, row 2) costs 2; continuing to rubble/water verifies additive costs
  const intoBrush = E.findPath(st, hero, E.offsetToAxial(2, 2), { moverId: hero.id });
  assert(intoBrush && intoBrush.cost === 2, `brush cost should be 2, got ${intoBrush?.cost}`);

  // Route around enemy (3,2) to water tile (4,2): must not step on (3,2), water costs 2 (1 plain + 1 water)
  const toWater = E.findPath(st, hero, E.offsetToAxial(4, 2), { moverId: hero.id });
  assert(toWater !== null, 'path to water should exist around enemy');
  assert(!toWater.path.some((h) => E.hexEquals(h, enemy)), 'A* path must avoid occupied enemy hex');

  // Direct brush + water = 2 + 2 = 4 > Ironclad move(3) -> unreachable by Ironclad, reachable by Ranger(4)
  const enc2 = {
    ...customEnc,
    map: ['.#..', '.bw.', '.#..'],
    heroes: [
      { type: 'ironclad', col: 0, row: 1 },
      { type: 'ranger', col: 0, row: 0 },
    ],
    enemies: [{ type: 'ash_grunt', col: 3, row: 1 }],
  };
  const st2 = E.createBattle(enc2, 11);
  const ic = E.getUnit(st2, 'ironclad');
  const reachIc = E.reachableTiles(st2, ic, E.effectiveMove(ic));
  const waterKey = E.hexKey(E.offsetToAxial(2, 1));
  assert(!reachIc.has(waterKey), 'brush(2)+water(2)=4 must exceed ironclad move(3)');
  const pathIc = E.findPath(st2, ic, E.offsetToAxial(2, 1), { moverId: ic.id });
  assertEq(pathIc?.cost, 4, 'brush + water path cost');

  // A* and Dijkstra must agree on every tile of the three real maps
  let tilesCompared = 0;
  for (const enc of [1, 2, 3]) {
    const battle = E.createBattle(enc, 1);
    for (const unit of battle.units) {
      const budget = E.effectiveMove(unit);
      const reach = E.reachableTiles(battle, unit, budget);
      for (const key of Object.keys(battle.tiles)) {
        if (key === E.hexKey(unit)) continue;
        const route = E.findPath(battle, unit, E.parseHexKey(key), { moverId: unit.id, maxCost: budget });
        assertEq(reach.get(key)?.cost ?? null, route ? route.cost : null, `enc ${enc} ${unit.id} -> ${key} cost`);
        tilesCompared++;
      }
    }
  }

  // Deterministic repeatability across repeated calls
  const pA = E.findPath(st, hero, E.offsetToAxial(6, 2), { moverId: hero.id });
  const pB = E.findPath(st, hero, E.offsetToAxial(6, 2), { moverId: hero.id });
  assertEq(JSON.stringify(pA), JSON.stringify(pB), 'A* determinism');
  return { terrainCosts, tilesCompared, brushCost: intoBrush.cost, brushPlusWaterCost: pathIc.cost, detourCost: toWater.cost };
});

// ── REQ-04: ATB speed timeline & turn gauge costs ────────────────────────────
check('engine_04_atb_timeline', 'REQ-04', 'ATB opening order, tie-breaking, predictTimeline & 100/80/60 gauge costs', () => {
  const st = E.createBattle(1, 15393);
  const pred = E.predictTimeline(st, 6);
  assertEq(pred[0], 'ranger', 'predictTimeline[0] Ranger (SPD 13 @ T8)');
  assertEq(pred[1], 'pyromancer', 'predictTimeline[1] Pyromancer (SPD 11 @ T10)');
  assertEq(pred[2], 'cinder_archer-1', 'predictTimeline[2] Cinder Archer (SPD 10 @ T10)');
  assertEq(pred[3], 'ironclad', 'predictTimeline[3] Ironclad (SPD 9 @ T12)');
  assertEq(pred[4], 'ash_grunt-1', 'predictTimeline[4] Ash Grunt 1 (SPD 8 @ T13)');
  assertEq(pred[5], 'ash_grunt-2', 'predictTimeline[5] Ash Grunt 2 (SPD 8 @ T13)');

  const firstFive = [];
  for (let i = 0; i < 5; i++) {
    const u = E.getUnit(st, st.activeId);
    firstFive.push({ id: u.id, clock: st.clock, gauge: u.gauge });
    // End turn without moving or acting (costs 60 gauge -> Ranger laps Ash Grunt at T13!)
    const r = E.applyCommand(st, { t: 'end', unitId: u.id });
    assert(r.ok, 'end turn ok');
  }
  assertEq(firstFive[0].id, 'ranger', '1st actor Ranger (SPD 13 @ T8)');
  assertEq(firstFive[0].clock, 8, 'Ranger ready at tick 8');
  assertEq(firstFive[1].id, 'pyromancer', '2nd actor Pyromancer (SPD 11 @ T10)');
  assertEq(firstFive[1].clock, 10, 'Pyromancer ready at tick 10');
  assertEq(firstFive[2].id, 'cinder_archer-1', '3rd actor Cinder Archer (SPD 10 @ T10)');
  assertEq(firstFive[2].clock, 10, 'Cinder Archer ready at tick 10');
  assertEq(firstFive[3].id, 'ironclad', '4th actor Ironclad (SPD 9 @ T12)');
  assertEq(firstFive[4].id, 'ranger', '5th actor after 60-gauge pass is Ranger again at T13 (109 > 104)');
  assertEq(firstFive[4].clock, 13, 'Ranger wait-refund second turn at tick 13');

  // Verify 60 / 80 / 100 gauge deductions
  const sPass = E.createBattle(1, 1);
  const r0 = E.getUnit(sPass, 'ranger');
  const gBefore = r0.gauge; // 104
  E.applyCommand(sPass, { t: 'end', unitId: 'ranger' });
  // After ranger ends at T8, clock advances +2 to T10 (Pyromancer), so ranger gains +2*13 = 26 -> 104 - 60 + 26 = 70
  assertEq(r0.gauge, gBefore - 60 + 2 * r0.speed, 'pass turn deducts 60 gauge');

  const sMove = E.createBattle(1, 1);
  const r1 = E.getUnit(sMove, 'ranger');
  const reach = [...E.reachableTiles(sMove, r1, E.effectiveMove(r1)).keys()].find((k) => k !== E.hexKey(r1));
  E.applyCommand(sMove, { t: 'move', unitId: 'ranger', to: E.parseHexKey(reach) });
  E.applyCommand(sMove, { t: 'end', unitId: 'ranger' });
  assertEq(r1.gauge, gBefore - 80 + 2 * r1.speed, 'move-only turn deducts 80 gauge');

  const sAct = E.createBattle(1, 1);
  const r2 = E.getUnit(sAct, 'ranger');
  E.applyCommand(sAct, { t: 'skill', unitId: 'ranger', skillId: 'tailwind', target: { q: r2.q, r: r2.r } });
  E.applyCommand(sAct, { t: 'end', unitId: 'ranger' });
  // Ranger now has Haste (+3 SPD -> 16), clock advances +2 -> +32
  assertEq(r2.gauge, gBefore - 100 + 2 * E.effectiveSpeed(r2), 'acted turn deducts 100 gauge');

  // Nobody acts after the battle
  const over = E.autoBattle(E.createBattle(1, 1));
  assert(over.outcome !== 'ongoing', 'auto battle finishes');
  assertEq(E.predictTimeline(over, 8).length, 0, 'timeline is empty after the battle');

  return { openingOrder: firstFive.map((x) => `${x.id}@T${x.clock}`), predicted6: pred };
});

// ── REQ-05 & REQ-06: 3 Hero classes, skills, turn structure & cooldowns ──────
check('engine_05_06_classes_cooldowns', 'REQ-05', '3 hero classes, 12 skills, turn auto-end & cooldown enforcement', () => {
  assertEq(Object.keys(E.HERO_CLASSES).sort().join(','), 'ironclad,pyromancer,ranger', '3 hero classes');
  for (const h of Object.values(E.HERO_CLASSES)) {
    assertEq(h.skills.length, 4, `${h.id} has 4 skills`);
    for (const sid of h.skills) assert(Boolean(E.SKILLS[sid]), `skill ${sid} defined`);
  }
  const st = E.createBattle(1, 5);
  const ranger = E.getUnit(st, 'ranger');
  // Cast oil_flask (CD 2)
  const oilTarget = E.offsetToAxial(5, 4);
  const rSkill = E.applyCommand(st, { t: 'skill', unitId: 'ranger', skillId: 'oil_flask', target: oilTarget });
  assert(rSkill.ok, 'oil_flask succeeds');
  assertEq(ranger.cooldowns.oil_flask, 2, 'oil_flask enters CD 2');
  assertEq(st.activeId, 'ranger', 'turn stays on ranger until move or end');
  // Move triggers auto-end (both moved & acted)
  const step = E.offsetToAxial(3, 5);
  const rMove = E.applyCommand(st, { t: 'move', unitId: 'ranger', to: step });
  assert(rMove.ok, 'move after skill succeeds');
  assert(st.activeId !== 'ranger', 'turn auto-ends once both moved and acted');

  // Advance until ranger's next turn -> CD decrements 2 -> 1 and skill must still be blocked
  passUntil(st, 'ranger');
  assertEq(ranger.cooldowns.oil_flask, 1, 'CD decrements at start of unit next turn');
  const blocked = E.applyCommand(st, { t: 'skill', unitId: 'ranger', skillId: 'oil_flask', target: oilTarget });
  assert(!blocked.ok && E.canUseSkill(st, ranger, 'oil_flask', oilTarget) !== null, 'skill on CD must be rejected');

  // End ranger's turn and advance to the following ranger turn -> CD 1 -> 0 -> usable
  E.applyCommand(st, { t: 'end', unitId: 'ranger' });
  passUntil(st, 'ranger');
  assertEq(ranger.cooldowns.oil_flask ?? 0, 0, 'CD reaches 0 on 2nd subsequent turn');
  assertEq(E.canUseSkill(st, ranger, 'oil_flask', oilTarget), null, 'oil_flask usable again');

  // One move and one skill per turn
  const twice = E.createBattle(1, 5);
  assert(E.applyCommand(twice, { t: 'move', unitId: 'ranger', to: step }).ok, 'first move ok');
  const afterMove = JSON.stringify(twice);
  assert(!E.applyCommand(twice, { t: 'move', unitId: 'ranger', to: E.offsetToAxial(4, 5) }).ok, 'second move in one turn rejected');
  assertEq(JSON.stringify(twice), afterMove, 'second move leaves state byte-identical');
  const acted = E.createBattle(1, 5);
  const self = E.getUnit(acted, 'ranger');
  const boost = { t: 'skill', unitId: 'ranger', skillId: 'tailwind', target: { q: self.q, r: self.r } };
  assertEq(E.canUseSkill(acted, self, 'tailwind', boost.target), null, 'Tailwind usable before acting');
  assert(E.applyCommand(acted, { t: 'skill', unitId: 'ranger', skillId: 'oil_flask', target: oilTarget }).ok, 'first skill ok');
  const afterCast = JSON.stringify(acted);
  assert(!E.applyCommand(acted, boost).ok, 'second skill in one turn rejected');
  assertEq(JSON.stringify(acted), afterCast, 'second skill leaves state byte-identical');

  // Every skill in the data file: usable at its range, refused one hex further and on the wrong side, and all its effects land
  const skillsVerified = [];
  const casters = [
    ...Object.values(E.HERO_CLASSES).map((c) => [c, 'hero', c.skills]),
    ...Object.values(E.ENEMY_TYPES).map((c) => [c, 'enemy', c.skills]),
    [E.ENEMY_TYPES.ember_lord, 'enemy', E.BOSS_PHASE2.skills],
  ];
  // Damaging hero skills are tried on two targets that resist the elements differently, one of them immune to lightning
  const victims = (team, sk) => (team === 'enemy' ? ['ironclad'] : sk.power > 0 ? ['bog_brute', 'tide_wisp'] : ['bog_brute']);
  const trials = casters.flatMap(([cls, team, skills]) => skills.flatMap((sid) => victims(team, E.SKILLS[sid]).map((victim) => ({ cls, team, skills, sid, victim }))));
  for (const { cls, team, skills, sid, victim } of trials) {
    {
      const sk = E.SKILLS[sid];
      const helps = sk.target === 'ally' || (sk.target === 'self' && sk.power === 0);
      const mate = cls.id === 'ranger' ? 'ironclad' : 'ranger';
      /** An open lane with the caster at one end and the recipient `gap` hexes away. */
      const stage = (gap, seed) => {
        const near = { type: helps ? mate : victim, col: gap, row: 0 };
        const far = { type: 'ash_grunt', col: 12, row: 0 };
        const caster = { type: cls.id, col: 0, row: 0 };
        const s = E.createBattle(
          {
            id: 'test-lane', index: 94, name: 'Lane', nameZh: '直道', intro: '', map: ['.............'], victory: 'rout', turnLimit: 40,
            heroes: team === 'hero' ? (helps ? [caster, near] : [caster]) : [near],
            enemies: team === 'hero' ? (helps ? [far] : [near]) : [caster],
          },
          seed,
        );
        const casterId = team === 'hero' ? cls.id : `${cls.id}-1`;
        passUntil(s, casterId);
        // The boss casts its second set of skills in its second form
        Object.assign(E.getUnit(s, casterId), { skills: [...skills], phase: skills === E.BOSS_PHASE2.skills ? 2 : 1 });
        return { s, caster: E.getUnit(s, casterId), other: s.units.find((u) => u.id !== casterId && u.type === near.type) };
      };
      const gap = sk.target === 'self' ? sk.radius : sk.range;
      const cast = (x) => ({ t: 'skill', unitId: x.caster.id, skillId: sid, target: sk.target === 'self' ? { q: x.caster.q, r: x.caster.r } : { q: x.other.q, r: x.other.r } });
      const beyond = stage(gap + 1, 1);
      if (sk.target !== 'self') {
        assert(E.canUseSkill(beyond.s, beyond.caster, sid, cast(beyond).target) !== null, `${sid} must not reach ${gap + 1} hexes`);
        const untouched = JSON.stringify(beyond.s);
        assert(!E.applyCommand(beyond.s, cast(beyond)).ok, `${sid} at ${gap + 1} hexes rejected`);
        assertEq(JSON.stringify(beyond.s), untouched, `${sid} out of range leaves state byte-identical`);
      } else {
        const { hp } = beyond.other;
        assert(E.canUseSkill(beyond.s, beyond.caster, sid, { q: beyond.other.q, r: beyond.other.r }) !== null, `${sid} must be cast on oneself`);
        assert(E.applyCommand(beyond.s, cast(beyond)).ok, `${sid} ok`);
        assertEq(`${beyond.other.shield} ${beyond.other.hp}`, `0 ${hp}`, `${sid} stops at radius ${sk.radius}`);
      }
      // The same cast with the recipient on the other side
      if (sk.target === 'ally' || sk.target === 'enemy') {
        const wrong = stage(gap, 1);
        wrong.other.team = wrong.other.team === 'hero' ? 'enemy' : 'hero';
        const untouched = JSON.stringify(wrong.s);
        assert(E.canUseSkill(wrong.s, wrong.caster, sid, cast(wrong).target) !== null, `${sid} must refuse ${sk.target === 'ally' ? 'an enemy' : 'an ally'}`);
        assert(!E.applyCommand(wrong.s, cast(wrong)).ok, `${sid} on the wrong side rejected`);
        assertEq(JSON.stringify(wrong.s), untouched, `${sid} on the wrong side leaves state byte-identical`);
      }
      let landed = null;
      for (let seed = 1; seed <= 60 && !landed; seed++) {
        const x = stage(gap, seed);
        if (helps) x.other.hp -= 50;
        for (const id of sk.cleanse ?? []) E.applyStatus(x.s, x.other, { id, stacks: 1, turns: 2 }, []);
        assertEq(E.canUseSkill(x.s, x.caster, sid, cast(x).target), null, `${sid} reaches ${gap} hexes`);
        const hpBefore = x.other.hp;
        const target = E.HERO_CLASSES[x.other.type] ?? E.ENEMY_TYPES[x.other.type];
        const expected = damageByRule(cls.atk, 1, sk.power, target.resist?.[sk.element] ?? 1, target.def);
        const res = E.applyCommand(x.s, cast(x));
        assert(res.ok, `${sid} ok: ${res.error}`);
        if (!res.events.some((e) => e.type === 'miss')) landed = { ...x, lost: hpBefore - x.other.hp, expected };
      }
      assert(landed, `${sid} never hit in 60 battles`);
      const { s, caster, other, lost, expected } = landed;
      assertEq(lost, helps ? -(sk.heal ?? 0) : expected, `${sid} HP change`);
      assertEq(caster.cooldowns[sid] ?? 0, sk.cooldown, `${sid} cooldown`);
      for (const id of sk.cleanse ?? []) assertEq(E.statusStacks(other, id), 0, `${sid} removes ${id}`);
      for (const st of sk.statuses ?? []) {
        const got = other.statuses.find((o) => o.id === st.id);
        assertEq(`${got?.stacks} stack, ${got?.turns} turns`, `${st.stacks} stack, ${st.turns} turns`, `${sid} applies ${st.id}`);
      }
      for (const u of sk.shield ? (sk.target === 'self' ? [caster, other] : [other]) : []) {
        assertEq(`${u.shield} for ${u.shieldTurns}`, `${sk.shield.amount} for ${sk.shield.turns}`, `${sid} shield on ${u.id}`);
      }
      if (sk.surface) {
        const centre = sk.target === 'self' ? caster : other;
        for (const h of E.hexesWithin(centre, sk.radius)) {
          const t = s.tiles[E.hexKey(h)];
          if (t) assertEq(`${t.surface} until ${t.surfaceUntil}`, `${sk.surface} until ${s.clock + E.SURFACE_DURATION[sk.surface]}`, `${sid} surface at ${E.hexKey(h)}`);
        }
      }
      // Every elemental attack sets off its reaction on the matching ground, hit or miss
      const [ground, kind] = { fire: ['oil', 'ignite'], lightning: ['water', 'electrify'], water: ['burning', 'steam'] }[sk.element] ?? [];
      if (kind && sk.power > 0) {
        const x = stage(gap, 1);
        Object.assign(x.s.tiles[E.hexKey(x.other)], { surface: ground, surfaceUntil: x.s.clock + 40 });
        const res = E.applyCommand(x.s, cast(x));
        assert(res.ok && res.events.some((e) => e.type === 'reaction' && e.kind === kind), `${sid} on ${ground} must set off ${kind}`);
      }
      if (!skillsVerified.includes(sid)) skillsVerified.push(sid);
    }
  }
  assertEq(skillsVerified.length, Object.keys(E.SKILLS).length, 'skills tried');
  return { classes: 3, heroSkills: 12, skillsVerified: skillsVerified.length, cdLifecycle: '2 -> 1 (blocked) -> 0 (ready)' };
});

// ── REQ-07: Damage, Resistance, Shield Absorption & True Damage ──────────────
check('engine_07_damage_shield', 'REQ-07', 'Damage formula, shield absorption, and Burning true-damage bypass', () => {
  const enc = {
    id: 'test-dmg',
    index: 98,
    name: 'Damage Test',
    nameZh: '伤害测试',
    intro: '',
    map: ['.....', '.....', '.....'],
    heroes: [
      { type: 'ironclad', col: 1, row: 1 },
      { type: 'pyromancer', col: 0, row: 1 },
    ],
    enemies: [{ type: 'ash_grunt', col: 2, row: 1 }],
    victory: 'rout',
    turnLimit: 20,
  };
  const st = E.createBattle(enc, 42);
  const pyro = E.getUnit(st, 'pyromancer');
  const ic = E.getUnit(st, 'ironclad');
  const grunt = E.getUnit(st, 'ash_grunt-1');

  assertEq(E.computeDamage(pyro, grunt, 0.9, 'fire'), 14, 'Ember Bolt vs Grunt = 14');
  assertEq(E.computeDamage(pyro, grunt, 1.25, 'fire'), 21, 'Fireball vs Grunt = 21');

  // Everyone against everyone with every element, plain, strengthened and weakened, the second form of the boss included
  const cast = [...Object.values(E.HERO_CLASSES), ...Object.values(E.ENEMY_TYPES)];
  const sides = [...cast, { ...E.ENEMY_TYPES.ember_lord, resist: E.BOSS_PHASE2.resist }];
  let pairs = 0;
  for (const a of cast) {
    for (const d of sides) {
      for (const element of ['physical', 'fire', 'water', 'lightning', 'oil']) {
        for (const [statuses, multiplier] of [[[], 1], [[{ id: 'empowered', stacks: 3, turns: 2 }], 1.6], [[{ id: 'weakened', stacks: 2, turns: 2 }], 0.7]]) {
          const attacker = { ...clone(pyro), atk: a.atk, statuses };
          const victim = { ...clone(grunt), def: d.def, resist: { ...(d.resist ?? {}) } };
          const expected = damageByRule(a.atk, multiplier, 1.1, d.resist?.[element] ?? 1, d.def);
          assertEq(E.computeDamage(attacker, victim, 1.1, element), expected, `${a.id} (x${multiplier}) vs ${d.id}, ${element}`);
          pairs++;
        }
      }
    }
  }

  // Advance to Ironclad -> Bulwark gives 35 shield to self + adjacent Pyromancer
  E.applyCommand(st, { t: 'end', unitId: 'pyromancer' });
  assertEq(st.activeId, 'ironclad', 'ironclad acts 2nd');
  const rBul = E.applyCommand(st, { t: 'skill', unitId: 'ironclad', skillId: 'bulwark', target: { q: ic.q, r: ic.r } });
  assert(rBul.ok, 'bulwark ok');
  assertEq(ic.shield, 35, 'ironclad shield 35');
  assertEq(pyro.shield, 35, 'adjacent pyromancer shield 35');
  E.applyCommand(st, { t: 'end', unitId: 'ironclad' });

  // A Cleave that connects (14*1.0 - 4 = 10) is absorbed entirely by the shield; whether it connects is up to the random stream
  assertEq(st.activeId, 'ash_grunt-1', 'grunt acts 3rd');
  const hpBefore = ic.hp;
  const struck = [];
  E.applyDamage(st, ic, E.computeDamage(grunt, ic, E.SKILLS.cleave.power, 'physical'), 'physical', grunt.id, struck, false);
  const dmgEv = struck.find((e) => e.type === 'damage');
  assert(dmgEv && dmgEv.amount === 0 && dmgEv.absorbed === 10, `expected 10 absorbed, got ${JSON.stringify(dmgEv)}`);
  assertEq(ic.hp, hpBefore, 'shield prevents HP loss on regular attack');
  assertEq(ic.shield, 25, 'shield reduced 35 -> 25');

  // True damage (Burning) bypasses remaining shield
  const events = [];
  E.applyDamage(st, ic, E.burnDotAmount(ic), 'fire', 'burning', events, true);
  assertEq(E.burnDotAmount(ic), 22, 'Ironclad 15% burn DoT = 22');
  assertEq(ic.hp, hpBefore - 22, 'Burning bypasses shield directly onto HP');
  assertEq(ic.shield, 25, 'Burning leaves shield untouched');
  return { emberBoltVsGrunt: 14, fireballVsGrunt: 21, pairs, absorbed: 10, trueDamageBypass: 22 };
});

// ── REQ-08 & REQ-09: Pure engine hygiene (0 Math.random / 0 DOM) & JSON ──────
check('engine_08_09_pure_determinism', 'REQ-08', 'Pure decoupled engine: zero Math.random, zero DOM, JSON round-trip & seed determinism', () => {
  const files = fs.readdirSync(engineDir, { recursive: true }).map(String).filter((f) => /\.[cm]?[jt]s$/.test(f));
  const mathRandHits = [];
  const domHits = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(engineDir, f), 'utf8');
    // strip comments
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    if (/Math\.random/.test(src)) mathRandHits.push(f); // literal text search, comments included
    if (/\b(window|document|HTMLElement|localStorage|performance|requestAnimationFrame|setTimeout|setInterval|setImmediate|queueMicrotask)\b|\bDate\.now\b|\bnew Date\b/.test(code)) {
      domHits.push(f);
    }
  }
  assertEq(mathRandHits.length, 0, `Math.random found in ${mathRandHits.join(',')}`);
  assertEq(domHits.length, 0, `DOM/timer globals found in ${domHits.join(',')}`);

  // JSON round-trip mid-battle preserves identical final outcome & hash
  const a = E.createBattle(1, 2026);
  for (let i = 0; i < 6 && a.outcome === 'ongoing'; i++) E.runAiTurn(a);
  const cloned = JSON.parse(JSON.stringify(a));
  assertEq(E.stateHash(a), E.stateHash(cloned), 'JSON round-trip preserves stateHash');
  E.autoBattle(a);
  E.autoBattle(cloned);
  assertEq(E.stateHash(a), E.stateHash(cloned), 'continued battle from JSON clone matches original');

  // Seed determinism
  const r1 = E.autoBattle(E.createBattle(2, 777));
  const r2 = E.autoBattle(E.createBattle(2, 777));
  assertEq(E.stateHash(r1), E.stateHash(r2), 'same seed produces identical battle hash');
  return { engineFiles: files.length, mathRandomCount: 0, domRefCount: 0, roundTripHash: E.stateHash(a) };
});

// ── REQ-10 & REQ-12: Illegal command immutability & bilingual log/events ─────
check('engine_10_12_illegal_and_log', 'REQ-10', 'Illegal commands rejected with zero side effects; valid commands emit events & bilingual log', () => {
  const st = E.createBattle(1, 15393);
  const before = JSON.stringify(st);
  const wrongUnit = E.applyCommand(st, { t: 'end', unitId: 'ironclad' });
  assert(!wrongUnit.ok, 'wrong unit rejected');
  assertEq(JSON.stringify(st), before, 'wrong unit leaves state byte-identical');

  const badMove = E.applyCommand(st, { t: 'move', unitId: 'ranger', to: E.offsetToAxial(12, 0) });
  assert(!badMove.ok, 'unreachable move rejected');
  assertEq(JSON.stringify(st), before, 'unreachable move leaves state byte-identical');

  const badSkill = E.applyCommand(st, { t: 'skill', unitId: 'ranger', skillId: 'fireball', target: E.offsetToAxial(5, 4) });
  assert(!badSkill.ok, 'unknown skill rejected');
  assertEq(JSON.stringify(st), before, 'unknown skill leaves state byte-identical');

  // Malformed shapes (external agents, hand-edited replays) are ordinary illegal commands
  const malformed = [
    null,
    {},
    { t: 'move', unitId: 'ranger' },
    { t: 'move', unitId: 'ranger', to: { q: '1', r: '5' } },
    { t: 'move', unitId: 'ranger', to: { q: 1.5, r: 5 } },
    { t: 'skill', unitId: 'ranger', skillId: 'oil_flask' },
    { t: 'skill', unitId: 'ranger', target: E.offsetToAxial(5, 4) },
    { t: 'teleport', unitId: 'ranger' },
  ];
  for (const cmd of malformed) {
    assertEq(E.applyCommand(st, cmd).ok, false, `malformed command ${JSON.stringify(cmd)} rejected`);
    assertEq(JSON.stringify(st), before, `malformed command ${JSON.stringify(cmd)} leaves state byte-identical`);
  }

  // Extra fields may be ignored or refused, but never leave a half-applied command behind
  for (const meta of [1n, { toJSON: () => { throw new Error('boom'); } }]) {
    const s = E.createBattle(1, 15393);
    const untouched = JSON.stringify(s);
    const res = E.applyCommand(s, { t: 'move', unitId: 'ranger', to: E.offsetToAxial(3, 5), meta });
    if (res.ok) assertEq(s.commands.length, 1, 'accepted command is recorded');
    else assertEq(JSON.stringify(s), untouched, 'refused command leaves state byte-identical');
  }

  // What was checked is what runs: a coordinate that changes between two reads must not slip through
  {
    const s = E.createBattle(1, 15393);
    let reads = 0;
    const to = { get q() { return reads++ ? '4' : E.offsetToAxial(3, 5).q; }, r: 5 };
    E.applyCommand(s, { t: 'move', unitId: 'ranger', to });
    assert(s.units.every((u) => Number.isInteger(u.q) && Number.isInteger(u.r)), 'unit coordinates stay whole numbers');
  }

  // The reference also takes unit overrides; values that would freeze the timeline must be refused
  if (isReference) {
    for (const bad of [{ hp: 0 }, { hp: -1 }, { hp: 999 }, { speed: 1e30 }, { statuses: [{ id: 'haste', stacks: 1e30, turns: 3 }] }, { shield: 20, shieldTurns: 1.5 }, { shield: 20 }, { cooldowns: { oil_flask: 1.5 } }]) {
      let refused = false;
      try {
        E.createBattle(1, 1, { heroOverrides: { ranger: bad } });
      } catch {
        refused = true;
      }
      assert(refused, `unit override ${JSON.stringify(bad)} must be refused`);
    }
  }

  const logBefore = st.log.length;
  const ok = E.applyCommand(st, { t: 'skill', unitId: 'ranger', skillId: 'oil_flask', target: E.offsetToAxial(5, 4) });
  assert(ok.ok && ok.events.length >= 2, 'valid skill emits structured events');
  assert(st.log.length > logBefore, 'valid skill appends combat log');
  assert(st.log.some((l) => /油火瓶/.test(l.text) && /Oil Flask/.test(l.text)), 'combat log contains bilingual entry');
  assert(
    st.log.every((l) => /[\u4e00-\u9fff]/.test(l.text) && /[A-Za-z]{3}/.test(l.text)),
    'every combat log entry is bilingual',
  );
  // REQ-12: every accepted command, including `end`, leaves at least one log entry
  const recorded = E.autoBattle(E.createBattle(1, 1)).commands;
  const audited = E.createBattle(1, 1);
  for (const cmd of recorded) {
    const size = audited.log.length;
    assert(E.applyCommand(audited, cmd).ok, 'recorded command replays');
    const added = audited.log.slice(size);
    assert(added.length > 0, `command ${JSON.stringify(cmd)} left no log entry`);
    for (const l of added) assert(/[\u4e00-\u9fff]/.test(l.text) && /[A-Za-z]{3}/.test(l.text), `log entry is not bilingual: ${l.text}`);
  }
  return { loggedCommands: recorded.length, rejectedCount: 3 + malformed.length, eventsEmitted: ok.events.length, logEntries: st.log.length };
});

// ── REQ-13: 4-Element Terrain Chain Reactions ────────────────────────────────
check('engine_13_elemental_reactions', 'REQ-13', 'Oil+Fire flood-fill & 15% DoT, Water+Lightning 2-hex splash, Water+Fire Steam -35% acc', () => {
  // 1) Oil + Fire chain ignition + 15% max HP true-damage burn at turn start
  const oilEnc = {
    id: 'test-oil-fire',
    index: 97,
    name: 'Oil Fire Test',
    nameZh: '油火测试',
    intro: '',
    map: ['.......', '..oooo.', '.......'],
    heroes: [
      { type: 'pyromancer', col: 0, row: 1 },
      { type: 'ranger', col: 0, row: 0 },
    ],
    enemies: [{ type: 'bog_brute', col: 5, row: 1 }], // standing on far end of 4-tile oil chain (col 2..5)
    victory: 'rout',
    turnLimit: 20,
  };
  const st1 = E.createBattle(oilEnc, 1);
  // Skip ranger -> pyromancer
  E.applyCommand(st1, { t: 'end', unitId: 'ranger' });
  // Pyromancer fires Ember Bolt at the NEAR end of the oil chain (col 2, row 1), distance 2
  const igniteRes = E.applyCommand(st1, { t: 'skill', unitId: 'pyromancer', skillId: 'ember_bolt', target: E.offsetToAxial(2, 1) });
  assert(igniteRes.ok, 'ember_bolt on empty oil tile ok');
  const reactIgnite = igniteRes.events.find((e) => e.type === 'reaction' && e.kind === 'ignite');
  assert(reactIgnite && reactIgnite.tiles.length === 4, `expected 4-tile oil chain ignite, got ${reactIgnite?.tiles.length}`);
  const brute = E.getUnit(st1, 'bog_brute-1');
  assertEq(E.statusStacks(brute, 'burning'), 1, 'unit at far end of oil chain receives Burning');

  // Advance until Bog Brute starts turn -> must take floor(120 * 0.15) = 18 burn DoT
  const bruteHpBefore = brute.hp;
  passUntil(st1, 'bog_brute-1');
  assertEq(brute.hp, bruteHpBefore - 18, 'Bog Brute takes exact 15% maxHp (18) Burning DoT at turn start');

  // 2) Water + Lightning -> Electrified 2-hex splash hitting friend & foe (excluding caster & lightning-immune)
  const zapEnc = {
    id: 'test-water-zap',
    index: 96,
    name: 'Water Zap Test',
    nameZh: '水雷测试',
    intro: '',
    map: ['........', '....w...', '........'],
    heroes: [
      { type: 'ranger', col: 0, row: 1 },
      { type: 'ironclad', col: 3, row: 1 }, // dist 1 from water (4,1) -> takes splash
    ],
    enemies: [
      { type: 'ash_grunt', col: 6, row: 1 }, // dist 2 from water (4,1) -> takes splash
      { type: 'ash_grunt', col: 7, row: 1 }, // dist 3 from water (4,1) -> outside 2-hex splash!
      { type: 'tide_wisp', col: 5, row: 1 }, // dist 1, lightning immune -> skipped!
    ],
    victory: 'rout',
    turnLimit: 20,
  };
  const st2 = E.createBattle(zapEnc, 2);
  const ic = E.getUnit(st2, 'ironclad');
  const gIn = E.getUnit(st2, 'ash_grunt-1');
  const gOut = E.getUnit(st2, 'ash_grunt-2');
  const wisp = E.getUnit(st2, 'tide_wisp-1');
  const zapRes = E.applyCommand(st2, { t: 'skill', unitId: 'ranger', skillId: 'storm_arrow', target: E.offsetToAxial(4, 1) });
  assert(zapRes.ok, 'storm_arrow on empty water tile ok');
  const reactZap = zapRes.events.find((e) => e.type === 'reaction' && e.kind === 'electrify');
  assert(reactZap, 'electrify reaction emitted');
  assert(reactZap.units.includes('ironclad') && reactZap.units.includes('ash_grunt-1'), 'splash hits ally & enemy within 2 hexes');
  assert(!reactZap.units.includes('ash_grunt-2'), 'unit at dist 3 excluded from 2-hex splash');
  assert(!reactZap.units.includes('tide_wisp-1'), 'lightning-immune unit excluded from splash');
  assertEq(ic.hp, ic.maxHp - 6, 'Ironclad takes round(16*0.6)-4 = 6 splash damage');
  assertEq(gIn.hp, gIn.maxHp - 8, 'Ash Grunt takes round(16*0.6)-2 = 8 splash damage');
  assertEq(gOut.hp, gOut.maxHp, 'Out-of-range grunt untouched');
  assertEq(wisp.hp, wisp.maxHp, 'Lightning-immune wisp untouched');
  assertEq(E.statusStacks(gIn, 'shocked'), 1, 'Electrified applies Shocked');

  // 3) Water + Fire -> Steam Fog reduces hit accuracy by -0.35
  const steamEnc = {
    id: 'test-steam',
    index: 95,
    name: 'Steam Test',
    nameZh: '蒸汽测试',
    intro: '',
    map: ['.....', '..w..', '.....'],
    heroes: [{ type: 'pyromancer', col: 0, row: 1 }],
    enemies: [{ type: 'ash_grunt', col: 2, row: 1 }],
    victory: 'rout',
    turnLimit: 20,
  };
  const st3 = E.createBattle(steamEnc, 3);
  const pyro3 = E.getUnit(st3, 'pyromancer');
  const grunt3 = E.getUnit(st3, 'ash_grunt-1');
  assertEq(E.hitChance(st3, pyro3, grunt3, 0.95), 0.95, 'accuracy before steam = 0.95');
  const fbRes = E.applyCommand(st3, { t: 'skill', unitId: 'pyromancer', skillId: 'fireball', target: E.offsetToAxial(2, 1) });
  assert(fbRes.ok, 'fireball on water ok');
  const reactSteam = fbRes.events.find((e) => e.type === 'reaction' && e.kind === 'steam');
  assert(reactSteam && reactSteam.tiles.length >= 2, 'steam fog created & spreads to neighbors');
  assertEq(Number(E.hitChance(st3, pyro3, grunt3, 0.95).toFixed(2)), 0.6, 'steam fog reduces hit chance by 0.35 (0.95 -> 0.60)');

  // 4) A water skill without its own surface still turns a burning tile into steam
  const doused = E.createBattle(
    { ...steamEnc, map: ['.....'], heroes: [{ type: 'ironclad', col: 2, row: 0 }], enemies: [{ type: 'tide_wisp', col: 0, row: 0 }] },
    4,
  );
  const hot = E.offsetToAxial(2, 0);
  const hotTile = doused.tiles[E.hexKey(hot)];
  hotTile.surface = 'burning';
  hotTile.surfaceUntil = doused.clock + 30;
  const brine = E.applyCommand(doused, { t: 'skill', unitId: 'tide_wisp-1', skillId: 'brine_bolt', target: hot });
  assert(brine.ok, `brine_bolt usable: ${brine.error}`);
  assert(brine.events.some((e) => e.type === 'reaction' && e.kind === 'steam'), 'water skill on burning tile creates steam');
  assertEq(hotTile.surface, 'steam', 'burning tile hit by water becomes steam');

  // Rolls follow the chance, clear or in steam. Shots are drawn one after another from a single random stream;
  // with 3,000 of them a chance that is off by more than a few points cannot hide.
  const SHOTS = 3000;
  const missRates = {};
  for (const [hero, skillId, steam] of [['ranger', 'gale_arrow', false], ['ranger', 'gale_arrow', true], ['ironclad', 'concussive_bash', false], ['pyromancer', 'ember_bolt', true]]) {
    const range = E.offsetToAxial(1, 0);
    const lane = E.createBattle({ ...steamEnc, map: ['.....'], heroes: [{ type: hero, col: 0, row: 0 }], enemies: [{ type: 'ash_grunt', col: 1, row: 0 }] }, 11);
    passUntil(lane, hero);
    if (steam) Object.assign(lane.tiles[E.hexKey(range)], { surface: 'steam', surfaceUntil: lane.clock + 24 });
    const ready = JSON.stringify(lane);
    let { rng } = lane;
    let misses = 0;
    for (let i = 0; i < SHOTS; i++) {
      const s = JSON.parse(ready);
      s.rng = rng;
      const shot = E.applyCommand(s, { t: 'skill', unitId: hero, skillId, target: range });
      assert(shot.ok, `${skillId} ok: ${shot.error}`);
      if (shot.events.some((e) => e.type === 'miss')) misses++;
      rng = s.rng;
    }
    const chance = E.SKILLS[skillId].accuracy - (steam ? E.STEAM_ACCURACY_PENALTY : 0);
    const expected = SHOTS * (1 - chance);
    const slack = 5 * Math.sqrt(SHOTS * chance * (1 - chance));
    assert(Math.abs(misses - expected) <= slack, `${skillId}${steam ? ' in steam' : ''} should miss about ${Math.round(expected)} of ${SHOTS} shots (${(chance * 100).toFixed(0)}% to hit), missed ${misses}`);
    missRates[`${skillId}${steam ? ' in steam' : ''}`] = `${misses}/${SHOTS}`;
  }

  // Temporary surfaces end exactly on time and give way to what the map had there
  const fading = E.createBattle(1, 9);
  const next = clone(fading);
  E.applyCommand(next, { t: 'end', unitId: next.activeId });
  const dry = fading.tiles[E.hexKey(E.offsetToAxial(0, 0))];
  const dryLonger = fading.tiles[E.hexKey(E.offsetToAxial(1, 0))];
  const pond = Object.values(fading.tiles).find((t) => t.natural === 'water');
  Object.assign(dry, { surface: 'burning', surfaceUntil: next.clock });
  Object.assign(dryLonger, { surface: 'burning', surfaceUntil: next.clock + 1 });
  Object.assign(pond, { surface: 'steam', surfaceUntil: next.clock });
  E.applyCommand(fading, { t: 'end', unitId: fading.activeId });
  assertEq(fading.clock, next.clock, 'surfaces do not change the clock');
  assertEq(dry.surface, 'none', 'fire is out on the tick it ends');
  assertEq(dryLonger.surface, 'burning', 'fire still burns one tick before its end');
  assertEq(pond.surface, 'water', 'natural water returns after the steam');

  return {
    missRates,
    oilChainTiles: reactIgnite.tiles.length,
    burnDotVerified: 18,
    electrifySplashUnits: reactZap.units,
    steamTiles: reactSteam.tiles.length,
    steamAccuracyAfter: 0.6,
  };
});

// ── REQ-14: Stackable Buffs/Debuffs & Stun Skip ──────────────────────────────
check('engine_14_statuses_stacks', 'REQ-14', 'Stackable buffs/debuffs respect caps, modifiers, and Stun turn skip', () => {
  const st = E.createBattle(1, 9);
  const pyro = E.getUnit(st, 'pyromancer');
  const evs = [];
  for (let i = 0; i < 5; i++) E.applyStatus(st, pyro, { id: 'empowered', stacks: 1, turns: 3 }, evs);
  assertEq(E.statusStacks(pyro, 'empowered'), 3, 'Empowered caps at 3 stacks');
  assertEq(Number(E.damageMultiplier(pyro).toFixed(2)), 1.6, '3x Empowered = 1.6x damage');

  for (let i = 0; i < 4; i++) E.applyStatus(st, pyro, { id: 'slowed', stacks: 1, turns: 2 }, evs);
  assertEq(E.statusStacks(pyro, 'slowed'), 2, 'Slowed caps at 2 stacks');
  assertEq(E.effectiveSpeed(pyro), pyro.speed - 4, '2x Slowed = -4 speed');
  assertEq(E.effectiveMove(pyro), pyro.move - 2, '2x Slowed = -2 move');

  // Verify Stunned skips next turn
  const grunt = E.getUnit(st, 'ash_grunt-1');
  E.applyStatus(st, grunt, { id: 'stunned', stacks: 1, turns: 1 }, evs);
  let sawStunned = false;
  for (let i = 0; i < 12 && st.outcome === 'ongoing'; i++) {
    const { gauge } = grunt;
    const { clock } = st;
    const r = E.applyCommand(st, { t: 'end', unitId: st.activeId });
    if (r.events.some((e) => e.type === 'stunned' && e.unitId === 'ash_grunt-1')) {
      assertEq(grunt.gauge, gauge + (st.clock - clock) * grunt.speed - 100, 'a lost turn costs 100 gauge');
      sawStunned = true;
      break;
    }
  }
  assert(sawStunned, 'Stunned unit must skip turn and emit stunned event');
  return { empoweredCap: 3, slowedCap: 2, stunSkipVerified: true };
});

// ── REQ-15: Tactical AI Determinism & Speed Budget ───────────────────────────
check('engine_15_tactical_ai', 'REQ-15', 'Tactical AI is deterministic, uses reactions, avoids fire, and plans < 50ms/turn', () => {
  const stA = E.createBattle(1, 1);
  const stB = E.createBattle(1, 1);
  const planA = E.planTurn(stA);
  const planB = E.planTurn(stB);
  assertEq(JSON.stringify(planA), JSON.stringify(planB), 'AI planTurn is deterministic');
  assertEq(planA.action?.skillId, 'oil_flask', 'Ranger AI opens Encounter 1 with Oil Flask setup');

  // Measure worst-case planning time across Encounter 3 (Boss battle)
  const stBoss = E.createBattle(3, 18);
  let maxPlanMs = 0;
  let turnsPlanned = 0;
  while (stBoss.outcome === 'ongoing' && turnsPlanned < 60) {
    // Planning is deterministic, so a slow reading on a busy machine is measured again and the best one counts
    let dt = Infinity;
    for (let attempt = 0; attempt < 5 && dt >= 50; attempt++) {
      const t0 = performance.now();
      E.planTurn(stBoss);
      dt = Math.min(dt, performance.now() - t0);
    }
    if (dt > maxPlanMs) maxPlanMs = dt;
    E.runAiTurn(stBoss);
    turnsPlanned++;
  }
  assert(maxPlanMs < 50, `AI planTurn max ${maxPlanMs.toFixed(2)}ms exceeded 50ms budget`);
  // A unit that acts twice in a row must keep its second turn: the AI may only pass when passing is its plan
  let aiPasses = 0;
  let backToBack = 0;
  let takeovers = 0;
  for (const [enc, seed] of [[2, 5], [3, 8], [3, 14], [3, 17]]) {
    const recorded = E.autoBattle(E.createBattle(enc, seed)).commands;
    const st = E.createBattle(enc, seed);
    for (const cmd of recorded) {
      if (cmd.t === 'end' && !st.turn.hasMoved && !st.turn.hasActed) {
        aiPasses++;
        assertEq(E.planTurn(st).commands[0].t, 'end', `enc ${enc} seed ${seed} T${st.clock}: ${cmd.unitId} lost a turn it had a plan for`);
      }
      // The AI may take over a half-played turn (player acted, then pressed A): its plan must fit in what is left of it
      if (E.getUnit(st, st.activeId).team === 'hero' && !st.turn.hasMoved && !st.turn.hasActed) {
        const hero = E.getUnit(st, st.activeId);
        const first = [];
        const skillId = hero.skills.find((id) => st.units.some((u) => u.alive && E.canUseSkill(st, hero, id, u) === null));
        const aim = skillId && st.units.find((u) => u.alive && E.canUseSkill(st, hero, skillId, u) === null);
        if (aim) first.push({ t: 'skill', unitId: hero.id, skillId, target: { q: aim.q, r: aim.r } });
        const step = [...E.reachableTiles(st, hero, E.effectiveMove(hero)).keys()].find((k) => k !== E.hexKey(hero));
        if (step) first.push({ t: 'move', unitId: hero.id, to: E.parseHexKey(step) });
        for (const opening of first) {
          const half = clone(st);
          const { turn } = half;
          assert(E.applyCommand(half, opening).ok, 'opening command accepted');
          if (half.turn !== turn) continue;
          for (const planned of E.planTurn(half).commands) {
            assert(half.turn === turn, `enc ${enc} seed ${seed} T${st.clock}: plan after ${opening.t} leaks "${planned.t}" into the next turn`);
            assert(E.applyCommand(half, planned).ok, 'planned command accepted');
          }
          assert(half.turn !== turn || half.outcome !== 'ongoing', `enc ${enc} seed ${seed} T${st.clock}: plan after ${opening.t} leaves the turn unfinished`);
          takeovers++;
        }
      }
      const turnBefore = st.turn;
      assert(E.applyCommand(st, cmd).ok, 'recorded command replays');
      if (st.turn && st.turn !== turnBefore && st.activeId === cmd.unitId) backToBack++;
    }
  }
  if (isReference) assert(backToBack > 0, 'samples must contain back-to-back turns');

  // Dousing: an ally burning on dry ground is a valid reason to use Tide Hammer
  const douse = E.createBattle(
    {
      id: 'test-douse', index: 93, name: 'Douse Test', nameZh: '灭火测试', intro: '', map: ['.............'],
      heroes: [{ type: 'ironclad', col: 0, row: 0 }], enemies: [{ type: 'ash_grunt', col: 12, row: 0 }], victory: 'rout', turnLimit: 20,
    },
    1,
  );
  const burningHero = E.getUnit(douse, 'ironclad');
  E.applyStatus(douse, burningHero, { id: 'burning', stacks: 1, turns: 3 }, []);
  burningHero.cooldowns.bulwark = 2;
  assertEq(E.planTurn(douse).action?.skillId, 'tide_hammer', 'AI douses a burning ally on dry ground');

  // A blast that only touches the near edge of an oil trail still reaches the enemy at its far end
  const edge = E.createBattle(
    {
      id: 'test-edge', index: 91, name: 'Edge Test', nameZh: '油带边缘测试', intro: '', map: ['......oooo'],
      heroes: [{ type: 'pyromancer', col: 0, row: 0 }], enemies: [{ type: 'ash_grunt', col: 9, row: 0 }], victory: 'rout', turnLimit: 20,
    },
    1,
  );
  assertEq(edge.activeId, 'pyromancer', 'pyromancer opens');
  assert(E.applyCommand(edge, { t: 'move', unitId: 'pyromancer', to: E.offsetToAxial(1, 0) }).ok, 'step into range');
  E.runAiTurn(edge);
  assertEq(E.statusStacks(E.getUnit(edge, 'ash_grunt-1'), 'burning'), 1, 'AI ignites the oil trail through the edge of the blast');

  // Fire avoidance: with an equally short dry route available the AI must not walk through flames
  const fire = E.createBattle(
    {
      id: 'test-fire', index: 92, name: 'Fire Test', nameZh: '避火测试', intro: '', map: ['.........', '.........', '.........'],
      heroes: [{ type: 'ranger', col: 0, row: 1 }], enemies: [{ type: 'ash_grunt', col: 8, row: 1 }], victory: 'rout', turnLimit: 20,
    },
    1,
  );
  const grunt = E.getUnit(fire, 'ash_grunt-1');
  passUntil(fire, grunt.id);
  for (const col of [6, 7]) {
    const t = fire.tiles[E.hexKey(E.offsetToAxial(col, 1))];
    t.surface = 'burning';
    t.surfaceUntil = fire.clock + 30;
  }
  E.runAiTurn(fire);
  assert(E.axialToOffset(grunt).col < 8, 'enemy still advances past the fire');
  assertEq(E.statusStacks(grunt, 'burning'), 0, 'enemy takes the dry route around the fire');

  return { aiPasses, backToBack, takeovers, openingAction: planA.action.skillId, turnsSampled: turnsPlanned, maxPlanMs: Number(maxPlanMs.toFixed(2)) };
});

// ── REQ-16: 2-Phase Elemental Lord Boss Transition ───────────────────────────
check('engine_16_boss_two_phase', 'REQ-16', 'Elemental Lord Varkhos transitions cleanly at <=50% HP with all 8 Phase-2 changes', () => {
  const ringAround = (s, b) => E.hexRing(b, 2).filter((h) => s.tiles[E.hexKey(h)] && s.tiles[E.hexKey(h)].base !== 'wall');
  const assertFlooded = (s, ring) => {
    for (const h of ring) {
      const t = s.tiles[E.hexKey(h)];
      assert(t.surface === 'water' && t.natural === 'water' && t.surfaceUntil === -1, `ring-2 tile ${E.hexKey(h)} permanently flooded`);
    }
  };

  // Drive Encounter 3 to the Phase 2 transition via real AI combat. Another random stream or AI may lose seed 18 first, so later seeds count too
  let st;
  let phaseEvent = null;
  let summonEvent = null;
  for (let seed = 18; seed < 48 && !phaseEvent; seed++) {
    st = E.createBattle(3, seed);
    const lord = E.getUnit(st, 'ember_lord-1');
    assertEq(lord.phase, 1, 'boss starts in Phase 1');
    assertEq(E.computeDamage(E.getUnit(st, 'pyromancer'), lord, 1.25, 'fire'), 8, 'Phase 1 Fireball vs Boss = 8');
    for (let i = 0; i < 400 && st.outcome === 'ongoing' && !phaseEvent; i++) {
      const evs = E.runAiTurn(st);
      phaseEvent = evs.find((e) => e.type === 'phase');
      if (phaseEvent) summonEvent = evs.find((e) => e.type === 'summon');
    }
  }
  const pyro = E.getUnit(st, 'pyromancer');
  const boss = E.getUnit(st, 'ember_lord-1');
  assert(phaseEvent && phaseEvent.phase === 2, 'Phase 2 transition occurred during live battle');
  assertEq(boss.phase, 2, 'boss.phase === 2');
  assert(boss.hp <= boss.maxHp * 0.5, 'triggered at <= 50% HP');
  assertEq(boss.name, E.BOSS_PHASE2.name, 'Phase 2 name updated');
  assertEq(boss.speed, E.ENEMY_TYPES.ember_lord.speed + E.BOSS_PHASE2.speedBonus, 'Phase 2 speed +2 (10 -> 12)');
  assertEq(boss.move, E.BOSS_PHASE2.move, 'Phase 2 move === 3');
  const noCooldowns = (b) => Object.values(b.cooldowns).every((turns) => turns === 0);
  assert(noCooldowns(boss), `Phase 2 resets all cooldowns, got ${JSON.stringify(boss.cooldowns)}`);
  assert(!boss.statuses.some((s) => s.id === 'burning' || s.id === 'slowed' || s.id === 'shocked' || s.id === 'stunned'), 'Phase 2 cleanses debuffs');
  assertEq(boss.skills.join(','), 'storm_claw,tempest_lance,maelstrom', 'Phase 2 skill kit swapped');
  assertEq(boss.resist.fire, 1.5, 'Phase 2 fire weakness 1.5');
  assertEq(boss.resist.lightning, 0, 'Phase 2 lightning immunity 0');
  assertEq(boss.burnImmune, false, 'Phase 2 loses burn immunity');
  assert(boss.shield === 60, `Phase 2 grants 60 shield, got ${boss.shield}`);
  assert(summonEvent && summonEvent.unitIds.length === 2, '2 Tide Wisps summoned');
  const liveRing = ringAround(st, boss);
  assertFlooded(st, liveRing);
  assertEq(E.computeDamage({ ...pyro, statuses: [] }, boss, 1.25, 'fire'), 31, 'Phase 2 Fireball vs Boss = 31');

  // Constructed threshold cases: 181 stays in Phase 1, 180 and 179 switch, exactly once
  const thresholds = {};
  for (const hp of [181, 180, 179]) {
    const s = E.createBattle(3, 1);
    const b = E.getUnit(s, 'ember_lord-1');
    const seen = [];
    for (const id of ['slowed', 'shocked', 'weakened', 'stunned', 'empowered']) E.applyStatus(s, b, { id, stacks: 1, turns: 3 }, seen);
    b.cooldowns.ember_rain = 3;
    E.applyDamage(s, b, b.hp - hp, 'physical', 'test', seen, true);
    assertEq(b.hp, hp, 'boss HP set up through applyDamage');
    // A move keeps the turn (and the clock) running, so spawn values can be read exactly
    const ranger = E.getUnit(s, 'ranger');
    const step = [...E.reachableTiles(s, ranger, E.effectiveMove(ranger)).keys()].find((k) => k !== E.hexKey(ranger));
    const res = E.applyCommand(s, { t: 'move', unitId: 'ranger', to: E.parseHexKey(step) });
    assert(res.ok, 'move ok');
    thresholds[hp] = b.phase;
    assertEq(b.phase, hp <= 180 ? 2 : 1, `boss phase at ${hp} HP`);
    if (b.phase === 1) continue;
    for (const id of ['slowed', 'shocked', 'weakened', 'stunned']) assertEq(E.statusStacks(b, id), 0, `Phase 2 cleanses ${id}`);
    assertEq(E.statusStacks(b, 'empowered'), 1, 'Phase 2 keeps buffs');
    assert(noCooldowns(b), `Phase 2 resets cooldowns, got ${JSON.stringify(b.cooldowns)}`);
    assertEq(b.resist.water, 1, 'Phase 2 water resistance back to 1');
    assertEq(`${b.shield} for ${b.shieldTurns}`, '60 for 3', 'Phase 2 shield and its turns');
    const ring = ringAround(s, b);
    assertFlooded(s, ring);
    const wet = (x) => Object.keys(x.tiles).filter((k) => x.tiles[k].natural === 'water').sort().join(' ');
    const before = wet(E.createBattle(3, 1)).split(' ').filter(Boolean);
    assertEq(wet(s), [...new Set([...before, ...ring.map((h) => E.hexKey(h))])].sort().join(' '), 'flood covers exactly ring 2');
    const wisps = res.events.find((e) => e.type === 'summon').unitIds.map((id) => E.getUnit(s, id));
    assertEq(wisps.length, 2, 'two summons');
    for (const w of wisps) {
      assertEq(w.type, 'tide_wisp', 'summon type');
      assertEq(w.gauge, 50, 'summon starts at gauge 50');
    }
    const spots = wisps.map((w) => E.axialToOffset(w)).map((at) => `${at.col},${at.row}`);
    assertEq(spots.sort().join(' '), '11,2 11,6', 'summon points');
    E.applyDamage(s, b, 5, 'physical', 'test', [], true);
    const again = E.applyCommand(s, { t: 'end', unitId: 'ranger' });
    assert(!again.events.some((e) => e.type === 'phase'), 'Phase 2 triggers only once');
  }

  return {
    thresholds,
    triggerRound: E.currentRound(st),
    bossHpAtTransition: boss.hp,
    shield: boss.shield,
    floodedTiles: liveRing.length,
    summoned: summonEvent.unitIds,
  };
});

// ── REQ-17: Victory, Defeat (Rout / Boss / Wipe / Turn Limit) & Exact Replay ─
check('engine_17_outcomes_and_replay', 'REQ-17', '3-encounter victories, defeat conditions, and bit-exact command replay', () => {
  const replayHashes = {};
  for (const [enc, from] of [[1, 1], [2, 1], [3, 18]]) {
    const { seed, battle: orig } = winningBattle(enc, from);
    const replayed = E.replayCommands(enc, seed, orig.commands);
    assertEq(E.stateHash(replayed), E.stateHash(orig), `enc ${enc} replay hash mismatch`);
    // Field by field too: the hash leaves out shield duration, natural surfaces, log text and statistics
    for (const field of new Set([...Object.keys(orig), ...Object.keys(replayed)])) {
      assertEq(canon(replayed[field]), canon(orig[field]), `enc ${enc} replay state.${field}`);
    }
    assertEq(replayed.outcome, orig.outcome, `enc ${enc} replay outcome`);
    replayHashes[`enc${enc}_seed${seed}`] = { hash: E.stateHash(orig), commands: orig.commands.length, round: E.currentRound(orig) };
  }

  // The hash must react to every component listed in v2 section 9
  const base = E.createBattle(1, 1);
  const baseHash = E.stateHash(base);
  assert(/^[0-9a-f]{8}$/.test(baseHash), `stateHash format: ${baseHash}`);
  assertEq(typeof base.rng, 'number', 'state.rng type');
  assertEq(E.stateHash(clone(base)), baseHash, 'equal states hash equally');
  assert(E.stateHash(E.createBattle(1, 2)) !== baseHash, 'stateHash ignores the seed');
  const firstTile = Object.keys(base.tiles)[0];
  const edits = {
    clock: (s) => (s.clock += 1),
    rng: (s) => (s.rng = (s.rng ^ 1) >>> 0),
    outcome: (s) => (s.outcome = 'victory'),
    activeId: (s) => (s.activeId = 'ironclad'),
    unitId: (s) => (s.units[0].id = 'someone'),
    q: (s) => (s.units[0].q += 1),
    r: (s) => (s.units[0].r += 1),
    hp: (s) => (s.units[0].hp -= 1),
    shield: (s) => (s.units[0].shield += 1),
    gauge: (s) => (s.units[0].gauge += 1),
    alive: (s) => (s.units[0].alive = false),
    phase: (s) => (s.units[0].phase += 1),
    statuses: (s) => s.units[0].statuses.push({ id: 'slowed', stacks: 1, turns: 1 }),
    cooldowns: (s) => (s.units[0].cooldowns.test = 1),
    surface: (s) => (s.tiles[firstTile].surface = 'steam'),
    surfaceUntil: (s) => (s.tiles[firstTile].surfaceUntil = 99),
    log: (s) => s.log.push({ ...s.log[0] }),
    commands: (s) => s.commands.push({ t: 'end', unitId: 'ranger' }),
  };
  for (const [name, edit] of Object.entries(edits)) {
    const changed = clone(base);
    edit(changed);
    assert(E.stateHash(changed) !== baseHash, `stateHash ignores ${name}`);
  }

  // Named seeds quoted in playtest_feedback.md
  for (const [enc, seed, hash] of [
    [1, 1, 'cea08afb'],
    [1, 9, '78635112'],
    [2, 1, '56e24341'],
    [3, 18, '01d76419'],
    [3, 8, 'f359542f'],
    [3, 17, 'c0d8611d'],
  ]) {
    const actual = E.stateHash(E.autoBattle(E.createBattle(enc, seed)));
    // Another implementation may hash or plan differently; the reference must match its own documents.
    if (isReference) assertEq(actual, hash, `documented hash enc ${enc} seed ${seed}`);
  }

  // Defeat by hero wipe (heroes pass every turn)
  const wipe = E.autoBattle(E.createBattle(1, 1), { heroPolicy: 'pass' });
  assertEq(wipe.outcome, 'defeat', 'hero pass policy must lose');
  assert(!wipe.units.some((u) => u.team === 'hero' && u.alive), 'pass policy loses by hero wipe');
  assert(wipe.outcomeReason && !/Turn limit/.test(wipe.outcomeReason), `unexpected defeat reason: ${wipe.outcomeReason}`);

  // Defeat by turn limit (custom unreachable duel)
  const limitEnc = {
    id: 'test-limit',
    index: 94,
    name: 'Limit Test',
    nameZh: '超时测试',
    intro: '',
    map: ['.#.', '.#.', '.#.'],
    heroes: [{ type: 'ironclad', col: 0, row: 1 }],
    enemies: [{ type: 'ash_grunt', col: 2, row: 1 }],
    victory: 'rout',
    turnLimit: 3,
  };
  const limitState = E.autoBattle(E.createBattle(limitEnc, 1));
  assertEq(limitState.outcome, 'defeat', 'turn limit must trigger defeat');
  assert(/Turn limit/.test(limitState.outcomeReason), `expected turn limit reason, got ${limitState.outcomeReason}`);

  // Corrupted replay throws
  let threw = false;
  try {
    E.replayCommands(1, 1, [{ t: 'end', unitId: 'ironclad' }]);
  } catch {
    threw = true;
  }
  assert(threw, 'divergent replay command must throw');

  return { replayHashes, hashComponents: Object.keys(edits), wipeReason: wipe.outcomeReason, limitReason: limitState.outcomeReason, divergentThrows: true };
});

// ── REQ-24: 30-Seed Balance Envelope & Negative Control ──────────────────────
check('engine_24_balance_envelope', 'REQ-24', '30-seed auto-battle balance targets across all 3 encounters + negative control', () => {
  const summary = {};
  for (const [enc, minRate, maxRate] of [
    [1, 0.9, 1.0],
    [2, 0.9, 1.0],
    [3, 0.6, 0.9],
  ]) {
    let wins = 0;
    let defeats = 0;
    let minReactionsOnWin = Infinity;
    for (let seed = 1; seed <= 30; seed++) {
      const st = E.autoBattle(E.createBattle(enc, seed));
      if (st.outcome === 'victory') {
        wins++;
        const rTotal = st.stats.reactions.ignite + st.stats.reactions.electrify + st.stats.reactions.steam;
        if (rTotal < minReactionsOnWin) minReactionsOnWin = rTotal;
      } else if (st.outcome === 'defeat') defeats++;
    }
    assertEq(wins + defeats, 30, `Enc ${enc} finished battles`);
    const rate = wins / 30;
    assert(rate >= minRate && rate <= maxRate, `Enc ${enc} win rate ${(rate * 100).toFixed(1)}% outside [${minRate * 100}%, ${maxRate * 100}%]`);
    assert(minReactionsOnWin >= 1, `Enc ${enc} had a win with 0 elemental reactions`);

    // Negative control: heroes passing must lose on every seed
    let passDefeats = 0;
    for (let seed = 1; seed <= 30; seed++) {
      if (E.autoBattle(E.createBattle(enc, seed), { heroPolicy: 'pass' }).outcome === 'defeat') passDefeats++;
    }
    assertEq(passDefeats, 30, `Enc ${enc} hero-pass negative control defeats`);
    // The reference must reproduce the win counts printed in v3_hud_balance.md exactly.
    if (isReference) assertEq(wins, { 1: 30, 2: 30, 3: 21 }[enc], `Enc ${enc} documented win count`);

    summary[`enc${enc}`] = { wins, defeats, total: 30, winRate: Number(rate.toFixed(3)), minReactionsOnWin, passDefeats };
  }
  return summary;
});

const passedCount = results.filter((r) => r.passed).length;
const allPassed = passedCount === results.length;
const report = {
  suite: 'verify_engine',
  project: path.relative(repoRoot, projectDir) || projectDir,
  order_id: '15393',
  engine_version: E.ENGINE_VERSION,
  passed: allPassed,
  score: `${passedCount}/${results.length}`,
  checks: results,
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n', 'utf8');

console.log(JSON.stringify(report, null, 2));
process.exit(allPassed ? 0 : 1);
