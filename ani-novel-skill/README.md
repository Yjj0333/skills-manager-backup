# ani-novel-skill

跨智能体通用的中文长篇/短篇小说创作、Obsidian 知识库管理与长篇拆书 Skill（蒸馏自开源项目 [ani-book-agent](https://github.com/ExplosiveCoderflome/ani-book-agent) 并融合 `novel-writer` 实用写作流与去 AI 味规范）。

核心特性：

- **Obsidian 知识库一等支持（默认布局）**：原生维护 `00_设定/`、`01_大纲/`、`02_正文/`、`03_台账/`，支持 YAML frontmatter、`[[双链]]` 互链与 `<!-- ani-sync:start/end -->` 防覆盖同步块，机器状态收拢于 `.ani-novel/` 不污染图谱；同时 100% 兼容 `--layout standard` 工程目录。
- **长篇与短篇自适应**：长篇走完整分卷、5–10 章小高潮、张力曲线与独立 Critic 闭环；短篇可跳过分卷与复杂曲线快速成稿。
- **可控写作与强去 AI 味**：写前先列 3–5 节拍（beats），日常默认每次只写 1 章（2000–3000 字）且不擅自续写；内置高频 AI 套话清单、“不是……而是……”禁令、千字比喻密度检测与重大转折（死亡/CP/结局）征询门禁。
- **独立 Critic 验收与连续性防幻觉**：9 层上下文组装、防复演守卫、最多 2 次质量重写、账本自动合并人物状态/时间线/伏笔/物品与能力变化、5 类张力异常诊断。
- **改稿与审查**：改稿先按节奏/人物/逻辑/文风举证诊断再修改；项目审查自动核验摘录剔除幻觉；TXT 导出自动剥离 Obsidian frontmatter。
- **6 步分层长篇拆书 & 70 维结构雷达 & 反抄袭机制迁移**：剥离原文证据后再适配到目标作品限定章节。
- **零外部依赖 CLI**：纯 Node.js 20+ ESM 脚本（13 个子命令），无终端时亦可纯 Markdown 闭环运行。

## 目录结构

```text
ani-novel-skill/
├─ SKILL.md                                     # 总控路由、8 条铁律、双布局与 CLI 速查
├─ README.md                                    # 使用说明
├─ references/
│  ├─ 01-discovery-and-market.md                # 立项提问、短/长篇选题、市场感觉卡与全自动前三章
│  ├─ 02-blueprint-ledger-characters.md         # 世界观、总纲/双蓝图、Obsidian 人物卡与连续性台账
│  ├─ 03-volume-and-tension.md                  # 分卷大纲、章节卡、高潮节奏与张力曲线诊断
│  ├─ 04-chapter-production-and-critique.md     # 3–5 节拍、去 AI 味规范、独立 Critic 与原子提交
│  ├─ 05-project-review-and-export.md           # 改稿协议、证据驱动审查与纯净 TXT 导出
│  ├─ 06-deconstruction-and-adaptation.md       # 分层拆书、70 维结构雷达与反抄袭机制迁移
│  ├─ 07-file-contracts-and-schemas.md          # Obsidian & Standard 双布局完整模板
│  └─ 08-obsidian-vault.md                      # Obsidian 知识库规范、双链约定与防覆盖同步
├─ scripts/
│  ├─ novel_cli.mjs                             # 零依赖 Node.js ESM CLI（13 个子命令）
│  └─ lib/simple-yaml.mjs                       # 零依赖 YAML 解析/序列化器
└─ tests/
   └─ novel_cli.test.mjs                        # 基于 node:test 的完整自动化测试
```

## Obsidian 库目录示例（默认布局）

```text
<你的 Obsidian 小说库>/
├─ 00_设定/
│  ├─ 世界观.md
│  └─ 人物/
│     └─ 林辰.md                  # frontmatter: id, tags: [人物], 别名, 阵营, 状态 + [[双链]]
├─ 01_大纲/
│  ├─ 总纲.md
│  └─ 第1卷.md
├─ 02_正文/
│  └─ 第001章_雨夜旧仓.md
├─ 03_台账/
│  ├─ 人物状态.md                 # 自动同步 <!-- ani-sync --> 区块，保留你的手写笔记
│  ├─ 时间线.md
│  └─ 伏笔.md
├─ 04_资料与审查/
│  ├─ reviews/                    # 项目审查报告（Markdown，可直接在 Obsidian 查阅）
│  ├─ deconstruction/             # 拆书报告与 70 维雷达
│  └─ exports/                    # 纯净 TXT 导出
└─ .ani-novel/                    # 隐藏目录：novel-state.yaml、ledger.yaml、张力曲线 YAML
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

# 写前/验收前防复演与去 AI 味检查
node scripts/novel_cli.mjs check-overlap ./prev.md ./draft.md
node scripts/novel_cli.mjs check-style ./draft.md

# 原子提交章节（自动合并台账并同步 03_台账/*.md）
node scripts/novel_cli.mjs commit-chapter ./my-obsidian-book --chapter 1 --title "雨夜旧仓" --text ./draft.md --critic ./critic.json

# 手动刷新 Obsidian 03_台账/*.md（不覆盖手写笔记）
node scripts/novel_cli.mjs sync-obsidian ./my-obsidian-book

# 独立张力诊断、证据核验、拆书切分、雷达计分与纯净导出
node scripts/novel_cli.mjs diagnose-tension ./actual.yaml --target ./volume-tension.yaml
node scripts/novel_cli.mjs verify-evidence ./my-obsidian-book --input ./findings.json
node scripts/novel_cli.mjs split-reference ./ref.txt --out ./ref-out --preset standard
node scripts/novel_cli.mjs radar-score ./observations.json --out ./ref-out/radar.yaml
node scripts/novel_cli.mjs export-txt ./my-obsidian-book
```

## 来源与许可

融合蒸馏自 [ani-book-agent](https://github.com/ExplosiveCoderflome/ani-book-agent)（Apache-2.0）与实用中文小说创作/Obsidian 工作流。
