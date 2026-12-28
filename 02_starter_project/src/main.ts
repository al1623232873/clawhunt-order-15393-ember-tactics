import './style.css';
import encountersData from '../data/encounters.json';
import classesData from '../data/classes.json';
import { hexKey, hexToPixel, offsetToAxial, pixelToHex } from './hex.ts';
import type { Hex } from './hex.ts';
import { createStarterStubSummary } from './engine/stubs.ts';

interface TileView {
  q: number;
  r: number;
  col: number;
  row: number;
  base: string;
  surface: string;
}

const TERRAIN_COLOR: Record<string, string> = {
  plain: '#3f3a34',
  moss: '#364632',
  brush: '#2d4a28',
  rubble: '#514b44',
  wall: '#1d1c22',
};

const canvas = document.getElementById('hex-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
const encInfo = document.getElementById('enc-info') as HTMLElement;
const readout = document.getElementById('hover-readout') as HTMLElement;
const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.tab-btn'));

let encIndex = 1;
let hoverHex: Hex | null = null;
let hexSize = 32;
let ox = 0;
let oy = 0;
let tileMap = new Map<string, TileView>();

function getEncounter() {
  return encountersData.encounters.find((e) => e.index === encIndex) ?? encountersData.encounters[0];
}

function buildTiles(): void {
  const enc = getEncounter();
  const legend = encountersData.terrainLegend as Record<string, { base: string; surface: string }>;
  tileMap = new Map();
  enc.map.forEach((line, row) => {
    for (let col = 0; col < line.length; col++) {
      const def = legend[line[col]] ?? legend['.'];
      const h = offsetToAxial(col, row);
      tileMap.set(hexKey(h), { q: h.q, r: h.r, col, row, base: def.base, surface: def.surface });
    }
  });
  const summary = createStarterStubSummary(enc.index, 15393);
  encInfo.textContent = `${enc.nameZh} ${enc.name} · ${enc.heroes.length} Heroes vs ${enc.enemies.length} Enemies · Limit ${enc.turnLimit}R (Seed ${summary.seed})`;
}

function hexPoly(cx: number, cy: number, s: number): void {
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

function render(): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(200, Math.floor(rect.width));
  const h = Math.max(200, Math.floor(rect.height));
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  const tiles = [...tileMap.values()];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const t of tiles) {
    const p = hexToPixel(t, 1);
    minX = Math.min(minX, p.x - 0.87);
    maxX = Math.max(maxX, p.x + 0.87);
    minY = Math.min(minY, p.y - 1);
    maxY = Math.max(maxY, p.y + 1);
  }
  hexSize = Math.max(14, Math.min((w - 40) / (maxX - minX), (h - 40) / (maxY - minY)));
  ox = (w - (maxX - minX) * hexSize) / 2 - minX * hexSize;
  oy = (h - (maxY - minY) * hexSize) / 2 - minY * hexSize;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0e0b0f';
  ctx.fillRect(0, 0, w, h);

  for (const t of tiles) {
    const p = hexToPixel(t, hexSize);
    const cx = ox + p.x;
    const cy = oy + p.y;
    hexPoly(cx, cy, hexSize * 0.96);
    ctx.fillStyle = TERRAIN_COLOR[t.base] ?? '#3f3a34';
    ctx.fill();
    if (t.surface === 'water') {
      ctx.fillStyle = 'rgba(42,125,190,0.75)';
      ctx.fill();
    } else if (t.surface === 'oil') {
      ctx.fillStyle = 'rgba(54,30,68,0.86)';
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    if (hoverHex && hoverHex.q === t.q && hoverHex.r === t.r) {
      hexPoly(cx, cy, hexSize * 0.95);
      ctx.strokeStyle = '#ffe14d';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  const enc = getEncounter();
  const heroes = classesData.heroes as Record<string, { nameZh: string; color: string }>;
  const enemies = classesData.enemies as Record<string, { nameZh: string; color: string; isBoss?: boolean }>;

  const drawMarker = (col: number, row: number, label: string, fill: string, ring: string, radiusScale = 0.5) => {
    const ax = offsetToAxial(col, row);
    const p = hexToPixel(ax, hexSize);
    const cx = ox + p.x;
    const cy = oy + p.y;
    const r = hexSize * radiusScale;
    ctx.fillStyle = '#18141c';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = ring;
    ctx.stroke();
    ctx.fillStyle = fill;
    ctx.font = `700 ${Math.max(10, Math.round(hexSize * 0.34))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.slice(0, 2), cx, cy);
  };

  for (const s of enc.heroes) {
    const tpl = heroes[s.type];
    drawMarker(s.col, s.row, tpl?.nameZh ?? s.type, tpl?.color ?? '#8fb8de', '#bfe6ff', 0.52);
  }
  for (const s of enc.enemies) {
    const tpl = enemies[s.type];
    drawMarker(s.col, s.row, tpl?.nameZh ?? s.type, tpl?.color ?? '#e8574a', '#ff5a4a', tpl?.isBoss ? 0.68 : 0.5);
  }
}

canvas.addEventListener('pointermove', (ev) => {
  const rect = canvas.getBoundingClientRect();
  const h = pixelToHex((ev.clientX - rect.left - ox) / hexSize, (ev.clientY - rect.top - oy) / hexSize, 1);
  const t = tileMap.get(hexKey(h));
  if (t) {
    hoverHex = h;
    readout.textContent = `Axial (${t.q}, ${t.r}) · Offset [${t.col},${t.row}] · ${t.base}${t.surface !== 'none' ? ` / ${t.surface}` : ''}`;
    render();
  }
});

tabs.forEach((btn) => {
  btn.addEventListener('click', () => {
    encIndex = Number(btn.dataset.enc || '1');
    tabs.forEach((b) => b.classList.toggle('active', b === btn));
    hoverHex = null;
    readout.textContent = '';
    buildTiles();
    render();
  });
});

window.addEventListener('resize', render);
buildTiles();
render();
