# 14 · 番茄发布桥接（`fanqie-publish`）

> 适用场景：作者说“把番茄上传版发到番茄”“上传到番茄”“定时发布”“存草稿”“发布番茄”。
> 本文是 `ani-novel-publish` 调用本机 `fanqie-publisher` 的**唯一合同**；真实平台写入只经这里的两阶段流程。

## 0. 一句话原则

- **可交付 ≠ 已上传**：`audit-upload` 通过只说明 `05_番茄上传版/` 可以作为交付物，不代表任何章节已经在番茄后台。
- **默认两阶段**：`plan` 只读平台、生成计划并返回 `awaiting_author_confirmation`；作者明确确认后，`apply --plan-id <ID>` 才真正新建章节。
- **`auto-volume upload` 只是补本地 TXT**：`auto-volume` 的 `awaiting_author`、`next` 返回 `upload`、卷末报告，都**绝不自动触发真实发布**；要继续发布必须走本文件的 `fanqie-publish plan`。
- **登录只由作者手工完成**：桥接不读取、不打印、不保存 cookie；`login` 命令也不由 skill 自动调用。

## 1. 前置条件（一次性）

1. 本机有 `fanqie-publisher` 仓库（例如 `E:\Development\fanqie-publisher-main`），其 `fanqie_upload.py` 已包含 `agent` 子命令。
2. 作者在该目录手工登录一次：

   ```powershell
   cd <fanqie-publisher-dir>
   python fanqie_upload.py login
   ```

   登录态保存在 fanqie-publisher 自己的运行目录，桥接不会读取其内容。若 `books`/`plan` 返回 `AUTH_REQUIRED`，请作者重新执行这一步。
3. 作者在番茄作家后台**手动建一本空书**（书名与本地 `novel-state.yaml` 的 `title` 一致），不要先手动发章；再用 `books` 找到它的 `bookId`。
4. 配置桥接路径（任选其一，推荐环境变量）：

   ```powershell
   $env:FANQIE_PUBLISHER_DIR = "<fanqie-publisher-dir>"
   # 可选：指定 Python 解释器（默认 python）
   $env:FANQIE_PUBLISHER_PYTHON = "python"
   ```

   也可在每条命令后加 `--publisher-dir <fanqie-publisher-dir> [--python <exe>]`；优先级：命令行 > 环境变量。

## 2. 命令速查

以下命令均在任意目录执行，`<skill_dir>` 指 `ani-novel-publish` 的安装目录：

```text
node <skill_dir>/scripts/novel_cli.mjs fanqie-publish books [--publisher-dir PATH] [--python EXE]
node <skill_dir>/scripts/novel_cli.mjs fanqie-publish configure <novel-dir> --book-id ID [--mode schedule|draft|publish] [--time 12:00,20:00] [--per-day 2] [--use-ai true|false]
node <skill_dir>/scripts/novel_cli.mjs fanqie-publish plan <novel-dir> [--final]
node <skill_dir>/scripts/novel_cli.mjs fanqie-publish apply <novel-dir> --plan-id <ID>
node <skill_dir>/scripts/novel_cli.mjs fanqie-publish status <novel-dir>
```

### 2.1 `books`

只读列出当前登录账号的作品：`[{bookId, name, chapters, words, status}]`。
用于让作者核对“要发到哪本书”。`AUTH_REQUIRED` 表示需要作者手工登录；`BOOKS_UNAVAILABLE` 表示页面没读到作品列表（附带诊断文本）。

### 2.2 `configure`

