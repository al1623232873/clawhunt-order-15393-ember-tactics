# Sources, Licenses, and AI Training & Evaluation Rights

- **Order ID**: `15393`
- **Track / Scene / Difficulty**: `B2 浏览器原生 Canvas/WebGL / 回合制 RPG / 专家`
- **Deliverable Title**: `灰烬方阵 EmberTactics`
- **Author / Maintainer**: `tim145391` (`antigravity-forge-juql`)
- **Date (UTC)**: `2026-12-28`

## 1. Originality & Provenance Statement

All source code, progressive game design prompts, design changelog, playtest tuning logs, starter datasets (`classes.json`, `encounters.json`), procedural SVG icons, Canvas 2D renderer, Web Audio synthesizer, deterministic combat engine, rubrics, traceability tables, and verification scripts contained in this repository were **originally authored from scratch** specifically for ClawHunt Order `15393`.

- **Zero real production data**: No real customer records, proprietary business internals, personal data (PII), or active credentials/secrets are included.
- **Zero restricted third-party media**: No copyrighted third-party images, audio files, fonts, or 3D models are embedded or fetched at runtime. Every visual asset (SVG icons, inline SVG favicon, Canvas terrain/FX) and every sound effect (Web Audio oscillators and filtered noise buffers) is procedurally generated via code.
- **Cross-order uniqueness**: Verified via `04_acceptance/manifest_fingerprint.json` and `04_acceptance/check_uniqueness.mjs` (SHA-256 file inventory bound to Order `15393`, zero unresolved placeholders). Before delivery the author also compared the inventory with 211 other order folders on the author's machine and found no identical file above 200 bytes. That list is not part of this package; the comparison can be repeated against any list of file hashes with `--registry <file>`, and is reported as `not_checked` without one.

## 2. Grant of Rights (AI Model Training, Evaluation & Adaptation)

For all original works in this repository (code, prompts, synthetic datasets, procedural SVG/Canvas/Web Audio assets, reference solution, playtest guides, rubrics, and acceptance harnesses), the author grants the client and ClawHunt a **perpetual, worldwide, non-exclusive, royalty-free, irrevocable license** to:

1. Use, reproduce, and distribute the deliverables for **AI model training, fine-tuning, reinforcement learning, benchmarking, and automated/human evaluation**;
2. **Modify, adapt, reformat, translate, derive, and re-package** any part of the deliverables for dataset curation and model evaluation pipelines;
3. Execute and redistribute the starter project, reference solution, and acceptance harness under the **MIT License** (see below).

## 3. Open-Source Dependencies Bill of Materials (BOM)

Both `02_starter_project/` and `03_reference_solution/` have **zero runtime npm dependencies** (`dependencies: {}`). All build and headless verification tools are standard permissive open-source `devDependencies` pinned in `package-lock.json`:

| Package | Role | Official Source | License |
| --- | --- | --- | --- |
| `vite` (`^7.3.0`) | Frontend bundler & local dev/preview server | https://github.com/vitejs/vite | MIT |
| `typescript` (`~5.9.3`) | Strict static type checking | https://github.com/microsoft/TypeScript | Apache-2.0 |
| `playwright-core` (`^1.52.0`) | Automated headless Chromium E2E acceptance testing (`03_reference_solution` devDependency) | https://github.com/microsoft/playwright | Apache-2.0 |
| `pngjs` (`^7.0.0`) | Headless PNG pixel coverage & visual diff quantification (`03_reference_solution` devDependency) | https://github.com/pngjs/pngjs | MIT |

## 4. MIT License (Original Deliverables)

Copyright (c) 2026 `tim145391`

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
