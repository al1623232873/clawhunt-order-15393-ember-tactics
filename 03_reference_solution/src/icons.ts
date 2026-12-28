/**
 * Procedural vector glyphs shared by the Canvas renderer (Path2D) and the DOM HUD (inline SVG).
 * Zero external image assets: every icon is generated from these path strings.
 */
import { SKILLS } from './engine/index.ts';
import type { Element, StatusId } from './engine/index.ts';

export interface Glyph {
  d: string;
  mode: 'fill' | 'stroke';
  evenodd?: boolean;
}

export const GLYPHS: Record<string, Glyph> = {
  shield: { d: 'M12 2 L20 5 V11 C20 16.5 16.5 20.5 12 22 C7.5 20.5 4 16.5 4 11 V5 Z', mode: 'fill' },
  flame: { d: 'M12 2 C13 6 17 8 17 13 A5 5 0 0 1 7 13 C7 10 9 9 9 6 C10.5 7.5 11 8.5 11 10 C12.5 8 12.5 5 12 2 Z', mode: 'fill' },
  drop: { d: 'M12 2 C15 7 18 10 18 14 A6 6 0 0 1 6 14 C6 10 9 7 12 2 Z', mode: 'fill' },
  bolt: { d: 'M13 2 L5 13 H11 L10 22 L19 10 H13 Z', mode: 'fill' },
  arrow: { d: 'M3 21 L16 8 M11 5 L19 5 L19 13 M3 17 L7 21', mode: 'stroke' },
  flask: { d: 'M9 2 H15 V4 H14 V9 L19 18 A2 2 0 0 1 17 21 H7 A2 2 0 0 1 5 18 L10 9 V4 H9 Z', mode: 'fill' },
  wind: { d: 'M3 8 H15 A3 3 0 1 0 12 5 M3 12 H19 A3 3 0 1 1 16 15 M3 16 H11', mode: 'stroke' },
  sword: { d: 'M19 2 L22 2 L22 5 L10 17 L7 14 Z M5 13 L11 19 L9 21 L7 19 L4 22 L2 20 L5 17 L3 15 Z', mode: 'fill' },
  burst: { d: 'M12 2 L14.5 9 L22 9.5 L16 14 L18 21.5 L12 17.5 L6 21.5 L8 14 L2 9.5 L9.5 9 Z', mode: 'fill' },
  skull: {
    d: 'M12 2 C6.5 2 3 6 3 11 C3 14 4.5 16 6.5 17 V21 H17.5 V17 C19.5 16 21 14 21 11 C21 6 17.5 2 12 2 Z M8.5 10 A2 2 0 1 0 8.5 14 A2 2 0 1 0 8.5 10 Z M15.5 10 A2 2 0 1 0 15.5 14 A2 2 0 1 0 15.5 10 Z',
    mode: 'fill',
    evenodd: true,
  },
  crown: { d: 'M3 18 L4 7 L9 12 L12 5 L15 12 L20 7 L21 18 Z M3 19.5 H21 V22 H3 Z', mode: 'fill' },
  bow: { d: 'M6 3 C16 6 16 18 6 21 M6 3 V21 M4 12 H20 M17 9 L20 12 L17 15', mode: 'stroke' },
  eye: { d: 'M2 12 C6 5 18 5 22 12 C18 19 6 19 2 12 Z M12 9 A3 3 0 1 0 12 15 A3 3 0 1 0 12 9 Z', mode: 'fill', evenodd: true },
  rock: { d: 'M4 16 L6 8 L11 4 L18 6 L21 13 L17 20 L8 20 Z', mode: 'fill' },
  wisp: { d: 'M12 3 C17 7 18 12 15 17 C13.5 19.5 10.5 19.5 9 17 C7 14 9 12 10 10 C10.5 12 11.5 13 12.5 13 C12 10 11 7 12 3 Z', mode: 'fill' },
  wave: { d: 'M2 15 C5 11 8 11 11 15 C14 19 17 19 22 14 M2 9 C5 5 8 5 11 9 C14 13 17 13 22 8', mode: 'stroke' },
  hammer: { d: 'M4 4 H14 V11 H4 Z M8 11 H10.5 V22 H8 Z M14 6 H18 V9 H14 Z', mode: 'fill' },
  heart: { d: 'M12 21 C5 15 2 12 2 8 A5 5 0 0 1 12 6 A5 5 0 0 1 22 8 C22 12 19 15 12 21 Z', mode: 'fill' },
  spiral: { d: 'M12 12 m-1 0 a1 1 0 1 1 2 0 a3 3 0 1 1 -6 0 a5 5 0 1 1 10 0 a7 7 0 1 1 -14 0 a9 9 0 1 1 18 0', mode: 'stroke' },
};

