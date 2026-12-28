# 阶段 1 · 六角格战斗内核（Hex Combat Core）

> 订单 #15393《灰烬方阵 EmberTactics》· B2 浏览器原生 Canvas · 回合制 RPG · 专家
> 起点：`02_starter_project/`（Vite + TypeScript 严格模式，已含 `data/classes.json`、`data/encounters.json` 与含接口桩 `src/engine/stubs.ts` 的 `src/engine/`）。
> 本阶段只做**纯逻辑引擎**与最小可视化；元素反应、Boss、HUD 分别在 v2 / v3 推进。

## 1. 目标

实现一个确定性的六角格 ATB（Active Time Battle）战斗内核：给定 `(encounter, seed, commands[])`，任何机器、任何浏览器跑出的战斗状态逐字节一致。

## 2. 硬性架构约束

- 引擎全部位于 `src/engine/`，**禁止**引用 `window`、`document`、`performance`、定时器和 `Math.random`。渲染层只读引擎状态、只通过命令修改它。
- `BattleState` 必须可 `JSON.stringify` 往返（无 class 实例、无 Map/Set、无函数），以便克隆、哈希、回放。`state.turn` 在每个新回合都是新对象。
- 唯一的状态修改入口：`applyCommand(state, cmd) → { ok, error?, events[] }`。非法命令返回 `ok:false` 且**不得修改**任何字段（含 `rng`）。缺字段、坐标不是整数的命令同样按非法命令处理，不抛异常。
- 导出名称与签名以 `engine_api_contract.md` 为准，验收脚本只通过该契约访问你的实现。

## 3. 六角格坐标（REQ-02）

- 尖顶（pointy-top）六角格，**axial** 坐标 `{q, r}`；地图字符串按 odd-r offset 存储，转换：`q = col - (row - (row & 1)) / 2`，`r = row`。
- 距离：`(|dq| + |dr| + |dq+dr|) / 2`；6 个方向顺序固定为 `(1,0) (1,-1) (0,-1) (-1,0) (-1,1) (0,1)`，遍历顺序影响确定性，不可随意调换。
- 提供 `hexesWithin(center, radius)`（radius=1 → 7 格，radius=2 → 19 格）与 `hexRing`、`hexToPixel` / `pixelToHex`（含 cube rounding）。
- 三张地图均为 13×9；地图字符：`.` 平地 `,` 苔地 `b` 灌木 `r` 碎石 `#` 墙 `o` 油 `w` 水。

## 4. 寻路（REQ-03）

- 移动消耗：plain / moss = 1，brush = 2，rubble = 3，水面在底格基础上 **+1**，墙不可通行；存活单位阻挡（移动者自身除外），目标格被占用即不可达。
- `findPath`：A*，启发式为六角距离，开放表用二叉堆，按 `(f, h, 插入序号)` 打破平局，保证同输入同路径。
- `reachableTiles(unit, budget)`：Dijkstra 洪泛，返回每格 `{cost, prev}`，供高亮与 AI 共用。
- 例：Ironclad（move 3）穿过一格灌木再踏入水面，消耗 2 + 2 = 4 > 3，不可达；Ranger（move 4）可达。

## 5. ATB 时间轴（REQ-04）

- 每个单位有 `gauge`，开局为 0。无人 `gauge ≥ 100` 时时钟 `clock += 1`，所有存活单位 `gauge += effectiveSpeed`。
- 同时就绪者排序：gauge 降序 → 有效速度降序 → 英雄先于敌人 → id 字典序。
- 回合消耗：行动过 −100；只移动 −80；什么都不做直接结束 −60（"等待"有收益但不白给）。
- `round = floor(clock / 10) + 1`（`TICKS_PER_ROUND = 10`）。
- 验算：Ranger（spd 13）第 8 tick 就绪（104）；Pyromancer（11）与 Cinder Archer（10）都在第 10 tick 就绪，Pyromancer 以 110 > 100 先手；Ironclad（9）第 12 tick；Ash Grunt（8）第 13 tick。
- 提供 `predictTimeline(state, n)`：按"每回合 −100"假设预测含当前行动者在内的 n 个行动者，供 HUD 时间条使用；不模拟未来的状态变化，战斗结束后返回空数组。

## 6. 三职业与基础技能（REQ-05）

