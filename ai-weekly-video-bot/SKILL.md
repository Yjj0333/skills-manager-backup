---
name: ai-weekly-video-bot
description: >-
  编排式 AI 科技周报与深度科普视频流水线，串联本机已安装的 ai-news-skill、video-talkcraft
  和 anything2explainer。默认模式拉取过去 7 天全球 AI 热点、筛选并核实 3–4 条重磅资讯、生成
  750–850 字（约 3 分钟）中文口播稿、通过 scripts/tts_generate.py 合成配音（优先本机 Fish
  Audio，未配置自动回退免费 edge-tts zh-CN-YunxiNeural 原速），再调用 video-talkcraft 完成字级时间戳对齐、
  Playwright 实拍原网页划重点与 Remotion 1080p 横屏渲染质检；当用户明确说“做深度科普”时切换为深度模式，
  筛选本周最重磅的 1 个 AI 话题并调用 anything2explainer 生成 3–5 分钟中文黑底 MG 科普视频。
  支持手动交互模式（默认）与无人值守模式（--auto）。
  Triggers: AI周报, AI科技周报, 本周AI热点视频, 做AI周报, AI周报盘点, 做深度科普, AI深度科普,
  单事件科普, ai-weekly-video-bot, weekly AI video, --auto.
---

# ai-weekly-video-bot — AI 周报与深度科普视频编排 Skill

本 Skill 是顶层编排器，将本机已安装的三个独立 Skill 串成端到端视频生产流水线：
- **情报采集**：`ai-news-skill`（拉取过去 7 天新闻、开源项目、社区讨论与 KOL 观点）
- **周报盘点成片（默认）**：`video-talkcraft`（口播配音 + CPU 字级时间戳 + Playwright 网页长图实拍划重点 + Remotion 1080p 横屏渲染 + 机器闸与独立审片）
- **单事件深度科普**：`anything2explainer`（3–5 分钟中文黑底 MG 科普视频）

---

## 0. 依赖 Skill 定位与输出约定

执行前先按以下优先级解析三个下游 Skill 的根目录（取第一个存在的目录）：
1. `$HOME/.gemini/config/skills/<skill-name>`（Antigravity 默认部署目录）
2. `$HOME/.skills-manager/skills/<skill-name>`（Skills Manager 中央仓库）
3. `$HOME/.claude/skills/<skill-name>` 或 `$HOME/.codex/skills/<skill-name>`

约定当次运行的输出根目录为工作区下的 `output/YYYY-MM-DD/`（以当天本地日期命名，例如 `output/2026-12-21/`）。所有中间稿件、事实来源、音频与成片均归档于此目录。

---

## 1. 模式路由与运行开关

在开始任何步骤前，先解析用户指令中的**内容模式**与**运行开关**：

### 内容模式
- **默认模式：AI 科技周报盘点**（未特别指定时默认进入）→ 执行第 2 节流程（`ai-news-skill` → `scripts/tts_generate.py` → `video-talkcraft`）。
- **深度模式：单事件科普**（用户明确提到“做深度科普”“单事件科普”“讲透本周最重磅的一个 AI 话题”等）→ 执行第 3 节流程（`ai-news-skill` → `anything2explainer`）。

### 双运行开关
- **手动交互模式（默认）**：
  - 周报盘点模式：生成 `script.md` 后**必须暂停**，把全文、预估时长与事实来源发给用户确认，获批后再配音与进入 `video-talkcraft`；在 `video-talkcraft` 内保留首镜样板确认（⑤-1）与渲染节奏询问（⑥-1.5）；成片交付后自动启动并打开 `video-talkcraft` 多轨工作台（`http://localhost:5199/?tracks`）方便人工微调。
  - 深度科普模式：保留 `anything2explainer` 的 4 个确认点（其中确认点 1 预填「3–5 分钟、中文」供用户确认或调整）。
- **无人值守模式（用户传入 `--auto` 或明确要求“无人值守/全自动跑完”）**：
  - 跳过所有人工确认点（文案确认、样板镜确认、渲染节奏询问、科普四确认点）与 workbench 弹窗/浏览器打开操作。
  - 全程采用默认参数自动跑完（周报模式：1920×1080 横屏、默认自动风格档、整片并行分段渲染 `--all --parallel 4`、1 轮独立审片并修复 P0/P1；深度模式：中文、3–5 分钟、点阵波幕底 `dots`、默认 `edge-tts` 云希原速）。
  - 完成后必须写入 `output/YYYY-MM-DD/run_summary.md`（模板见第 4 节）。

---

