# 04 · 章节写作（3–5 节拍与去 AI 味）、独立 Critic 验收与原子提交

> 适用场景：写单章正文（默认 2000–2500 字、下限 1800 字，写完不擅自续写）、按作者要求批量串行续写（最多 5 章）、全自动前三章开书、执行质量重写与独立验收、原子提交并自动同步台账、生成番茄上传版与上传前强制自检。

## 一、前置门禁与写作粒度

开始写章前必须逐项确认（完整模式先运行 `status` 与 `validate`）：

1. **写作粒度与番茄字数标准（默认单章、按需批次）**：
   - **日常默认**：一次只写 **1 章**（建议 **2000–2500 字，下限 1800 字**，保持快节奏短段；若作者指定字数则从作者），**写完即停，绝不擅自续写下一章**。
   - **番茄签约路线与卡档字数**：项目目标为番茄签约时，立项/大纲阶段须按 [10-fanqie-signing-and-publishing.md](./10-fanqie-signing-and-publishing.md) 选定路线（A 完本/半连载、B 连载、C 短篇）并锁定目标总字数：完本女频 32–40 万字（约 160 章）、女频经营/快穿 52–60 万字、男频起步 52–60 万字（约 240 章）、男频升级换地图 82–88 万字，跨过 15/30/50/80/100 万档位并留 2–3 万字余量；半连载在 30 万字处留大地图钩子；路线 B 用前 10 章（黄金前三章）冲 2 万字签约；路线 C（`scope: short`）目标 12,000–18,000 字。蓝图/总纲与分卷规划阶段核定，不得写完再补救。
   - **按需批次**：仅当作者明确要求“批量续写 3 章 / 写第 4–6 章”时串行连写，单次上限 **5 章**。
   - **全自动前三章**：仅在明确授权的 `autonomous_opening` 模式下连续生成第 1–3 章，写完第 3 章立即停止并切回 `milestone`。
2. **前置资产**：作品已进入 `writing` 阶段，设定/总纲（或蓝图）、连续性账本与角色档案存在并通过校验；长篇需具备对应卷计划与分卷张力曲线（`milestone` 模式须先获得作者确认，短篇 `scope: short` 可跳过分卷曲线）。
3. **重大转折征询门禁**：若本章涉及**主要角色死亡、核心 CP 确立/反转、结局走向**等不可逆重大转折，落笔前**必须先停下来给 2–3 个走向让作者选择**，绝不擅自替作者决定。
4. **严格串行**：多章批次时，第 `N` 章验收通过并提交后，再用更新后的台账、新角色卡与第 `N` 章正文去组装第 `N+1` 章上下文。

## 二、九层权威上下文组装（写前必读）

无论 Writer 还是独立 Critic，每一章都必须按以下顺序组装上下文，**不凭聊天记忆编造**（完整模式推荐直接调用一键组装命令；Obsidian 库中亦可按需 Grep/Read 核对）：

```bash
node <skill_dir>/scripts/novel_cli.mjs assemble-context <novel-dir> --role writer [--chapter N] [--brief "..."]
node <skill_dir>/scripts/novel_cli.mjs assemble-context <novel-dir> --role critic [--chapter N] [--out ./critic-ctx.json]
```

1. **本次唯一任务**：明确只创作第 `N` 章，只执行“当前章节卡/本章纲要”，其他章节不属于本次任务。
2. **作者本次显式要求（`brief`，如有）**：若与预存章节卡的可变细节冲突，以 `brief` 为准；不得违背账本、世界硬规则或作者保护。
3. **当前章节卡 / 纲要**：仅提取当前卷大纲（`01_大纲/第V卷.md` 或 `volumes/volume-NNN.md`）中第 `N` 章的内容。
4. **当前张力窗口（长篇）**：提取第 `N-1`、`N`、`N+1` 章目标张力节点（方向约束，不在正文输出分数）。
5. **总纲与世界观（全局约束）**：`01_大纲/总纲.md` + `00_设定/世界观.md`（或 `book/blueprint.md`）。
6. **相关人物卡（长期设计，不代表已经发生）**：读取本章出场角色及关键关联人物的档案，核对台词风格、称呼、外貌特征与知情边界。
7. **连续性台账（稳定事实）**：读取 `ledger.yaml`（及 Obsidian `03_台账/{人物状态,时间线,伏笔}.md`），重点关注未回收伏笔、当前位置/状态与物品/能力变化。
8. **上一章稳定正文（仅用于承接）**：`N > 1` 时读取上一章正文（至少完整读清结尾与结果），严禁复制、近似改写或重新表演上一章主体内容。
9. **本章生效的已批准机制迁移约束（如有）**：注入 `status === "approved"` 且覆盖第 `N` 章的 `constraints.writing`（Writer）与 `constraints.review` + `doNotCopy`（Critic）。

**上下文预算（P0，`assemble-context` 自动执行）**：原九层权威上下文保持不变，但 `assembleChapterContext()` 会按预算裁剪并把元数据记入 `budget`（详见 [12-prompt-contracts.md](./12-prompt-contracts.md)）：

