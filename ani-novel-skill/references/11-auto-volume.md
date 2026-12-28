# 11. 整卷全自动流水线（auto-volume）

> 目标：作者确认当前卷计划与张力曲线后，由主智能体循环调用 `auto-volume next` 逐章写稿、预检与同会话独立验收提交；**默认不每章派子智能体**，仅在每 `reviewEvery` 章（默认 **10 章**）节点复审与卷末复审时派发独立只读 Critic 子智能体（避免无谓消耗 Token）。能否提交、复审、收卷完全由 CLI 确定性状态机判定。适用于 `scope: long` 的分卷长篇；`scope: short` 无分卷，仍走原单篇路径。

## 一、边界（什么自动、什么绝不自动）

- **起点**：`scope: long`、`phase: writing`、`approvalMode: milestone`，**当前卷**的计划与张力曲线已由作者确认（`confirmedPlan` 有效，见 `sync-hashes --confirm-plan`），且 `state.nextChapter` 正好是本卷第一章（`auto-volume` 只能从卷首启动，不接管半卷）。
- **终点**：本卷全部计划章节提交、番茄上传版 `audit-upload` 通过、卷末复审通过，写出 `04_资料与审查/reviews/volume-N-auto-run.md`，停在 `awaiting_author`。
- **绝不自动**：不自动改卷计划或目标张力曲线；仅允许对授权范围内的局部 `fix_review` 修复已提交正文；不自动执行 `advance-volume` 进入下一卷；不自动 `set-phase completed`；不自动替作者 `sync-hashes --confirm-plan`。卷末必须由作者抽检确认。

## 二、命令

统一入口：`node <skill_dir>/scripts/novel_cli.mjs auto-volume <子命令> <novel-dir> [参数]`

| 子命令 | 作用 | 关键参数 / 说明 |
| --- | --- | --- |
| `preflight` | 只读前置检查，输出 `ready` 与逐项 `checks` | `[--volume N] [--volume-name 卷名]` |
| `start` | 创建运行记录并进入 `running` | `--volume N --confirm [--review-every 10] [--max-repair 2] [--max-review-fix 2] [--no-auto-fix-review] [--overlap-window 10\|all] [--strict-tension] [--verify-high] [--max-chapters N] [--final-volume] [--volume-name 卷名]`；默认开启 `autoFixReview`（复审有局部问题直接自动修稿重审，不中断询问作者） |
| `next` | 返回当前应执行动作（状态机核心） | `[--with-context] [--delta] [--full]`；批次首章建立静态哈希基线，后续章可显式加 `--delta` 省略静态层 |
| `precheck` | 单命令合并预检（提速核心） | `--draft <draft.md> [--chapter N] [--final] [--no-clean]`；一次完成 `clean-draft`（就地清洗）+ `check-style` + `overlapWindow` 防复演，替代 3 轮独立调用 |
| `submit` | 提交一章（唯一写章入口） | `--draft <md> --critic <json> --short-title "<短标题>" [--verify <verifier.json>] [--meme-used <证据.json>] [--final]`。仅在最终正文实际采用笑点时按 [04](./04-chapter-production-and-critique.md) 附证据。内部调用 `commit-chapter` 全部门禁（含 P1 二审合并），通过后生成番茄上传版 TXT、更新对照表、增量审计、推进游标 |
| `review` | 回写节点复审结论并核验证据 | `--scope batch\|volume --from A --to B --report <report.json> [--no-auto-fix-review]`；仅有局部 `critical/high` 且未超 `maxReviewFix` 时默认返回 **`action: "fix_review"`**（不阻断、不提示作者） |
| `sync-upload` | 修稿后一键同步上传版/对照表/哈希 | `[--chapters 13,17,18]`（省略时自动从 `lastPendingFix` 推断）；重写对应 `.txt`、更新对照表、`sync-hashes` 并增量校验 |
| `upload` | 崩溃恢复：内部正文已提交但上传版/记录未完成时补全 | `[--short-title "<短标题>"] [--final]`；短标题可由内部正文标题推断 |
| `close` | 卷末收口并写出运行报告，停在等待作者 | `[--final-volume]`（终卷声明，允许结局标记并按全书终卷审计） |
| `status` | 只读查看运行摘要与静态基线状态 | `[--volume N]`（含 `lastContextStaticDigest` / `contextBaseline`） |
| `pause` / `resume` / `abort` | 作者介入控制 | `resume` 仅接受 `paused` / `blocked`；若因 `MAX_REPAIR_EXCEEDED` 阻断，resume 会重置本章重写次数为 0，并给一轮新的 `maxRepair` 预算 |

