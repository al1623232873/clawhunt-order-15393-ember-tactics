#!/usr/bin/env node
/**
 * One-command acceptance for Order #15393 (Windows, macOS, Linux). A failed install or build stops the run;
 * after that every check runs and the last lines list each requirement as PASS or FAIL with the reason.
 *
 *   node 04_acceptance/run_all.mjs [--project <dir>] [--skip-install]
 *
 * --project       grade another implementation instead of 03_reference_solution; it may live anywhere,
 *                 including in place of the starter (its files, except data/, are then left out of the manifest check)
 * --skip-install  reuse existing node_modules
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { exitOnBadArgs, parseArgs } from './args.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const { values: options, error: argError } = parseArgs({ project: 'path', 'skip-install': 'flag' });
const outDir = path.join(here, 'eval_artifacts');
const reports = ['engine_report.json', 'e2e_report.json'].map((f) => path.join(outDir, f));
// A run that stops early must not leave the reports of an older one behind.
for (const f of reports) fs.rmSync(f, { force: true });
exitOnBadArgs(argError ?? (options.project && !fs.existsSync(options.project) ? `no such directory: ${options.project}` : null));

const starter = path.join(root, '02_starter_project');
const reference = path.join(root, '03_reference_solution');
const same = (a, b) => path.relative(a, b) === '';
const project = options.project && !same(options.project, reference) ? options.project : null;
const target = project ? ['--project', project] : [];

// On POSIX every stage leads its own process group, so stopping it also stops what it started.
const posix = process.platform !== 'win32';
const running = new Set();
function killTree(child) {
  if (!posix) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
  else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const child of running) killTree(child);
    process.exit(1);
  });
}

function run(name, command, args, { cwd = root, minutes = 5 } = {}) {
  const started = Date.now();
  return new Promise((resolve) => {
    // npm is a .cmd shim on Windows and only starts through a shell; its arguments are constants.
    const viaShell = command === 'npm' && !posix;
    const child = viaShell ? spawn([command, ...args].join(' '), { cwd, shell: true }) : spawn(command, args, { cwd, detached: posix });
    running.add(child);
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    const timer = setTimeout(() => {
      output += `\nStopped after ${minutes} minutes without finishing.`;
      killTree(child);
    }, minutes * 60000);
    child.on('error', (err) => (output += String(err)));
    child.on('close', (code) => {
      clearTimeout(timer);
      running.delete(child);
      console.log(`${code === 0 ? 'PASS' : 'FAIL'}  ${name}  (${((Date.now() - started) / 1000).toFixed(1)}s)`);
      resolve({ name, code: code ?? 1, output });
    });
  });
}

async function stage(jobs) {
  const failed = (await Promise.all(jobs)).filter((r) => r.code !== 0);
  if (!failed.length) return;
  for (const f of failed) console.error(`\n--- ${f.name} ---\n${f.output.slice(-6000)}`);
  process.exit(1);
}

const builds = [
  ['starter', starter],
  ['reference', reference],
  ...(project && !same(project, starter) ? [['project', project]] : []),
];
if (!options['skip-install']) await stage(builds.map(([n, dir]) => run(`npm ci (${n})`, 'npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir, minutes: 10 })));
await stage(builds.map(([n, dir]) => run(`build (${n})`, 'npm', ['run', 'build'], { cwd: dir })));
const inside = project ? path.relative(root, project) : '';
const exclude = inside && !inside.startsWith('..') && !path.isAbsolute(inside) ? ['--exclude', inside] : [];
const verdicts = await Promise.all([
  run('engine verifier', process.execPath, [path.join(here, 'verify_engine.mjs'), ...target]),
  run('manifest integrity', process.execPath, [path.join(here, 'check_uniqueness.mjs'), '--root', root, ...exclude]),
]);
// Runs alone: it measures frame timing.
verdicts.push(await run('browser verifier', process.execPath, [path.join(here, 'verify_e2e_playwright.mjs'), ...target]));
// A verifier that wrote its report is explained line by line below; anything else shows its own output.
const reportOf = { 'engine verifier': reports[0], 'browser verifier': reports[1] };
for (const v of verdicts) if (v.code !== 0 && !fs.existsSync(reportOf[v.name] ?? '')) console.error(`\n--- ${v.name} ---\n${v.output.slice(-6000)}`);

const results = new Map();
for (const file of reports) {
  if (fs.existsSync(file)) for (const c of JSON.parse(fs.readFileSync(file, 'utf8')).checks) results.set(c.id, c);
}
/** What went wrong with one requirement; a verifier that wrote no report is quoted instead. */
const reason = (c, test) => {
  if (c) return [c.error, c.failed?.join('; ')].filter(Boolean).join(' | not met: ') || 'no reason given';
  const v = verdicts.find((x) => test.includes(x.name === 'engine verifier' ? 'verify_engine' : 'verify_e2e'));
  return `the ${v.name} left no result: ${v.output.trim().split('\n').at(-1) || `exit code ${v.code}`}`;
};
const { requirements } = JSON.parse(fs.readFileSync(path.join(here, 'requirement_traceability.json'), 'utf8'));
let met = 0;
for (const r of requirements) {
  const id = r.automated_test.split('#')[1];
  const ok = results.get(id)?.passed === true;
  if (ok) met++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${r.req_id}  ${id}${ok ? '' : `: ${reason(results.get(id), r.automated_test)}`}`);
}
console.log(`\n${met}/${requirements.length} requirements passed`);
process.exitCode = met === requirements.length && verdicts.every((v) => v.code === 0) ? 0 : 1;
