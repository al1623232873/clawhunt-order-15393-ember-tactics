/**
 * Presentation-layer effects: a sequential task queue that turns engine events
 * into animations (tweens, projectiles, arcs, particles, floating numbers, banners)
 * while keeping a *display* copy of HP / surfaces in sync with the engine truth.
 * Uses its own LCG for cosmetic jitter so the engine RNG stream is never touched.
 */
import * as E from './engine/index.ts';
import type { BattleState, GameEvent, Hex, Status, Surface } from './engine/index.ts';
import { ELEMENT_COLORS, STATUS_COLORS } from './icons.ts';
import type { Sfx } from './audio.ts';
import { reasonZh } from './i18n.ts';

export interface DisplayUnit {
  id: string;
  wx: number;
  wy: number;
  hp: number;
  shield: number;
  shieldTurns: number;
  alpha: number;
  flash: number;
  flashColor: string;
  offX: number;
  offY: number;
  /** Statuses / boss phase as shown on screen; they follow the animation, not the engine. */
  statuses: Status[];
  phase: number;
}

export interface Floater {
  wx: number;
  wy: number;
  text: string;
  color: string;
  age: number;
  life: number;
  size: number;
}

export interface Particle {
  wx: number;
  wy: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  color: string;
  size: number;
  kind: 'ember' | 'spark' | 'puff' | 'drop' | 'shard';
}

export interface Projectile {
  fx: number;
  fy: number;
  tx: number;
  ty: number;
  t: number;
  color: string;
  kind: 'bolt' | 'orb' | 'arrow' | 'flask' | 'wave';
}

export interface Arc {
  points: Array<[number, number]>;
  age: number;
  life: number;
  color: string;
}

export interface Banner {
  text: string;
  sub: string;
  color: string;
  age: number;
  life: number;
  big: boolean;
}

interface Task {
  dur: number;
  elapsed: number;
  started: boolean;
  start?: () => void;
  update?: (t: number) => void;
  end?: () => void;
}

export function world(h: Hex): { x: number; y: number } {
  return E.hexToPixel(h, 1);
}

export class Fx {
  units = new Map<string, DisplayUnit>();
  surfaces = new Map<string, Surface>();
  floaters: Floater[] = [];
  particles: Particle[] = [];
  projectiles: Projectile[] = [];
  arcs: Arc[] = [];
  banners: Banner[] = [];
  tileFlash = new Map<string, { color: string; age: number; life: number }>();
  shake = 0;
  /** Hexes still crackling after an Electrify, keyed to the clock tick when they go quiet. */
  charged = new Map<string, number>();
  /** Full-screen colour wash (boss phase change). */
  tint: { color: string; age: number; life: number } | null = null;
  /** Set whenever a queued task starts, so the HUD can follow the animation. */
  changed = false;
  tasks: Task[] = [];
  speed = 1;
  seed = 0x2468ace;
  eventCounts: Record<string, number> = {};
  sfx: Sfx;
  getState: () => BattleState;

  constructor(sfx: Sfx, getState: () => BattleState) {
    this.sfx = sfx;
    this.getState = getState;
  }

  rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  get busy(): boolean {
    return this.tasks.length > 0;
  }

  reset(state: BattleState): void {
    this.units.clear();
    this.surfaces.clear();
    this.floaters = [];
    this.particles = [];
    this.projectiles = [];
    this.arcs = [];
    this.banners = [];
    this.tasks = [];
    this.tileFlash.clear();
    this.charged.clear();
    this.tint = null;
    this.shake = 0;
    this.sync(state);
  }

