---
name: ai-weekly-video-bot
description: >-
  编排式无真人（Faceless）AI 科技周报与深度科普视频自动化流水线，串联本机已安装的 ai-news-skill、
  humanizer-zh、video-talkcraft、anything2explainer 与 video-shotcraft。默认模式拉取过去 7 天全球 AI 热点
  （含 HN/GitHub/HF Papers 免 Key 兜底与 21 天跨周去重）、trafilatura 提纯英文原文核实事实、意译口语化并经
  humanizer-zh 去 AI 味生成 750–850 字（约 3 分钟）中文口播稿，经 scripts/tts_generate.py 按句合成配音
  并零 ASR 直出字级 timestamps.json/timing.json（Fish Audio / 本地 GPU API / 免费 edge-tts 三级自动回退），
  再用 Playwright 实拍 2x 原网页长图与 DOM 坐标、采集免署名品牌 Logo 与 B-roll，移交 video-talkcraft 完成
  1080p 横屏动效渲染质检；当用户明确说“做深度科普”时切换为深度模式，筛选本周 Top 1 AI 话题并调用
  anything2explainer 生成 3–5 分钟中文黑底 MG 科普视频。支持手动交互（默认）、半自动预备（--stage prep）
  与全自动无人值守（--auto）三种运行开关。
  Triggers: AI周报, AI科技周报, 本周AI热点视频, 做AI周报, AI周报盘点, 做深度科普, AI深度科普,
  单事件科普, ai-weekly-video-bot, weekly AI video, --auto, --stage prep.
---

# ai-weekly-video-bot — 无真人 AI 视频自动化编排 Skill（v2）

本 Skill 面向**不真人口播、无真人出镜（Faceless）且后续挂定时自动化**的视频生产场景，串联本机已安装的五个 Skill 与五支自研工程脚本：
- **情报与原文提纯**：`ai-news-skill` + `scripts/fetch_news.py`（HN/GitHub/HF Papers 兜底 + 21 天去重 + `trafilatura` 英文正文提取）
- **译写与去 AI 味**：英文一手资料意译口语化 + `humanizer-zh` 润色
- **零 ASR 配音与时间戳**：`scripts/tts_generate.py`（Fish Audio → 本地 GPU OpenAI 兼容 TTS → 免费 `edge-tts` 三级自动回退，按句留真实气口并直出 `timestamps.json` / `timing.json`）
- **无真人动效与视觉证据**：`scripts/capture_webpage.py`（Playwright 2× 长图 + DOM 坐标）+ `scripts/fetch_broll.py`（免署名 Logo / B-roll）→ `video-talkcraft`（周报盘点主线）/ `anything2explainer`（单事件深度科普主线）/ `video-shotcraft`（重磅产品/开源项目展示镜头与 SFX 协同）

---

## 0. 依赖定位、Windows 环境约定与前置体检

每次正式运行（尤其是定时自动化）前，先跑 3 秒环境自检：

```powershell
python "<ai-weekly-video-bot根>\scripts\preflight_env.py"
```

- **下游 Skill 根目录解析顺序**：`$HOME\.gemini\config\skills\<name>` → `$HOME\.skills-manager\skills\<name>` → 工作区 `.agents\skills\<name>`。
- **Windows Shell 避坑硬规**：本机默认 `bash` 可能指向 WSL（`C:\windows\system32\bash.exe`）。调用 `video-talkcraft` 或 `anything2explainer` 的 `.sh` 脚本时，**必须显式使用 `preflight_env.py` 检出的 Git Bash 路径**（如 `E:\Development\Git\bin\bash.exe`），或在 PowerShell 中用 `New-Item -ItemType Junction` 代替 `ln -s`。
- **输出归档目录**：统一落盘在工作区 `output/YYYY-MM-DD/`，跨周去重状态库位于 `output/state/history.json`。

---

## 1. 模式路由与三种运行开关

### 内容模式
1. **默认模式：AI 科技周报盘点（`video-talkcraft` 无真人证据流）** → 执行第 2 节。
2. **深度模式：单事件深度科普（`anything2explainer` 黑底 MG 动画）** → 用户明确说「做深度科普」「讲透本周最重磅的 AI 话题」时触发，执行第 3 节。

