# ani-novel-skill

跨智能体通用的中文长篇/短篇小说创作、Obsidian 知识库管理与长篇拆书 Skill。

核心特性：

- **Obsidian 知识库一等支持（默认布局）**：原生维护 `00_设定/`、`01_大纲/`、`02_正文/`、`03_台账/`，支持 YAML frontmatter、`[[双链]]` 互链与 `<!-- ani-sync:start/end -->` 防覆盖同步块，机器状态收拢于 `.ani-novel/` 不污染图谱；同时 100% 兼容 `--layout standard` 工程目录。
- **长篇与短篇自适应**：长篇走完整分卷、5–10 章小高潮、张力曲线与独立 Critic 闭环；短篇可跳过分卷与复杂曲线快速成稿。
- **可控写作与强去 AI 味**：写前先列 3–5 节拍（beats），日常默认每次只写 1 章（2000–2500 字，下限 1800 字）且不擅自续写；内置分层红线（禁用套话/高敏词/机械句式、弱模板词按预算、破折号单章清零、段控 15–45 字（手机 1–3 排，46–75 字/4–5 排每章最多 3 处，硬上限 75 字/5 排；一句完整动作或对话单段、对话前后动作 ≤1 句、段间空一行、关键反转/打脸台词单段置首）、比喻密度与结尾顿悟拔高检测）与人类区间口径（单次自然用词保留，不逐词清零），并支持草稿阶段调用导入的去 AI 味 Skill 辅助；重大转折（死亡/CP/结局）走征询门禁。新书新章默认同步生成番茄上传版（短标题 4–10 字、硬上限 12、禁长标题与对称/双半句、绝不超过 25 字；`05_番茄上传版/第N卷 卷名/第NNN章_短标题.txt`；5 项交付前自检）；开书前按 `references/10` 选定番茄签约路线（A 完本/半连载、B 连载、C 短篇）与卡档字数，并内置《投稿前必查》9 条审稿红线自检。**硬门禁已闭环**：`commit-chapter` 自动重跑 `check-style` 与单章字数（1800–2500）校验，`check-overlap` 支持 `--against N|all` 跨章查重，`audit-upload` 一键审计番茄上传版并汇总全书破折号，`init --genre workplace`/`set-genre` 持久化题材后自动启用职场类阈值，专名复读按人物卡/台账名表检测；词表与阈值统一收敛在 `scripts/lib/platform-rules.mjs`。**提示词与质量工具链（P0/P1/P2）**：`build-prompt` 生成 Writer/Critic/Verifier/Repair 合同；`rule-cards` 启用 15 张作者写作规则卡预设；`apply-verifier` 做高风险结论有限二审；`check-style`/`check-overlap`/`audit-upload` 返回 `repairInstructions` 定向微修；`clean-draft` 清洗模型元信息；`snapshot-draft`/`list-drafts`/`show-draft` 留存草稿快照；`style-sample` 注入样章笔风；`gacha-prompt` 生成 A/B 候选提示词；`golden3-audit` 做黄金三章诊断。**整卷全自动**：`auto-volume` 状态机（preflight/start/next/submit/review/upload/close）逐章强制门禁并同步番茄上传版，每 10 章与卷末做证据核验复审，卷末写运行报告后停在 `awaiting_author`，不自动跨卷。
- **独立 Critic 验收与连续性防幻觉**：9 层上下文组装、防复演守卫、最多 2 次质量重写、账本自动合并人物状态/时间线/伏笔/物品与能力变化、5 类张力异常诊断。
- **改稿与审查**：改稿先按节奏/人物/逻辑/文风举证诊断再修改；项目审查自动核验摘录剔除幻觉；TXT 导出自动剥离 Obsidian frontmatter。
- **6 步分层长篇拆书 & 70 维结构雷达 & 反抄袭机制迁移**：剥离原文证据后再适配到目标作品限定章节。
- **热门题材雷达与两步式扫榜分析（覆盖番茄全 74 分类子榜 + 起点/晋江）**：说「更新榜单」即默认采集番茄男/女频 37 个细分分类 × 新书/阅读双榜（**74 子榜 ≈ 740 本**，含数值 `在读`、字数、连载状态与公开热词标签，`book-cache.json` 去重缓存二次扫榜秒级完成，全源失败自动保留旧快照）及起点/晋江公开榜单元数据，固定写入当前项目目录（Obsidian 多书库放最外层 `00_市场雷达/`）；提供跨榜汇总/分榜视图、5万+黄金在读与 13–15 字黄金书名快筛、高频卖点热词过滤与排名升幅趋势，确认范围后执行独立只读分析与 `market-quickstart --record-pref` 衔接开书。
- **零外部依赖 CLI**：纯 Node.js 20+ ESM 模块化脚本（含事务回滚、9 层上下文预算组装、提示词合同、有限二审、规则卡、草稿清洗与快照、偏好记录、跨卷/完结、全书统计与上传版审计），无终端时亦可纯 Markdown 闭环运行。

