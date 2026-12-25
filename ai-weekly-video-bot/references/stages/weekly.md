# Weekly 模式阶段说明

> 由 `video_bot.py next` 的 `instructions_path` 指向本文。所有路径相对当前运行目录 `<run>`；命令占位符 `<bot-root>` 指本 Skill 根。先看 `next --json` 返回的阶段再执行对应小节。

## story — 精选与原文核实（agent）

1. 读 `raw_pulse.json`，选 3–4 条；同一事件只保留一条，避开 `output/state/history.json` 近 21 天已用 URL。
2. 对每条候选执行原文提纯，核实日期、数字、专有名词：
   ```powershell
   python "<bot-root>\scripts\fetch_news.py" --extract-url "<URL>" --extract-out "<run>\extracted_N.md"
   ```
3. 写 `<run>\sources.md`：每条包含标题、原始 URL、核实要点、与稿件对应的用途。不得用搜索摘要替代原文；核实不了的内容删掉。
4. `video_bot.py complete --run "<run>" --stage story`。

## script — 写口播稿（agent）

1. 先按 `humanizer-zh-2`（优先）或 `humanizer-zh-3` 处理语言，再保存两份产物：
   - `script.md`：带结构标题/信源备注的审阅稿；
   - `script_plain.txt`：纯口播文本，每行一句、段间空行，750–850 个汉字（约 3 分钟），英文品牌名保留，数字写法与读法自然。
2. 只写 `sources.md` 中有依据的事实。开头 10 秒内给出本期主线，不写空泛套话。
3. `video_bot.py complete --run "<run>" --stage script`。
4. `script_review` 是人工检查点：手动模式用 `video_bot.py run` 推进到它后停下等用户；`--auto` 可自动通过。

## assets — 网页切片、抠图与 B-roll（agent）

1. 对每条入选信源的主要页面，用 `capture_webpage.py --url <URL> --out "<run>\pages\<slug>"` 生成 2×（≤4096px）页面切片、`targets.json` 与 `cutouts/`。
2. 按需运行 `fetch_broll.py` 获取品牌标志/静帧，写入 `<run>\visuals`；素材来源追加到 `sources.md` 或记录在 manifest。
3. 写 `<run>\assets_manifest.json`，至少包含：
   ```json
   {"assets": [{"type": "page", "slug": "example", "url": "https://...", "dir": "pages/example"}]}
   ```
4. `video_bot.py complete --run "<run>" --stage assets`。
5. `prep_review` 是预备审阅点：`video_bot.py run --until prep_review --auto` 让它通过并停下。

## build — 实现 Remotion 镜头（agent）

1. 按 [shotcraft-fusion-guide.md](../shotcraft-fusion-guide.md) §二 和 `video-talkcraft` 规范搭建 `talkcraft-proj/remotion`；时间锚点用 `timing.json`。
2. 用 `scaffold_shotcraft_kit.py` 注入 `src/shotcraft/` 与真实 demos；复制到 `src/cards/` 的模板卡必须在场景中真实 import 并渲染，不用的卡不要留。
3. 写 `src/workbench.ts`（如使用工作台）并确保 `remotion.config.ts` 使用所选 render profile；保持 2.5D 网页、终端、数据图等电影感镜头配方。
4. 写 `<run>\build_manifest.json`，如：
   ```json
   {"project_dir": "talkcraft-proj/remotion", "entry": "src/index.ts", "cards_used": ["..."]}
   ```
5. `video_bot.py complete --run "<run>" --stage build`，再 `video_bot.py run --run "<run>" --until gates` 执行项目自有门禁。门禁失败先修项目，不要用跳过方式通过。

## render — 渲出有声初版（agent）

1. 按 `video-talkcraft` 流程渲染全片到 `<run>\talkcraft-proj\remotion\out\raw_render.mp4`（带配音与动作音效，未混 BGM；具体渲染命令按其最新 Skill 执行）。
2. `video_bot.py complete --run "<run>" --stage render`；运行时校验 `raw_render.mp4` 存在。
3. `video_bot.py run --run "<run>" --until mix` 执行 `mix_bgm_ducking.py`，生成 `weekly_ai.mp4` 与 `weekly_ai_nobgm.mp4`。
4. `video_bot.py run --run "<run>" --until package` 生成发布交接包；若带 `--targets` 转 [publish.md](./publish.md)。

## 交付前自查

- 成片 `weekly_ai.mp4`、`weekly_ai_nobgm.mp4`、字幕、封面/竖版（打包时生成）与 QA 结果齐全。
- `run_summary` 不再靠手写推断：以 `video_bot.py status --json` 和 `publish_bundle/report.md` 为准。
