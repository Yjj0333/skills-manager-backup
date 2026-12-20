---
name: ani-novel-skill
description: >-
  Distilled from ani-book-agent for end-to-end Chinese long-form web novel creation
  and reference deconstruction. Covers discovery & story engines, market-signal
  quick start (including authorized autonomous 3-chapter opening), dual-blueprint
  comparison, continuity ledger, single-file character profiles, volume planning &
  tension curves, serial chapter writing with independent Critic QA, project review
  & TXT export, hierarchical novel deconstruction with 70-dimension structure radar,
  and anti-plagiarism mechanism adaptation. Runs in dual mode: full file+CLI mode
  (zero-dependency Node.js validator/committer) or pure Markdown chat mode.
  Use when the user asks to write a novel, brainstorm a web novel premise, plan
  volumes/characters/tension curves, write/continue/critique chapters, review or
  export a book, deconstruct a reference novel, or adapt story mechanisms.
  Triggers: 写小说, 网文, 开书, 续写, 写下一章, 拆书, 仿写, 机制迁移, 张力曲线,
  角色档案, 连续性账本, 章节验收, 项目审查, 审稿, 导出TXT, novel writing, web novel.
---

# ANI 小说创作与拆书 Skill

将中文长篇网文创作、质量验收、长篇拆书与机制迁移蒸馏为一套**跨智能体通用、零运行时依赖**的方法与工具包。有终端时配合零依赖校验脚本执行确定性门禁；无终端时按同一套 Markdown/YAML 合同在对话中闭环运行。

## 七条铁律

1. **文件即权威**：先读作品文件清单与目标权威文件，再做判断与修改；绝不凭聊天记忆编造设定、章节进度或角色状态。
2. **设计与事实严格分离**：`book/characters/*.md` 与 `volumes/` 是长期设计/计划，`book/ledger.yaml` 只记录**正文已经发生**的事实。计划中的转折、背叛、死亡或秘密揭露严禁提前写入账本。
3. **作者主权与保护**：作者手工修改过的文件、标记为受保护的文件，以及 `locked: true` 的张力曲线节点，未经作者明确批准不得覆盖；不删除权威文件。
4. **先确认规划，再串行写章**：标准（`milestone`）模式下，必须先由作者确认本批卷计划与分卷张力曲线，再从 `nextChapter` 严格串行写作（默认每批 3 章，单次最多 5 章）。唯一例外是作者明确授权的 `autonomous_opening`（仅限第 1–3 章，完成或失败后立即退回 `milestone`）。
5. **Writer 与独立 Critic 严格分离**：有子智能体能力的环境，验收必须交给**不共享聊天记忆**的独立只读 Critic 子智能体；单智能体环境须显式切换为独立验收轮次，逐项举证。每章最多自动重写 2 次（`repair` / `replan`），不得放宽 `accepted` 标准；仍未通过立即停止并保留此前稳定章节。
6. **尊重文本与原创边界**：验收与拆书不加入题材道德化、平台审核或敏感尺度说教。机制迁移前**强制剥离参考书原文证据**，绝不复制专名、设定组合、情节组合或原句；参考书事实绝不写入本作账本。
7. **简体中文自然交付**：除专有名词、代码、路径与 Schema 字段外，所有面向作者的输出一律使用自然、具体、像资深网文编辑的简体中文；不套机械问卷，不倾倒内部工程术语，不把未实际执行的保存/校验声称为已完成。

## 按需加载路由表

不要一次性读取全部 `references/`。先判定用户当前意图，只加载对应模块：

| 用户意图 | 先读取 | 说明 |
| --- | --- | --- |
| 空白/模糊开书、给选题、市场榜单信号、全自动开书、记录偏好 | [01-discovery-and-market.md](./references/01-discovery-and-market.md) | 5 大故事发动机、3 候选合同、8 道质量闸门、市场感觉卡与 `autonomous_opening` |
| 对比蓝图、创建开书资产、规划/修改角色与关系、维护连续性账本 | [02-blueprint-ledger-characters.md](./references/02-blueprint-ledger-characters.md) | 双蓝图方案对比、一次性开书资产包、11 要素单角色档案、账本严苛合同、全书张力曲线 |
| 规划卷路线、生成/补齐章节卡、调整/确认分卷张力曲线、诊断张力走势 | [03-volume-and-tension.md](./references/03-volume-and-tension.md) | 章节卡 6 必含项、追加保护、锁定节点保护、确认门禁与 5 类异常诊断规则 |
| 写第一章、续写下一批、质量重写、独立 Critic 验收、提交章节 | [04-chapter-production-and-critique.md](./references/04-chapter-production-and-critique.md) | 9 层上下文组装顺序、写作规范、独立验收三态裁决、防复演守卫、原子提交清单 |
| 审查连续性/节奏/人物/伏笔/任意问题、导出纯净 TXT | [05-project-review-and-export.md](./references/05-project-review-and-export.md) | 目标即合同、分批审查、证据核验剔除幻觉项、报告模板与 TXT 导出 |
| 拆解参考小说、章节切分、70 维结构雷达、角色深研、机制迁移/仿写 | [06-deconstruction-and-adaptation.md](./references/06-deconstruction-and-adaptation.md) | 6 步分层拆书流水线、完整 7 大体系 70 维清单、剥离证据的机制迁移提案 |
| 查看或复制任意 YAML / Markdown / JSON 文件模板 | [07-file-contracts-and-schemas.md](./references/07-file-contracts-and-schemas.md) | 全部权威文件、工作文件与 Critic JSON 验收合同模板 |

## 标准作品目录与权威边界

