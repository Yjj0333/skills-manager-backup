# 排障用底层命令（非首选流程）

正常创作与交付请用 `scripts/video_bot.py` 的 `next / run / complete`。只有调试单支脚本或 `adopt` 旧任务时才直接调用以下命令。占位符：

- `<bot-root>`：本 Skill 根目录（真实路径由 `preflight_env.py`、`next` 输出或 `VIDEO_BOT_SKILL_*` 给出）
- `<run>`：当前运行目录；`<project>`：Remotion 工程目录
- 所有下游 Skill 根由 `runtime/upstreams.py` 统一解析，不要把 `$HOME\.gemini` 等硬编码写进新脚本。

```powershell
# 体检与上游锁定
python "<bot-root>\scripts\preflight_env.py" --for "mode=weekly,publish=douyin,youtube,xiaohongshu"
python "<bot-root>\scripts\video_bot.py" lock-upstreams

# 抓取 / 原文提纯
# 仅更新已有事件快照的看板和清单，同时列出未写导读的推荐与国产编号
python "<bot-root>\scripts\video_bot.py" board --run "<run>"
# 下方抓取命令只用于单独调试文章池，请使用空的临时目录，不覆盖已有运行
python "<bot-root>\scripts\fetch_news.py" --mode weekly --hours 168 --public-only --history "<bot-root>\..\output\state\history.json" --out "<run>\raw_pulse.json" --candidates-out "<run>\news_candidates.md"
# 上面仅使用公开源。允许调用原有 Pulse 时用 --with-fallbacks 替换 --public-only。
python "<bot-root>\scripts\fetch_news.py" --extract-url "<URL>" --extract-out "<run>\extracted_1.md"
python "<bot-root>\scripts\fetch_news.py" --mode github --hours 168 --top-repos 5 --out "<run>\github_candidates.json"

# 配音（无 ASR 字级时间戳）
python "<bot-root>\scripts\tts_generate.py" --input "<run>\script_plain.txt" --output "<run>\voiceover.wav" --timestamps-out "<run>\timestamps.json" --timing-out "<run>\timing.json" --srt-out "<run>\subtitles.srt"

# 网页切片 / DOM 抠图 / B-roll
python "<bot-root>\scripts\capture_webpage.py" --url "<URL>" --out "<run>\pages\<slug>"
python "<bot-root>\scripts\fetch_broll.py" --logos "github,python" --out "<run>\visuals" --sources-md "<run>\sources.md"

# 节拍 / 注入套件
python "<bot-root>\scripts\analyze_bgm_beats.py" --preset tech-house --out-dir "<run>\github-promo\src"
python "<bot-root>\scripts\scaffold_shotcraft_kit.py" --remotion-dir "<project>" --copy-demos "opening/spotlight-hero-card/SpotlightHeroCard.tsx,camera/terminal-3d/Terminal3D.tsx,data/chart-live-moves/AxisRescaleShockV2.tsx,effects/slam-entrance-moves/ScoreSlam.tsx"

# 门禁（项目自有，含卡片保真 + 真实挂载；报告可选）
python "<bot-root>\scripts\verify_scene_craft.py" --remotion-dir "<project>" --mode weekly --report "<run>\qa\gates.json"

# 混 BGM + 响度归一
python "<bot-root>\scripts\mix_bgm_ducking.py" --video "<project>\out\raw_render.mp4" --timestamps "<run>\timestamps.json" --preset tech-house --also-nobgm --output "<run>\weekly_ai.mp4"
```

Manifest 验错、断点续跑、无效产物拦截优先用 `video_bot.py status/next/run/rerun`；`pipeline.json` 等下游文件是只读参考，不作为本项目唯一状态源。
