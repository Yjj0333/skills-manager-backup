# 12 · Prompt 合同、上下文预算、诊断修复与草稿清洗

> 适用：Writer / Critic / Verifier / Repair 的提示词构建、`assemble-context` 预算裁剪、`check-style`/`check-overlap`/`audit-upload` 的 `repairInstructions`、`clean-draft` 模型输出清洗。
>
> **单一事实源**：实际提示词由 `scripts/lib/prompt-contracts.mjs` 生成；字数/破折号/平台阈值来自 `scripts/lib/platform-rules.mjs`，去 AI 味词表与预算来自 `scripts/lib/prose-style.mjs`，上下文预算来自 `scripts/lib/novel-store.mjs` 的 `CONTEXT_BUDGET_DEFAULTS`。本文件是合同说明；若与代码不一致，以代码常量为准并同步更新本文件。

## 一、命令入口

```bash
# 1) 上下文（带预算）：返回九层上下文 + layers.rollingMemory / nextRoadmap + budget 报告
node <skill_dir>/scripts/novel_cli.mjs assemble-context <novel-dir> \
  [--chapter N] [--role writer|critic] [--brief "..."] [--budget-chars 15000] [--full] [--pretty] [--final] [--out context.json]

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

# 4) Critic → Verifier 有限二审合并（非 auto-volume 时可单独使用）
node <skill_dir>/scripts/novel_cli.mjs apply-verifier <novel-dir> \
  --critic critic.json --verifier verifier.json [--out merged-critic.json]

# 5) 黄金三章过签/留存诊断提示词（只读，不直接改稿）
node <skill_dir>/scripts/novel_cli.mjs golden3-audit <novel-dir> \
  [--chapters 1,2,3] [--brief "..."] [--synopsis "..."] [--out golden3-prompt.md]

# 6) 诊断 → 修复指令
node <skill_dir>/scripts/novel_cli.mjs check-style <draft> --novel <novel-dir> --chapter N
node <skill_dir>/scripts/novel_cli.mjs read-dialogue <draft> --paragraph N [--speech K]
node <skill_dir>/scripts/novel_cli.mjs check-overlap <candidate> --against 3
node <skill_dir>/scripts/novel_cli.mjs audit-upload <novel-dir>

# 7) P2：草稿快照 / 文风母本 / 可选双稿抽卡
node <skill_dir>/scripts/novel_cli.mjs snapshot-draft <novel-dir> --chapter N --draft <path> [--reason "..."] [--failure-code CODE] [--source external-polish] [--keep 10]
node <skill_dir>/scripts/novel_cli.mjs list-drafts <novel-dir> [--chapter N]
node <skill_dir>/scripts/novel_cli.mjs show-draft <novel-dir> --chapter N [--attempt K]
node <skill_dir>/scripts/novel_cli.mjs style-sample <novel-dir> [--set "<样章>" | --file <path> | --clear]
node <skill_dir>/scripts/novel_cli.mjs gacha-prompt <novel-dir> --chapter N --focus opening|beats [--brief "..."] [--out-dir <dir>]
```

- `build-prompt` 的 `role` 只接受 `writer|critic|verifier`；Writer 的 `task` 为 `write_chapter`（默认；短篇可 `short_write`）、`repair`、`expand`、`trim`；Critic 只接受 `critic`；Verifier 只接受 `verify`。
- `--out` 输出的是**纯提示词文本**（不是 JSON 外壳），可直接粘贴给任意模型或作为 `agy -p` 的输入文件；不传 `--out` 时返回 JSON（含 `promptVersion/chapter/charCount/prompt/totalChars/budget`）。
- `--repairs` 传入 `check-style` 的 `repairInstructions` 数组（或其 JSON 文件）；`--issues` 传入 Critic 的 `issues` 数组（或包含 issues 的对象）。

## 二、`assemble-context` 上下文预算（P0）

`assembleChapterContext()` 的默认预算（可用 `options.budget` 或 CLI `--budget-chars` 覆盖字符总量；传 `--full` 恢复宽预算，`assemble-context` / `build-prompt` 默认紧凑 JSON 输出，传 `--pretty` 美化）：

