/**
 * Hex A* pathfinding + Dijkstra reachability with terrain movement costs.
 *   plain/moss = 1, brush = 2, rubble = 3, water surface = +1, wall = impassable.
 * Living units block tiles (the mover itself excluded).
 */
import { hexDistance, hexEquals, hexKey, hexNeighbors, parseHexKey } from './hex.ts';
import { isWalkableTile, tileAt, tileMoveCost } from './grid.ts';
import type { BattleState, Hex, Unit } from './types.ts';

interface HeapNode {
  key: string;
  f: number;
  h: number;
  seq: number;
}

/** Minimal binary min-heap ordered by (f, h, seq) so ties resolve deterministically. */
class MinHeap {
  items: HeapNode[] = [];
  push(n: HeapNode): void {
    const a = this.items;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (less(a[i], a[p])) {
        [a[i], a[p]] = [a[p], a[i]];
        i = p;
      } else break;
    }
  }
  pop(): HeapNode | undefined {
    const a = this.items;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop() as HeapNode;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && less(a[l], a[m])) m = l;
        if (r < a.length && less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
  get size(): number {
    return this.items.length;
  }
}

function less(a: HeapNode, b: HeapNode): boolean {
  if (a.f !== b.f) return a.f < b.f;
  if (a.h !== b.h) return a.h < b.h;
  return a.seq < b.seq;
}

function occupiedKeys(state: BattleState, moverId?: string): Set<string> {
  const s = new Set<string>();
  for (const u of state.units) if (u.alive && u.id !== moverId) s.add(hexKey(u));
  return s;
}

export interface PathResult {
  path: Hex[];
  cost: number;
  expanded: number;
}

/**
 * A* from `from` to `to`. Returns the full path including both endpoints, or null if unreachable.
 */
export function findPath(
  state: BattleState,
  from: Hex,
  to: Hex,
  opts: { moverId?: string; maxCost?: number } = {},
): PathResult | null {
  const goal = tileAt(state, to);
  if (!isWalkableTile(goal)) return null;
  const blocked = occupiedKeys(state, opts.moverId);
  const goalKey = hexKey(to);
  if (blocked.has(goalKey)) return null;
  if (hexEquals(from, to)) return { path: [{ q: from.q, r: from.r }], cost: 0, expanded: 0 };

  const startKey = hexKey(from);
  const g = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, string>();
  const closed = new Set<string>();
  const heap = new MinHeap();
  let seq = 0;
  heap.push({ key: startKey, f: hexDistance(from, to), h: hexDistance(from, to), seq: seq++ });
  let expanded = 0;
  const maxCost = opts.maxCost ?? Number.POSITIVE_INFINITY;

  while (heap.size > 0) {
    const cur = heap.pop() as HeapNode;
    if (closed.has(cur.key)) continue;
    closed.add(cur.key);
    expanded++;
    if (cur.key === goalKey) {
      const path: Hex[] = [];
      let k: string | undefined = goalKey;
      while (k) {
        path.push(parseHexKey(k));
        k = prev.get(k);
      }
      path.reverse();
      return { path, cost: g.get(goalKey) as number, expanded };
    }
    const curHex = parseHexKey(cur.key);
    const curG = g.get(cur.key) as number;
    for (const n of hexNeighbors(curHex)) {
      const nk = hexKey(n);
      if (closed.has(nk) || blocked.has(nk)) continue;
      const tile = tileAt(state, n);
      if (!isWalkableTile(tile)) continue;
      const ng = curG + tileMoveCost(tile);
      if (ng > maxCost) continue;
      if (ng < (g.get(nk) ?? Number.POSITIVE_INFINITY)) {
        g.set(nk, ng);
        prev.set(nk, cur.key);
        const h = hexDistance(n, to);
        heap.push({ key: nk, f: ng + h, h, seq: seq++ });
      }
    }
  }
  return null;
}

export interface ReachInfo {
  cost: number;
  prev: string | null;
}

/** Dijkstra flood of every tile the unit can end its move on within `budget` movement points. */
export function reachableTiles(state: BattleState, unit: Unit, budget: number): Map<string, ReachInfo> {
  const blocked = occupiedKeys(state, unit.id);
  const startKey = hexKey(unit);
  const out = new Map<string, ReachInfo>([[startKey, { cost: 0, prev: null }]]);
  const heap = new MinHeap();
  let seq = 0;
  heap.push({ key: startKey, f: 0, h: 0, seq: seq++ });
  const done = new Set<string>();
  while (heap.size > 0) {
    const cur = heap.pop() as HeapNode;
    if (done.has(cur.key)) continue;
    done.add(cur.key);
    const curCost = (out.get(cur.key) as ReachInfo).cost;
    for (const n of hexNeighbors(parseHexKey(cur.key))) {
      const nk = hexKey(n);
      if (blocked.has(nk) || done.has(nk)) continue;
      const tile = tileAt(state, n);
      if (!isWalkableTile(tile)) continue;
      const nc = curCost + tileMoveCost(tile);
      if (nc > budget) continue;
      const existing = out.get(nk);
      if (!existing || nc < existing.cost) {
        out.set(nk, { cost: nc, prev: cur.key });
        heap.push({ key: nk, f: nc, h: 0, seq: seq++ });
      }
    }
  }
  return out;
}

export function pathFromReach(reach: Map<string, ReachInfo>, targetKey: string): Hex[] {
  const path: Hex[] = [];
  let k: string | null = targetKey;
  while (k) {
    path.push(parseHexKey(k));
    k = reach.get(k)?.prev ?? null;
  }
  return path.reverse();
}