- `layers.rollingMemory`：只用 `<N` 章已提交 frontmatter `summary`，保留最早 2 条 + 最近 6 条，总长约 ≤900 字；文章摘要缺失不编造。
- `layers.previousChapter`：上一章 ≤1400 字保留全文；更长时只保留结尾约 1100 字，并带 `truncated:true / originalChars`；不要把截断当成情节缺失。
- `layers.characters`：默认按“本章章节卡/brief 命中 → 上一章出场 → 主角/核心标签”排序，最多 4 人且总量 ≤3500 字（`ledger.characters` 同口径截尾：知识 3/物品 4/能力 3/关系 3；`timeline`/`continuity`/`worldFacts` 各留最近 4 条；`assemble-context` 默认紧凑 JSON 输出，传 `--full` 可恢复宽预算、`--pretty` 可美化输出）。
- `layers.ledger.unresolvedThreads`：普通章最多 10 条、`--final` 最多 16 条；按“已逾期 → 回收期内/即将到期 → 已排期 → 未排期”排序（账本可选 `dueFrom/dueTo`）；`timeline/continuity` 只带最近 20 条，`worldRules/characters/decisions` 保留。
- `layers.nextRoadmap`：下一至两章章节卡压成每章 ≤220 字的只读路标，**只控制章尾钩子与伏笔方向，禁止提前写完**。
- 总纲/世界观超长时保留首尾锚点（默认各 6000/4000 字并标注省略）；完整文件始终以磁盘为准。
- 返回 `budget:{maxChars,totalChars,overBudget,trimmed[],dropped[],sections}`；`overBudget=true` 时调高 `--budget-chars` 或精简历史台账，不能把预算裁剪当作账本缺失。上下文组装本身不调用模型、不扣点数。

## 三、写前节拍（Beats）与去 AI 味正文规范

### Step A：落笔前先列 3–5 个场景节拍（Beats）

正式写正文前，先在内部（或按作者偏好简要）列出本章 **3–5 个场景节拍**，每个节拍包含 `场景目标 → 遭遇阻力 → 局面变化`，确认节奏推进无流水账、能落地当前章节卡全部职责，再逐拍展开成文。**节拍提纲绝不写入最终正文文件**。

### Step B：正文规范与去 AI 味红线