所有写命令自动持有 `.ani-novel/autorun/.lock`（超过 10 分钟的锁视为过期可回收）；并发冲突返回 `AUTO_VOLUME_LOCKED`。

## 三、编排循环（主智能体逐章直写，每 10 章/卷末派子智能体复审）

```text
loop:
  R = auto-volume next <novel-dir> --with-context [--delta]
  switch R.action:
    case "write" | "repair":
      # 默认不每章派子智能体，避免浪费 Token 与额外往返（已随 --with-context 附瘦身上下文）
      主智能体：基于 R.context（repair 附 R.lastIssues / lastRepairInstructions）→ 产出 draft.md 与 4–10 字短标题
      auto-volume precheck <novel-dir> --draft draft.md   # 1 次跑完清洗+风格+防复演
      主智能体显式切换冷眼独立验收轮次（复用已读上下文+预检结果，不必重复拉第 2 份 critic 上下文）→ 产出 critic.json
      auto-volume submit <novel-dir> --draft draft.md --critic critic.json --short-title "<短标题>"
        失败（退出码 2）：按返回的 code / lastIssues 重新走 write/repair（次数由状态机限制）
    case "review":
      # 每 10 章（reviewEvery）与卷末节点：派发独立只读 Critic 子智能体按 05 清单分批审查
      独立只读 Critic 子智能体：分批审查 R.from–R.to 章并核验证据 → 产出 review.json
      auto-volume review <novel-dir> --scope <R.scope> --from <R.from> --to <R.to> --report review.json
    case "fix_review":
      # 不停下来询问作者、不打印“可选下一步”菜单（仅涉及主要角色死亡/核心 CP/结局/replan 时才停）
      主智能体：直接按 R.blockingFindings（及安全 medium 项）定点修复对应章节正文与台账
      auto-volume sync-upload <novel-dir>   # 一键重刷对应上传版 TXT、对照表与哈希
      立即重跑同范围 auto-volume review <novel-dir> --scope <R.scope> --from <R.from> --to <R.to> --report review2.json
    case "upload":
      auto-volume upload <novel-dir> --short-title "<短标题>"
    case "close":
      auto-volume close <novel-dir> [--final-volume]
    case "paused" | "blocked" | "awaiting_author" | "aborted":
      停止循环，向作者汇报 R 的 pausedReason / lastIssues / reportPath
```

