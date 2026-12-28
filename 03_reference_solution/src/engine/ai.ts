/**
 * Deterministic tactical AI (used by enemies, and by heroes in Auto-Battle).
 * Exhaustively scores every (destination, skill, target) combination with an
 * expected-value heuristic: damage, kills, statuses, elemental combos
 * (oil→fire chains, water→lightning splashes), friendly-fire avoidance and
 * hazard-aware positioning. No randomness: ties break on stable keys.
 */
import { ELECTRIFY_RADIUS, SKILLS, STATUS_DEFS } from './content.ts';
import {
  applyCommand,
  burnDotAmount,
  computeDamage,
  electrifyDamage,
  hitChance,
  skillArea,
  canUseSkill,
} from './battle.ts';
import { effectiveMove, isFoe, statusStacks, tileAt, getUnit } from './grid.ts';
import { hexDistance, hexKey, hexNeighbors, hexesWithin, parseHexKey } from './hex.ts';
import { findPath, reachableTiles } from './pathfinding.ts';
import type { BattleState, Command, GameEvent, Hex, SkillDef, StatusId, Tile, Unit } from './types.ts';

const STATUS_VALUE: Partial<Record<StatusId, number>> = { stunned: 16, weakened: 5, slowed: 4, shocked: 3 };

export interface PlannedAction {
  skillId: string;
  target: Hex;
  value: number;
}

export interface TurnPlan {
  dest: Hex;
  action: PlannedAction | null;
  score: number;
  commands: Command[];
}

function foesOf(state: BattleState, u: Unit): Unit[] {
  return state.units.filter((x) => x.alive && isFoe(u, x));
}

function alliesOf(state: BattleState, u: Unit): Unit[] {
  return state.units.filter((x) => x.alive && !isFoe(u, x));
}

function teamHasElementReady(units: Unit[], element: string, maxCd = 1): boolean {
  return units.some((x) => x.skills.some((s) => SKILLS[s].element === element && SKILLS[s].power > 0 && (x.cooldowns[s] ?? 0) <= maxCd));
}

function damagingRange(u: Unit): number {
  let r = 0;
  for (const s of u.skills) if (SKILLS[s].power > 0) r = Math.max(r, SKILLS[s].range + SKILLS[s].radius);
  return r;
}

function bestDamageVsFoes(state: BattleState, u: Unit): number {
  let best = 0;
  for (const f of foesOf(state, u)) {
    for (const s of u.skills) {
      const sk = SKILLS[s];
      if (sk.power > 0) best = Math.max(best, computeDamage(u, f, sk.power, sk.element));
    }
  }
  return best;
}

function oilRegion(state: BattleState, seeds: Tile[]): Set<string> {
  const seen = new Set(seeds.map((t) => hexKey(t)));
  const queue = [...seeds];
  while (queue.length) {
    const t = queue.shift() as Tile;
    for (const n of hexNeighbors(t)) {
      const nt = tileAt(state, n);
      const k = hexKey(n);
      if (nt && nt.surface === 'oil' && !seen.has(k)) {
        seen.add(k);
        queue.push(nt);
      }
    }
  }
  return seen;
}

function damageValue(dmg: number, chance: number, victim: Unit): number {
  const pool = victim.hp + victim.shield;
  let v = chance * Math.min(dmg, pool);
  if (dmg >= pool) v += chance * (25 + victim.maxHp * 0.15);
  v += chance * 8 * (1 - victim.hp / victim.maxHp);
  if (victim.isBoss) v *= 1.15;
  return v;
}

