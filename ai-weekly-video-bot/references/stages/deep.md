# Deep 模式阶段说明（anything2explainer 黑底 MG）

> 目标：3–5 分钟单事件原理科普；以 `anything2explainer` 当前 Skill 为制作规范，运行目录里交付 `deep_explainer.mp4` 与 `qa/deep_review.md`。

## topic — 主题与一手信源（agent）

先检查本期是否有 `news_events.json`。存在时用事件编号代替文章编号。读取 `news_guide.json`，保持 `run_id` 和 `edition` 与事件文件一致，为所有 `recommended` 为真或 `domestic` 非空的事件填写 `events`。每项如 `{"E001":{"title":"中文标题","angle":"一句话看点","shot":"具体镜头"}}`。基于信源写作，保留品牌、版本和不确定性。运行 `python "<bot-root>\scripts\video_bot.py" board --run "<run>"`，分享本地看板路径。
    
收到复制的 `run_id@edition E001 E002` 或用户导出的 `selection.json` 时，核对运行标识、版本和全部 ID 后按选择查找 `sources`，不匹配则停止并提醒用户。只从公开原文核实事实，待核实的画面不能承诺可用。旧运行继续使用下文的文章编号。

1. 读 `news_candidates.md`，新版按 E 编号查 `news_events.json`，旧版在 `raw_pulse.json` 的 `articles` 中按编号查找论文和机构博客，不限于前 24 条。旧运行目录直接读 `articles`。用户想自己选题时先展示 5–8 个有技术细节、可做画面演示的方向（不足时如实展示），保留原编号并附完整清单。已有选择、委托代选或 `--auto` 时直接选一个事件；用 `fetch_news.py --extract-url` 提纯一手论文或官方博客，核实事件日期。
2. 写 `<run>\deep_topic.md`：核心问题、受众预设、3–5 个必须讲清的概念、一手 URL 清单、不能讲错的数字/限制；至少一个 http(s) 来源。
3. `video_bot.py complete --run "<run>" --stage topic`。

## build — 用 anything2explainer 实现（agent）

1. 读取已锁定的 `anything2explainer` Skill，按它的阶段在 `<run>\explainer-<slug>` 建工程；解说词按 `humanizer-zh-2` 去 AI 味，默认中文 3–5 分钟、`dots` 幕底、`edge-tts zh-CN-YunxiNeural` 原速（以该 Skill 当前说明为准）。
2. 写 `<run>\build_manifest.json`：`{"project_dir":"explainer-<slug>","entry":"...","spec":"anything2explainer"}`。
3. `video_bot.py complete --run "<run>" --stage build`。

## render — 成片（agent）

1. 按 `anything2explainer` 当前 Skill 渲染并导出 `<run>\deep_explainer.mp4`（保持有音轨）；不要用占位空文件。
2. `video_bot.py complete --run "<run>" --stage render`。

## qc — 独立审片（agent）

1. 按 `anything2explainer` 的 QC 判据检查画面/事实/字幕/音轨；写 `<run>\qa\deep_review.md`，列出检查项、发现的问题（若有）与最终结论。
2. `video_bot.py complete --run "<run>" --stage qc`，再 `video_bot.py run --run "<run>" --until package`。
3. 带发布目标时按 [publish.md](./publish.md)。Deep 模式没有 `gates`/`mix` 阶段，QC 与最终视频音轨由本流程保证。
