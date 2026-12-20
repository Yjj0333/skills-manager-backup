---
name: ani-novel-skill
description: >-
  中文长篇/短篇网文全流程 Skill（蒸馏自 ani-book-agent，零依赖 Node CLI + 纯对话双模式，默认 Obsidian 双链库）：
  扫榜入项目与两步式题材雷达、选题与双蓝图、设定/人物卡/台账、分卷与张力曲线、3–5 节拍单章写作与去 AI 味、
  独立 Critic 验收与事务提交、改稿与项目审查、TXT 导出、70 维拆书与反抄袭机制迁移。
  Triggers: 写小说, 网文, 短篇小说, 开书, 立项, 总纲, 大纲, 设定, 续写, 写下一章,
  改稿, 去AI味, 台账, 伏笔, 时间线, Obsidian, 双链, 拆书, 仿写, 机制迁移,
  张力曲线, 角色档案, 连续性账本, 章节验收, 项目审查, 审稿, 导出TXT,
  扫榜, 扫榜分析, 更新榜单, 重新扫榜, 刷新榜单, 开始AI分析, 基于榜单分析,
  热门题材雷达, 榜单分析, 番茄榜单, 起点榜单, 晋江榜单, 市场趋势, 题材雷达,
  market radar, ranking scan, novel writing, web novel.
---

# ANI 小说创作与拆书 Skill（融合 Obsidian 知识库版）

将中文长篇/短篇小说创作、去 AI 味正文规范、独立质量验收、Obsidian 知识库双链管理、长篇拆书与反抄袭机制迁移整合为一套**跨智能体通用、零运行时依赖**的方法与工具包。有终端时配合零依赖 CLI 执行确定性门禁与台账同步；无终端时按同一套 Markdown/YAML 合同在对话中闭环运行。

## 八条铁律

1. **文件即权威（先检索再落笔）**：写作与修改前先读取相关人物卡、上一章结尾、台账与大纲（Obsidian 库中优先 Grep/Read 相关卡片）；绝不凭聊天记忆编造设定、进度或角色状态。
2. **设计与事实严格分离**：设定/人物卡与大纲是长期设计，连续性台账（`ledger.yaml` 与 `03_台账/`）只记录**正文已经发生**的事实（含人物状态、时间线、伏笔、物品与能力变化）。计划中的转折、背叛、死亡或秘密揭露严禁提前入账。
3. **作者主权、重大转折与 Obsidian 防覆盖**：
   - 作者手工修改过的文件、受保护文件以及 `locked: true` 的张力节点，未经作者明确批准不得覆盖；**不覆盖、不批量删除用户已有 Obsidian 笔记**，只操作用户指定的库根目录。
   - **重大转折征询**：凡涉及主要角色死亡、核心 CP 确立/反转、结局走向的决定，必须先给 2–3 个走向让作者选择，绝不擅自定案。
4. **日常单章不擅自续写（支持按需批次与全自动前三章）**：
   - 日常写作默认一次只写 **1 章（2000–3000 字，按作者要求调整）**，写前先列 **3–5 个场景节拍（beats）**，写完即停、不擅自续写下一章。
   - 长篇标准模式下先确认卷大纲/曲线再开写；短篇可跳过分卷。作者明确要求“批量续写 N 章”时串行推进（单次最多 5 章）；明确授权 `autonomous_opening` 时自动完成第 1–3 章后立即停止并切回 `milestone`。
5. **去 AI 味与限制视角硬规范**：场景化推进（目标/阻力/变化）、展示而非告知、冲突段短句短段、对白符合身份与权力关系、角色只知晓其渠道内的信息；严禁高频 AI 套话（仿佛/似乎/不禁/缓缓/微微/嘴角勾起一抹弧度/眼中闪过一丝/空气仿佛凝固等）、禁堆排比与金句、禁“不是……而是……”句式、千字比喻 ≤3 处、结尾不哲理拔高。
6. **Writer 与独立 Critic 严格分离**：有子智能体能力的环境，验收优先交给**不共享聊天记忆**的独立只读 Critic 子智能体；单智能体环境须显式切换独立验收轮次。每章最多自动重写 2 次（`repair` / `replan`），不得放宽标准；仍未通过立即停止并保留此前稳定章节。
7. **尊重文本、原创边界与市场雷达规范**：
   - 验收与拆书不加入题材道德化、平台审核或敏感尺度说教。机制迁移前**强制剥离参考书原文证据**，绝不复制专名、设定组合、情节组合或原句；参考书事实绝不写入本作台账。
   - **扫榜必入当前项目（禁写临时目录）**：说「更新榜单 / 重新扫榜 / 扫榜」时，必须写入**当前打开项目的市场雷达目录**——**在 Obsidian 多书库中，第一层是相互独立的各小说文件夹，扫榜只放在最外层库根目录**（`<Vault>/00_市场雷达/` + `<Vault>/.ani-novel/market-radar/`，不放进任何单本小说目录；Standard→`workspace/market-radar/`；未初始化普通项目→`<项目根>/market-radar/`），**严禁写入 `/tmp`、系统临时目录或 Agent 缓存目录**。
   - **两步式扫榜与独立只读分析**：除非作者同一句话明确要求「更新榜单并直接全量分析」，否则说「更新榜单」先扫榜入项目并汇报各榜识别结果、变动与项目路径，**停下来等待作者确认分析范围/逐本增删**；确认后再按 `ani-book-agent` 的 `market-radar-agent` 独立只读角色与 `market-radar-summary` 契约执行分析并通过 `market-save-summary` 证据门禁校验（校验失败最多自动修复重试 1 次）。
