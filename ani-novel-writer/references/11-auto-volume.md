# 11. 整卷全自动流水线（auto-volume）

> 目标：作者确认当前卷计划与张力曲线后，由编排者（主智能体）循环调用 `auto-volume next`，把每一章派给**全新上下文**的 Writer / Critic 子智能体；能否提交、复审、收卷完全由 CLI 确定性状态机判定，不依赖子智能体记住规则。适用于 `scope: long` 的分卷长篇；`scope: short` 无分卷，仍走原单篇路径。

## 零、目标锁与“真自动”硬门禁（必须最先执行）

1. **锁定唯一目标书**：自动写文前必须先明确书名/路径/novelId。多书库或用户只说“第二卷/继续自动写”时，先运行 `node <novel_cli> books <vault-root>`，列出候选（书名｜路径｜novelId｜phase/currentVolume/nextChapter｜警告）并停下等待作者选择；不得按修改时间、卷号或目录名自动猜书/换书。上一轮已锁定的书，本轮续写必须沿用同一 novelId 与绝对路径；每次回复开头标明 `目标书：《书名》｜novelId｜路径`。
2. **先体检再启动**：对锁定的 `<book-dir>` 运行 `auto-volume preflight <book-dir> --volume N`。只要 `ready:false`，就停下报告全部失败 `checks`（如 phase≠writing、currentVolume≠N、plan 未确认/过期、nextChapter 不在本卷首章、状态漂移等），请作者先处理；**绝不允许一边说“按 auto-volume”一边手工补写大纲/张力卡/正文/审查报告**。
3. **唯一合法执行**：自动写文只能通过 `auto-volume start` → 循环 `auto-volume next` 返回的 `action`（write/repair/review/upload/close）→ `auto-volume submit/review/close`，并在 `.ani-novel/autorun/volume-NNN.yaml` 留下状态记录。没有 `ani-novel-auto-volume` Skill；自动写文属于 `ani-novel-writer`。不得把 `07_...新版正文` 等非标准目录或手写“审核通过”当作 auto-volume 产物；`books` 报 `STATE_DRIFT`、`STATE_INVALID_PHASE`、`NONSTANDARD_CHAPTER_DIRS`、`PLAN_NOT_CONFIRMED_OR_STALE` 或 `autorunRuns` 为空时，先停下核对目标书和状态迁移，不得继续写入。
4. **作者确认不可代替**：`sync-hashes --confirm-plan`、`auto-volume start --confirm`、`advance-volume`、`set-phase completed` 必须由作者显式确认/执行；agent 不得静默代替。
5. **红线体检不是终审**：`audit-upload`/`check-style`/grep（文件数、破折号、高敏词、套话、禁用句式、Markdown 残留）只是机械/上传体检（`notAFinalReview:true`）。`auto-volume review`/`close` 需要的批次/卷末复审必须由独立只读 Critic 分批阅读正文、产出 findings 并做 `verify-evidence`；只有机械表或剧情梗概的“审查报告”不得作为 `auto-volume review --report` 的有效语义复审，也不得据此写“终审通过”或进入下一卷。发现只有机械表时，下一步固定为“补做独立 Critic 语义审查”，不是继续写或推进。

## 一、边界（什么自动、什么绝不自动）

- **起点**：`scope: long`、`phase: writing`、`approvalMode: milestone`，**当前卷**的计划与张力曲线已由作者确认（`confirmedPlan` 有效，见 `sync-hashes --confirm-plan`），且 `state.nextChapter` 正好是本卷第一章（`auto-volume` 只能从卷首启动，不接管半卷）。
- **终点**：本卷全部计划章节提交、番茄上传版 `audit-upload` 通过、卷末复审通过，写出 `04_资料与审查/reviews/volume-N-auto-run.md`，停在 `awaiting_author`。
- **绝不自动**：不自动改卷计划或目标张力曲线；不自动改写已提交正文；不自动执行 `advance-volume` 进入下一卷；不自动 `set-phase completed`；不自动替作者 `sync-hashes --confirm-plan`。卷末必须由作者抽检确认。

