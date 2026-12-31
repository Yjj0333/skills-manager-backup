---
name: ani-novel-skill
description: >-
  ANI 中文长短篇网文兼容整包入口。支持 Obsidian 和 Standard，按需载入市场扫榜、搜梗选梗、拆书与反抄袭迁移、
  选题立项、章节创作和验收、全自动前三章、整卷自动写作、跨章审查、TXT 导出及番茄发布。
  Triggers: 写小说, 小说工作流, 扫榜, 立项, 总纲, 拆书, 续写, 去AI味, 章节验收, 自动写文, 项目审查, 番茄上传版, novel workflow.
---

# ANI 小说创作与拆书

本入口保留整包用法。模块安装为一个 `ani-novel-router` 加七个专职 Skill。先定位任务，只激活一个目标，按需读对应参考文件。只有整包可用时在本包内遵循同一分工，每次只进入一个阶段。

## 定位进度

路由时唯一允许的命令是只读的 `node <skill_dir>/scripts/novel_cli.mjs workflow-next <projectDir>`。读取实际状态、唯一首选、原因、可复制话术和备选。明确单项任务直接分派。请求宽泛时先报当前状态、建议、可选路径与一句话术，等作者选择。写操作只由已选定的专职阶段执行。无终端时按 Markdown 合同在对话中交付，明确列出未检验或未落盘部分。

## 按阶段查阅

| 目标 | 只在需要时读对应参考 |
| --- | --- |
| `ani-market-radar` | [09 扫榜与选卡](./references/09-market-radar.md)。仅采公开元数据，先汇报榜单，确认范围后只读分析，选卡后交立项 |
| `ani-meme-radar` | [15 热梗与选用](./references/15-meme-radar.md)。新书 init 加 `--prepare-memes` 一次备库，日后只查本地。手动有合适的才供选择，整卷自动按喜剧程度择优。用 `scripts/meme_cli.mjs` 查本书状态、匹配与历史 |
| `ani-novel-deconstruct` | [06 拆书与迁移](./references/06-deconstruction-and-adaptation.md)。分批做 70 维分析与证据核验，机制提案须经作者审批 |
| `ani-novel-plan` | [08 建库](./references/08-obsidian-vault.md)、[01 选题](./references/01-discovery-and-market.md)、[02 双蓝图与台账](./references/02-blueprint-ledger-characters.md)、[03 分卷与张力](./references/03-volume-and-tension.md)、[07 文件合同](./references/07-file-contracts-and-schemas.md)、[13 规则卡](./references/13-rule-card-presets.md)。15 张卡默认关闭，立项后由作者选择 |
| `ani-novel-draft` | [04 写章与 Critic](./references/04-chapter-production-and-critique.md)、[12 提示词、二审与黄金三章](./references/12-prompt-contracts.md)。先组装上下文，3–5 节拍成文，预检、独立验收、提交，按报告定向修稿 |
| `ani-novel-auto` | [11 整卷状态机](./references/11-auto-volume.md) 与 04、12。开篇只限授权的 1–3 章，整卷需另行授权 |
| `ani-novel-publish` | [05 跨章审查与导出](./references/05-project-review-and-export.md)、[10 签约与卡档](./references/10-fanqie-signing-and-publishing.md)、[14 番茄发布](./references/14-fanqie-publisher-bridge.md) 与 07。按报告复审、核验证据、审计上传版、交付 TXT；作者要求时用 `export-laobai-json` 只读导出码字老白工程 JSON |

## 执行底线

- 文件即权威。每本书独占 `<Vault>/<书名>/`，状态放本书 `.ani-novel/`，市场共享区只在库根。保护作者笔记、外部修改与 locked 节点。台账只记已发生事实，机制迁移禁带原文证据。全程简体中文。
- 长篇确认计划后才 `sync-hashes --confirm-plan`，短篇可跳过分卷。角色生死、核心 CP、结局先请作者决定。普通写作一次一章，明确批次时最多五章逐章提交。一句完整的动作或对话单独成段，对话前后的动作描写不超过 1 句，段落之间空一行，关键反转、打脸台词必须单独成段，放在段首；换人必换行，同人简短动作可同段；常规段 15–45 字（1–3 排），46–75 字（4–5 排）每章最多 3 处，硬上限 75 字（5 排）。按 04 逐句盲读对白，疑处用 `read-dialogue` 遮住后文。确认歧义才定向修复，连相邻对答复验。润色保留必要的说话人提示。草稿润色不得替代 `check-style`、`check-overlap` 与独立 Critic。最多重写两次。
- `autonomous_opening` 中断按 nextChapter 恢复，第三章提交后切回 milestone 并停下。`auto-volume` 仅从已确认卷首开始，主智能体写作并独立验收，仅每十章与卷末 review 派只读子智能体。局部 fix_review 修复后 sync-upload 并重审。结构性阻断、超限或暂停交作者，卷末停在 awaiting_author，禁止自动跨卷。
- 手动审查阻断先交写章修稿，正文变化后复审同一范围。`audit-upload` 通过不代表已上传，真实发布须先出计划，经作者确认再 apply。项目外去 AI 味由总路由单选适合的工具。

## 完成后下一步推荐

每次回复（完成、中间、失败、阻塞）末尾空一行，仅给一个首选。单步等作者确认再切换。全自动仅在停下、暂停、阻断或完卷时输出。书内优先依据 `novel_cli.mjs workflow-next <projectDir>`，无此工具按本阶段实际进度，失败先解阻。备选只写正文。

**下一步推荐**：`<目标 Skill>`｜<具体动作/原因>｜可直接复制：“<一句话术>”
