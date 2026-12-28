# 验收接口契约 · Acceptance API Contract

> `04_acceptance/` 的两个验收脚本只依赖本页列出的名称。按本契约实现的任何工程都可以直接被评分，不要求内部结构与参考成品相同。
>
> ```bash
> node 04_acceptance/verify_engine.mjs --project <你的工程目录>
> node 04_acceptance/verify_e2e_playwright.mjs --project <你的工程目录>   # 需先 npm run build 产出 dist/
> ```
> 省略 `--project` 时评测 `03_reference_solution/`。

## 1. 引擎入口

`<工程>/src/engine/index.ts` 用具名导出提供以下全部内容，且能被 Node `^22.18.0 || >=23.6.0` 直接 `import`（相对导入须带 `.ts` 后缀，不使用 `enum`、`namespace` 等需要转译的语法）。

### 1.1 数据表（内容须与 `02_starter_project/data/*.json` 逐字段一致，属性顺序不限）

| 导出 | 对应 JSON |
|---|---|
| `HERO_CLASSES` / `ENEMY_TYPES` / `SKILLS` / `STATUS_DEFS` / `BOSS_PHASE2` | `classes.json` 的 `heroes` / `enemies` / `skills` / `statuses` / `bossPhase2` |
| `ENCOUNTERS` | `encounters.json` 的 `encounters` |
| `BURN_DOT_RATIO` `STEAM_ACCURACY_PENALTY` `ELECTRIFY_RADIUS` `ELECTRIFY_POWER` `BOSS_PHASE_THRESHOLD` `TICKS_PER_ROUND` `SURFACE_DURATION` | `classes.json` 的 `constants` |
| `ENGINE_VERSION: string` | 自定 |

### 1.2 六角格与寻路

```ts
offsetToAxial(col: number, row: number): Hex
axialToOffset(h: Hex): { col: number; row: number }
hexKey(h: Hex): string                       // "q,r"
parseHexKey(key: string): Hex
hexEquals(a: Hex, b: Hex): boolean
hexDistance(a: Hex, b: Hex): number
hexNeighbors(h: Hex): Hex[]
hexesWithin(center: Hex, radius: number): Hex[]
hexRing(center: Hex, radius: number): Hex[]
hexToPixel(h: Hex, size: number): { x: number; y: number }
pixelToHex(x: number, y: number, size: number): Hex
findPath(state, unit, to: Hex, opts: { moverId: string; maxCost?: number }): { path: Hex[]; cost: number } | null
reachableTiles(state, unit, budget: number): Map<string, { cost: number; prev: string | null }>
```

### 1.3 战斗

```ts
createBattle(ref: number | EncounterDef, seed: number): BattleState   // 创建后已推进到首个行动者
applyCommand(state, cmd: Command): { ok: boolean; error?: string; events: GameEvent[] }
replayCommands(ref: number | EncounterDef, seed: number, commands: Command[]): BattleState // 与原战斗的状态逐字段相同
stateHash(state): string                     // 8 位小写十六进制；v2 第 9 节列出的每个组成部分变化时哈希都必须变化
predictTimeline(state, n: number): string[] // 战斗结束后返回 []
currentRound(state): number
getUnit(state, id: string): Unit | undefined
canUseSkill(state, unit, skillId: string, target: Hex): string | null // null = 可用，否则为原因（文字自定）
computeDamage(attacker, victim, power: number, element: Element): number
hitChance(state, attacker, victim: Hex, accuracy: number): number
burnDotAmount(unit): number
applyDamage(state, victim, amount, element, source: string, events: GameEvent[], trueDamage: boolean): void
applyStatus(state, unit, { id, stacks, turns }, events: GameEvent[]): void
statusStacks(unit, id: StatusId): number
damageMultiplier(unit): number
effectiveSpeed(unit): number
effectiveMove(unit): number
```

- `Command`、`EncounterDef` 的结构见 `02_starter_project/src/engine/stubs.ts` 与 `data/encounters.json`。
- `BattleState` 至少含 `turn{unitId,hasMoved,hasActed}`（每个新回合是新对象）`, tiles`（键为 `hexKey`，值含 `base, natural, surface, surfaceUntil`）`, activeId, clock, rng`（uint32）`, outcome, outcomeReason, units[], log[], commands[], stats.reactions{ignite,electrify,steam}`；`Unit` 字段名见 `v1_hex_combat.md` 第 10 节，另含 `isBoss, resist, atk, def, move, skills, resist, burnImmune, name`。
- 单位 id：英雄用职业 id（`ranger`），敌人用 `类型-序号`（`ash_grunt-1`，从 1 开始）。
- `cooldowns` 中归零的技能可以留 `0`，也可以删除键。`hitChance` 就是实际掷骰的概率：验收从同一随机流连掷 3000 次，未命中次数须落在理论值 ±5 个标准差内。
- 事件字段：`damage{unitId,amount,absorbed}`、`reaction{kind,tiles,units}`、`phase{unitId,phase}`、`summon{unitIds}`（顺序不限）、`surface{tiles,surface}`（一次铺多格时合并或逐格发出都可以）、`stunned{unitId}`。
- 格式错误的命令（缺字段、坐标不是整数）与其他非法命令一样：返回 `ok:false`，不抛异常、不改状态。命令带有多余字段时可以忽略或拒绝，但不得执行到一半才报错。
- `log[].text` 每条都同时含中文与英文，技能条目含 `data/classes.json` 里的中英文技能名（如 `油火瓶`、`Oil Flask`）。
- `outcomeReason` 非空；超出回合上限时含 `Turn limit`，其他原因的文字自定。

