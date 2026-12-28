# 灰烬方阵 EmberTactics (ClawHunt Order #15393)

- **Track**: B2 浏览器原生 Canvas/WebGL
- **Scene**: 回合制 RPG
- **Difficulty**: 专家

## Directory Structure

- `01_prompt/` — Progressive game design brief (`v1_hex_combat.md`, `v2_elemental_boss.md`, `v3_hud_balance.md`), engine & DOM interface used for grading (`engine_api_contract.md`), iterative balance revision log (`design_changelog.md`), AI development trajectory (`ai_dev_trace.md`), and playtest tuning log (`playtest_feedback.md`).
- `docs/screenshots/` — Clean-room 1440×900 headless Chromium gameplay screenshots (`01_hex_elemental_chain_1440x900.png`, `02_boss_phase2_encounter_1440x900.png`).
- `02_starter_project/` — Clean, independently buildable Vite + TypeScript + Canvas 2D hex-grid starter skeleton with `src/hex.ts`, `data/classes.json`, `data/encounters.json`, procedural SVG icons (`assets/icons/`), and `ENV_SETUP.md`.
- `03_reference_solution/` — Complete playable expert-tier Canvas 2D hex-grid ATB tactical RPG with a pure deterministic combat engine (`src/engine/`), 4-element terrain reactions, 3 hero classes, a separate four-lesson tutorial, 3 escalating encounters + 2-phase Elemental Lord Boss, deterministic command replay, Web Audio synthesized SFX, full keyboard/mouse controls, and read-only `window.__RPG_STATE__` probe.
- `04_acceptance/` — Executable Node deterministic engine verifier (`verify_engine.mjs`), headless Chromium Playwright E2E verifier (`verify_e2e_playwright.mjs`), agent playtest & observability guide (`agent_playtest_guide.md`), binary rubric (`rubric.json`), 1-to-1 `REQ-01`..`REQ-24` traceability (`requirement_traceability.json`), and SHA-256 uniqueness manifest (`manifest_fingerprint.json` + `check_uniqueness.mjs`). `run_all.mjs` runs all of it.
- `LICENSES_AND_RIGHTS.md` — Originality statement, open-source BOM, and perpetual AI training/evaluation/modification rights grant.

## Clean-Room Verification

Prerequisites: **Node.js `^22.18.0 || >=23.6.0`**, 24.x recommended (`verify_engine.mjs` imports TypeScript directly, which older releases cannot do without a flag). For the Playwright browser test, a local Chrome/Chromium/Edge binary is auto-detected across Linux, macOS, and Windows; if none is installed, set `PLAYWRIGHT_CHROME_PATH` or run `npx playwright-core install chromium` inside `03_reference_solution/`.

One command, any OS. A failed install or build stops it; otherwise every check runs and it ends with one PASS/FAIL line per requirement, with the reason next to each FAIL:

```bash
node 04_acceptance/run_all.mjs
```

To grade another implementation, build it to the interface in `01_prompt/engine_api_contract.md` and add `--project <dir>`; the folder may be anywhere, including `02_starter_project` itself (leave its `data/` files unchanged: they are the answer key). Unknown options are rejected.

The same steps one by one:

```bash
# 1. Build starter project independently
(cd 02_starter_project && npm ci && npm run build)

# 2. Build reference solution
(cd 03_reference_solution && npm ci && npm run build)

# 3. Run deterministic combat engine & 30-seed balance verifier
node 04_acceptance/verify_engine.mjs

# 4. Run headless Chromium Playwright E2E, perf & visual diff verifier
node 04_acceptance/verify_e2e_playwright.mjs

# 5. Verify scenario taxonomy & SHA-256 uniqueness manifest
node 04_acceptance/check_uniqueness.mjs --root .
```

> **Windows PowerShell**: run `npm --prefix 02_starter_project ci`, `npm --prefix 02_starter_project run build`, `npm --prefix 03_reference_solution ci`, `npm --prefix 03_reference_solution run build`, then steps 3–5 above directly.
