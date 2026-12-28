# 阶段 2 · 元素地形反应与双阶段 Boss（Elemental Reactions & Boss）

> 前置：v1 全部 REQ-01..REQ-12 通过。本阶段补完全部技能效果，加入地形元素反应、状态系统、护盾、敌方 AI、三场递进遭遇战与两阶段元素领主，并把"可回放"做成硬指标。覆盖 REQ-05..REQ-17。

## 1. 地表与元素（REQ-13）

地表 `surface ∈ none | oil | water | burning | steam`，每格另存 `natural`（地图自带的油池/水塘）与 `surfaceUntil`（到期 tick，−1 为永久）。临时地表到期后恢复 `natural`。持续时间（tick，10 tick = 1 轮）：burning 30、steam 24、water 60、oil 80、电光残影 6（仅视觉）。

技能按元素作用于其**作用区**（半径内、非墙格）：

| 组合 | 规则 |
|---|---|
| 油 + 火（Ignite） | 作用区内任一油格作为种子，沿相邻油格 **flood-fill** 全部点燃为 burning；被烧掉的天然油池 `natural` 置为 none。站在燃烧格上的非免疫单位获得 Burning（3 回合）。 |
| 水 + 雷（Electrify） | 雷系技能的作用格含水 → 以命中点为圆心半径 **2** 的所有存活单位（**敌我不分**，施法者除外）受 `max(1, round(ATK × 0.6 × mult × 雷抗) − DEF)` 伤害并 Shocked 1 回合；雷抗 0 的单位被整体跳过（不掉血、不感电）。直击目标本身也会再吃一次溅射。 |
| 水 + 火（Steam） | 火系作用区内的水格变为 steam，并向其相邻的空地表可行走格扩散一圈；任何水系技能（含不铺水的 Brine Bolt）落在燃烧格上同样生成蒸汽。攻击者**或**目标站在蒸汽中，命中率 −0.35（绝对值，下限 0.05）。 |
| 水 | `surface:'water'` 的水系技能把非燃烧格铺成水（顺带冲掉油），并为作用区内单位驱散 Burning。 |
| 油 | 铺油（Oil Flask / Oil Spit）；落在燃烧格上只刷新燃烧时长，不会灭火。 |

- 反应按技能元素触发，与目标是敌是友无关：对站在油面上的友军使用 Kindle 或 Cinder Veil 也会点燃油面。技能自身效果（含驱散）先结算，地形反应后结算。界面须预警这种误伤。

验算：Ranger（ATK 16）Storm Arrow 射入水面，溅射对 Ash Grunt 10 − 2 = **8**，对己方 Ironclad 10 − 4 = **6**、Pyromancer 9。Fireball（power 1.25）对 Ash Grunt 22.5 → 23 − 2 = **21**；若 Pyromancer 站在蒸汽中，命中率 0.95 → **0.60**。

## 2. 状态（REQ-14）

| 状态 | 上限层数 | 效果 |
|---|---|---|
| Burning 燃烧 | 1 | 回合开始受 `floor(15% maxHp)` **真实伤害**（无视护盾），持续 3 回合 |
| Shocked 感电 | 1 | 速度 −3 |
| Slowed 迟缓 | 2 | 每层速度 −2、移动 −1（移动下限 1） |
| Stunned 眩晕 | 1 | 跳过下一回合（gauge 仍 −100） |
| Empowered 强化 | 3 | 每层伤害 +20% |
| Weakened 虚弱 | 3 | 每层伤害 −15% |
| Haste 迅捷 | 2 | 每层速度 +3 |

- 有效速度 `max(3, SPD + 3·haste − 2·slowed − 3·shocked)`；伤害倍率 `max(0.25, 1 + 0.2·emp − 0.15·weak)`。
- 叠加：层数取 `min(上限, 旧+新)`，剩余回合取较大值；状态在单位**自己回合结束**时 −1 回合。
- 回合开始顺序：冷却 −1 → 护盾回合 −1（归零即清盾）→ 若站在燃烧格则刷新 Burning → 结算燃烧 DoT → 眩晕判定。移动路径穿过燃烧格同样点燃。
- Burning 数值：Ironclad 22、Pyromancer 14、Ranger 15、Ash Grunt 10、Bog Brute 18、二阶段 Boss 54。

## 3. 护盾

护盾不叠加：`shield = max(现有, 新值)`，`shieldTurns = max(...)`。伤害先扣护盾再扣 HP；真实伤害（燃烧）绕过护盾。Bulwark 35/2 回合，Cinder Veil 25/2 回合（同时治疗 20 并驱散燃烧）。

## 4. 完整技能（REQ-05 延伸）

- Ironclad：Tide Hammer（水，射程 2，半径 1，0.8，CD 3，铺水+灭火）、Concussive Bash（0.7，眩晕 1，CD 4）。
- Pyromancer：Fireball（射程 4，半径 1，1.25，CD 3）、Kindle（友军 +1 Empowered 3 回合，CD 2，可对自己）、Cinder Veil（CD 3）。Ember Bolt 可瞄准空格点油。
- Ranger：Oil Flask（射程 4，半径 1，铺油+迟缓，CD 2）、Storm Arrow（雷，射程 5，1.1，CD 3，可瞄空水格）、Tailwind（+1 Haste 并驱散 Slowed，CD 3）。

