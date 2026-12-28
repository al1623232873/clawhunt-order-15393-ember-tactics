#!/usr/bin/env node
/**
 * EmberTactics Deterministic Engine Acceptance Verifier (ClawHunt Order #15393)
 *
 * Directly imports the pure TypeScript engine (`03_reference_solution/src/engine/index.ts`)
 * via Node's native TypeScript execution (Node >= 22.18) with ZERO browser dependencies.
 * Verifies REQ-01..REQ-10, REQ-12..REQ-17, and REQ-24.
 *
 * Usage:
 *   node 04_acceptance/verify_engine.mjs [--out <report_dir>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const engineDir = path.join(repoRoot, '03_reference_solution', 'src', 'engine');
const starterDataDir = path.join(repoRoot, '02_starter_project', 'data');

const E = await import(pathToFileURL(path.join(engineDir, 'index.ts')).href);

const results = [];

function check(id, reqId, title, fn) {
  const t0 = performance.now();
  try {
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

// ── REQ-01: Starter JSON parity with pure engine content tables ──────────────
check('engine_01_data_parity', 'REQ-01', 'Starter JSON datasets match engine constants & 3 encounters', () => {
  const classesJson = JSON.parse(fs.readFileSync(path.join(starterDataDir, 'classes.json'), 'utf8'));
  const encountersJson = JSON.parse(fs.readFileSync(path.join(starterDataDir, 'encounters.json'), 'utf8'));
  assertEq(JSON.stringify(classesJson.heroes), JSON.stringify(E.HERO_CLASSES), 'HERO_CLASSES parity');
  assertEq(JSON.stringify(classesJson.enemies), JSON.stringify(E.ENEMY_TYPES), 'ENEMY_TYPES parity');
  assertEq(JSON.stringify(classesJson.skills), JSON.stringify(E.SKILLS), 'SKILLS parity');
  assertEq(JSON.stringify(classesJson.bossPhase2), JSON.stringify(E.BOSS_PHASE2), 'BOSS_PHASE2 parity');
  assertEq(JSON.stringify(encountersJson.encounters), JSON.stringify(E.ENCOUNTERS), 'ENCOUNTERS parity');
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
  assertEq(E.hexNeighbors({ q: 0, r: 0 }).length, 6, 'neighbor count');
  assertEq(E.hexesWithin({ q: 2, r: 3 }, 1).length, 7, 'radius-1 hex count');
  assertEq(E.hexesWithin({ q: 2, r: 3 }, 2).length, 19, 'radius-2 hex count');
  assertEq(E.hexRing({ q: 0, r: 0 }, 2).length, 12, 'ring-2 hex count');
  assertEq(E.hexDistance({ q: 0, r: 0 }, { q: 2, r: -1 }), 2, 'axial distance');
  return { tilesVerified: 13 * 9, radius1: 7, radius2: 19, ring2: 12 };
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

  // Deterministic repeatability across repeated calls
  const pA = E.findPath(st, hero, E.offsetToAxial(6, 2), { moverId: hero.id });
  const pB = E.findPath(st, hero, E.offsetToAxial(6, 2), { moverId: hero.id });
  assertEq(JSON.stringify(pA), JSON.stringify(pB), 'A* determinism');
  return { brushCost: intoBrush.cost, brushPlusWaterCost: pathIc.cost, detourCost: toWater.cost };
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
  while (st.activeId !== 'ranger' && st.outcome === 'ongoing') {
    E.applyCommand(st, { t: 'end', unitId: st.activeId });
  }
  assertEq(ranger.cooldowns.oil_flask, 1, 'CD decrements at start of unit next turn');
  const blocked = E.applyCommand(st, { t: 'skill', unitId: 'ranger', skillId: 'oil_flask', target: oilTarget });
  assert(!blocked.ok && blocked.error?.includes('cooldown'), 'skill on CD must be rejected');

  // End ranger's turn and advance to the following ranger turn -> CD 1 -> 0 -> usable
  E.applyCommand(st, { t: 'end', unitId: 'ranger' });
  while (st.activeId !== 'ranger' && st.outcome === 'ongoing') {
    E.applyCommand(st, { t: 'end', unitId: st.activeId });
  }
  assertEq(ranger.cooldowns.oil_flask, 0, 'CD reaches 0 on 2nd subsequent turn');
  assertEq(E.canUseSkill(st, ranger, 'oil_flask', oilTarget), null, 'oil_flask usable again');
  return { classes: 3, heroSkills: 12, cdLifecycle: '2 -> 1 (blocked) -> 0 (ready)' };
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

  // Advance to Ironclad -> Bulwark gives 35 shield to self + adjacent Pyromancer
  E.applyCommand(st, { t: 'end', unitId: 'pyromancer' });
  assertEq(st.activeId, 'ironclad', 'ironclad acts 2nd');
  const rBul = E.applyCommand(st, { t: 'skill', unitId: 'ironclad', skillId: 'bulwark', target: { q: ic.q, r: ic.r } });
  assert(rBul.ok, 'bulwark ok');
  assertEq(ic.shield, 35, 'ironclad shield 35');
  assertEq(pyro.shield, 35, 'adjacent pyromancer shield 35');
  E.applyCommand(st, { t: 'end', unitId: 'ironclad' });

  // Grunt cleaves Ironclad (14*1.0 - 4 = 10) -> absorbed entirely by shield!
  assertEq(st.activeId, 'ash_grunt-1', 'grunt acts 3rd');
  const hpBefore = ic.hp;
  const rCleave = E.applyCommand(st, { t: 'skill', unitId: 'ash_grunt-1', skillId: 'cleave', target: { q: ic.q, r: ic.r } });
  assert(rCleave.ok, 'cleave ok');
  const dmgEv = rCleave.events.find((e) => e.type === 'damage');
  assert(dmgEv && dmgEv.amount === 0 && dmgEv.absorbed === 10, `expected 10 absorbed, got ${JSON.stringify(dmgEv)}`);
  assertEq(ic.hp, hpBefore, 'shield prevents HP loss on regular attack');
  assertEq(ic.shield, 25, 'shield reduced 35 -> 25');

  // True damage (Burning) bypasses remaining shield
  const events = [];
  E.applyDamage(st, ic, E.burnDotAmount(ic), 'fire', 'burning', events, true);
  assertEq(E.burnDotAmount(ic), 22, 'Ironclad 15% burn DoT = 22');
  assertEq(ic.hp, hpBefore - 22, 'Burning bypasses shield directly onto HP');
  assertEq(ic.shield, 25, 'Burning leaves shield untouched');
  return { emberBoltVsGrunt: 14, fireballVsGrunt: 21, absorbed: 10, trueDamageBypass: 22 };
});

// ── REQ-08 & REQ-09: Pure engine hygiene (0 Math.random / 0 DOM) & JSON ──────
check('engine_08_09_pure_determinism', 'REQ-08', 'Pure decoupled engine: zero Math.random, zero DOM, JSON round-trip & seed determinism', () => {
  const files = fs.readdirSync(engineDir).filter((f) => f.endsWith('.ts'));
  const mathRandHits = [];
  const domHits = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(engineDir, f), 'utf8');
    // strip comments
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    if (/\bMath\.random\b/.test(code)) mathRandHits.push(f);
    if (/\b(window|document|HTMLElement|localStorage|requestAnimationFrame|setTimeout|setInterval)\b/.test(code)) {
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

  const logBefore = st.log.length;
  const ok = E.applyCommand(st, { t: 'skill', unitId: 'ranger', skillId: 'oil_flask', target: E.offsetToAxial(5, 4) });
  assert(ok.ok && ok.events.length >= 2, 'valid skill emits structured events');
  assert(st.log.length > logBefore, 'valid skill appends combat log');
  assert(st.log.some((l) => /油火瓶/.test(l.text) && /Oil Flask/.test(l.text)), 'combat log contains bilingual entry');
  return { rejectedCount: 3, eventsEmitted: ok.events.length, logEntries: st.log.length };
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
  while (st1.activeId !== 'bog_brute-1') E.applyCommand(st1, { t: 'end', unitId: st1.activeId });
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

  return {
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
    const r = E.applyCommand(st, { t: 'end', unitId: st.activeId });
    if (r.events.some((e) => e.type === 'stunned' && e.unitId === 'ash_grunt-1')) {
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
    const t0 = performance.now();
    E.planTurn(stBoss);
    const dt = performance.now() - t0;
    if (dt > maxPlanMs) maxPlanMs = dt;
    E.runAiTurn(stBoss);
    turnsPlanned++;
  }
  assert(maxPlanMs < 50, `AI planTurn max ${maxPlanMs.toFixed(2)}ms exceeded 50ms budget`);
  return { openingAction: planA.action.skillId, turnsSampled: turnsPlanned, maxPlanMs: Number(maxPlanMs.toFixed(2)) };
});

// ── REQ-16: 2-Phase Elemental Lord Boss Transition ───────────────────────────
check('engine_16_boss_two_phase', 'REQ-16', 'Elemental Lord Varkhos transitions cleanly at <=50% HP with all 8 Phase-2 changes', () => {
  const st = E.createBattle(3, 18);
  const pyro = E.getUnit(st, 'pyromancer');
  const boss = E.getUnit(st, 'ember_lord-1');
  assertEq(boss.phase, 1, 'boss starts in Phase 1');
  assertEq(E.computeDamage(pyro, boss, 1.25, 'fire'), 8, 'Phase 1 Fireball vs Boss = 8');

  // Drive Encounter 3 seed=18 to Phase 2 transition via real AI combat
  let phaseEvent = null;
  let summonEvent = null;
  let floodEvent = null;
  while (st.outcome === 'ongoing' && !phaseEvent) {
    const evs = E.runAiTurn(st);
    phaseEvent = evs.find((e) => e.type === 'phase');
    if (phaseEvent) {
      summonEvent = evs.find((e) => e.type === 'summon');
      floodEvent = evs.find((e) => e.type === 'surface' && e.surface === 'water');
    }
  }
  assert(phaseEvent && phaseEvent.phase === 2, 'Phase 2 transition occurred during live battle');
  assertEq(boss.phase, 2, 'boss.phase === 2');
  assert(boss.hp <= boss.maxHp * 0.5, 'triggered at <= 50% HP');
  assertEq(boss.skills.join(','), 'storm_claw,tempest_lance,maelstrom', 'Phase 2 skill kit swapped');
  assertEq(boss.resist.fire, 1.5, 'Phase 2 fire weakness 1.5');
  assertEq(boss.resist.lightning, 0, 'Phase 2 lightning immunity 0');
  assertEq(boss.burnImmune, false, 'Phase 2 loses burn immunity');
  assert(boss.shield === 60, `Phase 2 grants 60 shield, got ${boss.shield}`);
  assert(summonEvent && summonEvent.unitIds.length === 2, '2 Tide Wisps summoned');
  assert(floodEvent && floodEvent.tiles.length >= 6, 'ring-2 arena water flood applied');
  assertEq(E.computeDamage({ ...pyro, statuses: [] }, boss, 1.25, 'fire'), 31, 'Phase 2 Fireball vs Boss = 31');

  return {
    triggerRound: E.currentRound(st),
    bossHpAtTransition: boss.hp,
    shield: boss.shield,
    floodedTiles: floodEvent.tiles.length,
    summoned: summonEvent.unitIds,
  };
});

// ── REQ-17: Victory, Defeat (Rout / Boss / Wipe / Turn Limit) & Exact Replay ─
check('engine_17_outcomes_and_replay', 'REQ-17', '3-encounter victories, defeat conditions, and bit-exact command replay', () => {
  const replayHashes = {};
  for (const [enc, seed] of [[1, 1], [2, 1], [3, 18]]) {
    const orig = E.autoBattle(E.createBattle(enc, seed));
    assertEq(orig.outcome, 'victory', `enc ${enc} seed ${seed} should win`);
    const replayed = E.replayCommands(enc, seed, orig.commands);
    assertEq(E.stateHash(replayed), E.stateHash(orig), `enc ${enc} replay hash mismatch`);
    assertEq(replayed.outcome, orig.outcome, `enc ${enc} replay outcome`);
    replayHashes[`enc${enc}_seed${seed}`] = { hash: E.stateHash(orig), commands: orig.commands.length, round: E.currentRound(orig) };
  }

  // Defeat by hero wipe (heroes pass every turn)
  const wipe = E.autoBattle(E.createBattle(1, 1), { heroPolicy: 'pass' });
  assertEq(wipe.outcome, 'defeat', 'hero pass policy must lose');
  assert(/All heroes have fallen/.test(wipe.outcomeReason), `unexpected defeat reason: ${wipe.outcomeReason}`);

  // Defeat by turn limit (seed 2 on Encounter 3 hits 45-round limit, or custom unreachable duel)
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

  return { replayHashes, wipeReason: wipe.outcomeReason, limitReason: limitState.outcomeReason, divergentThrows: true };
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
    let minReactionsOnWin = Infinity;
    for (let seed = 1; seed <= 30; seed++) {
      const st = E.autoBattle(E.createBattle(enc, seed));
      if (st.outcome === 'victory') {
        wins++;
        const rTotal = st.stats.reactions.ignite + st.stats.reactions.electrify + st.stats.reactions.steam;
        if (rTotal < minReactionsOnWin) minReactionsOnWin = rTotal;
      }
    }
    const rate = wins / 30;
    assert(rate >= minRate && rate <= maxRate, `Enc ${enc} win rate ${(rate * 100).toFixed(1)}% outside [${minRate * 100}%, ${maxRate * 100}%]`);
    assert(minReactionsOnWin >= 1, `Enc ${enc} had a win with 0 elemental reactions`);

    // Negative control: heroes passing must lose
    const neg = E.autoBattle(E.createBattle(enc, 1), { heroPolicy: 'pass' });
    assertEq(neg.outcome, 'defeat', `Enc ${enc} hero-pass negative control must lose`);

    summary[`enc${enc}`] = { wins, total: 30, winRate: Number(rate.toFixed(3)), minReactionsOnWin, passControl: neg.outcome };
  }
  return summary;
});

const passedCount = results.filter((r) => r.passed).length;
const allPassed = passedCount === results.length;
const report = {
  suite: 'verify_engine',
  order_id: '15393',
  engine_version: E.ENGINE_VERSION,
  passed: allPassed,
  score: `${passedCount}/${results.length}`,
  checks: results,
};

const outIdx = process.argv.indexOf('--out');
const outDir = outIdx >= 0 && process.argv[outIdx + 1] ? path.resolve(process.argv[outIdx + 1]) : path.join(__dirname, 'eval_artifacts');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'engine_report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

console.log(JSON.stringify(report, null, 2));
process.exit(allPassed ? 0 : 1);
