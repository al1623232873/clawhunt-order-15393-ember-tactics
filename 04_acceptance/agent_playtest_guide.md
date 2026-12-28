# 灰烬方阵 EmberTactics — Agent Playtest & Observability Guide

> **Order #15393** · Track: B2 浏览器原生 Canvas/WebGL · Scene: 回合制 RPG · Difficulty: 专家

This guide enables both human reviewers and autonomous browser-control agents to launch, operate, observe, and evaluate **EmberTactics** end-to-end without reading internal source code or bypassing gameplay rules.

---

## 1. Launch & URL Parameters

Build and serve `03_reference_solution/dist/` (or run `npm run dev` inside `03_reference_solution/`):

```bash
cd 03_reference_solution
npm ci
npm run build
npm run preview
```

Supported query parameters (combinable in any order):

| Parameter | Values | Effect |
| --- | --- | --- |
| `encounter` | `1`, `2`, `3` | Boot directly into Encounter 1 (*Cinder Outskirts*), 2 (*Drowned Foundry*), or 3 (*Throne of Embers*). |
| `seed` | `uint32` (default `15393`) | Seeds the deterministic Mulberry32 PRNG (`state.rng`). Same `(encounter, seed, commands[])` yields identical `hash`. |
| `fast` | `1` | Plays animations at `6×` speed (reaction banners shorten from 1.2 s to 0.3 s) for rapid E2E verification. |
| `auto` | `1` | Enables deterministic Tactical AI for heroes as well as enemies (`Auto-Battle`). |
| `tutorial` | `1` – `4` | Opens that lesson of the separate tutorial instead of a battle; `auto` is ignored. |

Without `encounter`, `seed` or `auto`, a browser that has never opened a battle starts with the tutorial; afterwards the same address opens Encounter 1 (`localStorage` key `ember-tactics.played`).

Example verification URLs:
- Manual playtest (Encounter 1): `/?encounter=1&seed=15393`
- Fast scripted combo test: `/?encounter=1&seed=15393&fast=1`
- Full Boss Auto-Battle verification: `/?encounter=3&seed=18&auto=1&fast=1`

---

## 2. Controls Reference (Mouse & Keyboard)

Audio (`Web Audio API`) is lazily unlocked on the first pointer or keyboard gesture.

### Mouse Controls
- **Hover Hex**: Shows Dijkstra reachable move highlight (blue) & A* path with terrain cost, OR active skill range (orange), AoE footprint, predicted damage/hit chance (including red Steam Fog `−35%` warning), and pulsing red friendly-fire warning rings on allies endangered by Oil+Fire or Water+Lightning splash.
- **Left Click**:
  - In **Move Mode** (no skill selected): click a blue reachable tile to move; click an enemy within basic-attack range to strike immediately.
  - In **Targeting Mode** (skill selected): click any orange valid target hex to cast.
- **Right Click / click outside the board**: Cancel current skill targeting.
- **HUD Controls**: Click Encounter tabs (`Ⅰ / Ⅱ / Ⅲ`), turn-order portraits (inspect unit), Skill slots (`1–4`), `结束回合 [E]`, `自动 [A]`, `回放` (deterministic command replay), `音效 [M]`, `重置 [R]`, `指南 [H]`.

### Keyboard Controls (100% Keyboard Playable)
| Key | Action |
| --- | --- |
| `1` – `4` | Select active hero's skill slot 1–4 (press again to cancel; `Enter` casts, including self-target skills). |
| `ArrowUp / Down / Left / Right` | Move the hex tactical cursor across the 13×9 battlefield. |
| `Tab` | Cycle cursor across valid skill targets (prioritizing enemies/allies) or living foes. |
| `Enter` / `Space` | Confirm move to cursor hex or cast selected skill on cursor hex. |
| `Escape` | Cancel skill targeting or close the Help modal. |
| `E` | End active hero's turn (acted = `−100` ATB, move-only = `−80`, pass = `−60`). |
| `A` | Toggle Auto-Battle (`autoBattle`). |
| `F` | Cycle animation speed (`1× → 2× → 6×`). |
| `M` | Toggle Web Audio SFX mute. |
| `R` | Restart current encounter with the active seed. |
| `H` | Toggle the Controls & 4-Element Alchemy Guide modal (the battle and the whole picture stand still while it is open). |

