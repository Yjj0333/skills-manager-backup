# 03 · 卷规划、章节卡与分卷张力曲线

> 适用场景：开书后规划第一卷、续写下一批章节前补齐缺失章节卡与目标曲线、调整作者锁定节点，或运行张力走势异常诊断。

## 一、卷路线、高潮节拍与短篇例外

> **短篇例外（`scope: short`）**：短篇小说可跳过分卷与分卷张力曲线，直接在总纲（`01_大纲/总纲.md` 或 `book/blueprint.md`）中以 `## 第 N 章` 列出简明章节纲要即可进入逐章写作。

规划当前卷（Obsidian 布局为 `01_大纲/第N卷.md`，标准布局为 `volumes/volume-NNN.md`）前，必须先读取：
- 总纲/蓝图（`01_大纲/总纲.md` + `00_设定/世界观.md` 或 `book/blueprint.md`）
- 全书张力曲线（`.ani-novel/tension-curve.yaml` 或 `book/tension-curve.yaml`）
- 连续性账本（当前真实状态）与角色档案（长期设计与人物弧检查点）
- 已有卷大纲与分卷张力曲线（若存在）
- 本范围已批准生效的机制迁移约束（`adaptations/*.yaml` 中的 `constraints.planning`）

### 卷总路线与高潮节奏

在卷文件开头写清当前卷的：
- **起点**（严格衔接账本当前真实状态，不能把计划中的变化当作已发生）
- **主要目标**、**压力来源**、**关系变化**、**升级或损失**、**中段翻转**、**卷末钩子**
- **长篇高潮配比经验值**：**每 5–10 章安排一次小高潮，每一卷收束于一个大高潮**（确保张力曲线有波峰、喘息与释放，不平拖也不过载）。

### 签约路线与总字数 / 章数预算（番茄）

分卷规划前先按 [10-fanqie-signing-and-publishing.md](./10-fanqie-signing-and-publishing.md) 锁定路线与目标总字数，再拆卷（单章按 04 默认 2000–2500 字估算，实际总字数在建卷时核算）：

- **路线 A 完本**：按频道精准卡档——女频主力 32–40 万字（约 160 章），女频经营/快穿 52–60 万字（约 240 章）；男频起步 52–60 万字（约 240 章），升级换地图长篇 82–88 万字；跨过 15/30/50/80/100 万奖励档位并预留 **2–3 万字余量**。**末章必须是真结局，不留续作钩子。**
- **路线 A 半连载**：约 **30 万字**处留后续大地图钩子（题材须在支持的 27 个长篇题材内），钩子前的卷收束仍须给足阶段回报。
- **路线 B 连载**：前 10 章（尤其黄金前三章）决定签约，卷规划必须把入局、优势展示、首次兑现压在第三章前；过签后按 10 万字首秀与 5 卷可续写第 6–8 卷安排节奏。
- **路线 C 短篇**：目标总字数 12,000–18,000 字，按 5–8 节直达大结局反转；跳过分卷，直接在总纲列章节纲要。

### 开篇前三章固定节拍

- **第 1 章**：建立即时压力与主角欲望，让主角迅速入局并做出行动。
- **第 2 章**：暴露特殊杠杆（核心优势）与其边界/代价，制造反击或破局机会。
- **第 3 章**：交付首次清晰可见的回报或局势翻转，并打开更大的对手/威胁/利益场。
- **职场类（番茄职场 / 上司职场甜宠）**：前三章必须强冲突——第 1 章冲突当场引爆、第 2 章亮筹码硬刚、第 3 章首次打脸/反转并抬出更大对手；末章最后一页必须真闭环、禁假大结局（细则见 [10 第七节](./10-fanqie-signing-and-publishing.md)）。

## 二、章节卡合同（支持完整 6 要素与轻量一行纲要）

每章必须以二级标题 `## 第 N 章`（支持阿拉伯数字或中文数字，推荐 `## 第 1 章：《章节暂名》`）开头，供 CLI 确定性校验覆盖度：

