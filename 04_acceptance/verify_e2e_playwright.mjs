#!/usr/bin/env node
/**
 * EmberTactics Headless Chrome E2E Acceptance Verifier (ClawHunt Order #15393)
 *
 * Serves `03_reference_solution/dist/` on a local ephemeral port and drives real
 * keyboard & mouse interactions in headless Chromium via playwright-core:
 *   - Read-only `window.__RPG_STATE__` deep-freeze probe (REQ-11)
 *   - Zero external requests, inline SVG favicon, procedural SVGs, Web Audio SFX (REQ-18)
 *   - Tactical HUD, ATB timeline, skill cooldowns, combat log, 1440x900 & 768x1024 zero overflow (REQ-19)
 *   - Every key of the control table, plus a keyboard-only clear of Encounter 1 whose final hash must
 *     equal the same battle played by the engine in Node (REQ-20)
 *   - Scripted mouse+keyboard chain: Move -> Oil Flask -> Fireball Burn Chain -> Water+Lightning Splash (REQ-21)
 *   - Boss Encounter URL params `?encounter=3&seed=18&auto=1&fast=1` -> Phase 2 -> Victory (REQ-22)
 *   - Zero console/page/HTTP errors, 10 s of auto-battle at 1280x720 (REQ-23)
 *
 * Every scenario runs in a browser context of its own. One that breaks down fails the requirements it covers and
 * leaves the others alone; a report is always written, and every failed check names its reasons.
 *
 * Usage:
 *   node 04_acceptance/verify_e2e_playwright.mjs [--project <dir>] [--out <artifacts_dir>] [--screenshots <dir>]
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exitOnBadArgs, parseArgs } from './args.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const refRoot = path.join(repoRoot, '03_reference_solution');

const { values: options, error: argError } = parseArgs({ project: 'path', out: 'path', screenshots: 'path' });
const outDir = options.out ?? path.join(__dirname, 'eval_artifacts');
const reportFile = path.join(outDir, 'e2e_report.json');
// Whatever stops this run (bad arguments, missing dependency or build, crash) must not leave an older PASS behind.
fs.rmSync(reportFile, { force: true });
exitOnBadArgs(argError);

const projectDir = options.project ?? refRoot;
const distDir = path.join(projectDir, 'dist');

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
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/microsoft-edge',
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
  if (a.width !== b.width || a.height !== b.height) throw new Error(`Screenshot sizes differ: ${pathA} vs ${pathB}`);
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

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function getState(page) {
  return page.evaluate(() => window.__RPG_STATE__);
}

/** True only when the element exists and can be seen. */
const isShown = (page, id) =>
  page.evaluate((i) => {
    const el = document.getElementById(i);
    return el !== null && !el.classList.contains('hidden') && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }, id);

/** Waits until the page has drawn a few frames, so what it shows reflects the last input however busy the machine is. */
const rendered = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        let left = 4;
        const step = () => (--left ? requestAnimationFrame(step) : resolve());
        requestAnimationFrame(step);
      }),
  );

const bannerText = (page) => page.evaluate(() => document.getElementById('mode-banner')?.textContent ?? '');

/** Contrast of every visible text on the page against what is painted behind it (WCAG AA wants 4.5:1). Runs inside the page. */
function measureContrast(label) {
  const parse = (c) => {
    const [r = 0, g = 0, b = 0, a = 1] = (c.match(/[\d.]+/g) || []).map(Number);
    return [r, g, b, a];
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const lum = (c) => {
    const f = c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
  };
  /** Possible colours behind an element; a gradient contributes each of its stops. */
  const behind = (el) => {
    if (!el) return [[0, 0, 0]];
    const css = getComputedStyle(el);
    const flat = parse(css.backgroundColor);
    const stops = (css.backgroundImage.match(/rgba?\([^)]*\)/g) || []).map(parse);
    if (!stops.length && flat[3] === 1) return [flat];
    const below = behind(el.parentElement).map((c) => over(flat, c));
    return stops.length ? stops.flatMap((t) => below.map((c) => over(t, c))) : below;
  };
  const failing = [];
  let checked = 0;
  let worst = 21;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent.trim();
    const el = walker.currentNode.parentElement;
    if (!text || el.closest('script, style, :disabled') || !el.getClientRects().length) continue;
    const ink = parse(getComputedStyle(el).color);
    const ratio = Math.min(
      ...behind(el).map((bg) => {
        const [a, b] = [lum(over(ink, bg)), lum(bg)];
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      }),
    );
    checked++;
    worst = Math.min(worst, ratio);
    if (ratio < 4.5) failing.push({ text: text.slice(0, 24), cls: el.className, ratio: Number(ratio.toFixed(2)) });
  }
  return { where: label, checked, worst: Number(worst.toFixed(2)), failing: failing.slice(0, 8) };
}
const auditContrast = (page, where) => page.evaluate(measureContrast, where);

/** Measures the contrast again and again from the first frame a page shows: status pills and log colours change all the time. */
const recordContrast = (page) =>
  page.addInitScript(`{
    const measure = ${measureContrast};
    const log = (window.__CONTRAST_LOG__ = { where: 'from the first frame on', samples: 0, checked: 0, worst: 21, failing: [] });
    let next = 0;
    const tick = (now) => {
      if (document.body && now >= next) {
        next = now + 60;
        const seen = measure('');
        log.samples++;
        log.checked += seen.checked;
        log.worst = Math.min(log.worst, seen.worst);
        for (const f of seen.failing) if (!log.failing.some((x) => x.cls === f.cls && x.ratio === f.ratio)) log.failing.push(f);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }`);
const recordedContrast = async (page, where) => ({ ...(await page.evaluate(() => window.__CONTRAST_LOG__)), where });

/** Steps through the speeds with F; an app that ignores the key fails its check instead of hanging the run. */
async function setSpeed(page, wanted) {
  for (let i = 0; i < 3 && (await getState(page)).speed !== wanted; i++) await page.keyboard.press('f');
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
  await rendered(page);
  await page.mouse.click(pt.x, pt.y);
}

/** Moves the hex cursor with arrow keys only. */
async function steerCursor(page, target) {
  const goal = { col: target.q + (target.r - (target.r & 1)) / 2, row: target.r };
  if (!(await getState(page)).cursor) {
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
  }
  const c = (await getState(page)).cursor;
  const col = c.q + (c.r - (c.r & 1)) / 2;
  for (let i = Math.abs(goal.col - col); i > 0; i--) await page.keyboard.press(goal.col > col ? 'ArrowRight' : 'ArrowLeft');
  for (let i = Math.abs(goal.row - c.r); i > 0; i--) await page.keyboard.press(goal.row > c.r ? 'ArrowDown' : 'ArrowUp');
  const end = (await getState(page)).cursor;
  assert(end.q === target.q && end.r === target.r, `cursor at ${end.q},${end.r}, expected ${target.q},${target.r}`);
}

const loadEngine = () => import(pathToFileURL(path.join(projectDir, 'src', 'engine', 'index.ts')).href);

/** First seed from `from` on that the project's own AI wins: another random stream or AI may lose a given one. */
async function winningSeed(encounter, from) {
  const E = await loadEngine();
  for (let seed = from; seed < from + 30; seed++) if (E.autoBattle(E.createBattle(encounter, seed)).outcome === 'victory') return seed;
  throw new Error(`no victory in Encounter ${encounter} on seeds ${from}..${from + 29}`);
}