## 热梗雷达

可直接说“找近两天抖音、小红书适合职场互怼的梗，给三个能选的例子，先别写”。`ani-meme-radar` 按场景给出带来源的候选和原创用法。回复“把第 2 个用在这本书第 5 章”或“0，跳过”。开书时 `init --prepare-memes` 一次准备共享三库和本书榜单，普通写章和整卷自动只做本地匹配。已有书用 `node scripts/meme_cli.mjs prepare ./my-book`。手动有好梗再选，整卷自动按风格择优。

```bash
node scripts/meme_cli.mjs scan --platforms douyin,xiaohongshu --days 2
node scripts/meme_cli.mjs scan ./my-obsidian-book --scene "职场 反击"
node scripts/meme_cli.mjs list ./my-obsidian-book
```

优先使用已配置的开源 SearXNG（`SEARXNG_URL`），未配置时直接读取开源公开榜单。支持离线导入、按章预选与撤回。仅把作者选过的原创用法交给本章 Writer。详见 [15 热梗雷达](./references/15-meme-radar.md)。

## 模块化套件（一个路由和七个专职 Skill）

使用 Node.js 20+ 执行 `node scripts/build-skills.mjs`。根目录是源码，`skills/` 中的八个自包含包可以独立安装。安装整包可保留根入口，入口预算为 3,000 字。只修改模板、公共片段、根脚本及参考文档，再运行构建同步生成物。

| Skill | 职责 | 字数下限–上限 | references | 脚本 |
| --- | --- | ---: | --- | --- |
| `ani-novel-router` | 读进度、引导、分派单个目标 | 1,300–2,600 | 无 | novel_cli，仅限 workflow-next |
| `ani-market-radar` | 扫榜、分析、选卡 | 1,400–2,800 | 09 | market_cli |
| `ani-meme-radar` | 查社交热梗、选用本章笑点与撤回 | 1,400–2,800 | 15 | meme_cli |
| `ani-novel-deconstruct` | 70 维拆解与原创机制迁移 | 1,450–2,900 | 06 | deconstruct_cli |
| `ani-novel-plan` | 建库、立项、蓝图、台账、确认计划与卷推进 | 1,400–2,800 | 01、02、03、07、08、13 | novel_cli |
| `ani-novel-draft` | 写章、预检、验收、黄金三章与定向修稿 | 1,400–2,800 | 04、12 | novel_cli |
| `ani-novel-auto` | 授权前三章、整卷状态机与卷末抽检 | 1,400–2,800 | 11、04、12 | novel_cli |
| `ani-novel-publish` | 跨章审查、签约、导出、真实发布 | 1,400–2,800 | 05、10、14、07 | novel_cli |

每个包独立携带自己的 CLI 依赖。公共交接模板限制在 250 字内，构建时替换 `<!-- INCLUDE:handoff-footer -->` 后计数。去 BOM、统一 LF，按 Unicode 码点统计。低于上限一半会报告 `SKILL_MD_TOO_SHORT`，超过上限直接失败，不截断正文。只更新清单内的文件，八包完成后仅移除显式废弃的旧写作包，保留所有第三方目录。

### 只读查询下一步

```bash
node scripts/novel_cli.mjs workflow-next ./my-obsidian-book
```