8. **干净交付与简体中文**：落盘正文以 `## 第N章 标题` 开头，正文前后不加解释或创作说明；对话中另附一行“本章摘要”和“台账更新”（无变化写无）。除专有名词、代码、路径与 Schema 字段外，所有面向作者的输出一律使用自然具体的简体中文。

## 按需加载路由表

不要一次性读取全部 `references/`。先判定用户当前意图，只加载对应模块：

| 用户意图 | 先读取 | 说明 |
| --- | --- | --- |
| 更新榜单、重新扫榜、热门题材雷达、基于榜单分析与 HTML 选书 | [09-market-radar.md](./references/09-market-radar.md) | 扫榜固定入当前项目、两步式范围确认、独立只读题材与感觉卡分析、历史归档与选卡开书 |
| 使用 Obsidian 写小说、双链规范、库初始化与台账同步 | [08-obsidian-vault.md](./references/08-obsidian-vault.md) | 库目录映射、YAML frontmatter、`[[双链]]`、写前 Grep/Read、防覆盖同步块协议 |
| 空白/模糊立项、短/长篇选题、市场感觉卡、全自动开书、偏好记录 | [01-discovery-and-market.md](./references/01-discovery-and-market.md) | 开写前最多 3 问补齐、短篇轻量路径、5 大发动机、3 候选合同、8 道质量闸门与市场开书 |
| 世界观/设定、双蓝图与总纲、人物卡、连续性台账、全书张力曲线 | [02-blueprint-ledger-characters.md](./references/02-blueprint-ledger-characters.md) | 蓝图/总纲三幕融合、Obsidian 人物卡 frontmatter + 11 要素、账本（含时间线与物品/能力） |
| 分卷大纲、每章纲要/章节卡、小高潮/大高潮节奏、张力曲线诊断 | [03-volume-and-tension.md](./references/03-volume-and-tension.md) | 5–10 章小高潮/每卷大高潮、6 要素章节卡、锁定节点保护与 5 类张力异常诊断 |
| 写单章/批量续写、3–5 节拍、去 AI 味写作、独立 Critic 验收与提交 | [04-chapter-production-and-critique.md](./references/04-chapter-production-and-critique.md) | 9 层上下文组装、3–5 beats、去 AI 味红线、重大转折门禁、Critic 验收、防复演与原子提交 |
| 改稿、项目连续性/节奏/伏笔审查、导出纯净 TXT | [05-project-review-and-export.md](./references/05-project-review-and-export.md) | 改稿先诊断再修改协议、目标驱动审查、证据核验剔除幻觉、去 frontmatter 导出 TXT |
| 拆解参考小说、章节切分、70 维结构雷达、角色深研、机制迁移 | [06-deconstruction-and-adaptation.md](./references/06-deconstruction-and-adaptation.md) | 6 步分层拆书、7 大体系 70 维雷达清单、剥离原文证据的反抄袭机制适配 |
| 查看或复制任意 Obsidian 笔记 / YAML / Critic JSON 模板 | [07-file-contracts-and-schemas.md](./references/07-file-contracts-and-schemas.md) | 双布局完整文件模板与字段速查 |

## 双目录布局速查

本 Skill 同时支持 **Obsidian 知识库布局（默认推荐）** 与 **标准工程布局（`--layout standard`，向后兼容）**：