## 二、命令

统一入口：`node <skill_dir>/scripts/novel_cli.mjs auto-volume <子命令> <novel-dir> [参数]`

| 子命令 | 作用 | 关键参数 / 说明 |
| --- | --- | --- |
| `preflight` | 只读前置检查，输出 `ready` 与逐项 `checks` | `[--volume N] [--volume-name 卷名]` |
| `start` | 创建运行记录并进入 `running` | `--volume N --confirm [--review-every 10] [--max-repair 2] [--overlap-window 10\|all] [--strict-tension] [--verify-high] [--max-chapters N] [--final-volume] [--volume-name 卷名]`；未带 `--confirm` 直接拒绝（`CONFIRMATION_REQUIRED`）；`--verify-high` 启用 P1 有限二审策略 |
| `next` | 返回当前应执行动作（状态机核心） | 返回 `action`：`write` / `repair` / `review` / `upload` / `close` / `paused` / `blocked` / `awaiting_author` / `aborted` |
| `submit` | 提交一章（唯一写章入口） | `--draft <md> --critic <json> --short-title "<短标题>" [--verify <verifier.json>] [--final]`；内部调用 `commit-chapter` 全部门禁（含 P1 二审合并），通过后生成番茄上传版 TXT、更新对照表、运行 `audit-upload`、推进游标 |
| `review` | 回写节点复审结论并核验证据 | `--scope batch\|volume --from A --to B --report <report.json>`；范围必须与待审节点完全一致 |
| `upload` | 崩溃恢复：内部正文已提交但上传版/记录未完成时补全 | `[--short-title "<短标题>"] [--final]`；短标题可由内部正文标题推断 |
| `close` | 卷末收口并写出运行报告，停在等待作者 | `[--final-volume]`（终卷声明，允许结局标记并按全书终卷审计） |
| `status` | 只读查看运行摘要 | `[--volume N]` |
| `pause` / `resume` / `abort` | 作者介入控制 | `resume` 仅接受 `paused` / `blocked`；若因 `MAX_REPAIR_EXCEEDED` 阻断，resume 会重置本章重写次数为 0，并给一轮新的 `maxRepair` 预算 |

所有写命令自动持有 `.ani-novel/autorun/.lock`（超过 10 分钟的锁视为过期可回收）；并发冲突返回 `AUTO_VOLUME_LOCKED`。

## 三、编排循环（主智能体只做三件事：读 next、派子智能体、调 submit）

```text
loop:
  R = auto-volume next <novel-dir>
  switch R.action:
    case "write" | "repair":
      # 每次都用全新上下文；不要把主对话历史带给子智能体
      Writer 子智能体：读取 assemble-context --chapter N --role writer（repair 时附 R.lastIssues）→ 产出 draft.md 与 12–16 字短标题
      Critic 子智能体（只读、无主对话历史）：按 04/10 清单验收 → 产出 critic.json（verdict / continuityDelta / actualTension / issues）
      auto-volume submit <novel-dir> --draft draft.md --critic critic.json --short-title "<短标题>"
        失败（退出码 2）：按返回的 code / lastIssues 重新走 write/repair（次数由状态机限制）
    case "review":
      # 按 05 清单分批审查，产出 findings 数组后再提交
      auto-volume review <novel-dir> --scope <R.scope> --from <R.from> --to <R.to> --report review.json
    case "upload":
      auto-volume upload <novel-dir> --short-title "<短标题>"
    case "close":
      auto-volume close <novel-dir> [--final-volume]
    case "paused" | "blocked" | "awaiting_author" | "aborted":
      停止循环，向作者汇报 R 的 pausedReason / lastIssues / reportPath
```