| 项目 | 默认 | 行为 |
| --- | --- | --- |
| `maxChars` | 15000（JSON 序列化字符，软预算；`--full` 32000） | 返回 `budget.overBudget`；不静默删事实；超预算时先用 `trimmed/dropped` 定位 |
| `rollingMemoryChars` | 900（`--full` 1500） | 滚动前情摘要上限 |
| `rollingMemoryEarliest` / `rollingMemoryRecent` | 2 / 6（`--full` 2 / 10） | 保留最早 2 条 + 最近 6 条章节 frontmatter `summary`；缺摘要的章不编造 |
| `previousTailChars` / `previousFullIfShortChars` | 1100 / 1400（`--full` 2600 / 5000） | 上一章 ≤1400 字保留全文；否则只保留结尾约 1100 字作承接锚点 |
| `maxCharacters` / `maxCharacterChars` | 4 / 3500（`--full` 10 / 9000） | 按“章节卡/brief 命中 → 上一章出场 → 主角/核心标签”排序，取 ≤4 人且总量 ≤3500 字；已载入全卡的角色在 `ledger.characters` 去重静态字段 |
| `maxThreads` / `maxThreadsFinale` | 6 / 12（`--full` 10 / 16） | 未回收伏笔普通章最多 6 条；`--final` 时 12 条；不重复输出 `openThreads` |
| `maxBlueprintChars` / `maxWorldChars` | 900 / 800（`--full` 6000 / 4000） | 总纲/世界观超长时保留首尾锚点，中间标注“上下文预算省略”；完整文件以磁盘为准 |
| `ledgerTailItems` | 4（`--full` 20） | `ledger.timeline` / `ledger.continuity` / `ledger.worldFacts` 只带最近 4 条；`ledger.characters` 知识/物品/能力/关系各截尾 3/4/3/3 条；`worldRules/decisions` 完整 |
| `nextRoadmapChapters` / `nextRoadmapEachChars` | 1 / 150（`--full` 2 / 220） | 下一章章节卡压成只读路标（只定钩子/伏笔方向，禁止提前写完） |
| `maxPreferences` | 8（`--full` 12） | 最近作者偏好条数 |

**批次增量模式**：`auto-volume next --with-context --delta` 在静态内容哈希匹配时省略静态层；首次无基线或静态设定变更时自动回退完整瘦身上下文（`--full` 始终优先）。常规 `next --with-context` 建立基线，`resume` 和通过的 `review` 会清空基线。

**重要语义**

- 所有章节摘要/正文/账本都只取 `< N` 的已提交内容；`nextRoadmap` 是唯一允许的“未来信息”，且只有章节卡摘要，不得把未来事件写进当前章正文。
- `previousChapter.content` 在超长时是**尾部锚点**，并带 `truncated: true`、`originalChars`；提示词/Writer 不应把截断当作情节缺失。
- `layers.rollingMemory = { entries:[{chapter,title,summary}], totalSummarizedChapters, omittedCount, text }`；`layers.nextRoadmap = { chapters:[{chapter,summary}], text }`。
- `layers.ledger.unresolvedThreads` 每项除账本原字段外附带 `urgency`（已逾期/回收期内/即将到期/已排期/未排期）；支持可选 `dueFrom/dueTo`。无到期字段的旧账本仍可用。
- 返回值包含 `budget: { maxChars, totalChars, overBudget, trimmed[], dropped[], sections{...} }`；`trimmed/dropped` 记录裁剪原因与数量，便于排查“为什么某个角色/伏笔没进来”。`overBudget=true` 时应调高 `--budget-chars` 或精简历史台账，而不是忽略报告。

- `layers.memeHint` 仅在 Writer 写到本书已选的下一章时出现。只含不超过 120 字的原创用法，计入 `budget.sections.memeHintChars` 和动态层，增量上下文不省略。无选择不注入，损坏记录跳过并记入 `budget.dropped`。
- 整卷 `write` 有手选就沿用，没有才从本地择优。`layers.autoMemeHints` 只含候选 ID、分数、角度、方式及改编动作，长度计入 `budget.sections.autoMemeHintsChars`。同一章重复取上下文或恢复时，条件不变就复用原决定。原帖、来源角色和链接不进提示词。`repair`、Critic、Verifier 和定向微修都不附新的笑点提示。

