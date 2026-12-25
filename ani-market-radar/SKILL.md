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

零依赖（Node 20+）公开榜单雷达；细则与 JSON 契约见 [09-market-radar.md](./references/09-market-radar.md)。

## 五条铁律

1. **只采公开元数据，严禁抓正文**：仅采书名、作者、分类、热度标签、排名与来源链接；禁抓章节，禁模仿榜单作品专名、设定或情节。
2. **扫榜必入当前项目**：
   - **Obsidian 多书库**：第一层各书独立，**扫榜只放最外层**（`<Vault>/00_市场雷达/` + `.ani-novel/market-radar/`），禁入单书目录。
   - **Standard** → `workspace/market-radar/`；**普通项目** → `<项目根>/market-radar/`；禁写 `/tmp` 或缓存。
3. **两步式扫榜**：除非用户明确要求「更新榜单并直接全量分析」，否则先 `market-scan --html`，汇报各榜条数、变动与路径后**停下等用户确认范围**（全量/均衡 Top10/按条件或 HTML 勾选）。
4. **独立只读分析 + 证据门禁**：用 `market-context` 提取元数据，按只读角色输出严格 JSON（`overview` + 2–4 `genres` + 4 `feelCards`，含非保证声明、禁“必火/稳爆”），经 `market-save-summary` 校验落盘（失败最多修 1 次）。
5. **非破坏性同步**：报告仅更新 `<!-- ani-sync:start/end -->` 区块，禁覆盖手写笔记；输出自然简体中文。

## CLI 速查（`node <skill_dir>/scripts/market_cli.mjs <cmd>`）

| 命令 | 作用 |
| --- | --- |
| `market-scan <dir> [--platforms ...] [--fanqie-scope full\|quick] [--fanqie-channel all\|male\|female] [--fanqie-boards all\|new\|reading] [--fanqie-categories ...] [--refresh-cache] [--html]` | 阶段一：默认扫番茄全 74 子榜+起点/晋江，补全字数/标签/在读并导出 |
| `market-status <dir>` | 查看快照、条数、`summaryCurrent`、趋势与历史数 |
| `market-history <dir> [--captured-at <iso>]` | 列出或读取历史快照与分析 |
| `market-context <dir> [--preset full\|balanced] [--channel ...] [--board ...] [--min-read-count N] [--tag ...] [--golden-title] [--sort rank\|read\|delta] [--dedupe-books] [--top N]` | 阶段二前：筛选去重导出上下文 |
| `market-save-summary <dir> --input <json> [--sources ...] [--selected-ids ...] [--html]` | 阶段二后：校验落盘报告、开书指令并刷新 HTML |
| `market-quickstart <dir> --pick <id\|label\|index> [--mode guided\|autonomous_opening] [--record-pref]` | 选卡生成原创开书提示词，可选记偏好 |
| `market-export-html <dir> [--captured-at <iso>] [--out <p>]` | 重新导出交互式 HTML 面板 |

## 完成后下一步推荐（每次回复末尾必附标准 footer）

> 与 `ani-novel-router` 第 0 节共用协议：**每次回复（扫榜后、分析后、选卡后、失败/阻塞/等确认时）最后一行**都必须给唯一首选，不得省略、不得在 footer 并列多个“或”。标准格式：

```markdown
**下一步推荐**：`<目标 Skill>`｜<具体动作/原因>｜可直接复制：“<一句话术>”
```

> 作者确认前不自动跳到下一阶段；其它可选路径写在正文，不放进 footer。

- **扫榜完（等确认范围）** → `ani-market-radar`｜汇报条数/变动/路径后停下等确认｜可直接复制：“按每榜 Top 10 均衡分析”
- **来源失败/无新数据** → `ani-market-radar`｜说明失败来源与旧快照是否可用｜可直接复制：“用现有快照按均衡 Top10 分析”
- **分析 JSON 校验失败** → `ani-market-radar`｜按错误修正 JSON（最多 1 次）｜可直接复制：“按校验错误修正分析 JSON 再保存”
- **分析落盘完** → `ani-market-radar`｜选感觉卡生成原创开书提示词｜可直接复制：“用第 1 个感觉卡引导开书并记偏好”
- **选卡完** → `ani-novel-writer`｜在独立小说目录立项开书｜可直接复制：“用刚才的开书提示词在独立小说目录立项开书”
- **继续比较/导出** → `ani-market-radar`｜导出 HTML 选书面板｜可直接复制：“重新导出 HTML 选书面板”
