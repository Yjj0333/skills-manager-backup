---
name: ani-novel-publish
description: >-
  中文网文跨章项目审查、每十章批次或卷末复盘、张力与证据核验、完结、导出 TXT、
  番茄签约卡档、上传版自检及 fanqie-publisher 两阶段真实发布。
  Triggers: 项目审查, 卷末审查, 投稿前必查, 番茄发布, 定时发布, 存草稿, 导出完本.
---

# ANI 跨章审查、交付与发布

只处理指定书目录。先读 `workflow-next`、`status`，区分项目复审、本地导出和平台写入。CLI 入口为 `node <skill_dir>/scripts/novel_cli.mjs`，布局与数据合同见 [07](./references/07-file-contracts-and-schemas.md)。无终端时只交付可核实的中文清单，不声称完成机检或上传。

## 跨章审查

遇到热梗或流行语，核对时代、人物口吻、跨章重复、时效、强行玩梗与读者能否脱离出处看懂。必要时对照本书用梗历史，角色回扣须有新的作用。检查原帖链接、卡号和素材说明是否误入正文。只对实际问题举证，不要求每章用梗。

- 依 [05](./references/05-project-review-and-export.md) 在本卷每 10 章、阶段大高潮、计划卡用尽或卷末审查。卷末审全卷，批次看最近十章。`auto-volume` 的节点和报告回写始终归 `ani-novel-auto`。
- 先定范围与目标，读取总纲、人物、台账、卷计划、张力曲线和已提交正文。用 `stats`、`diagnose-tension` 和 `audit-upload` 找异常。对白按 05 逐句盲读，再核对逐章 `dialogueAttributionHints`。疑处用 `read-dialogue` 遮住后文，确认歧义才记录 `dialogue_attribution`，复核时连读上下文。
- 分批交独立只读 Critic，核对人物动机、知情边界、称呼、时间、物品状态、伏笔回收、节奏与跨章复演。每项指出位置、原文短摘录、影响和最小修复建议。用 `verify-evidence <目录> --input <文件>` 核验，无法定位的证据剔除。
- 主智能体按 05 将最终报告写入本书 reviews，记录审查类型、卷号、起止章、逐章哈希、结论及时间。存在有效 high / critical 时 `passed: false`，首选 `ani-novel-draft` 依据报告定向修稿，禁止在此反复审查同一版正文。正文更新后重审原范围。通过后等作者抽检，跨卷交 `ani-novel-plan`。

## 签约与交付

1. 番茄路线和卡档按 [10](./references/10-fanqie-signing-and-publishing.md) 核对作者账号、长短篇与目标字数，保留跨档余量。检查投稿前必查九条、职场类专项、开篇冲突与末页闭环。黄金三章诊断归 Draft。
2. `05_番茄上传版/第N卷 卷名/第NNN章_短标题.txt` 只放分卷和单章 UTF-8 纯文本。首行为“第N章 短标题”，空行后正文，标题 4–10 字、硬上限 12。辅助对照表、脚本、合并文件放 `06_发布辅助/`，禁止污染扫描目录。
3. `audit-upload <目录>` 检查标题、章序、正文、风格和目录隔离，核对内部稳定稿及对照表。按 `repairInstructions` 修复后复查，只有通过并人工抽检后才可交付。按需 `export-txt` 导出无 frontmatter 完本。作者要把整本工程导入“码字老白·写书台”时，执行 `export-laobai-json <目录> [--channel male|female] [--mode 完本模式|连载模式|半连载模式|短篇模式] [--out <文件.json>]`，生成 `laobai.writer.project` v1 备份；该命令只读原稿、只新增导出文件，映射与限制见 [05](./references/05-project-review-and-export.md)。
4. 终卷审查通过且作者明确确认后才 `set-phase <目录> --phase completed`，执行 `audit-upload <目录> --final`。卷末运行报告本身不代表全书完结。

## 番茄真实发布

只在作者明确要求时读 [14](./references/14-fanqie-publisher-bridge.md)。使用 `fanqie-publish books|configure|plan|apply|status` 核对目标书、模式、范围和时间。先 `plan` 展示计划，作者确认该份计划后才 `apply --plan-id <id>`。遇登录要求、阻断或部分成功，先查 status 和发布记录，禁止盲目重试。不得在报告中泄露凭据。

## 完成后下一步推荐

每次回复（完成、中间、失败、阻塞）末尾空一行，仅给一个首选。单步等作者确认再切换。全自动仅在停下、暂停、阻断或完卷时输出。书内优先依据 `novel_cli.mjs workflow-next <projectDir>`，无此工具按本阶段实际进度，失败先解阻。备选只写正文。

**下一步推荐**：`<目标 Skill>`｜<具体动作/原因>｜可直接复制：“<一句话术>”
