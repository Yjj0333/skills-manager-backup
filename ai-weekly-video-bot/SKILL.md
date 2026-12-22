---
name: ai-weekly-video-bot
description: >-
  编排式无真人（Faceless）AI 视频自动化流水线（v3 Shotcraft 电影感提速版），支持三大可切换内容模式：
  ① AI 科技周报盘点（--mode weekly，1A 融合模式：多源热点去重 + trafilatura 原文核实 + humanizer-zh
  去 AI 味 3 分钟中文口播 + 零 ASR 字级时间戳 + video-shotcraft PageCam 2.5D 斜机位/景深/DOM 抠图破框内核
  + BGM 自动人声闪避）；② 每周 GitHub 高星开源项目介绍（--mode github，1B 纯正 video-shotcraft 宣传片模式：
  7 天飙星开源仓库与 README 命令提纯 + BGM 鼓点网格 beatF(n) 卡拍 + 60–90 秒 6 镜产品级大片 + 双版交付与
  5198 工作台）；③ 单事件深度原理科普（--mode deep，anything2explainer 3–5 分钟黑底 MG 科普片）。
  内置 RTX 4060 ANGLE GPU + JPEG-92 + 4 并发极速导出、<=4096px 自动网页切片与反假用卡源码强检门禁，
  支持手动交互（默认）、半自动预备（--stage prep）与全自动无人值守（--auto）。
  Triggers: AI周报, AI科技周报, 本周AI热点视频, 做AI周报, GitHub高星开源, 每周GitHub开源项目,
  开源项目介绍视频, GitHub宣传片, 做深度科普, AI深度科普, ai-weekly-video-bot, --mode weekly,
  --mode github, --mode deep, --auto, --stage prep.
---

# ai-weekly-video-bot — 无真人 AI 视频多模式电影感编排 Skill（v3）

本 Skill 串联本机已安装的 `ai-news-skill`、`humanizer-zh`、`video-shotcraft`、`video-talkcraft` 与 `anything2explainer`，内置 8 支自动化工程脚本，彻底解决“导出缓慢”与“假用卡 PPT 感”问题，并支持按需自由选择三大内容分支。

---

## 0. 前置体检、路径定位与性能红线

每次开工前先跑 3 秒环境体检：

```powershell
python "<ai-weekly-video-bot根>\scripts\preflight_env.py"
```

- **下游 Skill 根目录解析顺序**：`$HOME\.gemini\config\skills\<name>` → `$HOME\.skills-manager\skills\<name>` → 工作区 `.agents\skills\<name>`。
- **Windows Shell 避坑硬规**：调用下游 `.sh` 脚本必须显式使用 `preflight_env.py` 检出的 Git Bash（如 `E:\Development\Git\bin\bash.exe`），勿调默认 WSL `system32\bash.exe`；目录链接优先用 Windows `Junction`。
- **三大性能与质感铁律（详读 [references/shotcraft-fusion-guide.md](./references/shotcraft-fusion-guide.md)）**：
  1. **纹理严格 `≤ 4096px`**：所有网页采集必走 v3 `scripts/capture_webpage.py`（默认 `1920×1080` @ 2× = `3840px` 宽，自动切出 `3840×≤3840` 切片与 `cutouts/` 元素抠图）。
  2. **零假用卡、零双栏 PPT**：开工必跑 `scripts/scaffold_shotcraft_kit.py` 注入 `src/shotcraft/`（`PageCam`、`Polish`、`Look`、`DigitRoll`、`ClipCard`）及真实 `demos/*.tsx`；渲染前必过 `card_lint.py`（含真实 `import` 校验）与 `scripts/verify_scene_craft.py`。
  3. **GPU 极速渲染**：工程与工作台一律开启 `ANGLE`（RTX 4060 硬件加速）+ `JPEG-92` + `4` 并发。

---

## 1. 模式路由（按需三选一）与运行开关

