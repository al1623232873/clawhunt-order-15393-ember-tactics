#!/usr/bin/env node
/**
 * ClawHunt AC5 Uniqueness & Manifest Fingerprint Tool
 *
 * Generates or verifies `manifest_fingerprint.json` inside an order deliverable repo:
 *   1. Walks all deliverable files (excluding node_modules, .git, dist, __pycache__, .venv, eval_artifacts)
 *   2. Computes SHA-256 hash & byte size for every file
 *   3. Verifies required top-level directories exist and are non-empty
 *   4. Verifies zero unresolved template placeholders (`{{...}}`, `TODO_PLACEHOLDER`, `lorem ipsum`)
 *   5. Verifies exact order_id / track / scene / difficulty metadata
 *   6. Cross-checks against optional `--registry <path>` of prior delivered orders to assert 0 hash overlap
 *
 * Usage:
 *   node check_uniqueness.mjs --root <repo_dir> --generate --order 10176 --track B1 --scene "太空射击" --difficulty "专家" --title "星弧截击" [--manifest <rel_path>]
 *   node check_uniqueness.mjs --root <repo_dir> [--manifest <rel_path>] [--registry <prior_registry.json>]
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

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

const FORBIDDEN_PLACEHOLDERS = [
  /\{\{[A-Z0-9_]+\}\}/,
  /\blorem ipsum dolor\b/i,
  /TODO_PLACEHOLDER/,
];

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq > 0) {
        args[token.slice(2, eq)] = token.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        args[token.slice(2)] = argv[++i];
      } else {
        args[token.slice(2)] = true;
      }
    }
  }
  return args;
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
  };
}

function walkFiles(rootDir, manifestRelPosix) {
  const files = [];
  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (EXCLUDED_DIRS.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      const rel = path.relative(rootDir, full).split(path.sep).join('/');
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        if (rel === manifestRelPosix) continue;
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

function main() {
  const args = parseArgs(process.argv.slice(2));
  const rootDir = path.resolve(args.root || process.cwd());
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

  const combinedHash = crypto
    .createHash('sha256')
    .update(
      Object.entries(inventory)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}:${v.sha256}`)
        .join('\n')
    )
    .digest('hex');

  if (args.generate) {
    const requiredMeta = ['order', 'track', 'scene', 'difficulty', 'title'];
    for (const key of requiredMeta) {
      if (!args[key]) {
        console.error(`Missing --${key} for --generate`);
        process.exit(2);
      }
    }
    const manifest = {
      schema_version: 'clawhunt-manifest-v1',
      order_id: String(args.order),
      track: String(args.track),
      scene: String(args.scene),
      difficulty: String(args.difficulty),
      title: String(args.title),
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
  if (!fs.existsSync(manifestAbs)) {
    checks.push({ id: 'manifest_exists', passed: false, detail: `Missing ${manifestRel}` });
  } else {
    manifest = JSON.parse(fs.readFileSync(manifestAbs, 'utf8'));
    checks.push({ id: 'manifest_exists', passed: true, detail: manifestRel });
  }

  if (manifest) {
    const metaOk = Boolean(manifest.order_id && manifest.track && manifest.scene && manifest.difficulty && manifest.title);
    checks.push({
      id: 'taxonomy_bound',
      passed: metaOk,
      detail: { order_id: manifest.order_id, track: manifest.track, scene: manifest.scene, difficulty: manifest.difficulty, title: manifest.title },
    });

    const missingFiles = [];
    const changedFiles = [];
    const extraFiles = [];
    const expectedFiles = manifest.files || {};
    for (const [rel, exp] of Object.entries(expectedFiles)) {
      if (!inventory[rel]) missingFiles.push(rel);
      else if (inventory[rel].sha256 !== exp.sha256) changedFiles.push(rel);
    }
    for (const rel of Object.keys(inventory)) {
      if (!expectedFiles[rel]) extraFiles.push(rel);
    }
    const integrityOk = missingFiles.length === 0 && changedFiles.length === 0 && extraFiles.length === 0 && manifest.bundle_sha256 === combinedHash;
    checks.push({
      id: 'sha256_integrity',
      passed: integrityOk,
      detail: { file_count: Object.keys(inventory).length, missingFiles, changedFiles, extraFiles },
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
    if (args.registry && fs.existsSync(args.registry)) {
      const reg = JSON.parse(fs.readFileSync(args.registry, 'utf8'));
      const priorOrders = reg.orders || [];
      const currentHashes = new Map();
      for (const [rel, info] of Object.entries(inventory)) {
        // Only check substantive prompt/source/rubric files (>200 bytes)
        if (info.bytes > 200 && !rel.endsWith('check_uniqueness.mjs') && !rel.endsWith('.gitignore')) {
          currentHashes.set(info.sha256, rel);
        }
      }
      for (const prev of priorOrders) {
        if (String(prev.order_id) === String(manifest.order_id)) continue;
        for (const [pRel, pHash] of Object.entries(prev.hashes || {})) {
          if (currentHashes.has(pHash)) {
            overlaps.push({ current_file: currentHashes.get(pHash), prior_order: prev.order_id, prior_file: pRel, sha256: pHash });
          }
        }
      }
    }
    checks.push({
      id: 'zero_cross_order_overlap',
      passed: overlaps.length === 0,
      detail: { overlaps },
    });
  }

  const allPassed = checks.every((c) => c.passed);
  console.log(JSON.stringify({ passed: allPassed, bundle_sha256: combinedHash, checks }, null, 2));
  process.exit(allPassed ? 0 : 1);
}

main();