1. **直接入局与场景化推进**：开头迅速进入上一章结尾后的新行动、压力或决定，不用天气、醒来、照镜子和背景说明惯性开场；每个场景必须有目标、阻力与变化，不写流水账和总结式叙述。
2. **至少一项不可撤回推进**：主角必须主动尝试、选择或承担后果；每章至少推进一项——**新信息、新冲突、关系变化、资源/能力变化或危机升级**。
3. **展示而非告知**：情绪用具体动作、生理反应、停顿、细节与对白表现，绝不直接总结“他很伤心”“心中涌起一股愤怒”。
4. **对白与权力关系**：每句对白都有目的（改变信息、关系、策略或压力），贴合角色身份、称呼习惯与**当下双方的权力关系**；少用“他解释道”“他淡淡说道”一类冗余提示语。对话要像活人：用短句打断、反问、抢话、生活动作推进；允许适量**当下仍活跃的网络热梗**（如“班味”“牛马”“已读乱回”等）放在人物台词或吐槽里，每章 1–2 处点到为止，不硬塞过时烂梗、不低俗、不替代情节冲突。职场类对话占比须 **≥50%**（`check-style --workplace` 可测）。
5. **限制视角信息**：严格遵守当前视角与账本知情边界，角色只能知道其信息渠道内获知的事；不把计划中的秘密或终局提前写成已发生。
6. **节奏与句段控制**：**冲突段用短句短段，过渡段从简**；对话与动作自然交错，避免大段设定说明或百科式旁白。
7. **人物一致与外貌落点**：台词、行为、称呼严格以人物卡为准；角色首次进入主要场景时，自然编织 1–3 个可记住的可观察外貌与辨识特征（后续按需点到为止，不重复整段介绍）；**新引入的长期角色必须在正文中留下至少一个可被人物卡引用的具体外貌特征**。
8. **去 AI 味红线（分层执行，与 `check-style` 口径一致）**：
   - **高辨识度 AI 套话与模板词（出现 1 处即改）**：`嘴角勾起（一抹弧度）`、`唇角微扬`、`眼中/眸中闪过一丝`、`刹那间`、`棋逢对手`、`空气仿佛凝固`、`时间仿佛静止`、`心中涌起一股`、`内心泛起一阵`、`一阵莫名的`、`难以言喻的`、`说不出的感觉`、`宛若实质`、`嗓音低沉磁哑`、`周身气压骤降`、`心跳漏了一拍` 等；`眼底`、`声线`、`宛如`、`锋芒`、`赫然` 等女频常见词改按弱模板预算控制，不因单次出现误杀；
   - **高敏词分层**：严格脏话、低俗性侮辱与极端辱骂（如 `他妈的`、`卧槽`、`婊子`、`傻逼`、`去死`）全文 0 处；剧情口角词（如 `废物`、`蠢货`、`混蛋`、`人渣`、`找死`、`滚蛋`）只允许在引号对白内，每章最多 2 处，旁白 0 处。两级词表以 `scripts/lib/platform-rules.mjs` 的 `STRICT_SENSITIVE_WORDS` / `DIALOGUE_CONFLICT_INSULTS` 为单一事实源，`check-style` / `commit-chapter` / `audit-upload` 共用；其余冲突用**事实反讽**推进（如“这份报表三处错两处，还是你签的字”）。
   - **常用弱模板词（按预算控制，不逐词清零）**：`似乎`、`不禁`、`缓缓`、`微微`、`不由得`、`不由自主地`、`深吸一口气` 合计每千字不超过 1 处，且全章保底允许至少 2 处（预算 = max(2, 字数÷1000 向下取整)：2,500 字约 2 处、3,500 字约 3 处）；单次且读感自然可保留，同一词反复出现或连段堆叠才替换为具体动作；
   - **禁用机械句式（0 处）**：`不是……而是……`、`不是……，是……`、`并非……而是……` 一律禁用，全章 0 处；改为直接陈述或不对称转折；
   - **控制比喻/比拟密度**：`仿佛`、`犹如`、`好似`、`如同`、`像……一样/一般/似的` 全章每千字不超过 3 处，且全章保底允许至少 2 处（允许上限 = max(2, 字数÷1000×3 向下取整)：2,500 字约 7 处）；**`仿佛` 只计入本项，不再重复计入弱模板词；`宛如` 已列入禁用套话，不再计入比喻预算**；优先用白描与精准动词；
   - **段落与分行（硬约束）**：换人说话必换行，不同角色台词不得挤在同一自然段；同一说话人的简短动作/神态（建议 ≤1 句）可与该人台词同段。每段严格控制在 **40–130 字**，**绝不超过 150 字**（独立对白短句及含简短动作的单人对话段不受 40 字下限约束）；**零逗号乱换行**（行尾不得停在逗号/顿号/分号后硬换行）；**零无意义碎片单句分行**（禁止连续多段 ≤18 字非对白碎句堆叠，如“她笑了。/他走了。/风停了。”）；**破折号单章默认 0 处**（`——`/`—`/`―` 变体均计数，全书累计须压在 **≤4 处** 红线内；不得用破折号拼接碎句、制造停顿或代替逗号句号）；
   - **压低专名复读**：自然切换“她/他”和动作指代，避免每句机械重复主角全名与地名（如“沈知微”“周砚辞”“盛京”“微澜”），同一专名不连句复读、不每段都点名；
   - **禁结尾哲理拔高**：最后两段落在实际事件钩子（揭示、威胁、艰难选择、关系翻转或带代价回报），不得用`这或许就是/人生不过如此/他终于明白/她终于懂得/命运早已`等升华或顿悟句总结收尾；
   - **展示而非告知（Critic 判断项）**：不直接总结“他很伤心”“心中充满愤怒”这类情绪结论，用动作、生理反应、停顿、细节与对白表现；固定套语已由套话模板覆盖，其余由 Critic 结合语境判定；
   - **禁堆排比和金句（Critic 判断项）**：不靠三连排比撑气势，不强塞鸡汤金句；
9. **严禁复演上一章**：从上一章结尾之后推进，不复制、不改写、不重演上一章段落和事件。
10. **纯净正文格式（内部稳定版 + 番茄上传版双轨）**：
    - **内部稳定正文**：落盘章节正文以 `## 第N章 标题` 开头，正文前后**绝不加**解释、beats、字数统计或创作说明；Obsidian 模式下顶部可保留简洁 YAML frontmatter（且正文内不插 `[[双链]]` 破坏语感，除非作者明确要求）。
    - **番茄上传版**：新书新章默认同步生成 UTF-8 纯文本 `05_番茄上传版/第N卷 卷名/第NNN章_短标题.txt`（见下方 Step C）；该文件严禁 `#`/`##`、frontmatter、双链、beats、摘要、字数说明或任何 Markdown 残留。
11. **职场类专项（题材为职场/上司职场甜宠时强制，与 [10 第七节](./10-fanqie-signing-and-publishing.md) 同口径）**：行业操作只作背景板，不写大段硬核流程、术语科普或硬核金融词；开局 **300 字内**抛出生活化场景中的**身份落差/反差冲突**；**活人对话占比 ≥50%**（短句打断、反问、生活动作推进），每章至少 1 个强情绪钩子；**前三章必须强冲突**；**最后一页必须真闭环、禁假大结局**；**零乱分行**（禁逗号处换行、禁碎片单句分行）、**破折号清零**（单章 0 处、全书 ≤4 处）、**严格高敏词 0 处，剧情口角词仅对白内每章 ≤2 处，旁白 0 处；零禁用套话与句式**（`check-style` 同口径）、**压低全名与地名复读**（自然切换“她/他”和动作指代）。开书时用 `init --genre workplace` 或 `set-genre <novel-dir> --genre workplace` 持久化题材，`check-style` / `commit-chapter` / `audit-upload` 会自动启用职场类阈值，不再依赖每次手动加 `--workplace`。