### 第一步：确定内容模式
- 若用户指令已明确模式（或传入 `--mode weekly | github | deep`），直接进入对应章节：
  - 提到「周报」「本周 AI 新闻盘点」或 `--mode weekly` → **模式一（第 2 节：1A 融合电影感周报）**
  - 提到「GitHub 高星」「开源项目介绍」「给 `owner/repo` 做视频」或 `--mode github` → **模式二（第 3 节：1B 纯 `video-shotcraft` 强鼓点开源大片）**
  - 提到「做深度科普」「讲透原理/论文」或 `--mode deep` → **模式三（第 4 节：`anything2explainer` 黑底 MG 科普）**
- **若用户仅说“帮我做期 AI 视频”而未指明模式**（且非 `--auto`）：**必须先向用户提供以下三选一**，由用户拍板后再开工（`--auto` 未指明时默认走 `--mode weekly`）：
  1. **AI 科技周报盘点（1A）**：3–4 条重磅资讯 + 3 分钟口播 + Shotcraft 2.5D 网页深读与 BGM 闪避
  2. **每周 GitHub 高星开源项目介绍（1B）**：60–90 秒纯 Shotcraft 强鼓点卡拍产品宣传片（单仓深度秀或 Top 3 巡礼）
  3. **单事件深度原理科普（MG）**：3–5 分钟黑底点阵波代码动画讲透 1 个硬核技术

### 第二步：确定运行开关
| 开关 | 行为约定 |
| :--- | :--- |
| **手动交互（默认）** | 选题/文案（或 1B 分镜简报）生成后暂停等用户确认；交付后自动启动对应多轨工作台（1A 为 `5199`，1B 为 `5198`） |
| **`--stage prep`（半自动预备）** | 自动完成「抓情报去重 → 原文/README 提纯 → 写稿或分镜简报 → 配音/鼓点网格分析 → `3840px` 网页切片与 DOM 抠图」，写入 `prep_summary.md` 后暂停，审阅通过后再渲染 |
| **`--auto`（全自动无人值守）** | 跳过全部人工确认点与工作台弹窗，默认参数跑完渲染、门禁与质检，输出成片、`run_summary.md` 并调用 `fetch_news.py --mark-used` 记入去重历史 |

---

## 2. 模式一：AI 科技周报盘点（`--mode weekly` · 1A 融合电影感口播）

1. **多源抓取与 21 天去重**：
   ```powershell
   $date = Get-Date -Format "yyyy-MM-dd"
   python "<ai-weekly-video-bot根>\scripts\fetch_news.py" --mode weekly --hours 168 --out "output\$date\raw_pulse.json"
   ```
2. **精选 3–4 条 + `trafilatura` 英文正文提纯核实**：
   - 运行 `fetch_news.py --extract-url "<URL>" --extract-out "output\$date\extracted_N.md"` 核实时间与数字，写入 `output/$date/sources.md`（严禁编造）。
3. **意译口语化 + `humanizer-zh` 去 AI 味写稿**：
   - 按 `humanizer-zh` 规则消除翻译腔与假对比套话，正文数字**全写汉字**、保留英文品牌名；
   - 产出 `output/$date/script.md`（750–850 字，约 3 分钟）与 `script_plain.txt`（每行一句，段间留空行）。*(默认手动模式在此暂停确认)*