| 职业 | HP | ATK | DEF | SPD | MOV | 本阶段必做技能 |
|---|---|---|---|---|---|---|
| Ironclad Guardian 铁甲守卫 | 150 | 15 | 4 | 9 | 3 | Shield Strike（近战 1 格，power 1.0，acc 0.95） |
| Pyromancer 炎术师 | 95 | 18 | 1 | 11 | 3 | Ember Bolt（射程 3，power 0.9，acc 0.92） |
| Gale Ranger 疾风游侠 | 105 | 16 | 2 | 13 | 4 | Gale Arrow（射程 4，power 0.85，acc 0.95） |

每个职业的完整 4 技能表须与 `data/classes.json` 一致并显示（冷却、射程、半径），技能效果可在 v2 逐步补全；本阶段至少让上表的基础攻击与 Bulwark 护盾（自身及相邻友军 35 点、持续 2 回合、CD 3）可用。

## 7. 回合结构与命令（REQ-06 / REQ-10）

- 命令：`{t:'move', unitId, to}`、`{t:'skill', unitId, skillId, target}`、`{t:'end', unitId}`。
- 每回合最多 1 次移动 + 1 次技能，顺序任意；两者都用完自动结束回合，不需要也不应再发 `end`。同一单位可能连续获得两个回合，上一回合的计划不得带入下一回合。
- 校验顺序：是否该单位回合 → 是否已行动 → 冷却 → 越界 → 射程 → 目标类型（enemy / ally / self / area）。
- 冷却在**该单位回合开始时** −1；释放后写入技能 CD（CD 3 = 之后自己的第 3 个回合开始时恢复可用）。

## 8. 伤害与命中（REQ-07）

- `damage = max(1, round(ATK × power × mult × resist) − DEF)`，`resist` 缺省 1。
- 命中率 `clamp(accuracy, 0.05, 1)`，每次判定恰好消耗一次 PRNG。
- 验算：Pyromancer Ember Bolt 打 Ash Grunt：18 × 0.9 = 16.2 → 16 − 2 = **14**。

## 9. 确定性 PRNG（REQ-08）

- 推荐 mulberry32，状态是单个 uint32 存在 `state.rng`；seed 先经 splitmix 风格雪崩，避免相邻 seed 产生相似序列。
- 克隆状态即克隆随机流；同 seed 同命令序列必须得到同一结果。

## 10. 只读探针 `window.__RPG_STATE__`（REQ-11）

渲染层每次状态变化后发布一个**深冻结快照**（修改它不得影响游戏），至少包含：

- `version`、`encounterId`、`encounterIndex`、`seed`、`clock`、`round`、`turnLimit`
- `activeId`、`turn: {unitId, hasMoved, hasActed}`、`outcome`（`ongoing|victory|defeat`）、`outcomeReason`
- `units[]`：`id, type, team, q, r, hp, maxHp, shield, gauge, speed, alive, statuses, cooldowns, phase, resist, burnImmune`
- `timeline`（当前行动者 + 后 7 位的 id）、`commandCount`、`logSize`、`hash`（8 位十六进制状态哈希）

## 11. 战斗日志与事件（REQ-12）

`applyCommand` 返回结构化事件（`turn / move / skill / damage / miss / shield / death / outcome`），同时追加 `log[]`（`seq, clock, kind, text`）；每条成功命令（含 `end`）至少新增一条，中英双语文本，例如 `疾风游侠 移动 3 格（消耗 4） · Gale Ranger moves 3 hex (cost 4)`。

## 12. 交付与验收清单

- [ ] **REQ-01** `npm ci && npm run build` 零错误；`tsc --noEmit` 严格模式通过。
- [ ] **REQ-02** axial 坐标、距离、邻居、offset↔axial 互转单测通过。
- [ ] **REQ-03** A* 遵守 1/1/2/3/+1/墙/单位阻挡；同输入路径恒定。
- [ ] **REQ-04** ATB 先后手与第 5 节验算一致；回合消耗 100/80/60。
- [ ] **REQ-05** 三职业数值与上表一致，4 技能表可读取。
- [ ] **REQ-06** 移动/行动/结束结构与冷却时机正确。
- [ ] **REQ-07** 伤害与命中公式与验算一致。
- [ ] **REQ-08** 引擎中 `Math.random` 出现次数为 0；同 seed 重跑结果一致。
- [ ] **REQ-09** `src/engine/` 无 DOM 依赖，状态可 JSON 往返。
- [ ] **REQ-10** 非法命令被拒且状态零变化。
- [ ] **REQ-11** `window.__RPG_STATE__` 字段齐全且冻结。
- [ ] **REQ-12** 每条命令产生事件与双语日志。

完成后进入 `v2_elemental_boss.md`。
