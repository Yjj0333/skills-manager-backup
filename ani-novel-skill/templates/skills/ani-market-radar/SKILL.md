---
name: ani-market-radar
description: >-
  中文网文热门题材雷达与两步式扫榜分析 Skill（零依赖 Node CLI）：
  采集番茄小说、起点中文网、晋江文学城公开榜单元数据并固定写入项目目录（Obsidian 多书库放最外层共享），
  支持历史归档、变动对比、两步式范围确认、独立只读 AI 题材与感觉卡分析、证据门禁、交互式 HTML 选书与一键开书提示词。
  Triggers: 扫榜, 扫榜分析, 更新榜单, 重新扫榜, 刷新榜单, 开始AI分析, 基于榜单分析,
  热门题材雷达, 榜单分析, 番茄榜单, 起点榜单, 晋江榜单, 市场趋势, 题材雷达,
  market radar, ranking scan.
---

# ANI 热门题材雷达与扫榜分析

零运行时依赖（Node.js 20+）的网文公开榜单雷达模块。详细流程、JSON 契约与筛选参数见 [09-market-radar.md](./references/09-market-radar.md)。

## 五条铁律

1. **只采公开元数据，严禁抓正文**：仅采集书名、作者、分类、热度标签、排名与公开来源链接；严禁抓取章节内容，严禁模仿或复制榜单作品的专名、设定组合或情节。
2. **扫榜必入当前项目（禁写临时目录）**：
   - **Obsidian 多书库**：第一层是相互独立的各小说文件夹，**扫榜只放最外层库根目录**（`<Vault>/00_市场雷达/` 放报告与交互 HTML + `<Vault>/.ani-novel/market-radar/` 放 YAML 快照与历史），绝不写入单本小说目录。
   - **Standard 布局** → `workspace/market-radar/`；**普通未初始化项目** → `<项目根>/market-radar/`；严禁写入 `/tmp` 或 Agent 缓存目录。
3. **两步式扫榜（先汇报，等确认，再分析）**：除非用户同一句话明确说「更新榜单并直接全量分析」，否则说「更新榜单 / 扫榜」先执行 `market-scan --html`，汇报各榜识别条数、较上次变动与产出路径后**停下来等待用户确认分析范围**（全量、均衡 Top 10、按平台/榜单/关键词/分类或 HTML 勾选）。
4. **独立只读 AI 分析 + 证据门禁**：确认范围后，通过 `market-context` 提取筛选后的元数据，以独立只读分析角色输出严格 JSON（`overview` + 2–4 个 `genres` + 恰好 4 张 `feelCards`，含非成功保证声明、禁“必火/稳爆”），再经 `market-save-summary` 核验落盘（校验失败最多自动修复重试 1 次）。
5. **非破坏性同步与自然简体中文**：Markdown 报告仅更新 `<!-- ani-sync:start/end -->` 区块，绝不覆盖用户手写笔记；对外输出使用自然具体的简体中文。

## CLI 速查（`node <skill_dir>/scripts/market_cli.mjs <cmd>`）

| 命令 | 作用 | 时机 |
| --- | --- | --- |
| `market-scan <dir> [--platforms ...] [--sources ...] [--limit 30] [--from-file <path>] [--html]` | 采集 6 榜公开元数据、归档历史、计算变动并输出报告与交互 HTML | 阶段一：扫榜 |
| `market-status <dir>` | 查看快照、各榜条数、最新分析是否过期（`summaryCurrent`）与历史数 | 检查状态 |
| `market-history <dir> [--captured-at <iso>]` | 列出历史快照或读取指定历史快照与分析 | 复盘往期 |
| `market-context <dir> [--preset full\|balanced] [--platforms ...] [--sources ...] [--include-ids ...] [--exclude-ids ...] [--keyword ...] [--category ...] [--top N]` | 按确认范围筛选去重，导出待分析上下文 | 阶段二前 |
| `market-save-summary <dir> --input <json> [--sources ...] [--selected-ids ...] [--html]` | 校验 JSON 与证据锚点，落盘报告/开书指令并刷新 HTML | 阶段二后 |
| `market-quickstart <dir> --pick <id\|label\|index> [--mode guided\|autonomous_opening] [--record-pref]` | 选卡生成原创开书提示词，可选记录项目偏好 | 选卡开书 |
| `market-export-html <dir> [--captured-at <iso>] [--out <path>]` | 重新导出交互式 HTML 面板 | 刷新面板 |

> 选卡后可将 `market-quickstart` 提示词交给 `ani-novel-writer` 在独立小说目录立项。详细流程与 JSON 契约见 [09-market-radar.md](./references/09-market-radar.md)。