### Step B2（可选）：调用导入的去 AI 味 Skill 做草稿级润色

仅当作者明确点名某个已导入的去 AI 味 Skill，或 Writer 自检后认为仍有成簇 AI 味需二次润色时执行。它属于写作辅助，不是验收门禁：

1. **路由**：默认 `de-AI-writing`；轻量省 Token 用 `humanizer-zh-3`；需要完整范例用 `humanizer-zh-2`。`good-writing`（厚段长句评论体）与 `my-writing`（专栏评论体）**禁用于网文正文**；`Author-written` 仅在作者明确要求且章节对白较少时使用。
2. **输入合同**：传给该 Skill 的应只有本章正文（含 `## 第N章 标题`，以及可选的顶部 frontmatter），并明确要求：`只修表达层的 AI 模板痕迹；保留章名、分节结构、frontmatter、情节事实、人物姓名/称呼/外貌设定、对白信息与数字；不增删情节，不输出解释、摘要或改写说明。`
3. **输出合同**：只接收纯净章节文本；若返回解释、摘要、对比或 Markdown 代码围栏，先剥离并只保留正文。若该 Skill 改动了情节事实、对白信息或章节结构，弃用其输出并回到 Writer 原稿。
4. **优先级**：本文件红线与 `check-style` 口径 > 导入 Skill 的通用规则 > 一般文风偏好。外部 Skill 的“人类区间”不得用来解释超预算的套话或超密度比喻；`check-style` 的 warnings 仍须按第四节处理。
5. **复检**：润色稿先重跑 `check-overlap` 与 `check-style`，再进入独立 Critic；不得因调用外部 Skill 跳过任何门禁或 `commit-chapter`。
6. **P2 候选留档**：外部润色返回的原稿/弃用稿、抽卡未采用稿可用 `novel_cli snapshot-draft <novel-dir> --chapter N --draft <path> --source external-polish|gacha --reason "..."` 保存到 `versions/chapter-NNN/`（最多保留 10 个），以便对比追溯；这只保存草稿快照，不改变稳定正文。若作者提供 ≤1600 字样章笔风母本（`style-sample --set/--file`），Writer/修复 Prompt 会以“最高文风优先级但只学写法、禁搬人名剧情、红线优先”注入；样章不进入 Critic 的权威事实上下文。

### Step C：番茄小说上传版硬规范（默认生效，防 `fanqie-publisher` 分卷/截断出错）

1. **短标题（不含 `第X章 ` 前缀）**：
   - **严格 4–10 字，硬上限 12 字，禁长标题与对称/双半句标题，绝对禁止超过番茄 25 字截断线**（按 Unicode 字符计，含中文标点与 `·`）；必须保留核心冲突、反转或爽点，手机端单行显示不断句、不截断。
   - **非真正全书正文结尾的章节**，严禁标题出现 `（大结局）`、`（完）`、`（全书完）` 等字样。
   - 标点统一用中文全角标点或中圆点 `·`；禁止 Windows 非法字符 `\/:*?"<>|`；内部稳定正文标题、上传文件名、TXT 首行三处短标题必须一致。