- **角色与子智能体边界**：日常每章 `write/repair` 由主智能体分两轮完成（写作轮产出 draft.md 与短标题；独立验收轮产 critic.json，两者输出都不替代 CLI 门禁），**无需每章开子智能体**。仅在 **`review` 节点（默认每 10 章及卷末）**派发无主对话历史的独立只读 Critic 子智能体做跨章体检。有限二审由主智能体另开独立验收轮次，不能扩展每章派发范围。
- **单章最多重写**：`maxRepair` 默认 2（首次草稿 + 最多 2 次重写），`submit` 失败会累计 `cursor.attempt`；超过上限立即 `blocked`（`MAX_REPAIR_EXCEEDED`），保留稳定章节不落盘。
- **P0 定向修复交接**：`next` 返回 `action:"repair"` 时除 `lastIssues` 外还返回 `lastRepairInstructions`（来自 `check-style`/`check-overlap`/字数门禁的编号指令，已由 `auto-volume submit` 写入运行记录）。Writer 可用 `novel_cli build-prompt <novel-dir> --role writer --task repair|expand|trim --chapter N --draft <draft> --repairs <repair-instructions.json>` 生成定向修复提示词；`commit-chapter` 会自动 `clean-draft` 并重跑全部门禁。`repairInstructions` 只是可执行修法，不替代 Critic 验收，也不改变 `maxRepair`/状态机阻断规则。
- **P1 有限二审**：`--verify-high` 开启后，若 Critic 非 accepted 或 issues 含 critical/high：`submit` 未带 `--verify <verifier.json>` 会抛 `VERIFIER_REQUIRED`（**不增加 `cursor.attempt`、不落盘**）；主智能体用 `build-prompt --role verifier --task verify --chapter N --draft <draft> --issues <critic-issues.json>` 生成只读 Verifier 提示词，切换到独立二审轮次，产出 `{id, verdict: confirmed|dismissed, reason, minimalFix}` JSON，再带 `--verify` 重新 submit。合并规则：每个 critical/high 必须有裁决且覆盖 ≥ceil(50%)；未单列的非 high 保守按 confirmed；全部 dismissed 且 Critic 有 `continuityDelta/actualTension` 时可将 `repair/replan` 覆盖为 `accepted`；原 accepted 但确认 high/critical 时降级为 `repair`（critical→`replan`）；覆盖不足抛 `VERIFIER_COVERAGE_INSUFFICIENT`。合并后的 critic 写入 `.ani-novel/autorun/merged-critic-chNNN.json` 供 `commit-chapter` 使用；成功提交后章记录/返回值带 `verification` 摘要，`repairs` 不增加。二审不替代作者抽检或原 `maxRepair`。
- **P2 被拒草稿快照**：`submit` 遇到 Critic 非 accepted（`critic-rejected:*` / `critic-replan`）、commit 可修复拒绝（`commit-rejected:<CODE>`）或不可修复阻断（`commit-blocked:<CODE>`）时，会自动把本次草稿保存到 `workspace/versions/chapter-NNN/`（Obsidian `.ani-novel/versions/chapter-NNN/`），返回/失败记录带 `snapshot` 路径；默认保留最近 10 个，不进入 `state.files`/`validate`/`audit-upload`，**不自动回滚或覆盖稳定正文**。查看用 `list-drafts <novel-dir> [--chapter N]`、`show-draft <novel-dir> --chapter N [--attempt K]`；手动外部候选可用 `snapshot-draft` 留档。
- **章节提交契约**：沿用 04 的 Critic JSON（`verdict: accepted` 才可提交，`replan` 直接停机交作者）；`commit-chapter` 自动复核正文 1800–2500 字、`check-style` warnings 清零、与最近 `overlap-window` 章（默认 10，可 `all`）防复演、专名复读、持久化题材的职场类阈值；任何一项不过都不写任何文件。
- **短标题**：`submit` 强校验目标 `4–10` 字、硬上限 12 字（低于 2 或超过 12 直接拒绝；11–12 字给 advisory）；同时拒绝逗号/顿号/冒号/空格切分的双半句与显性对称对仗结构，禁 Windows 非法字符与换行，禁带 `第N章` 前缀；非全书终卷禁 `（大结局）/（完）/（全书完）`。只有 `--final-volume` 声明的终卷最后一章可用结局标记与 `--final`。
- **上传版**：`submit` 成功提交内部正文后，立即从内部正文剥壳生成 `05_番茄上传版/第N卷 卷名/第NNN章_短标题.txt`（首行 `第N章 短标题` + 空行 + 纯正文），并同步 `06_发布辅助/目录与分章对照表.md` 对应行。内部正文是唯一事实源，上传版不独立改写文字。

## 四、节点复审（`review`）

- **触发点**：`next` 在两种节点返回 `action: "review"`：
  1. **批次节点**：本卷已提交章数达到 `reviewEvery` 的整数倍（默认每 10 章）且尚未到卷末 → `scope: "batch"`，范围为最近 `reviewEvery` 章；
  2. **卷末节点**：本卷全部计划章已提交 → `scope: "volume"`，范围为本卷全部章节。