- **长篇标准（6 要素完整章节卡，推荐用于即将开写的当前批次）**：
  ```md
  ## 第 1 章：章节暂名

  - **goal（即时目标）**：本章主角具体要完成什么行动目标
  - **resistance（主要阻力）**：谁/什么规则/什么资源缺口阻止他，对手有自身目标和行动能力
  - **turn（关键转折）**：中段发生什么意外、信息揭露或局势反转迫使策略改变
  - **characterShift（角色推进）**：本章迫使谁作出什么具体选择，或让哪两人的关系发生何种净变化（禁写“情绪激动”“更加坚定”等泛泛情绪）
  - **payoff（可见回报）**：读者本章能拿到什么具体获得、信息、打脸、翻盘或局势推进
  - **hook（章末牵引）**：结尾留下的真实下一章驱动（揭示/威胁/艰难选择/关系翻转/带代价回报）
  ```
- **远期章节速览（轻量一行纲要）**：对尚未进入本批写作的远期章节，可先用一行标明 `目标 / 冲突 / 转折 / 章末钩子`，待推进到该批次时再补全 `characterShift` 与 `payoff`。

### 章节卡质量规则

- 相邻章节必须有强因果承接，不能连续重复同一种冲突模板。
- 保留写作发挥空间，**不要预写全部场景台词**。
- 使用角色档案确定人物弧检查点，使用账本确定当前真实状态。

## 三、分卷目标张力曲线（Obsidian: `.ani-novel/volume-NNN-tension.yaml` / Standard: `volumes/volume-NNN-tension.yaml`）

同一次规划必须为范围内每一章生成对应的张力节点，参考全书曲线设计峰谷：

- `schemaVersion: 1`，`kind: volume`，`volume` 与文件路径卷号一致。
- `chapterRange: { from, to }`，其中 `to >= from`。
- `points` 必须**按章节号从 `from` 到 `to` 连续严格递增且不重不漏**。
- 每个节点字段：`id`（建议 `ch-001`）、`chapter`、`label`、`tension`（0–100 整数）、`emotion: { kind, intensity }`（同 [02-blueprint-ledger-characters.md](./02-blueprint-ledger-characters.md) 的 8 种情绪与 1–5 强度）、`function`（9 种剧情功能）、`rationale`、`source`（AI 生成固定 `ai`，作者修改自动标 `author`）、`locked`（AI 生成固定 `false`，作者修改自动标 `true`）。
- `basis` 记录 `blueprintSha256`、`bookCurveSha256`、`volumePlanSha256`（可选 `adaptationsSha256`）与 `generatedAt`。
- 分数只表达相对走势与方向约束，不机械规定正文强度。

## 四、只追加原则与作者锁定保护

当已有卷计划与分卷曲线需要向后续章节扩展（例如已有第 1–3 章，需补齐第 4–6 章）时：

1. **卷计划只追加**：新生成的 `volumes/volume-NNN.md` 必须完整保留原有前缀正文，仅在末尾追加缺失章节卡。
2. **分卷曲线只追加**：不得改动 `title`，不得修改或删除已有章节节点，只追加缺失章节节点并按 `chapter` 升序排列。
3. **锁定节点是硬边界**：所有 `locked: true` 节点在 AI 优化或微调时绝对不可修改、删除或重排；除非作者明确下达“整条替换”指令并确认要覆盖哪些节点。
4. **作者编辑自动锁定**：若作者手工改了曲线文件，完整模式可调用 `sync-hashes --author <rel-path> --prev <old-file>` 将被作者改动的节点自动标为 `source: author`、`locked: true`（显式将 `locked` 改回 `false` 的节点除外）。

## 五、规划确认门禁与过期传播

- **标准模式（`milestone`）**：写章前必须向作者呈现本批章节卡与目标张力曲线，待作者明确确认后才能开写。完整模式运行：
  ```bash
  node <skill_dir>/scripts/novel_cli.mjs validate <novel-dir>
  node <skill_dir>/scripts/novel_cli.mjs sync-hashes <novel-dir> --confirm-plan
  ```
  > 应急旁路：`commit-chapter --force-unconfirmed` 仅限作者明确知情并口头确认的故障恢复场景，必须在交付中说明跳过原因与警告；日常写作不得使用，见 [04-chapter-production-and-critique.md](./04-chapter-production-and-critique.md)。