把发布设置写入 `<novel-dir>/06_发布辅助/fanqie-publish/config.json`：

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--book-id ID` | 必填 | 纯数字；必须由作者明确指定，桥接不猜 |
| `--mode` | `schedule` | `draft` 存草稿 / `schedule` 定时发布 / `publish` 立即发布 |
| `--time` | `12:00` | 逗号分隔的 `HH:MM`；定时模式生效，建议 `12:00,20:00` |
| `--per-day` | `2` | 每天章数，1–20；定时模式生效 |
| `--use-ai` | `true` | `true`/`false`；是否向平台申报 AI 辅助，由作者如实决定 |

`configure` 只写本地配置，不登录、不访问平台。`config.json` 与 `intents/`、`plans/`、`ledger.jsonl` 都在 `06_发布辅助/fanqie-publish/` 下，**绝不放进 `05_番茄上传版/`**。

### 2.3 `plan`（只读，生成计划）

`plan` 依次做：

1. 读取配置与 `novel-state.yaml`（`loadState`）；
2. 运行与 `audit-upload` 同口径的全量审计（复用 `cmdAuditUpload`：`genre/workplace/names/final` 一致）；`passed !== true` → `UPLOAD_AUDIT_FAILED`；
3. 校验上传版章号集合恰好是 `1..state.nextChapter-1`，否则 `UPLOAD_NOT_IN_SYNC`；
4. `state.phase === "completed"` 或显式 `--final` → intent 标记 `final: true`；
5. 写 intent 到 `06_发布辅助/fanqie-publish/intents/<id>.json`，调用 `fanqie_upload.py agent plan --intent <intent> --plan-out <pending>`；
6. 保存计划到 `06_发布辅助/fanqie-publish/plans/<planId>.json`，返回 `status: "awaiting_author_confirmation"` 与 `planId`、摘要、`confirmHint`。

**`plan` 绝不调用 `apply`，绝不写平台。** 返回的 `status` 可能是：

- `awaiting_author_confirmation`：计划就绪，等作者确认后 `apply`；
- `blocked`：有阻断项（见 §4），不得 `apply`；修正后重新 `plan`；
- `nothing_to_do`：平台已包含本地全部章节，无需新建。

### 2.4 `apply`（作者确认后写入）

```powershell
node <skill_dir>/scripts/novel_cli.mjs fanqie-publish apply <novel-dir> --plan-id <planId>
```

- 只接受 `plans/` 目录下已保存的 `planId`；不存在 → `PLAN_NOT_FOUND`。
- Python 侧会重新校验计划内容 hash、确认号、intent 文件 hash、上传版文件 hash、平台章节/草稿/分卷快照；任一变化 → `PLAN_STALE`（旧计划作废，重新 `plan`）。
- 每份计划有独占锁；并发执行 → `PLAN_LOCKED`。
- 执行完成后重新读取平台/草稿箱，按章号+标题逐章核实；**不把提交返回值或批末旧对账当事实**。
- 结果追加到 `06_发布辅助/fanqie-publish/ledger.jsonl`（含 `planId`、`status`、`counts`、`items`、`exitCode`），**不修改 `novel-state.yaml`**。

### 2.5 `status`（本地只读）

返回配置、上传版审计摘要、已保存的 `planIds`、`ledger.jsonl` 最后一条记录。**不启动浏览器、不访问平台**；平台实时状态以重新 `plan` 为准。

## 3. 三种发布模式

| 模式 | 行为 | 平台侧约束 |
| --- | --- | --- |
| `draft` 存草稿 | 新建草稿；同章号同标题草稿跳过（进 `alreadyInDrafts`）；同章号不同标题 → `DRAFT_CONFLICT` | 草稿箱不占公开章节位置；最终核实查草稿箱 |
| `schedule` 定时发布 | 复用 `keep_ahead` 的 `validate_times` / `schedule_after` 语义，从平台队列尾部接排；计划里列出每章精确日期时间 | 执行前首槽必须仍晚于“现在 + 余量”，否则 `PLAN_STALE` |
| `publish` 立即发布 | 新建并立即提交 | 平台只要还有任何未公开/排期中的章（`is_unpublished(display_status)`）→ `PENDING_QUEUE` 阻断 |

- **非 `draft` 模式**下，如果草稿箱里有待发章号的同标题草稿 → `DRAFT_CONFLICT` 阻断，需作者先人工处理该草稿。
- 草稿箱查询对三种模式都会执行，用来发现冲突；平台读取失败/登录失效**不会**被当成“空平台”。
- 卷始终按上传版卷子目录映射到平台分卷（`第N卷 卷名` → `第N卷：卷名`），不依赖 `config.json.auto_volume`：唯一匹配复用；符合既有规则可新建则列入 `volumeActions.will_create`；歧义/非法 → `VOLUME_AMBIGUOUS`。

## 4. 错误码与退出码

### 4.1 退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 全部核实完成 / `nothing_to_do` / `plan` 就绪 |
| `2` | 输入或格式错误（参数、intent、上传版格式等） |
| `3` | 需要作者处理：未登录、Book ID 不存在/书名不符、计划被阻断/过期/被锁、卷歧义等 |
| `4` | 部分成功或无法核实（`partial`/`unverified`）；**禁止重放旧计划**，只能重新 `plan` |
| `1` | 未预期内部错误，或本批没有任何章节被核实（`failed`） |

### 4.2 错误码

**桥接层（Node）**

| code | 含义 / 处理 |
| --- | --- |
| `PUBLISHER_NOT_CONFIGURED` | 未传 `--publisher-dir` 且未设 `FANQIE_PUBLISHER_DIR`，或目录下无 `fanqie_upload.py`；或尚未 `configure` |
| `PUBLISHER_PROTOCOL_ERROR` | Python 无法启动，或 stdout 不是单个 JSON；检查 `--python` 与 `details.stderr` |
| `NOVEL_DIR_REQUIRED` / `NOVEL_DIR_MISSING` | 小说目录缺失或不存在 |
| `CONFIG_INVALID` | `config.json` 损坏或字段非法；重新 `configure` |
| `BOOK_ID_REQUIRED` | 未用 `--book-id` 明确指定作品 |
| `INVALID_MODE` / `INVALID_SCHEDULE_TIME` / `INVALID_PER_DAY` / `INVALID_USE_AI` | `configure` 参数非法 |
| `UPLOAD_AUDIT_FAILED` | 上传版未通过全量审计；按 `details.issues` 修复后重新 `plan` |
| `UPLOAD_NOT_IN_SYNC` | 上传版章号与 `novel-state.yaml.nextChapter` 不一致，或上传版为空 |
| `UPLOAD_FILE_MISSING` | 审计结果里的章节文件读不到 |
| `PLAN_ID_REQUIRED` / `PLAN_NOT_FOUND` | `apply` 缺少或找不到已保存计划 |
| `INVALID_ARGS` | 子命令未知或参数格式错误 |

**Python agent 层**

| code | 退出码 | 含义 / 处理 |
| --- | --- | --- |
| `AUTH_REQUIRED` | 3 | 未登录或登录失效；作者手工运行 `python fanqie_upload.py login` |
| `BOOKS_UNAVAILABLE` | 3 | 作品列表为空/未加载完成；看诊断文本，确认作品在「我的小说」下 |
| `BOOK_NOT_FOUND` | 3 | `bookId` 不在当前账号作品列表；先在后台建空书并重新 `books`/`configure` |
| `BOOK_MISMATCH` | 3 | 平台书名与本地 `novel-state.title` 不一致；疑似配错 Book ID |
| `PLATFORM_READ_FAILED` | 3 | 只读读取平台失败（登录/网络/页面结构）；不会被当成空平台 |
| `PLAN_BLOCKED` | 3 | 计划状态为 `blocked`，看 `blockingIssues` |
| `PLAN_NOT_READY` | 3 | 对 `blocked`/`nothing_to_do` 计划执行 `apply` |
| `PLAN_TAMPERED` | 3 | 计划文件内容与 `planId` 不匹配（被改动或损坏）；重新 `plan` |
| `CONFIRMATION_MISMATCH` | 3 | `--confirm-plan` 与计划 `planId` 不一致 |
| `PLAN_STALE` | 3 | intent/上传文件/平台快照/排期已变化；重新 `plan` |
| `PLAN_LOCKED` | 3 | 同一计划正在执行；确认无进程后可人工删除对应 `.lock` 文件 |
| `PLAN_NOT_FOUND` / `INVALID_PLAN` | 3 / 2 | 计划文件缺失或损坏 |
| `EDITOR_UNAVAILABLE` | 3 | 无法进入新建章节编辑器；未写入任何章节 |
| `INVALID_INTENT` / `INVALID_PLAN_PATH` | 2 | intent 格式非法，或计划输出路径落在上传扫描目录内 |
| `UPLOAD_AUDIT_NOT_PASSED` | 3 | intent 未声明 `audit.passed === true` |
| `UPLOAD_FILE_HASH_MISMATCH` / `UPLOAD_FILE_UNREADABLE` / `UPLOAD_NOT_UTF8` | 2 | 上传版在审计后被改动、不可读或不是 UTF-8 |
| `UPLOAD_CHAPTER_MISMATCH` / `UPLOAD_TITLE_MISMATCH` / `UPLOAD_BODY_EMPTY` / `INVALID_UPLOAD_*` | 2 | 上传版首行/文件名/正文不符合合同 |
| `UPLOAD_VOLUME_PATH_MISMATCH` / `INVALID_VOLUME_DIR` | 2 | 卷目录与章节路径不一致或卷目录命名非法 |
| `LOCAL_DUPLICATE_CHAPTER` / `LOCAL_CHAPTER_GAP` | 2 | 本地章号重复或不连续 |
| `PARTIAL_OR_UNVERIFIED` | 4 | 部分成功或无法核实；**重新 `plan`**，不要重放旧计划 |
| `PUBLISH_FAILED` | 1 | 本批没有任何章节被核实；按 `items[].error` 修复后重新 `plan` |
| `INTERNAL_ERROR` | 1 | 未预期内部错误；保留 stderr 日志 |

**计划内的阻断码（`blockingIssues[].code`，均不写入）**

| code | 含义 |
| --- | --- |
| `REMOTE_GAP` | 平台已有章号存在缺口；补不回原位，必须人工处理 |
| `REMOTE_DUPLICATE` | 平台同一章号出现多次 |
| `REMOTE_AHEAD` | 平台存在本地没有的章（本地落后或传错书） |
| `REMOTE_TITLE_CONFLICT` | 平台已有章的短标题与本地不一致 |
| `REMOTE_UNPARSED_CHAPTER` | 平台有无法解析章号的章节 |
| `DRAFT_CONFLICT` | 草稿箱占用待发章号且标题冲突（或非 draft 模式占用） |
| `PENDING_QUEUE` | `publish` 模式下平台仍有未公开/排期中的章 |
| `VOLUME_AMBIGUOUS` | 目标卷同时匹配多个平台卷，或无法按规则新建 |
| `SCHEDULE_INVALID` / `SCHEDULE_UNAVAILABLE` | 定时排期无法生成 |
| `BOOK_MISMATCH` | 平台书名与本地作品名不一致 |
| `DRAFT_UNRECOGNIZED` / `DRAFT_OUT_OF_RANGE` / `DRAFT_FOR_CHAPTER_ON_PLATFORM` | 仅 `warnings`，不阻断，但需作者知晓 |

## 5. 恢复流程

| 情况 | 正确动作 |
| --- | --- |
| `AUTH_REQUIRED` | 作者手工 `python fanqie_upload.py login`，再重新 `plan` |
| `BOOK_NOT_FOUND` / `BOOK_MISMATCH` | 核对 `books` 与本地书名；改 `configure --book-id` 或修正配置 |
| `blocked`（`REMOTE_GAP`/`REMOTE_AHEAD`/`REMOTE_TITLE_CONFLICT`/`DRAFT_CONFLICT`/`PENDING_QUEUE`/`VOLUME_AMBIGUOUS`） | 把 `blockingIssues` 原样告诉作者；不要绕过、不要手改平台状态；按建议人工处理后重新 `plan` |
| `PLAN_STALE` | 平台或文件已变化；重新 `plan` 拿新 `planId`，旧计划作废 |
| `PLAN_LOCKED` | 确认没有另一个 `apply` 在跑；如确认是陈旧锁，由作者人工删除 `plans/<planId>.lock` 后重新 `plan` |
| `partial` / `unverified`（退出码 4） | **不要重放旧计划**；重新 `plan`，平台已存在的章会自动进 `alreadyOnPlatform`；若平台状态异常，到番茄后台人工核对后再 `plan` |
| `failed`（退出码 1） | 按 `items[].error` 修复（如平台限流、字数上限）；重新 `plan` |
| 中途断电/崩溃 | 锁文件可能残留；先确认无进程，再人工清理锁；重新 `plan`（不要复用旧计划） |

## 6. 与 `auto-volume` 的边界

- `auto-volume submit` 成功后生成上传版；`auto-volume upload` 只是崩溃恢复时**补本地 TXT 与对照表**，不访问平台。
- `auto-volume` 返回 `awaiting_author` 或 `action: "upload"` 时，footer 只推荐“先抽检/补齐上传版”，**不推荐、也不执行真实发布**。
- 只有作者明确说“发布/上传到番茄”时，才进入本文件流程；先 `plan`，把计划摘要与 `planId` 给作者确认，确认后才 `apply`。

## 7. 本地文件布局

```text
<novel-dir>/
├─ novel-state.yaml                    # 只读；桥接不改
├─ 05_番茄上传版/                      # 只读扫描；桥接不写
│  └─ 第1卷 卷名/第001章_短标题.txt
└─ 06_发布辅助/
   └─ fanqie-publish/
      ├─ config.json                   # configure 写入
      ├─ intents/<id>.json             # plan 写入的发布意图（含文件 hash）
      ├─ plans/<planId>.json           # 计划；planId 是内容 sha256
      └─ ledger.jsonl                  # apply 结果追加
```

以上辅助目录不含 cookie、不含登录态；cookie 只存在 fanqie-publisher 自己的运行目录中。