## 2. 默认模式：AI 科技周报盘点流程

### 步骤 2.1：拉取过去 7 天全球 AI 热点（`ai-news-skill`）
运行 `ai-news-skill` 的抓取脚本（优先 `uv run`，无需额外安装全局依赖），覆盖全部四个分类（新闻、开源项目、社区讨论、KOL 观点），时间窗设为 7 天（`168` 小时）：

```powershell
$date = Get-Date -Format "yyyy-MM-dd"
New-Item -ItemType Directory -Force "output\$date" | Out-Null
uv run "$env:USERPROFILE\.gemini\config\skills\ai-news-skill\scripts\pulse_fetcher.py" `
  --hours 168 `
  --include-categories "news,opensource,discussion,kol" `
  --show-short-summary true `
  --show-long-summary true `
  --show-link true `
  --language zh `
  --output-file "output\$date\raw_pulse.json"
```

> 若遇 `HTTP 429` 限流提示等待几分钟后重试；若未配置 `api_key`（guest 档每类返回 Top 2，合计最多 8 条），足够从中筛选 3–4 条重磅热点，但可在交付时顺带提示用户可通过 `ai-news-skill/config.yaml` 配置 InBrief API Key 提升每类拉取上限。

### 步骤 2.2：筛选 3–4 条重磅资讯并核实原始 URL（严禁编造）
1. 读取 `output/YYYY-MM-DD/raw_pulse.json`，按**行业影响力**（模型发布、重大架构突破、主流开源爆发、资本/政策节点）与**跨源热度**（多源同时提及或社区高讨论度）精选 **3–4 条**最重磅资讯。
2. **强制事实核查**：逐条访问原始新闻/项目/公告 URL（使用网页读取、搜索或浏览器工具），核实：
   - 准确发布时间（确保落在过去 7 天内）
   - 核心数字、评测指标、版本名、参数规模、定价或开源协议
   - 关键页面中适合后续 Playwright 实拍划重点的区块（如官方博客发布标题、基准对比表、GitHub README/Release 页）
3. 将核实结果写入 `output/YYYY-MM-DD/sources.md`（每条包含：标题、原始 URL、发布时间、已核实事实红线清单、建议截图区域）。**任何未在原文核实的数据、基准分数或细节一律禁止写入口播稿。**

### 步骤 2.3：生成口播稿 `script.md` 与纯朗读文本 `script_plain.txt`
在 `output/YYYY-MM-DD/` 下生成两个文件：

1. **`output/YYYY-MM-DD/script.md`**：
   - 总字数控制在 **750–850 字**（原速约 **3 分钟**）。
   - 固定三段结构：
     - **15 秒开场总览**（约 70–85 字）：强钩子开场，一句话点出本周最炸裂的趋势并预告 3–4 条看点。
     - **主体 3–4 条逐条拆解**（每条约 150–190 字）：每条讲清「发生了什么 → 核实过的关键数据/对比 → 对开发者或行业意味着什么」，自然衔接。
     - **15 秒总结收尾**（约 70–85 字）：串联本周主线给出判断，干脆收束。
     - **文末参考来源**：列出所有 3–4 条资讯的标题与原始 URL（供存档与溯源，不进入朗读）。
   - **对齐硬规（匹配 `video-talkcraft`）**：
     - 口播正文中的数字**一律写成汉字**（例如写「百分之三十五」「两百亿参数」「零点八秒」，不要写 `35%`、`200B`、`0.8s`），避免字级时间戳对齐错位。
     - 英文产品/模型品牌词保留英文原样（如 `OpenAI`、`Claude`、`DeepSeek`、`GitHub`）。
     - 每句只承载一个清晰信息点，句式利落、无 AI 腔套话。
2. **`output/YYYY-MM-DD/script_plain.txt`**：
   - 仅保留口播正文（移除 Markdown 标题、加粗符号、段落标签与文末 URL 列表），**每行一句**，与 `script.md` 正文逐字一致，直接喂给 TTS 与时间戳对齐脚本。

#### 【人工确认点 #1】
- **手动交互模式（默认）**：向用户展示 `script.md` 全文、字数统计、预估时长以及 `sources.md` 事实出处，**暂停执行**并等待用户确认（或按意见改稿后同步更新 `script_plain.txt`），确认后再进入步骤 2.4。
- **无人值守模式（`--auto`）**：跳过暂停，直接进入步骤 2.4。

### 步骤 2.4：生成配音 `voiceover.wav`（`scripts/tts_generate.py`）
调用本 Skill 自带的独立配音脚本，优先使用本机已配置的 Fish Audio；未配置时自动回退免费 `edge-tts` 的 `zh-CN-YunxiNeural` 原速（`+0%`），并统一经 `ffmpeg` 输出 24kHz 单声道 WAV：

```powershell
python "<ai-weekly-video-bot根>\scripts\tts_generate.py" `
  --input "output\$date\script_plain.txt" `
  --output "output\$date\voiceover.wav" `
  --timestamps-out "output\$date\tts_timestamps.json" `
  --engine auto `
  --voice zh-CN-YunxiNeural `
  --rate "+0%"
