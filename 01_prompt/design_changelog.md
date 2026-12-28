# 设计变更日志 · Design Changelog

> 《灰烬方阵 EmberTactics》数值与规则迭代记录。所有胜率均为**纯引擎批量自动对战**：英雄 AI 对敌人 AI，seed 从 1 连续递增，同一 seed 流跨版本复用，便于对比。命令：`autoBattle(createBattle(encounter, seed))`。

## 0.1 · 2026-12-20 — 网格与时间轴

- 尖顶 axial 六角格、odd-r 地图解析、A* + Dijkstra 可达域；移动消耗 plain/moss 1、brush 2、rubble 3、水 +1。
- ATB：gauge 满 100 行动，每 tick 加有效速度。初版回合固定扣 100，测试发现"原地等待"毫无意义，改为 行动 100 / 仅移动 80 / 空过 60。
- `TICKS_PER_ROUND = 10`，回合上限按"轮"计，避免高速单位把上限吃得更快。

## 0.2 · 2026-12-21 — 职业与确定性

- 三职业定稿：Ironclad 150/15/4/9/3、Pyromancer 95/18/1/11/3、Ranger 105/16/2/13/4。
- 伤害 `max(1, round(ATK×power×mult×resist) − DEF)`；PRNG 采用 mulberry32，状态存入 `state.rng`。
- 回放：`(encounter, seed, commands)` 三元组 + FNV-1a 状态哈希。首次回放测试即发现 A* 堆平局顺序依赖插入时序，加入 `(f, h, seq)` 三级比较后哈希稳定。

## 0.3 · 2026-12-22 — 元素反应与前两战

- 油+火 flood-fill 连锁点燃；水+雷 半径 2 Electrified 溅射（**敌我不分**，0.6×ATK）；水+火 蒸汽（本格+邻格，命中 −0.35）。
- 燃烧定为 `floor(15% maxHp)` 真实伤害、3 回合、上限 1 层——按比例掉血让 Bog Brute（120 HP，每跳 18）与 Grunt（每跳 10）都感到威胁。
- Cinder Outskirts（2 Grunt + Archer）与 Drowned Foundry 初稿（Brute、Hexer、Archer、Grunt 各 1）。

## 0.4 · 2026-12-23 — Boss 初版（修订 a）

初版 Varkhos：HP **460**、DEF **4**、阶段 1 火抗 **0.25**；阶段 2 护盾 **80**；Tempest Lance **CD 0、power 0.95**；召唤的 Tide Wisp 使用雷系技能 **Spark**。

- 结果：Boss 自动胜率 **0/10**。
- 诊断：Electrified 每场触发 **9–29 次**。阶段 2 场地被淹，Lance 无冷却每回合都能引爆水面，两只 Wisp 的 Spark 也会引爆；而 Wisp 自身雷免疫（resist 0）、Boss 阶段 2 也雷免疫，溅射**只伤英雄**。
- 阶段 1 同样打不动：Fireball 对 Boss 只有 22.5×0.25 ≈ 6 − 4 = 2 点，Kindle 强化后也才 3 点。

## 0.5 · 2026-12-24 — 削掉雷暴（修订 b）

- Tide Wisp：Spark → 水系 **Brine Bolt**（射程 3，power 0.8，附 Slowed）。召唤物改做"控速"，不再自带引爆器。
- Tempest Lance：CD **0 → 2**。
- 新增阶段 2 无冷却普攻 **Storm Claw**（物理，射程 2，power 0.9），保证 Lance 冷却期间 Boss 仍有输出手段。
- Drowned Foundry 增加第 2 只 Ash Grunt：第 2 战敌方总 HP 306 → 376，拉开与第 1 战（194）的梯度，让"递进"可感知。
- 抽查：电击次数明显回落，但阶段 1 的低伤害问题未动，英雄仍拖不进阶段 2，未做完整批跑，直接进入修订 c。

## 0.6 · 2026-12-25 — Boss 血量与英雄 AI（修订 c）

- Boss HP **460 → 380**、DEF **4 → 3**。
- 阶段 1 火抗 **0.25 → 0.5**：Fireball 从 2–3 点回到 11 − 3 = 8 点，炎术师在阶段 1 才有存在感。
- 阶段 2 火弱 **1.25 → 1.5**、护盾 **80 → 60**：给"阶段 2 换火攻"一个明确的奖励窗口（Fireball 34 − 3 = 31）。
- 英雄 AI 修正（不改数值，只修评估函数）：
  - Kindle 原按受益者原始 ATK 估值，炎术师 ATK 18 最高，于是反复给自己上强化却常常够不到目标；改为按**受益者对当前敌人的最佳可造成伤害**估值（`2 + bestDamage × 0.45`）。
  - 英雄站水且敌方 2 回合内有雷系可用：站位分 **−12**（敌人 −6）。
  - Tide Hammer 若把己方单位泡进水里且敌方有雷：每名友军 **−10**。
- 结果：**8/20（40%）**。

## 0.7 · 2026-12-26 — 打磨阶段 2（修订 d）

- Boss HP **380 → 360**（阶段 2 阈值随之 190 → 180）；Tempest Lance power **0.95 → 0.85**（对 Ironclad 15 → 13，对 Pyromancer 18 → 16）。
- 结果：**10/30（33%）**。胜率没有随削弱上升，说明瓶颈不在 Boss 输出峰值。
- 诊断：**消耗战**。失败局里英雄进入阶段 2 时普遍已是半血，阶段 1 两只 Grunt 与 Ember Rain 的累计伤害无法回复，阶段 2 的 Lance + Wisp 只需收尾。

## 0.8 · 2026-12-26 — 续航（修订 e）

- Cinder Veil 增加 **+20 治疗**（原只有 25 盾 + 驱散燃烧），CD 3 不变。全队唯一的回血手段，AI 对半血以下目标给 1.1 倍权重。
- 结果：Boss 自动胜率 **25/30 = 83%**；Encounter 1 **30/30**，Encounter 2 **30/30**。
- 阶段 2 平均在第 13–15 轮触发；胜局时长 17–39 轮，均在 45 轮上限内。5 场失败中 4 场全灭、1 场（seed 2）超时，后者 Ironclad 独自残血无法击穿 Boss——这是我们愿意保留的"失败可能"。

## 0.9 · 2026-12-27 — 表现层

- Canvas 2D 地图、ATB 时间条、单位卡、技能栏冷却、反应横幅、Web Audio 合成音效；全键盘与鼠标操作；URL 参数 `seed / encounter / fast / auto`。
- 规划耗时实测：每个 AI 回合平均 2–3 ms，最长约 41 ms（Boss 战阶段 2），低于 50 ms 预算，无需 Worker。

## 1.0 · 2026-12-28 — 定版

| 项目 | 0.4 初版 | 1.0 定版 |
|---|---|---|
| Boss HP / DEF | 460 / 4 | 360 / 3 |
| 阶段 1 火抗 | 0.25 | 0.5 |
| 阶段 2 火弱 / 护盾 | 1.25 / 80 | 1.5 / 60 |
| Tempest Lance CD / power | 0 / 0.95 | 2 / 0.85 |
| Wisp 技能 | Spark（雷） | Brine Bolt（水，减速） |
| 阶段 2 普攻 | 无 | Storm Claw 0.9 |
| Cinder Veil | 25 盾 + 驱散 | 25 盾 + 20 治疗 + 驱散 |
| Drowned Foundry 敌人数 | 4 | 5 |
| Boss 自动胜率 | 0/10 | 25/30 |

冻结规则：后续任何数值改动须重跑三战各 30 seed 并更新本表与 `v3_hud_balance.md` 第 7 节。