- **子智能体契约**：Writer 只产出章节草稿与短标题，不得自己声称“已通过”；Critic 只出 verdict 与证据，不得直接改正文。两者的输出都不承担门禁职责。
- **单章最多重写**：`maxRepair` 默认 2（首次草稿 + 最多 2 次重写），`submit` 失败会累计 `cursor.attempt`；超过上限立即 `blocked`（`MAX_REPAIR_EXCEEDED`），保留稳定章节不落盘。
- **P0 定向修复交接**：`next` 返回 `action:"repair"` 时除 `lastIssues` 外还返回 `lastRepairInstructions`（来自 `check-style`/`check-overlap`/字数门禁的编号指令，已由 `auto-volume submit` 写入运行记录）。Writer 可用 `novel_cli build-prompt <novel-dir> --role writer --task repair|expand|trim --chapter N --draft <draft> --repairs <repair-instructions.json>` 生成定向修复提示词；`commit-chapter` 会自动 `clean-draft` 并重跑全部门禁。`repairInstructions` 只是可执行修法，不替代 Critic 验收，也不改变 `maxRepair`/状态机阻断规则。
- **P1 有限二审**：`--verify-high` 开启后，若 Critic 非 accepted 或 issues 含 critical/high：`submit` 未带 `--verify <verifier.json>` 会抛 `VERIFIER_REQUIRED`（**不增加 `cursor.attempt`、不落盘**）；主智能体用 `build-prompt --role verifier --task verify --chapter N --draft <draft> --issues <critic-issues.json>` 生成只读 Verifier 提示词给独立子智能体，产出 `{id, verdict: confirmed|dismissed, reason, minimalFix}` JSON，再带 `--verify` 重新 submit。合并规则：每个 critical/high 必须有裁决且覆盖 ≥ceil(50%)；未单列的非 high 保守按 confirmed；全部 dismissed 且 Critic 有 `continuityDelta/actualTension` 时可将 `repair/replan` 覆盖为 `accepted`；原 accepted 但确认 high/critical 时降级为 `repair`（critical→`replan`）；覆盖不足抛 `VERIFIER_COVERAGE_INSUFFICIENT`。合并后的 critic 写入 `.ani-novel/autorun/merged-critic-chNNN.json` 供 `commit-chapter` 使用；成功提交后章记录/返回值带 `verification` 摘要，`repairs` 不增加。二审不替代作者抽检或原 `maxRepair`。
- **P2 被拒草稿快照**：`submit` 遇到 Critic 非 accepted（`critic-rejected:*` / `critic-replan`）、commit 可修复拒绝（`commit-rejected:<CODE>`）或不可修复阻断（`commit-blocked:<CODE>`）时，会自动把本次草稿保存到 `workspace/versions/chapter-NNN/`（Obsidian `.ani-novel/versions/chapter-NNN/`），返回/失败记录带 `snapshot` 路径；默认保留最近 10 个，不进入 `state.files`/`validate`/`audit-upload`，**不自动回滚或覆盖稳定正文**。查看用 `list-drafts <novel-dir> [--chapter N]`、`show-draft <novel-dir> --chapter N [--attempt K]`；手动外部候选可用 `snapshot-draft` 留档。
- **章节提交契约**：沿用 04 的 Critic JSON（`verdict: accepted` 才可提交，`replan` 直接停机交作者）；`commit-chapter` 自动复核正文 1800–2500 字、`check-style` warnings 清零、与最近 `overlap-window` 章（默认 10，可 `all`）防复演、专名复读、持久化题材的职场类阈值；任何一项不过都不写任何文件。
- **短标题**：`submit` 强校验 `12–20` 字（低于 12 或超过硬上限 20 直接拒绝；17–20 字给 warning）；禁 Windows 非法字符与换行；禁带 `第N章` 前缀；非全书终卷禁 `（大结局）/（完）/（全书完）`。只有 `--final-volume` 声明的终卷最后一章可用结局标记与 `--final`。
- **上传版**：`submit` 成功提交内部正文后，立即从内部正文剥壳生成 `05_番茄上传版/第N卷 卷名/第NNN章_短标题.txt`（首行 `第N章 短标题` + 空行 + 纯正文），并同步 `06_发布辅助/目录与分章对照表.md` 对应行。内部正文是唯一事实源，上传版不独立改写文字。

