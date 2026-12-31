---
name: ani-novel-draft
description: >-
  中文网文单章或批次写作、章节去 AI 味、独立 Critic 验收、正文提交、黄金三章诊断、
  依据手动审查报告定向修稿与复审。Triggers: 续写, 写下一章, 改稿, 章节验收, 黄金三章, 修复阻断.
---

# ANI 写章与定向修稿

正文和验收依 [04](./references/04-chapter-production-and-critique.md)，工具与二审合同按需查 [12](./references/12-prompt-contracts.md)。使用 `node <skill_dir>/scripts/novel_cli.mjs <命令>`，读写限定在作者指定的作品目录。

## 动笔前

手动写章前，已有选择、明确跳过或修稿都不再询问。否则用 `node <skill_dir>/scripts/meme_cli.mjs recommend <目录> --chapter N` 只查本地。强匹配才给 1–3 张原创用法卡和 0 跳过，作者选择后用同一脚本 `pick <目录> --chapter N --id <卡ID> --adapt "原创用法" --confirm`。无库或没有好梗就直接写。换梗撤回交 `ani-meme-radar`。依 04 记录实际用法，未经选择不插梗。

1. 读 `workflow-next` 和 `status`。未建档或长篇卷计划失效交 `ani-novel-plan`。授权开篇和整卷运行归 `ani-novel-auto`。普通续写只写 1 章即停，明确要求批次才逐章串行，每次最多 5 章，遇审查节点先停。
2. 用 `assemble-context <目录> --role writer` 读取大纲、章节卡、人物卡、上一章结尾、台账和已批准的机制。核对事实、知情边界、称呼、时间与伏笔，计划中的事不提前入账。保护作者改动与锁定项，主要角色死亡、核心 CP 或结局先给选项。
3. 用 `build-prompt` 组装当前任务。作者提供样章才用 `style-sample` 记录笔风母本。明确要求双稿才用 `gacha-prompt --focus opening|beats`，只产候选提示。未采用稿可 `snapshot-draft`，用 `list-drafts`、`show-draft` 回看。

## 写作与验收

- 先列 3–5 个场景节拍，逐拍写目标、阻力与变化。正文简体中文，目标 2000–2500 字，下限 1800。限制视角，用行动与可感细节推进，短标题 4–10 字、硬上限 12，禁对称或双半句。
- **一句完整的动作或对话单独成段，换人说话必换行；对话前后的动作描写不超过 1 句，段落之间空一行，关键反转、打脸台词必须单独成段，放在段首。** 同人简短动作（≤1 句）可同段。常规段 15–45 字（1–3 排），46–75 字（4–5 排）每章最多 2–3 处（硬上限 3 处），硬上限 75 字（5 排），独立对白可短。禁止碎片分行、逗号换行与破折号。按章节卡应用对话模式与职场门禁。
- 按 04 逐句盲读，先辨说者、听者和转述来源，再对照 `dialogueAttributionHints`。疑处用 `read-dialogue` 遮住后文，核对插话、续说与动作归属。保留自然短对答和刻意匿名。确有歧义才报 `dialogue_attribution`，判 `repair`，引用最早误读处，局部修复后连前后文复验。
- 草稿可单选 `de-AI-writing` 或一种 humanizer 辅助润色。保护剧情、对白、章名和结构，去 AI 味、精简、扩写和修稿均保留必要的说话人提示，禁用 `good-writing`、`my-writing`。润色后重新验收。
- `clean-draft` 去元信息，`check-style` 核对红线与对话，`check-overlap --against N|all` 防复演。按 `repairInstructions` 修复再测，warnings 清零才提交。
- 独立 Critic 轮只看权威上下文、草稿与预检证据，按 04 输出 JSON，仅写净变化，举证实际张力。高风险结论可用 `apply-verifier` 合并有限二审。最多重写两次，`replan` 或超限交作者，不降标。
- 仅 `accepted` 可用 `commit-chapter <目录> --chapter N --text draft.md --critic critic.json --title <短标题>` 原子提交新章。同步生成番茄上传版和对照表，用 `audit-upload` 检查。真实发布交 `ani-novel-publish`。

## 诊断与已提交正文修订

运行 `golden3-audit <目录>` 后完成实际阅读诊断，由主智能体按 12 保存带哈希的最终报告。出现 `repair-review` 时读指定报告，核验证据，先给最小改动方案，经作者确认后只修命中段落。保护手写内容，保留原稿，重跑风格、防复演及独立验收，不用新章提交命令覆盖旧章。同步正文、台账、上传版和哈希，复审范围不变。黄金三章由本阶段复审，批次或卷末交 `ani-novel-publish`。

## 完成后下一步推荐

每次回复（完成、中间、失败、阻塞）末尾空一行，仅给一个首选。单步等作者确认再切换。全自动仅在停下、暂停、阻断或完卷时输出。书内优先依据 `novel_cli.mjs workflow-next <projectDir>`，无此工具按本阶段实际进度，失败先解阻。备选只写正文。

**下一步推荐**：`<目标 Skill>`｜<具体动作/原因>｜可直接复制：“<一句话术>”
