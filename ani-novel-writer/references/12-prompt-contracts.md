# 12 · Prompt 合同、上下文预算、诊断修复与草稿清洗

> 适用：Writer / Critic / Verifier / Repair 的提示词构建、`assemble-context` 预算裁剪、`check-style`/`check-overlap`/`audit-upload` 的 `repairInstructions`、`clean-draft` 模型输出清洗。
>
> **单一事实源**：实际提示词由 `scripts/lib/prompt-contracts.mjs` 生成；字数/破折号/平台阈值来自 `scripts/lib/platform-rules.mjs`，去 AI 味词表与预算来自 `scripts/lib/prose-style.mjs`，上下文预算来自 `scripts/lib/novel-store.mjs` 的 `CONTEXT_BUDGET_DEFAULTS`。本文件是合同说明；若与代码不一致，以代码常量为准并同步更新本文件。

## 一、命令入口

```bash
# 1) 上下文（带预算）：返回九层上下文 + layers.rollingMemory / nextRoadmap + budget 报告
node <skill_dir>/scripts/novel_cli.mjs assemble-context <novel-dir> \
  [--chapter N] [--role writer|critic] [--brief "..."] [--budget-chars 32000] [--final] [--out context.json]

# 2) 生成可直接交给宿主的完整提示词（默认 JSON；--out 写为 Markdown 纯文本）
node <skill_dir>/scripts/novel_cli.mjs build-prompt <novel-dir> \
  --role writer --task write_chapter|repair|expand|trim \
  --chapter N [--brief "..."] [--draft draft.md] [--repairs repair-instructions.json] [--out prompt.md]

node <skill_dir>/scripts/novel_cli.mjs build-prompt <novel-dir> \
  --role critic --task critic --chapter N --draft draft.md [--preflight preflight.json] [--out critic-prompt.md]

node <skill_dir>/scripts/novel_cli.mjs build-prompt <novel-dir> \
  --role verifier --task verify --chapter N --draft draft.md --issues issues.json [--out verifier-prompt.md]

# 3) 清洗模型草稿（可选；commit-chapter 也会自动调用同一清洗器）
node <skill_dir>/scripts/novel_cli.mjs clean-draft <draft-file> [--out clean-draft.md]

# 4) 诊断 → 修复指令
node <skill_dir>/scripts/novel_cli.mjs check-style <draft> --novel <novel-dir> --chapter N
node <skill_dir>/scripts/novel_cli.mjs check-overlap <candidate> --against 3
node <skill_dir>/scripts/novel_cli.mjs audit-upload <novel-dir>
```

- `build-prompt` 的 `role` 只接受 `writer|critic|verifier`；Writer 的 `task` 为 `write_chapter`（默认；短篇可 `short_write`）、`repair`、`expand`、`trim`；Critic 只接受 `critic`；Verifier 只接受 `verify`。
- `--out` 输出的是**纯提示词文本**（不是 JSON 外壳），可直接粘贴给任意模型或作为 `agy -p` 的输入文件；不传 `--out` 时返回 JSON（含 `promptVersion/chapter/charCount/prompt/totalChars/budget`）。
- `--repairs` 传入 `check-style` 的 `repairInstructions` 数组（或其 JSON 文件）；`--issues` 传入 Critic 的 `issues` 数组（或包含 issues 的对象）。

## 二、`assemble-context` 上下文预算（P0）

`assembleChapterContext()` 的默认预算（可用 `options.budget` 或 CLI `--budget-chars` 覆盖字符总量）：

| 项目 | 默认 | 行为 |
| --- | --- | --- |
| `maxChars` | 32000（JSON 序列化字符，软预算） | 返回 `budget.overBudget`；不静默删事实；超预算时先用 `trimmed/dropped` 定位 |
| `rollingMemoryChars` | 1500 | 滚动前情摘要上限 |
| `rollingMemoryEarliest` / `rollingMemoryRecent` | 2 / 10 | 保留最早 2 条 + 最近 10 条章节 frontmatter `summary`；缺摘要的章不编造 |
| `previousTailChars` / `previousFullIfShortChars` | 2600 / 5000 | 上一章 ≤5000 字保留全文；否则只保留结尾约 2600 字作承接锚点 |
| `maxCharacters` / `maxCharacterChars` | 10 / 9000 | 人物卡总量 ≤9000 字时全带；超过则按“主角/核心标签 + 本章章节卡/上一章结尾/路标/伏笔命中”排序，取 ≤10 人且总量 ≤9000 字 |
| `maxThreads` / `maxThreadsFinale` | 10 / 16 | 未回收伏笔普通章最多 10 条；`--final` 时 16 条 |
| `maxBlueprintChars` / `maxWorldChars` | 6000 / 4000 | 总纲/世界观超长时保留首尾锚点，中间标注“上下文预算省略”；完整文件以磁盘为准 |
| `ledgerTailItems` | 20 | `ledger.timeline` / `ledger.continuity` 只带最近 20 条；`worldRules/characters/decisions` 完整 |
| `nextRoadmapChapters` / `nextRoadmapEachChars` | 2 / 220 | 下一至两章章节卡压成只读路标（只定钩子/伏笔方向，禁止提前写完） |
| `maxPreferences` | 12 | 最近作者偏好条数 |

