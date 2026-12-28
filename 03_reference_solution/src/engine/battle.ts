/**
 * EmberTactics battle core: state creation, ATB timeline, command resolution,
 * elemental terrain reactions, statuses, shields, boss phases and outcomes.
 *
 * Every mutation goes through `applyCommand`, so a battle is fully described by
 * (encounter, seed, command list) — that triple is what replays are made of.
 */
import {
  BOSS_PHASE2,
  BOSS_PHASE_THRESHOLD,
  BURN_DOT_RATIO,
  ELECTRIFY_POWER,
  ELECTRIFY_RADIUS,
  ENCOUNTERS,
  ENEMY_TYPES,
  HERO_CLASSES,
  SKILLS,
  STATUS_DEFS,
  STEAM_ACCURACY_PENALTY,
  SURFACE_DURATION,
  TERRAIN_CHARS,
  TICKS_PER_ROUND,
} from './content.ts';
import { effectiveMove, effectiveSpeed, damageMultiplier, getUnit, isFoe, isWalkableTile, statusStacks, teamUnits, tileAt, unitAt } from './grid.ts';
import { hexDistance, hexEquals, hexKey, hexNeighbors, hexRing, hexesWithin, offsetToAxial, parseHexKey } from './hex.ts';
import { findPath, reachableTiles } from './pathfinding.ts';
import { fnv1a, nextRandom, seedToRngState } from './rng.ts';
import type {
  BattleState,
  Command,
  DispatchResult,
  Element,
  EncounterDef,
  GameEvent,
  Hex,
  SkillDef,
  StatusApplication,
  StatusId,
  Team,
  Tile,
  Unit,
  UnitTemplate,
} from './types.ts';

// ───────────────────────────────────────────────────────────── creation ──

export function resolveEncounter(ref: number | string | EncounterDef): EncounterDef {
  if (typeof ref === 'object') return ref;
  if (typeof ref === 'number') {
    const e = ENCOUNTERS.find((x) => x.index === ref);
    if (!e) throw new Error(`Unknown encounter index ${ref}`);
    return e;
  }
  const e = ENCOUNTERS.find((x) => x.id === ref);
  if (!e) throw new Error(`Unknown encounter id ${ref}`);
  return e;
}

