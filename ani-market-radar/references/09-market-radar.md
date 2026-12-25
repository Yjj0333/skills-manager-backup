# 09 · 热门题材雷达与扫榜分析（基于 `ani-book-agent` 两步式闭环）

> 适用场景：作者说「更新榜单」「重新扫榜」「帮我扫一下最新榜单」「开始 AI 分析」「打开热门题材雷达」时，将番茄小说、起点中文网、晋江文学城的公开榜单元数据**直接写入当前打开的小说/Obsidian 项目**，经作者确认筛选范围后，按 `ani-book-agent` 的独立只读 `market-radar-agent` 规则完成题材观察与感觉卡分析，并直接衔接「引导开书（3 候选）」或「全自动前三章开书」。

## 一、四条硬边界与反抄袭铁律

1. **扫榜必入当前项目（严禁写临时目录）**：
   - 任何扫榜快照、历史归档、Markdown 报告与交互 HTML **必须写入当前打开的项目目录**（规则见第三节）；**绝不允许**把扫榜结果写进 `/tmp`、系统临时目录或 Agent 缓存/scratch 目录敷衍了事。
2. **只采集公开榜单元数据**：
   - 仅读取并保存 `rank`（本榜排名）、`title`（书名）、`author`（作者，未公开时展示「作者未公开」）、`category`（分类）、`heatLabel`（热度/字数/在读标签）与 `sourceUrl`（公开来源链接）。**严禁抓取、存储或总结榜单作品正文或章节内容。**
3. **两步式更新与分析分离**：
   - 除非作者在同一句话中明确要求「更新榜单并直接全量分析」，否则说「更新榜单 / 重新扫榜」时**只执行阶段一（扫榜入项目 + 汇报各榜结果与变动）并在选集处停下**，等待作者确认分析范围或增删书目后再进入阶段二。
4. **证据锚定、非保证与反模仿**：
   - 所有 `genres[].evidence` 必须原样出现在本次选中的榜单元数据（书名、作者、分类、热度标签或榜单名）中，通过 `market-save-summary` 确定性校验（`MARKET_EVIDENCE_NOT_FOUND`）。
   - `overview` 必须明确声明公开榜单信号**不是成功保证、仅供灵感参考**；禁止出现「必火 / 稳火 / 最优 / 爆款保证」等承诺。
   - 禁止建议续写、改写或模仿任何榜单作品；开书种子必须携带反模仿原创声明。

## 二、内置公开榜单源（番茄全 74 分类子榜 + 起点/晋江）

| `sourceId` | 平台（`platform`） | 榜单名称 | 公开地址 | 特殊处理 |
| --- | --- | --- | --- | --- |
| `fanqie-{gender}-{type}-{catId}` | `fanqie` | 番茄男/女频 × 新书/阅读 × 全 37 细分分类（共 **74 张子榜 ≈ 740 本**） | `https://fanqienovel.com/rank` 自动发现 `/rank/{0\|1}_{1\|2}_{catId}` | 并发 4 + 批次间隔 120ms + `book-cache.json` 7 天去重缓存（遇全源失败自动保留旧快照不覆盖）；拉取详情页非混淆书名、作者、字数、连载状态与公开标签（`在读` 数值直采），禁抓正文；`--fanqie-scope quick` 可退回旧版 2 榜 20 本 |
| `fanqie-reading` / `fanqie-new` | `fanqie` | 旧版兼容单类默认榜 | `https://fanqienovel.com/rank`、`/rank/1_1` | 显式 `--sources` 或 `--fanqie-scope quick` 时使用 |
| `qidian-new` | `qidian` | 起点中文网 · 新书榜 | `https://m.qidian.com/rank/` | 严格匹配 `新书榜第N位`，防止混入其他榜单 |
| `qidian-hot` | `qidian` | 起点中文网 · 畅销榜 | `https://m.qidian.com/rank/hotsales/` | 严格匹配 `畅销榜第N位` |
| `jinjiang-monthly` | `jinjiang` | 晋江文学城 · 月度榜 | `https://m.jjwxc.net/rank/naturalmore/5` | `gb18030` 解码；作者未公开时留空并在展示层标注「作者未公开」 |
| `jinjiang-new-author` | `jinjiang` | 晋江文学城 · 新晋作者榜 | `https://m.jjwxc.net/rank/naturalmore/29` | 同上 |

> 说明：排名只在对应子榜内有效；个别子榜故障不会丢弃成功源，失败原因会如实保存在 `sources[]` 中。番茄 74 子榜详情缓存存于 `<radarRoot>/book-cache.json`，二次日常扫榜仅拉取新上榜书目，耗时仅数秒。

## 三、项目目录定位与自适应落盘规则

