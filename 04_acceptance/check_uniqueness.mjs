#!/usr/bin/env node
/**
 * ClawHunt AC5 Uniqueness & Manifest Fingerprint Tool
 *
 * Generates or verifies `manifest_fingerprint.json` inside an order deliverable repo:
 *   1. Walks all deliverable files (excluding node_modules, .git, dist, __pycache__, .venv, eval_artifacts)
 *   2. Computes SHA-256 hash & byte size for every file
 *   3. Verifies required top-level directories exist and are non-empty
 *   4. Verifies zero unresolved template placeholders (`{{...}}`, `TODO_PLACEHOLDER`, `lorem ipsum`)
 *   5. Verifies order_id / title / track / scene / difficulty in the manifest and the rubric, order_id / title in the traceability table
 *   6. With `--registry <path>`: asserts 0 hash overlap with prior delivered orders. Without it the
 *      overlap check reports `not_checked`; a registry that is missing, unreadable, empty or lists an
 *      order without hashes is a failure.
 *
 * Usage:
 *   node check_uniqueness.mjs --root <repo_dir> --generate [--manifest <rel_path>]
 *   node check_uniqueness.mjs --root <repo_dir> [--manifest <rel_path>] [--registry <prior_registry.json>] [--exclude <rel_dir>]
 *
 * `--exclude` leaves one folder out of the integrity comparison, for a candidate that was built inside the repo.
 * The starter's data files are the answer key and stay checked even then.
 * Registry format: {"orders": [{"order_id": "123", "hashes": {"path": "<sha256>"}}]}
 */

import fs from 'node:fs';
import path from 'node:path';
import { exitOnBadArgs, parseArgs } from './args.mjs';
import crypto from 'node:crypto';

const TAXONOMY = {
  order_id: "15393",
  track: "B2 浏览器原生 Canvas/WebGL",
  scene: "回合制 RPG",
  difficulty: "专家",
  title: "灰烬方阵 EmberTactics",
};

const REQUIRED_DIRS = ['01_prompt', '02_starter_project', '03_reference_solution', '04_acceptance', 'docs'];

/** Files that operating systems drop into folders on their own. */
const EXCLUDED_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

/** Code-unit order: independent of the machine's language settings, unlike localeCompare. */
const comparePath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const EXCLUDED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.vite',
  '__pycache__',
  '.venv',
  'venv',
  '.pytest_cache',
  'eval_artifacts',
]);

const TEXT_EXTS = new Set([
  '.md', '.txt', '.json', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.html', '.css', '.svg', '.py', '.yml', '.yaml', '.toml', '.csv', '.patch',
]);

const TEXT_BASENAMES = new Set(['.gitignore', '.gitattributes']);

const FORBIDDEN_PLACEHOLDERS = [
  /\{\{[A-Z0-9_]+\}\}/,
  /\blorem ipsum dolor\b/i,
  /TODO_PLACEHOLDER/,
];

function isTextFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath).toLowerCase();
  return TEXT_EXTS.has(ext) || TEXT_BASENAMES.has(base);
}

function sha256File(filePath) {
  let buf = fs.readFileSync(filePath);
  if (isTextFile(filePath)) {
    const normalized = buf.toString('utf8').replace(/\r\n/g, '\n');
    buf = Buffer.from(normalized, 'utf8');
  }
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
  };
}

function walkFiles(rootDir, manifestRelPosix) {
  const files = [];
  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => comparePath(a.name, b.name));
    for (const ent of entries) {
      if (EXCLUDED_DIRS.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      const rel = path.relative(rootDir, full).split(path.sep).join('/');
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        if (rel === manifestRelPosix || EXCLUDED_FILES.has(ent.name)) continue;
        files.push({ full, rel });
      }
    }
  }
  walk(rootDir);
  return files;
}