```

> 产物校验：确认 `output/YYYY-MM-DD/voiceover.wav` 存在、非空、采样率 `24000 Hz`、单声道 `pcm_s16le`，并记录实际使用的引擎（`fish` 或 `edge`）与音频总时长。

### 步骤 2.5：调用 `video-talkcraft` 完成成片制作与交付
读取 `<video-talkcraft根>/SKILL.md`，严格按其流程在工作目录（如 `output/YYYY-MM-DD/talkcraft-proj/`）构建并渲染横屏成片：

1. **开工体检与工程初始化**：
   - 运行 `<video-talkcraft根>/runtime/check-runtime.sh`（若未初始化则装好共享依赖与无头浏览器），使用 `link-runtime.sh` 接入共享 `node_modules`。
   - 画幅锁定 **1920×1080 横屏（30fps）**，视觉语言按科技资讯领域从 `design-language.md` §0 派生风格档。
2. **输入接入与字级时间戳对齐**：
   - 将 `output/YYYY-MM-DD/voiceover.wav` 复制到工程 `audio/full.wav` 与 `remotion/public/narration.wav`（必须叫 `narration.wav` 以满足工作台多轨契约）。
   - 将 `output/YYYY-MM-DD/script_plain.txt` 转为工程 `script.json`（`{"sentences": [...]}`）。
   - 若步骤 2.4 走了 Fish Audio 且已产出合规 `timestamps.json`，直接跑 `make_timing.py`；若走了 `edge-tts` 回退，则跑 `video-talkcraft/scripts/timestamps_cpu.py`（FireRedASR2-CTC 或 `--backend whisper`）→ `make_timing.py` 生成 `remotion/src/timing.json`。
3. **语义标注与 Playwright 实拍原网页素材**：
   - 运行 `semantic_annotate.py --init` 完成逐句语义标注。
   - **原网页实拍划重点**：对照 `sources.md` 中的原始新闻 URL，用 Playwright 采集 **2× 全页长截图 + 同一会话 DOM 实测关键区域坐标 JSON**（落盘 `remotion/public/pages/`），禁止用假 UI mock 代替真实新闻页面；结合 `evidence-scroll-tour`、`stage-keyframe-tour`、`magnifier-detail`、`highlighter-sweep`、`corner-bracket-frame` 等配方卡做网页镜头拍摄与重点标注；同时按 `broll-sources.md` 补足免署名实拍/配图素材，收尾跑 `preflight.py --media-only`。
4. **SHOTBOOK 分镜、Remotion 实现与质检**：
   - 编写 `SHOTBOOK.md`（含选卡行、蒙皮行、版式节奏表、音效 cue、未完成清单），跑全量 `preflight.py`。
   - 按 `video-talkcraft` 拆解契约实现全部镜头并分段渲染（`render_shots.mjs`），跑完六道机器闸（`motion_check`、`sfx_check` solo + mix、`card_lint`、`beat_lint`、`workbench_contract_lint`）以及 1 轮全新上下文独立审片并修复 P0/P1。
   - 执行两遍线性 `loudnorm`（`I=-15:TP=-1.5:LRA=11`）并复跑 `sfx_check.py --mix`，最终成片输出至 **`output/YYYY-MM-DD/weekly_ai.mp4`**。
5. **交付收尾（区分开关）**：
   - **手动交互模式（默认）**：按 `video-talkcraft` ⑧ 链接工程并在 `<video-talkcraft根>/workbench` 启动 `npm run dev`，打开多轨动效工作台 `http://localhost:5199/?tracks` 供用户微调，并向用户汇报成片路径与验收摘要。
   - **无人值守模式（`--auto`）**：**不启动也不打开** workbench，跳过样板确认与渲染节奏询问（直接 `--all --parallel 4`），完成后写入 `output/YYYY-MM-DD/run_summary.md`。

---

## 3. 深度模式：单事件深度科普流程（`anything2explainer` 路线）

当用户明确说「做深度科普」「本周单事件科普」「用 anything2explainer 讲透本周最重磅 AI 话题」时触发：