### 三种运行开关
| 开关 | 适用场景 | 行为约定 |
| :--- | :--- | :--- |
| **手动交互（默认）** | 日常精细制作 | 写完 `script.md` 暂停确认 → 保留下游样板确认与渲染询问 → 交付后打开 `video-talkcraft` 多轨工作台 `http://localhost:5199/?tracks` |
| **`--stage prep`（半自动预备）** | **最推荐挂每周定时任务** | 自动跑完「体检 → 抓新闻去重 → 原文提纯核实 → 译写 + `humanizer-zh` 润色 → 配音 + 时间戳 → Playwright 网页长图预采集」，写入 `prep_summary.md` 后暂停，等你审稿听音后再启动渲染 |
| **`--auto`（全自动无人值守）** | 定时全自动直出成片 | 跳过全部人工确认点与 workbench 弹窗；全程用默认参数跑完渲染、机器闸与 1 轮独立审片，写 `output/YYYY-MM-DD/run_summary.md` 并自动把已播报 URL 写入 `output/state/history.json` |

---

## 2. 默认模式：AI 科技周报盘点（无真人证据流）

### 步骤 2.1：多源抓取过去 7 天热点与跨周去重
使用 `scripts/fetch_news.py`（优先调用 `ai-news-skill`，当触发 429 或条数 `< 10` 时自动补充 Hacker News / GitHub / HuggingFace Daily Papers 免 Key 源，并过滤 `output/state/history.json` 最近 21 天已播报条目）：

```powershell
$date = Get-Date -Format "yyyy-MM-dd"
New-Item -ItemType Directory -Force "output\$date" | Out-Null
python "<ai-weekly-video-bot根>\scripts\fetch_news.py" `
  --hours 168 `
  --language zh `
  --out "output\$date\raw_pulse.json"
```

### 步骤 2.2：筛选 3–4 条重磅资讯 + 英文正文提纯与事实核查（严禁编造）
1. 按**行业影响力**与**跨源热度**精选 **3–4 条**最重磅资讯（覆盖模型/产品、高星开源、社区热议或突破论文）。
2. 对每条原始 URL 调用开源 `trafilatura` 提纯干净正文（去除导航与广告噪音）：
   ```powershell
   python "<ai-weekly-video-bot根>\scripts\fetch_news.py" `
     --extract-url "<原始URL>" `
     --extract-out "output\$date\extracted_1.md"
   ```
   若目标站需要 JS 渲染（如部分单页应用），改用网页浏览工具核实。
3. 核实发布时间、核心数据、版本名、基准分数与定价，写入 `output/YYYY-MM-DD/sources.md`（每条附原始 URL、已核实事实红线清单、建议截图高亮区域）。**任何未在原文核实的数字与细节一律禁写。**

### 步骤 2.3：英译中口语化写稿 + `humanizer-zh` 去 AI 味润色
1. **意译与口语化（拒绝机翻腔）**：
   - 将英文一手内容按中文科技博主讲述习惯重组逻辑（先说结论与反差，再讲核心数据与影响），不逐句照搬英文倒装从句；
   - **保留原英文品牌/模型/框架名**（如 `OpenAI`、`Claude`、`Gemini`、`DeepSeek`、`GitHub`），中文专业术语保持前后一致。
2. **结构与字数**：
   - 总字数 **750–850 字**（原速约 **3 分钟**）：**15 秒开场总览（70–85 字）→ 3–4 条逐条拆解（每条 150–190 字）→ 15 秒总结（70–85 字）**，文末附原始新闻 URL。
3. **`humanizer-zh` 去 AI 味精修（必做）**：
   - 按本机 `humanizer-zh/SKILL.md` 规则通读删改空泛铺垫、假对比（「不仅…更是…」）、「让我们深入看看」、强凑三段式和伪深度格言，使口播听感自然干脆；
   - **保护红线**：绝不增删已核实事实、不改确定程度、不把汉字数字改回阿拉伯数字。
4. **对齐硬规与双文件落盘**：
   - 正文数字**一律写成汉字**（如「百分之九十八」「两百亿」「零点八秒」），防止字级锚点错位；
   - 写出 `output/YYYY-MM-DD/script.md`（完整排版 + 文末原始 URL）与 `output/YYYY-MM-DD/script_plain.txt`（纯口播正文，**每行一句，段落之间留一个空行**以触发 0.55s 自然段末气口）。

> **【手动交互模式暂停点】**：展示 `script.md` 全文、字数、预估时长与 `sources.md` 后暂停，等用户确认再继续。（`--stage prep` 与 `--auto` 跳过此暂停。）

### 步骤 2.4：按句配音 + 零 ASR 时间戳直出（`scripts/tts_generate.py`）
直接输出 24kHz 单声道 WAV、与 `video-talkcraft` 同构的 `timestamps.json`、Remotion 逐字锚点 `timing.json` 以及 `.srt` 字幕：

```powershell
python "<ai-weekly-video-bot根>\scripts\tts_generate.py" `
  --input "output\$date\script_plain.txt" `
  --output "output\$date\voiceover.wav" `
  --timestamps-out "output\$date\timestamps.json" `
  --timing-out "output\$date\timing.json" `
  --srt-out "output\$date\subtitles.srt" `
  --engine auto `
  --voice zh-CN-YunxiNeural `
  --rate "+0%"
