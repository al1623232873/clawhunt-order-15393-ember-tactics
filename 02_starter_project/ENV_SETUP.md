# 灰烬方阵 EmberTactics — Starter Project Setup (`02_starter_project`)

This directory is the clean, runnable Vite + TypeScript + HTML5 Canvas 2D skeleton for **ClawHunt Order #15393**. An AI benchmark candidate or developer starts directly here to implement the complete tactical RPG specified in `../01_prompt/`.

## Prerequisites

- **Node.js**: `^22.18.0 || >=23.6.0` (Node 24.x recommended; supports native TypeScript stripping for running `04_acceptance/verify_engine.mjs`).
- **npm**: `>= 10.x`
- **Browser**: Chromium / Google Chrome (for manual playtesting and headless Playwright acceptance tests).

## Quick Start

```bash
cd 02_starter_project
npm ci
npm run build
npm run dev
```

- `npm run dev` starts the local Vite server at `http://localhost:5174/`.
- `npm run typecheck` runs strict TypeScript checks (`tsc --noEmit`).
- `npm run build` typechecks and builds the self-contained production bundle into `dist/` (zero external CDNs, zero external images or audio files).

## Starter Directory Layout

| Path | Role |
| --- | --- |
| `index.html` | App shell with inline SVG favicon (zero 404 requests) and Canvas container. |
| `data/classes.json` | Balance tables for the 3 hero classes, 6 enemy archetypes, 2-phase Boss overrides, all skills, status definitions, and elemental reaction constants. |
| `data/encounters.json` | Map grids, terrain costs, spawn points, victory conditions, and turn limits for the 3 escalating encounters (`Cinder Outskirts`, `Drowned Foundry`, `Throne of Embers`). |
| `assets/icons/*.svg` | Procedural standalone SVG icons for hero classes, elements, and Boss emblem. |
| `src/hex.ts` | Pointy-top axial coordinate math (`offsetToAxial`, `axialToOffset`, `hexDistance`, `hexNeighbors`, `hexesWithin`, `hexToPixel`, `pixelToHex`). |
| `src/engine/stubs.ts` | Typed interfaces and clean entry-point contracts for your pure deterministic combat engine (`src/engine/`). |
| `src/main.ts` | Runnable Canvas 2D hex-grid rendering shell that visualizes all 3 encounters, terrain layers, initial surfaces, unit spawns, and hovered axial coordinates. |

## Implementation Roadmap

1. **Pure Combat Engine (`src/engine/`)**: Implement seeded PRNG, axial A* pathfinding with terrain costs, ATB timeline, 4-element terrain reactions (`Oil+Fire`, `Water+Lightning`, `Water+Fire`), stackable buffs/debuffs, shields, enemy tactical AI, 2-phase Boss transition, and deterministic command replay without any DOM API or ambient randomness. Export the names listed in `../01_prompt/engine_api_contract.md`; the verifiers rely on nothing else.
2. **Canvas Presentation & Audio (`src/`)**: Add animated surfaces, skill targeting & AoE previews, floating combat text, lightning arcs, reaction banners, and procedural Web Audio synthesized SFX.
3. **HUD, Controls & Read-Only Probe**: Wire full keyboard + mouse controls, URL params (`?seed=&encounter=&fast=1&auto=1`), and the read-only `window.__RPG_STATE__` snapshot getter specified in `../01_prompt/v1_hex_combat.md` and `../04_acceptance/agent_playtest_guide.md`.

## Grade Your Implementation

```bash
cd 03_reference_solution && npm ci && cd ..          # once: provides the browser-test tooling
cd 02_starter_project && npm run build && cd ..
node 04_acceptance/verify_engine.mjs --project 02_starter_project
node 04_acceptance/verify_e2e_playwright.mjs --project 02_starter_project
```

The untouched starter scores 0/14 on the engine checks.