/** Expected value of `u` casting `skill` at `target` from its current (possibly hypothetical) position. */
export function evaluateSkill(state: BattleState, u: Unit, skill: SkillDef, target: Hex): number {
  const area = skillArea(state, skill, target);
  const areaKeys = new Set(area.map((h) => hexKey(h)));
  const tiles = area.map((h) => tileAt(state, h) as Tile);
  const allies = alliesOf(state, u);
  const foes = foesOf(state, u);
  const hostile = skill.target === 'enemy' || skill.target === 'area' || (skill.target === 'self' && skill.power > 0);
  let v = 0;

  if (hostile) {
    for (const f of foes) {
      if (!areaKeys.has(hexKey(f))) continue;
      const ch = skill.power > 0 ? hitChance(state, u, f, skill.accuracy) : 1;
      if (skill.power > 0) v += damageValue(computeDamage(u, f, skill.power, skill.element), ch, f);
      for (const s of skill.statuses ?? []) {
        if (statusStacks(f, s.id) < STATUS_DEFS[s.id].maxStacks) v += (STATUS_VALUE[s.id] ?? 3) * ch;
      }
    }
  } else {
    const recipients =
      skill.target === 'self' ? allies.filter((x) => areaKeys.has(hexKey(x))) : allies.filter((x) => x.q === target.q && x.r === target.r);
    for (const r of recipients) {
      const threatened = foes.some((f) => hexDistance(f, r) <= f.move + damagingRange(f));
      if (skill.shield) v += Math.max(0, skill.shield.amount - r.shield) * (threatened ? 0.55 : 0.12);
      if (skill.heal) v += Math.min(skill.heal, r.maxHp - r.hp) * (r.hp < r.maxHp * 0.5 ? 1.1 : 0.6);
      for (const s of skill.statuses ?? []) {
        if (statusStacks(r, s.id) >= STATUS_DEFS[s.id].maxStacks) continue;
        if (s.id === 'empowered') v += 2 + bestDamageVsFoes(state, r) * 0.45;
        else if (s.id === 'haste') v += 6;
        else v += 3;
      }
      for (const c of skill.cleanse ?? []) {
        if (statusStacks(r, c) > 0) v += c === 'burning' ? burnDotAmount(r) * 2 : 5;
      }
    }
  }

  // elemental terrain reactions
  if (skill.element === 'fire') {
    const oil = tiles.filter((t) => t.surface === 'oil');
    if (oil.length) {
      const region = oilRegion(state, oil);
      for (const x of state.units) {
        if (!x.alive || !region.has(hexKey(x)) || x.burnImmune) continue;
        const dot = burnDotAmount(x) * 2.2;
        if (isFoe(u, x)) v += statusStacks(x, 'burning') > 0 ? dot * 0.3 : dot;
        else v -= dot * 1.3 + 6;
      }
    }
  } else if (skill.element === 'water' && skill.surface === 'water') {
    const foesLightning = teamHasElementReady(foes, 'lightning', 2);
    const alliesLightning = teamHasElementReady(allies.filter((a) => a.id !== u.id), 'lightning', 1) || teamHasElementReady([u], 'lightning', 0);
    for (const x of state.units) {
      if (!x.alive || !areaKeys.has(hexKey(x))) continue;
      const burning = statusStacks(x, 'burning') > 0;
      if (isFoe(u, x)) {
        if (burning) v -= burnDotAmount(x) * 1.5;
        if (alliesLightning) v += 6;
      } else {
        if (burning) v += burnDotAmount(x) * 2;
        if (foesLightning) v -= 10;
      }
    }
  } else if (skill.element === 'oil') {
    const foesFire = teamHasElementReady(foes, 'fire', 1);
    const alliesFire = teamHasElementReady(allies, 'fire', 1);
    for (const x of state.units) {
      if (!x.alive || !areaKeys.has(hexKey(x))) continue;
      const onOil = tileAt(state, x)?.surface === 'oil';
      if (isFoe(u, x)) v += onOil ? 1 : 4 + (alliesFire && !x.burnImmune ? 7 : 0);
      else v -= foesFire ? 9 : 3;
    }
  } else if (skill.element === 'lightning') {
    if (tiles.some((t) => t.surface === 'water')) {
      for (const x of state.units) {
        if (!x.alive || x.id === u.id || hexDistance(x, target) > ELECTRIFY_RADIUS) continue;
        const dmg = electrifyDamage(u, x);
        if (dmg <= 0) continue;
        if (isFoe(u, x)) v += damageValue(dmg, 1, x) + 3;
        else v -= 1.4 * Math.min(dmg, x.hp) + (dmg >= x.hp + x.shield ? 50 : 0);
      }
    }
  }
  return v;
}

