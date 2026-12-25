# publish_copy — 平台化文案与发布审核

当运行带 `--targets` 时，`package` 阶段会生成 `publish_bundle/`（包含资产、默认草稿文案）和 `<run>/publish_copy.template.json`。`publish_copy` 是 Agent 阶段，`publish_review` 是必须由用户确认的人工阶段。

## 1. 写平台化文案

1. 读 `<run>\publish_bundle\brief.md`、`publish_copy.template.json`、`publish_bundle/publish.json` 的 `targets`，以及 [social-video-publisher/SKILL.md](../../../social-video-publisher/SKILL.md) 的平台规则。
2. 新建 `<run>\publish_copy.json`，不要直接改 `publish.json`：
   ```json
   {
     "targets": {
       "douyin_main": {"title": "抖音标题", "desc": "抖音口吻简介与话题", "tags": ["AI", "开源"]},
       "youtube_main": {
         "title": "YouTube title",
         "desc": "Description\n\nSource: https://...",
         "tags": ["AI", "OpenSource"],
         "visibility": "unlisted"
       },
       "xiaohongshu_main": {"title": "小红书标题（≤20字）", "desc": "小红书口吻正文", "tags": ["AI", "效率"]}
     }
   }
   ```
   可选字段：`schedule_at`（带时区 ISO 8601，仅抖音/小红书首版支持）、`playlist`（YouTube）、`cover`（相对 copy 文件或 run 目录的路径）、`video`（`master` 或 `vertical`）、`account`（逻辑账号引用，默认 target_id）。
3. 标题/正文/标签各平台重写，不把同一段话贴三处；保留事实来源，YouTube 默认先 `unlisted`，不要擅自改 `public`。
4. 把文案写入 `publish_copy.json` 后重跑打包，让最终 bundle 绑定文案：
   ```powershell
   python "<bot-root>\scripts\video_bot.py" rerun --run "<run>" --stage package --force
   python "<bot-root>\scripts\video_bot.py" run --run "<run>" --until package
   python "<bot-root>\scripts\video_bot.py" complete --run "<run>" --stage publish_copy
   python "<bot-root>\scripts\video_bot.py" run --run "<run>" --auto --until publish_review
   ```
5. 可选先本地校验：`python "<publisher-root>\scripts\publisher.py" validate --bundle "<run>\publish_bundle"`。常见错误（`COPY_NOT_REVIEWED`、`TITLE_TOO_LONG`、`SCHEDULE_UNSUPPORTED`、`COMMERCIAL_LICENSE_NOT_CLEARED` 等）修文案/授权后重跑 `package` 与 `publish_copy`。

## 2. 审核与发布边界

- `publish_review` 永远需要用户明确同意，`--auto` 不会通过它。用户确认后：
  `video_bot.py complete --run "<run>" --stage publish_review --note "user approved bundle <hash>"`。
- 随后由 `social-video-publisher` 执行硬门禁：
  ```powershell
  python "<publisher-root>\scripts\publisher.py" validate --bundle "<run>\publish_bundle"
  python "<publisher-root>\scripts\publisher.py" approve --bundle "<run>\publish_bundle" --targets all --by "<user>"
  python "<publisher-root>\scripts\publisher.py" publish --bundle "<run>\publish_bundle" --dry-run --json
  # 真实试发一次一个平台：
  python "<publisher-root>\scripts\publisher.py" publish --bundle "<run>\publish_bundle" --targets douyin_main --interactive
  ```
- 文案/素材/选项变更会改变 `bundle_hash`，必须重新走 `package → publish_copy → publish_review → validate → approve`。
- `accepted/scheduled` 不是 `published`；以平台后台核对后 `publisher resolve` 落账。`needs_reconcile` 时停止并核对，禁止直接重新上传。