  /** Snap display state to engine truth. */
  sync(state: BattleState): void {
    for (const u of state.units) {
      let d = this.units.get(u.id);
      const p = world(u);
      if (!d) {
        d = { id: u.id, wx: p.x, wy: p.y, hp: u.hp, shield: u.shield, shieldTurns: u.shieldTurns, alpha: u.alive ? 1 : 0, flash: 0, flashColor: '#fff', offX: 0, offY: 0, statuses: [], phase: u.phase };
        this.units.set(u.id, d);
      }
      d.wx = p.x;
      d.wy = p.y;
      d.hp = u.hp;
      d.shield = u.shield;
      d.shieldTurns = u.shieldTurns;
      d.alpha = u.alive ? 1 : 0;
      d.offX = 0;
      d.offY = 0;
      d.statuses = u.statuses.map((s) => ({ ...s }));
      d.phase = u.phase;
    }
    this.charged.clear();
    for (const k in state.tiles) {
      const t = state.tiles[k];
      this.surfaces.set(k, t.surface);
      if (t.electrifiedUntil > state.clock) this.charged.set(k, t.electrifiedUntil);
    }
  }

  private add(dur: number, t: Omit<Task, 'dur' | 'elapsed' | 'started'>): void {
    this.tasks.push({ dur: Math.max(0, dur / this.speed), elapsed: 0, started: false, ...t });
  }

  float(h: { x: number; y: number }, text: string, color: string, size = 1, life = 1100): void {
    // Stack above labels that just appeared on the same unit instead of printing over them.
    let wy = h.y - 0.4;
    for (const f of this.floaters) {
      if (f.age < 650 && Math.abs(f.wx - h.x) < 0.8 && Math.abs(f.wy - wy) < 0.38) wy = f.wy - 0.4;
    }
    this.floaters.push({ wx: h.x, wy, text, color, age: 0, life, size });
  }

  burstParticles(c: { x: number; y: number }, n: number, color: string, kind: Particle['kind'], speed = 1.6): void {
    for (let i = 0; i < n; i++) {
      const a = this.rand() * Math.PI * 2;
      const s = (0.3 + this.rand()) * speed;
      this.particles.push({
        wx: c.x,
        wy: c.y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - (kind === 'ember' ? 0.8 : 0),
        age: 0,
        life: 500 + this.rand() * 600,
        color,
        size: kind === 'puff' ? 0.25 + this.rand() * 0.2 : 0.05 + this.rand() * 0.06,
        kind,
      });
    }
    if (this.particles.length > 600) this.particles.splice(0, this.particles.length - 600);
  }

  banner(text: string, sub: string, color: string, big = false, life = 1200): void {
    // 1.2 s at 1x, 0.3 s with fast=1 (v3 §2).
    this.banners.push({ text, sub, color, age: 0, life: life / Math.min(4, this.speed), big });
    if (this.banners.length > 3) this.banners.shift();
  }

  enqueue(events: GameEvent[], state: BattleState): void {
    for (const ev of events) {
      this.eventCounts[ev.type] = (this.eventCounts[ev.type] ?? 0) + 1;
      if (ev.type === 'reaction') this.eventCounts[`reaction:${ev.kind}`] = (this.eventCounts[`reaction:${ev.kind}`] ?? 0) + 1;
      this.taskFor(ev, state);
    }
  }

  private unitWorld(id: string): { x: number; y: number } {
    const d = this.units.get(id);
    return d ? { x: d.wx, y: d.wy } : { x: 0, y: 0 };
  }