## 三、Prompt 合同（`buildPromptContract`，当前 `PROMPT_CONTRACT_VERSION = "1.4.0"`）

### 3.1 通用结构

1. **身份与唯一任务**（Writer 只写第 N 章；Critic/Verifier 只读验收/复核）。
2. **项目硬约束**：由 state 与 `platform-rules.mjs` / `prose-style.mjs` 动态生成——字数目标/硬区间、破折号、严格高敏词全文 0、剧情口角词仅对白内每章 ≤2 处、AI 套话 0、禁用句式 0、弱模板词预算、比喻密度、对话轮数与裸对白连续段、同段多对话与换人换段、单人发言长度、短标题 4–10 字硬上限 12、段落、专名复读、结尾钩子、称呼与关系温度连续性、限制视角/防复演；职场题材自动附加职场专项。默认硬规则：一句完整的动作或对话单独成段；对话前后的动作描写不超过 1 句；段落之间空一行；关键反转、打脸台词必须单独成段，放在段首；换人说话必换行，不同角色台词不得挤在同一自然段，同一人简短动作/神态可与该人台词同段；常规段 15–45 字（1–3 排），46–75 字（4–5 排）每章最多 2–3 处（硬上限 3 处），单段硬上限 75 字（5 排）。
3. **上下文**：brief（最高优先级）、章节卡、张力窗口、下一章只读路标、滚动前情记忆、上一章承接锚点、总纲/世界观（预算裁剪后）、本章人物卡、连续性台账（稳定事实）、已批准机制迁移约束、近期作者偏好。
4. **方法**：Writer 要求先在内部列 3–5 个场景节拍（绝不写入正文）、直接入局、展示而非告知、对白有目的、至少一项不可撤回推进、只写本章。
5. **输出合同**：只输出正文（首行 `## 第N章 <短标题>`，空行后纯净正文），不输出 frontmatter/摘要/节拍/自检/字数统计/解释/英文思考/`<think>`/Markdown 粗体等。

### 3.2 Writer（`--role writer --task write_chapter`）

由 `buildPromptContract({role:'writer', task:'write_chapter', ...})` 生成；模板在 `scripts/lib/prompt-contracts.mjs` 的 `writerPrompt()`。重点：

- **对白归属与指代清晰**按 04 对所有题材生效，不依赖规则卡。写章、短篇和候选开篇共享同一要求。先分清谁对谁说，再精简专名和标签。回忆接回当下，转述保留清楚的视角。正常短对答和刻意匿名无需逐句点名。
- 章节卡是唯一职责来源；brief 与预存章节卡可变细节冲突时以 brief 为准，但不得违背账本/世界硬规则/作者保护（见 04 第二节）。
- 重大转折（主要角色死亡、核心 CP 确立/反转、结局走向）若章节卡与 brief 未明确授权，先停下给 2–3 个方向；不得擅自决定。
- 不把计划、猜测、梦境、角色谎言写成已发生事实；不写“第X章/上一章/细纲/大纲/前文”等元文本字眼。
- 写完即停，绝不续写下一章；不把下一章路标中的事件提前写完。

### 3.3 Critic（`--role critic --task critic --draft draft.md`）

模板 `criticPrompt()` 固定包含：