2. **单章 TXT 文件格式**：
   - 番茄上传版单章统一为 **UTF-8 编码的 `.txt` 纯文本**；文件名 `第001章_短标题.txt`，章号固定**三位零填充**（`第001章…`），确保上传工具按文件名自然顺序扫描不乱序。
   - 正文首行 `第1章 短标题`（纯文本，严禁带 `#`、`##`），**空一行**后直接接正文。
   - 正文内**零 Markdown 语法残留**：严禁 `**`、`*`、`` ` ``、`>`、`---` 等符号，以及列表、代码块、双链、HTML 片段。
   - 单章正文 **2000–2500 字（下限 1800 字）**，保持快节奏短段；字数按去除首行标题与空行后的正文计。
3. **分卷子文件夹结构（直接适配 `fanqie-publisher` 自动建卷/切卷）**：
   - 番茄上传版目录 `<book>/05_番茄上传版/` **禁止把所有 `.txt` 平铺在根目录**；必须按卷建立子文件夹供 `fanqie-publisher` 勾选「自动建卷/切卷」时自动识别并新建分卷。
   - 卷子文件夹命名：`第1卷 卷名`、`第2卷 卷名` … `第N卷 番外·卷名`（阿拉伯数字序号开头保证自然序；卷名简洁有力、不含 Windows 非法字符）。
   - 章号全书连续递增、无缺口、无重复（跨卷不重置）；各卷子文件夹内章节分布必须与分卷大纲一致。
   - **目录隔离红线**：`05_番茄上传版/` 扫描目录内**只能存放各卷子文件夹及里面的单章 `.txt`**；严禁把整本合并 TXT、`目录与分章对照表.md`、`.ps1`/`.bat` 脚本等放进扫描目录。以上辅助文件统一放同级 `06_发布辅助/`（与上传目录平级，绝不进入扫描范围）。
4. **交付前强制自检（全部 5 项通过才算本章/本批完成）**：
   1. 全部章节短标题 4–10 字（硬上限 12，禁长标题与对称/双半句标题；非全书终章无 `（大结局）/（完）/（全书完）`）；
   2. 每章文件名、TXT 首行与 `06_发布辅助/目录与分章对照表.md` 三处章号与短标题完全一致；
   3. 正文 0 处 Markdown 符号残留、0 处去 AI 味硬红线违规（`check-style` warnings 清零或仅按规则登记 1 处例外），且单章正文 2000–2500 字（下限 1800）；
   4. 章号连续无缺口、无重复，各卷子文件夹章节分布与大纲一致；
   5. 上传扫描目录内无整本合并包、目录表、脚本等任何非章节杂项。
   - 任一项未通过即视为未完成，先修正再提交/交付；涉及卷结构错位或大纲冲突判 `replan`。上传版落盘后运行 `node <skill_dir>/scripts/novel_cli.mjs audit-upload <novel-dir> [--final]` 机检第 1–5 项中可自动判定的部分（命名/首行/短标题字数/正文纯度/字数/章号连续/扫描目录隔离/全书破折号累计/风格红线），`passed: false` 不得宣称可交付。**`passed: true` 也只代表可交付，不代表已上传到番茄**；真实发布只经 `fanqie-publish` 两阶段（见 [14-fanqie-publisher-bridge.md](./14-fanqie-publisher-bridge.md)），默认停在等待作者确认。
   - 上传/投稿前另按 [10-fanqie-signing-and-publishing.md](./10-fanqie-signing-and-publishing.md) 第六节逐项核对《投稿前必查》9 条审稿红线（金手指五锁、战力/货币标尺、反派不降智、删硬情绪标签、禁逗号处乱分行、禁清单体、禁伪精确描写、禁科普糊脸、中段防注水）；职场类题材另按 10 第七节逐项核对职场类专项（行业操作背景化、300 字内身份冲突、活人对话 ≥50% 与情绪钩子、前三章强冲突、最后一页真闭环禁假大结局、零乱分行/破折号清零/严格高敏词 0、对白口角词每章 ≤2/禁全名复读）；与 04 去 AI 味红线并行，不互相替代。

## 四、独立 Critic 验收协议

### 1. 隔离执行与前置确定性检查

- **默认执行（节省 Token）**：日常单章写完后，由当前智能体**显式切换为冷眼独立验收视角**，只依据九层权威上下文、待验收草稿与下方 CLI 预检结果逐项举证，输出符合 [07-file-contracts-and-schemas.md](./07-file-contracts-and-schemas.md) 的 Critic JSON（**不要每章都派子智能体**）。
- **何时派子智能体**：整卷自动期间仅在每十章或卷末 review 派只读子智能体。手动模式在每十章或卷末复审、作者明确要求单章隔离时，才派发**只读、无聊天历史**的独立子智能体。
- **完整模式前置预检**：
  ```bash
  node <skill_dir>/scripts/novel_cli.mjs check-overlap <prev-chapter-path> <draft-path>
  node <skill_dir>/scripts/novel_cli.mjs check-overlap <draft-path> --against 3   # 或 --against all 比对全部前文
  node <skill_dir>/scripts/novel_cli.mjs check-style <draft-path> [--extra-cliches "词1,词2"] [--workplace|--genre workplace] [--novel <novel-dir>] [--names 名1,名2] [--final] [--chapter N]
  ```
  - `check-overlap`：归一化**前缀重叠率**或 **12 字片段包含率**任一 `>= 0.6` 时判 `blocked`，**严禁 `accepted`**，强制判定 `repair` 或 `replan`（`shingleOverlap` 用于抓复制上一章中后段的整段复演）；候选章只给一个路径时用 `--against <N|all>` 自动找同目录前 N 章 / 全部前文比对，抓隔章复演。
  - `check-style` 区分**硬红线 `warnings`**（高辨识度/禁用套话与模板词、高敏辱骂/低俗词、弱模板词超出预算、“不是……而是 / 不是……，是 / 并非……而是”任一命中（0 处）、比喻/比拟超出余量、结尾哲理/顿悟句、破折号 >0（含 `—`/`―` 变体）、逗号/顿号/分号处硬换行、相邻双引号真实发言无叙述、同段 ≥3 组真实发言、完整发言后出现明确换人/应答信号、单段 >150 字、标题含大结局标记且未声明 `--final`、专名复读、职场类对话占比 <50%，触发 `passed: false`）与**写作建议 `advisories`**（同段两组完整发言且中间叙述 >20 字但未命中明确换人词时复核、注水对话标签 ≥4 次、单段 >130 字偏长、连续 ≥3 段 ≤18 字碎片分行、职场类不足 40 字的纯叙述段、结尾疑似梦境/失忆/绝症/车祸/一句话误会等假大结局套路、第 1 章前 300 字未见对白或冲突信号，不阻断 `passed`；>150 字会同时触发硬告警）。同一人的简短动作/神态可与台词同段，含真实对话的段落不触发职场 40 字下限告警。
  - `--novel <novel-dir>` 会自动读取持久化题材并汇总人物卡/台账/`.ani-novel/entity-names.yaml` 专名做复读检测；`--names`、`--names-file` 可临时补充；`--final` 仅在确为全书终章时声明，用于放行标题中的结局标记。
  - **判定口径**：`passed: false` 时 Critic **不得直接 `accepted`**，须按 warnings 逐条给出修法并判 `repair`（若问题源于章节目标或结构则判 `replan`）；唯一例外是确属人物台词的结尾句或必要的反讽引用，Critic 可保留，但须在 `issues` 中附原文与理由，且全章最多保留 1 处。`advisories` 仅作局部润色参考，由 Critic 结合语境决定是否处理。
  - **门禁参数治理**：`check-overlap --threshold`（默认 0.6）与 `check-style --max-similes-per-1k`（默认 3）只允许在需要更严格时调低，严禁调高以绕过红线；`commit-chapter --force-unconfirmed` 仅限作者明确知情的故障恢复场景，并须在交付中披露跳过原因与警告。任何旁路参数都不得表述为“已通过门禁”。
- **提交硬门禁**：`commit-chapter` 除校验 Critic `accepted`、卷计划确认与防复演外，会**自动重跑** `analyzeProseStyle`（含持久化题材、专名复读）并校验单章字数：任一 `warnings` 未清零抛 `CHAPTER_STYLE_REJECTED`，字数超出硬区间 `1800–2500`（目标 `2000–2500`）抛 `CHAPTER_LENGTH_OUT_OF_RANGE`，均退出码 2、不写任何文件；`1800–1999` 字放行但记入 `warnings`。`--title` 与草稿标题都参与大结局标记检查，真终章须显式加 `--final`；`--overlap-window <N|all>` 可扩大防复演比对窗口（默认 1）。
- **`repairInstructions`（P0）**：`check-style` 返回 `repairInstructions[]`（`{id,severity,rule,quote,problem,fixDirection,repairTask?}`，按 high→medium→low 排序）与 `repairSummary`；同段相邻双引号发言、同段 ≥3 组真实发言或完整发言后明确换人/应答信号生成 `severity: "high"` 修复指令；两组完整发言间叙述超过 20 字且无明确换人词生成 `severity: "medium"` 复核指令。其余 `check-overlap` 失败详情、`commit-chapter` 的 `details`、`audit-upload` 顶层同样返回 `repairInstructions`。`auto-volume next` 在 `action:"repair"` 时返回 `lastRepairInstructions` 并在 `lastIssues` 带上可读指令行；原 `warnings/passed/maxRepair` 语义不变。

### 2. 三态裁决与检查清单

- `accepted`：章节职责、连续性、无复演、去 AI 味底线（`check-overlap` 未 `blocked`、`check-style` 的 warnings 已清零或仅余 1 处按规则登记保留的例外）、**番茄上传版 5 项自检全过**、**职场类题材另过 10 第七节专项检查**与阅读回报均成立。
- `repair`：问题可通过一次保留既定事件结果的局部修订解决（含漏写新长期角色外貌特征、套话/禁用词/高敏词/禁用句式、弱模板词超预算、破折号 >0、逗号处乱换行、单段 >150 字、局部逻辑瑕疵，以及短标题超长/非全书终章出现大结局标记、文件名/首行/对照表不一致、Markdown 残留、单章字数越界或上传扫描目录混入杂项等可局部修复项；职场类含行业硬核操作大段、硬核金融词堆砌、开局 300 字无身份冲突、对话占比 <50% 或大段独白、破折号未清零、碎片分行、全名/地名每句复读、假大结局式收束）。
- `replan`：章节目标与总纲、卷大纲、人物长期设计或稳定事实结构性冲突，仅改文字无法解决。

### 2.1 有限二审（P1，可选 / auto-volume `--verify-high`）

二审不是让两个模型投票，而是只对高风险结论做误报过滤；默认单 Critic 不变，启用后按以下协议执行：

1. Critic 每条 issue 必须带唯一 `id`（如 `I1`）；`build-prompt --role critic` 已固化该字段。Critic 非 accepted 或列出 `critical/high` issues 时，才需要 Verifier。
2. 用 `build-prompt <novel-dir> --role verifier --task verify --chapter N --draft <草稿> --issues <critic-issues.json>` 生成只读复核提示词；Verifier 独立验收轮返回 JSON 数组：每条 `{id, verdict:"confirmed"|"dismissed", reason, minimalFix?}`，必须覆盖每个 high/critical，整体至少覆盖 `ceil(50%)` 的初审 issues；缺失的非 high 条目保守按 confirmed 处理。
3. 用 `apply-verifier <novel-dir> --critic <critic.json> --verifier <verifier.json> --out merged-critic.json` 合并：dismissed 的问题从 issues 移除并记入 `summary.dismissedDetails`；若所有 issues 都 dismissed 且 Critic 具备 `continuityDelta/actualTension`，则 `repair/replan` 可被二审改为 `accepted`；若原 accepted 但确认 high/critical，则降级为 `repair`（critical 为 `replan`）；其余保留原裁决只修 confirmed 项。
4. auto-volume：`auto-volume start ... --verify-high` 启用策略；`auto-volume submit ... --verify <verifier.json>` 传入合并输入（不传时若策略触发则抛 `VERIFIER_REQUIRED`，**不消耗重写次数**，不落盘）。合并后的 verdict 写入 `.ani-novel/autorun/merged-critic-chNNN.json` 供 `commit-chapter` 使用；成功提交后运行记录/返回结果带 `verification` 摘要，`repairs` 不增加。
5. 覆盖不足（`VERIFIER_COVERAGE_INSUFFICIENT`）或 Verifier 格式错误不得自动继续；verdict 仍非 accepted 时按本文件第五节原重写/阻断流程走。二审不替代作者抽检，也不改变 `maxRepair`。

### 3. 连续性增量（`continuityDelta`）抽取规则

仅记录最终正文已经发生的事实净变化。未变化的子数组可以省略，缺省按空数组处理；不得重复抄写人物卡、旧物品清单或完整台账。项目级 `customStyleRules.cooccurrenceRules` 由 `check-style`、`precheck`、`commit-chapter` 与 `audit-upload` 共用。表里隔离建议使用 `scope: paragraph`，按空行分隔段落。

**只抽取最终待提交正文中已经发生的事实**，绝不把计划、威胁、谎言或猜测写入账本：

- `characterUpdates`：只提交本章净变化——`name`/`role`/`goal`/`state`、新增证实信息 `knowledge`、截至本章结尾的当前关系摘要 `relationships`（字符串数组 `"对方ID: 关系——依据"`），以及可选的当前持有物品 `items`、已证实能力变化 `abilities`（字符串数组）。一次性路人不入账。
- `worldRules`：本章正文首次确立或补充例外的世界硬规则。
- `threads`：本章新建立（`open`）、推进（`advanced`）或已回收（`resolved`）的伏笔/承诺/冲突。
- `timelineEvents`（可选）：本章推进的时间线节点（`{ time, event, location }`），供自动同步至 `03_台账/时间线.md`。
- `changes`：1–5 条本章关键事实变化短句，写入 `continuity` 日志。
- `worldFacts`（可选，P1）：本章明确发生的物品/地点/秘密/势力/事件变化，`[{kind:"item|location|secret|faction|event", subject, change}]`；只记正文已发生事实，由 `commit-chapter` 追加到 `ledger.worldFacts` 并在后续 `assemble-context` 注入。
- `threads[]` 可选增加 `dueFrom/dueTo`（正整数，`dueFrom <= dueTo`）：给伏笔/承诺设置计划回收窗口；后续上下文按紧急度排序，`validate` 对逾期/临期给非阻断 warning。无到期字段的旧账本继续兼容。

### 4. 新角色建档（`newCharacterProfiles`）与实际张力（`actualTension`）

- 引入会持续影响后续剧情且尚无档案的新角色时，在 `newCharacterProfiles` 中创建独立档案（单章最多 5 份；Obsidian 布局同时含 `name` 或从 `# 角色名` 提取文件名，并自动附带 YAML frontmatter）。**外貌必须从最终正文提取，正文漏写则判 `repair` 先补齐最小必要外貌细节**。
- 无论裁决为何，均基于最终正文输出 `actualTension`（`tension`、`emotion`、`function`、1–5 条逐字短摘录 `evidence`、`confidence`）；无法在正文定位时置信度确定性压低至 `<= 0.35`。**严禁加入道德化或平台尺度说教**。