- **强制范围**：`review` 不接受与待审节点不一致的 `--scope/--from/--to`（`REVIEW_RANGE_MISMATCH`），不能跳审；未到节点或已通过时返回 `NO_PENDING_REVIEW`。不完成复审，`submit` 会因 `AUTO_VOLUME_UNEXPECTED_ACTION` 被拒。
- **报告格式**：`{ "findings": [ { "path": "chapters/chapter-001.md", "excerpt": "原文摘录", "severity": "critical|high|medium|low", "category": "continuity", "explanation": "…", "recommendation": "…" } ] }`（也接受顶层数组）。
- **证据核验（强制）**：每条 `excerpt` 必须能在对应 `path` 文件正文中定位（忽略空白与标点差异），否则该条被剔除并记入报告的 `droppedFindings`，**不计入阻断判定**。`severity` 非法、缺 `path/excerpt`、文件不存在、路径越出作品目录同样剔除。
- **判定与处置**：
  - `critical/high` 全部为 `local` 时，默认进入 `fix_review` 并自动修稿、`sync-upload`、同范围复审。
  - 任意 `critical/high` 为 `structural` 时，立即 blocked（`REVIEW_STRUCTURAL_BLOCKED`）交作者处理。`fixScope` 显式字段优先，缺省按中英文类别关键词识别；未知类别的 `critical` 保守归为 `structural`。
  - 批次或卷末复审通过后清空 `lastContextStaticDigest`，确保后续 `--delta` 会重新注入静态设定。
  - 仅 `medium/low` 或没有问题 → `passed: true`，批次复审后继续 `write`（CLI 会附非阻断 `contextRefreshHint`，本流程直接继续，按磁盘状态和 `assemble-context` 重新取上下文），卷末复审后下一步为 `close`。
- **失效规则**：报告保存所审章节的 `chapterHashes`（内部正文 sha256）。若章节之后被改动，该复审记录自动失效，`next` 会重新要求同一范围复审。
- **审查内容**：按 `05` 的跨章项目审查清单与 `10` 的《投稿前必查》9 条 + 职场类专项执行；机检部分由编排者先跑 `audit-upload`、`stats` 等并将结论纳入 findings。报告副本写入 `04_资料与审查/reviews/auto-volN-chA-B.json` 与 `.md`。

独立安装时，按本卷总纲、人物卡和台账逐批核对动机与知情边界、时间线和物品、伏笔、设定、称呼、重复情节、实际张力、开篇承诺与卷末兑现。投稿前另查金手指限制、战力和货币标尺、对手动机、情绪标签、逗号断行、清单体、伪精确、科普和中段注水。职场专项及上传自检详见本包 04。平台写入交 `ani-novel-publish`。

## 五、失败分类

| 类型 | 典型 code | 状态机处理 |
| --- | --- | --- |
| 可重写修复 | `CHAPTER_STYLE_REJECTED`、`CHAPTER_LENGTH_OUT_OF_RANGE`、`CHAPTER_OVERLAP_EXCEEDED`、`CRITIC_NOT_ACCEPTED`、`ACTUAL_TENSION_INVALID`、`CHARACTER_PROFILE_INVALID`、`LEDGER_INVALID`、`CHAPTER_EMPTY` | `attempt+1`，`stage=repair`，`lastIssues` 记录告警/问题；`attempt > maxRepair` → `blocked` + `MAX_REPAIR_EXCEEDED` |
| 结构性问题 | Critic `verdict: "replan"` | 立即 `blocked` + `CRITIC_REPLAN`，不消耗重写次数 |
| 计划/状态漂移 | 卷计划哈希变化、`state.nextChapter` 与游标不一致、非预期 `commit-chapter` 错误 | 立即 `blocked`（`PLAN_CHANGED` / `STATE_DRIFT` 等） |
| 复审阻断（局部超限/关自动） | findings 含局部 `critical/high` 且超 `maxReviewFix` 或关闭自动修复 | `blocked` + `REVIEW_BLOCKED`，作者处理后可重新 `review` 或 `resume` |
| 复审阻断（结构性） | findings 含任意 `structural` 级 `critical/high` | 立即 `blocked` + `REVIEW_STRUCTURAL_BLOCKED`（不进 `fix_review`、禁直接 `resume`），须作者决策修稿后重跑 `review` |
| 张力异常 | 章节 `tensionDiagnostics` 非空 | 默认仅记录在章节与报告中；`--strict-tension` 时提交成功后即 `blocked` + `TENSION_ANOMALY` |
| 卷末门禁 | 未完成、缺有效卷末复审、`audit-upload` 未通过 | `blocked` + `CLOSE_GATED`，`VOLUME_CLOSE_BLOCKED` 返回明细；修复后可直接重跑 `close`（无需 resume） |
| 进程崩溃 | 内部正文已提交但上传版/记录未完成 | `next` 返回 `action: "upload"`，用 `auto-volume upload` 补全上传版、对照表与章节记录 |