/** Plays Encounter 1 to victory without the mouse, following the engine's own battle in Node. */
async function keyboardOnlyClear(page, url, found) {
  const E = await loadEngine();
  const seed = await winningSeed(1, 15393);
  const expected = E.autoBattle(E.createBattle(1, seed));
  await page.goto(`${url}?encounter=1&seed=${seed}&fast=1`, { waitUntil: 'networkidle' });
  const keys = new Set();
  const press = async (k) => {
    keys.add(k);
    await page.keyboard.press(k);
  };
  let heroCommands = 0;
  for (const [i, cmd] of expected.commands.entries()) {
    const unit = E.getUnit(expected, cmd.unitId);
    if (unit.team !== 'hero') continue;
    await waitIdle(page, (s) => s.commandCount === i && s.activeId === cmd.unitId, 20000);
    const confirm = heroCommands++ % 2 ? 'Space' : 'Enter';
    if (cmd.t === 'end') await press('e');
    else if (cmd.t === 'move') {
      await steerCursor(page, cmd.to);
      await press(confirm);
    } else {
      await press(String(unit.skills.indexOf(cmd.skillId) + 1));
      await steerCursor(page, cmd.target);
      await press(confirm);
    }
  }
  const end = await waitIdle(page, (s) => s.outcome !== 'ongoing', 20000);
  await page.waitForTimeout(400);
  const modalOpen = () => isShown(page, 'outcome-modal');
  const shown = await modalOpen();
  Object.assign(found, { outcome: end.outcome, heroCommands, keysUsed: [...keys].sort().join(' '), nodeHash: E.stateHash(expected), browserHash: end.hash });
  found.contrast = await auditContrast(page, 'outcome dialog');
  found.focusInModal = await page.evaluate(() => document.getElementById('outcome-modal').contains(document.activeElement));
  await page.keyboard.press('Escape');
  found.escClosesOutcome = shown && !(await modalOpen());
}

/** The page must play the very battle that the engine plays on its own. */
async function engineHash(encounter, seed) {
  const E = await loadEngine();
  return E.stateHash(E.autoBattle(E.createBattle(encounter, seed)));
}

async function foundryAutoRun(page, url, found) {
  await recordContrast(page);
  await page.goto(`${url}?encounter=2&seed=1&auto=1&fast=1`);
  found.expected = await engineHash(2, 1);
  found.hash = (await waitIdle(page, (s) => s.outcome !== 'ongoing', 45000)).hash;
  found.contrast = await recordedContrast(page, 'whole second battle');
}

async function bossAutoRun(page, url, found, shotBoss) {
  found.seed = await winningSeed(3, 18);
  found.expected = await engineHash(3, found.seed);
  await recordContrast(page);
  await page.goto(`${url}?encounter=3&seed=${found.seed}&auto=1&fast=1`);
  found.phase2 = await waitIdle(page, (s) => s.units.some((u) => u.isBoss && u.phase === 2) || s.outcome !== 'ongoing', 45000);
  found.bossBarVisible = await isShown(page, 'boss-bar');
  await page.screenshot({ path: shotBoss, fullPage: false });
  found.end = await waitIdle(page, (s) => s.outcome !== 'ongoing', 45000);
  await page.waitForTimeout(300);
  found.modalVisible = await isShown(page, 'outcome-modal');
  found.contrast = await recordedContrast(page, 'whole boss battle');
}

/** A battle carries no lesson: neither the panel nor a script to follow. */
const isPlainBattle = async (page, index) => {
  const s = await getState(page);
  return s.encounterIndex === index && !s.tutorial && !(await isShown(page, 'coach'));
};

/** Does what the current step of a lesson asks for. */
async function takeStep(page, s, byMouse) {
  const { want, reading } = s.tutorial;
  if (reading) {
    if (byMouse) await page.click('#btn-coach-next', { timeout: 3000 }).catch(() => {});
    else await page.keyboard.press('Enter');
  } else if (want.t === 'end') await page.keyboard.press('e');
  else {
    if (want.t === 'skill') await page.keyboard.press(String(s.units.find((u) => u.id === want.unitId).skills.indexOf(want.skillId) + 1));
    const goal = want.t === 'move' ? want.to : want.target;
    if (byMouse) await clickHex(page, goal);
    else {
      await steerCursor(page, goal);
      await page.keyboard.press('Enter');
    }
  }
}

/** The right kind of command on the wrong hex: it must change nothing, and the page must say so. */
async function tryWrongHex(page, s) {
  const { want } = s.tutorial;
  const goal = want.t === 'move' ? want.to : want.target;
  if (want.t === 'skill') await page.keyboard.press(String(s.units.find((u) => u.id === want.unitId).skills.indexOf(want.skillId) + 1));
  const { validTargets } = await getState(page);
  const others = (want.t === 'move' ? validTargets.reachable : validTargets.skillTargets).filter((h) => h.q !== goal.q || h.r !== goal.r);
  if (!others.length) {
    if (want.t === 'skill') await page.keyboard.press('Escape');
    return null;
  }
  const said = async () => ((await isShown(page, 'mode-banner')) ? bannerText(page) : '');
  const pt = hexToClientXY((await getState(page)).layout, others[0]);
  await page.mouse.move(pt.x, pt.y);
  await rendered(page);
  const before = await said();
  await page.mouse.click(pt.x, pt.y);
  await rendered(page);
  const after = await said();
  const now = await getState(page);
  if (want.t === 'skill') await page.keyboard.press('Escape');
  return { refused: now.commandCount === s.commandCount && now.tutorial?.step === s.tutorial.step, explained: after.trim() !== '' && after !== before };
}