## 五、质量重写循环（最多 2 次）

```text
3–5 Beats → Writer 正稿 →[可选：导入去 AI 味 Skill 草稿级润色] → clean-draft（可选；commit 也会自动清洗）→ 预检(check-overlap + check-style + 番茄上传版 5 项自检)
  ├─ 预检未过 → 按 repairInstructions 定向微修（字数不足 expand / 字数超出 trim / 其余 repair；只改本章、不改既定事实）→ 重跑预检
  └─ 预检通过 → 独立 Critic
  ├─ accepted → 原子提交 + 同步 Obsidian 台账 + 生成/更新番茄上传版 TXT 与对照表 + 输出摘要与台账更新
  └─ repair / replan（未满 2 次）→ 保留上下文 + 上轮 Critic 证据重写 → 重新独立验收
        └─ 第 2 次重写仍未通过 → 立即停止，保留此前稳定章节，报告证据与卡点
```

- `repair` 保留已成立事件结果修局部问题；`replan` 重组本章目标/阻力/转折/因果/钩子彻底重写。绝不放宽 `accepted` 标准，绝不靠删短或回避冲突蒙混过关。
- **P0 提示词与微修入口（详见 [12-prompt-contracts.md](./12-prompt-contracts.md)）**：`novel_cli build-prompt <novel-dir> --role writer --task write_chapter --chapter N --out prompt.md` 从当前状态生成完整 Writer 合同（`--role critic --draft ...` 生成 Critic 合同；`--role verifier --draft ... --issues ...` 生成二审合同；`--task repair|expand|trim --draft ... --repairs ...` 生成定向修复提示词）。预检失败时优先用 `check-style` 的 `repairInstructions` 做**提交前定向微修**：低字数 `expand` 仅紧接最后一句补写当前章缺口、不重复前文不推进下一章；高字数 `trim` 只收紧到目标区间并保留事件因果、台词、反转与钩子；其余 `repair` 只改清单点名的局部并以原稿为底。微修后重跑 `check-style`/`check-overlap`，仍须独立 Critic 验收；微修不改变“写完即停”，也不替代 `commit-chapter` 门禁或放宽 `maxRepair`。
- **模型输出清洗**：`clean-draft <draft> [--out <path>]` 会剥离整段代码围栏、`<think>` 推理块、开头“以下是修改后的正文”、结尾自检/字数统计/`（本章完）`、泄露的检查清单行与正文 Markdown 粗体；保留合法 frontmatter 与 `## 第N章` 标题。若清洗会使正文骤减（原文 ≥300 非空白字而清洗后 <max(300, 65%)）则放弃并返回 `skipped:true`。`commit-chapter` 会自动调用同一清洗器并在 `draftCleaning` 中披露，随后仍以清洗后的正文重跑全部红线/字数/防复演校验。