function detectManifestRel(rootDir, explicitRel) {
  if (explicitRel) return explicitRel.split(path.sep).join('/');
  for (const candidate of [
    '04_rubric_and_eval/manifest_fingerprint.json',
    '04_verifier/manifest_fingerprint.json',
    '04_acceptance/manifest_fingerprint.json',
    'manifest_fingerprint.json',
  ]) {
    const parent = path.join(rootDir, path.dirname(candidate));
    if (fs.existsSync(parent)) return candidate;
  }
  return 'manifest_fingerprint.json';
}

const ANSWER_KEY = '02_starter_project/data/';

/** One hash over all paths and file hashes, independent of the order they are listed in. */
function bundleHash(files) {
  const lines = Object.entries(files)
    .sort(([a], [b]) => comparePath(a, b))
    .map(([rel, info]) => `${rel}:${info?.sha256}`);
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex');
}

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function readRecord(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return isRecord(value) ? { value } : { error: 'not a JSON object' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

function main() {
  const { values: args, error } = parseArgs({ root: 'path', generate: 'flag', manifest: 'text', registry: 'path', exclude: 'text' });
  const rootDir = args.root ?? process.cwd();
  const missing = args.exclude && !fs.existsSync(path.join(rootDir, args.exclude)) ? `no such folder: ${args.exclude}` : null;
  exitOnBadArgs(error ?? missing);
  const manifestRel = detectManifestRel(rootDir, args.manifest);
  const manifestAbs = path.join(rootDir, manifestRel);

  const files = walkFiles(rootDir, manifestRel);
  const inventory = {};
  const placeholderHits = [];

  for (const { full, rel } of files) {
    const info = sha256File(full);
    inventory[rel] = info;
    const ext = path.extname(rel).toLowerCase();
    if (TEXT_EXTS.has(ext) && info.bytes <= 2 * 1024 * 1024 && !rel.endsWith('check_uniqueness.mjs')) {
      const text = fs.readFileSync(full, 'utf8');
      for (const rx of FORBIDDEN_PLACEHOLDERS) {
        const m = text.match(rx);
        if (m) {
          placeholderHits.push({ file: rel, match: m[0] });
        }
      }
    }
  }

  const combinedHash = bundleHash(inventory);

  if (args.generate) {
    const manifest = {
      schema_version: 'clawhunt-manifest-v1',
      ...TAXONOMY,
      generated_at_utc: new Date().toISOString(),
      file_count: Object.keys(inventory).length,
      bundle_sha256: combinedHash,
      files: inventory,
    };
    fs.mkdirSync(path.dirname(manifestAbs), { recursive: true });
    fs.writeFileSync(manifestAbs, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({ action: 'generated', manifest: manifestRel, file_count: manifest.file_count, bundle_sha256: combinedHash }, null, 2));
    return;
  }

  // Verify mode
  const checks = [];
  let manifest = null;
  {
    const { value, error } = readRecord(manifestAbs);
    const usable = value && isRecord(value.files) && Object.keys(value.files).length > 0;
    if (usable) manifest = value;
    checks.push({ id: 'manifest_exists', passed: Boolean(usable), detail: usable ? manifestRel : `${manifestRel}: ${error ?? 'lists no files'}` });
  }

  if (manifest) {
    const mismatches = [];
    for (const [name, record, keys] of [
      [manifestRel, { value: manifest }, Object.keys(TAXONOMY)],
      ['rubric.json', readRecord(path.join(path.dirname(manifestAbs), 'rubric.json')), Object.keys(TAXONOMY)],
      ['requirement_traceability.json', readRecord(path.join(path.dirname(manifestAbs), 'requirement_traceability.json')), ['order_id', 'title']],
    ]) {
      for (const k of keys) if (record.value?.[k] !== TAXONOMY[k]) mismatches.push(`${name}: ${k}`);
    }

    const emptyDirs = REQUIRED_DIRS.filter((d) => !Object.keys(inventory).some((rel) => rel.startsWith(`${d}/`)));
    checks.push({ id: 'required_directories', passed: emptyDirs.length === 0, detail: { required: REQUIRED_DIRS, emptyDirs } });

    checks.push({
      id: 'taxonomy_bound',
      passed: mismatches.length === 0,
      detail: { ...TAXONOMY, mismatches },
    });

    const missingFiles = [];
    const changedFiles = [];
    const extraFiles = [];
    const expectedFiles = manifest.files;
    const excluded = args.exclude ? `${args.exclude.split(path.sep).join('/').replace(/\/+$/, '')}/` : null;
    const skip = (rel) => excluded !== null && rel.startsWith(excluded) && !rel.startsWith(ANSWER_KEY);
    for (const [rel, exp] of Object.entries(expectedFiles)) {
      if (skip(rel)) continue;
      if (!inventory[rel]) missingFiles.push(rel);
      else if (inventory[rel].sha256 !== exp.sha256 || inventory[rel].bytes !== exp.bytes) changedFiles.push(rel);
    }
    for (const rel of Object.keys(inventory)) {
      if (!expectedFiles[rel] && !skip(rel)) extraFiles.push(rel);
    }
    const integrityOk = missingFiles.length === 0 && changedFiles.length === 0 && extraFiles.length === 0 &&
      manifest.file_count === Object.keys(expectedFiles).length &&
      manifest.bundle_sha256 === bundleHash(expectedFiles);
    checks.push({
      id: 'sha256_integrity',
      passed: integrityOk,
      detail: { file_count: Object.keys(inventory).length, excluded, missingFiles, changedFiles, extraFiles },
    });

    checks.push({
      id: 'no_placeholders',
      passed: placeholderHits.length === 0,
      detail: { hits: placeholderHits },
    });

    const hasRights = Boolean(inventory['LICENSES_AND_RIGHTS.md']);
    checks.push({
      id: 'rights_file_present',
      passed: hasRights,
      detail: hasRights ? 'LICENSES_AND_RIGHTS.md present' : 'Missing LICENSES_AND_RIGHTS.md',
    });

    // Cross-order dedup registry check
    const overlaps = [];
    let priorChecked = 0;
    let registryError = null;
    if (args.registry) {
      const { value, error } = readRecord(args.registry);
      const priorOrders = Array.isArray(value?.orders) ? value.orders : [];
      const currentHashes = new Map();
      for (const [rel, info] of Object.entries(inventory)) {
        // Only check substantive prompt/source/rubric files (>200 bytes)
        if (info.bytes > 200 && !rel.endsWith('check_uniqueness.mjs') && !rel.endsWith('.gitignore')) {
          currentHashes.set(info.sha256, rel);
        }
      }
      const broken = [];
      for (const prev of priorOrders) {
        if (String(prev?.order_id) === String(manifest.order_id)) continue;
        const hashes = isRecord(prev?.hashes) ? Object.entries(prev.hashes) : [];
        if (!prev?.order_id || !hashes.length || !hashes.every(([, h]) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h))) {
          broken.push(String(prev?.order_id ?? 'unnamed'));
          continue;
        }
        priorChecked++;
        for (const [pRel, pHash] of hashes) {
          if (currentHashes.has(pHash)) {
            overlaps.push({ current_file: currentHashes.get(pHash), prior_order: prev.order_id, prior_file: pRel, sha256: pHash });
          }
        }
      }
      if (error) registryError = error;
      else if (broken.length) registryError = `orders without usable hashes: ${broken.slice(0, 10).join(', ')}`;
      else if (!priorChecked) registryError = 'registry lists no prior orders';
    }
    checks.push({
      id: 'zero_cross_order_overlap',
      passed: args.registry ? registryError === null && overlaps.length === 0 : null,
      status: args.registry ? (registryError === null ? 'checked' : 'registry_invalid') : 'not_checked',
      detail: { priorOrdersChecked: priorChecked, overlaps, ...(registryError === null ? {} : { registryError }) },
    });
  }

  const allPassed = checks.every((c) => c.passed !== false);
  console.log(JSON.stringify({ passed: allPassed, bundle_sha256: combinedHash, checks }, null, 2));
  process.exit(allPassed ? 0 : 1);
}

main();
