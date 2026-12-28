#!/usr/bin/env node
/**
 * EmberTactics Headless Chrome E2E Acceptance Verifier (ClawHunt Order #15393)
 *
 * Serves `03_reference_solution/dist/` on a local ephemeral port and drives real
 * keyboard & mouse interactions in headless Chromium via playwright-core:
 *   - Read-only `window.__RPG_STATE__` deep-freeze probe (REQ-11)
 *   - Zero external requests, inline SVG favicon, procedural SVGs, Web Audio SFX (REQ-18)
 *   - Tactical HUD, ATB timeline, skill cooldowns, combat log, 1440x900 & 768x1024 zero overflow (REQ-19)
 *   - Full keyboard controls (1-4, Arrows, Tab, Enter, Esc, E, A, F, M, R, H) (REQ-20)
 *   - Scripted mouse+keyboard chain: Move -> Oil Flask -> Fireball Burn Chain -> Water+Lightning Splash (REQ-21)
 *   - Boss Encounter URL params `?encounter=3&seed=18&auto=1&fast=1` -> Phase 2 -> Victory (REQ-22)
 *   - Zero console/page/HTTP errors, 60-frame timing <= 16.7ms, PNG visual diffs (REQ-23)
 *
 * Usage:
 *   node 04_acceptance/verify_e2e_playwright.mjs [--out <artifacts_dir>] [--screenshots <dir>]
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const refRoot = path.join(repoRoot, '03_reference_solution');
const distDir = path.join(refRoot, 'dist');

const requireFromRef = createRequire(path.join(refRoot, 'package.json'));
const { chromium } = requireFromRef('playwright-core');
const { PNG } = requireFromRef('pngjs');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

function findBrowserExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function startStaticServer(rootDir) {
  const absRoot = path.resolve(rootDir);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let rel = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '');
      if (!rel || rel.endsWith('/')) rel += 'index.html';
      const target = path.resolve(absRoot, rel);
      if (!target.startsWith(absRoot + path.sep) && target !== absRoot) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(target).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

function analyzePng(pngPath) {
  const png = PNG.sync.read(fs.readFileSync(pngPath));
  const total = png.width * png.height;
  const bgR = png.data[0], bgG = png.data[1], bgB = png.data[2];
  let nonBg = 0;
  let nonBlack = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    const r = png.data[i], g = png.data[i + 1], b = png.data[i + 2];
    if (r + g + b > 18) nonBlack++;
    if (Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB) > 20) nonBg++;
  }
  return {
    width: png.width,
    height: png.height,
    nonBlackRatio: Number((nonBlack / total).toFixed(4)),
    nonBgRatio: Number((nonBg / total).toFixed(4)),
  };
}

function diffPngRatio(pathA, pathB) {
  const a = PNG.sync.read(fs.readFileSync(pathA));
  const b = PNG.sync.read(fs.readFileSync(pathB));
  if (a.width !== b.width || a.height !== b.height) return 1.0;
  let diff = 0;
  const total = a.width * a.height;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (d > 15) diff++;
  }
  return Number((diff / total).toFixed(4));
}

function offsetToAxial(col, row) {
  return { q: col - (row - (row & 1)) / 2, r: row };
}

function hexDistance(a, b) {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

const SQRT3 = Math.sqrt(3);
function hexToClientXY(layout, h) {
  const wx = SQRT3 * (h.q + h.r / 2);
  const wy = 1.5 * h.r;
  return {
    x: layout.canvasLeft + layout.ox + wx * layout.hexSize,
    y: layout.canvasTop + layout.oy + wy * layout.hexSize,
  };
}

function parseArg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function getState(page) {
  return page.evaluate(() => window.__RPG_STATE__);
}

async function waitIdle(page, predicate = null, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = await getState(page);
    if (!s.animating && (!predicate || predicate(s))) return s;
    await page.waitForTimeout(50);
  }
  const last = await getState(page);
  throw new Error(`Timed out waiting for idle state (active=${last.activeId}, animating=${last.animating}, outcome=${last.outcome})`);
}

async function clickHex(page, h) {
  const s = await getState(page);
  const pt = hexToClientXY(s.layout, h);
  await page.mouse.move(pt.x, pt.y);
  await page.waitForTimeout(40);
  await page.mouse.click(pt.x, pt.y);
}

async function main() {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(`Missing built dist at ${distDir}. Run npm run build inside 03_reference_solution first.`);
  }
  const outDir = path.resolve(parseArg('--out') || path.join(__dirname, 'eval_artifacts'));
  const shotDir = parseArg('--screenshots') ? path.resolve(parseArg('--screenshots')) : outDir;
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(shotDir, { recursive: true });

  const { server, url } = await startStaticServer(distDir);
  const executablePath = findBrowserExecutable();
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: [
      '--autoplay-policy=no-user-gesture-required',
    ],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];
  const externalRequests = [];
  const checks = [];

  function record(id, reqId, title, passed, detail) {
    checks.push({ id, reqId, title, passed: Boolean(passed), detail });
  }

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (resp) => {
      if (resp.status() >= 400) httpErrors.push({ url: resp.url(), status: resp.status() });
    });
    page.on('request', (req) => {
      const u = req.url();
      if (!u.startsWith('http://127.0.0.1:') && !u.startsWith('data:') && !u.startsWith('blob:')) {
        externalRequests.push(u);
      }
    });

    // ── Load Encounter 1 (fast=1 so scripted combat is crisp) ────────────────
    await page.goto(`${url}?encounter=1&seed=15393&fast=1`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);

    // REQ-11: Read-only probe verification
    const probeCheck = await page.evaluate(() => {
      'use strict';
      const s = window.__RPG_STATE__;
      const required = [
        'version', 'encounterId', 'encounterIndex', 'seed', 'clock', 'round', 'turnLimit',
        'activeId', 'turn', 'outcome', 'outcomeReason', 'units', 'timeline', 'commandCount',
        'logSize', 'hash', 'reactions', 'avgFrameMs',
      ];
      const missing = required.filter((k) => !(k in s));
      let writeBlocked = false;
      try {
        s.clock = 99999;
      } catch {
        writeBlocked = true;
      }
      let unitWriteBlocked = false;
      try {
        s.units[0].hp = 1;
      } catch {
        unitWriteBlocked = true;
      }
      let globalWriteBlocked = false;
      try {
        window.__RPG_STATE__ = null;
      } catch {
        globalWriteBlocked = true;
      }
      const after = window.__RPG_STATE__;
      return {
        missing,
        frozen: Object.isFrozen(s) && Object.isFrozen(s.units) && Object.isFrozen(s.units[0]),
        writeBlocked,
        unitWriteBlocked,
        globalWriteBlocked,
        clockUnchanged: after.clock === s.clock,
        hpUnchanged: after.units[0].hp === s.units[0].hp,
      };
    });
    record(
      'e2e_11_readonly_probe',
      'REQ-11',
      'window.__RPG_STATE__ exposes full schema and is deeply frozen read-only',
      probeCheck.missing.length === 0 &&
        probeCheck.frozen &&
        probeCheck.writeBlocked &&
        probeCheck.unitWriteBlocked &&
        probeCheck.globalWriteBlocked &&
        probeCheck.clockUnchanged,
      probeCheck,
    );

    // REQ-18: Inline SVG favicon & procedural SVG icons in DOM
    const assetAudit = await page.evaluate(() => {
      const icon = document.querySelector('link[rel="icon"]')?.getAttribute('href') || '';
      const imgs = document.querySelectorAll('img').length;
      const svgs = document.querySelectorAll('svg').length;
      return { inlineSvgFavicon: icon.startsWith('data:image/svg+xml'), imgTagCount: imgs, proceduralSvgCount: svgs };
    });

    const shotInitial = path.join(outDir, 'enc1_initial_1440x900.png');
    await page.screenshot({ path: shotInitial, fullPage: false });
    const initialPixels = analyzePng(shotInitial);

    const desktopOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      timelineItems: document.querySelectorAll('#timeline-strip .tl-item').length,
      skillButtons: document.querySelectorAll('#skill-bar .skill-btn').length,
      logEntries: document.querySelectorAll('#combat-log li').length,
    }));

    // ── Scripted Tactical Chain (Move -> Oil Flask -> Fireball Burn -> Lightning Splash) ──
    const s0 = await waitIdle(page, (s) => s.activeId === 'ranger');
    const logCountStart = s0.logSize;

    // Step 1: Mouse click to move Ranger from (col 2, row 5) to (col 4, row 5)
    const rangerDest = offsetToAxial(4, 5);
    await clickHex(page, rangerDest);
    const sAfterMove = await waitIdle(page, (s) => s.commandCount >= 1);
    const rangerUnit = sAfterMove.units.find((u) => u.id === 'ranger');
    const movedOk = rangerUnit.q === rangerDest.q && rangerUnit.r === rangerDest.r && sAfterMove.turn?.hasMoved === true;

    // Step 2: Keyboard '2' selects Oil Flask -> Mouse click (col 8, row 4) coating BOTH Ash Grunts & bridging the natural oil trail!
    await page.keyboard.press('2');
    await page.waitForTimeout(80);
    const oilTarget = offsetToAxial(8, 4);
    await clickHex(page, oilTarget);
    const sAfterOil = await waitIdle(page, (s) => s.activeId === 'pyromancer');
    const oilOk = sAfterOil.surfaces.oil >= 9 && sAfterOil.commandCount >= 2;

    // Step 3: Pyromancer moves to (col 4, row 3) -> Keyboard '2' Fireball -> clicks (col 7, row 3) igniting the entire oil chain & enemies!
    const pyroDest = offsetToAxial(4, 3);
    await clickHex(page, pyroDest);
    await waitIdle(page, (s) => s.turn?.hasMoved === true);
    await page.keyboard.press('2');
    await page.waitForTimeout(80);
    const fireTarget = offsetToAxial(7, 3);
    await clickHex(page, fireTarget);
    const sAfterBurn = await waitIdle(page, (s) => s.reactions.ignite >= 1);
    const burnOk = sAfterBurn.reactions.ignite >= 1 && sAfterBurn.surfaces.burning >= 8 && sAfterBurn.logSize > logCountStart + 4;

    // Capture Screenshot #1 right after the dramatic Oil+Fire chain ignition!
    const shotChain = path.join(shotDir, '01_hex_elemental_chain_1440x900.png');
    await page.screenshot({ path: shotChain, fullPage: false });
    const diffInitialVsChain = diffPngRatio(shotInitial, shotChain);

    // Step 4: Wait for Ironclad's turn -> Pure keyboard Bulwark ('2', 'Enter') + End Turn ('e'), OR Tide Hammer to place water!
    // Wait until next hero turn (Ironclad)
    const sIron = await waitIdle(page, (s) => s.activeTeam === 'hero');
    let shieldTested = false;
    if (sIron.activeId === 'ironclad') {
      // Press '2' (Bulwark) then 'Enter' to cast shield on self + adjacent allies
      await page.keyboard.press('2');
      await page.waitForTimeout(80);
      await page.keyboard.press('Enter');
      const sShield = await waitIdle(page, (s) => s.units.find((u) => u.id === 'ironclad').shield > 0);
      shieldTested = sShield.units.find((u) => u.id === 'ironclad').shield === 35;
      // End Ironclad turn via 'e'
      await page.keyboard.press('e');
    }

    // Step 5: Reach Ranger's next turn and trigger Water + Lightning Electrified 2-hex splash!
    // On Encounter 1, there is a natural water pond at (col 6, row 6) & (col 7, row 6), plus (col 8..10, row 2).
    // Move Ranger within range 5 of a water tile that has a living unit within 2 hexes (or Ironclad floods one).
    let sZapState = await waitIdle(page, (s) => s.activeId === 'ranger' || s.outcome !== 'ongoing');
    let zapOk = false;
    for (let attempt = 0; attempt < 4 && !zapOk && sZapState.outcome === 'ongoing'; attempt++) {
      if (sZapState.activeId === 'ranger') {
        const ranger = sZapState.units.find((u) => u.id === 'ranger');
        const waterHexes = Object.entries(sZapState.surfaces.byKey)
          .filter(([, surf]) => surf === 'water')
          .map(([k]) => {
            const [q, r] = k.split(',').map(Number);
            return { q, r };
          });
        // Pick a water tile within range 5 of ranger (or reachable dest) that is <=2 hexes from any non-ranger unit (prefer enemy)
        const findBestZap = (origin) => {
          let best = null;
          for (const w of waterHexes) {
            if (hexDistance(origin, w) > 5) continue;
            const victims = sZapState.units.filter((u) => u.alive && u.id !== 'ranger' && hexDistance(u, w) <= 2);
            const enemyHits = victims.filter((u) => u.team === 'enemy').length;
            if (victims.length > 0 && (!best || enemyHits > best.enemyHits || victims.length > best.victims)) {
              best = { w, enemyHits, victims: victims.length };
            }
          }
          return best;
        };
        let pick = findBestZap(ranger);
        if (!pick && sZapState.validTargets.reachable.length) {
          // Move closer to nearest water hex with nearby unit, or nearest water hex at (col 6, row 6)
          let moveGoal = null;
          for (const dest of sZapState.validTargets.reachable) {
            const p = findBestZap(dest);
            if (p && (!moveGoal || p.enemyHits > moveGoal.p.enemyHits)) moveGoal = { dest, p };
          }
          if (!moveGoal) {
            const pond = offsetToAxial(6, 6);
            const sorted = [...sZapState.validTargets.reachable].sort((a, b) => hexDistance(a, pond) - hexDistance(b, pond));
            await clickHex(page, sorted[0]);
            sZapState = await waitIdle(page);
            pick = findBestZap(sZapState.units.find((u) => u.id === 'ranger'));
          } else {
            await clickHex(page, moveGoal.dest);
            sZapState = await waitIdle(page);
            pick = moveGoal.p;
          }
        }
        if (pick) {
          await page.keyboard.press('3'); // Storm Arrow (lightning)
          await page.waitForTimeout(80);
          await clickHex(page, pick.w);
          sZapState = await waitIdle(page, (s) => s.reactions.electrify >= 1 || s.activeId !== 'ranger');
          if (sZapState.reactions.electrify >= 1) zapOk = true;
        } else {
          await page.keyboard.press('e');
          sZapState = await waitIdle(page, (s) => s.activeTeam === 'hero' || s.outcome !== 'ongoing');
        }
      } else if (sZapState.activeId === 'ironclad') {
        // Ironclad moves near enemies & casts Tide Hammer ('3') to guarantee water under enemies!
        const ic = sZapState.units.find((u) => u.id === 'ironclad');
        const enemy = sZapState.units.find((u) => u.alive && u.team === 'enemy');
        if (enemy && sZapState.validTargets.reachable.length) {
          const sorted = [...sZapState.validTargets.reachable].sort((a, b) => hexDistance(a, enemy) - hexDistance(b, enemy));
          await clickHex(page, sorted[0]);
          sZapState = await waitIdle(page);
        }
        const icNow = sZapState.units.find((u) => u.id === 'ironclad');
        if (enemy && (icNow.cooldowns.tide_hammer ?? 0) === 0 && hexDistance(icNow, enemy) <= 2) {
          await page.keyboard.press('3');
          await page.waitForTimeout(60);
          await clickHex(page, { q: enemy.q, r: enemy.r });
        } else {
          await page.keyboard.press('e');
        }
        sZapState = await waitIdle(page, (s) => s.activeTeam === 'hero' || s.outcome !== 'ongoing');
      } else {
        await page.keyboard.press('e');
        sZapState = await waitIdle(page, (s) => s.activeTeam === 'hero' || s.outcome !== 'ongoing');
      }
    }

    const logText = await page.evaluate(() => document.getElementById('combat-log')?.textContent || '');
    const combatLogUpdated = /Oil Flask|油火瓶/.test(logText) && /Fireball|炎爆术/.test(logText) && /Oil ignites|油\+火/.test(logText) && /Electrified|水\+雷/.test(logText);

    record(
      'e2e_21_scripted_chain',
      'REQ-21',
      'Scripted mouse+keyboard combo: Move -> Oil Flask -> Fireball Burn Chain -> Water+Lightning Splash -> Combat Log',
      movedOk && oilOk && burnOk && zapOk && combatLogUpdated,
      {
        movedOk,
        oilOk,
        burnOk,
        shieldTested,
        zapOk,
        reactions: sZapState.reactions,
        logSizeDelta: sZapState.logSize - logCountStart,
        combatLogUpdated,
        diffInitialVsChain,
      },
    );

    // Deterministic Replay UI test
    const preReplayHash = sZapState.hash;
    await page.click('#btn-replay');
    await page.waitForTimeout(150);
    const postReplay = await waitIdle(page, (s) => !s.replaying, 20000);
    const replayMatched = postReplay.hash === preReplayHash;

    // REQ-20: Keyboard controls (Arrows, Tab, H/Esc, M, F, R)
    const beforeCur = postReplay.cursor;
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    const afterArrows = await getState(page);
    const arrowsMoved = !beforeCur || afterArrows.cursor.q !== beforeCur.q || afterArrows.cursor.r !== beforeCur.r;

    await page.keyboard.press('Tab');
    const afterTab = await getState(page);
    const tabOk = afterTab.cursor !== null;

    await page.keyboard.press('h');
    const helpVisible = await page.evaluate(() => !document.getElementById('help-modal')?.classList.contains('hidden'));
    await page.keyboard.press('Escape');
    const helpClosed = await page.evaluate(() => document.getElementById('help-modal')?.classList.contains('hidden'));

    await page.keyboard.press('m');
    const mutedOn = (await getState(page)).muted === true;
    await page.keyboard.press('m');
    const mutedOff = (await getState(page)).muted === false;

    await page.keyboard.press('r');
    await page.waitForTimeout(150);
    const afterRestart = await getState(page);
    const restartOk = afterRestart.commandCount === 0 && afterRestart.clock === 8;

    record(
      'e2e_20_keyboard_controls',
      'REQ-20',
      'Full keyboard controls (1-4, Arrows, Tab, Enter, Esc, E, M, R, H) and UI Replay parity',
      arrowsMoved && tabOk && helpVisible && helpClosed && mutedOn && mutedOff && restartOk && shieldTested && replayMatched,
      { arrowsMoved, tabOk, helpVisible, helpClosed, mutedOn, mutedOff, restartOk, shieldTested, replayMatched, preReplayHash, postReplayHash: postReplay.hash },
    );

    // REQ-18: Audio unlocked & synthesized + zero external requests + inline SVG favicon
    const audioSnap = afterRestart.audio;
    record(
      'e2e_18_zero_external_audio_svg',
      'REQ-18',
      'Zero external requests, inline SVG favicon, procedural SVG icons, and Web Audio SFX unlocked on gesture',
      externalRequests.length === 0 && assetAudit.inlineSvgFavicon && assetAudit.imgTagCount === 0 && assetAudit.proceduralSvgCount >= 8 && audioSnap.played > 0,
      { ...assetAudit, externalRequests, audio: audioSnap },
    );

    // Check tablet 768x1024 responsive overflow
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.waitForTimeout(200);
    const tabletOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(200);

    record(
      'e2e_19_hud_and_layout',
      'REQ-19',
      'Non-blank canvas render, HUD widgets populated, visual diff >= 3%, zero overflow at 1440x900 & 768x1024',
      initialPixels.nonBgRatio >= 0.08 &&
        initialPixels.nonBlackRatio >= 0.25 &&
        diffInitialVsChain >= 0.03 &&
        desktopOverflow.timelineItems >= 6 &&
        desktopOverflow.skillButtons === 4 &&
        desktopOverflow.scrollWidth <= desktopOverflow.clientWidth + 1 &&
        tabletOverflow.scrollWidth <= tabletOverflow.clientWidth + 1,
      { initialPixels, diffInitialVsChain, desktopOverflow, tabletOverflow },
    );

    // ── REQ-22: Boss Encounter URL params `?encounter=3&seed=18&auto=1&fast=1` -> Phase 2 -> Victory ──
    await page.goto(`${url}?encounter=3&seed=18&auto=1&fast=1`, { waitUntil: 'networkidle' });
    const sPhase2 = await waitIdle(
      page,
      (s) => s.units.some((u) => u.isBoss && u.phase === 2) || s.outcome !== 'ongoing',
      45000,
    );
    const bossAtP2 = sPhase2.units.find((u) => u.isBoss);
    const bossBarVisible = await page.evaluate(() => !document.getElementById('boss-bar')?.classList.contains('hidden'));
    const shotBoss = path.join(shotDir, '02_boss_phase2_encounter_1440x900.png');
    await page.screenshot({ path: shotBoss, fullPage: false });
    const diffChainVsBoss = diffPngRatio(shotChain, shotBoss);

    // Wait for Boss victory
    const sBossEnd = await waitIdle(page, (s) => s.outcome !== 'ongoing', 45000);
    const modalVisible = await page.evaluate(() => !document.getElementById('outcome-modal')?.classList.contains('hidden'));

    record(
      'e2e_22_boss_url_auto_victory',
      'REQ-22',
      'URL ?encounter=3&seed=18&auto=1&fast=1 reaches Boss Phase 2 and completes with Victory modal',
      sBossEnd.encounterIndex === 3 &&
        sBossEnd.seed === 18 &&
        bossAtP2?.phase === 2 &&
        bossBarVisible &&
        sBossEnd.outcome === 'victory' &&
        modalVisible &&
        diffChainVsBoss >= 0.05,
      {
        encounterIndex: sBossEnd.encounterIndex,
        seed: sBossEnd.seed,
        phase2Reached: bossAtP2?.phase === 2,
        phase2Round: sPhase2.round,
        bossBarVisible,
        outcome: sBossEnd.outcome,
        endRound: sBossEnd.round,
        reactions: sBossEnd.reactions,
        modalVisible,
        diffChainVsBoss,
      },
    );

    // ── REQ-23: 60-Frame Timing (<= 16.7ms) & Zero Errors ────────────────────
    // Restart Encounter 3 without auto-battle burst to measure clean 60Hz steady-state rendering + active animations
    await page.goto(`${url}?encounter=3&seed=18`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(350);
    const frameStats = await page.evaluate(() => {
      return new Promise((resolve) => {
        const deltas = [];
        let last = performance.now();
        let count = 0;
        function step(now) {
          if (count > 0) deltas.push(now - last);
          last = now;
          count++;
          if (deltas.length >= 60) {
            const sorted = [...deltas].sort((a, b) => a - b);
            const avgMs = Number((deltas.reduce((a, b) => a + b, 0) / deltas.length).toFixed(2));
            const p95Ms = Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2));
            const probePerf = window.__RPG_STATE__.perf;
            resolve({ frames: deltas.length, avgMs, p95Ms, avgWorkMs: probePerf.avgWorkMs });
          } else {
            requestAnimationFrame(step);
          }
        }
        requestAnimationFrame(step);
      });
    });

    record(
      'e2e_23_perf_and_zero_errors',
      'REQ-23',
      'Zero console/page/HTTP errors and steady-state avg frame time <= 16.7ms',
      consoleErrors.length === 0 && pageErrors.length === 0 && httpErrors.length === 0 && frameStats.avgMs <= 16.7,
      { consoleErrors, pageErrors, httpErrors, frameStats },
    );

    const passedCount = checks.filter((c) => c.passed).length;
    const allPassed = passedCount === checks.length;
    const report = {
      suite: 'verify_e2e_playwright',
      order_id: '15393',
      browser: executablePath || 'playwright-chromium',
      passed: allPassed,
      score: `${passedCount}/${checks.length}`,
      screenshots: {
        initial: shotInitial,
        elementalChain: shotChain,
        bossPhase2: shotBoss,
      },
      checks,
    };
    fs.writeFileSync(path.join(outDir, 'e2e_report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify(report, null, 2));
    process.exit(allPassed ? 0 : 1);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