## 四、节点复审（`review`）

- **触发点**：`next` 在两种节点返回 `action: "review"`：
  1. **批次节点**：本卷已提交章数达到 `reviewEvery` 的整数倍（默认每 10 章）且尚未到卷末 → `scope: "batch"`，范围为最近 `reviewEvery` 章；
  2. **卷末节点**：本卷全部计划章已提交 → `scope: "volume"`，范围为本卷全部章节。
- **强制范围**：`review` 不接受与待审节点不一致的 `--scope/--from/--to`（`REVIEW_RANGE_MISMATCH`），不能跳审；未到节点或已通过时返回 `NO_PENDING_REVIEW`。不完成复审，`submit` 会因 `AUTO_VOLUME_UNEXPECTED_ACTION` 被拒。
- **报告格式**：`{ "findings": [ { "path": "chapters/chapter-001.md", "excerpt": "原文摘录", "severity": "critical|high|medium|low", "category": "continuity", "explanation": "…", "recommendation": "…" } ] }`（也接受顶层数组）。
- **证据核验（强制）**：每条 `excerpt` 必须能在对应 `path` 文件正文中定位（忽略空白与标点差异），否则该条被剔除并记入报告的 `droppedFindings`，**不计入阻断判定**。`severity` 非法、缺 `path/excerpt`、文件不存在、路径越出作品目录同样剔除。
- **判定与处置**：
  - 存在 `critical` 或 `high` → `passed: false`，运行立即 `blocked`（`REVIEW_BLOCKED`），复审记录与阻断清单写入运行文件，等作者处理；作者处理后可再次回写同范围复审报告（允许在 `blocked + REVIEW_BLOCKED` 状态下调用 `review`）。
  - 仅 `medium/low` 或没有问题 → `passed: true`，批次复审后继续 `write`，卷末复审后下一步为 `close`。
- **失效规则**：报告保存所审章节的 `chapterHashes`（内部正文 sha256）。若章节之后被改动，该复审记录自动失效，`next` 会重新要求同一范围复审。
- **审查内容**：按 `05` 的跨章项目审查清单与 `10` 的《投稿前必查》9 条 + 职场类专项执行；机检部分由编排者先跑 `audit-upload`、`stats` 等并将结论纳入 findings。报告副本写入 `04_资料与审查/reviews/auto-volN-chA-B.json` 与 `.md`。

## 五、失败分类

| 类型 | 典型 code | 状态机处理 |
| --- | --- | --- |
| 可重写修复 | `CHAPTER_STYLE_REJECTED`、`CHAPTER_LENGTH_OUT_OF_RANGE`、`CHAPTER_OVERLAP_EXCEEDED`、`CRITIC_NOT_ACCEPTED`、`ACTUAL_TENSION_INVALID`、`CHARACTER_PROFILE_INVALID`、`LEDGER_INVALID`、`CHAPTER_EMPTY` | `attempt+1`，`stage=repair`，`lastIssues` 记录告警/问题；`attempt > maxRepair` → `blocked` + `MAX_REPAIR_EXCEEDED` |
| 结构性问题 | Critic `verdict: "replan"` | 立即 `blocked` + `CRITIC_REPLAN`，不消耗重写次数 |
| 计划/状态漂移 | 卷计划哈希变化、`state.nextChapter` 与游标不一致、非预期 `commit-chapter` 错误 | 立即 `blocked`（`PLAN_CHANGED` / `STATE_DRIFT` 等） |
| 复审阻断 | findings 含 `critical/high` | `blocked` + `REVIEW_BLOCKED`，需作者处理后重新 `review` 或 `resume` |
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
  - `reviews[]`（范围、结论、计数、剔除数、`chapterHashes`、报告路径）
  - `lastIssues / lastFailure / lastAudit / lastError / pausedReason / reportPath / createdAt / updatedAt`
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

> 报告写完只是“自动跑完本卷”，不是“作品完结”，更不等于可发布：发布前仍按 `05` 做人工抽检、按 `10` 核对签约卡档与《投稿前必查》。
