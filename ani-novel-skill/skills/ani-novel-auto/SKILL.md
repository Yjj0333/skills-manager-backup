---
name: ani-novel-auto
description: >-
  网文全自动开篇与整卷自动写作。处理明确授权的第 1–3 章、整卷预检和启动、连续写章、
  自动修复复审、断点恢复、暂停与卷末抽检。Triggers: 全自动前三章, autonomous_opening,
  整卷全自动, 自动写文, auto-volume, fix_review, awaiting_author.
---

# ANI 全自动写作

先读 `workflow-next` 与目标书状态。只在作者明确授权的范围内连续执行，不把“写下一章”扩大为自动授权。CLI 为 `node <skill_dir>/scripts/novel_cli.mjs`。全程简体中文，无文件工具时明确说明不能自动落盘，禁止假报进度。

开篇与整卷每章都按 04 逐句盲读，先辨说者、听者再查 `dialogueAttributionHints`。疑处用 `read-dialogue` 遮住后文。保留自然短对答和刻意匿名。确有歧义才报 `dialogue_attribution`，判 `repair`，引最早误读处。修稿、精简、扩写和润色保留必要的说话人提示。合看 `lastIssues` 和 `lastRepairInstructions`，局部修后连上下文复验。

## 授权开篇 autonomous_opening

仅新书初始化时联网备库。整卷和授权开篇都不临时联网。整卷 `write` 优先用作者预选的 `layers.memeHint`，否则自主从 `layers.autoMemeHints` 按分数和人物语境选最适合的用法，宁缺毋滥，不停下问作者。普通最多 1 处，用后空两章，轻喜剧最多 2 处，沙雕最多 3 处，严肃段落跳过。只在确实用过且通过独立验收后按 04 在 submit 附 `--meme-used <证据.json>`。修稿只保留已有有效笑点，不能重新加梗。

- 新书独占 `<Vault>/<书名>/`，`init <目录> --mode autonomous_opening --prepare-memes --title <书名>`。只在内部比较三个原创方向，择优建齐设定、总纲、每名主要人物独立卡、台账及长篇全书曲线，规划前三章的章节卡与分卷曲线。规则卡未经选择保持关闭。同步哈希、校准依据并 `validate`。
- 按权威 `nextChapter` 串行生产第 1–3 章，不重复建档、覆盖已提交正文或伪造作者确认。按 [04](./references/04-chapter-production-and-critique.md) 组装上下文、列 3–5 节拍、写作、风格与防复演预检、独立 Critic、`commit-chapter`、同步上传版并自检。未通过最多重写两次。
- 第 3 章提交后立即停止并核对已切回 `milestone`，绝不自动写第 4 章。中断时从磁盘补齐缺项，授权范围不变。缺后续计划优先交 `ani-novel-plan`，黄金三章诊断由 `ani-novel-draft` 执行。

## 已确认整卷 auto-volume

细则见 [11](./references/11-auto-volume.md)，写作合同见 04 和 [12](./references/12-prompt-contracts.md)。下列子命令使用 `auto-volume <子命令> <目录>`。

1. 先 `preflight`。仅长篇、writing、milestone、当前卷首、章节卡与曲线完整、作者已 `sync-hashes --confirm-plan` 才能启动。另获整卷授权后 `start <目录> --volume N --confirm`。不得代签、改计划或接管半卷。
2. 循环 `next <目录> --with-context`，后续可加 `--delta`。首次、恢复和复审后的静态基线由 CLI 决定。只执行返回的 action，不猜游标。
3. `write` / `repair` 由主智能体直写或按指令微修。一句完整的动作或对话单独成段，对话前后的动作描写不超过 1 句，段落之间空一行，关键反转、打脸台词必须单独成段，放在段首；换人必换行，常规段 15–45 字（1–3 排），46–75 字（4–5 排）每章最多 3 处，上限 75 字（5 排）。`precheck --draft draft.md` 后切独立验收轮，只看权威上下文、草稿与检查结果，生成净变化 Critic JSON。仅 accepted 可 `submit --draft draft.md --critic critic.json --short-title <标题>`。不得自行越过状态机提交。
4. **仅每 10 章或卷末 review 派只读子智能体**（遵循已配置的 reviewEvery），核对连续性、台账、张力、伏笔、交付规则与逐条证据。由主智能体按指定 scope/from/to 回写 `review --report <报告>`。不逐章派 Writer、Critic 或 Repair。
5. `fix_review` 是返回动作。局部阻断在额度内直接修稿，遵守作者保护边界，`sync-upload` 后立即同范围重审，不中途询问。仅涉及生死、核心 CP、结局、结构性重排、`replan`、超限或实际安全阻断才停交作者。
6. `upload` 仅补全本地上传版和记录，不触发真实发布。卷末通过后 `close`，停在 `awaiting_author` 交作者抽检，不自动跨卷、完结或发布。

用 `status` 查看报告。`pause`、`resume`、`abort` 依作者指令。遇 paused / blocked 先查 lastIssues，结构性阻断先修复重审，禁止直接恢复。自动运行期间不逐章输出交接。

## 完成后下一步推荐

每次回复（完成、中间、失败、阻塞）末尾空一行，仅给一个首选。单步等作者确认再切换。全自动仅在停下、暂停、阻断或完卷时输出。书内优先依据 `novel_cli.mjs workflow-next <projectDir>`，无此工具按本阶段实际进度，失败先解阻。备选只写正文。

**下一步推荐**：`<目标 Skill>`｜<具体动作/原因>｜可直接复制：“<一句话术>”