function candidateTargets(state: BattleState, u: Unit, skill: SkillDef): Hex[] {
  if (skill.target === 'self') return [{ q: u.q, r: u.r }];
  const inRange = (h: Hex) => hexDistance(u, h) <= skill.range;
  if (skill.target === 'ally') return alliesOf(state, u).filter(inRange).map((x) => ({ q: x.q, r: x.r }));
  const keys = new Set<string>();
  const foes = foesOf(state, u);
  for (const f of foes) for (const h of hexesWithin(f, skill.radius)) if (inRange(h)) keys.add(hexKey(h));
  if (skill.tile || skill.target === 'area') {
    // Every aim point whose area touches a reactive tile counts, also when that tile itself is out of range.
    for (const h of hexesWithin(u, skill.range + skill.radius)) {
      const t = tileAt(state, h);
      if (!t) continue;
      const reacts =
        (skill.element === 'fire' && (t.surface === 'oil' || t.surface === 'water')) ||
        (skill.element === 'lightning' && t.surface === 'water') ||
        ((skill.element === 'water' || skill.element === 'oil') && t.surface === 'burning');
      if (!reacts) continue;
      for (const aim of hexesWithin(h, skill.radius)) if (inRange(aim)) keys.add(hexKey(aim));
    }
    // dousing: water skills can put out allies who burn on otherwise dry ground
    if (skill.surface === 'water') {
      for (const a of alliesOf(state, u)) {
        if (statusStacks(a, 'burning') > 0) for (const h of hexesWithin(a, skill.radius)) if (inRange(h)) keys.add(hexKey(h));
      }
    }
  }
  return [...keys].sort().map(parseHexKey);
}

function bestActionAt(state: BattleState, u: Unit): PlannedAction | null {
  let best: PlannedAction | null = null;
  for (const skillId of u.skills) {
    if ((u.cooldowns[skillId] ?? 0) > 0) continue;
    const skill = SKILLS[skillId];
    for (const t of candidateTargets(state, u, skill)) {
      if (canUseSkill(state, u, skillId, t, true) !== null) continue;
      const value = evaluateSkill(state, u, skill, t);
      if (!best || value > best.value + 1e-9) best = { skillId, target: t, value };
    }
  }
  return best && best.value > 0.5 ? best : null;
}

function positionScore(state: BattleState, u: Unit, dest: Hex, cost: number, crossesFire: boolean): number {
  const foes = foesOf(state, u);
  if (!foes.length) return 0;
  const tile = tileAt(state, dest) as Tile;
  let s = -0.05 * cost;
  if (!u.burnImmune) {
    if (tile.surface === 'burning') s -= 30 + burnDotAmount(u);
    if (crossesFire) s -= 20;
  }
  if (tile.surface === 'oil' && teamHasElementReady(foes, 'fire', 1) && !u.burnImmune) s -= 7;
  if (tile.surface === 'water' && teamHasElementReady(foes, 'lightning', 2)) s -= u.team === 'hero' ? 12 : 6;
  const range = damagingRange(u);
  const nearest = Math.min(...foes.map((f) => hexDistance(f, dest)));
  const melee = range <= 2;
  if (tile.surface === 'steam' && !melee) s -= 3;
  if (melee) s -= nearest * 1.5;
  else {
    s -= Math.abs(nearest - 3.5) * 1.2;
    if (nearest <= 1) s -= 6;
  }
  const tank = u.skills.includes('bulwark') || u.isBoss;
  const weight = u.team === 'enemy' ? 0.08 : tank ? 0.06 : 0.22;
  for (const f of foes) {
    if (hexDistance(f, dest) <= f.move + damagingRange(f)) s -= weight * f.atk;
  }
  if (tank && u.team === 'hero') {
    for (const a of alliesOf(state, u)) if (a.id !== u.id && hexDistance(a, dest) === 1) s += 1.5;
  }
  return s;
}