| 资产类型 | Obsidian 布局（`layout: obsidian`，默认） | 标准布局（`layout: standard`） |
| --- | --- | --- |
| 生产状态与保护表 | `.ani-novel/novel-state.yaml` | `novel-state.yaml` |
| 世界观与蓝图/总纲 | `00_设定/世界观.md` + `01_大纲/总纲.md` | `book/blueprint.md` |
| 单角色档案 | `00_设定/人物/<角色名>.md`（frontmatter 含稳定 `id`） | `book/characters/<character-id>.md` |
| 分卷大纲与章节卡 | `01_大纲/第N卷.md` | `volumes/volume-NNN.md` |
| 稳定正文 | `02_正文/第001章_标题.md` | `chapters/chapter-001.md` |
| 连续性台账（机器权威） | `.ani-novel/ledger.yaml` | `book/ledger.yaml` |
| 人类可读台账（双链同步） | `03_台账/{人物状态.md, 时间线.md, 伏笔.md}` | 由 `book/ledger.yaml` 统一承载 |
| 张力曲线与诊断 | `.ani-novel/tension-curve.yaml`、`volume-NNN-tension*.yaml` | `book/tension-curve.yaml`、`volumes/`、`workspace/analysis/` |
| 审查、拆书、导出 | `04_资料与审查/{reviews/, deconstruction/, exports/}` | `workspace/reviews/`、`exports/` |
| 市场雷达与扫榜分析 | **Obsidian 库最外层** `00_市场雷达/`（报告/HTML）+ `.ani-novel/market-radar/`（YAML），全库共享不进单书文件夹 | `workspace/market-radar/`（未初始化项目自动落入 `<项目根>/market-radar/`） |

## 双运行模式（自适应当前智能体环境）

- **完整模式（具备文件与终端工具）**：维护库目录，按需调用零依赖脚本 `node <skill_dir>/scripts/novel_cli.mjs <subcommand>`（Node.js 20+，无需 `npm install`）。遇到 `ok: false` 时按 `code` 与 `message` 修正后重试，绝不跳过门禁硬写。
- **纯对话模式（无终端 / 无文件系统）**：按 `references/01`~`09` 模板在对话中输出资产与正文，写完后执行独立验收轮次并附“本章摘要”和“台账更新”，用文档内人工核对清单替代 CLI 校验。

## 常用 CLI 速查