## 六、原子提交与对话交付格式

### 完整模式（CLI 原子提交）

```bash
node <skill_dir>/scripts/novel_cli.mjs commit-chapter <novel-dir> --chapter <N> --title "<章节标题>" --text <draft-path> --critic <critic-json-path>
```

命令在**单一事务（失败自动回滚）**内一次完成：门禁校验（含 Critic `accepted`、卷计划确认、`check-style` 全量红线与单章字数硬区间 1800–2500、防复演窗口）→ 写入正文（Obsidian 为 `02_正文/第NNN章_标题.md`，Standard 为 `chapters/chapter-NNN.md`）→ 合并 `ledger.yaml`（含人物/物品能力/时间线/伏笔）→ 创建新角色卡 → 校验实际张力并运行 5 类诊断 → **自动非破坏性同步 Obsidian `03_台账/{人物状态,时间线,伏笔}.md` 与根目录 `00_作品总览.md`** → 推进 `nextChapter`。任一门禁失败均退出码 2、不落盘；`--final` 声明全书终章，`--overlap-window <N|all>` 扩大前文比对窗口。

提交成功后，Writer **同步生成/更新番茄上传版** `05_番茄上传版/<第N卷 卷名>/第NNN章_<短标题>.txt` 与 `06_发布辅助/目录与分章对照表.md`，并运行 `audit-upload` 复核 Step C 的 5 项自检并记录报告。`commit-chapter` 只写内部稳定正文，不替代番茄上传版生成；上传版内容以已提交的内部稳定正文为准，仅剥离 Markdown 外壳，两者情节与文字必须一致。生成上传版不等于发布；真实发布走 [14-fanqie-publisher-bridge.md](./14-fanqie-publisher-bridge.md)。

