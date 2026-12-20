# ani-novel-skill

蒸馏自开源项目 [ani-book-agent](https://github.com/ExplosiveCoderflome/ani-book-agent) 的跨智能体通用中文长篇小说创作与拆书 Skill。

它移除了原项目的 Mastra / React / LibSQL / DuckDB 运行时依赖，完整保留了经过领域测试验证的：

- 选题发动机（5 大发动机、3 候选合同、8 道质量闸门、市场感觉卡与全自动前三章开书授权）
- 文件即权威体系（`novel-state.yaml`、`book/blueprint.md`、`book/ledger.yaml`、`book/characters/*.md`、双层张力曲线）
- 卷规划与 5 类确定性张力异常诊断（`flat`、`sustained_pressure`、`weak_climax`、`late_payoff`、`deviation`）
- 串行章节生产与独立 Critic 验收（9 层上下文组装、防复演守卫、最多 2 次质量重写、原子提交）
- 目标驱动的项目审查（证据摘录核验）与纯净 TXT 导出
- 6 步分层长篇拆书流水线、7 大体系 70 维结构雷达与反抄袭机制迁移约束
- 零外部依赖的 Node.js 校验/提交脚本（`scripts/novel_cli.mjs`），同时兼容纯对话无终端智能体

## 目录结构

```text
ani-novel-skill/
├─ SKILL.md                                     # 总控路由、7 条铁律、双模式与 CLI 速查
├─ README.md                                    # 使用说明
├─ references/
│  ├─ 01-discovery-and-market.md                # 选题、市场信号开书、全自动前三章与偏好
│  ├─ 02-blueprint-ledger-characters.md         # 双蓝图、开书资产、账本与单角色档案
│  ├─ 03-volume-and-tension.md                  # 卷计划、章节卡、张力曲线与异常诊断
│  ├─ 04-chapter-production-and-critique.md     # 章节写作、独立 Critic、重写与原子提交
│  ├─ 05-project-review-and-export.md           # 通用项目审查与纯净 TXT 导出
│  ├─ 06-deconstruction-and-adaptation.md       # 分层拆书、70 维雷达与机制迁移
│  └─ 07-file-contracts-and-schemas.md          # 所有 YAML / Markdown / JSON 模板
├─ scripts/
│  ├─ novel_cli.mjs                             # 零依赖 Node.js ESM CLI（11 个子命令）
│  └─ lib/simple-yaml.mjs                       # 零依赖 YAML 解析/序列化器
└─ tests/
   └─ novel_cli.test.mjs                        # 基于 node:test 的完整自动化测试
```

## 使用方式

### 1. Coding Agent（Claude Code / Codex / Antigravity / Grok Build / Gemini CLI 等）

通过 Skills Manager 部署后，直接用自然语言提出需求即可触发，例如：

- “我想写一本都市赚钱经营类网文，先帮我出三个开书方向。”
- “全自动开书：帮我基于‘信息差博弈 + 行业悬疑’原创开书并写完前三章。”
- “初始化作品目录 `./my-novel`，帮我规划第一卷前 3 章并校验。”
- “继续写下一章，用独立 Critic 验收后再提交。”
- “帮我检查第 1–3 章的人物动机和伏笔，先出带原文证据的审查报告。”
- “把 `./ref.txt` 拆书，输出 70 维结构雷达和 3 条可迁移洞察，再适配到我的下一批 3 章。”

### 2. 纯对话 Agent（无本地文件或终端工具）

将 `SKILL.md` 与当前任务对应的 `references/*.md` 作为系统提示词或知识文件上传即可。Agent 会按相同的模板、质量闸门和验收清单在对话中完成创作与核对。

## 环境要求（仅使用 `scripts/` 时）

- Node.js `20.x` 或更高版本（推荐 `22.18+`），零第三方包依赖。
- 原生支持 UTF-8 与 GB18030 参考书解码。

## 运行测试

```bash
node --test tests/novel_cli.test.mjs
```

## CLI 常用命令

```bash
node scripts/novel_cli.mjs init ./my-novel --title "临时书名" --mode milestone
node scripts/novel_cli.mjs status ./my-novel
node scripts/novel_cli.mjs validate ./my-novel
node scripts/novel_cli.mjs sync-hashes ./my-novel --confirm-plan
node scripts/novel_cli.mjs check-overlap ./my-novel/chapters/chapter-001.md ./draft-002.md
node scripts/novel_cli.mjs commit-chapter ./my-novel --chapter 2 --text ./draft-002.md --critic ./critic-002.json
node scripts/novel_cli.mjs diagnose-tension ./my-novel/workspace/analysis/volume-001-tension-actual.yaml --target ./my-novel/volumes/volume-001-tension.yaml
node scripts/novel_cli.mjs verify-evidence ./my-novel --input ./review-findings.json
node scripts/novel_cli.mjs split-reference ./ref.txt --out ./ref-out --preset standard --from 1 --to 20
node scripts/novel_cli.mjs radar-score ./observations.json --out ./ref-out/radar.yaml
node scripts/novel_cli.mjs export-txt ./my-novel
```

## 来源与许可

本 Skill 的创作方法、领域不变量与校验规则蒸馏自 [ani-book-agent](https://github.com/ExplosiveCoderflome/ani-book-agent)（Apache-2.0）。
