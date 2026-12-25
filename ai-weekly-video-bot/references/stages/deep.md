# Deep 模式阶段说明（anything2explainer 黑底 MG）

> 目标：3–5 分钟单事件原理科普；以 `anything2explainer` 当前 Skill 为制作规范，运行目录里交付 `deep_explainer.mp4` 与 `qa/deep_review.md`。

## topic — 主题与一手信源（agent）

1. 读 `raw_pulse.json`，选本周技术深度第一且可核实的一个事件/论文；用 `fetch_news.py --extract-url` 提纯一手论文/官方博客。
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
