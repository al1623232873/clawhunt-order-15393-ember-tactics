/**
 * Canvas 2D renderer: cached terrain layer + animated surfaces, highlights,
 * unit tokens, projectiles, lightning arcs, particles, floating text and banners.
 */
import * as E from './engine/index.ts';
import type { BattleState, Hex, Tile, Unit } from './engine/index.ts';
import { STATUS_COLORS, STATUS_GLYPH, UNIT_GLYPH, drawGlyph } from './icons.ts';
import type { Fx } from './fx.ts';

const SQRT3 = Math.sqrt(3);
const TERRAIN_FILL: Record<string, [string, string]> = {
  plain: ['#3d3934', '#47423b'],
  moss: ['#344430', '#3f5238'],
  brush: ['#2b4527', '#35552f'],
  rubble: ['#4a4540', '#57514a'],
  wall: ['#1d1c22', '#2a2830'],
};

export interface Forecast {
  text: string;
  color: string;
}

export interface RenderView {
  state: BattleState;
  fx: Fx;
  activeId: string | null;
  showReach: Set<string>;
  showTargets: Set<string>;
  aoe: Hex[];
  aoeColor: string;
  friendlyFireIds: Set<string>;
  path: Hex[];
  /** Movement cost label for the hovered path, and whether that path crosses fire. */
  pathLabel: string;
  pathBurns: boolean;
  /** Predicted outcome per affected unit while aiming. */
  forecast: Map<string, Forecast>;
  cursor: Hex | null;
  /** The hex the lesson asks for. */
  hint: Hex | null;
  hoverId: string | null;
  time: number;
}