## 六、状态文件与恢复

- 路径：`.ani-novel/autorun/volume-NNN.yaml`（不进入 `listNovelDiskFiles` 扫描与 `state.files` 同步）。
- 主要字段：
  - `schemaVersion / kind / runId / volume / volumeName / volumePlanRel / volumeCurveRel`
  - `planHashes: { planSha256, curveSha256 }`（卷计划/曲线一旦变化即 `PLAN_CHANGED` 停机）
  - `policy: { reviewEvery, maxRepair, overlapWindow, strictTension, maxChapters, finalVolume }`
  - `status`：`running` / `paused` / `blocked` / `awaiting_author` / `aborted`
  - `cursor: { chapter, stage, attempt }`
  - `chapters[]`（每章短标题、字数、对话占比、破折号、重写次数、张力诊断、内部正文与上传版路径）
  - `reviews[]`（范围、结论、计数、剔除数、`structuralFindings`/`localFindings`、`chapterHashes`、报告路径）
  - `lastContextStaticDigest / lastIssues / lastFailure / lastAudit / lastError / pausedReason / reportPath / createdAt / updatedAt`
- **一致性校验顺序**（`next` 每次都会重跑）：计划哈希 → 当前卷一致 → 崩溃恢复（`state.nextChapter === cursor.chapter + 1` 且无记录 → `upload`）→ 游标与 `state.nextChapter` 一致 → 待审节点 → 卷末/继续写章。任一不成立都会阻断而不是静默继续。
- **`--max-chapters N`**：本卷已提交章数达到 N 且当前无待审节点/待收卷时自动 `paused`（`MAX_CHAPTERS_REACHED`），防止编排循环失控。

## 七、卷末 `close` 检查清单

全部通过才写报告并转为 `awaiting_author`，否则 `VOLUME_CLOSE_BLOCKED`（退出码 2）并置 `blocked + CLOSE_GATED`：

1. 卷计划/曲线哈希自 `start` 未变；
2. 本卷计划章节全部提交（`run.chapters.length === 计划章数`，`state.nextChapter === 本卷末章 + 1`）；
3. 存在**有效**的卷末复审通过记录且无未决 `critical/high`；
4. `--strict-tension` 时全卷无张力诊断异常；
5. `audit-upload` 通过（卷目录/文件名/首行/短标题/三处一致可判定项/正文纯度/单章字数/章号连续/目录隔离/全书破折号 ≤4/风格红线/专名复读）；`--final-volume` 时按全书终卷放行结局标记并核对；
6. 写出 `04_资料与审查/reviews/volume-N-auto-run.md`：逐章汇总表（字数、对话占比、破折号、重写次数、张力诊断）、合计、审计结论、节点复审记录、张力诊断汇总、遗留问题、下一步（提示作者抽检、手动 `advance-volume` 并重新 `--confirm-plan`；终卷提示 `set-phase completed` 与完结卡档/投稿前必查）。

> 报告写完只是“自动跑完本卷”，不是“作品完结”，更不等于可发布：发布前仍按 `05` 做人工抽检、按 `10` 核对签约卡档与《投稿前必查》。`auto-volume upload` 只是补本地 TXT/对照表，`awaiting_author` 只是等待抽检，**都不等于、也不自动触发真实发布**；作者明确要求上传到番茄时，才走 [14-fanqie-publisher-bridge.md](./14-fanqie-publisher-bridge.md) 的 `fanqie-publish plan` → 作者确认 → `apply --plan-id`。
