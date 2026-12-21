# ani-novel-skill

跨智能体通用的中文长篇/短篇小说创作、Obsidian 知识库管理与长篇拆书 Skill（蒸馏自开源项目 [ani-book-agent](https://github.com/ExplosiveCoderflome/ani-book-agent) 并融合 `novel-writer` 实用写作流与去 AI 味规范）。

核心特性：

- **Obsidian 知识库一等支持（默认布局）**：原生维护 `00_设定/`、`01_大纲/`、`02_正文/`、`03_台账/`，支持 YAML frontmatter、`[[双链]]` 互链与 `<!-- ani-sync:start/end -->` 防覆盖同步块，机器状态收拢于 `.ani-novel/` 不污染图谱；同时 100% 兼容 `--layout standard` 工程目录。
- **长篇与短篇自适应**：长篇走完整分卷、5–10 章小高潮、张力曲线与独立 Critic 闭环；短篇可跳过分卷与复杂曲线快速成稿。
- **可控写作与强去 AI 味**：写前先列 3–5 节拍（beats），日常默认每次只写 1 章（2000–3000 字）且不擅自续写；内置高频 AI 套话清单、“不是……而是……”禁令、千字比喻密度检测与重大转折（死亡/CP/结局）征询门禁。
- **独立 Critic 验收与连续性防幻觉**：9 层上下文组装、防复演守卫、最多 2 次质量重写、账本自动合并人物状态/时间线/伏笔/物品与能力变化、5 类张力异常诊断。
- **改稿与审查**：改稿先按节奏/人物/逻辑/文风举证诊断再修改；项目审查自动核验摘录剔除幻觉；TXT 导出自动剥离 Obsidian frontmatter。
- **6 步分层长篇拆书 & 70 维结构雷达 & 反抄袭机制迁移**：剥离原文证据后再适配到目标作品限定章节。
- **热门题材雷达与两步式扫榜分析（对齐 `ani-book-agent`）**：说「更新榜单」即采集番茄小说 / 起点中文网 / 晋江文学城 6 张公开榜单元数据并**固定写入当前项目目录**（不写临时目录），展示各榜结果与较上次变动后等待确认范围；确认后以独立只读角色完成严格证据锚定分析、历史归档与交互 HTML 选书面板，支持 `market-quickstart --record-pref` 直接衔接引导开书与全自动前三章开书。
- **零外部依赖 CLI**：纯 Node.js 20+ ESM 模块化脚本（27 个子命令，含事务回滚、9 层上下文一键组装、偏好记录、跨卷/完结与全书统计），无终端时亦可纯 Markdown 闭环运行。

## 模块化套件拆分（按需启用，节省单次触发 Token）

仓库根目录保持唯一源码源（Single Source of Truth），通过 `node scripts/build-skills.mjs` 自动构建 `skills/` 下 4 个完全自包含的独立 Skill，可在 Skills Manager 中单独开关或放入同一 Preset（如 `小说创作`）：

| Skill 名称 | 角色定位 | `SKILL.md` 体量 | 携带资源 |
| --- | --- | --- | --- |
| **`skills/ani-novel-router`** | 总路由与多阶段流水线编排器（扫榜→开书、拆书→迁移→写章） | ~1.8K 字（~1,050 tokens） | 纯 Markdown 路由与共享磁盘合同 |
| **`skills/ani-market-radar`** | 番茄/起点/晋江公开扫榜、两步式范围确认、题材/感觉卡分析与交互 HTML | ~2.4K 字（~1,390 tokens） | `09-market-radar.md` + `market_cli.mjs`（仅 3 个 lib） |
| **`skills/ani-novel-writer`** | 网文全流程创作（Obsidian 双链、设定/台账、3–5 节拍、去 AI 味、Critic 验收、审查与 TXT 导出） | ~2.9K 字（~1,655 tokens） | `01~05, 07, 08` + `novel_cli.mjs` |
| **`skills/ani-novel-deconstruct`** | 6 步分层拆书、70 维结构雷达、证据偏移核验与反抄袭机制迁移 | ~2.0K 字（~1,145 tokens） | `06-deconstruction-and-adaptation.md` + `deconstruct_cli.mjs` |

> 每次修改核心脚本或参考文档后，运行 `node scripts/build-skills.mjs` 即可同步刷新全部 4 个子 Skill 目录，绝不手工复制代码。

## 目录结构

```text
ani-novel-skill/
├─ SKILL.md                                     # 兼容整包入口（已瘦身）
├─ README.md                                    # 使用说明
├─ templates/skills/*/SKILL.md                  # 4 个模块化子 Skill 的 SKILL.md 模板源
├─ skills/                                      # build-skills.mjs 生成的自包含子 Skill 包
│  ├─ ani-novel-router/                         # 总路由与多阶段编排器
│  ├─ ani-market-radar/                         # 独立扫榜与热门题材雷达
│  ├─ ani-novel-writer/                         # 独立网文全流程创作（Obsidian 默认）
│  └─ ani-novel-deconstruct/                    # 独立 70 维拆书与反抄袭迁移
├─ references/
│  ├─ 01-discovery-and-market.md                # 立项提问、短/长篇选题、市场感觉卡与全自动前三章
│  ├─ 02-blueprint-ledger-characters.md         # 世界观、总纲/双蓝图、Obsidian 人物卡与连续性台账
│  ├─ 03-volume-and-tension.md                  # 分卷大纲、章节卡、高潮节奏与张力曲线诊断
│  ├─ 04-chapter-production-and-critique.md     # 3–5 节拍、去 AI 味规范、独立 Critic 与原子提交
│  ├─ 05-project-review-and-export.md           # 改稿协议、证据驱动审查与纯净 TXT 导出
│  ├─ 06-deconstruction-and-adaptation.md       # 分层拆书、70 维结构雷达与反抄袭机制迁移
│  ├─ 07-file-contracts-and-schemas.md          # Obsidian & Standard 双布局完整模板
│  ├─ 08-obsidian-vault.md                      # Obsidian 知识库规范、双链约定与防覆盖同步
│  └─ 09-market-radar.md                        # 热门题材雷达、扫榜分析与 HTML 选书工作流
├─ scripts/
│  ├─ build-skills.mjs                          # 零依赖子 Skill 自包含打包构建脚本
│  ├─ novel_cli.mjs                             # 全量零依赖 Node.js ESM CLI（27 个子命令）
│  ├─ market_cli.mjs                            # 专职市场雷达 CLI（7 个子命令）
│  ├─ deconstruct_cli.mjs                       # 专职拆书与迁移 CLI（5 个子命令）
│  └─ lib/
│     ├─ common.mjs                             # 共享工具、frontmatter、参数解析与单一 CliError
│     ├─ simple-yaml.mjs                        # 零依赖 YAML 解析/序列化器
│     ├─ novel-store.mjs                        # 双布局、事务回滚、上下文组装、偏好、统计与总览仪表盘
│     ├─ prose-style.mjs                        # 防复演与增强去 AI 味诊断
│     ├─ tension.mjs                            # 张力曲线校验、锁定节点与 5 类异常诊断
│     ├─ deconstruction.mjs                     # ReDoS 安全切分、70 维雷达与反抄袭迁移生命周期
│     └─ market-radar.mjs                       # 零依赖扫榜解析、跨期对比、关键词筛选与 HTML 渲染
└─ tests/
   └─ novel_cli.test.mjs                        # 基于 node:test 的完整自动化测试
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
│  └─ .ani-novel/                        # 单书状态、账本、张力曲线、偏好与迁移提案
└─ 《第二本书》/                         # 第一层：另一本完全独立的小说文件夹
   └─ ...
```

## 运行测试

```bash
node --test tests/novel_cli.test.mjs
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
node scripts/novel_cli.mjs market-scan ./my-obsidian-book --html
node scripts/novel_cli.mjs market-status ./my-obsidian-book
node scripts/novel_cli.mjs market-context ./my-obsidian-book --preset balanced
node scripts/novel_cli.mjs market-save-summary ./my-obsidian-book --input ./summary.json --html
node scripts/novel_cli.mjs market-quickstart ./my-obsidian-book --pick 1 --mode guided --record-pref
node scripts/novel_cli.mjs market-history ./my-obsidian-book
node scripts/novel_cli.mjs market-export-html ./my-obsidian-book
```

## 来源与许可

融合蒸馏自 [ani-book-agent](https://github.com/ExplosiveCoderflome/ani-book-agent)（Apache-2.0）与实用中文小说创作/Obsidian 工作流。