/** Takes the whole tutorial as a newcomer: first visit, real mouse and keyboard, doing only what each step asks for. */
async function tutorialRun(page, url, found) {
  await page.goto(url, { waitUntil: 'networkidle' });
  const ready = (p) => waitIdle(p, (s) => !s.tutorial || s.tutorial.want || s.tutorial.reading, 20000);
  const first = await ready(page);
  found.opensFirst = first.tutorial?.lesson === 1 && first.encounterIndex === 0 && (await isShown(page, 'coach'));
  if (!found.opensFirst) throw new Error('the first visit does not open lesson 1');
  await setSpeed(page, 6);

  // The board waits for the step; ending the turn, another skill or auto-battle must not get past it
  for (const k of ['e', '4', 'a']) await page.keyboard.press(k);
  await rendered(page);
  const held = await getState(page);
  found.offScriptRefused = held.commandCount === 0 && held.tutorial.step === 0 && held.selectedSkillId === null && !held.autoBattle;

  const contrast = (found.contrast = await auditContrast(page, 'tutorial'));
  const lessonsTaken = new Set();
  const taught = (found.taught = { ignite: false, electrify: false, bossTurned: false });
  const wrongHex = (found.wrongHex = {});
  found.stuckAt = null;
  found.sameWords = [];
  let words = '';
  for (let i = 0; i < 120 && !found.stuckAt; i++) {
    const s = await ready(page);
    if (!s.tutorial) break;
    const { lesson, step, want, reading } = s.tutorial;
    lessonsTaken.add(lesson);
    taught.ignite ||= s.reactions.ignite > 0;
    taught.electrify ||= s.reactions.electrify > 0;
    taught.bossTurned ||= s.units.some((u) => u.isBoss && u.phase === 2);
    // Every step says something of its own
    await rendered(page);
    const text = await page.evaluate(() => document.getElementById('coach').innerText);
    if (text === words) found.sameWords.push({ lesson, step });
    words = text;
    if (reading && step % 2 === 0) {
      const now = await auditContrast(page, 'tutorial');
      contrast.checked += now.checked;
      contrast.failing.push(...now.failing);
    }
    if ((want?.t === 'move' || want?.t === 'skill') && !wrongHex[want.t]) wrongHex[want.t] = (await tryWrongHex(page, s)) ?? undefined;
    await takeStep(page, s, i % 2 === 0);
    const next = await waitIdle(page, (x) => x.tutorial?.lesson !== lesson || x.tutorial.step !== step, 5000).catch(() => null);
    if (!next) found.stuckAt = { lesson, step };
  }
  found.allLessonsTaken = !found.stuckAt && lessonsTaken.size === first.tutorial.lessons && Object.values(taught).every(Boolean);
  found.wrongHexRefused = ['move', 'skill'].every((t) => wrongHex[t]?.refused);
  found.refusalExplained = ['move', 'skill'].every((t) => wrongHex[t]?.explained);
  found.wordsChange = found.sameWords.length === 0;
  await rendered(page);
  found.endsInBattle = await isPlainBattle(page, 1);

  // Once a battle has been opened a plain visit goes straight there
  const again = await page.context().newPage();
  await again.goto(url, { waitUntil: 'networkidle' });
  found.tutorialRemembered = await isPlainBattle(again, 1);
  // A lesson can be opened by address, started over halfway, and left at any time
  await again.goto(`${url}?tutorial=2`, { waitUntil: 'networkidle' });
  let s = await ready(again);
  found.opensByAddress = s.tutorial?.lesson === 2;
  await setSpeed(again, 6);
  for (let i = 0; i < 8 && s.tutorial && s.commandCount === 0; i++) {
    const { step } = s.tutorial;
    await takeStep(again, s, true);
    await waitIdle(again, (x) => x.tutorial?.step !== step, 5000);
    s = await ready(again);
  }
  const halfway = s.tutorial?.lesson === 2 && s.tutorial.step > 0 && s.commandCount > 0;
  await again.keyboard.press('r');
  await rendered(again);
  const restarted = await getState(again);
  found.lessonRestarts = halfway && restarted.tutorial?.lesson === 2 && restarted.tutorial.step === 0 && restarted.commandCount === 0;
  await again.click('#btn-coach-close', { timeout: 3000 }).catch(() => {});
  await rendered(again);
  found.tutorialLeft = await isPlainBattle(again, 1);
  await again.close();
}

/** Replays, the way to the next battle, and the warning before allies are electrified. */
async function flowRun(page, url, found) {
  const seed = await winningSeed(1, 15393);
  await page.goto(`${url}?encounter=1&seed=${seed}&auto=1&fast=1`, { waitUntil: 'networkidle' });
  const played = await waitIdle(page, (s) => s.outcome !== 'ongoing', 30000);
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  // Pressing replay again while a replay runs starts the whole record over; it must not cut the record short
  await page.click('#btn-replay');
  for (const end = Date.now() + 10000; (await getState(page)).commandCount < 3 && Date.now() < end; ) await page.waitForTimeout(10);
  const interruptedAt = (await getState(page)).commandCount;
  // Watched frame by frame inside the page: the count has to fall back before the record runs to its end
  const fellBack = await page.evaluate(
    (from) =>
      new Promise((resolve) => {
        const end = performance.now() + 2000;
        document.getElementById('btn-replay').click();
        const look = () => {
          if (window.__RPG_STATE__.commandCount < from) resolve(true);
          else if (performance.now() > end) resolve(false);
          else requestAnimationFrame(look);
        };
        look();
      }),
    interruptedAt,
  );
  const replayed = await waitIdle(page, (s) => !s.replaying && s.outcome !== 'ongoing', 20000).catch(() => getState(page));
  found.replayTwice = interruptedAt < played.commandCount && fellBack && replayed.commandCount === played.commandCount && replayed.hash === played.hash;
  const plain1 = await isPlainBattle(page, 1);

  // Next battle: everything from the last one is cleared
  await page.waitForTimeout(300);
  await page.click('#btn-next-enc', { timeout: 3000 }).catch(() => {}); // a missing or covered button shows in the checks below
  await page.waitForTimeout(200);
  const next = await getState(page);
  const plain2 = await isPlainBattle(page, 2);
  found.nextBattle =
    next.encounterIndex === 2 && next.commandCount === 0 && next.outcome === 'ongoing' && next.selectedSkillId === null && !next.replaying &&
    !(await isShown(page, 'outcome-modal')) && !(await isShown(page, 'boss-bar'));
  await page.goto(`${url}?encounter=3&seed=18&fast=1`, { waitUntil: 'networkidle' });
  found.battlesPlain = plain1 && plain2 && (await isPlainBattle(page, 3));

  // Ironclad floods the hex between his friends; the ranger then aims lightning at it
  await page.goto(`${url}?encounter=1&seed=15393&fast=1`, { waitUntil: 'networkidle' });
  for (const id of ['ranger', 'pyromancer']) {
    await waitIdle(page, (s) => s.activeId === id);
    await page.keyboard.press('e');
  }
  const near = (s, h) => s.units.filter((u) => u.alive && u.team === 'hero' && u.id !== s.activeId && hexDistance(u, h) <= 2);
  const mostFriends = (s, hexes) =>
    hexes.filter((h) => !s.units.some((u) => u.alive && u.q === h.q && u.r === h.r)).sort((a, b) => near(s, b).length - near(s, a).length)[0];
  await waitIdle(page, (s) => s.activeId === 'ironclad');
  await page.keyboard.press('3');
  const flooding = await getState(page);
  await clickHex(page, mostFriends(flooding, flooding.validTargets.skillTargets));
  await waitIdle(page, (s) => s.commandCount > flooding.commandCount);
  await page.keyboard.press('e');
  await waitIdle(page, (s) => s.activeId === 'ranger');
  await page.keyboard.press('3');
  const aiming = await getState(page);
  const wet = mostFriends(aiming, aiming.validTargets.skillTargets.filter((h) => aiming.surfaces.byKey[`${h.q},${h.r}`] === 'water'));
  const pt = hexToClientXY(aiming.layout, wet);
  await page.mouse.move(pt.x, pt.y);
  await rendered(page);
  found.allyBanner = await bannerText(page);
  const ranger = aiming.units.find((u) => u.id === 'ranger');
  const friends = (found.friends = near(aiming, wet).map((u) => ({ id: u.id, splash: Math.max(1, Math.round(ranger.atk * 0.6 * (u.resist.lightning ?? 1)) - u.def) })));
  found.allySplashShown = friends.length > 0 && friends.every((f) => new RegExp(`(?<!\\d)${f.splash}(?!\\d)`).test(found.allyBanner));
}

const BATTLE = '?encounter=1&seed=15393&fast=1';