- **只读、无聊天历史**；不写正文、不改文件。
- **放行优先**：无真实硬伤直接 `accepted`；不为了显得严格而硬找毛病；`repair` 仅限保留既定事件结果的局部修订；`replan` 仅限结构性冲突。
- **对白归属**　先逐句盲读，再核对机检提示。辨清说者、听者、转述来源、同姓称呼、代词、动作与声音归属。确会误认或须靠后文反推时判 `repair`，在 `issues[]` 用 `category: "dialogue_attribution"`，引最早误读处，说明可能混淆的双方和最小修法。二审独立判断，保留自然对答和发言方可辨的匿名悬念。
- **只列可逐字定位的原文证据**；每条 issue 建议字段：`severity(critical|high|medium|low)`、`category`、`quote`（草稿短摘录）、`problem`、`fixDirection`。
- 输出一个 JSON 对象，字段遵循 `07-file-contracts-and-schemas.md` 的 Critic JSON 合同：`verdict/summary/issues/continuityDelta/newCharacterProfiles/actualTension`。`continuityDelta` 只写净变化，子字段可省略，禁止复制静态人物设定和旧物品清单。
- `--preflight` 可传 `check-style`、`check-overlap` 或 `auto-volume precheck` 的文本或 JSON。Critic 不得撤销硬门禁。`check-style` 的 `dialogueAttributionHints[]` 在自动预检位于 `style` 下。每项含 `kind`、`fromParagraphIndex`、`paragraphIndex`、`quote` 和 `reason`，只供定位，列入 `advisories`，不生成机检修复指令，不改变 `passed`。
- 疑处用只读命令 `read-dialogue`，无需工程。N 是去掉 frontmatter 和章名后的非空正文段号，K 是段内真实发言序号，均从 1 计，K 默认 1。`prefix` 只含正文开头至指定发言的闭引号，另有段号、发言序号和 `quote`。不附后文、人物卡或机检理由。排除单纯因截断紧随引号的同句说话标签造成的误读。段内找不到对应发言会报 `DIALOGUE_NOT_FOUND`，不据此判错。无提示也要读全文。
- 无草稿时提示词会明确“不得凭空 accepted”。

### 3.4 Verifier 与有限二审（P1 已接入）

模板 `verifierPrompt()`：

- 只读、无聊天历史；对照真实原文与权威上下文逐条核验初审 issues；
- 每个 issue id 必须输出 `verdict: confirmed|dismissed`、`reason`（≤80 字）、`minimalFix`（confirmed 时的最小局部改法，≤100 字；dismissed 留空）；
- 只输出 JSON 数组；不重写章节；对已达标且证据不足的条目直接 dismissed。Critic 输出模板现在要求每条 issue 带唯一 id（如 `I1`）。

**`applyVerifierToCritic(review, verifier)` / `apply-verifier` 合并规则**（`scripts/lib/verifier.mjs`）：

1. 无 issues（如 Critic 直接 accepted 且无问题）→ no-op，不要求 Verifier。
2. 覆盖率门禁：`matched >= ceil(50% × issues 总数)` **且所有 critical/high issue 都必须被明确裁决**；不满足抛 `VERIFIER_COVERAGE_INSUFFICIENT`，不能借自动流程修掉未核验的高风险问题。
3. 每个 issue：`confirmed` 保留并写入 `verifyStatus/verifyReason`，若 Verifier 给了 `minimalFix` 则覆盖 `fixDirection`；`dismissed` 记入 `summary.dismissedDetails` 并从 `issues` 移除；未单列的 **非 high/critical** 条目保守按 confirmed 处理（`missingDefaultConfirmed`），不会静默放行。
4. 裁决：
   - 原 Critic 非 accepted，且**所有** issues 都被 dismissed、且 Critic 已提供 `continuityDelta` 与 `actualTension` → `verdict` 覆盖为 `accepted`（`summary.overrideReason` 说明）；缺少这些 commit 必需字段则保留原裁决，避免用二审把不完整 JSON 硬塞进提交。
   - Critic 原判 accepted，但 Verifier 确认了 critical/high → 降级为 `repair`（critical → `replan`）。
   - 其余情况保留原裁决，仅把 confirmed issues 交给修复。
5. 合并结果保留 `verification:{originalVerdict, finalVerdict, confirmed[], dismissed[], overrideReason}` 与 `summary` 覆盖率/明细，供作者抽检和回归。

**auto-volume 接入**：

- `auto-volume start <novel-dir> --volume N --confirm --verify-high` 启用有限二审策略（`policy.verifyHigh=true`）。
- `auto-volume submit ... --verify <verifier.json>`：若提供 `--verify`，无论策略是否开启都会合并；若启用了 `--verify-high`，且 Critic 非 accepted 或列出 critical/high issues、但未提供 `--verify`，抛 `VERIFIER_REQUIRED`，**不消耗重写次数**，由主智能体切换到独立 Verifier 轮次，完成复核后重新提交。
- 合并结果写入 `.ani-novel/autorun/merged-critic-chNNN.json`，`commit-chapter` 读取的是合并后的 verdict（所以全部 dismissed 的误报可被 `accepted` 提交，confirmed high 会阻止提交）；成功后章记录/返回值新增 `verification` 摘要，`repairs` 计数不增加。
- 非 auto-volume 手动流程：用 `build-prompt --role critic --draft ... --issues ...` 或已有 critic JSON → `build-prompt --role verifier --draft ... --issues ...` 生成 Verifier 提示词 → `apply-verifier ... --out merged-critic.json` → 再用合并结果走人工修复/验收。二审只筛误报与确认高风险，不替代作者抽检。