**重要语义**

- 所有章节摘要/正文/账本都只取 `< N` 的已提交内容；`nextRoadmap` 是唯一允许的“未来信息”，且只有章节卡摘要，不得把未来事件写进当前章正文。
- `previousChapter.content` 在超长时是**尾部锚点**，并带 `truncated: true`、`originalChars`；提示词/Writer 不应把截断当作情节缺失。
- `layers.rollingMemory = { entries:[{chapter,title,summary}], totalSummarizedChapters, omittedCount, text }`；`layers.nextRoadmap = { chapters:[{chapter,summary}], text }`。
- `layers.ledger.unresolvedThreads` 每项除账本原字段外附带 `urgency`（已逾期/回收期内/即将到期/已排期/未排期）；支持可选 `dueFrom/dueTo`。无到期字段的旧账本仍可用。
- 返回值包含 `budget: { maxChars, totalChars, overBudget, trimmed[], dropped[], sections{...} }`；`trimmed/dropped` 记录裁剪原因与数量，便于排查“为什么某个角色/伏笔没进来”。`overBudget=true` 时应调高 `--budget-chars` 或精简历史台账，而不是忽略报告。

## 三、Prompt 合同（`buildPromptContract`，当前 `PROMPT_CONTRACT_VERSION = "1.0.0"`）

### 3.1 通用结构

1. **身份与唯一任务**（Writer 只写第 N 章；Critic/Verifier 只读验收/复核）。
2. **项目硬约束**：由 state 与 `platform-rules.mjs` / `prose-style.mjs` 动态生成——字数目标/硬区间、破折号、高敏词 0、AI 套话 0、禁用句式 0、弱模板词预算、比喻密度、段落、专名复读、结尾钩子、限制视角/防复演；职场题材自动附加职场专项。
3. **上下文**：brief（最高优先级）、章节卡、张力窗口、下一章只读路标、滚动前情记忆、上一章承接锚点、总纲/世界观（预算裁剪后）、本章人物卡、连续性台账（稳定事实）、已批准机制迁移约束、近期作者偏好。
4. **方法**：Writer 要求先在内部列 3–5 个场景节拍（绝不写入正文）、直接入局、展示而非告知、对白有目的、至少一项不可撤回推进、只写本章。
5. **输出合同**：只输出正文（首行 `## 第N章 <短标题>`，空行后纯净正文），不输出 frontmatter/摘要/节拍/自检/字数统计/解释/英文思考/`<think>`/Markdown 粗体等。

### 3.2 Writer（`--role writer --task write_chapter`）

由 `buildPromptContract({role:'writer', task:'write_chapter', ...})` 生成；模板在 `scripts/lib/prompt-contracts.mjs` 的 `writerPrompt()`。重点：

- 章节卡是唯一职责来源；brief 与预存章节卡可变细节冲突时以 brief 为准，但不得违背账本/世界硬规则/作者保护（见 04 第二节）。
- 重大转折（主要角色死亡、核心 CP 确立/反转、结局走向）若章节卡与 brief 未明确授权，先停下给 2–3 个方向；不得擅自决定。
- 不把计划、猜测、梦境、角色谎言写成已发生事实；不写“第X章/上一章/细纲/大纲/前文”等元文本字眼。
- 写完即停，绝不续写下一章；不把下一章路标中的事件提前写完。

### 3.3 Critic（`--role critic --task critic --draft draft.md`）

模板 `criticPrompt()` 固定包含：

- **只读、无聊天历史**；不写正文、不改文件。
- **放行优先**：无真实硬伤直接 `accepted`；不为了显得严格而硬找毛病；`repair` 仅限保留既定事件结果的局部修订；`replan` 仅限结构性冲突。
- **只列可逐字定位的原文证据**；每条 issue 建议字段：`severity(critical|high|medium|low)`、`category`、`quote`（草稿短摘录）、`problem`、`fixDirection`。
- 输出一个 JSON 对象，字段遵循 `07-file-contracts-and-schemas.md` 的 Critic JSON 合同：`verdict/summary/issues/continuityDelta/newCharacterProfiles/actualTension`。
- 可选 `--preflight` 可传入 `check-overlap`/`check-style` 结果文本或 JSON；硬门禁结果 Critic 不得撤销。
- 无草稿时提示词会明确“不得凭空 accepted”。

### 3.4 Verifier（`--role verifier --task verify --draft draft.md --issues issues.json`）

模板 `verifierPrompt()` 对应二审复核合同（P1 完整状态机接入前的提示词层基础）：

- 只读、无聊天历史；对照真实原文与权威上下文逐条核验初审 issues；
- 每个 issue id 必须输出 `verdict: confirmed|dismissed`、`reason`（≤80 字）、`minimalFix`（confirmed 时的最小局部改法，≤100 字；dismissed 留空）；
- 只输出 JSON 数组；不重写章节；对已达标且证据不足的条目直接 dismissed。
- 覆盖率与“未单列条目保守处理”的编排规则见 P1 规划；在未接入自动二审前，由调用方/作者读取该 JSON 决定是否进入 repair。