Each turn allows one move and one skill, in either order; both are optional. The line at the bottom left of the board always names the current mode and how to leave it. The three battles carry no lessons. The tutorial is a separate place (tab `教学`, or `去教学关` in the help dialog): four short lessons on small maps teach moving and attacking, oil + fire, water + lightning, and the boss's weakness reversing at half health. Each step accepts exactly one action; anything else is refused, and the line at the bottom says what the step wants. `Enter` goes on when there is something to read, `R` starts the lesson over, and `离开教学` opens Encounter 1.

---

## 3. Three-Stage Playtest Protocol

### Stage 1 — Hex Tactics, ATB & Oil-Fire Chain (`Encounter 1 · 余烬外郭`, `seed=15393`)
1. **Verify Opening ATB Order**: Confirm Gale Ranger (SPD 13) acts first at `clock=8`, followed by Pyromancer (`T10`), Cinder Archer (`T10`), and Ironclad Guardian (`T12`).
2. **Move + Oil Flask**: Move Ranger east along dry plain hexes (`(col 4, row 5)`), press `2` (`Oil Flask`), and target `(col 8, row 4)` to coat the Ash Legion vanguard and bridge into the natural oil trail. Confirm `surfaces.oil >= 9` and `Slowed` applies to enemies.
3. **Fireball Flood-Fill Chain**: On Pyromancer's turn, move to `(col 4, row 3)`, press `2` (`Fireball`), and target `(col 7, row 3)`. Confirm:
   - Connected oil tiles flood-fill ignite into `burning` (`reactions.ignite >= 1`, `surfaces.burning >= 8`).
   - Affected foes receive `Burning` and take `floor(15% maxHp)` true damage at the start of their turn.
   - Combat log appends bilingual fire/reaction entries and the Chain Ignition banner displays.
4. **Bulwark Shield**: On Ironclad's turn, press `2` (`Bulwark`) + `Enter` to grant a 35-pt shield to self and adjacent allies; verify enemy attacks deplete shield before HP.

### Stage 2 — Water-Lightning 2-Hex Splash & Steam Fog (`Encounter 2 · 沉没铸厂`, `seed=1`)
1. **Electrified Splash**: Cast Gale Ranger's `Storm Arrow` (`3`) onto a water tile (natural channel or flooded via Ironclad's `Tide Hammer`) within 2 hexes of enemies. Verify `reactions.electrify >= 1`, lightning arcs render, all units (ally & enemy, excluding caster and lightning-immune) within 2 hexes take `0.6×ATK` lightning splash and gain `Shocked` (`−3` SPD).
2. **Steam Fog Accuracy Penalty**: Cast `Fireball` onto a water tile (or `Tide Hammer` onto a burning tile). Confirm `reactions.steam >= 1`, steam puffs rise across the tile and dry walkable neighbors, and hovering an attack into/from steam shows the `−35%` accuracy penalty (`95% → 60%`).
3. **Victory & Replay**: Complete the rout victory, click `确定性回放 Replay` in the outcome dialog (`#btn-modal-replay`; `#btn-replay` in the top bar does the same mid-battle), and confirm the post-replay `hash` matches the original victory `hash` identically.

### Stage 3 — Two-Phase Elemental Lord Boss (`Encounter 3 · 灰烬王座`, `seed=18`)
1. **Phase 1 Resistance Check**: Observe Varkhos (*Ashen Sovereign*, 360 HP, fire resist `0.5`, water weak `1.5`, burn immune) and top Boss HP bar with the 50% threshold marker.
2. **Phase 2 Transition (`<= 180 HP`)**: Drive Varkhos to `<= 50%` HP (manually or via `?encounter=3&seed=18&auto=1&fast=1`). Confirm all 8 transition effects:
   - Boss bar flips to cyan `PHASE 2 · 风暴形态` (*Varkhos, Storm-Tide Sovereign*).
   - Kit swaps to `Storm Claw`, `Tempest Lance` (CD 2), `Maelstrom` (CD 3) with cooldowns reset.
   - `SPD +2`, `MOV = 3`, fire weakness `1.5`, lightning immunity `0`, `burnImmune = false`, debuffs cleansed.
   - 60-pt Storm Shield granted for 3 turns, ring-2 permanently flooded with water, and 2 `Tide Wisps` summoned.