### 3.5 Repair / Expand / Trim（`--role writer --task repair|expand|trim`）

共同输入：`--draft` 原文；`--repairs` 或 `--issues` 问题清单；`assemble-context` 上下文。

修稿、扩写、精简、去 AI 味均保留必要的说话人提示。把审稿确认的 `dialogue_attribution` 条目纳入 `--repairs`，保留 `quote/problem/fixDirection`。自动写卷时合看 `lastIssues` 和 `lastRepairInstructions`，同一项只修一次。只改最早误读处或紧前一段，修后从上一轮到下一次接话逐句盲读，再预检和独立验收。

- **repair（定向微修）**：只处理清单点名句子；保留既定事件因果、人物/称呼、设定/知情边界、对白信息、章尾钩子；未点名段落尽量保留原句与原语感；字数目标 2000–2500（硬区间 1800–2500），不整章重写。
- **expand（低字数补写）**：原文约 X 字时，提示词自动给出“补写约 targetMin-X 至 targetMax-X 字”，要求紧接最后一句无缝补写、不重复已有内容、不重写已有段落、不写下一章，最终落在 2000–2500 字（硬上限 2500）。
- **trim（高字数精简）**：收紧到 2000–2500 字；删重复情绪渲染、废话副词、解释性旁白与多余景物；不删核心事件、关键台词、打脸反转、伏笔物证与章尾钩子；保留口语与长短句。
- 三者输出均为完整章节草稿（保留 `## 第N章 <短标题>` 首行），不输出修改说明或自检。

### 3.6 黄金三章诊断（`golden3-audit`）

仅生成提示词或诊断部分章节不算完成。实际读完第 1–3 章后才登记 `scope: golden3`、`from: 1`、`to: 3`，以有无真实阻断问题为准。改稿后仍由本阶段重做诊断。整卷全自动运行期间不额外派黄金三章子智能体。

**手动审查落盘合同**（不用于 `auto-volume review`）。只读审查者返回结果，主智能体核验证据后才把最终报告写到本书 `04_资料与审查/reviews/`（Standard 为 `workspace/reviews/`）。新建 `review-<id>.md`，保留历史文件。文件从 YAML frontmatter 开始，分隔线后附非空报告正文。尖括号替换成实际值。

```yaml
---
scope: <scope>
volume: <当前卷号>
from: <起始章>
to: <结束章>
passed: false
chapterHashes:
  1: "<第1章完整文件的SHA256>"
  2: "<第2章完整文件的SHA256>"
  3: "<第3章完整文件的SHA256>"
reviewedAt: "<完成时的UTC ISO 8601时间>"
---
```

只列本次范围的章号，每章一项，不漏章。按实际 UTF-8 正文文件全文计算 SHA-256（含 frontmatter、标题与末尾换行，64 位小写十六进制）。用 `status` 排除外部改动与缺失，未改变的已追踪章节可直接引用 `novel-state.yaml` 中对应 `files[路径].sha256`。有变化先重新读取、核对，禁止拿旧哈希标记新正文。

阻断用布尔值 `passed: false`，交 `ani-novel-draft` 提出最小改稿，经作者确认后定向修复。无阻断用 `passed: true`。同一卷、类型、范围取最新 reviewedAt，同刻按文件名字典序取最后一份。旧格式静默跳过，正文有改动须复审原范围，不得用改写报告结论代替复审。

`buildGoldenThreeAuditPrompt()` + `cmdGolden3Audit()`：