- **过期失效规则**：一旦以下四个权威文件之一发生内容变更（SHA-256 变化），已有的 `confirmedPlan` 自动失效，写章前必须重新确认或重新校准曲线：
  1. `book/blueprint.md`
  2. `book/tension-curve.yaml`
  3. `volumes/volume-NNN.md`
  4. `volumes/volume-NNN-tension.yaml`
- **`autonomous_opening` 例外**：已授权的前三章生产可跳过中途确认直接开写，但仍须先通过卷计划与曲线的完整性校验。

## 六、五类确定性张力异常诊断规则

实际张力曲线（Obsidian: `.ani-novel/volume-NNN-tension-actual.yaml`；Standard: `workspace/analysis/volume-NNN-tension-actual.yaml`）由 Critic 在每章验收时观察产出，**绝不自动改写目标曲线**，仅用于作者审阅与走势诊断。每次提交章节或运行 `diagnose-tension` 时，都会严格按以下 5 条确定性规则检测异常：

| 诊断类型 | 触发条件（精确阈值） | 含义与提示 |
| --- | --- | --- |
| `flat` | 连续 **4 章**实际张力 `max - min <= 10`，且这 4 章中没有任何一章的 `function` 为 `turn`、`reveal`、`payoff` 或 `breather` | 连续 4 章张力变化过小且缺乏结构性转折、回报或明确喘息 |
| `sustained_pressure` | 连续 **4 章**实际张力全部 `>= 80`，且这 4 章中没有任何一章的 `function` 为 `breather` 或 `aftermath` | 连续 4 章持续高压无释放节点，读者容易审美疲劳 |
| `late_payoff` | 连续 **5 章**中没有任何一章的 `function` 为 `turn`、`reveal` 或 `payoff` | 连续 5 章无转折、揭示或兑现，回报过晚易掉追读 |
| `weak_climax` | 某章 `function === "climax"`，且该章 `tension < 85` **同时** `tension < 前 4 章最高张力 + 10` | 高潮章强度未明显高于此前常规节点 |
| `deviation`（单章） | 与目标曲线同章相比 `\|actual.tension - target.tension\| >= 25` | 单章实际张力与目标曲线偏差达到 25 |
| `deviation`（连续） | 连续两章与目标曲线相比均满足 `\|actual.tension - target.tension\| >= 15` | 连续两章实际张力与目标曲线偏差达到 15 |

完整模式可随时运行独立诊断：

```bash
# Obsidian（默认）
node <skill_dir>/scripts/novel_cli.mjs diagnose-tension <novel-dir>/.ani-novel/volume-001-tension-actual.yaml --target <novel-dir>/.ani-novel/volume-001-tension.yaml

# Standard
node <skill_dir>/scripts/novel_cli.mjs diagnose-tension <novel-dir>/workspace/analysis/volume-001-tension-actual.yaml --target <novel-dir>/volumes/volume-001-tension.yaml
```

## 七、跨卷推进与全书完结

当本卷写完准备开启下一卷，或全书收官归档时：

```bash
# 推进到下一卷（自动清空旧卷 confirmedPlan，需重新确认新卷计划与曲线）
node <skill_dir>/scripts/novel_cli.mjs advance-volume <novel-dir> [--volume N]

# 标记作品完结（completed 状态会拦截新的 commit-chapter，返回 NOVEL_COMPLETED）
node <skill_dir>/scripts/novel_cli.mjs set-phase <novel-dir> --phase completed
```

### 整卷全自动（auto-volume）

当作者希望一次性自动跑完**当前卷**，且本卷计划与张力曲线已由作者确认（`sync-hashes --confirm-plan`）后，按 [11-auto-volume.md](./11-auto-volume.md) 执行状态机：`auto-volume preflight → start --confirm → 循环 next（write/repair → submit，节点 review）→ close`。

- 每章仍走 `commit-chapter` 全部门禁 + 番茄上传版生成 + `audit-upload`；每满 10 章与卷末要求只读节点复审（证据核验，局部问题按 `fix_review` 自动修复后重审，结构性问题或超限停交作者）。
- `close` 写出 `04_资料与审查/reviews/volume-N-auto-run.md` 后停在 `awaiting_author`；**不会自动 `advance-volume`、不会自动 `set-phase completed`**，卷末必须作者抽检确认。
- 运行期间卷计划/曲线发生变化会立即 `PLAN_CHANGED` 停机；`scope: short` 不支持。