3. **Boss Victory**: Defeat Varkhos (ignoring surviving minions once the Boss falls) and confirm `outcome === 'victory'` and the Victory stats modal.

---

## 4. Read-Only Observability Probe (`window.__RPG_STATE__`)

`window.__RPG_STATE__` is installed as a non-configurable getter returning a **deeply frozen snapshot** (`Object.isFrozen` across all nested objects/arrays). Mutating any property throws in strict mode and never alters game state.

Key fields for automated test harnesses and agents:
- **Session & Clock**: `version`, `encounterId`, `encounterIndex`, `encounterName`, `seed`, `clock`, `round`, `turnLimit`, `outcome`, `outcomeReason`, `hash` (`stateHash`).
- **Turn & Input State**: `activeId`, `activeTeam`, `turn: { unitId, hasMoved, hasActed }`, `selectedSkillId`, `cursor`, `autoBattle`, `speed`, `muted`, `animating`, `replaying`, `timeline` (current actor + next 7).
- **Tutorial**: `tutorial` is `null` in a battle; in a lesson `encounterIndex` is `0` and it holds `{ lesson, lessons, step, steps, reading, want, done }`. `want` is the one command accepted now, `reading` means `Enter` goes on.
- **World & Entities**:
  - `units[]`: full per-unit snapshot (`id, type, name, nameZh, team, q, r, col, row, hp, maxHp, shield, shieldTurns, atk, def, speed, effectiveSpeed, move, effectiveMove, gauge, alive, isBoss, phase, skills, resist, burnImmune, cooldowns, statuses`).
  - `surfaces`: `{ oil, water, burning, steam, byKey }`.
  - `reactions`: `{ ignite, electrify, steam }`.
  - `validTargets`: `{ reachable: Hex[], skillTargets: Hex[] }` (mirrors canvas highlights for honest input planning).
- **Geometry & Telemetry**:
  - `layout`: `{ hexSize, ox, oy, canvasLeft, canvasTop, canvasWidth, canvasHeight }` (allows converting axial `(q, r)` to viewport `(x, y)` for real `page.mouse.click`).
  - `audio`: `{ state, muted, requested, played }`.
  - `perf`: `{ frames, avgMs, p95Ms, avgWorkMs, totalWorkMs }` and top-level `avgFrameMs`. The averages cover the last 60 frames; `frames` and `totalWorkMs` count from page load, so two readings give the average of any window.
  - `commandCount`, `logSize`, `recentLog`.

---

## 5. Automated Acceptance Reports

Running the two executable verifiers writes machine-readable JSON reports to `04_acceptance/eval_artifacts/`:
1. `node 04_acceptance/verify_engine.mjs` → `eval_artifacts/engine_report.json` (14 deterministic engine & 30-seed balance checks).
2. `node 04_acceptance/verify_e2e_playwright.mjs` → `eval_artifacts/e2e_report.json` (7 headless Chrome E2E, visual diff, zero-error & 60 FPS checks). Scenarios run in separate browser contexts: one that breaks down fails only the requirements it covers. A failed check lists its unmet conditions in `failed` and the cause in `error`.

3. `node 04_acceptance/check_uniqueness.mjs --root .` → verifies SHA-256 integrity of `04_acceptance/manifest_fingerprint.json` with 0 unresolved placeholders. The overlap check against earlier orders needs `--registry <file>` and reports `not_checked` without it.

The first two accept `--project <dir>` to grade another implementation of `01_prompt/engine_api_contract.md`. `node 04_acceptance/run_all.mjs` runs builds, all verifiers and prints one line per requirement, with the reason next to every FAIL; every stage has a time limit, so an implementation that never finishes a battle is reported as a failure.