- 读取第 1–3 章已提交正文（可用 `--chapters 1,2,3` 指定；每章送审节选上限 5000 字符，超出标注截断）；附书名、频道/模式/题材、brief、简介/卖点、总纲/世界设定预览；
- 同时运行确定性体检（`analyzeProseStyle`），把每章字数、破折号、对话占比、字数状态与最多 16 条 `repairInstructions` 作为“辅助指令”送入；明确要求不得用统计代替阅读结论；
- 固定输出 5 块 Markdown：S/A/B/C 综合评级 + 前三章留存率预估 + 一句话总判；开篇 300 字与核心钩子检验；3 个真实读者弃书卡点（定位章/段/引文）；3 条“改哪里+怎么改+预期效果”的拉升留存方案（至少 1 条 ≤150 字可直接替换的开篇/钩子示范稿）；前三章人物/性别/设定一致性与合规自查；
- **执行角色建议（防作者滤镜）**：黄金三章决定番茄过签与首轮留存，具备子智能体能力时，**优先将 `golden3-audit` 生成的提示词交给无聊天记忆的独立只读子智能体执行盲审**；单智能体环境再切换冷眼责编视角。
- **放行优先**：达 S/A 且无真实硬伤时直接写“✅ 前三章已达过签标准，可直接进入后续写作，无需反复回炉”，最多 0–1 条锦上添花；只读输出报告，不直接改稿；
- 作者选定诊断条目后，把选中的原文/条目保存为文本或 JSON，通过 `build-prompt <novel-dir> --role writer --task repair --chapter N --draft <该章原稿> --repairs <selected-diagnosis>` 生成“按诊断微创精修”提示词；改后再走 `check-style` + 独立 Critic。

## 四、伏笔到期窗口与 `worldFacts`（P1）

- `ledger.openThreads[]` 新增可选 `dueFrom/dueTo`（正整数且 `dueFrom <= dueTo`）；`mergeLedger` 从 Critic `continuityDelta.threads` 保留这两个字段，`validateLedgerObject` 校验合法性。
- `assemble-context` 的 `layers.ledger.unresolvedThreads` 会附带 `urgency`（已逾期/回收期内/即将到期/已排期/未排期），普通章最多 10 条、`--final` 16 条；`novel_cli validate` 对未回收的到期/临期伏笔给非阻断 `warnings`（不阻塞提交）。
- `ledger.worldFacts[]`（可选，顶层；`LEDGER_KEYS` 已纳入）：每条 `{chapter, kind, subject, change}`，`kind` 支持 `item|location|secret|faction|event`（也接受中文同义词）；`mergeLedger` 从 Critic `continuityDelta.worldFacts` 追加并去重，`validateLedgerObject` 校验；`assemble-context` 只注入已提交章节（`chapter < N`）最近 20 条到 `layers.ledger.worldFacts`，并在 Prompt 上下文的连续性台账中呈现；完整文件仍以磁盘为准。
- `build-prompt` 的 Writer/Critic 模板会把这些稳定事实和伏笔到期状态一起注入；Critic 输出 JSON 可选增加 `continuityDelta.worldFacts`（物品归属/位置变化、秘密知情者、势力变化等），只写正文已发生事实，不写计划/猜测/谎言。

## 五、`repairInstructions`（确定性诊断投影）

`analyzeProseStyle()` 返回值新增：

- `repairInstructions[]`：每项 `{id, severity, rule, quote, problem, fixDirection, ...}`；按 `high → medium → low` 排序；`id` 依次 `R1...`。
- `repairSummary: {total, high, medium, low}`。
- **不改变** 原有 `warnings/advisories/passed` 语义；`passed` 仍由原 warnings 决定（字数另行由 `commit-chapter`/`audit-upload` 判定）。
- 同段对白诊断通过 `sameParagraphDialogue` 对象及 `sameParagraphDialogueHardCount` / `sameParagraphDialogueAdvisoryCount` 统计字段暴露，供 `novel_cli.mjs`、`upload-audit.mjs`、`auto-volume.mjs` 等调用方保持兼容。

覆盖的指令来源：