  private taskFor(ev: GameEvent, state: BattleState): void {
    switch (ev.type) {
      case 'turn': {
        const u = E.getUnit(state, ev.unitId);
        this.add(u?.team === 'enemy' ? 160 : 90, { start: () => this.sfx.play('turn') });
        break;
      }
      case 'move': {
        const pts = ev.path.map(world);
        const d = () => this.units.get(ev.unitId);
        this.add(Math.max(1, pts.length - 1) * 120, {
          start: () => this.sfx.play('move'),
          update: (t) => {
            const du = d();
            if (!du || pts.length < 2) return;
            const f = t * (pts.length - 1);
            const i = Math.min(pts.length - 2, Math.floor(f));
            const k = f - i;
            du.wx = pts[i].x + (pts[i + 1].x - pts[i].x) * k;
            du.wy = pts[i].y + (pts[i + 1].y - pts[i].y) * k;
            du.offY = -Math.abs(Math.sin(f * Math.PI)) * 0.12;
          },
          end: () => {
            const du = d();
            if (du) {
              du.wx = pts[pts.length - 1].x;
              du.wy = pts[pts.length - 1].y;
              du.offY = 0;
            }
          },
        });
        break;
      }
      case 'skill': {
        const skill = E.SKILLS[ev.skillId];
        const from = this.unitWorld(ev.unitId);
        const to = world(ev.target);
        const color = ELEMENT_COLORS[skill.element];
        const dist = Math.hypot(to.x - from.x, to.y - from.y);
        const ranged = dist > 1.9 && skill.target !== 'ally' && skill.target !== 'self';
        const kind: Projectile['kind'] =
          skill.element === 'lightning' ? 'bolt' : skill.element === 'oil' ? 'flask' : skill.element === 'water' ? 'wave' : skill.element === 'fire' ? 'orb' : 'arrow';
        let proj: Projectile | null = null;
        this.add(ranged ? 160 + dist * 45 : 200, {
          start: () => {
            this.float({ x: from.x, y: from.y - 0.5 }, `${skill.nameZh} ${skill.name}`, color, 0.85, 1300);
            this.sfx.play(skill.element === 'fire' ? 'fire' : skill.element === 'water' ? 'water' : skill.element === 'lightning' ? 'zap' : skill.element === 'oil' ? 'oil' : skill.shield ? 'shield' : 'select');
            if (ranged) {
              proj = { fx: from.x, fy: from.y, tx: to.x, ty: to.y, t: 0, color, kind };
              this.projectiles.push(proj);
            }
          },
          update: (t) => {
            if (proj) proj.t = t;
            else if (skill.target === 'enemy') {
              const du = this.units.get(ev.unitId);
              if (du) {
                const s = Math.sin(t * Math.PI) * 0.35;
                du.offX = ((to.x - from.x) / (dist || 1)) * s;
                du.offY = ((to.y - from.y) / (dist || 1)) * s;
              }
            }
          },
          end: () => {
            if (proj) this.projectiles = this.projectiles.filter((p) => p !== proj);
            const du = this.units.get(ev.unitId);
            if (du) {
              du.offX = 0;
              du.offY = 0;
            }
            for (const h of ev.area) {
              const w = world(h);
              this.tileFlash.set(E.hexKey(h), { color, age: 0, life: 450 });
              if (skill.power > 0 || skill.surface) this.burstParticles(w, skill.radius > 0 ? 5 : 10, color, skill.element === 'water' ? 'drop' : skill.element === 'fire' ? 'ember' : 'spark');
            }
          },
        });
        break;
      }
      case 'damage': {
        this.add(110, {
          start: () => {
            const du = this.units.get(ev.unitId);
            if (!du) return;
            du.hp = Math.max(0, du.hp - ev.amount);
            du.shield = Math.max(0, du.shield - ev.absorbed);
            du.flash = 1;
            du.flashColor = ELEMENT_COLORS[ev.element];
            const p = { x: du.wx, y: du.wy };
            if (ev.amount > 0) this.float(p, `-${ev.amount}`, ELEMENT_COLORS[ev.element], 1.25);
            if (ev.absorbed > 0) this.float({ x: p.x + 0.3, y: p.y - 0.2 }, `🛡${ev.absorbed}`, '#9fe8ff', 0.9);
            if (ev.amount === 0 && ev.absorbed === 0) this.float(p, 'IMMUNE', '#cccccc', 0.9);
            this.burstParticles(p, 6, ELEMENT_COLORS[ev.element], 'shard', 1.2);
            this.sfx.play('hit');
            this.shake = Math.max(this.shake, 3);
          },
        });
        break;
      }
      case 'miss':
        this.add(90, {
          start: () => {
            this.float(this.unitWorld(ev.unitId), 'MISS', '#d9d9d9', 1);
            this.sfx.play('miss');
          },
        });
        break;
      case 'dot':
        this.add(260, {
          start: () => {
            const du = this.units.get(ev.unitId);
            if (!du) return;
            du.hp = Math.max(0, du.hp - ev.amount);
            du.flash = 1;
            du.flashColor = '#ff6a2a';
            this.float({ x: du.wx, y: du.wy }, `-${ev.amount} 燃烧`, '#ff8a3a', 1.1);
            this.burstParticles({ x: du.wx, y: du.wy }, 10, '#ff8a3a', 'ember');
            this.sfx.play('fire');
          },
        });
        break;
      case 'heal':
        this.add(140, {
          start: () => {
            const du = this.units.get(ev.unitId);
            if (!du) return;
            du.hp += ev.amount;
            this.float({ x: du.wx, y: du.wy }, `+${ev.amount}`, '#7dff9b', 1.1);
            this.sfx.play('heal');
          },
        });
        break;
      case 'shield':
        this.add(110, {
          start: () => {
            const du = this.units.get(ev.unitId);
            if (!du) return;
            du.shield = ev.amount;
            du.shieldTurns = ev.turns;
            this.float({ x: du.wx, y: du.wy - 0.1 }, `🛡 ${ev.amount}`, '#9fe8ff', 0.95);
            this.burstParticles({ x: du.wx, y: du.wy }, 8, '#9fe8ff', 'spark', 1);
            this.sfx.play('shield');
          },
        });
        break;
      case 'status': {
        const def = E.STATUS_DEFS[ev.status];
        const turns = E.getUnit(state, ev.unitId)?.statuses.find((s) => s.id === ev.status)?.turns ?? 1;
        this.add(50, {
          start: () => {
            const du = this.units.get(ev.unitId);
            if (du) du.statuses = [...du.statuses.filter((s) => s.id !== ev.status), { id: ev.status, stacks: ev.stacks, turns }];
            this.float(this.unitWorld(ev.unitId), `${def.nameZh}${def.maxStacks > 1 ? '×' + ev.stacks : ''}`, STATUS_COLORS[ev.status], 0.8);
          },
        });
        break;
      }
      case 'cleanse':
        this.add(40, {
          start: () => {
            const du = this.units.get(ev.unitId);
            if (du) du.statuses = du.statuses.filter((s) => s.id !== ev.status);
            this.float(this.unitWorld(ev.unitId), `✓ ${E.STATUS_DEFS[ev.status].nameZh}`, '#bfffd0', 0.8);
          },
        });
        break;
      case 'stunned':
        this.add(380, {
          start: () => {
            this.float(this.unitWorld(ev.unitId), '眩晕 STUNNED', '#ffffff', 1);
            this.sfx.play('miss');
          },
        });
        break;
      case 'surface': {
        const surf = ev.surface;
        this.add(140, {
          start: () => {
            for (const h of ev.tiles) {
              this.surfaces.set(E.hexKey(h), surf);
              if (surf === 'water') this.burstParticles(world(h), 3, '#7cc8ff', 'drop', 0.8);
            }
          },
        });
        break;
      }
      case 'reaction': {
        const tiles = ev.tiles;
        const origin = world(ev.origin);
        if (ev.kind === 'ignite') {
          const ordered = [...tiles].sort((a, b) => E.hexDistance(a, ev.origin) - E.hexDistance(b, ev.origin));
          this.add(320 + ordered.length * 35, {
            start: () => {
              this.banner(`🔥 连锁燃烧 CHAIN IGNITION ×${tiles.length}`, `油+火：${ev.units.length} 个单位着火，每次行动前掉 15% 生命`, '#ff8a3a');
              this.sfx.play('ignite');
              this.shake = Math.max(this.shake, 6);
            },
            update: (t) => {
              const n = Math.ceil(t * ordered.length);
              for (let i = 0; i < n; i++) {
                const k = E.hexKey(ordered[i]);
                if (this.surfaces.get(k) !== 'burning') {
                  this.surfaces.set(k, 'burning');
                  this.burstParticles(world(ordered[i]), 8, '#ffb347', 'ember', 1.4);
                  this.tileFlash.set(k, { color: '#ffcf6a', age: 0, life: 500 });
                }
              }
            },
          });
        } else if (ev.kind === 'electrify') {
          const targets = ev.units.map((id) => this.unitWorld(id));
          this.add(560, {
            start: () => {
              this.banner(`⚡ 感电扩散 ELECTRIFIED ×${ev.units.length}`, '水+雷：水会导电，2 格内敌我都触电、变慢（放雷的人除外）', '#ffe14d');
              this.sfx.play('zap');
              this.shake = Math.max(this.shake, 7);
              for (const h of tiles) {
                const k = E.hexKey(h);
                this.tileFlash.set(k, { color: '#fff59a', age: 0, life: 700 });
                this.charged.set(k, E.tileAt(state, h)?.electrifiedUntil ?? -1);
              }
              for (const t of targets) this.arcs.push({ points: this.jagged(origin, t), age: 0, life: 520, color: '#fff7a8' });
              this.burstParticles(origin, 18, '#fff59a', 'spark', 2.2);
            },
          });
        } else {
          this.add(380, {
            start: () => {
              this.banner(`♨ 蒸汽迷雾 STEAM FOG ×${tiles.length}`, '水+火：起雾了，雾里命中率 −35%', '#e8f4ff');
              this.sfx.play('steam');
              for (const h of tiles) {
                this.surfaces.set(E.hexKey(h), 'steam');
                this.burstParticles(world(h), 3, 'rgba(235,245,255,0.8)', 'puff', 0.5);
              }
            },
          });
        }
        break;
      }
      case 'death':
        this.add(380, {
          start: () => this.sfx.play('death'),
          update: (t) => {
            const du = this.units.get(ev.unitId);
            if (du) du.alpha = 1 - t;
          },
          end: () => {
            const du = this.units.get(ev.unitId);
            if (du) {
              du.alpha = 0;
              this.burstParticles({ x: du.wx, y: du.wy }, 16, '#777', 'puff', 0.7);
            }
          },
        });
        break;
      case 'phase': {
        const u = E.getUnit(state, ev.unitId);
        this.add(1500, {
          start: () => {
            this.banner('☄ 第二阶段 PHASE 2', u ? `${u.nameZh} · 风暴护盾与洪潮` : '元素领主蜕变', '#6fd3ff', true);
            this.tint = { color: '64,170,255', age: 0, life: 1500 / Math.min(4, this.speed) };
            this.sfx.play('phase');
            this.shake = 14;
            const du = this.units.get(ev.unitId);
            if (du) {
              du.phase = 2;
              du.statuses = du.statuses.filter((s) => !E.STATUS_DEFS[s.id].debuff);
              du.flash = 1;
              du.flashColor = '#6fd3ff';
              this.burstParticles({ x: du.wx, y: du.wy }, 40, '#8fe3ff', 'spark', 3);
            }
          },
        });
        break;
      }
      case 'summon': {
        for (const id of ev.unitIds) {
          const u = E.getUnit(state, id);
          if (u && !this.units.has(id)) {
            const p = world(u);
            this.units.set(id, { id, wx: p.x, wy: p.y, hp: u.maxHp, shield: 0, shieldTurns: 0, alpha: 0, flash: 0, flashColor: '#fff', offX: 0, offY: 0, statuses: [], phase: u.phase });
          }
        }
        this.add(450, {
          update: (t) => {
            for (const id of ev.unitIds) {
              const du = this.units.get(id);
              if (du) du.alpha = t;
            }
          },
          start: () => {
            for (const id of ev.unitIds) {
              const du = this.units.get(id);
              if (du) this.burstParticles({ x: du.wx, y: du.wy }, 14, '#6fd3ff', 'drop', 1.4);
            }
          },
        });
        break;
      }
      case 'outcome':
        this.add(250, {
          start: () => {
            this.sfx.play(ev.outcome === 'victory' ? 'victory' : 'defeat');
            this.banner(ev.outcome === 'victory' ? '🏆 胜利 VICTORY' : '💀 失败 DEFEAT', reasonZh(ev.reason), ev.outcome === 'victory' ? '#ffd76a' : '#ff6a6a', true);
          },
        });
        break;
    }
  }