export const ELEMENT_COLORS: Record<Element, string> = {
  physical: '#e2dccd',
  fire: '#ff7a3d',
  water: '#4fb3ff',
  lightning: '#ffe14d',
  oil: '#b78cff',
};

export const UNIT_GLYPH: Record<string, string> = {
  ironclad: 'shield',
  pyromancer: 'flame',
  ranger: 'bow',
  ash_grunt: 'skull',
  cinder_archer: 'bow',
  rust_hexer: 'eye',
  bog_brute: 'rock',
  tide_wisp: 'wisp',
  ember_lord: 'crown',
};

export const SKILL_GLYPH: Record<string, string> = {
  guard_strike: 'sword',
  bulwark: 'shield',
  tide_hammer: 'hammer',
  concussive_bash: 'burst',
  ember_bolt: 'flame',
  fireball: 'burst',
  kindle: 'flame',
  cinder_veil: 'heart',
  gale_arrow: 'arrow',
  oil_flask: 'flask',
  storm_arrow: 'bolt',
  tailwind: 'wind',
  cleave: 'sword',
  fire_arrow: 'arrow',
  rust_curse: 'eye',
  oil_spit: 'flask',
  bog_slam: 'rock',
  brine_bolt: 'drop',
  storm_claw: 'bolt',
  magma_lash: 'flame',
  ember_rain: 'burst',
  tempest_lance: 'bolt',
  maelstrom: 'spiral',
};

export const STATUS_COLORS: Record<StatusId, string> = {
  burning: '#ff6a2a',
  shocked: '#ffe14d',
  slowed: '#9aa6ff',
  stunned: '#f5f5f5',
  empowered: '#ff4fa3',
  weakened: '#8d7a6a',
  haste: '#6dffb0',
};

export const STATUS_GLYPH: Record<StatusId, string> = {
  burning: 'flame',
  shocked: 'bolt',
  slowed: 'drop',
  stunned: 'burst',
  empowered: 'sword',
  weakened: 'rock',
  haste: 'wind',
};

export function glyphSvg(name: string, color: string, size = 28, bg?: string): string {
  const g = GLYPHS[name] ?? GLYPHS.burst;
  const paint =
    g.mode === 'fill'
      ? `fill="${color}" ${g.evenodd ? 'fill-rule="evenodd"' : ''}`
      : `fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"`;
  const back = bg ? `<circle cx="12" cy="12" r="11.5" fill="${bg}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${back}<path d="${g.d}" ${paint}/></svg>`;
}

export function skillIconSvg(skillId: string, size = 30): string {
  const skill = SKILLS[skillId];
  const color = skill ? ELEMENT_COLORS[skill.element] : '#fff';
  return glyphSvg(SKILL_GLYPH[skillId] ?? 'burst', color, size);
}

const pathCache = new Map<string, Path2D>();
export function glyphPath(name: string): Path2D {
  let p = pathCache.get(name);
  if (!p) {
    p = new Path2D((GLYPHS[name] ?? GLYPHS.burst).d);
    pathCache.set(name, p);
  }
  return p;
}

/** Draws a glyph centred at (x, y) scaled to `size` px. */
export function drawGlyph(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, size: number, color: string): void {
  const g = GLYPHS[name] ?? GLYPHS.burst;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  if (g.mode === 'fill') {
    ctx.fillStyle = color;
    ctx.fill(glyphPath(name), g.evenodd ? 'evenodd' : 'nonzero');
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(glyphPath(name));
  }
  ctx.restore();
}