`workflow-next` 只读取指定作品目录，不创建锁、不落盘、不调用模型。成功返回 `ok`、`currentState`、`recommendedSkill`、`action`、`reason`、`copyablePrompt`、`alternatives`。每个备选含 `skill`、`action`、`copyablePrompt`。总路由只可执行这一条只读查询，写操作交给确认后的专职阶段。

- 无作品时先立项。当前卷整卷运行优先使用状态机的真实动作，包括暂停、阻断与等待作者抽检。即使已标记完结，`awaiting_author` 仍先看卷报。中止的旧运行不接管路由。
- 手动报告有有效阻断时先定向修稿。迁移提案按 `proposed` 识别。已完结走交付，已授权开篇按 `nextChapter` 补齐第 1–3 章。第三章后自动切回 milestone，缺后续计划时先确认计划，再做黄金三章诊断。
- 长篇按卷计划和曲线哈希检查确认，短篇免分卷。每卷按已提交章数每十章审查，卷末优先覆盖全卷。通过后请作者抽检再推进。其余写作态交单章验收，整卷自动仅从卷首启动。
- 手动审查由 Draft / Publish 将带范围与章节哈希的最终 Markdown 报告保存到本书 reviews，格式见 [05](./references/05-project-review-and-export.md) 与 [12](./references/12-prompt-contracts.md)。无元数据的旧报告静默跳过。阻断时按报告修稿，哈希变化后复审原范围。自动运行仍由 `auto-volume review` 管理。

## 目录结构

```text
ani-novel-skill/
├─ SKILL.md                                     # 兼容整包入口
├─ README.md                                    # 使用说明
├─ templates/partials/handoff-footer.md          # 统一的末行交接协议
├─ templates/skills/*/SKILL.md                  # 八个子包模板
├─ skills/                                      # 八个自包含包和用户自有目录
├─ references/
│  ├─ 01-discovery-and-market.md                # 立项提问、短/长篇选题、市场感觉卡与全自动前三章
│  ├─ 02-blueprint-ledger-characters.md         # 世界观、总纲/双蓝图、Obsidian 人物卡与连续性台账
│  ├─ 03-volume-and-tension.md                  # 分卷大纲、章节卡、高潮节奏与张力曲线诊断
│  ├─ 04-chapter-production-and-critique.md     # 3–5 节拍、去 AI 味规范、独立 Critic 与原子提交
│  ├─ 05-project-review-and-export.md           # 改稿协议、证据驱动审查与纯净 TXT 导出
│  ├─ 06-deconstruction-and-adaptation.md       # 分层拆书、70 维结构雷达与反抄袭机制迁移
│  ├─ 07-file-contracts-and-schemas.md          # Obsidian & Standard 双布局完整模板
│  ├─ 08-obsidian-vault.md                      # Obsidian 知识库规范、双链约定与防覆盖同步
│  ├─ 09-market-radar.md                        # 热门题材雷达、扫榜分析与 HTML 选书工作流
│  ├─ 10-fanqie-signing-and-publishing.md       # 番茄签约路线、卡档字数、投稿运营与审稿红线
│  ├─ 11-auto-volume.md                         # 整卷全自动状态机、节点复审与卷末报告
│  ├─ 12-prompt-contracts.md                    # Prompt 合同、上下文预算、诊断修复、草稿清洗与快照、文风母本、抽卡
│  ├─ 13-rule-card-presets.md                   # 作者写作规则卡（15 张老白同款预设）的启用与注入
│  ├─ 14-fanqie-publisher-bridge.md             # 番茄两阶段发布合同
│  └─ 15-meme-radar.md                          # 公开搜梗、按章选用与撤回
├─ scripts/
│  ├─ build-skills.mjs                          # 零依赖子 Skill 自包含打包构建脚本
│  ├─ novel_cli.mjs                             # 全量零依赖 Node.js ESM CLI
│  ├─ market_cli.mjs                            # 专职市场雷达 CLI（7 个子命令）
│  ├─ meme_cli.mjs                              # 开书备库、本地推荐与用梗管理
│  ├─ deconstruct_cli.mjs                       # 专职拆书与迁移 CLI（5 个子命令）
│  └─ lib/
│     ├─ common.mjs                             # 共享工具、frontmatter、参数解析与单一 CliError
│     ├─ simple-yaml.mjs                        # 零依赖 YAML 解析/序列化器
│     ├─ workflow-next.mjs                      # 只读下一步建议与手动审查报告识别
│     ├─ auto-volume.mjs                        # 整卷自动状态机和只读预览
│     ├─ novel-store.mjs                        # 双布局、事务回滚、上下文组装、偏好、统计与总览仪表盘
│     ├─ prose-style.mjs                        # 防复演与增强去 AI 味诊断（含 repairInstructions）
│     ├─ prompt-contracts.mjs                   # Writer/Critic/Verifier/Repair 提示词合同与上下文预算
│     ├─ rule-cards.mjs                         # 作者写作规则卡解析、预设与注入
│     ├─ meme-sources.mjs                       # SearXNG、公开热榜与离线来源
│     ├─ meme-radar.mjs                         # 识别、去重、排序与缓存
│     ├─ meme-selection.mjs                     # 单书单章选择、撤回和上下文读取
│     ├─ verifier.mjs                           # 有限二审合并与覆盖率校验
│     ├─ draft-cleaning.mjs                     # 模型输出清洗（围栏/推理块/开场白/自检）
│     ├─ draft-snapshots.mjs                    # 草稿快照读写与最近 10 个留存
│     ├─ tension.mjs                            # 张力曲线校验、锁定节点与 5 类异常诊断
│     ├─ deconstruction.mjs                     # ReDoS 安全切分、70 维雷达与反抄袭迁移生命周期
│     └─ market-radar.mjs                       # 零依赖扫榜解析、跨期对比、关键词筛选与 HTML 渲染
└─ tests/
   └─ *.test.mjs                                # 基于 node:test 的完整自动化测试
```