  private jagged(a: { x: number; y: number }, b: { x: number; y: number }): Array<[number, number]> {
    const pts: Array<[number, number]> = [[a.x, a.y]];
    const n = 6;
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const nx = -(b.y - a.y);
      const ny = b.x - a.x;
      const j = (this.rand() - 0.5) * 0.35;
      pts.push([a.x + (b.x - a.x) * t + nx * j, a.y + (b.y - a.y) * t + ny * j]);
    }
    pts.push([b.x, b.y]);
    return pts;
  }

  update(dtMs: number): boolean {
    let budget = dtMs;
    let finished = false;
    while (this.tasks.length && budget >= 0) {
      const t = this.tasks[0];
      if (!t.started) {
        t.started = true;
        this.changed = true;
        t.start?.();
      }
      const need = t.dur - t.elapsed;
      const step = Math.min(need, budget);
      t.elapsed += step;
      budget -= step;
      t.update?.(t.dur > 0 ? Math.min(1, t.elapsed / t.dur) : 1);
      if (t.elapsed >= t.dur - 1e-6) {
        t.end?.();
        this.tasks.shift();
        if (!this.tasks.length) finished = true;
        if (budget <= 0) break;
      } else break;
    }
    const s = dtMs / 1000;
    for (const f of this.floaters) {
      f.age += dtMs;
      f.wy -= s * 0.55;
    }
    this.floaters = this.floaters.filter((f) => f.age < f.life);
    for (const p of this.particles) {
      p.age += dtMs;
      p.wx += p.vx * s;
      p.wy += p.vy * s;
      if (p.kind === 'ember') p.vy -= s * 0.6;
      else if (p.kind === 'drop' || p.kind === 'shard') p.vy += s * 3;
      else if (p.kind === 'puff') {
        p.vx *= 0.96;
        p.vy = p.vy * 0.96 - s * 0.2;
      }
    }
    this.particles = this.particles.filter((p) => p.age < p.life);
    for (const a of this.arcs) a.age += dtMs;
    this.arcs = this.arcs.filter((a) => a.age < a.life);
    for (const b of this.banners) b.age += dtMs;
    this.banners = this.banners.filter((b) => b.age < b.life);
    for (const [k, f] of this.tileFlash) {
      f.age += dtMs;
      if (f.age >= f.life) this.tileFlash.delete(k);
    }
    for (const d of this.units.values()) d.flash = Math.max(0, d.flash - s * 3);
    this.shake = Math.max(0, this.shake - s * 30);
    if (this.tint) {
      this.tint.age += dtMs;
      if (this.tint.age >= this.tint.life) this.tint = null;
    }
    return finished;
  }

  /** Ambient embers from burning tiles (cosmetic only). */
  ambient(dtMs: number): void {
    for (const [k, surf] of this.surfaces) {
      if (surf !== 'burning') continue;
      if (this.rand() < dtMs / 260) {
        const h = E.parseHexKey(k);
        const w = world(h);
        this.particles.push({
          wx: w.x + (this.rand() - 0.5) * 0.9,
          wy: w.y + (this.rand() - 0.3) * 0.6,
          vx: (this.rand() - 0.5) * 0.2,
          vy: -0.5 - this.rand() * 0.6,
          age: 0,
          life: 700 + this.rand() * 500,
          color: this.rand() < 0.5 ? '#ffb347' : '#ff6a2a',
          size: 0.04 + this.rand() * 0.04,
          kind: 'ember',
        });
      }
    }
    if (this.particles.length > 600) this.particles.splice(0, this.particles.length - 600);
  }
}
