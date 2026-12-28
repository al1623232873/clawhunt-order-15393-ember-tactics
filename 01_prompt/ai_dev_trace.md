# AI 开发轨迹 · AI Development Trajectory

> **Order #15393 · 灰烬方阵 EmberTactics**（B2 浏览器原生 Canvas/WebGL · 回合制 RPG · 专家）
> 记录从空白需求拆解、纯确定性战斗引擎建模、30-Seed 自动化平衡闭环，到 Canvas 2D 表现层与无头 Chrome Playwright 端到端验收的完整 AI 工程轨迹。

---

## 阶段 1 · 需求拆解与架构边界冻结（`v0.1` – `v0.2`）

1. **三轮渐进式题目规格设计 (`01_prompt/`)**：
   - 将专家级回合制战术 RPG 拆分为 `v1_hex_combat.md`（13×9 尖顶六角格、A*/Dijkstra、ATB 时间轴、3 职业 12 技能、确定性 PRNG 与只读观测探针）、`v2_elemental_boss.md`（油/火/水/雷四元素连锁、可叠层状态机、确定性战术 AI、双阶段元素领主 Boss 与 30-Seed 平衡指标）、`v3_hud_balance.md`（零外链离线渲染、Web Audio 合成音效、全键盘/鼠标操控、60 FPS 帧预算）。
   - 建立 `REQ-01`–`REQ-24` 共 24 条原子化需求编号，并通过 `04_acceptance/requirement_traceability.json` 与 `04_acceptance/rubric.json` 形成 1-to-1 机械可验证映射。
2. **起始工程与引擎解耦设计 (`02_starter_project/` & `03_reference_solution/src/engine/`)**：
   - 起始工程提供独立可构建的 Vite + TypeScript + Canvas 2D 骨架、`src/hex.ts` 坐标工具、`data/classes.json`、`data/encounters.json` 与 8 枚程序化 SVG 图标，确保被测 Agent 只需聚焦战术系统实现而无需处理打包或外部素材依赖。
   - 规定参考成品的核心战斗引擎 `src/engine/` 严禁引用 `Math.random`、`window`、`document` 或任何计时器，全部随机性收口至序列化 `Mulberry32` 状态 (`state.rng`)。
   - **早期缺陷拦截**：首次运行跨进程回放校验时发现 A* 优先队列在同 `f` / `h` 值下依赖对象插入顺序，立即补齐 `(f, h, seq)` 三级确定性比较键，使相同 `(encounter, seed, commands[])` 在 Node 与浏览器中产出逐字节一致的 FNV-1a `stateHash`。

---

## 阶段 2 · 元素连锁系统与 30-Seed 数值平衡闭环（`v0.3` – `v0.8`）

1. **元素反应与状态机实现**：
   - 落地油+火连通域 BFS/flood-fill 点燃（`floor(15% maxHp)` 真实伤害燃烧，穿透护盾）、水+雷半径 2 格敌我不分感电溅射（`0.6×ATK`）、水+火蒸汽迷雾（双向 `−35%` 命中惩罚）。
   - 在非法指令测试中锁定零副作用不变量：任何非当前行动者、越界移动、冷却中技能或无效目标调用均返回 `ok: false` 且 `JSON.stringify(state)` 保持字节级不变。
2. **批量无头自动对战诊断与 5 轮定向调优**（详见 `design_changelog.md` 与 `playtest_feedback.md`）：
   - **迭代 a (`v0.4`)**：Boss 初版（460 HP / DEF 4 / 阶段 1 火抗 0.25 / Tempest Lance CD 0 / Wisp 带雷技 Spark）自动对战 **0/10**。日志诊断显示阶段 2 环 2 积水叠加无 CD 雷技每局触发 9–29 次单向电击（Boss 与 Wisp 免疫雷），且阶段 1 火球仅造成 2–3 点伤害。
   - **迭代 b (`v0.5`)**：Wisp 技能改为水系减速 `Brine Bolt`，`Tempest Lance` 增加 CD 2 并补充无 CD 物理普攻 `Storm Claw`；同时第 2 战增补第 2 名 `Ash Grunt` 拉开三战总血量梯度（194 → 376 → 360+召唤）。
   - **迭代 c (`v0.6`)**：Boss 调为 380 HP / DEF 3、阶段 1 火抗 0.5、阶段 2 火弱 1.5 / 护盾 60；修正英雄 AI 的 `Kindle` 估值函数（按对敌最佳实际伤害评估）并加入敌方有雷时站水 `−12` / 淹友军 `−10` 惩罚。Boss 胜率升至 **8/20 (40%)**。
   - **迭代 d (`v0.7`)**：下调 Boss 至 360 HP / `Tempest Lance` power 0.85，30-seed 胜率仍为 **10/30 (33%)**，证明瓶颈并非单次爆发而是缺少团队续航。
   - **迭代 e (`v0.8` / `v1.0`)**：为 `Cinder Veil` 增加 `+20 HP` 治疗（保留 25 盾与驱散燃烧，CD 3）。最终 30-seed 闭环实测：**Encounter 1 = 30/30 (100%)**、**Encounter 2 = 30/30 (100%)**、**Encounter 3 = 25/30 (83.3%)**，对照组（英雄空过）**0/30 (0%)**，且 `planTurn()` 峰值耗时远低于 50ms 预算。

---

## 阶段 3 · Canvas 2D 表现层、只读观测与双轨验收（`v0.9` – `v1.0`）

1. **零外链离线渲染与操作体系**：
   - 构建尖顶六角格 Canvas 2D 渲染器 (`src/render.ts`)、粒子/电弧/蒸汽特效 (`src/fx.ts`)、程序化 SVG 图标 (`src/icons.ts`)、Web Audio 合成音效 (`src/audio.ts`) 与内联 SVG Favicon，全程 0 运行时 npm 依赖、0 外部网络请求。
   - 实现完整鼠标（悬停路径/AoE/误伤红框/蒸汽命中折算）与纯键盘（`1–4`、`Arrows`、`Tab`、`Enter`、`Esc`、`E`/`A`/`F`/`M`/`R`/`H`）双模操作，并暴露深度冻结 (`Object.isFrozen`) 的只读观测探针 `window.__RPG_STATE__`。
2. **双轨自动化验收与红军复核 (`04_acceptance/`)**：
   - **引擎轨 (`verify_engine.mjs`)**：直接加载编译产物校验 14 项核心契约（起始数据一致性、117 格六角几何、A* 地形代价、ATB 时序、伤害/护盾/真伤、0 `Math.random`/0 DOM、JSON 克隆确定性、非法指令零副作用、三类元素连锁、状态叠层、Boss 双阶段 8 项变更、三战回放哈希一致、30-Seed 胜率包络与负向对照）。
   - **浏览器 E2E 轨 (`verify_e2e_playwright.mjs`)**：起本地静态服务并用真实无头 Chromium 模拟鼠标/键盘执行 `移动 → 油火瓶 → 炎爆连锁点燃 → 护盾 → 水+雷溅射 → UI 回放哈希对齐 → Boss URL 自动战触发二阶段并胜利`，同时核验 0 控制台/页面/HTTP 报错、0 外链请求、`1440×900` 与 `768×1024` 零横向溢出、动作像素 Diff 阈值与 60 帧稳态渲染预算（`<= 16.7ms`）。
   - **防雷同与合规门禁 (`check_uniqueness.mjs` & `LICENSES_AND_RIGHTS.md`)**：生成全仓 SHA-256 清单 `manifest_fingerprint.json`，校验零占位符、锁定 `package-lock.json` 与显式 AI 训练/评测/改写永久授权。