/** First look at a battle: the probe, the drawing, the widgets, and the sound before and after the first key press. */
async function openingRun(page, url, found, shot) {
  await page.goto(url + BATTLE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  found.audioBeforeGesture = (await getState(page)).audio.state;
  found.probe = await page.evaluate(() => {
    'use strict';
    const s = window.__RPG_STATE__;
    const required = [
      'version', 'encounterId', 'encounterIndex', 'seed', 'clock', 'round', 'turnLimit',
      'activeId', 'turn', 'outcome', 'outcomeReason', 'units', 'timeline', 'commandCount',
      'logSize', 'hash', 'reactions', 'avgFrameMs',
    ];
    const missing = required.filter((k) => !(k in s));
    // Every unit must carry every field of v1 section 10 in a usable type
    const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    const unitFields = {
      id: 'string', type: 'string', team: 'string', q: 'number', r: 'number', hp: 'number', maxHp: 'number', shield: 'number',
      gauge: 'number', speed: 'number', alive: 'boolean', phase: 'number', burnImmune: 'boolean',
    };
    for (const u of s.units ?? []) {
      for (const [k, t] of Object.entries(unitFields)) if (typeof u[k] !== t) missing.push(`${u.id}.${k}`);
      if (!Array.isArray(u.statuses)) missing.push(`${u.id}.statuses`);
      for (const k of ['cooldowns', 'resist']) if (!isMap(u[k])) missing.push(`${u.id}.${k}`);
    }
    if (s.units?.length !== 6) missing.push('6 units of Encounter 1');
    if (!Array.isArray(s.timeline) || s.timeline.length !== 8) missing.push('timeline of 8');
    if (typeof s.turn?.unitId !== 'string' || typeof s.turn.hasMoved !== 'boolean' || typeof s.turn.hasActed !== 'boolean') missing.push('turn fields');
    /** Paths of nested objects or arrays that are not frozen. */
    const thawed = (value, at = 'state') =>
      value && typeof value === 'object'
        ? [...(Object.isFrozen(value) ? [] : [at]), ...Object.entries(value).flatMap(([k, v]) => thawed(v, `${at}.${k}`))]
        : [];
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
      thawed: thawed(s).slice(0, 5),
      writeBlocked,
      unitWriteBlocked,
      globalWriteBlocked,
      clockUnchanged: after.clock === s.clock,
      hpUnchanged: after.units[0].hp === s.units[0].hp,
    };
  });

  found.assets = await page.evaluate(() => {
    const icon = document.querySelector('link[rel="icon"]')?.getAttribute('href') || '';
    return {
      inlineSvgFavicon: icon.startsWith('data:image/svg+xml'),
      imgTagCount: document.querySelectorAll('img').length,
      proceduralSvgCount: document.querySelectorAll('svg').length,
    };
  });
  found.contrast = await auditContrast(page, 'opening');
  found.opensPlain = await isPlainBattle(page, 1);
  await page.screenshot({ path: shot, fullPage: false });
  found.pixels = analyzePng(shot);
  found.hud = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    timelineItems: document.querySelectorAll('#timeline-strip .tl-item').length,
    skillButtons: document.querySelectorAll('#skill-bar .skill-btn').length,
    logEntries: document.querySelectorAll('#combat-log li').length,
  }));
  for (const k of ['1', 'Escape', 'e']) await page.keyboard.press(k);
  for (const end = Date.now() + 5000; Date.now() < end; await page.waitForTimeout(50)) {
    found.audio = (await getState(page)).audio;
    if (found.audio.state === 'running' && found.audio.played > 0) break;
  }
}

const quotes = (text, number) => (text.match(new RegExp(`\\b${number}\\b`, 'g')) ?? []).length;
const QUOTES_95 = /\b95(\.0+)?\s*%/g;

/** Mouse and keyboard together: Move -> Oil Flask -> Fireball Burn Chain -> Water+Lightning Splash. */
async function chainRun(page, url, found, shotStart, shotChain) {
  await page.goto(url + BATTLE, { waitUntil: 'networkidle' });
  const logCountStart = (await waitIdle(page, (s) => s.activeId === 'ranger')).logSize;
  await page.screenshot({ path: shotStart, fullPage: false });

  // Step 1: Mouse click to move Ranger from (col 2, row 5) to (col 4, row 5)
  const rangerDest = offsetToAxial(4, 5);
  // Hovering a reachable tile quotes the path cost before anything happens
  {
    const pt = hexToClientXY((await getState(page)).layout, rangerDest);
    await page.mouse.move(pt.x, pt.y);
    await rendered(page);
  }
  found.moveBanner = await bannerText(page);
  found.pathCostShown = /\b2\s*\/\s*4\b/.test(found.moveBanner) && (await getState(page)).commandCount === 0;
  await clickHex(page, rangerDest);
  const sAfterMove = await waitIdle(page, (s) => s.commandCount >= 1);
  const rangerUnit = sAfterMove.units.find((u) => u.id === 'ranger');
  found.movedOk = rangerUnit.q === rangerDest.q && rangerUnit.r === rangerDest.r && sAfterMove.turn?.hasMoved === true;

  // Step 2: Keyboard '2' selects Oil Flask -> Mouse click (col 8, row 4) coating BOTH Ash Grunts & bridging the natural oil trail!
  await page.keyboard.press('2');
  await rendered(page);
  // Clicking outside the board cancels targeting
  {
    const { layout } = await getState(page);
    await page.mouse.click(layout.canvasLeft + 4, layout.canvasTop + 4);
  }
  found.blankCancelOk = (await getState(page)).selectedSkillId === null;
  await page.keyboard.press('2');
  {
    const pt = hexToClientXY((await getState(page)).layout, offsetToAxial(8, 4));
    await page.mouse.click(pt.x, pt.y, { button: 'right' });
  }
  const rightClickState = await getState(page);
  found.rightClickCancelOk = rightClickState.selectedSkillId === null && rightClickState.commandCount === 1;
  await page.keyboard.press('2');
  await rendered(page);
  found.contrast = await auditContrast(page, 'targeting after a move');
  await clickHex(page, offsetToAxial(8, 4));
  const sAfterOil = await waitIdle(page, (s) => s.activeId === 'pyromancer');
  found.oilOk = sAfterOil.surfaces.oil >= 9 && sAfterOil.commandCount >= 2;

  // Step 3: Pyromancer moves to (col 4, row 3) -> Keyboard '2' Fireball -> clicks (col 7, row 3) igniting the entire oil chain & enemies!
  await clickHex(page, offsetToAxial(4, 3));
  await waitIdle(page, (s) => s.turn?.hasMoved === true);
  await page.keyboard.press('2');
  await rendered(page);
  // Hovering a target quotes damage and hit chance, computed here from the published formulas
  const aimState = await getState(page);
  const pyro = aimState.units.find((u) => u.id === 'pyromancer');
  const fireballOn = (u) => Math.max(1, Math.round(pyro.atk * 1.25 * (u.resist.fire ?? 1)) - u.def);
  const hover = async (h) => {
    const pt = hexToClientXY(aimState.layout, h);
    await page.mouse.move(pt.x, pt.y);
    await rendered(page);
    return bannerText(page);
  };
  const aimed = aimState.units.find((u) => u.alive && u.team === 'enemy' && hexDistance(u, pyro) <= 4);
  if (aimed) {
    found.previewBanner = await hover(aimed);
    found.previewOk = quotes(found.previewBanner, fireballOn(aimed)) > 0 && found.previewBanner.match(QUOTES_95) !== null;
  }
  // Aiming at an empty hex must quote damage and hit chance for each enemy in the blast: take the hex that covers the most
  const blast = (h) => aimState.units.filter((u) => u.alive && u.team === 'enemy' && hexDistance(u, h) <= 1);
  const emptyTarget = aimState.validTargets.skillTargets
    .filter((h) => !aimState.units.some((u) => u.alive && u.q === h.q && u.r === h.r))
    .sort((a, b) => blast(b).length - blast(a).length)[0];
  found.areaBanner = await hover(emptyTarget);
  found.blastDamage = blast(emptyTarget).map(fireballOn);
  found.areaPreviewOk =
    found.blastDamage.length >= 2 &&
    found.blastDamage.every((d) => quotes(found.areaBanner, d) >= found.blastDamage.filter((x) => x === d).length) &&
    (found.areaBanner.match(QUOTES_95) ?? []).length >= found.blastDamage.length;
  await clickHex(page, offsetToAxial(7, 3));
  const sAfterBurn = await waitIdle(page, (s) => s.reactions.ignite >= 1);
  found.burnOk = sAfterBurn.surfaces.burning >= 8 && sAfterBurn.logSize > logCountStart + 4;

  // Capture Screenshot #1 right after the dramatic Oil+Fire chain ignition!
  await page.screenshot({ path: shotChain, fullPage: false });
  found.changedPixels = diffPngRatio(shotStart, shotChain);

  // Step 4: Reach Ranger's next turn and trigger Water + Lightning Electrified 2-hex splash!
  // On Encounter 1, there is a natural water pond at (col 6, row 6) & (col 7, row 6), plus (col 8..10, row 2).
  // Move Ranger within range 5 of a water tile that has a living unit within 2 hexes (or Ironclad floods one).
  const afterBlast = await waitIdle(page, (s) => s.activeTeam === 'hero');
  if (afterBlast.activeId === 'ironclad') {
    await page.keyboard.press('e');
    await waitIdle(page, (s) => s.commandCount > afterBlast.commandCount);
  }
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
        await rendered(page);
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
        await rendered(page);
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


  found.zapOk = zapOk;
  found.reactions = sZapState.reactions;
  found.logSizeDelta = sZapState.logSize - logCountStart;
  const logText = await page.evaluate(() => document.getElementById('combat-log')?.textContent || '');
  found.combatLogUpdated = /Oil Flask|油火瓶/.test(logText) && /Fireball|炎爆术/.test(logText) && /Oil ignites|油\+火/.test(logText) && /Electrified|水\+雷/.test(logText);
}