在执行 `market-scan` 前，先确定目标项目目录 `<project-dir>`：
- **Obsidian 多书库（默认结构）**：第一层是彼此独立的各本小说文件夹，**只有扫榜在最外层库根目录**（`<vault>/00_市场雷达/` + `<vault>/.ani-novel/market-radar/`），全库共享、绝不放进任何单本小说文件夹。
  - 若当前打开的是 Obsidian 库根目录（含 `.obsidian/`），直接对库根目录执行 `market-scan`（**无需询问要放进哪本小说**）。
  - 即使传入的是库内第一层某本小说文件夹（其父目录含 `.obsidian/`），CLI 也会**自动上浮归位到最外层库根目录**保存扫榜，仅把该书的 `market-quickstart --record-pref` 偏好写回该小说目录。
  - 若库根目录已手工存在 `市场雷达/` 或 `market-radar/` 文件夹，优先沿用该目录名；否则默认创建 `00_市场雷达/`。
- **非 Obsidian 工作区**：若工作区下存在多个独立 Standard 小说目录且未指定目标，用 1 句话请作者确认；若当前是全新空白/普通项目根，直接传根目录，CLI 自动收拢到 `<project-dir>/market-radar/`。

CLI `resolveMarketPaths(<dir>)` 自动判断 5 种落盘模式（且已从小说 `status` 的 `untracked` 扫描中排除）：

| 模式 | 探测条件 | 机器数据（YAML） | 人类报告与交互 HTML | 偏好记录 |
| --- | --- | --- | --- | --- |
| `obsidian-vault` | 目标目录或其**父目录**存在 `.obsidian/`（多书库最外层共享） | `<vault>/.ani-novel/market-radar/` | `<vault>/00_市场雷达/`（或已有 `市场雷达/` / `market-radar/`） | 传入已初始化单书目录时记入单书 `.ani-novel/author-preferences.yaml`，否则记入 `<vault>/.ani-novel/author-preferences.yaml` |
| `obsidian` | 独立单书 Obsidian 布局（有 `.ani-novel/novel-state.yaml` / `00_设定/` / `04_资料与审查/`，且父目录无 `.obsidian/`） | `<dir>/.ani-novel/market-radar/` | `<dir>/00_市场雷达/`（`最新榜单快照.md`、`最新题材分析.md`、`热门题材雷达.html`） | `<dir>/.ani-novel/author-preferences.yaml` |
| `standard` | 存在 `novel-state.yaml` | `workspace/market-radar/` | `workspace/market-radar/`（`latest-snapshot.md`、`latest-summary.md`、`market-radar.html`） | `workspace/author-preferences.yaml` |
| `project` | 普通/未初始化项目根（目录名非 `market-radar`） | `<project>/market-radar/` | `<project>/market-radar/`（`latest-snapshot.md`、`latest-summary.md`、`market-radar.html`） | `<project>/market-radar/author-preferences.yaml` |
| `standalone` | 目录名本身为 `market-radar` 或显式传 `--in-place` | `<dir>/` | `<dir>/` | `<dir>/author-preferences.yaml` |

所有 Markdown 报告均使用 `<!-- ani-sync:start --> ... <!-- ani-sync:end -->` 防覆盖同步块，块外手写笔记永久保留。

---

## 四、两步式完整执行协议（Full Mode）

### 阶段一：更新榜单 → 写入当前项目 → 停点汇报

当作者说「更新榜单」「重新扫榜」「扫一下番茄/起点/晋江榜单」时：

1. **立即联网扫榜并写入项目**（同时生成交互选书 HTML，默认覆盖番茄全 74 分类子榜 + 起点/晋江）：
   ```bash
   # 全量扫榜（番茄男/女频 37 类 × 新书/阅读 = 74 子榜 ≈ 740 本 + 起点 + 晋江）
   node <skill_dir>/scripts/market_cli.mjs market-scan <project-dir> --html

   # 按频道/榜单/分类定向加速（如仅扫番茄女频新书 18 类 ≈ 180 本）
   node <skill_dir>/scripts/market_cli.mjs market-scan <project-dir> --platforms fanqie --fanqie-channel female --fanqie-boards new --html
   node <skill_dir>/scripts/market_cli.mjs market-scan <project-dir> --platforms fanqie --fanqie-categories 玄幻言情,现言脑洞,豪门总裁 --html

   # 轻量兼容模式（旧版番茄默认 2 榜 20 本） / 强制刷新详情缓存
   node <skill_dir>/scripts/market_cli.mjs market-scan <project-dir> --fanqie-scope quick --html
   node <skill_dir>/scripts/market_cli.mjs market-scan <project-dir> --refresh-cache --html
   ```
   - CLI 会自动将旧快照与旧分析归档进 `history/<timestamp>/`，保证时间戳单调递增，计算 `diffFromPrevious`（新上榜/下榜/`rankDelta`/飙升榜），并输出 `trends`（5万+黄金在读、13–15字黄金书名占比、活跃赛道与高频卖点热词 Top 20）。
   - 若此前已有分析报告，刷新后 `summaryCurrent` 自动变为 `false`，且交互 HTML 顶部会出现「榜单已更新，请重新勾选并开始 AI 分析」提示条。