/** Rejects custom units that would start dead, stall the timeline or carry effects that never run out. */
function assertPlayable(u: Unit): void {
  const within = (name: string, value: number, min: number, max: number) => {
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name} for ${u.id}: ${value} (expected a whole number ${min}..${max})`);
  };
  within('maxHp', u.maxHp, 1, 10000);
  within('hp', u.hp, 1, u.maxHp);
  within('speed', u.speed, 0, 1000);
  within('move', u.move, 0, 100);
  for (const k of ['atk', 'def', 'shield', 'gauge'] as const) within(k, u[k], 0, 10000);
  within('shieldTurns', u.shieldTurns, u.shield > 0 ? 1 : 0, 1000);
  for (const [id, turns] of Object.entries(u.cooldowns)) within(`${id} cooldown`, turns, 0, 1000);
  for (const s of u.statuses) {
    if (!Object.hasOwn(STATUS_DEFS, s.id)) throw new Error(`Unknown status for ${u.id}: ${s.id}`);
    within(`${s.id} stacks`, s.stacks, 1, STATUS_DEFS[s.id].maxStacks);
    within(`${s.id} turns`, s.turns, 1, 1000);
  }
}

export function makeUnit(template: UnitTemplate, team: Team, id: string, h: Hex, overrides?: Partial<Unit>): Unit {
  const u: Unit = {
    id,
    type: template.id,
    name: template.name,
    nameZh: template.nameZh,
    team,
    q: h.q,
    r: h.r,
    hp: template.maxHp,
    maxHp: template.maxHp,
    atk: template.atk,
    def: template.def,
    speed: template.speed,
    move: template.move,
    shield: 0,
    shieldTurns: 0,
    gauge: 0,
    statuses: [],
    cooldowns: {},
    skills: [...template.skills],
    alive: true,
    resist: { ...(template.resist ?? {}) },
    burnImmune: !!template.burnImmune,
    isBoss: !!template.isBoss,
    phase: template.isBoss ? 1 : 0,
    turnsTaken: 0,
  };
  if (overrides) Object.assign(u, JSON.parse(JSON.stringify(overrides)));
  if (overrides && overrides.maxHp !== undefined && overrides.hp === undefined) u.hp = u.maxHp;
  assertPlayable(u);
  return u;
}

export interface CreateBattleOptions {
  /** Per-hero overrides keyed by hero type (used by campaign carry-over & tests). */
  heroOverrides?: Record<string, Partial<Unit>>;
}

export function createBattle(ref: number | string | EncounterDef, seed: number, opts: CreateBattleOptions = {}): BattleState {
  const enc = resolveEncounter(ref);
  const rows = enc.map.length;
  const cols = Math.max(...enc.map.map((r) => r.length));
  const tiles: Record<string, Tile> = {};
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const ch = enc.map[row][col] ?? '.';
      const def = TERRAIN_CHARS[ch] ?? TERRAIN_CHARS['.'];
      const h = offsetToAxial(col, row);
      tiles[hexKey(h)] = {
        q: h.q,
        r: h.r,
        col,
        row,
        base: def.base,
        surface: def.surface,
        surfaceUntil: -1,
        natural: def.surface,
        electrifiedUntil: -1,
      };
    }
  }
  const state: BattleState = {
    version: 1,
    encounterId: enc.id,
    encounterIndex: enc.index,
    encounterName: `${enc.nameZh} ${enc.name}`,
    victory: enc.victory,
    turnLimit: enc.turnLimit,
    summonPoints: enc.summonPoints ? enc.summonPoints.map((p) => [p[0], p[1]] as [number, number]) : [],
    seed: seed >>> 0,
    rng: seedToRngState(seed),
    clock: 0,
    cols,
    rows,
    tiles,
    units: [],
    activeId: null,
    turn: null,
    outcome: 'ongoing',
    outcomeReason: '',
    log: [],
    commands: [],
    spawnCounter: 0,
    pendingPhase: [],
    stats: { reactions: { ignite: 0, electrify: 0, steam: 0 }, damageDealt: 0, turns: 0 },
  };
  for (const s of enc.heroes) {
    const tpl = HERO_CLASSES[s.type];
    if (!tpl) throw new Error(`Unknown hero class ${s.type}`);
    const ov = { ...(opts.heroOverrides?.[s.type] ?? {}), ...(s.overrides ?? {}) };
    state.units.push(makeUnit(tpl, 'hero', uniqueId(state, s.type, false), offsetToAxial(s.col, s.row), ov));
  }
  for (const s of enc.enemies) {
    const tpl = ENEMY_TYPES[s.type] ?? HERO_CLASSES[s.type];
    if (!tpl) throw new Error(`Unknown enemy type ${s.type}`);
    state.units.push(makeUnit(tpl, 'enemy', uniqueId(state, s.type, true), offsetToAxial(s.col, s.row), s.overrides));
  }
  addLog(state, 'system', `第 ${enc.index} 战：${enc.nameZh}（种子 ${state.seed}）`, `Encounter ${enc.index}: ${enc.name} — seed ${state.seed}`);
  startNextTurn(state, []);
  return state;
}

function uniqueId(state: BattleState, type: string, numbered: boolean): string {
  if (!numbered && !state.units.some((u) => u.id === type)) return type;
  let n = 1;
  while (state.units.some((u) => u.id === `${type}-${n}`)) n++;
  return `${type}-${n}`;
}

// ─────────────────────────────────────────────────────────────── helpers ──

export function cloneState(state: BattleState): BattleState {
  return JSON.parse(JSON.stringify(state)) as BattleState;
}

export function currentRound(state: BattleState): number {
  return Math.floor(state.clock / TICKS_PER_ROUND) + 1;
}

/** Every entry is bilingual: `中文 · English` (HUDs may split on the first ` · `). */
function addLog(state: BattleState, kind: string, zh: string, en: string): void {
  state.log.push({ seq: state.log.length + 1, clock: state.clock, kind, text: `${zh} · ${en}` });
}

const ELEMENT_ZH: Record<Element, string> = { physical: '物理', fire: '火焰', water: '水系', lightning: '雷电', oil: '油' };

export function hitChance(state: BattleState, attacker: Unit, victim: Hex, accuracy: number): number {
  const a = tileAt(state, attacker);
  const v = tileAt(state, victim);
  const steam = a?.surface === 'steam' || v?.surface === 'steam';
  return Math.min(1, Math.max(0.05, accuracy - (steam ? STEAM_ACCURACY_PENALTY : 0)));
}

export function computeDamage(attacker: Unit, victim: Unit, power: number, element: Element): number {
  const res = victim.resist[element] ?? 1;
  const raw = attacker.atk * power * damageMultiplier(attacker) * res;
  if (raw <= 0) return 0;
  return Math.max(1, Math.round(raw) - victim.def);
}

export function electrifyDamage(attacker: Unit, victim: Unit): number {
  const res = victim.resist.lightning ?? 1;
  if (res <= 0) return 0;
  return Math.max(1, Math.round(attacker.atk * ELECTRIFY_POWER * damageMultiplier(attacker) * res) - victim.def);
}

export function burnDotAmount(u: Unit): number {
  return Math.floor(u.maxHp * BURN_DOT_RATIO);
}

export function skillArea(state: BattleState, skill: SkillDef, target: Hex): Hex[] {
  const raw = skill.radius > 0 ? hexesWithin(target, skill.radius) : [{ q: target.q, r: target.r }];
  return raw.filter((h) => isWalkableTile(tileAt(state, h)));
}

// ─────────────────────────────────────────────────────────────── statuses ──

export function applyStatus(state: BattleState, unit: Unit, app: StatusApplication, events: GameEvent[]): void {
  if (!unit.alive) return;
  if (app.id === 'burning' && unit.burnImmune) return;
  const def = STATUS_DEFS[app.id];
  const ex = unit.statuses.find((s) => s.id === app.id);
  if (ex) {
    ex.stacks = Math.min(def.maxStacks, ex.stacks + app.stacks);
    ex.turns = Math.max(ex.turns, app.turns);
  } else {
    unit.statuses.push({ id: app.id, stacks: Math.min(def.maxStacks, app.stacks), turns: app.turns });
  }
  const stacks = statusStacks(unit, app.id);
  events.push({ type: 'status', unitId: unit.id, status: app.id, stacks });
  const suffix = def.maxStacks > 1 ? ` ×${stacks}` : '';
  addLog(state, 'status', `${unit.nameZh} → ${def.nameZh}${suffix}`, `${unit.name} → ${def.name}${suffix}`);
}

function removeStatus(state: BattleState, unit: Unit, id: StatusId, events: GameEvent[]): void {
  const i = unit.statuses.findIndex((s) => s.id === id);
  if (i >= 0) {
    unit.statuses.splice(i, 1);
    events.push({ type: 'cleanse', unitId: unit.id, status: id });
    addLog(state, 'status', `${unit.nameZh} 解除了${STATUS_DEFS[id].nameZh}`, `${unit.name} is cleansed of ${STATUS_DEFS[id].name}`);
  }
}

function tickStatuses(unit: Unit): void {
  for (const s of unit.statuses) s.turns -= 1;
  unit.statuses = unit.statuses.filter((s) => s.turns > 0);
}

// ─────────────────────────────────────────────────────────────── damage ──

export function applyDamage(
  state: BattleState,
  victim: Unit,
  amount: number,
  element: Element,
  source: string,
  events: GameEvent[],
  trueDamage: boolean,
): void {
  if (!victim.alive) return;
  if (amount <= 0) {
    addLog(state, 'damage', `${victim.nameZh} 免疫${ELEMENT_ZH[element]}`, `${victim.name} is immune (${element})`);
    events.push({ type: 'damage', unitId: victim.id, amount: 0, absorbed: 0, element, source });
    return;
  }
  let absorbed = 0;
  if (!trueDamage && victim.shield > 0) {
    absorbed = Math.min(victim.shield, amount);
    victim.shield -= absorbed;
    if (victim.shield === 0) victim.shieldTurns = 0;
  }
  const loss = amount - absorbed;
  victim.hp = Math.max(0, victim.hp - loss);
  state.stats.damageDealt += loss;
  if (trueDamage) {
    events.push({ type: 'dot', unitId: victim.id, amount: loss });
    addLog(state, 'dot', `${victim.nameZh} 燃烧受到 ${loss} 伤害（15% 最大生命）`, `${victim.name} burns for ${loss} (15% max HP)`);
  } else {
    events.push({ type: 'damage', unitId: victim.id, amount: loss, absorbed, element, source });
    addLog(
      state,
      'damage',
      `${victim.nameZh} 受到 ${loss} 点${ELEMENT_ZH[element]}伤害${absorbed ? `（护盾吸收 ${absorbed}）` : ''}`,
      `${victim.name} takes ${loss} ${element}${absorbed ? ` (shield absorbed ${absorbed})` : ''}`,
    );
  }
  if (victim.hp <= 0) {
    victim.alive = false;
    victim.shield = 0;
    events.push({ type: 'death', unitId: victim.id });
    addLog(state, 'death', `${victim.nameZh} 被击败！`, `${victim.name} is defeated!`);
  } else if (
    victim.isBoss &&
    victim.phase === 1 &&
    victim.hp <= victim.maxHp * BOSS_PHASE_THRESHOLD &&
    !state.pendingPhase.includes(victim.id)
  ) {
    state.pendingPhase.push(victim.id);
  }
}

function rollHit(state: BattleState, attacker: Unit, victim: Unit, accuracy: number): boolean {
  const chance = hitChance(state, attacker, victim, accuracy);
  return nextRandom(state) < chance;
}

// ─────────────────────────────────────────────────────── terrain/elements ──

function setSurface(state: BattleState, tile: Tile, surface: Tile['surface'], duration: number): void {
  tile.surface = surface;
  tile.surfaceUntil = tile.natural === surface ? -1 : state.clock + duration;
}

function ignite(state: BattleState, seeds: Tile[], origin: Hex, events: GameEvent[]): void {
  const queue: Tile[] = [...seeds];
  const seen = new Set(seeds.map((t) => hexKey(t)));
  const burned: Tile[] = [];
  while (queue.length) {
    const t = queue.shift() as Tile;
    burned.push(t);
    for (const n of hexNeighbors(t)) {
      const nt = tileAt(state, n);
      const k = hexKey(n);
      if (nt && nt.surface === 'oil' && !seen.has(k)) {
        seen.add(k);
        queue.push(nt);
      }
    }
  }
  for (const t of burned) {
    if (t.natural === 'oil') t.natural = 'none';
    t.surface = 'burning';
    t.surfaceUntil = state.clock + SURFACE_DURATION.burning;
  }
  const units: string[] = [];
  const burnedKeys = new Set(burned.map((t) => hexKey(t)));
  for (const u of state.units) {
    if (u.alive && burnedKeys.has(hexKey(u)) && !u.burnImmune) {
      units.push(u.id);
      applyStatus(state, u, { id: 'burning', stacks: 1, turns: 3 }, events);
    }
  }
  state.stats.reactions.ignite++;
  events.push({ type: 'reaction', kind: 'ignite', origin: { q: origin.q, r: origin.r }, tiles: burned.map((t) => ({ q: t.q, r: t.r })), units });
  addLog(
    state,
    'reaction',
    `🔥 油+火 连锁燃烧！${burned.length} 格起火，${units.length} 个单位着火`,
    `Oil ignites! ${burned.length} tiles Burning (chain), ${units.length} unit(s) set ablaze`,
  );
}

function makeSteam(state: BattleState, tiles: Tile[], origin: Hex, events: GameEvent[]): void {
  const fog: Tile[] = [];
  const seen = new Set<string>();
  for (const t of tiles) {
    setSurface(state, t, 'steam', SURFACE_DURATION.steam);
    seen.add(hexKey(t));
    fog.push(t);
  }
  for (const t of tiles) {
    for (const n of hexNeighbors(t)) {
      const nt = tileAt(state, n);
      const k = hexKey(n);
      if (nt && isWalkableTile(nt) && nt.surface === 'none' && !seen.has(k)) {
        seen.add(k);
        setSurface(state, nt, 'steam', SURFACE_DURATION.steam);
        fog.push(nt);
      }
    }
  }
  const fogKeys = new Set(fog.map((t) => hexKey(t)));
  const units = state.units.filter((u) => u.alive && fogKeys.has(hexKey(u))).map((u) => u.id);
  state.stats.reactions.steam++;
  events.push({ type: 'reaction', kind: 'steam', origin: { q: origin.q, r: origin.r }, tiles: fog.map((t) => ({ q: t.q, r: t.r })), units });
  addLog(state, 'reaction', `♨ 水+火 蒸汽迷雾笼罩 ${fog.length} 格（命中 −35%）`, `Steam Fog rises over ${fog.length} tiles (−35% accuracy)`);
}

function electrify(state: BattleState, caster: Unit, impact: Hex, events: GameEvent[]): void {
  const area = hexesWithin(impact, ELECTRIFY_RADIUS).filter((h) => tileAt(state, h));
  for (const h of area) (tileAt(state, h) as Tile).electrifiedUntil = state.clock + SURFACE_DURATION.electrified;
  const hit: string[] = [];
  const victims = state.units.filter((u) => u.alive && u.id !== caster.id && hexDistance(u, impact) <= ELECTRIFY_RADIUS);
  for (const v of victims) {
    const dmg = electrifyDamage(caster, v);
    if (dmg <= 0) continue;
    hit.push(v.id);
    applyDamage(state, v, dmg, 'lightning', `${caster.id}:electrify`, events, false);
    if (v.alive) applyStatus(state, v, { id: 'shocked', stacks: 1, turns: 1 }, events);
  }
  state.stats.reactions.electrify++;
  events.push({ type: 'reaction', kind: 'electrify', origin: { q: impact.q, r: impact.r }, tiles: area, units: hit });
  addLog(state, 'reaction', `⚡ 水+雷 感电扩散！波及 2 格内 ${hit.length} 个单位`, `Electrified! Splash hits ${hit.length} unit(s) within 2 hexes`);
}

function applyElement(state: BattleState, caster: Unit, skill: SkillDef, target: Hex, area: Hex[], events: GameEvent[]): void {
  const tiles = area.map((h) => tileAt(state, h) as Tile);
  if (skill.element === 'fire') {
    const oil = tiles.filter((t) => t.surface === 'oil');
    if (oil.length) ignite(state, oil, target, events);
    const water = tiles.filter((t) => t.surface === 'water');
    if (water.length) makeSteam(state, water, target, events);
  } else if (skill.element === 'water') {
    const floods = skill.surface === 'water';
    const steamSeeds: Tile[] = [];
    const wet: Tile[] = [];
    for (const t of tiles) {
      if (t.surface === 'burning') steamSeeds.push(t);
      else if (floods) {
        if (t.natural === 'oil') t.natural = 'none';
        setSurface(state, t, 'water', SURFACE_DURATION.water);
        wet.push(t);
      }
    }
    if (wet.length) events.push({ type: 'surface', tiles: wet.map((t) => ({ q: t.q, r: t.r })), surface: 'water' });
    if (steamSeeds.length) makeSteam(state, steamSeeds, target, events);
    const keys = new Set(tiles.map((t) => hexKey(t)));
    for (const u of floods ? state.units : []) {
      if (u.alive && keys.has(hexKey(u)) && statusStacks(u, 'burning') > 0) removeStatus(state, u, 'burning', events);
    }
  } else if (skill.element === 'oil') {
    const coated: Tile[] = [];
    for (const t of tiles) {
      if (t.surface === 'burning') t.surfaceUntil = state.clock + SURFACE_DURATION.burning;
      else {
        setSurface(state, t, 'oil', SURFACE_DURATION.oil);
        coated.push(t);
      }
    }
    if (coated.length) {
      events.push({ type: 'surface', tiles: coated.map((t) => ({ q: t.q, r: t.r })), surface: 'oil' });
      addLog(state, 'surface', `◆ ${coated.length} 格被油覆盖`, `${coated.length} tiles coated in oil`);
    }
  } else if (skill.element === 'lightning') {
    if (tiles.some((t) => t.surface === 'water')) electrify(state, caster, target, events);
  }
}

function tickSurfaces(state: BattleState): void {
  for (const k in state.tiles) {
    const t = state.tiles[k];
    if (t.surfaceUntil >= 0 && t.surfaceUntil <= state.clock) {
      t.surface = t.natural;
      t.surfaceUntil = -1;
    }
  }
}

// ──────────────────────────────────────────────────────────────── skills ──

/** Returns null when the skill can be used on `target`, otherwise a human-readable reason. */
export function canUseSkill(state: BattleState, u: Unit, skillId: string, target: Hex, ignoreActed = false): string | null {
  const skill = SKILLS[skillId];
  if (!skill || !u.skills.includes(skillId)) return 'unknown skill';
  if (!ignoreActed && state.turn && state.turn.unitId === u.id && state.turn.hasActed) return 'already acted';
  const cd = u.cooldowns[skillId] ?? 0;
  if (cd > 0) return `on cooldown (${cd})`;
  const tile = tileAt(state, target);
  if (!tile) return 'out of bounds';
  const dist = hexDistance(u, target);
  if (dist > skill.range || dist < (skill.minRange ?? 0)) return 'out of range';
  if (skill.target === 'self') return hexEquals(u, target) ? null : 'self only';
  const occupant = unitAt(state, target);
  if (skill.target === 'ally') return occupant && !isFoe(u, occupant) ? null : 'needs an ally';
  if (skill.target === 'enemy') {
    if (occupant && isFoe(u, occupant)) return null;
    if (skill.tile && !occupant && tile.base !== 'wall') return null;
    return 'needs an enemy';
  }
  return tile.base === 'wall' ? 'blocked' : null;
}

export function validSkillTargets(state: BattleState, u: Unit, skillId: string): Hex[] {
  const skill = SKILLS[skillId];
  if (!skill) return [];
  return hexesWithin(u, skill.range).filter((h) => canUseSkill(state, u, skillId, h, true) === null);
}

function resolveSkill(state: BattleState, caster: Unit, skill: SkillDef, target: Hex, events: GameEvent[]): void {
  const area = skillArea(state, skill, target);
  events.push({ type: 'skill', unitId: caster.id, skillId: skill.id, target: { q: target.q, r: target.r }, area });
  addLog(state, 'skill', `${caster.nameZh} ▸ ${skill.nameZh}`, `${caster.name} ▸ ${skill.name}`);
  const areaKeys = area.map((h) => hexKey(h));
  const inArea = (u: Unit) => areaKeys.includes(hexKey(u));
  const hostile = skill.target === 'enemy' || skill.target === 'area' || (skill.target === 'self' && skill.power > 0);

  if (hostile) {
    const victims = areaKeys
      .map((k) => unitAt(state, parseHexKey(k)))
      .filter((v): v is Unit => !!v && v.alive && isFoe(caster, v));
    for (const v of victims) {
      if (skill.power > 0) {
        if (!rollHit(state, caster, v, skill.accuracy)) {
          events.push({ type: 'miss', unitId: v.id, source: caster.id });
          const foggy = tileAt(state, v)?.surface === 'steam' || tileAt(state, caster)?.surface === 'steam';
          addLog(state, 'miss', `${v.nameZh} 躲开了${skill.nameZh}${foggy ? '（蒸汽迷雾）' : ''}`, `${v.name} evades ${skill.name}${foggy ? ' (steam fog)' : ''}`);
          continue;
        }
        applyDamage(state, v, computeDamage(caster, v, skill.power, skill.element), skill.element, caster.id, events, false);
      }
      if (v.alive && skill.statuses) for (const s of skill.statuses) applyStatus(state, v, s, events);
    }
  } else {
    const recipients =
      skill.target === 'self'
        ? state.units.filter((x) => x.alive && !isFoe(caster, x) && inArea(x))
        : [unitAt(state, target)].filter((x): x is Unit => !!x && !isFoe(caster, x));
    for (const r of recipients) {
      if (skill.shield) {
        r.shield = Math.max(r.shield, skill.shield.amount);
        r.shieldTurns = Math.max(r.shieldTurns, skill.shield.turns);
        events.push({ type: 'shield', unitId: r.id, amount: r.shield, turns: r.shieldTurns });
        addLog(state, 'shield', `${r.nameZh} 获得 ${skill.shield.amount} 点护盾`, `${r.name} gains a ${skill.shield.amount}-pt shield`);
      }
      if (skill.heal) {
        const amount = Math.min(skill.heal, r.maxHp - r.hp);
        r.hp += amount;
        events.push({ type: 'heal', unitId: r.id, amount });
        addLog(state, 'heal', `${r.nameZh} 回复 ${amount} 生命`, `${r.name} recovers ${amount} HP`);
      }
      if (skill.statuses) for (const s of skill.statuses) applyStatus(state, r, s, events);
      if (skill.cleanse) for (const c of skill.cleanse) removeStatus(state, r, c, events);
    }
  }
  applyElement(state, caster, skill, target, area, events);
}

// ───────────────────────────────────────────────────────────── boss phase ──

function freeTileNear(state: BattleState, col: number, row: number): Hex | null {
  const origin = offsetToAxial(col, row);
  for (let radius = 0; radius <= 4; radius++) {
    for (const h of hexesWithin(origin, radius)) {
      if (hexDistance(h, origin) !== radius) continue;
      if (isWalkableTile(tileAt(state, h)) && !unitAt(state, h)) return h;
    }
  }
  return null;
}

function enterPhase2(state: BattleState, boss: Unit, events: GameEvent[]): void {
  const P = BOSS_PHASE2;
  boss.phase = 2;
  boss.name = P.name;
  boss.nameZh = P.nameZh;
  boss.skills = [...P.skills];
  boss.cooldowns = {};
  boss.speed += P.speedBonus;
  boss.move = P.move;
  boss.resist = { ...P.resist };
  boss.burnImmune = false;
  boss.statuses = boss.statuses.filter((s) => !STATUS_DEFS[s.id].debuff);
  boss.shield = P.shield;
  boss.shieldTurns = P.shieldTurns;
  events.push({ type: 'phase', unitId: boss.id, phase: 2 });
  addLog(state, 'phase', `☄ 第二阶段 — ${P.nameZh}：风暴护盾 ${P.shield}，战场被淹没！`, `PHASE 2 — ${P.name}: storm shield ${P.shield}, the arena floods!`);
  events.push({ type: 'shield', unitId: boss.id, amount: boss.shield, turns: boss.shieldTurns });
  const flooded: Hex[] = [];
  for (const h of hexRing(boss, P.floodRadius)) {
    const t = tileAt(state, h);
    if (!isWalkableTile(t)) continue;
    t.natural = 'water';
    t.surface = 'water';
    t.surfaceUntil = -1;
    flooded.push({ q: h.q, r: h.r });
  }
  events.push({ type: 'surface', tiles: flooded, surface: 'water' });
  const ids: string[] = [];
  const tpl = ENEMY_TYPES[P.summonType];
  for (let i = 0; i < P.summonCount; i++) {
    const pt = state.summonPoints[i] ?? [state.cols - 2, 1 + i * (state.rows - 3)];
    const h = freeTileNear(state, pt[0], pt[1]);
    if (!h) continue;
    state.spawnCounter++;
    const u = makeUnit(tpl, 'enemy', uniqueId(state, tpl.id, true), h, { gauge: 50 });
    state.units.push(u);
    ids.push(u.id);
  }
  events.push({ type: 'summon', unitIds: ids });
  addLog(state, 'summon', `${ids.length} 只潮汐精魂响应召唤`, `${ids.length} Tide Wisps answer the Sovereign's call`);
}