## 5. 敌方战术 AI（REQ-15）

- 对每个可达终点枚举全部可用技能与有意义的目标（作用区能覆盖敌人、友军或可反应地表），以期望值评分：命中率 × 有效伤害、击杀奖励（25 + 15% maxHp）、状态价值（眩晕 16、虚弱 5、迟缓 4、感电 3）、元素连锁收益与**误伤惩罚**。
- 站位评分：踏入燃烧格 −(30 + 燃烧量)、路径穿火 −20（按移动命令实际会走的 A* 路径判断）、对面有火时站油 −7、对面有雷时站水（英雄 −12 / 敌人 −6）、远程站蒸汽 −3；近战逼近、远程保持约 3.5 格。
- 零随机：同分按（移动消耗, 格键）稳定打破。英雄的 Auto-Battle 复用同一 AI。

## 6. 三场递进遭遇战

| # | 名称 | 敌人 | 胜利条件 | 回合上限 |
|---|---|---|---|---|
| 1 | Cinder Outskirts 余烬外郭 | Ash Grunt ×2、Cinder Archer | 全歼（rout） | 30 |
| 2 | Drowned Foundry 沉没铸厂 | Bog Brute、Rust Hexer、Cinder Archer、Ash Grunt ×2 | 全歼 | 35 |
| 3 | Throne of Embers 灰烬王座 | Varkhos、Ash Grunt ×2 | 击杀 Boss | 45 |

敌人数值：Ash Grunt 70/14/2/8/3；Cinder Archer 54/13/1/10/3（火抗 0.5）；Rust Hexer 62/12/1/9/3；Bog Brute 120/17/4/7/2（火 0.5、雷 1.25）；Tide Wisp 42/11/0/12/4（雷免疫，技能 Brine Bolt）。

## 7. 元素领主 Varkhos（REQ-16）

- **阶段 1** Ashen Sovereign：HP 360、ATK 20、DEF 3、SPD 10、MOV 2，火抗 0.5、水弱 1.5，燃烧免疫；技能 Magma Lash（火，射程 2，1.0）、Ember Rain（火，射程 5，半径 1，0.75，CD 3）。
- **阶段 2**（HP ≤ 50%，即 ≤ 180，在当前命令结算后切换）Storm-Tide Sovereign：
  - 技能换为 Storm Claw（物理，射程 2，0.9，无 CD）、Tempest Lance（雷，射程 4，0.85，CD 2，可瞄水格触发 Electrify）、Maelstrom（以自身为心半径 2 水爆，0.6，CD 3）；冷却清零。
  - SPD +2、MOV 3；抗性变为 雷 0 / 火 1.5 / 水 1；失去燃烧免疫，清除全部减益。
  - 获得 60 点风暴护盾（3 回合）；以自身为心**距离 2 的环**全部变为永久水面；在召唤点（col 11,row 2）与（11,6）附近最近空格召唤 2 只 Tide Wisp，初始 gauge 50。
- 验算：阶段 1 Fireball 打 Boss 22.5 × 0.5 → 11 − 3 = **8**；阶段 2 → 34 − 3 = **31**。Tempest Lance 打 Ironclad 17 − 4 = **13**。

## 8. 胜负判定（REQ-17）

每条命令结算后依次检查：Boss 战中 Boss 死亡 → 胜利（残余小怪不计）；敌方全灭 → 胜利；英雄全灭 → 失败；时钟推进使 `round > turnLimit` → 失败（"Turn limit exceeded"）。结束后拒绝一切命令。

## 9. 回放与状态哈希（REQ-17）

- `state.commands` 记录全部成功命令；`replayCommands(encounter, seed, commands)` 必须重建出同一状态，中途任一命令失败即抛出 "Replay diverged"。
- `stateHash`：对 `{clock, rng, outcome, activeId, 单位元组(id,q,r,hp,shield,gauge,alive,phase,statuses,cooldowns), 各格 surface:until, log 长度, 命令数}` 做规范 JSON 后取 FNV-1a 32 位，输出 8 位十六进制，并同步到 `__RPG_STATE__.hash`。

## 10. 验收清单

- [ ] **REQ-05** 三职业 12 个技能效果全部生效。
- [ ] **REQ-06/07** 抗性、护盾、真实伤害进入伤害管线。
- [ ] **REQ-08/09/10** 新增逻辑仍零 `Math.random`、零 DOM，非法命令零副作用。
- [ ] **REQ-11/12** 探针新增 `reactions{ignite,electrify,steam}`、Boss `phase`；日志含反应条目。
- [ ] **REQ-13** 四类反应与第 1 节验算一致（含连锁点燃、敌我溅射、蒸汽 −0.35）。
- [ ] **REQ-14** 七种状态上限与回合开始顺序正确。
- [ ] **REQ-15** AI 确定、会主动打连锁、会避开燃烧格。
- [ ] **REQ-16** 阶段 2 切换的 8 项变化全部发生。
- [ ] **REQ-17** 四种胜负原因可复现；回放哈希逐位一致。