2. **向作者汇报阶段一结果**（清晰、紧凑、可直接点选）：
   - **项目落盘位置**：列出写入的快照 Markdown、交互 HTML（`热门题材雷达.html` / `market-radar.html`）与 YAML 路径。
   - **各榜采集情况**：展示 6 榜各自识别条数、总可选本数、失败源说明（如有），以及 `diffFromPrevious` 较上次快照的新增/下榜变化（如有）。
   - **代表作品预览**：按榜列出前排书名/作者（或全部精简清单），方便作者直接口头指定增删。
3. **阶段一硬停点（等待确认范围）**：
   - 用一句轻量引导请作者选择分析范围，然后**停止本轮等待回复**：
     - 「直接基于当前全部 N 本开始 AI 分析」或「按均衡预算（多榜每榜 Top 10）分析」
     - 「只分析指定平台/榜单（如番茄新书榜 + 晋江新晋作者榜）」
     - 「去掉其中某几本，或打开项目里的 `热门题材雷达.html` 勾选后点击『复制 AI 分析指令』贴回对话」

> 需要先检查当前项目是否已有最新快照或分析是否过期时，运行：
> ```bash
> node <skill_dir>/scripts/market_cli.mjs market-status <project-dir>
> ```

---

### 阶段二：按确认范围抽取上下文 → 独立只读 AI 分析 → 门禁落盘 → 选卡开书

当作者确认分析范围（说「开始 AI 分析」「全部分析」「只分析番茄和晋江」「按我粘贴的 ID 分析」等）时：

#### 1. 抽取去重受限元数据上下文
```bash
# 全选（默认每榜最多 30 条，对齐截图逐本全选体验）
node <skill_dir>/scripts/market_cli.mjs market-context <project-dir>

# 均衡模式（<=6 榜每榜 Top 10；7–24 榜每榜 Top 3；>24 榜每榜 Top 2，控制分析 Token）
node <skill_dir>/scripts/market_cli.mjs market-context <project-dir> --preset balanced

# 按频道 / 榜单 / 5万+黄金在读 / 热词标签 / 13–15字黄金书名 / 排序筛选并跨榜去重
node <skill_dir>/scripts/market_cli.mjs market-context <project-dir> --channel female --board new --min-read-count 50000 --sort read --dedupe-books
node <skill_dir>/scripts/market_cli.mjs market-context <project-dir> --tag 系统,重生 --golden-title --sort delta

# 按平台 / 榜单 / 关键词 / 分类 / 逐本 ID 精确筛选
node <skill_dir>/scripts/market_cli.mjs market-context <project-dir> --platforms fanqie,jinjiang
node <skill_dir>/scripts/market_cli.mjs market-context <project-dir> --keyword 西幻,穿书 --category 奇幻
node <skill_dir>/scripts/market_cli.mjs market-context <project-dir> --include-ids id1,id2,id3
node <skill_dir>/scripts/market_cli.mjs market-context <project-dir> --sources fanqie-new --exclude-ids id9,id10
```

#### 2. 独立只读「市场题材分析 Agent」角色执行归纳（源自 `ani-book-agent`）

- **角色隔离**：具备子智能体能力时，优先将 `market-context` 返回的 `items` JSON 交给**不共享项目聊天记忆的独立只读分析子智能体**执行；单智能体环境显式切换为「市场题材分析 Agent」身份，只依据本次 `items` 做归纳，不掺入聊天记忆或外部猜测。
- **固定分析提示词契约（对齐 `ani-book-agent/src/mastra/prompts/market-radar-summary.md`）**：
  - 角色指令：「你只依据调用方提供的公开榜单元数据做题材观察。不得把排名写成成功保证，不得虚构未提供的数据，不得给出具体作品仿写方案；严格输出调用方 Schema。」
  - 直接完成归纳并输出结果，不展开或复述分析过程。
  - 规则：
    - 只使用输入中出现的书名、作者、分类、热度标签、来源和排名；不补充页面外事实。
    - `overview`：2–4 句（20–800 字）概括可见题材与阅读感觉信号，并**明确声明这不是成功保证**。
    - `genres`：**2–4 项**（校验允许 2–8 项）聚合观察，每项含 `name`（2–40 字）、`observation`（8–240 字）、`evidence`（1–5 条，必须是输入中实际出现的书名、作者、分类、热度标签或榜单名）。
    - `feelCards`：**恰好 4 张**（校验允许 4–8 张，且 `id` 唯一）彼此差异明确、可供“没有想法”的作者选择的感觉卡，每张含 `id`、`label`（2–24 字）、`prompt`（16–400 字，直接交给开书阶段的中文原创需求）、`reason`（8–160 字，说明为何来自本次公开快照）。
    - 不写具体作品的续写、改写或模仿建议；不要把任何卡片称为「最优」或「必火」。
  - 固定 JSON 形状：
    ```json
    {
      "overview": "…",
      "genres": [{ "name": "…", "observation": "…", "evidence": ["…"] }],
      "feelCards": [{ "id": "…", "label": "…", "prompt": "…", "reason": "…" }]
    }
    ```