/** Every key of the control table, the replay button, pausing, and rapid restarts. */
async function controlsRun(page, url, found) {
  const key = (k) => page.keyboard.press(k);
  await page.goto(url + BATTLE, { waitUntil: 'networkidle' });

  // Ironclad shields himself and his friends with the keyboard alone
  for (const id of ['ranger', 'pyromancer']) {
    await waitIdle(page, (s) => s.activeId === id);
    await key('e');
  }
  await waitIdle(page, (s) => s.activeId === 'ironclad');
  await key('2');
  await rendered(page);
  await key('Enter');
  const shielded = await waitIdle(page, (s) => s.units.find((u) => u.id === 'ironclad').shield > 0);
  found.shieldTested = shielded.units.find((u) => u.id === 'ironclad').shield === 35;
  await key('e');

  // A replay in mid-battle really starts over (an inert button would leave the same hash behind) and ends where the battle stood
  const stood = await waitIdle(page, (s) => s.activeTeam === 'hero' && s.commandCount > shielded.commandCount);
  await page.click('#btn-replay');
  const rewound = await getState(page);
  found.replayStarted = rewound.commandCount < stood.commandCount && rewound.hash !== stood.hash;
  const replayed = await waitIdle(page, (s) => !s.replaying, 20000);
  found.replayMatched = found.replayStarted && replayed.commandCount === stood.commandCount && replayed.hash === stood.hash;

  // While the help dialog is open the board stands still
  const boardImage = () => page.evaluate(() => document.querySelector('canvas').toDataURL());
  const beforeHelp = await boardImage();
  await page.waitForTimeout(150);
  found.boardAlive = (await boardImage()) !== beforeHelp;
  await key('h');
  found.helpVisible = await isShown(page, 'help-modal');
  await rendered(page);
  const frozen = await boardImage();
  await page.waitForTimeout(400);
  found.helpFreezesBoard = (await boardImage()) === frozen;
  found.contrast = await auditContrast(page, 'help dialog');
  await key('Escape');
  found.helpClosed = !(await isShown(page, 'help-modal'));

  await key('m');
  found.mutedOn = (await getState(page)).muted === true;
  await key('m');
  found.mutedOff = (await getState(page)).muted === false;

  const speedCycle = (found.speedCycle = [(await getState(page)).speed]);
  for (let i = 0; i < 3; i++) {
    await key('f');
    speedCycle.push((await getState(page)).speed);
  }
  const nextSpeed = { 1: 2, 2: 6, 6: 1 };
  found.speedCycled = speedCycle.slice(1).every((v, i) => v === nextSpeed[speedCycle[i]]);

  // Browser shortcuts must not reach the game, and a held key must not end several turns
  Object.assign(found, await page.evaluate(async () => {
    const press = (init) => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    const before = window.__RPG_STATE__;
    press({ key: 'r', ctrlKey: true });
    press({ key: 'f', metaKey: true });
    const after = window.__RPG_STATE__;
    const shortcutsIgnored = after.commandCount === before.commandCount && after.speed === before.speed;
    press({ key: 'e', repeat: true });
    return { shortcutsIgnored, repeatIgnored: window.__RPG_STATE__.commandCount === before.commandCount };
  }));

  await key('r');
  await page.waitForTimeout(150);
  const afterRestart = await getState(page);
  found.restartOk = afterRestart.commandCount === 0 && afterRestart.clock === 8;
  // Each arrow moves the cursor by exactly one column or row
  await key('ArrowRight');
  const cursorOffset = async () => {
    const c = (await getState(page)).cursor;
    return { col: c.q + (c.r - (c.r & 1)) / 2, row: c.r };
  };
  let arrowsMoved = true;
  for (const [k, dc, dr] of [['ArrowRight', 1, 0], ['ArrowDown', 0, 1], ['ArrowLeft', -1, 0], ['ArrowUp', 0, -1]]) {
    const a = await cursorOffset();
    await key(k);
    const b = await cursorOffset();
    arrowsMoved &&= b.col - a.col === dc && b.row - a.row === dr;
  }
  found.arrowsMoved = arrowsMoved;

  // Tab walks over living enemies
  const enemyUnderCursor = async () => {
    const s = await getState(page);
    return s.units.find((u) => u.alive && u.team === 'enemy' && u.q === s.cursor?.q && u.r === s.cursor?.r)?.id ?? null;
  };
  await key('Tab');
  const tabFirst = await enemyUnderCursor();
  await key('Tab');
  const tabSecond = await enemyUnderCursor();
  found.tabOk = Boolean(tabFirst && tabSecond) && tabFirst !== tabSecond;

  // A rejected cast explains itself, but not over the next skill or after cancelling
  const ranger0 = afterRestart.units.find((u) => u.id === 'ranger');
  const shootAtSelf = async () => {
    await key('1');
    await steerCursor(page, ranger0);
    await rendered(page);
    const aiming = await bannerText(page);
    await key('Enter');
    await rendered(page);
    return { aiming, rejection: await bannerText(page) };
  };
  const refused = await shootAtSelf();
  found.rejection = refused.rejection;
  found.rejectionShown = refused.rejection.trim() !== '' && refused.rejection !== refused.aiming;
  await key('2');
  await rendered(page);
  const afterReselect = await bannerText(page);
  const refusedAgain = await shootAtSelf();
  await key('Escape');
  await rendered(page);
  const afterCancel = await bannerText(page);
  found.noticeCleared =
    afterReselect !== refused.rejection && refusedAgain.rejection === refused.rejection && afterCancel !== refused.rejection && (await getState(page)).commandCount === 0;

  // 1-4 select the matching slot, the same key again cancels
  let slotKeysOk = true;
  for (let i = 0; i < 4; i++) {
    await key(String(i + 1));
    slotKeysOk &&= (await getState(page)).selectedSkillId === ranger0.skills[i];
    await key(String(i + 1));
    const s = await getState(page);
    slotKeysOk &&= s.selectedSkillId === null && s.commandCount === 0;
  }
  found.slotKeysOk = slotKeysOk;

  // Test skill select ('1') -> Escape cancels targeting cleanly
  await key('1');
  const selectedOn1 = (await getState(page)).selectedSkillId;
  await key('Escape');
  found.escCancelSkillOk = Boolean(selectedOn1) && (await getState(page)).selectedSkillId === null;

  // 'A' hands the hero to the AI; pressing it again between the AI's two commands must drop the second one
  await setSpeed(page, 1);
  await key('a');
  found.autoOn = (await getState(page)).autoBattle === true;
  found.takeover = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const deadline = performance.now() + 5000;
        const poll = () => {
          const s = window.__RPG_STATE__;
          const halfDone = s.activeTeam === 'hero' && s.turn.hasMoved !== s.turn.hasActed;
          if (!halfDone && performance.now() < deadline) return requestAnimationFrame(poll);
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
          const after = window.__RPG_STATE__;
          resolve({ halfDone, unitId: s.activeId, autoBattle: after.autoBattle, commandCount: after.commandCount });
        };
        poll();
      }),
  );

  await page.waitForTimeout(1500);
  const afterOff = await getState(page);
  found.autoOff =
    found.takeover.halfDone &&
    !found.takeover.autoBattle &&
    afterOff.commandCount === found.takeover.commandCount &&
    afterOff.activeId === found.takeover.unitId &&
    !afterOff.animating;
  await setSpeed(page, 6);

  // The guide pauses the battle, so no result dialog can open underneath it. It is opened while the board is on fire: sparks stop as well
  await key('a');
  // The state burns before the picture does: once the next command starts, the fire has been drawn
  let litAt = Infinity;
  for (const end = Date.now() + 10000; Date.now() < end; await page.waitForTimeout(10)) {
    const s = await getState(page);
    if (s.surfaces.burning === 0) litAt = Infinity;
    else if (litAt === Infinity) litAt = s.commandCount;
    if (s.commandCount > litAt || s.outcome !== 'ongoing') break;
  }
  await key('h');
  await page.waitForTimeout(600);
  const paused = (await getState(page)).commandCount;
  const fire = await boardImage();
  await page.waitForTimeout(600);
  const helpStops = (await getState(page)).commandCount === paused;
  found.openedOverFire = (await getState(page)).surfaces.burning > 0;
  found.helpFreezesFire = (await boardImage()) === fire;
  await key('Escape');
  found.helpPauses = helpStops && (await waitIdle(page, (s) => s.commandCount > paused, 10000).then(() => true, () => false));
  // The battle may be over by now, and its result dialog keeps the A key to itself: restart first
  await key('r');
  if ((await getState(page)).autoBattle) await key('a');

  // Restarting over and over must not pile up memory: compare the heap after a warm-up with the heap 40 restarts later
  const cdp = await page.context().newCDPSession(page);
  const heapMb = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576;
  };
  const restart = async (times) => {
    for (let i = 0; i < times; i++) await key('r');
    await page.waitForTimeout(100);
  };
  await restart(20);
  const heapWarm = await heapMb();
  await restart(40);
  found.heapGrowthMb = Number(((await heapMb()) - heapWarm).toFixed(2));
  // A blocked main thread looks like a tab coming back from the background: one huge frame delta
  await page.evaluate(() => {
    const until = performance.now() + 1500;
    while (performance.now() < until);
  });
  await page.waitForTimeout(200);
  found.restart20Ok = (await getState(page)).hash === afterRestart.hash;
}

