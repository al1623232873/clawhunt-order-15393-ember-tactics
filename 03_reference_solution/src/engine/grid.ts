/**
 * Grid queries shared by the engine, AI and renderer.
 */
import { BASE_MOVE_COST } from './content.ts';
import { hexKey } from './hex.ts';
import type { BattleState, Hex, Team, Tile, Unit } from './types.ts';

export function tileAt(state: BattleState, h: Hex): Tile | undefined {
  return state.tiles[hexKey(h)];
}

export function isWalkableTile(tile: Tile | undefined): tile is Tile {
  return !!tile && tile.base !== 'wall';
}

export function tileMoveCost(tile: Tile): number {
  const base = BASE_MOVE_COST[tile.base];
  return base + (tile.surface === 'water' ? 1 : 0);
}

export function livingUnits(state: BattleState): Unit[] {
  return state.units.filter((u) => u.alive);
}

export function unitAt(state: BattleState, h: Hex): Unit | undefined {
  return state.units.find((u) => u.alive && u.q === h.q && u.r === h.r);
}

export function getUnit(state: BattleState, id: string): Unit | undefined {
  return state.units.find((u) => u.id === id);
}

export function teamUnits(state: BattleState, team: Team): Unit[] {
  return state.units.filter((u) => u.alive && u.team === team);
}

export function isFoe(a: Unit, b: Unit): boolean {
  return a.team !== b.team;
}

export function statusStacks(u: Unit, id: string): number {
  const s = u.statuses.find((x) => x.id === id);
  return s ? s.stacks : 0;
}

export function effectiveSpeed(u: Unit): number {
  const v = u.speed + 3 * statusStacks(u, 'haste') - 2 * statusStacks(u, 'slowed') - 3 * statusStacks(u, 'shocked');
  return Math.max(3, v);
}

export function effectiveMove(u: Unit): number {
  return Math.max(1, u.move - statusStacks(u, 'slowed'));
}

export function damageMultiplier(u: Unit): number {
  return Math.max(0.25, 1 + 0.2 * statusStacks(u, 'empowered') - 0.15 * statusStacks(u, 'weakened'));
}