### 步骤 3.1：筛出本周最重磅的 1 个 AI 话题
1. 运行与步骤 2.1 相同的 `ai-news-skill` 命令（`--hours 168`，落盘 `output/YYYY-MM-DD/raw_pulse.json`）。
2. 从中挑出**技术含金量最高、最具科普价值且本周影响力第一**的 **1 个核心 AI 话题**（例如突破性新模型架构、爆火开源框架、重磅 Agent/推理范式论文）。
3. 访问原始发布页/论文/仓库 URL 核实核心事实，保存初步选题说明至 `output/YYYY-MM-DD/deep_topic.md`（含选题理由、核心问题、已核实事实与来源 URL）。

### 步骤 3.2：调用 `anything2explainer` 生成 3–5 分钟中文黑底 MG 科普视频
读取 `<anything2explainer根>/SKILL.md`，严格按其 8 阶段流水线（建项目 → 深度调研 → 解说词与时间轴 → 分镜 → 覆盖层与图元 → 打样 → 并行构建 → 渲染与 QC）执行，工作目录建于 `output/YYYY-MM-DD/explainer-<slug>/`：
- **默认规格**：语言 `zh`（中文）、目标时长 **3–5 分钟**（约 1100–1400 字、3–4 章）、黑底点阵波幕底（`bg: 'dots'`，用户要求星点时改为 `'stars'`）、配音默认 `edge-tts` `zh-CN-YunxiNeural` 原速（`RATE=+0%`）、带 44px 字幕与底部章节进度条。
- **双开关行为**：
  - **手动交互模式（默认）**：保留 `anything2explainer` 的 4 个确认点（时长与语言、解说词定稿、配音确认、前 30 秒样片确认）。
  - **无人值守模式（`--auto`）**：自动锁定「3–5 分钟中文 + 点阵波幕底 + `edge-tts` 云希原速」，跳过 4 个确认点自动跑完调研、写稿、配音、分镜、并行构建、渲染、QC 修复，并将最终成片复制/导出为 `output/YYYY-MM-DD/deep_explainer.mp4`，同时写入 `output/YYYY-MM-DD/run_summary.md`。

---

## 4. 无人值守模式摘要模板（`output/YYYY-MM-DD/run_summary.md`）

启用 `--auto` 时，流程结束后必须在 `output/YYYY-MM-DD/run_summary.md` 写入如下结构化摘要：

```markdown
# AI Weekly Video Bot 运行摘要（YYYY-MM-DD）

- **运行模式**：周报盘点（video-talkcraft） / 深度科普（anything2explainer）
- **运行开关**：`--auto`（无人值守）
- **最终成片**：`output/YYYY-MM-DD/weekly_ai.mp4`（或 `deep_explainer.mp4`）
- **配音引擎与参数**：`edge-tts (zh-CN-YunxiNeural, +0%, 24kHz mono)` 或 `Fish Audio`
- **成片规格与时长**：`1920x1080 @ 30fps`，时长 `MM:SS`
- **入选资讯与核实来源**：
  1. [标题 1](https://...) — 发布时间 / 一句话核心事实
  2. ...
- **质检与闸门结果**：机器闸全过 / 独立审片修复 P0/P1 条数 / 遗留 P2 说明
- **关键产物路径**：
  - `output/YYYY-MM-DD/raw_pulse.json`
  - `output/YYYY-MM-DD/sources.md`
  - `output/YYYY-MM-DD/script.md`
  - `output/YYYY-MM-DD/voiceover.wav`
  - `output/YYYY-MM-DD/weekly_ai.mp4`
```

---

## 5. 独立脚本与快速干跑自检

本 Skill 内置独立配音脚本 [scripts/tts_generate.py](./scripts/tts_generate.py)，可直接单独调用或做环境冒烟测试：

```powershell
# 单句快速测试（自动检测 Fish Audio，未配置则回退免费 edge-tts 并由 ffmpeg 转 24kHz 单声道 WAV）
python "<ai-weekly-video-bot根>\scripts\tts_generate.py" `
  --text "欢迎收看本周 AI 科技周报。" `
  --output "output\dry-run\test_voice.wav"

# 自定义声音与语速（强制走 edge-tts）
python "<ai-weekly-video-bot根>\scripts\tts_generate.py" `
  --input "output\2026-12-21\script_plain.txt" `
  --output "output\2026-12-21\voiceover.wav" `
  --engine edge `
  --voice zh-CN-XiaoxiaoNeural `
  --rate "+5%"
```