function processPendingPhase(state: BattleState, events: GameEvent[]): void {
  const pending = state.pendingPhase;
  state.pendingPhase = [];
  for (const id of pending) {
    const boss = getUnit(state, id);
    if (boss && boss.alive && boss.phase === 1) enterPhase2(state, boss, events);
  }
}

// ─────────────────────────────────────────────────────────────── outcome ──

function setOutcome(state: BattleState, outcome: 'victory' | 'defeat', reason: string, events: GameEvent[]): void {
  if (state.outcome !== 'ongoing') return;
  state.outcome = outcome;
  state.outcomeReason = reason;
  state.activeId = null;
  state.turn = null;
  events.push({ type: 'outcome', outcome, reason });
  addLog(state, 'outcome', outcome === 'victory' ? '🏆 胜利' : '💀 失败', `${outcome === 'victory' ? 'VICTORY' : 'DEFEAT'} — ${reason}`);
}

export function checkOutcome(state: BattleState, events: GameEvent[]): void {
  if (state.outcome !== 'ongoing') return;
  const enemies = teamUnits(state, 'enemy');
  if (state.victory === 'boss') {
    const boss = state.units.find((u) => u.isBoss);
    if (boss && !boss.alive) return setOutcome(state, 'victory', 'The Elemental Lord has fallen', events);
  }
  if (enemies.length === 0) return setOutcome(state, 'victory', 'All foes routed', events);
  if (teamUnits(state, 'hero').length === 0) return setOutcome(state, 'defeat', 'All heroes have fallen', events);
}