## Obsidian 多书库目录示例（默认布局）

第一层为相互独立的各本小说文件夹，只有市场雷达位于最外层全库共享：

```text
<你的 Obsidian 小说库>/                  # 最外层（含 .obsidian/）
├─ 00_市场雷达/                          # 全库唯一共享扫榜报告与交互 HTML（不放进单书目录）
│  ├─ 最新榜单快照.md
│  ├─ 最新题材分析.md
│  └─ 热门题材雷达.html
├─ .ani-novel/market-radar/              # 隐藏目录：榜单快照、历史归档与题材分析 YAML
├─ 《旧仓账本》/                         # 第一层：单本小说独立文件夹
│  ├─ 00_作品总览.md                     # 自动同步仪表盘（进度/字数/双链/伏笔/张力）
│  ├─ 00_设定/
│  │  ├─ 世界观.md
│  │  └─ 人物/林辰.md                    # frontmatter: id, tags: [人物], 别名, 阵营, 状态
│  ├─ 01_大纲/
│  │  ├─ 总纲.md
│  │  └─ 第1卷.md
│  ├─ 02_正文/
│  │  └─ 第001章_雨夜旧仓.md
│  ├─ 03_台账/
│  │  ├─ 人物状态.md                     # 自动同步 <!-- ani-sync --> 区块，保留手写笔记
│  │  ├─ 时间线.md
│  │  └─ 伏笔.md
│  ├─ 04_资料与审查/{reviews/, deconstruction/, exports/}
│  ├─ 05_番茄上传版/                      # fanqie-publisher 扫描根：只放卷子文件夹与单章 .txt
│  │  └─ 第1卷 卷名/第001章_短标题.txt
│  ├─ 06_发布辅助/                        # 对照表、合并 TXT、上传脚本（禁止放进上传扫描目录）
│  └─ .ani-novel/                        # 单书状态、账本、张力曲线、偏好与迁移提案
└─ 《第二本书》/                         # 第一层：另一本完全独立的小说文件夹
   └─ ...
```

## 运行测试

```bash
node scripts/build-skills.mjs
node --test tests/*.test.mjs
```

## CLI 常用命令