function hash2(q: number, r: number, salt: number): number {
  let h = Math.imul(q * 374761393 + r * 668265263 + salt * 2246822519, 3266489917);
  h ^= h >>> 15;
  return ((h >>> 0) % 10000) / 10000;
}

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  terrain: HTMLCanvasElement;
  dpr = 1;
  w = 0;
  h = 0;
  size = 32;
  ox = 0;
  oy = 0;
  terrainKey = '';

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D;
    this.terrain = document.createElement('canvas');
  }

  /** Lays the board out again once the space it is shown in has changed, so that a click always lands on the hex one sees. */
  fit(state: BattleState, lessonRoom: boolean): void {
    const { clientWidth, clientHeight } = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (Math.abs(clientWidth - this.w) > 1 || Math.abs(clientHeight - this.h) > 1 || dpr !== this.dpr) this.layout(state, lessonRoom);
  }

  /** `lessonRoom` leaves space for the tutorial panel. */
  layout(state: BattleState, lessonRoom = false): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    const tiles = Object.values(state.tiles);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const t of tiles) {
      const p = E.hexToPixel(t, 1);
      minX = Math.min(minX, p.x - SQRT3 / 2);
      maxX = Math.max(maxX, p.x + SQRT3 / 2);
      minY = Math.min(minY, p.y - 1);
      maxY = Math.max(maxY, p.y + 1);
    }
    // Keep the board clear of the boss bar and the lesson (top) and the mode banner (bottom).
    const top = 16 + (state.victory === 'boss' ? 46 : 0) + (lessonRoom ? 82 : 0);
    const bottom = 46;
    const size = Math.max(12, Math.min((w - 36) / (maxX - minX), (h - top - bottom) / (maxY - minY)));
    const ox = (w - (maxX - minX) * size) / 2 - minX * size;
    const oy = top + (h - top - bottom - (maxY - minY) * size) / 2 - minY * size;
    const key = `${w}x${h}@${dpr}+${top}:${state.encounterId}:${tiles.map((t) => t.base).join('')}`;
    if (w !== this.w || h !== this.h || dpr !== this.dpr) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.size = size;
    this.ox = ox;
    this.oy = oy;
    if (key !== this.terrainKey) {
      this.terrainKey = key;
      this.paintTerrain(state);
    }
  }

  toScreen(wx: number, wy: number): { x: number; y: number } {
    return { x: this.ox + wx * this.size, y: this.oy + wy * this.size };
  }

  hexCenter(h: Hex): { x: number; y: number } {
    const p = E.hexToPixel(h, 1);
    return this.toScreen(p.x, p.y);
  }

  screenToHex(px: number, py: number): Hex {
    return E.pixelToHex((px - this.ox) / this.size, (py - this.oy) / this.size, 1);
  }

  private hexPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 180) * (60 * i - 30);
      const x = cx + Math.cos(a) * s;
      const y = cy + Math.sin(a) * s;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  private paintTerrain(state: BattleState): void {
    const c = this.terrain;
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const bg = ctx.createRadialGradient(this.w / 2, this.h / 2, 50, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.75);
    bg.addColorStop(0, '#221c1a');
    bg.addColorStop(1, '#0c0a0b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.w, this.h);
    const s = this.size;
    for (const t of Object.values(state.tiles)) {
      const { x, y } = this.hexCenter(t);
      const [c0, c1] = TERRAIN_FILL[t.base];
      const g = ctx.createLinearGradient(x, y - s, x, y + s);
      g.addColorStop(0, c1);
      g.addColorStop(1, c0);
      this.hexPath(ctx, x, y, s * 0.97);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // decor
      if (t.base === 'brush') {
        ctx.strokeStyle = '#4f7a3f';
        ctx.lineWidth = 1.4;
        for (let i = 0; i < 6; i++) {
          const dx = (hash2(t.q, t.r, i) - 0.5) * s * 1.1;
          const dy = (hash2(t.q, t.r, i + 9) - 0.5) * s * 0.9;
          ctx.beginPath();
          ctx.moveTo(x + dx, y + dy + 4);
          ctx.lineTo(x + dx - 2, y + dy - 4);
          ctx.moveTo(x + dx, y + dy + 4);
          ctx.lineTo(x + dx + 3, y + dy - 3);
          ctx.stroke();
        }
      } else if (t.base === 'rubble') {
        for (let i = 0; i < 5; i++) {
          const dx = (hash2(t.q, t.r, i) - 0.5) * s * 1.0;
          const dy = (hash2(t.q, t.r, i + 5) - 0.5) * s * 0.8;
          ctx.fillStyle = i % 2 ? '#6b645b' : '#5d564e';
          ctx.beginPath();
          ctx.ellipse(x + dx, y + dy, s * 0.13, s * 0.09, hash2(t.q, t.r, i + 2) * 3, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (t.base === 'moss') {
        ctx.fillStyle = 'rgba(120,160,90,0.25)';
        for (let i = 0; i < 4; i++) {
          ctx.beginPath();
          ctx.arc(x + (hash2(t.q, t.r, i) - 0.5) * s, y + (hash2(t.q, t.r, i + 3) - 0.5) * s * 0.8, s * 0.12, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (t.base === 'wall') {
        this.hexPath(ctx, x, y - s * 0.12, s * 0.8);
        const wg = ctx.createLinearGradient(x, y - s, x, y + s * 0.6);
        wg.addColorStop(0, '#5a5566');
        wg.addColorStop(1, '#2a2731');
        ctx.fillStyle = wg;
        ctx.fill();
        ctx.strokeStyle = '#121116';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.025)';
        ctx.beginPath();
        ctx.arc(x + (hash2(t.q, t.r, 1) - 0.5) * s * 0.6, y + (hash2(t.q, t.r, 2) - 0.5) * s * 0.5, s * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawSurface(ctx: CanvasRenderingContext2D, t: Tile, surf: string, time: number): void {
    const { x, y } = this.hexCenter(t);
    const s = this.size;
    if (surf === 'none') return;
    const ph = time / 1000 + t.q * 0.7 + t.r * 1.3;
    if (surf === 'water') {
      this.hexPath(ctx, x, y, s * 0.93);
      ctx.fillStyle = 'rgba(38,110,170,0.82)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(190,230,255,0.35)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 2; i++) {
        const yy = y - s * 0.25 + i * s * 0.45 + Math.sin(ph * 2 + i) * 2;
        ctx.beginPath();
        ctx.moveTo(x - s * 0.55, yy);
        ctx.quadraticCurveTo(x - s * 0.2, yy - 4, x, yy);
        ctx.quadraticCurveTo(x + s * 0.25, yy + 4, x + s * 0.55, yy);
        ctx.stroke();
      }
    } else if (surf === 'oil') {
      this.hexPath(ctx, x, y, s * 0.9);
      ctx.fillStyle = 'rgba(40,26,48,0.88)';
      ctx.fill();
      ctx.fillStyle = `hsla(${(ph * 40) % 360},75%,62%,0.22)`;
      ctx.beginPath();
      ctx.ellipse(x + Math.sin(ph) * s * 0.15, y + Math.cos(ph * 0.7) * s * 0.1, s * 0.45, s * 0.22, ph * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.ellipse(x - s * 0.2, y - s * 0.2, s * 0.14, s * 0.06, -0.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (surf === 'burning') {
      this.hexPath(ctx, x, y, s * 0.93);
      ctx.fillStyle = 'rgba(110,26,8,0.9)';
      ctx.fill();
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 3; i++) {
        const fx = x + (i - 1) * s * 0.32;
        const hgt = s * (0.55 + 0.25 * Math.sin(ph * 9 + i * 2.1));
        ctx.fillStyle = i === 1 ? 'rgba(255,190,80,0.75)' : 'rgba(255,100,30,0.7)';
        ctx.beginPath();
        ctx.moveTo(fx - s * 0.2, y + s * 0.35);
        ctx.quadraticCurveTo(fx - s * 0.18, y - hgt * 0.4, fx + Math.sin(ph * 6 + i) * s * 0.08, y + s * 0.35 - hgt);
        ctx.quadraticCurveTo(fx + s * 0.18, y - hgt * 0.4, fx + s * 0.2, y + s * 0.35);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else if (surf === 'steam') {
      ctx.save();
      for (let i = 0; i < 4; i++) {
        const a = ph * 0.8 + i * 1.7;
        ctx.fillStyle = `rgba(230,240,250,${0.28 + 0.1 * Math.sin(a * 1.3)})`;
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * s * 0.32, y + Math.sin(a * 1.1) * s * 0.22 - i * 2, s * (0.32 + 0.06 * Math.sin(a)), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawUnit(ctx: CanvasRenderingContext2D, u: Unit, view: RenderView): void {
    const d = view.fx.units.get(u.id);
    if (!d || d.alpha <= 0.01) return;
    const s = this.size;
    const base = this.toScreen(d.wx + d.offX, d.wy + d.offY);
    const boss = u.isBoss;
    const R = s * (boss ? 0.74 : 0.56);
    const active = view.activeId === u.id;
    const bob = active ? Math.sin(view.time / 180) * 2 : 0;
    const x = base.x;
    const y = base.y - s * 0.08 + bob;
    const tpl = E.HERO_CLASSES[u.type] ?? E.ENEMY_TYPES[u.type];
    const color = u.isBoss && d.phase === 2 ? '#6fd3ff' : tpl?.color ?? '#ccc';
    ctx.save();
    ctx.globalAlpha = d.alpha;
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(base.x, base.y + R * 0.75, R * 0.9, R * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    if (boss) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const aura = ctx.createRadialGradient(x, y, R * 0.6, x, y, R * 1.6);
      aura.addColorStop(0, d.phase === 2 ? 'rgba(80,190,255,0.45)' : 'rgba(255,90,40,0.45)');
      aura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(x, y, R * 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    if (active) {
      ctx.strokeStyle = `rgba(255,225,110,${0.55 + 0.35 * Math.sin(view.time / 160)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, R + 6, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (view.friendlyFireIds.has(u.id)) {
      ctx.save();
      ctx.strokeStyle = `rgba(255,65,55,${0.7 + 0.3 * Math.sin(view.time / 90)})`;
      ctx.lineWidth = 3;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.arc(x, y, R + 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    const g = ctx.createRadialGradient(x - R * 0.3, y - R * 0.35, R * 0.1, x, y, R);
    g.addColorStop(0, '#3b3542');
    g.addColorStop(1, '#141218');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = boss ? 4 : 3;
    ctx.strokeStyle = u.team === 'hero' ? '#bfe6ff' : '#ff5a4a';
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, R - 4, 0, Math.PI * 2);
    ctx.stroke();
    drawGlyph(ctx, UNIT_GLYPH[u.type] ?? 'skull', x, y, R * 1.15, color);
    if (d.flash > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = d.flash * 0.7 * d.alpha;
      ctx.fillStyle = d.flashColor;
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // HP & shield bars
    const bw = R * 1.7;
    const bh = Math.max(4, s * 0.09);
    const bx = x - bw / 2;
    const by = y + R + 4;
    const ratio = Math.max(0, Math.min(1, d.hp / u.maxHp));
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
    ctx.fillStyle = ratio > 0.5 ? '#5fdc6a' : ratio > 0.25 ? '#ffc94a' : '#ff5a4a';
    if (u.team === 'enemy' && ratio > 0.5) ctx.fillStyle = '#e8574a';
    ctx.fillRect(bx, by, bw * ratio, bh);
    if (d.shield > 0) {
      ctx.fillStyle = 'rgba(140,225,255,0.9)';
      ctx.fillRect(bx, by - 3, bw * Math.min(1, (d.shield / u.maxHp) * 2), 2.5);
    }
    if (boss && d.phase === 1) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(bx + bw * 0.5 - 1, by - 2, 2, bh + 4);
    }
    if (s >= 24) {
      ctx.font = `800 ${Math.max(10, Math.round(s * 0.24))}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.9)';
      ctx.strokeText(String(d.hp), x, by + bh / 2);
      ctx.fillStyle = '#fff';
      ctx.fillText(String(d.hp), x, by + bh / 2);
    }
    const fc = view.forecast.get(u.id);
    if (fc) {
      ctx.strokeStyle = fc.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(x, y, R + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    // statuses
    const st = d.statuses.slice(0, 5);
    const pr = Math.max(5, s * 0.15);
    st.forEach((sv, i) => {
      const px = x - ((st.length - 1) * (pr * 2.2)) / 2 + i * pr * 2.2;
      const py = y - R - pr - 2;
      ctx.fillStyle = 'rgba(10,10,14,0.85)';
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
      drawGlyph(ctx, STATUS_GLYPH[sv.id], px, py, pr * 1.5, STATUS_COLORS[sv.id]);
      if (sv.stacks > 1) {
        ctx.fillStyle = '#fff';
        ctx.font = `700 ${Math.round(pr * 1.1)}px system-ui, sans-serif`;
        ctx.fillText(String(sv.stacks), px + pr * 0.6, py + pr * 0.9);
      }
    });
    ctx.restore();
  }

  private tag(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string): void {
    const fs = Math.max(11, Math.round(this.size * 0.3));
    ctx.font = `800 ${fs}px "Segoe UI", system-ui, sans-serif`;
    const w = ctx.measureText(text).width + 12;
    const cx = Math.max(w / 2 + 4, Math.min(this.w - w / 2 - 4, x));
    ctx.fillStyle = 'rgba(10,8,12,0.88)';
    ctx.fillRect(cx - w / 2, y - fs * 0.75, w, fs * 1.5);
    ctx.fillStyle = color;
    ctx.fillText(text, cx, y);
  }

  /** Pulsing ring and a bouncing arrow: click here. */
  private drawHint(ctx: CanvasRenderingContext2D, h: Hex, time: number): void {
    const { x, y } = this.hexCenter(h);
    const s = this.size;
    const pulse = 0.5 + 0.5 * Math.sin(time / 160);
    this.hexPath(ctx, x, y, s * 0.94);
    ctx.fillStyle = `rgba(255,225,77,${0.12 + 0.22 * pulse})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(255,225,77,${0.6 + 0.4 * pulse})`;
    ctx.lineWidth = 4;
    ctx.stroke();
    const tip = y - s * (0.72 + 0.16 * pulse);
    ctx.beginPath();
    ctx.moveTo(x, tip);
    ctx.lineTo(x - s * 0.3, tip - s * 0.42);
    ctx.lineTo(x + s * 0.3, tip - s * 0.42);
    ctx.closePath();
    ctx.fillStyle = '#ffe14d';
    ctx.strokeStyle = '#1a1206';
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
  }

  draw(view: RenderView): void {
    const ctx = this.ctx;
    const { state, fx, time } = view;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.terrain, 0, 0);
    const sh = fx.shake;
    const sx = sh ? Math.sin(time * 0.09) * sh : 0;
    const sy = sh ? Math.cos(time * 0.11) * sh * 0.6 : 0;
    if (sh) {
      ctx.fillStyle = '#0c0a0b';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.drawImage(this.terrain, sx * this.dpr, sy * this.dpr);
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, sx * this.dpr, sy * this.dpr);
    const s = this.size;

    for (const k in state.tiles) {
      const t = state.tiles[k];
      const surf = fx.surfaces.get(k) ?? t.surface;
      this.drawSurface(ctx, t, surf, time);
    }
    for (const [k, until] of fx.charged) {
      const t = state.tiles[k];
      if (!t || until <= state.clock) continue;
      const { x, y } = this.hexCenter(t);
      const flicker = Math.sin(time / 45 + t.q * 5.1 + t.r * 2.7);
      ctx.strokeStyle = `rgba(255,236,120,${0.3 + 0.3 * flicker})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(x - s * 0.5, y + flicker * s * 0.18);
      ctx.lineTo(x - s * 0.15, y - s * 0.16);
      ctx.lineTo(x + s * 0.08, y + s * 0.18);
      ctx.lineTo(x + s * 0.5, y - flicker * s * 0.18);
      ctx.stroke();
    }
    // highlights
    for (const k of view.showReach) {
      const t = state.tiles[k];
      if (!t) continue;
      const { x, y } = this.hexCenter(t);
      this.hexPath(ctx, x, y, s * 0.9);
      ctx.fillStyle = 'rgba(90,180,255,0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(130,205,255,0.55)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    for (const k of view.showTargets) {
      const t = state.tiles[k];
      if (!t) continue;
      const { x, y } = this.hexCenter(t);
      this.hexPath(ctx, x, y, s * 0.9);
      ctx.fillStyle = 'rgba(255,170,60,0.13)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,190,90,0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    for (const h of view.aoe) {
      const { x, y } = this.hexCenter(h);
      this.hexPath(ctx, x, y, s * 0.88);
      ctx.fillStyle = view.aoeColor;
      ctx.globalAlpha = 0.33;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    for (const [k, f] of fx.tileFlash) {
      const t = state.tiles[k];
      if (!t) continue;
      const { x, y } = this.hexCenter(t);
      this.hexPath(ctx, x, y, s * 0.95);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.5 * (1 - f.age / f.life);
      ctx.fillStyle = f.color;
      ctx.fill();
      ctx.restore();
    }
    if (view.path.length > 1) {
      ctx.strokeStyle = view.pathBurns ? 'rgba(255,96,60,0.95)' : 'rgba(160,220,255,0.9)';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -time / 40;
      ctx.beginPath();
      view.path.forEach((h, i) => {
        const p = this.hexCenter(h);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (view.cursor && state.tiles[E.hexKey(view.cursor)]) {
      const { x, y } = this.hexCenter(view.cursor);
      this.hexPath(ctx, x, y, s * 0.96);
      ctx.strokeStyle = `rgba(255,255,255,${0.65 + 0.3 * Math.sin(time / 150)})`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    // units (y-sorted)
    const units = [...state.units].sort((a, b) => (fx.units.get(a.id)?.wy ?? 0) - (fx.units.get(b.id)?.wy ?? 0));
    for (const u of units) this.drawUnit(ctx, u, view);
    // projectiles
    for (const p of fx.projectiles) {
      const t = p.t;
      const wx = p.fx + (p.tx - p.fx) * t;
      let wy = p.fy + (p.ty - p.fy) * t;
      if (p.kind === 'flask' || p.kind === 'orb') wy -= Math.sin(t * Math.PI) * 0.9;
      const c = this.toScreen(wx, wy);
      if (p.kind === 'bolt') {
        const a = this.toScreen(p.fx, p.fy);
        ctx.strokeStyle = '#fff7a8';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        const n = 5;
        for (let i = 1; i <= n; i++) {
          const k = (i / n) * t;
          const q = this.toScreen(p.fx + (p.tx - p.fx) * k, p.fy + (p.ty - p.fy) * k);
          ctx.lineTo(q.x + (i < n ? Math.sin(time + i * 3) * 6 : 0), q.y + (i < n ? Math.cos(time + i * 2) * 6 : 0));
        }
        ctx.stroke();
      } else if (p.kind === 'arrow') {
        const ang = Math.atan2(p.ty - p.fy, p.tx - p.fx);
        ctx.strokeStyle = '#efe6d2';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(c.x - Math.cos(ang) * s * 0.5, c.y - Math.sin(ang) * s * 0.5);
        ctx.lineTo(c.x, c.y);
        ctx.stroke();
      } else {
        const r = p.kind === 'orb' ? s * 0.28 : s * 0.18;
        const g = ctx.createRadialGradient(c.x, c.y, 1, c.x, c.y, r * 1.8);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.35, p.color);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r * 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // arcs
    for (const a of fx.arcs) {
      const alpha = 1 - a.age / a.life;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const [lw, col] of [
        [7, `rgba(255,225,80,${0.35 * alpha})`],
        [2.5, `rgba(255,255,230,${alpha})`],
      ] as Array<[number, string]>) {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        a.points.forEach(([wx, wy], i) => {
          const p = this.toScreen(wx, wy);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
      }
      ctx.restore();
    }
    // particles
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of fx.particles) {
      const c = this.toScreen(p.wx, p.wy);
      const a = 1 - p.age / p.life;
      ctx.globalAlpha = Math.max(0, a) * (p.kind === 'puff' ? 0.35 : 1);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(c.x, c.y, Math.max(1, p.size * s * (p.kind === 'puff' ? 1 + (1 - a) : 1)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    // floaters
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of fx.floaters) {
      const c = this.toScreen(f.wx, f.wy);
      const a = Math.min(1, 2.2 * (1 - f.age / f.life));
      ctx.globalAlpha = a;
      ctx.font = `800 ${Math.round(s * 0.42 * f.size)}px "Segoe UI", system-ui, sans-serif`;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(f.text, c.x, c.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, c.x, c.y);
    }
    ctx.globalAlpha = 1;
    // aim forecasts and path cost sit above tokens and floating text
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const u of units) {
      const fc = view.forecast.get(u.id);
      const d = fx.units.get(u.id);
      if (!fc || !d) continue;
      const c = this.toScreen(d.wx, d.wy);
      this.tag(ctx, c.x, c.y - s * 0.92, fc.text, fc.color);
    }
    if (view.hint) this.drawHint(ctx, view.hint, time);
    if (view.path.length > 1 && view.pathLabel) {
      const c = this.hexCenter(view.path[view.path.length - 1]);
      this.tag(ctx, c.x, c.y - s * 0.55, view.pathLabel, view.pathBurns ? '#ff8a6a' : '#bfe6ff');
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (fx.tint) {
      const k = fx.tint.age / fx.tint.life;
      ctx.fillStyle = `rgba(${fx.tint.color},${0.55 * Math.sin(Math.PI * Math.min(1, k))})`;
      ctx.fillRect(0, 0, this.w, this.h);
    }
    // banners
    fx.banners.forEach((b, i) => {
      const a = Math.min(1, b.age / (b.life * 0.1), (b.life - b.age) / (b.life * 0.25));
      ctx.globalAlpha = Math.max(0, a);
      const y = (b.big ? this.h * 0.42 : this.h * 0.24 + i * 58) as number;
      const fs = b.big ? Math.min(48, this.w / 18) : 22;
      const subFs = Math.round(fs * (b.big ? 0.44 : 0.52));
      ctx.font = `900 ${fs}px "Segoe UI", system-ui, sans-serif`;
      const titleW = ctx.measureText(b.text).width;
      ctx.font = `600 ${subFs}px "Segoe UI", system-ui, sans-serif`;
      const subW = ctx.measureText(b.sub).width;
      const tw = Math.min(this.w - 32, Math.max(titleW, subW, 260) + 56);
      ctx.fillStyle = 'rgba(8,6,10,0.82)';
      ctx.fillRect(this.w / 2 - tw / 2, y - fs * 0.9, tw, fs * 1.9 + 10);
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 2;
      ctx.strokeRect(this.w / 2 - tw / 2, y - fs * 0.9, tw, fs * 1.9 + 10);
      ctx.font = `900 ${fs}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = b.color;
      ctx.fillText(b.text, this.w / 2, y);
      ctx.font = `600 ${subFs}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = '#e9e4da';
      ctx.fillText(b.sub, this.w / 2, y + fs * 0.72);
    });
    ctx.globalAlpha = 1;
  }
}
