# GitHub 模式阶段说明（1B 强鼓点开源大片）

> 目标：60–90 秒、单仓深度秀或 Top 3 快闪；统一交付 `github_spotlight.mp4` 与 `github_spotlight_nobgm.mp4`。所有路径相对 `<run>`。

## select — 选仓库与成片形态（agent）

1. 读 `github_candidates.json`；手动模式下若有多个候选，向用户展示 Top 3–5（Star 数、定位、安装命令数、是否有 benchmark），让用户选单仓大片或 Top 3 巡礼，并确认纯音乐或可选 30–45 秒短口播。
2. 写 `<run>\selection.md`：选定 `owner/repo`、形态（单仓/Top3）、纯 BGM 或短口播、核心理由与要展示的真实安装命令来源。
3. `video_bot.py complete --run "<run>" --stage select`。

## beats — 节拍网格（command）

运行时自动执行 `analyze_bgm_beats.py --preset <beat-preset> --out-dir <run>/<project_dir>/src`；产出 `beatsGrid.ts` 与 `beat_grid.json`。默认工程目录 `github-promo`，由 `init --project-dir` 或输入决定。不要手改 `BPM/T0`。

## assets — 仓库页切片、抠图与图标（agent）

1. `capture_webpage.py --url https://github.com/<owner>/<repo> --out "<run>\github-promo\public\pages\repo"`（或你的 project_dir）。
2. `fetch_broll.py --logos github,<language> --out "<run>\github-promo\public"`；页面来源与统计口径写入 `<run>\sources.md`。
3. 写 `<run>\assets_manifest.json`，列出实际使用素材及出处。
4. `video_bot.py complete --run "<run>" --stage assets`。

## build — 黄金 6 镜（agent）

1. 先读 [shotcraft-fusion-guide.md](../shotcraft-fusion-guide.md) §三 与 `video-shotcraft` 当前 Skill；在 `<run>\github-promo` 搭 Remotion 工程并用 `scaffold_shotcraft_kit.py` 注入 `PageCam`/`Polish`/`Look`/`DigitRoll`/`ClipCard` 与六个真实 demo。
2. 所有镜头切点/重拍锚在 `beatsGrid.ts` 的 `beatF(n)`；真实 Star 数、安装命令、benchmark 只能来自抓取/README，禁止编造。至少实现 6 镜：Hook、Repo Dive + Star、Terminal 3D、Features/架构、Benchmark/生态、开源协议收尾。
3. 写 `src/workbench.ts` 多轨清单；封面/图标与模板卡真实 import 并挂载。写 `<run>\build_manifest.json`，`project_dir` 指向 `github-promo`。
4. `video_bot.py complete --run "<run>" --stage build`，再 `video_bot.py run --run "<run>" --until gates`。

## render — 双版成片（agent）

1. 按 `video-shotcraft` 渲染/混音到 `<run>\github_spotlight.mp4` 与 `<run>\github_spotlight_nobgm.mp4`（两遍 -15 LUFS，视频规格按 shotcraft 指南）。
2. `video_bot.py complete --run "<run>" --stage render`；运行时要求两份视频都存在。
3. `video_bot.py run --run "<run>" --until package`；带平台目标时按 [publish.md](./publish.md) 写文案并审核。

## 可选短口播

若用户选“30–45 秒极简金句短口播”，仍按当前 DAG 在 `build` 中实现，不新增隐藏阶段；配音与时间戳由 Agent 在项目内完成并把来源写入 `build_manifest.json`。