```bash
# 初始化 Obsidian 布局小说库（默认）
node scripts/novel_cli.mjs init ./my-obsidian-book --title "旧仓账本" --layout obsidian

# 初始化传统标准工程布局
node scripts/novel_cli.mjs init ./my-std-book --title "旧仓账本" --layout standard

# 状态检查、哈希同步与规划确认
node scripts/novel_cli.mjs status ./my-obsidian-book
node scripts/novel_cli.mjs validate ./my-obsidian-book
node scripts/novel_cli.mjs sync-hashes ./my-obsidian-book --align-basis --confirm-plan

# 写前/验收前 9 层上下文组装、防复演与去 AI 味检查
node scripts/novel_cli.mjs assemble-context ./my-obsidian-book --role writer
node scripts/novel_cli.mjs check-overlap ./prev.md ./draft.md
node scripts/novel_cli.mjs check-style ./draft.md [--extra-cliches "词1,词2"]

# 原子提交章节（事务回滚保护，同步 03_台账/*.md 与 00_作品总览.md）
node scripts/novel_cli.mjs commit-chapter ./my-obsidian-book --chapter 1 --title "雨夜旧仓" --text ./draft.md --critic ./critic.json

# 提示词合同、规则卡、草稿清洗/快照、抽卡与黄金三章诊断
node scripts/novel_cli.mjs build-prompt ./my-obsidian-book --role writer --task write_chapter --chapter 1 --out prompt.md
node scripts/novel_cli.mjs apply-verifier ./my-obsidian-book --critic ./critic.json --verifier ./verifier.json --out ./merged.json
node scripts/novel_cli.mjs golden3-audit ./my-obsidian-book --out golden3-prompt.md
node scripts/novel_cli.mjs clean-draft ./draft.md --out ./draft.clean.md
node scripts/novel_cli.mjs snapshot-draft ./my-obsidian-book --chapter 1 --draft ./draft.md --reason "external-polish"
node scripts/novel_cli.mjs style-sample ./my-obsidian-book --set "样章片段"
node scripts/novel_cli.mjs gacha-prompt ./my-obsidian-book --chapter 1 --focus opening
node scripts/novel_cli.mjs rule-cards ./my-obsidian-book --preset original-12

# 跨卷推进、完结归档、偏好记录与全书统计
node scripts/novel_cli.mjs advance-volume ./my-obsidian-book
node scripts/novel_cli.mjs set-phase ./my-obsidian-book --phase completed
node scripts/novel_cli.mjs pref ./my-obsidian-book --add --kind like --value "强智斗弱说教"
node scripts/novel_cli.mjs stats ./my-obsidian-book

# 手动刷新 Obsidian 03_台账/*.md 与 00_作品总览.md（不覆盖手写笔记）
node scripts/novel_cli.mjs sync-obsidian ./my-obsidian-book

# 独立张力诊断、证据核验、拆书切分、雷达计分、反抄袭迁移与纯净导出
node scripts/novel_cli.mjs diagnose-tension ./actual.yaml --target ./volume-tension.yaml
node scripts/novel_cli.mjs verify-evidence ./my-obsidian-book --input ./findings.json
node scripts/novel_cli.mjs split-reference ./ref.txt --out ./ref-out --preset standard
node scripts/novel_cli.mjs radar-score ./observations.json --out ./ref-out/radar.yaml
node scripts/novel_cli.mjs adapt-proposal ./my-obsidian-book --input ./proposal.json
node scripts/novel_cli.mjs approve-adaptation ./my-obsidian-book --id <id> --action approve
node scripts/novel_cli.mjs export-txt ./my-obsidian-book

# 热门题材雷达与两步式扫榜分析（固定写入当前项目市场雷达目录）
# 导出码字老白·写书台可导入的单书工程备份 JSON（只读原稿）
node scripts/novel_cli.mjs export-laobai-json ./my-obsidian-book --channel male --mode 连载模式

# 热门题材雷达与两步式扫榜分析（固定写入当前项目市场雷达目录）
node scripts/novel_cli.mjs market-scan ./my-obsidian-book --html
node scripts/novel_cli.mjs market-status ./my-obsidian-book
node scripts/novel_cli.mjs market-context ./my-obsidian-book --preset balanced
node scripts/novel_cli.mjs market-save-summary ./my-obsidian-book --input ./summary.json --html
node scripts/novel_cli.mjs market-quickstart ./my-obsidian-book --pick 1 --mode guided --record-pref
node scripts/novel_cli.mjs market-history ./my-obsidian-book
node scripts/novel_cli.mjs market-export-html ./my-obsidian-book
```