```

- **三级引擎优先级**：`Fish Audio`（若配了 `FISH_AUDIO_API_KEY`）→ 本地 GPU OpenAI 兼容 TTS（若配了 `LOCAL_TTS_URL`，如 RTX 4060 本地 CosyVoice2 / IndexTTS-2 / Fish-Speech）→ 免费 `edge-tts`（`zh-CN-YunxiNeural` 原速）。
- **零 ASR 优势**：`edge-tts` 模式内置 `WordBoundary` 逐字映射并自动注入句间 `0.28s` / 段末 `0.55s` 真实静音气口，**下游 `video-talkcraft` 直接消费 `timestamps.json` 和 `timing.json`，无需安装或运行 767MB 的 CPU ASR 模型**，同时保证转场音效落在干净气口里。

### 步骤 2.5：无真人视觉素材自动化采集（网页 2× 长图 + Logo/B-roll）
无真人出镜成片要彻底告别“讲 PPT 感”，必须先采齐真实网页证据与免署名视觉素材：

1. **原新闻网页 2× 全页长截图 + DOM 实测坐标**：
   ```powershell
   python "<ai-weekly-video-bot根>\scripts\capture_webpage.py" `
     --url "<原始新闻URL>" `
     --out "output\$date\pages\<slug>"
   ```
   每条新闻产出 `page.png`（2560px 宽 2× 图）与 `targets.json`（可见元素 CSS 坐标），供 Remotion 放大镜/荧光笔/滚屏巡游精准吃坐标（严禁目测坐标或用假 UI mock）。
2. **品牌 SVG Logo 与免署名 B-roll/配图**：
   ```powershell
   python "<ai-weekly-video-bot根>\scripts\fetch_broll.py" `
     --logos "openai,google,github" `
     --query "artificial intelligence data center" `
     --limit 2 `
     --out "output\$date\visuals" `
     --sources-md "output\$date\sources.md"
   ```

> **【`--stage prep` 结束点】**：若本次传入 `--stage prep`，至此写出 `output/YYYY-MM-DD/prep_summary.md`（列出稿件、音频路径、网页截图与素材清单）并**正常结束**，等待用户审稿后执行渲染。

### 步骤 2.6：调用 `video-talkcraft` 制作无真人 1080p 横屏成片
读取 `<video-talkcraft根>/SKILL.md`，在 `output/YYYY-MM-DD/talkcraft-proj/` 构建工程并遵循以下**无真人（Faceless）专规**：

1. **输入直连**：
   - 将 `voiceover.wav` 拷为 `audio/full.wav` 与 `remotion/public/narration.wav`；
   - 将 `timestamps.json` 拷入 `audio/timestamps.json`，`timing.json` 拷入 `remotion/src/timing.json`（跳过 `timestamps_cpu.py`）；
   - 将 `output/YYYY-MM-DD/pages/`、`visuals/` 与 `sources.md` 接入工程 `remotion/public/` 与根目录。