```text
<novel-dir>/
├─ novel-state.yaml                        # 权威：生产进度、模式、确认哈希、文件保护表
├─ book/
│  ├─ blueprint.md                         # 权威：作品蓝图（改前须作者批准）
│  ├─ ledger.yaml                          # 权威：已发生事实、角色当前状态、世界规则、开放线索
│  ├─ tension-curve.yaml                   # 权威：全书目标张力曲线（progress 0→100）
│  └─ characters/<character-id>.md         # 权威：单角色长期设计（改名不改 ID）
├─ volumes/
│  ├─ volume-001.md                        # 权威：分卷计划与 ## 第 N 章 章节卡
│  └─ volume-001-tension.yaml              # 权威：分卷目标张力（逐章覆盖）
├─ chapters/
│  └─ chapter-001.md                       # 权威：已通过独立验收的稳定正文
├─ workspace/
│  ├─ ideas.md                             # 作者灵感便笺（默认受作者保护）
│  ├─ author-preferences.yaml              # 作者显式偏好（choice / like / dislike）
│  ├─ proposals/<id>.yaml                  # 修改提案与审批记录
│  ├─ reviews/review-<id>.md               # 项目审查报告（只读，不自动改稿）
│  ├─ references/adaptations/<id>.yaml     # 机制迁移提案（批准后注入限定章节）
│  └─ analysis/volume-001-tension-actual.yaml  # 实际张力观察与异常诊断
└─ exports/<title>.txt                     # 仅包含稳定正文的纯净 TXT 导出
```

## 双运行模式（自适应当前智能体环境）

### 模式 A：完整模式（具备文件读写 + 终端工具）

- 所有作品资产按上方标准目录保存在本地磁盘；修改已有受保护文件前先核对 `status` 并向作者展示差异摘要，获得批准后再写入。
- 关键校验与提交优先调用零依赖脚本 `node <skill_dir>/scripts/novel_cli.mjs <subcommand>`（Node.js 20+，无需 `npm install`；若当前路径未知，先定位本 `SKILL.md` 同级目录下的 `scripts/novel_cli.mjs`）。
- 完整输出为 JSON；遇到 `ok: false` 时按 `code` 与 `message` 修正问题后重试，绝不跳过门禁硬写。

### 模式 B：纯对话模式（无终端 / 无文件系统）

- 同样严格遵循 `references/01`~`07` 的全部规则与模板：
  - 开书后输出完整 Markdown/YAML 资产块供作者保存，后续每次写章请作者确认或贴回最新 `ledger.yaml` 与上一章结尾。
  - 每次写章后必须执行独立验收轮次（输出精简验收单：裁决、证据、重叠检查、`continuityDelta`、新角色档案、`actualTension`），未通过先重写（最多 2 次）再交付定稿与更新后的 `ledger.yaml` 增量。
  - 用各参考文档里的**人工核对清单**替代 CLI 校验。

## 常用 CLI 速查

| 命令 | 作用 | 典型时机 |
| --- | --- | --- |
| `init <novel-dir> --title <书名> [--mode milestone\|autonomous_opening]` | 初始化目录、`workspace/ideas.md` 与 `novel-state.yaml` | 新建作品时 |
| `status <novel-dir>` | 检查进度、外部作者编辑、过期哈希与 `confirmedPlan` | 每次开工/恢复会话时 |
| `sync-hashes <novel-dir> [--author <rel-path>] [--prev <file>] [--confirm-plan]` | 同步 SHA-256、标记作者保护与锁定曲线节点、确认本批规划 | 作者编辑后或规划确认时 |
| `validate <novel-dir>` | 校验账本、角色外貌、全书/分卷曲线、卷计划覆盖与迁移提案 | 提交蓝图/角色/规划后 |
| `check-overlap <prev-md> <candidate-md> [--threshold 0.6]` | 归一化前缀重叠率与 12-gram 复演检测（≥阈值返回 exit 2） | Critic 验收前 |
| `commit-chapter <novel-dir> --chapter <N> --text <draft> --critic <json> [--force-unconfirmed]` | 门禁校验 + 合并账本 + 建新角色卡 + 校验实际张力 + 诊断 + 推进 `nextChapter` | Critic 给出 `accepted` 后 |
| `diagnose-tension <actual-yaml> [--target <volume-yaml>]` | 独立运行 5 类张力异常诊断（`flat` 等） | 复盘/卷末体检时 |
| `verify-evidence <target> --input <json>` | 核验审查摘录或计算拆书原文字符偏移，剔除幻觉摘录 | 输出审查报告/拆书结论前 |
| `split-reference <source-file> --out <out-dir> [--pattern <re>] [--preset quick\|standard\|complete] [--from N] [--to M]` | UTF-8/GB18030 解码、章节切分、≤18k 字分批与 Token 估算 | 长篇拆书第 1 步 |
| `radar-score <observations-json> [--out <radar-yaml>]` | 校验稀疏 70 维观察，计算七大体系加权得分与推荐洞察 | 拆书第 5 步 |
| `export-txt <novel-dir> [--out <path>]` | 仅按序拼接已提交稳定章节为纯净 TXT | 作者要求导出正文时 |

## 异常与恢复原则

- 发现外部编辑或 `FILE_STALE`：重新读取磁盘文件并运行 `status` 核对差异，绝不直接覆盖作者修改。
- 生产中断或第 2 次重写仍未通过验收：立即停止，保留此前已提交的稳定章节和 `ledger.yaml`，向作者清楚报告卡点证据及可选处理方案（修改章节卡 / 调整目标曲线 / 人工改稿）。
- `autonomous_opening` 若在第 1–3 章中途停止：读取 `novel-state.yaml` 的权威进度，不重复创建已存在的文件或已完成章节，从 `nextChapter` 继续补至第 3 章后停止并切回 `milestone`。