### 对话交付格式（单步或自动停止时）

整卷运行中的交接服从 11 的状态机，批次复审通过后继续，不按单步规则逐章停下。

正文文件落盘纯净无杂项；向作者回复交付时，正文完毕后在正文之外另附紧凑汇总：

- **本章摘要**：一句话概括本章核心推进（无剧透废话）。
- **台账更新**：列出本次变动的人物状态 / 时间线 / 伏笔（新增或已回收） / 物品与能力变化（无变化写“无”）。
- **番茄上传版自检**：列出本次 TXT 路径与 5 项自检结果（短标题字数、三处一致、纯文本与字数、章号/分卷、扫描目录隔离）；未生成或任一项未过不得宣称完成。
- **验收与走势提示**：仅在存在张力诊断异常或风格提醒时简短注明；默认写完本章即停，等待作者指令再开下一章。
- **批次/节点收官提示（硬约束）**：当本次交付恰好写完当前批次全部已规划章节卡、满每 10 章节点或结束卷内大高潮时，交付末尾**必须优先提示作者运行 [05 跨章项目审查](./05-project-review-and-export.md) 与人工抽检**（独立只读 Critic 分批体检、证据核验），待作者确认后再规划下一批章节卡或跨卷，**不得默认直接催促扩写下一批章节卡**。