#### 3. 确定性门禁校验 + 最多 1 次自动修复重试（对齐 `market-radar-summary-workflow.ts`）

将分析 JSON 写入临时文件并提交确定性校验与落盘（自动刷新 `genre-summary.yaml`、`history/<ts>/summary.yaml`、Markdown 分析报告与交互 HTML）：

```bash
node <skill_dir>/scripts/market_cli.mjs market-save-summary <project-dir> --input ./summary.json --selected-ids id1,id2,... --html
```

- 若返回 `INVALID_SUMMARY_JSON`、`INVALID_SUMMARY_SCHEMA` 或 `MARKET_EVIDENCE_NOT_FOUND`：
  - **自动执行最多 1 次格式/证据修复重试**（把具体 `code` 与 `details` 反馈给分析角色重新生成纯 JSON 并再次校验）。
  - 第 1 次修复仍未通过 → **立即停止**，不落盘残缺/幻觉报告，向作者报告具体校验卡点。
- **门禁参数治理**：`--no-strict-evidence` 仅限作者明确知情并接受“证据未逐条校验”的离线应急场景，默认严禁使用；若使用，必须把返回的 `warnings` 原样展示并说明哪些证据未核验，不得表述为已通过证据门禁。
- 若分析的是历史快照（加 `--captured-at <iso>`），CLI 只更新对应 `history/<ts>/summary.yaml`，**绝不覆盖**最新快照的 `genre-summary.yaml`。

#### 4. 向作者呈现结果并衔接选卡开书

在对话中按清晰结构输出：**本次观察**、**题材信号（附证据）**、**4 张阅读感觉卡**，以及已更新的项目报告路径，并提示作者可以直接回复编号或卡片名称进入开书：

```bash
# 提取选中方向的开书种子并同步记录作者偏好（引导 3 候选模式）
node <skill_dir>/scripts/market_cli.mjs market-quickstart <project-dir> --pick 1 --mode guided --record-pref

# 或全自动前三章开书模式
node <skill_dir>/scripts/market_cli.mjs market-quickstart <project-dir> --pick feel:growth --mode autonomous_opening --record-pref
```

取得 `picked.prompt` 后，转交 `ani-novel-writer` Skill 的 [01-discovery-and-market.md](../../ani-novel-writer/references/01-discovery-and-market.md)：
- **快速开书（`guided`）**：直接输出 3 个差异明显的原创故事候选，等作者选择。
- **全自动前三章开书（`autonomous_opening`）**：内部择优建齐开书资产并完成第 1–3 章后立即停止、切回 `milestone`。

---

## 五、历史快照复用与离线/纯对话降级

1. **查看与复用历史快照**：
   ```bash
   node <skill_dir>/scripts/market_cli.mjs market-history <project-dir>
   node <skill_dir>/scripts/market_cli.mjs market-history <project-dir> --captured-at 2026-12-20T10:30:00.000Z
   node <skill_dir>/scripts/market_cli.mjs market-export-html <project-dir> --captured-at 2026-12-20T10:30:00.000Z
   ```
2. **离线 / 沙盒 / 遇到反爬时的安全降级**（**绝不尝试绕过反爬或验证码**）：
   - 将浏览器读取或手工整理的公开榜单元数据保存为 JSON/YAML（支持完整 `{ sources, items }` 或简化 `{ items: [{ platform, rank, title, author, category, heatLabel, sourceUrl }] }`），执行：
     ```bash
     node <skill_dir>/scripts/market_cli.mjs market-scan <project-dir> --from-file ./rankings.json --html
     ```
3. **纯对话模式（无终端/无文件系统）**：
   - 作者粘贴榜单截图或书单文字，仍遵循两步确认与同一 `overview / genres / feelCards` 契约输出分析并衔接开书。