| 命令 | 作用 | 典型时机 |
| --- | --- | --- |
| `init <dir> --title <书名> [--layout obsidian\|standard] [--scope long\|short] [--mode milestone\|autonomous_opening]` | 初始化作品库目录、模板与 `novel-state.yaml` | 新建作品/接入 Obsidian 库时 |
| `status <dir>` | 检查布局、进度、外部作者编辑、过期哈希与 `confirmedPlan` | 每次开工/恢复会话时 |
| `sync-hashes <dir> [--author <rel-path>] [--prev <file>] [--align-basis] [--confirm-plan]` | 同步 SHA-256、锁定作者编辑曲线节点、确认本批规划 | 作者手改笔记后或规划确认时 |
| `validate <dir>` | 校验账本、角色卡（含 Obsidian frontmatter 与外貌）、曲线、卷覆盖与迁移提案 | 提交设定/大纲/角色后 |
| `check-overlap <prev-md> <draft-md> [--threshold 0.6]` | 归一化前缀重叠率与 12-gram 复演检测（≥阈值返回 exit 2） | Critic 验收前 |
| `check-style <draft-md> [--max-similes-per-1k 3] [--extra-cliches 词1,词2]` | 扫描 AI 套话（含情绪告知）、“不是……而是……”、比喻密度、结尾哲理拔高与注水对话标签/长段建议 | Writer 完稿后 / Critic 验收前 |
| `assemble-context <dir> [--chapter N] [--role writer\|critic] [--brief "..."] [--out <path>]` | 一键组装 9 层权威上下文包（含张力窗口、人物卡、台账、生效迁移约束与最近偏好） | 写单章或独立 Critic 验收前 |
| `commit-chapter <dir> --chapter <N> --text <draft> --critic <json> [--title <章名>] [--force-unconfirmed]` | 事务式门禁提交（失败自动回滚）+ 写正文 + 合并账本 + 建新角色卡 + 同步 Obsidian 台账与 `00_作品总览.md` | Critic 给出 `accepted` 后 |
| `advance-volume <dir> [--volume N]` | 推进到下一卷并清空旧卷 `confirmedPlan` | 卷末收束切新卷时 |
| `set-phase <dir> --phase discovery\|writing\|completed` | 切换作品阶段（`completed` 阻止继续提交正文） | 完结归档或重开修订时 |
| `pref <dir> (--add --kind choice\|like\|dislike --value "..." [--scope novel\|global] [--excerpt "..."] \| --list [--limit 20] [--scope all\|novel\|global])` | 记录或查询作者偏好信号（最近 200 条） | 记录喜欢/雷点/选择时 |
| `sync-obsidian <dir>` | 非破坏性同步 `03_台账/*.md` 与根目录 `00_作品总览.md`（仅更新 `ani-sync` 区块） | 手工改完账本或首次同步时 |
| `stats <dir>` | 统计全书章数、总字数、章均、人物出场、伏笔回收率与张力异常 | 进度复盘时 |
| `diagnose-tension <actual-yaml> [--target <volume-yaml>]` | 独立运行 5 类张力异常诊断（`flat` 等） | 复盘/卷末体检时 |
| `verify-evidence <target> --input <json>` | 核验审查摘录或计算拆书原文字符偏移，剔除幻觉摘录 | 输出审查/拆书结论前 |
| `split-reference <source-file> --out <out-dir> [--pattern <re>] [--preset quick\|standard\|complete] [--from N] [--to M]` | UTF-8/GB18030 解码、ReDoS 安全切分、≤18k 字分批与 Token 估算 | 长篇拆书第 1 步 |
| `radar-score <observations-json> [--out <radar-yaml>]` | 校验稀疏 70 维观察，计算七大体系加权得分与推荐洞察 | 拆书第 5 步 |
| `adapt-proposal <dir> --input <json-or-yaml> [--from N] [--to M]` | 强制剥离原文 `evidence` 并生成机制迁移提案（锁定权威规划哈希） | 拆书机制迁移时 |
| `approve-adaptation <dir> --id <id> --action approve\|reject` | 审批/拒绝机制迁移提案（权威文件已变则标记 `stale`） | 作者复核原创性后 |
| `export-txt <dir> [--out <path>]` | 按序拼接已提交稳定章节（自动剥离 Obsidian frontmatter）导出纯净 TXT | 作者要求导出正文时 |
| `market-scan <dir> [--platforms p1,p2] [--sources s1,s2] [--limit 30] [--timeout 15000] [--from-file <path>] [--html] [--in-place]` | 采集番茄/起点/晋江公开榜单元数据并固定写入项目市场雷达目录，归档历史、计算变动并生成报告与交互 HTML | 更新榜单/重新扫榜（阶段一） |
| `market-status <dir> [--in-place]` | 查看当前项目榜单快照、各榜条数、最新分析是否过期（`summaryCurrent`）与历史数量 | 检查是否需更新或重跑分析时 |
| `market-history <dir> [--captured-at <iso>] [--in-place]` | 列出历史扫榜快照，或读取指定时间的快照与分析 | 复盘/复用历史榜单时 |
| `market-context <dir> [--captured-at <iso>] [--preset full\|balanced] [--platforms ...] [--sources ...] [--include-ids ...] [--exclude-ids ...] [--keyword ...] [--category ...] [--top <N>] [--in-place]` | 按平台/榜单/预设/关键词/分类/单本 ID 筛选去重并导出待分析元数据上下文 | 确认范围后开始 AI 分析前（阶段二） |
| `market-save-summary <dir> --input <json-path> [--captured-at <iso>] [--sources ...] [--selected-ids ...] [--no-strict-evidence] [--html] [--in-place]` | 校验 JSON 结构与证据锚点（剔除幻觉），保存题材观察/感觉卡/开书指令并刷新报告与 HTML | AI 扫榜分析完成后（阶段二） |
| `market-quickstart <dir> --pick <id\|label\|index> [--mode guided\|autonomous_opening] [--captured-at <iso>] [--record-pref] [--in-place]` | 选取题材信号或感觉卡生成带原创声明的开书提示词，并可选记录到项目偏好文件 | 选定榜单方向准备开书时 |
| `market-export-html <dir> [--captured-at <iso>] [--out <path>] [--in-place]` | 导出零依赖可交互 HTML 选书与开书方向面板（含过期分析提醒） | 浏览筛选榜单或展示分析结果时 |

## 异常与恢复原则

- 发现外部编辑或 `FILE_STALE`：重新读取磁盘文件并运行 `status` 核对差异，绝不直接覆盖用户在 Obsidian 中的手写修改。
- 第 2 次重写仍未通过验收：立即停止，保留此前稳定章节和台账，向作者报告证据与卡点。
- `autonomous_opening` 中断恢复：先读 `novel-state.yaml`，不重复创建已有文件与已完成章节，从权威 `nextChapter` 补齐至第 3 章后停止并切回 `milestone`。