- 硬告警：AI 套话、高敏词、弱模板词超预算、禁用句式、比喻超密度、结尾哲理句、破折号、非终章大结局标记、专名复读、逗号处硬换行、相邻双引号真实发言无叙述、同段 ≥3 组真实发言、完整发言后出现明确换人/应答信号、段落 >75 字、46–75 字偏长段超过每章 3 处、职场对话占比不足、正文达到 1200 字却未达题材对话轮数下限、连续裸对白达到 5 段、单人发言超过 75 字、标题少于 2 字/超过 12 字/双半句/对称对仗；硬问题生成 `severity: "high"` 的修复指令。
- 软建议：对话轮数 10–11 或 >26、连续裸对白第 4 段、单人发言 46–75 字、同段两组完整发言且中间叙述 >20 字但未命中明确换人词（可能属于同一说话人的动作插入，须结合语境复核）、注水对话标签、段落偏长（46–75 字，每章 1–3 处内提示）、碎片单行、职场短叙述段、标题 11–12 字或疑似四字+四字对偶、疑似假大结局、职场开篇前 300 字无冲突信号；软问题生成 `severity: "medium"` 的修复指令。
- 字数：`too_short`（high，`repairTask:"expand"`）、`below_target`（medium，`repairTask:"expand"`）、`too_long`（high，`repairTask:"trim"`）。

此外：

- `check-overlap` 的失败详情 `details.repairInstructions` 包含防复演指令；
- `commit-chapter` 在 `CHAPTER_STYLE_REJECTED`、`CHAPTER_LENGTH_OUT_OF_RANGE`、`CHAPTER_OVERLAP_EXCEEDED` 的 `details` 中原样附带 `repairInstructions`/`repairSummary`；
- `audit-upload` 顶层返回 `repairInstructions`/`repairSummary`（把逐章 style 指令与文件/标题/目录/上传结构问题合并）；
- `auto-volume submit` 捕获可修复失败后，把编号指令写入 `lastRepairInstructions`。Critic 要求修稿时，`lastIssues` 保留审稿意见，证据和修法齐全的 `dialogue_attribution` 也进入 `lastRepairInstructions`。如有二审，以合并结果为准。`auto-volume next` 在 `action:"repair"` 时返回两者，原有 `maxRepair` 与状态机门禁不变。

## 六、`clean-draft`（模型输出清洗）

`scripts/lib/draft-cleaning.mjs` 的 `cleanDraft(raw)` 采用保守规则：

1. 剥掉整段外层 Markdown 代码围栏（```markdown ... ```）；
2. 移除 `<think>/<thinking>/<thought>` 块与开头到 `</think>` 的残留；
3. 移除“好的，以下是修改后的正文：”等前导（仅当移除后仍保留 ≥300 非空白字符或 ≥60% 原文）；
4. 移除结尾自检/修改说明/字数统计块、`（本章完）/（全章完）/（未完待续）` 标记与尾部分隔线；
5. 移除泄露的检查清单行与正文内 Markdown 粗体 `**...**`、独立 `---` 分隔线；保留合法 frontmatter 与 `## 第N章` 标题；
6. 安全兜底：原文 ≥300 非空白字时，若清洗后少于 `max(300, floor(原文×0.65))`，**放弃清洗并保留原稿**，返回 `skipped:true` 与原因。

返回 `{cleaned, originalChars, cleanedChars, removedChars, skipped, changes[]}`。`commit-chapter` 会在读取草稿后自动调用同一清洗器（并在返回值 `draftCleaning` 披露），然后再做防复演与红线门禁；被清洗掉的内容不会进入稳定正文。清洗只去元信息，不替代 Writer 写作、Critic 验收或任何门禁。

## 七、P2：草稿快照、文风母本与可选双稿抽卡

### 7.1 草稿快照（`draft-snapshots.mjs`）