// ─────────────────────────────────────────────────────────────── timeline ──

function pickReady(state: BattleState): Unit | undefined {
  const ready = state.units.filter((u) => u.alive && u.gauge >= 100);
  if (!ready.length) return undefined;
  ready.sort(
    (a, b) =>
      b.gauge - a.gauge ||
      effectiveSpeed(b) - effectiveSpeed(a) ||
      (a.team === b.team ? 0 : a.team === 'hero' ? -1 : 1) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return ready[0];
}

/** Begins the unit's turn. Returns false when the turn is consumed (stun / burned to death). */
function beginTurn(state: BattleState, u: Unit, events: GameEvent[]): boolean {
  u.turnsTaken++;
  state.stats.turns++;
  events.push({ type: 'turn', unitId: u.id, clock: state.clock });
  for (const k of Object.keys(u.cooldowns)) if (u.cooldowns[k] > 0) u.cooldowns[k] -= 1;
  if (u.shieldTurns > 0) {
    u.shieldTurns -= 1;
    if (u.shieldTurns === 0) u.shield = 0;
  }
  const tile = tileAt(state, u);
  if (tile?.surface === 'burning' && !u.burnImmune) applyStatus(state, u, { id: 'burning', stacks: 1, turns: 3 }, events);
  if (statusStacks(u, 'burning') > 0) {
    applyDamage(state, u, burnDotAmount(u), 'fire', 'burning', events, true);
    if (!u.alive) {
      processPendingPhase(state, events);
      checkOutcome(state, events);
      return false;
    }
    processPendingPhase(state, events);
  }
  if (statusStacks(u, 'stunned') > 0) {
    u.statuses = u.statuses.filter((s) => s.id !== 'stunned');
    events.push({ type: 'stunned', unitId: u.id });
    addLog(state, 'status', `${u.nameZh} 眩晕，跳过本回合`, `${u.name} is stunned and loses the turn`);
    tickStatuses(u);
    u.gauge -= 100;
    return false;
  }
  return true;
}

export function startNextTurn(state: BattleState, events: GameEvent[]): void {
  state.activeId = null;
  state.turn = null;
  for (let guard = 0; guard < 100000 && state.outcome === 'ongoing'; guard++) {
    const next = pickReady(state);
    if (!next) {
      state.clock += 1;
      for (const u of state.units) if (u.alive) u.gauge += effectiveSpeed(u);
      tickSurfaces(state);
      if (currentRound(state) > state.turnLimit) {
        setOutcome(state, 'defeat', `Turn limit (${state.turnLimit} rounds) exceeded`, events);
        return;
      }
      continue;
    }
    if (beginTurn(state, next, events)) {
      state.activeId = next.id;
      state.turn = { unitId: next.id, hasMoved: false, hasActed: false };
      return;
    }
  }
}

/** Predicts the next `n` actors (assuming every turn costs a full 100 gauge). */
export function predictTimeline(state: BattleState, n: number): string[] {
  if (state.outcome !== 'ongoing') return [];
  const sim = state.units
    .filter((u) => u.alive)
    .map((u) => ({ id: u.id, team: u.team, gauge: u.gauge, spd: effectiveSpeed(u) }));
  const out: string[] = [];
  if (state.activeId) {
    out.push(state.activeId);
    const a = sim.find((s) => s.id === state.activeId);
    if (a) a.gauge -= 100;
  }
  let guard = 0;
  while (out.length < n && sim.length && guard++ < 10000) {
    const ready = sim.filter((s) => s.gauge >= 100);
    if (!ready.length) {
      for (const s of sim) s.gauge += s.spd;
      continue;
    }
    ready.sort(
      (a, b) =>
        b.gauge - a.gauge ||
        b.spd - a.spd ||
        (a.team === b.team ? 0 : a.team === 'hero' ? -1 : 1) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    out.push(ready[0].id);
    ready[0].gauge -= 100;
  }
  return out;
}

function finishTurn(state: BattleState, u: Unit, events: GameEvent[]): void {
  const turn = state.turn;
  tickStatuses(u);
  u.gauge -= turn?.hasActed ? 100 : turn?.hasMoved ? 80 : 60;
  state.activeId = null;
  state.turn = null;
  if (state.outcome === 'ongoing') startNextTurn(state, events);
}

// ─────────────────────────────────────────────────────────────── commands ──

function readHex(h: unknown): Hex | null {
  if (!h || typeof h !== 'object') return null;
  const { q, r } = h as Hex;
  return Number.isInteger(q) && Number.isInteger(r) ? { q, r } : null;
}

/**
 * Commands may come from replays or external agents. Returns a copy holding only the known fields,
 * or null when one is missing or has the wrong type. Every field is read once, so what was checked is what runs.
 */
function normalizeCommand(input: Command): Command | null {
  if (!input || typeof input !== 'object') return null;
  const { t, unitId } = input;
  if (typeof unitId !== 'string') return null;
  if (t === 'end') return { t, unitId };
  if (t === 'move') {
    const to = readHex((input as { to?: unknown }).to);
    return to && { t, unitId, to };
  }
  if (t === 'skill') {
    const { skillId, target } = input as { skillId?: unknown; target?: unknown };
    const at = readHex(target);
    return at && typeof skillId === 'string' ? { t, unitId, skillId, target: at } : null;
  }
  return null;
}

export function applyCommand(state: BattleState, input: Command): DispatchResult {
  const events: GameEvent[] = [];
  const fail = (error: string): DispatchResult => ({ ok: false, error, events: [] });
  const cmd = normalizeCommand(input);
  if (!cmd) return fail('malformed command');
  if (state.outcome !== 'ongoing') return fail('battle is over');
  if (!state.activeId || cmd.unitId !== state.activeId || !state.turn) return fail('not this unit\'s turn');
  const u = getUnit(state, cmd.unitId) as Unit;
  const turn = state.turn;

  if (cmd.t === 'move') {
    if (turn.hasMoved) return fail('already moved');
    const budget = effectiveMove(u);
    const reach = reachableTiles(state, u, budget);
    const k = hexKey(cmd.to);
    if (!reach.has(k) || k === hexKey(u)) return fail('destination unreachable');
    const res = findPath(state, u, cmd.to, { moverId: u.id, maxCost: budget });
    if (!res || res.cost > budget) return fail('no path');
    u.q = cmd.to.q;
    u.r = cmd.to.r;
    turn.hasMoved = true;
    events.push({ type: 'move', unitId: u.id, path: res.path });
    addLog(state, 'move', `${u.nameZh} 移动 ${res.path.length - 1} 格（消耗 ${res.cost}）`, `${u.name} moves ${res.path.length - 1} hex (cost ${res.cost})`);
    if (!u.burnImmune && res.path.slice(1).some((h) => tileAt(state, h)?.surface === 'burning')) {
      applyStatus(state, u, { id: 'burning', stacks: 1, turns: 3 }, events);
    }
  } else if (cmd.t === 'skill') {
    const why = canUseSkill(state, u, cmd.skillId, cmd.target);
    if (why) return fail(why);
    const skill = SKILLS[cmd.skillId];
    turn.hasActed = true;
    if (skill.cooldown > 0) u.cooldowns[skill.id] = skill.cooldown;
    resolveSkill(state, u, skill, cmd.target, events);
  } else {
    addLog(state, 'system', `${u.nameZh} 结束回合`, `${u.name} ends the turn`);
  }

  state.commands.push(cmd);
  processPendingPhase(state, events);
  checkOutcome(state, events);
  if (state.outcome === 'ongoing' && state.activeId === u.id) {
    if (cmd.t === 'end' || !u.alive || (turn.hasMoved && turn.hasActed)) finishTurn(state, u, events);
  }
  return { ok: true, events };
}

// ─────────────────────────────────────────────────────────────── hashing ──

export function stateHash(state: BattleState): string {
  const canon = {
    clock: state.clock,
    rng: state.rng,
    outcome: state.outcome,
    active: state.activeId,
    units: state.units.map((u) => [u.id, u.q, u.r, u.hp, u.shield, u.gauge, u.alive, u.phase, u.statuses, u.cooldowns]),
    tiles: Object.keys(state.tiles).map((k) => {
      const t = state.tiles[k];
      return `${k}:${t.surface}:${t.surfaceUntil}`;
    }),
    log: state.log.length,
    commands: state.commands.length,
  };
  return fnv1a(JSON.stringify(canon));
}

export function replayCommands(ref: number | string | EncounterDef, seed: number, commands: Command[], opts: CreateBattleOptions = {}): BattleState {
  const state = createBattle(ref, seed, opts);
  for (const c of commands) {
    const r = applyCommand(state, c);
    if (!r.ok) throw new Error(`Replay diverged at command ${JSON.stringify(c)}: ${r.error}`);
  }
  return state;
}