2. **无真人防 PPT 动效硬规**：
   - 运行 `preflight.py` 时**不传 `--host`**（无真人跳过人物校验），但**必须过素材对账与版式轮换闸**：
     - 全片带网页长图 / B-roll / 配图的镜头占比 ≥ 50%；
     - 每条新闻至少 1 镜用 Playwright 实拍网页长图走「滚（`evidence-scroll-tour`）/ 巡（`stage-keyframe-tour`）/ 放大（`magnifier-detail`）/ 划重点（`highlighter-sweep`、`corner-bracket-frame`）」；
     - 任何纯文字镜头必须配 **G5 线稿示意图**（`schematic.tsx`），禁止裸堆大字；
     - 同一张呈现卡不连用 3 镜、全片占比 ≤ 1/3；每镜保底保留 G1 极缓推拉相机 + G3 让位状态机 + 句间气口音效 cue。
   - **可选协同 `video-shotcraft`**：若某条新闻是重磅新产品/开源项目发布，可借鉴 `<video-shotcraft根>` 的产品页面展示镜头卡与 Freesound 音效选材方法增强开场与产品拆解段质感。
3. **渲染、三重验收与成片归档**：
   - `render_shots.mjs` 分段并行渲染（`--all --parallel 4`）→ 跑完六道机器闸（`motion_check`、`sfx_check` solo + mix、`card_lint`、`beat_lint`、`workbench_contract_lint`）→ 1 轮全新上下文独立审片并修复 P0/P1 → 两遍线性 `loudnorm`（`I=-15:TP=-1.5:LRA=11`）→ 输出 **`output/YYYY-MM-DD/weekly_ai.mp4`**。
   - **回写跨周去重历史**：
     ```powershell
     python "<ai-weekly-video-bot根>\scripts\fetch_news.py" --mark-used "<url1>" "<url2>" "<url3>"
     ```
4. **收尾区分开关**：
   - **手动交互模式**：链接工程并启动 `<video-talkcraft根>/workbench`（`npm run dev`），打开 `http://localhost:5199/?tracks`。
   - **无人值守模式（`--auto`）**：跳过 workbench 启动与弹窗，写入 `output/YYYY-MM-DD/run_summary.md`。

---

## 3. 深度模式：单事件深度科普（`anything2explainer` 黑底 MG 路线）

当用户明确要求「做深度科普」时触发（原生 100% 无真人代码动画，零 B-roll 依赖，全自动最稳）：

1. 运行 `scripts/fetch_news.py --hours 168 --out output/YYYY-MM-DD/raw_pulse.json`，筛选本周技术深度与影响力第 1 的 **1 个核心 AI 话题**；
2. 用 `scripts/fetch_news.py --extract-url <URL>` 提纯一手论文/官方博客正文核实事实，保存 `output/YYYY-MM-DD/deep_topic.md`；
3. 读取 `<anything2explainer根>/SKILL.md`，在 `output/YYYY-MM-DD/explainer-<slug>/` 执行完整 8 阶段流程（解说词同样过一遍 `humanizer-zh` 去 AI 味）：
   - 默认规格：**3–5 分钟中文、黑底点阵波幕底（`bg: 'dots'`）、`edge-tts` `zh-CN-YunxiNeural` 原速（`RATE=+0%`）、44px 字幕与底部章节进度条**；
   - 手动模式保留 4 个确认点；`--auto` 模式跳过 4 个确认点自动完稿、渲染与两轮 QC；
   - 成片同步导出至 `output/YYYY-MM-DD/deep_explainer.mp4`，执行 `--mark-used` 记录去重并写入 `run_summary.md`。

---

## 4. 定时自动化与 `run_summary.md` 规范

- 接入 Antigravity 定时自动化（`/automation`）时，推荐两种周更策略：
  1. **稳妥半自动流（推荐）**：每周日 21:00 触发 `用 ai-weekly-video-bot --stage prep 准备本周 AI 科技周报素材与试听配音`，人工 2 分钟确认后渲染；
  2. **全自动直出流**：每周日 22:00 触发 `用 ai-weekly-video-bot --auto 全自动生成本周 AI 科技周报视频`（或深度科普 `--auto`）。
- `--auto` 结束必须写入 `output/YYYY-MM-DD/run_summary.md`，包含：运行模式、成片绝对路径、配音引擎与时长、入选资讯与原始 URL、机器闸与独立审片结论、产物文件清单及是否已写入 `history.json`。