- 位置：Obsidian `.ani-novel/versions/chapter-NNN/`、Standard `workspace/versions/chapter-NNN/`；目录已从 `listNovelDiskFiles`/`state.files` 扫描中排除，不属于权威正文/台账，不参与 `validate` 或 `sync-hashes`。
- `saveDraftSnapshot` 每次写入 `attempt-NNN.md` 与 `meta.json`；记录 `chapter/attempt/file/createdAt/reason/failureCode/source/chars/sha256`；默认 `keep=10`（可 1–50），超出自动清理最旧文件。写失败不覆盖稳定章节。
- 自动触发：`auto-volume submit` 在 Critic 非 accepted（含 `critic-rejected:repair` / `critic-replan`）、commit 可修复拒绝（`commit-rejected:<CODE>`）、不可修复阻断（`commit-blocked:<CODE>`）时保存本次提交的原始草稿，快照路径写入错误详情 `snapshot` 与失败记录；不增加重写次数。稳定章节仍只由 `commit-chapter` 原子门禁写入。
- 手动触发：外部去 AI 味 Skill/润色稿、抽卡未采用稿、人工尝试稿用 `snapshot-draft` 保存（建议 `--source external-polish|gacha|manual`），供对比；`list-drafts` 只读查看（新→旧），`show-draft --chapter N [--attempt K]` 读取指定/最新快照。**没有自动回滚稳定正文的命令**，作者主权不变。

### 7.2 文风母本 `styleSample`

- `style-sample <novel-dir> --set "<样章>"` 或 `--file <path>`：写入项目 `novel-state.yaml` 的 `styleSample` 字段，UTF-8 整理换行、去首尾空白，上限 1600 字符（超限 `STYLE_SAMPLE_TOO_LONG`，退出码 2）；`--clear` 删除；不带参数显示当前值；`--show` 等价于显示。
- `assemble-context` 返回 `layers.styleSample`（截取 ≤1600 字），并在 `budget.sections.styleSampleChars` 计数；作者未提供时为 `null`。
- 只注入 Writer 合同 / Repair / Expand / Trim（`renderContextForWriter`）；**不注入 Critic**，避免把样章当权威事实。Prompt 标明：“最高文风优先级，但只学断句节奏、句长落差、分段疏密、用词颗粒度、对话语气与镜头推进；严禁照搬母本人名/地名/剧情/设定，不得因此新增设定或事件；与本书硬规则/红线冲突以硬规则为准。”
- 样章是作者主观文风偏好，不替代 04/10 红线、`check-style`、防复演、独立 Critic 或 `commit-chapter` 门禁。

### 7.3 可选双稿抽卡 `gacha-prompt`

- **默认关闭、显式命令才用**：不会自动生成多稿、不会自动调用模型、不会改写任何章节/状态；建议只在第 1 章开篇、黄金三章或关键转折章用。
- `gacha-prompt <novel-dir> --chapter N [--focus opening|beats] [--brief "..."] [--out-dir <dir>]` 返回两版提示词（`A 冲突直给版`：首句进入具体冲突/压力/行动、前 300 字明确目标阻力代价、短句高密度；`B 悬念/人物反差版`：从具体场景细节/动作/潜台词对话切入，前 300 字内必须有冲突信号、禁止慢热写景）。两版共享同一章节卡、brief、上下文预算与硬规则，但切入方式/节奏必须明显不同。
- `focus=opening`（默认）：每版要求输出 3–5 个场景节拍 + 开篇约 300 字候选样稿；`focus=beats`：只输出 3–5 个候选场景节拍（目标→阻力→变化→钩子方向），不写正文。提示词明确“候选阶段，不直接落盘、不替代正常 Writer→Critic→commit”，不声称通过 Critic。
- 作者选定一版后：把选中稿保存为正式草稿，进入正常 `build-prompt --role writer --task write_chapter`（或直接以选中稿作为草稿走预检）→ `check-style`/`clean-draft` → 独立 Critic → `commit-chapter`；未采用候选可用 `snapshot-draft --source gacha` 留存。
- `--out-dir <dir>` 会写 `gacha-chNNN-A.md` / `gacha-chNNN-B.md` 并返回路径；不传则 JSON 内直接返回两版 `prompt`，便于宿主调用。绝不默认开启、绝不重复计费/自动追加调用。

## 八、变更维护

- 改阈值只改 `platform-rules.mjs`（并 bump `PLATFORM_RULES_VERSION`）；改词表/预算只改 `prose-style.mjs`；提示词会自动跟随，无需在模板里复制阈值。
- 改 `prompt-contracts.mjs` 的结构/合同须同步更新本文件并 bump `PROMPT_CONTRACT_VERSION`。
- 改 `CONTEXT_BUDGET_DEFAULTS` 须同步更新本文件第二节与 04 第二节的预算说明。