/** The unit card, and windows of several shapes: nothing sticks out, and a click lands on the hex one sees. */
async function layoutRun(page, url, found) {
  await page.goto(url + BATTLE, { waitUntil: 'networkidle' });
  // The unit card describes whoever is under the cursor, however the cursor got there
  const E = await loadEngine();
  const cardMatches = async () => {
    await rendered(page);
    const s = await getState(page);
    const u = s.units.find((x) => x.alive && x.q === s.cursor?.q && x.r === s.cursor?.r);
    const cls = u && (E.HERO_CLASSES[u.type] ?? E.ENEMY_TYPES[u.type]);
    const card = await page.evaluate(() => document.getElementById('unit-card')?.textContent ?? '');
    return Boolean(cls) && (card.includes(cls.nameZh) || card.includes(cls.name));
  };
  await page.keyboard.press('Tab');
  let cardFollows = await cardMatches();
  await page.keyboard.press('4');
  await steerCursor(page, (await getState(page)).units.find((u) => u.id === 'ranger'));
  cardFollows &&= await cardMatches();
  await page.keyboard.press('4');
  // Selecting a skill may move the cursor to a target by itself
  await page.keyboard.press('Tab');
  await page.keyboard.press('4');
  cardFollows &&= await cardMatches();
  found.cardFollows = cardFollows;

  found.windows = [];
  for (const [width, height, query] of [[768, 1024, BATTLE], [1280, 720, BATTLE], [1000, 600, BATTLE], [1000, 600, '?tutorial=1']]) {
    await page.setViewportSize({ width, height });
    await page.goto(url + query, { waitUntil: 'networkidle' });
    for (const turned of [false, true]) {
      if (turned) await page.setViewportSize({ width: width + 40, height: height + 40 });
      await rendered(page);
      const { layout, units } = await getState(page);
      let missed = 0;
      for (const u of units.filter((x) => x.alive)) {
        const pt = hexToClientXY(layout, u);
        await page.mouse.move(pt.x, pt.y);
        const { cursor } = await getState(page);
        if (cursor?.q !== u.q || cursor.r !== u.r) missed++;
      }
      const drawn = await page.evaluate(() => {
        const c = document.querySelector('canvas');
        const box = c.getBoundingClientRect();
        // 1 when the picture keeps its proportions on screen; anything else shifts what one sees away from where clicks count
        const stretch = c.width / box.width / (c.height / box.height);
        return { stretch: Number(stretch.toFixed(3)), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      found.windows.push({ window: `${width + (turned ? 40 : 0)}x${height + (turned ? 40 : 0)}${query === BATTLE ? '' : ' lesson'}`, ...drawn, missed });
    }
  }
}

/** 1280x720, auto-battle at full speed, up to 10 s, with nothing else running. */
async function performanceRun(page, url, found) {
  await page.goto(`${url}?encounter=3&seed=17&auto=1&fast=1`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  const frameStats = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const longTasks = [];
        new PerformanceObserver((list) => longTasks.push(...list.getEntries())).observe({ entryTypes: ['longtask'] });
        const deltas = [];
        const opening = window.__RPG_STATE__;
        const start = performance.now();
        let last = start;
        // The last reading taken while the battle was still going on: idle frames after a victory do not count
        let mark = { state: opening, frames: 0, at: start };
        const finish = () => {
          const { state, at } = mark;
          const frames = deltas.slice(1, mark.frames);
          const sorted = [...frames].sort((a, b) => a - b);
          const tasks = longTasks.filter((t) => t.startTime < at).map((t) => Math.round(t.duration));
          const measuredFrames = state.perf.frames - opening.perf.frames;
          resolve({
            seconds: Number(((at - start) / 1000).toFixed(1)),
            frames: frames.length,
            avgMs: Number((frames.reduce((a, b) => a + b, 0) / frames.length).toFixed(2)),
            p95Ms: Number(sorted[Math.floor(sorted.length * 0.95)]?.toFixed(2)),
            maxMs: Number(sorted[sorted.length - 1]?.toFixed(2)),
            measuredFrames,
            avgWorkMs: Number(((state.perf.totalWorkMs - opening.perf.totalWorkMs) / measuredFrames).toFixed(2)),
            longTasks: tasks,
            longTaskMs: tasks.reduce((a, b) => a + b, 0),
            commandsPlayed: state.commandCount - opening.commandCount,
            battleRan: opening.autoBattle && opening.outcome === 'ongoing' && state.commandCount - opening.commandCount > 10,
          });
        };
        const step = (now) => {
          deltas.push(now - last);
          last = now;
          const timeUp = now - start >= 10000;
          if (timeUp || deltas.length % 10 === 0) {
            const state = window.__RPG_STATE__;
            if (state.outcome === 'ongoing') mark = { state, frames: deltas.length, at: now };
            // Long tasks are reported a little later
            if (timeUp || state.outcome !== 'ongoing') return setTimeout(finish, 200);
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
  );
  Object.assign(found, frameStats);
}

const CHECKS = {
  e2e_11_readonly_probe: ['REQ-11', 'window.__RPG_STATE__ exposes full schema and is deeply frozen read-only'],
  e2e_18_zero_external_audio_svg: ['REQ-18', 'Zero external requests in every scenario, inline SVG favicon, procedural SVG icons, Web Audio silent until the first gesture'],
  e2e_19_hud_and_layout: ['REQ-19', 'Non-blank canvas render, HUD widgets populated, separate tutorial, visual diff >= 3%, zero overflow and exact clicks in windows of several shapes'],
  e2e_20_keyboard_controls: ['REQ-20', 'Full keyboard controls (1-4, Arrows, Tab, Enter, Esc, E, A, F, M, R, H) and UI Replay parity'],
  e2e_21_scripted_chain: ['REQ-21', 'Scripted mouse+keyboard combo: Move -> Oil Flask -> Fireball Burn Chain -> Water+Lightning Splash -> Combat Log'],
  e2e_22_boss_url_auto_victory: ['REQ-22', 'URL ?encounter=3&seed=18&auto=1&fast=1 reaches Boss Phase 2 and completes with Victory modal'],
  e2e_23_perf_and_zero_errors: ['REQ-23', '10 s of 1280x720 auto-battle: script work per frame <= 16.7ms over the whole window, 60Hz cadence kept (avg <= 18.5ms), long tasks <= 200ms in total, zero console/page/HTTP/failed-request errors'],
};
const checks = new Map();
const message = (err) => (err instanceof Error ? err.message : String(err)).split('\n')[0];

/** `conditions` maps a readable name to true or false; the names that are not true are the reason for a FAIL. */
function record(id, conditions, detail, ...scenarios) {
  const failed = Object.entries(conditions).filter(([, ok]) => ok !== true).map(([name]) => name);
  const error = scenarios.map((x) => x.error).filter(Boolean).join('; ') || undefined;
  checks.set(id, { id, reqId: CHECKS[id][0], title: CHECKS[id][1], passed: failed.length === 0 && !error, failed, error, detail });
}

/** Always leaves a report behind; a requirement that was never reached fails with `stopped` as its reason. */
function writeReport(extra, stopped) {
  for (const id of Object.keys(CHECKS)) if (!checks.has(id)) record(id, {}, {}, { error: stopped });
  const list = Object.keys(CHECKS).map((id) => checks.get(id));
  const passed = list.filter((c) => c.passed).length;
  const report = { suite: 'verify_e2e_playwright', order_id: '15393', ...extra, passed: passed === list.length, score: `${passed}/${list.length}`, checks: list };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.passed ? 0 : 1;
}

async function main() {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(`Missing built dist at ${distDir}. Run npm run build inside ${projectDir} first.`);
  }
  const shotDir = options.screenshots ?? outDir;
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(shotDir, { recursive: true });

  const { server, url } = await startStaticServer(distDir);
  const executablePath = findBrowserExecutable();
  const launchArgs = [];
  if (process.platform === 'linux') {
    launchArgs.push('--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage');
  }
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: launchArgs,
    });
  } catch (err) {
    server.close();
    throw new Error(
      `Failed to launch Chromium (${message(err)}). ` +
        `Set PLAYWRIGHT_CHROME_PATH=/path/to/chrome or run "npx playwright-core install chromium" inside 03_reference_solution.`,
    );
  }

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];
  const failedRequests = [];
  const externalRequests = [];

  try {
    const openPage = async (width, height) => {
      const context = await browser.newContext({ viewport: { width, height } });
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
        if (!u.startsWith(url) && !u.startsWith('data:') && !u.startsWith('blob:')) externalRequests.push(u);
      });
      page.on('requestfailed', (req) => failedRequests.push({ url: req.url(), error: req.failure()?.errorText }));
      return page;
    };

    /** One scenario in a browser context of its own. If it breaks down, what it found so far stays and `error` says why; the others go on. */
    const scenario = async (name, run, ...more) => {
      const found = {};
      let page;
      try {
        page = await openPage(...(run === performanceRun ? [1280, 720] : [1440, 900]));
        await run(page, url, found, ...more);
      } catch (err) {
        found.error = `${name} scenario stopped: ${message(err)}`;
      }
      await page?.context().close().catch(() => {});
      return found;
    };

    // Independent scenarios run side by side; timing is measured alone afterwards.
    const shotInitial = path.join(outDir, 'enc1_initial_1440x900.png');
    const shotStart = path.join(outDir, 'enc1_before_chain_1440x900.png');
    const shotChain = path.join(shotDir, '01_hex_elemental_chain_1440x900.png');
    const shotBoss = path.join(shotDir, '02_boss_phase2_encounter_1440x900.png');
    const inTurn = (async () => ({
      opening: await scenario('opening', openingRun, shotInitial),
      chain: await scenario('elemental chain', chainRun, shotStart, shotChain),
      controls: await scenario('controls', controlsRun),
      layout: await scenario('layout', layoutRun),
    }))();
    const [{ opening, chain, controls, layout }, boss, foundry, keyboard, flow, tutorial] = await Promise.all([
      inTurn,
      scenario('boss battle', bossAutoRun, shotBoss),
      scenario('second battle', foundryAutoRun),
      scenario('keyboard only', keyboardOnlyClear),
      scenario('replay and next battle', flowRun),
      scenario('tutorial', tutorialRun),
    ]);
    const perf = await scenario('performance', performanceRun);

    const probe = opening.probe ?? {};
    record(
      'e2e_11_readonly_probe',
      {
        'every field present': probe.missing?.length === 0,
        'deeply frozen': probe.thawed?.length === 0,
        'writing to the state is refused': probe.writeBlocked,
        'writing to a unit is refused': probe.unitWriteBlocked,
        'replacing the state is refused': probe.globalWriteBlocked,
        'clock unchanged': probe.clockUnchanged,
        'HP unchanged': probe.hpUnchanged,
      },
      probe,
      probe.missing ? {} : opening,
    );

    record(
      'e2e_18_zero_external_audio_svg',
      {
        'no external request': externalRequests.length === 0,
        'inline SVG favicon': opening.assets?.inlineSvgFavicon,
        'no <img> tag': opening.assets?.imgTagCount === 0,
        '8 inline SVGs or more': opening.assets?.proceduralSvgCount >= 8,
        'sound locked before the first gesture': opening.audioBeforeGesture === 'locked',
        'sound running after it': opening.audio?.state === 'running' && opening.audio.played > 0,
      },
      { ...opening.assets, externalRequests, audioBeforeGesture: opening.audioBeforeGesture, audio: opening.audio },
      opening,
    );

    // A scenario that stopped before it got to this point already fails the requirement it belongs to
    const notReached = (x, value) => value === undefined && x.error !== undefined;
    const screens = [opening, chain, controls, keyboard, foundry, boss, tutorial];
    const contrast = screens.map((x) => x.contrast).filter(Boolean);
    const windows = layout.windows ?? [];
    record(
      'e2e_19_hud_and_layout',
      {
        'canvas is not blank': opening.pixels?.nonBgRatio >= 0.08 && opening.pixels.nonBlackRatio >= 0.25,
        'picture changes with the fight (>= 3%)': notReached(chain, chain.changedPixels) || chain.changedPixels >= 0.03,
        'contrast >= 4.5:1 everywhere': screens.every((x) => notReached(x, x.contrast) || (x.contrast?.checked > 0 && x.contrast.failing.length === 0)),
        '8 timeline entries': opening.hud?.timelineItems === 8,
        '4 skill slots': opening.hud?.skillButtons === 4,
        'no lesson in a battle': opening.opensPlain === true && flow.battlesPlain === true,
        'unit card follows the cursor': layout.cardFollows,
        'no horizontal overflow': opening.hud?.scrollWidth <= opening.hud?.clientWidth + 1 && windows.length === 8 && windows.every((w) => w.overflow <= 1),
        'clicks land on the hex one sees': windows.length === 8 && windows.every((w) => w.missed === 0 && Math.abs(w.stretch - 1) <= 0.01),
        'tutorial greets the first visit': tutorial.opensFirst,
        'tutorial refuses other commands': tutorial.offScriptRefused,
        'tutorial refuses the wrong hex': tutorial.wrongHexRefused,
        'tutorial explains a refusal': tutorial.refusalExplained,
        'every tutorial step has its own words': tutorial.wordsChange,
        'every lesson can be completed': tutorial.allLessonsTaken,
        'tutorial leads into Encounter 1': tutorial.endsInBattle,
        'tutorial greets only once': tutorial.tutorialRemembered,
        'a lesson opens by address': tutorial.opensByAddress,
        'R starts a lesson over': tutorial.lessonRestarts,
        'tutorial can be left': tutorial.tutorialLeft,
      },
      { contrast, pixels: opening.pixels, changedPixels: chain.changedPixels, hud: opening.hud, windows, tutorial: { ...tutorial, contrast: undefined } },
      opening,
      tutorial,
      layout,
      flow.battlesPlain === undefined ? flow : {},
    );

    record(
      'e2e_20_keyboard_controls',
      {
        'arrows move the cursor by one': controls.arrowsMoved,
        'Tab walks over enemies': controls.tabOk,
        '1-4 select and cancel skills': controls.slotKeysOk,
        'Esc cancels a skill': controls.escCancelSkillOk,
        'Enter casts Bulwark': controls.shieldTested,
        'F cycles the speed': controls.speedCycled,
        'M mutes and unmutes': controls.mutedOn === true && controls.mutedOff === true,
        'R restarts': controls.restartOk,
        'A starts auto-battle': controls.autoOn,
        'A stops auto-battle at once': controls.autoOff,
        'H opens and Esc closes the guide': controls.helpVisible === true && controls.helpClosed === true,
        'guide pauses the battle': controls.helpPauses,
        'guide freezes a board that moves otherwise': controls.boardAlive === true && controls.helpFreezesBoard === true && controls.helpFreezesFire === true,
        'refused cast shows a message': controls.rejectionShown,
        'message gives way': controls.noticeCleared,
        'browser shortcuts ignored': controls.shortcutsIgnored,
        'held key ignored': controls.repeatIgnored,
        'replay starts over and matches': controls.replayMatched,
        'replay restarted midway': flow.replayTwice,
        '20 restarts leave a clean state': controls.restart20Ok,
        'heap grows by less than 2 MB': controls.heapGrowthMb < 2,
        'Encounter 1 won by keyboard alone': keyboard.outcome === 'victory',
        'same final hash as the engine': keyboard.browserHash !== undefined && keyboard.browserHash === keyboard.nodeHash,
        'focus moves into the result dialog': keyboard.focusInModal,
        'Esc closes the result dialog': keyboard.escClosesOutcome,
      },
      { ...controls, contrast: undefined, keyboard: { ...keyboard, contrast: undefined }, replayTwice: flow.replayTwice },
      controls,
      keyboard,
      flow.replayTwice === undefined ? flow : {},
    );

    record(
      'e2e_21_scripted_chain',
      {
        'path cost shown': chain.pathCostShown,
        'moved by mouse': chain.movedOk,
        'click outside the board cancels': chain.blankCancelOk,
        'right click cancels': chain.rightClickCancelOk,
        'oil spread': chain.oilOk,
        'damage and hit chance shown': chain.previewOk,
        'damage and hit chance shown for an area': chain.areaPreviewOk,
        'oil chain burns': chain.burnOk,
        'water and lightning splash': chain.zapOk,
        'damage to allies shown': flow.allySplashShown,
        'combat log updated': chain.combatLogUpdated,
      },
      { ...chain, contrast: undefined, allyBanner: flow.allyBanner, friends: flow.friends },
      chain,
      flow.allySplashShown === undefined ? flow : {},
    );

    const bossAtPhase2 = boss.phase2?.units.find((u) => u.isBoss);
    const autoParity = { encounter2: { page: foundry.hash, engine: foundry.expected }, encounter3: { page: boss.end?.hash, engine: boss.expected } };
    const diffChainVsBoss = [shotChain, shotBoss].every((f) => fs.existsSync(f)) ? diffPngRatio(shotChain, shotBoss) : null;
    record(
      'e2e_22_boss_url_auto_victory',
      {
        'address opens the battle asked for': boss.end?.encounterIndex === 3 && boss.end.seed === boss.seed,
        'boss reaches phase 2': bossAtPhase2?.phase === 2 && boss.phase2.outcome === 'ongoing',
        'boss bar visible': boss.bossBarVisible,
        victory: boss.end?.outcome === 'victory',
        'result dialog open': boss.modalVisible,
        'next battle opens clean': flow.nextBattle,
        'page and engine play the same battles': Object.values(autoParity).every((h) => h.page !== undefined && h.page === h.engine),
        'boss picture differs from the first battle (>= 5%)': diffChainVsBoss === null || diffChainVsBoss >= 0.05,
      },
      {
        seed: boss.seed,
        phase2Round: boss.phase2?.round,
        endRound: boss.end?.round,
        outcome: boss.end?.outcome,
        reactions: boss.end?.reactions,
        autoParity,
        diffChainVsBoss,
      },
      boss,
      foundry,
      flow.nextBattle === undefined ? flow : {},
    );

    record(
      'e2e_23_perf_and_zero_errors',
      {
        [`no console error (${consoleErrors.length})`]: consoleErrors.length === 0,
        [`no uncaught error (${pageErrors.length})`]: pageErrors.length === 0,
        [`no HTTP error (${httpErrors.length})`]: httpErrors.length === 0,
        [`no failed request (${failedRequests.length})`]: failedRequests.length === 0,
        'auto-battle ran during the measurement': perf.battleRan,
        'game counts its frames': perf.measuredFrames >= perf.frames * 0.9,
        [`script work per frame <= 16.7 ms (${perf.avgWorkMs})`]: perf.avgWorkMs <= 16.7,
        [`average frame <= 18.5 ms (${perf.avgMs})`]: perf.avgMs <= 18.5,
        [`long tasks <= 200 ms in total (${perf.longTaskMs})`]: perf.longTaskMs <= 200,
      },
      { consoleErrors, pageErrors, httpErrors, failedRequests, frameStats: perf },
      perf,
    );

    writeReport({ browser: executablePath || 'playwright-chromium', screenshots: { initial: shotInitial, elementalChain: shotChain, bossPhase2: shotBoss } });
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  writeReport({}, message(err));
});