### 3.5 Repair / Expand / Trim（`--role writer --task repair|expand|trim`）

共同输入：`--draft` 原文；`--repairs` 或 `--issues` 问题清单；`assemble-context` 上下文。

- **repair（定向微修）**：只处理清单点名句子；保留既定事件因果、人物/称呼、设定/知情边界、对白信息、章尾钩子；未点名段落尽量保留原句与原语感；字数目标 2000–2500（硬区间 1800–2500），不整章重写。
- **expand（低字数补写）**：原文约 X 字时，提示词自动给出“补写约 targetMin-X 至 targetMax-X 字”，要求紧接最后一句无缝补写、不重复已有内容、不重写已有段落、不写下一章，最终落在 2000–2500 字（硬上限 2500）。
- **trim（高字数精简）**：收紧到 2000–2500 字；删重复情绪渲染、废话副词、解释性旁白与多余景物；不删核心事件、关键台词、打脸反转、伏笔物证与章尾钩子；保留口语与长短句。
- 三者输出均为完整章节草稿（保留 `## 第N章 <短标题>` 首行），不输出修改说明或自检。

## 四、`repairInstructions`（确定性诊断投影）

`analyzeProseStyle()` 返回值新增：

- `repairInstructions[]`：每项 `{id, severity, rule, quote, problem, fixDirection, ...}`；按 `high → medium → low` 排序；`id` 依次 `R1...`。
- `repairSummary: {total, high, medium, low}`。
- **不改变** 原有 `warnings/advisories/passed` 语义；`passed` 仍由原 warnings 决定（字数另行由 `commit-chapter`/`audit-upload` 判定）。

覆盖的指令来源：

- 硬告警：AI 套话、高敏词、弱模板词超预算、禁用句式、比喻超密度、结尾哲理句、破折号、非终章大结局标记、专名复读、逗号处硬换行、段落 >150 字、职场对话占比不足；
- 软建议：注水对话标签、段落偏长（>130 字）、碎片单行、职场短叙述段、疑似假大结局、职场开篇前 300 字无冲突信号；
- 字数：`too_short`（high，`repairTask:"expand"`）、`below_target`（medium，`repairTask:"expand"`）、`too_long`（high，`repairTask:"trim"`）。

此外：

- `check-overlap` 的失败详情 `details.repairInstructions` 包含防复演指令；
- `commit-chapter` 在 `CHAPTER_STYLE_REJECTED`、`CHAPTER_LENGTH_OUT_OF_RANGE`、`CHAPTER_OVERLAP_EXCEEDED` 的 `details` 中原样附带 `repairInstructions`/`repairSummary`；
- `audit-upload` 顶层返回 `repairInstructions`/`repairSummary`（把逐章 style 指令与文件/标题/目录/上传结构问题合并）；
- `auto-volume submit` 捕获可修复失败后，把指令写入运行记录的 `lastRepairInstructions`，`auto-volume next` 在 `action:"repair"` 时返回该字段并把可读行并入 `lastIssues`；仍保持原有 `maxRepair` 次数/状态机门禁。

## 五、`clean-draft`（模型输出清洗）

`scripts/lib/draft-cleaning.mjs` 的 `cleanDraft(raw)` 采用保守规则：

1. 剥掉整段外层 Markdown 代码围栏（```markdown ... ```）；
2. 移除 `<think>/<thinking>/<thought>` 块与开头到 `</think>` 的残留；
3. 移除“好的，以下是修改后的正文：”等前导（仅当移除后仍保留 ≥300 非空白字符或 ≥60% 原文）；
4. 移除结尾自检/修改说明/字数统计块、`（本章完）/（全章完）/（未完待续）` 标记与尾部分隔线；
5. 移除泄露的检查清单行与正文内 Markdown 粗体 `**...**`、独立 `---` 分隔线；保留合法 frontmatter 与 `## 第N章` 标题；
6. 安全兜底：原文 ≥300 非空白字时，若清洗后少于 `max(300, floor(原文×0.65))`，**放弃清洗并保留原稿**，返回 `skipped:true` 与原因。

返回 `{cleaned, originalChars, cleanedChars, removedChars, skipped, changes[]}`。`commit-chapter` 会在读取草稿后自动调用同一清洗器（并在返回值 `draftCleaning` 披露），然后再做防复演与红线门禁；被清洗掉的内容不会进入稳定正文。清洗只去元信息，不替代 Writer 写作、Critic 验收或任何门禁。

## 六、变更维护

- 改阈值只改 `platform-rules.mjs`（并 bump `PLATFORM_RULES_VERSION`）；改词表/预算只改 `prose-style.mjs`；提示词会自动跟随，无需在模板里复制阈值。
- 改 `prompt-contracts.mjs` 的结构/合同须同步更新本文件并 bump `PROMPT_CONTRACT_VERSION`。
- 改 `CONTEXT_BUDGET_DEFAULTS` 须同步更新本文件第二节与 04 第二节的预算说明。