4. **零 ASR 配音与字级时间戳直出**：
   ```powershell
   python "<ai-weekly-video-bot根>\scripts\tts_generate.py" `
     --input "output\$date\script_plain.txt" `
     --output "output\$date\voiceover.wav" `
     --timestamps-out "output\$date\timestamps.json" `
     --timing-out "output\$date\timing.json" `
     --srt-out "output\$date\subtitles.srt"
   ```
5. **`≤4096px` 2× 网页切片 + DOM 抠图 + 品牌 Logo/B-roll**：
   ```powershell
   python "<ai-weekly-video-bot根>\scripts\capture_webpage.py" --url "<原始URL>" --out "output\$date\pages\<slug>"
   python "<ai-weekly-video-bot根>\scripts\fetch_broll.py" --logos "openai,anthropic,google,github" --query "artificial intelligence server" --out "output\$date\visuals" --sources-md "output\$date\sources.md"
   ```
   *(`--stage prep` 到此写 `prep_summary.md` 结束)*
6. **注入 Shotcraft 电影感套件并实现成片（严读 [shotcraft-fusion-guide.md](./references/shotcraft-fusion-guide.md) §二）**：
   - 在工程 `remotion/` 下运行：
     ```powershell
     python "<ai-weekly-video-bot根>\scripts\scaffold_shotcraft_kit.py" `
       --remotion-dir "output\$date\talkcraft-proj\remotion" `
       --copy-demos "opening/spotlight-hero-card/SpotlightHeroCard.tsx,camera/terminal-3d/Terminal3D.tsx,data/chart-live-moves/AxisRescaleShockV2.tsx,effects/slam-entrance-moves/ScoreSlam.tsx"
     ```
   - 网页镜头一律用全幅 `PageCam`（`rotX/rotY/persp` + `dof`）配合 `cutouts/*.png` 词锚破框悬浮（`softShadow(48)` + `<Sheen>`），数据与动作配 `DigitRoll` 与 `SpeedBlur`，彻底告别左小框右白卡 PPT。
7. **双门禁强检 → 分段并行 GPU 渲染 → BGM 自动闪避交付**：
   ```powershell
   python "$env:USERPROFILE\.gemini\config\skills\video-talkcraft\scripts\card_lint.py" "output\$date\talkcraft-proj\remotion\src"
   python "<ai-weekly-video-bot根>\scripts\verify_scene_craft.py" --remotion-dir "output\$date\talkcraft-proj\remotion" --mode weekly
   # 经 render_shots.mjs --all --parallel 4 渲出初版有声片 raw_render.mp4 后，自动混入闪避 BGM + 两遍 -15 LUFS 归一：
   python "<ai-weekly-video-bot根>\scripts\mix_bgm_ducking.py" `
     --video "output\$date\talkcraft-proj\remotion\out\raw_render.mp4" `
     --timestamps "output\$date\timestamps.json" `
     --preset tech-house `
     --also-nobgm `
     --output "output\$date\weekly_ai.mp4"
   ```
   - 手动模式链接并打开 `http://localhost:5199/?tracks`（已开启 RTX 4060 `ANGLE` + `JPEG-92` + `4` 并发极速导出）；`--auto` 写 `run_summary.md` 并 `--mark-used`。

---

## 3. 模式二：每周 GitHub 高星开源项目介绍（`--mode github` · 1B 纯 `video-shotcraft` 强鼓点大片）

专为单个爆火 AI 开源仓库（或本周 Top 3 飙星项目巡礼）打造 **60–90 秒高能产品宣传片**，完整执行 `<video-shotcraft根>/SKILL.md` 与 [shotcraft-fusion-guide.md](./references/shotcraft-fusion-guide.md) §三：

1. **抓取本周 GitHub 高星 AI 仓库与 README 深度情报**（或传 `--repo owner/name` 指定仓库）：
   ```powershell
   $date = Get-Date -Format "yyyy-MM-dd"
   python "<ai-weekly-video-bot根>\scripts\fetch_news.py" `
     --mode github --hours 168 --top-repos 5 `
     --out "output\$date\github_candidates.json"
   ```
   自动获得实时 `stars`、`language`、`license`、一句话定位 `pitch`、真实安装命令 `install_commands`、核心特性与 `has_benchmark`。
   - *手动模式*：若未指定单仓，先列出 Top 3–5 飙星候选（附 Star 数与一句话亮点）让用户挑做「Top 1 单项目大片（推荐）」还是「Top 3 快闪巡礼」，并确认是否纯音乐卡点（默认推荐）或附 30–45 秒极简金句短口播。
2. **音乐先行：测定 BGM 精确节拍网格 `beatF(n)`**：
   ```powershell
   python "<ai-weekly-video-bot根>\scripts\analyze_bgm_beats.py" `
     --preset tech-house `
     --out-dir "output\$date\github-promo\src"
   ```
   生成 `beat_grid.json` 与 `beatsGrid.ts`（含最小二乘拟合 `BPM`、`T0_SEC`、`beatF(n)` 与 `STRONG_KICK_BEATS`）。
3. **采集 GitHub 仓库页 `3840×≤3840` 切片与 DOM 抠图 + 品牌/语言图标**：
   ```powershell
   python "<ai-weekly-video-bot根>\scripts\capture_webpage.py" `
     --url "https://github.com/<owner>/<repo>" `
     --out "output\$date\github-promo\public\pages\repo"
   python "<ai-weekly-video-bot根>\scripts\fetch_broll.py" `
     --logos "github,python" `
     --out "output\$date\github-promo\public"
   ```
   *(`--stage prep` 到此输出 `prep_summary.md` 结束)*
4. **搭建 Remotion 工程并注入黄金 6 镜真实源码**：
   - 软链统一运行时 `node_modules`，运行 `scaffold_shotcraft_kit.py` 一键注入 `PageCam`、`Polish`、`Look`、`DigitRoll` 与黄金 6 镜真实 `demos/` 组件：
     ```powershell
     python "<ai-weekly-video-bot根>\scripts\scaffold_shotcraft_kit.py" `
       --remotion-dir "output\$date\github-promo" `
       --copy-demos "opening/spotlight-hero-card/SpotlightHeroCard.tsx,effects/slam-entrance-moves/ScoreSlam.tsx,camera/terminal-3d/Terminal3D.tsx,ui-entrance/deck-deal-flyin/DeckDealFlyin.tsx,data/chart-live-moves/AxisRescaleShockV2.tsx,outro/logo-shrink-wordmark-lockup/LogoShrinkWordmarkLockup.tsx"
     ```
   - 按 `shotcraft-fusion-guide.md` §三 编排 6 镜（痛点炸场 → 仓库 2.5D 俯冲 + `DigitRoll` Star 暴涨 → `Terminal3D` 真实命令安装实演 → `DeckDealFlyin` 特性发牌与架构图破框悬浮 → 跑分/生态矩阵 → 开源协议与地址收束），所有切点与重拍严格钉在 `beatF(n)` 上；
   - 按 `<video-shotcraft根>/references/sfx-sourcing.md` 搭配动作音效，并按 `<video-shotcraft根>/references/workbench.md` 编写 `src/workbench.ts` 多轨拆解清单。
5. **门禁校验 → GPU 极速双版渲染 → 打开 `5198` 工作台**：
   ```powershell
   python "<ai-weekly-video-bot根>\scripts\verify_scene_craft.py" --remotion-dir "output\$date\github-promo" --mode github
   ```
   - 导出带 BGM 版 `output/$date/github_spotlight.mp4` 与无 BGM 版 `output/$date/github_spotlight_nobgm.mp4`（两遍 `-15 LUFS` 归一）；
   - 手动模式下运行 `node "$env:USERPROFILE\.gemini\config\skills\video-shotcraft\workbench\scripts\open.mjs" "output\$date\github-promo"` 一键打开 **`http://localhost:5198` `video-shotcraft` 原生工作台**；`--auto` 模式跳过弹窗，写 `run_summary.md` 并 `--mark-used`。

---

## 4. 模式三：单事件深度原理科普（`--mode deep` · `anything2explainer` 黑底 MG）

1. 运行 `fetch_news.py --mode weekly --hours 168` 筛选本周技术深度第 1 的核心 AI 话题，`--extract-url` 提纯一手论文/博客核实事实写入 `output/$date/deep_topic.md`。
2. 读取 `<anything2explainer根>/SKILL.md` 在 `output/$date/explainer-<slug>/` 执行 8 阶段流程（解说词过 `humanizer-zh` 去 AI 味，默认 3–5 分钟中文、点阵波幕底 `dots`、`edge-tts` `zh-CN-YunxiNeural` 原速）。
3. 导出 `output/$date/deep_explainer.mp4`，`--auto` 下写入 `run_summary.md` 并 `--mark-used`。