/** Computes the full plan (move? → skill? → end) for the active unit. */
export function planTurn(state: BattleState): TurnPlan | null {
  if (state.outcome !== 'ongoing' || !state.activeId || !state.turn) return null;
  const u = getUnit(state, state.activeId) as Unit;
  const origin = { q: u.q, r: u.r };
  const turn = state.turn;
  const reach = turn.hasMoved
    ? new Map([[hexKey(u), { cost: 0, prev: null }]])
    : reachableTiles(state, u, effectiveMove(u));
  let best: { score: number; key: string; cost: number; action: PlannedAction | null } | null = null;
  try {
    for (const [k, info] of reach) {
      const dest = parseHexKey(k);
      // The previous candidate left the unit on its own tile; routes start where the unit really stands.
      u.q = origin.q;
      u.r = origin.r;
      // Judge the route the move command will really take, not just any route of equal cost.
      const path = k === hexKey(origin) ? [] : (findPath(state, u, dest, { moverId: u.id, maxCost: effectiveMove(u) })?.path ?? []);
      const crossesFire = path.slice(1).some((h) => tileAt(state, h)?.surface === 'burning');
      u.q = dest.q;
      u.r = dest.r;
      const pos = positionScore(state, u, dest, info.cost, crossesFire);
      const action = turn.hasActed ? null : bestActionAt(state, u);
      const score = pos + (action ? action.value : 0);
      if (
        !best ||
        score > best.score + 1e-9 ||
        (Math.abs(score - best.score) <= 1e-9 && (info.cost < best.cost || (info.cost === best.cost && k < best.key)))
      ) {
        best = { score, key: k, cost: info.cost, action };
      }
    }
  } finally {
    u.q = origin.q;
    u.r = origin.r;
  }
  if (!best) return null;
  const dest = parseHexKey(best.key);
  const commands: Command[] = [];
  if (dest.q !== origin.q || dest.r !== origin.r) commands.push({ t: 'move', unitId: u.id, to: dest });
  if (best.action) commands.push({ t: 'skill', unitId: u.id, skillId: best.action.skillId, target: best.action.target });
  // Moving and acting ends the turn by itself; a surplus `end` would hit the unit's next turn.
  const moves = turn.hasMoved || commands.some((c) => c.t === 'move');
  const acts = turn.hasActed || best.action !== null;
  if (!(moves && acts)) commands.push({ t: 'end', unitId: u.id });
  return { dest, action: best.action, score: best.score, commands };
}

/** Plans and executes the active unit's whole turn. */
export function runAiTurn(state: BattleState): GameEvent[] {
  const actor = state.activeId;
  // A unit can act twice in a row, so a turn is identified by its object, not by the unit id.
  const turn = state.turn;
  const plan = planTurn(state);
  const events: GameEvent[] = [];
  if (!plan || !actor) return events;
  for (const cmd of plan.commands) {
    if (state.turn !== turn) break;
    const r = applyCommand(state, cmd);
    events.push(...r.events);
  }
  if (state.turn === turn && state.outcome === 'ongoing') {
    events.push(...applyCommand(state, { t: 'end', unitId: actor }).events);
  }
  return events;
}

export interface AutoBattleOptions {
  /** 'ai' = heroes use the tactical AI, 'pass' = heroes end every turn (defeat tests). */
  heroPolicy?: 'ai' | 'pass';
  maxTurns?: number;
}

export function autoBattle(state: BattleState, opts: AutoBattleOptions = {}): BattleState {
  const policy = opts.heroPolicy ?? 'ai';
  const maxTurns = opts.maxTurns ?? 3000;
  for (let i = 0; i < maxTurns && state.outcome === 'ongoing' && state.activeId; i++) {
    const u = getUnit(state, state.activeId) as Unit;
    if (u.team === 'hero' && policy === 'pass') applyCommand(state, { t: 'end', unitId: u.id });
    else runAiTurn(state);
  }
  return state;
}