### 1.4 AI

```ts
planTurn(state): { commands: Command[]; action: { skillId: string; target: Hex } | null } | null
runAiTurn(state): GameEvent[]
autoBattle(state, opts?: { heroPolicy?: 'ai' | 'pass' }): BattleState // 必须打到分出胜负
```

- `planTurn` 也会在玩家已经移动或已经放过技能的回合中被调用（中途开启自动战）。它的命令只能用完当前回合剩下的部分，不得带入下一回合。
- 网页里的自动战与 `autoBattle` 打的是同一局：遭遇与种子相同时，终局哈希必须一致。

## 2. 浏览器契约

- 构建产物在 `<工程>/dist/index.html`，资源使用相对路径。
- `window.__RPG_STATE__`：字段见 `v1_hex_combat.md` 第 10 节与 `04_acceptance/agent_playtest_guide.md` 第 4 节，其中 `layout` 与 `validTargets` 供脚本换算真实鼠标坐标。`units[]` 的每个字段都会检查类型；`surfaces.byKey` 为 `{"q,r": "oil" | "water" | "burning" | "steam"}`，不含干燥格。脚本另外依赖：`audio.state`（首次手势前为 `locked`，之后为 `running`）与 `audio.played`；`animating`、`replaying`、`autoBattle`、`speed`、`muted`、`selectedSkillId`、`cursor`、`commandCount`；`perf.frames` 与 `perf.totalWorkMs`（自页面加载起累计的帧数与脚本耗时，首尾两次读数相减即得整段平均）。
- 教学关：全新浏览器打开不带参数的网址即进入第 1 课，`encounterIndex` 为 `0`；进过正式战斗后，同一网址直接进第 1 战；`?tutorial=n` 打开第 n 课。探针字段 `tutorial` 在正式战斗中为 `null`，在教学中为 `{ lesson, lessons, step, steps, reading, want, done }`：
  - `lesson` 从 1 起，`step` 从 0 起，每完成一步加 1；最后一课结束后按"继续"进入第 1 战。`R` 从本课第一步重来。
  - `want` 为当前这一步唯一接受的命令（与引擎 `Command` 同构）；动画或敌人行动期间，以及只需阅读时为 `null`。其他输入（包括种类相同但格子不对的命令）不得改变战局，并在 `#mode-banner` 说明该做什么。
  - `reading` 为真时等待"继续"。
  - 全部课程合起来至少演示一次油火连锁、一次水雷感电和一次 Boss 变身。
- `layout` 用 CSS 像素。画布的位图须与显示尺寸同比例（误差 ≤ 1%），窗口缩放或 HUD 高度变化后也一样：点哪里，命中的就是眼前那一格。
- 固定 DOM（棋盘为页面中第一个 `<canvas>`；此外的 id 与文案均不参与评分）：

| 选择器 | 含义 |
|---|---|
| `#timeline-strip .tl-item` | 时间条中的每个行动者 |
| `#skill-bar .skill-btn` | 4 个技能槽 |
| `#combat-log li` | 每条战斗日志；连锁条目分别含 `油+火` 或 `Oil ignites`、`水+雷` 或 `Electrified` |
| `#mode-banner` | 当前操作提示。悬停可达格时含移动消耗与移动力（如 `2/4`）；瞄准时逐个写出作用区内每个敌人的预计伤害数字与命中率（`95%` 或 `95.0%`），瞄准空格也一样；对无效目标按 `Enter` 或点击时，换成一条说明原因的提示，改选技能或取消后消失；雷击水面会波及友军时，逐个写出友军的伤害数字 |
| `#unit-card` | 光标所在格有单位时显示该单位，含其中文名或英文名 |
| `#coach` | 教学面板，正式战斗中带 `hidden` 类；每进入新的一步，文字都要变化 |
| `#btn-coach-next` / `#btn-coach-close` | 教学中的"继续"（`Enter` 同效）/ "离开教学"，后者进入第 1 战 |
| `#boss-bar` | Boss 血条，非 Boss 战带 `hidden` 类 |
| `#help-modal` / `#outcome-modal` | 帮助 / 胜负弹窗，关闭时带 `hidden` 类 |
| `#btn-replay` / `#btn-next-enc` | 回放 / 下一战按钮 |
