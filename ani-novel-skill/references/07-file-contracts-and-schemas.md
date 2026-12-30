# 07 · 文件合同与标准模板速查（Obsidian & Standard 双布局）

> 本文汇总 Obsidian 知识库布局（默认）与标准工程布局下全部权威文件、台账同步模板与 Critic 验收 JSON 模板。

## 1. `novel-state.yaml`（Obsidian: `.ani-novel/novel-state.yaml` / Standard: `novel-state.yaml`）

```yaml
schemaVersion: 2
novelId: 00000000-0000-4000-8000-000000000001
title: 作品名
layout: obsidian # obsidian | standard
scope: long      # long | short
genre: workplace # 可选：workplace 等，init --genre 或 set-genre 写入，自动启用对应检查
phase: discovery # discovery | writing | completed
currentVolume: 1
nextChapter: 1
approvalMode: milestone # milestone | autonomous_opening
confirmedPlan: # 仅在作者确认当前卷计划与曲线后存在
  volume: 1
  planSha256: "0000000000000000000000000000000000000000000000000000000000000000"
  curveSha256: "0000000000000000000000000000000000000000000000000000000000000000"
files: {}
updatedAt: "2026-01-01T00:00:00.000Z"
```

> 可选 `customStyleRules.cooccurrenceRules[]`：由 `style-rules --add/--remove/--list` 管理。`scope` 支持 `paragraph`（空行分隔，推荐用于表里隔离）、`sentence`（句末标点分隔）和 `dialogue`（每个独立引号对白分别判定，不跨对白合并）。`warning` 阻断，`advisory` 只提醒。可选 `styleSample`（P2，`style-sample` 管理，≤1600 字）：作者提供的样章笔风母本；`assemble-context` 会以 `layers.styleSample` 注入 Writer/修复 Prompt，Critic 不注入；不写入正文或台账。草稿/被拒稿快照保存在 `workspace/versions/chapter-NNN/`（Obsidian 为 `.ani-novel/versions/chapter-NNN/`），不在 `state.files` 跟踪范围内，详见 [12-prompt-contracts.md](./12-prompt-contracts.md) 第七节。可选 `ruleCards: { preset, enabled[] }` 由 `rule-cards` 管理，注入 Writer/修复/Critic 的“作者启用写作规则卡（补充约束）”，详见 [13-rule-card-presets.md](./13-rule-card-presets.md)。

> 可选 `chapterDialogueModes` 按章号保存提交时声明的对话模式，例如 `chapterDialogueModes: { "1": solo }`。上传审计按章读取，旧作品可省略。

## 2. 连续性账本 `ledger.yaml`（Obsidian: `.ani-novel/ledger.yaml` / Standard: `book/ledger.yaml`）

```yaml
version: 1
decisions:
  - id: decision-001
    text: 作者已经确认的方向或边界
    source: author
characters:
  - id: hero
    name: 主角名
    role: 主角
    goal: 当前目标
    state: 当前真实状态
    knowledge:
      - "已证实掌握的事实"
    relationships:
      - "mentor: 师徒——导师已在开篇前收主角入门"
    items:
      - "停摆的旧机械表"
    abilities:
      - "过目不忘的账目核对能力"
worldRules:
  - id: rule-001
    rule: 会限制剧情的世界硬规则（含限制与代价）
    exceptions: []
openThreads:
  - id: thread-001
    kind: promise # promise | mystery | conflict
    text: 已建立的承诺、悬念或冲突
    status: open # open | advanced | resolved
    introducedChapter: 0
    lastAdvancedChapter: 0
    dueFrom: 3 # 可选，正整数；计划开始回收的章号
    dueTo: 8 # 可选，正整数；计划完成回收的章号（dueFrom <= dueTo）
worldFacts: # 可选，P1：正文已发生的物品/地点/秘密/势力/事件变化（只追加）
  - chapter: 1
    kind: item # item | location | secret | faction | event
    subject: 账册底联
    change: 林辰持有并当众亮出底联
timeline:
  - chapter: 1
    time: 第一日深夜
    event: 主角当众拆穿货单手脚，换来三天缓冲期
    location: 旧仓结算堂
continuity: []
```

## 3. Obsidian 设定与总纲模板（`00_设定/世界观.md` & `01_大纲/总纲.md`）

### `00_设定/世界观.md`

```markdown
---
tags: [设定, 世界观]
---

# 世界观与核心规则

## 世界框架与时代背景
-

## 世界硬规则（含限制与代价）
1. **规则一**：内容；限制与代价：……

## 金手指 / 核心变量
- 能力/优势：
- 限制与成长代价：

## 势力与关键地点
-
```

### `01_大纲/总纲.md`

```markdown
---
tags: [大纲, 总纲]
---

# 《作品名》总纲

- **暂定书名**：
- **一句话故事（Premise）**：
- **题材/平台与目标读者**：
- **篇幅、叙事视角与文风**：
- **雷点与创作禁区**：
- **主要阅读回报**：
- **主角反差与欲望**：
- **核心冲突与故事发动机**：
- **开篇钩子**：
- **升级路线**：
- **关键角色关系**：[[林辰]] 与 [[陈管事]] ……
- **世界硬规则索引**：见 [[世界观]]
- **主要风险**：

## 主线三幕与结局方向

- **第一幕（起爆与入局）**：
- **第二幕（升级与中段翻转）**：
- **第三幕（终局清算与结局方向）**：
```

## 4. 人物卡模板（Obsidian: `00_设定/人物/<角色名>.md` / Standard: `book/characters/<id>.md`）

```markdown
---
id: hero
tags: [人物, 主角]
aliases: [阿辰]
别名: 阿辰
阵营: 旧仓商号
状态: 承压破局中
---

# 林辰

> 角色 ID：hero

- 叙事功能：
- 外在目标：
- 内在需要：
- 核心矛盾：
- 能力与限制：
- 外貌与辨识特征：二十四岁左右，偏瘦挺拔，常穿洗旧深灰工装夹克，左手腕戴一块停摆的旧机械表，思考时会用拇指摩挲表冠
- 行为与声音：
- 秘密与知情边界：
- 关系张力：与 [[陈管事]] 争夺结算权与旧仓控制权
- 人物弧检查点：
- 不可漂移项：
```

> 标准布局可省略顶部 YAML frontmatter，文件名使用 `<character-id>.md`。

## 5. 分卷大纲模板（Obsidian: `01_大纲/第1卷.md` / Standard: `volumes/volume-001.md`）

```markdown
---
volume: 1
tags: [大纲, 分卷]
---

# 第一卷：卷名

- 起点：
- 主要目标：
- 压力来源：
- 关系变化：
- 升级或损失：
- 小高潮节点（每 5–10 章）：
- 中段翻转：
- 卷末大高潮与钩子：

## 第 1 章：章节暂名

- **goal**：
- **resistance**：
- **turn**：
- **characterShift**：
- **payoff**：
- **hook**：
```

## 6. 正文模板（Obsidian: `02_正文/第001章_标题.md` / Standard: `chapters/chapter-001.md`）

```markdown
---
chapter: 1
volume: 1
tags: [正文]
summary: 一句话摘要
---

## 第1章 短标题

（纯净正文，正文前后绝不夹带节拍提纲、解释或创作说明。）
```

> 新书新章默认同步生成番茄上传版纯文本（`05_番茄上传版/第N卷 卷名/第NNN章_短标题.txt`），完整目录合同、标题长度与 5 项自检见第 12 节；内部正文标题须与上传版短标题一致。

## 7. Obsidian 台账笔记模板（`03_台账/{人物状态.md, 时间线.md, 伏笔.md}`）

CLI 执行 `sync-obsidian` 或 `commit-chapter` 时，**只更新 `ani-sync` 注释块内部**，块外的手写笔记永久保留：

```markdown
---
tags: [台账, 人物状态]
---

# 人物状态台账

> 你可以在下方同步区块之外自由记录灵感与批注，同步不会覆盖你的手写内容。

<!-- ani-sync:start -->
（由 CLI 自动从 ledger.yaml 渲染，含 [[角色名]] 与章节 [[双链]]）
<!-- ani-sync:end -->
```

## 8. 全书与分卷张力曲线（`tension-curve.yaml` & `volume-001-tension.yaml`）

```yaml
schemaVersion: 1
kind: book
title: 全书目标张力曲线
basis:
  blueprintSha256: "0000000000000000000000000000000000000000000000000000000000000000"
  generatedAt: "2026-01-01T00:00:00.000Z"
calibration:
  status: aligned # aligned | needs_recalibration
  reasons: []
points:
  - id: book-001
    progress: 0
    label: 开篇入局
    tension: 55
    emotion:
      kind: curiosity # anticipation|curiosity|pressure|fear|exhilaration|grief|warmth|relief
      intensity: 3    # 1..5
    function: hook    # hook|setup|escalation|turn|reveal|payoff|breather|climax|aftermath
    rationale: 第一章立刻触发危机与核心卖点
    source: ai        # ai | author
    locked: false
  - id: book-002
    progress: 100
    label: 终局收束
    tension: 95
    emotion:
      kind: exhilaration
      intensity: 5
    function: climax
    rationale: 主线终极兑现
    source: ai
    locked: false
```

```yaml
schemaVersion: 1
kind: volume
volume: 1
title: 第一卷目标张力曲线
chapterRange:
  from: 1
  to: 3
basis:
  blueprintSha256: "0000000000000000000000000000000000000000000000000000000000000000"
  bookCurveSha256: "0000000000000000000000000000000000000000000000000000000000000000"
  volumePlanSha256: "0000000000000000000000000000000000000000000000000000000000000000"
  generatedAt: "2026-01-01T00:00:00.000Z"
calibration:
  status: aligned
  reasons: []
points:
  - id: ch-001
    chapter: 1
    label: 危机入局
    tension: 58
    emotion:
      kind: pressure
      intensity: 3
    function: hook
    rationale: 建立即时压力与主角欲望
    source: ai
    locked: false
```

## 9. 实际张力、机制迁移、作者偏好与修改提案

- 实际张力文件（Obsidian: `.ani-novel/volume-001-tension-actual.yaml` / Standard: `workspace/analysis/volume-001-tension-actual.yaml`）：结构包含 `schemaVersion: 1`、`kind: actual`、`volume`、`basis.{targetCurveSha256, volumePlanSha256, chapterHashes, generatedAt}`、`points`、`diagnostics`。
- 机制迁移提案（Obsidian: `.ani-novel/adaptations/<id>.yaml` / Standard: `workspace/references/adaptations/<id>.yaml`）：包含 `schemaVersion: 1`、`id`、`status: proposed|approved|rejected|stale`、`scope.{fromChapter, toChapter}`、`selectedInsightIds`、`selectedInsights`（**严禁含 `evidence` 字段**，CLI `validate` 强制拦截 `ADAPTATION_EVIDENCE_LEAK`）、`summary`、`constraints.{planning, writing, review}`、`authorityFiles`（蓝图/世界观/全书曲线/当前卷计划的 SHA-256，不含 `ledger.yaml`）。
- 作者偏好（Obsidian: `.ani-novel/author-preferences.yaml` / Standard: `workspace/author-preferences.yaml`）：包含 `signals: [{ id, kind: choice|like|dislike, scope: novel|global, value, excerpt?, createdAt }]`（保留最近 200 条，通过 `pref --add/--list` 管理）。

## 10. Critic 独立验收 JSON 合同（供 `commit-chapter --critic` 使用）

> P0/P1 起 `build-prompt --role critic` 生成的模板约定：`issues[]` 每项使用 `{id, severity, category, quote, problem, fixDirection}`，其中 `id` 为唯一问题编号（如 `I1`，Verifier 按它逐条复核），`quote` 是待验收草稿中可逐字定位的短摘录；无问题时必须为 `[]`。`verdict:"accepted"` 时 `issues` 也应为空（或仅保留已解释的非阻断备注，不得借此绕过硬门禁）。

```json
{
  "verdict": "accepted",
  "summary": "第 1 章完成即时入局与首个不可撤回变化，无复演与连续性冲突。",
  "issues": [],
  "continuityDelta": {
    "characterUpdates": [
      {
        "id": "hero",
        "goal": "在三日内凑齐首笔违约金并反查账目",
        "state": "已拿到旧仓钥匙，左臂擦伤",
        "knowledge": ["发现货单签名被篡改"],
        "relationships": ["rival-chen: 对立——对方当众扣押了主角货款"],
        "items": ["停摆的旧机械表", "旧仓钥匙"],
        "abilities": ["过目不忘的账目核对能力"]
      }
    ],
    "worldRules": [],
    "threads": [
      {
        "id": "thread-002",
        "kind": "mystery",
        "text": "旧仓货单上的陌生印章归属",
        "status": "open",
        "dueFrom": 3,
        "dueTo": 8
      }
    ],
    "worldFacts": [
      { "kind": "item", "subject": "旧仓钥匙", "change": "林辰当前持有旧仓钥匙" }
    ],
    "timelineEvents": [
      {
        "time": "第一日深夜",
        "event": "主角用原始复写底联拆穿货单手脚，换得三日缓冲期",
        "location": "旧仓结算堂"
      }
    ],
    "changes": ["主角被迫接下三日赌约并取得旧仓钥匙"]
  },
  "newCharacterProfiles": [
    {
      "id": "rival-chen",
      "name": "陈管事",
      "content": "---\nid: rival-chen\ntags: [人物, 反派]\naliases: [老陈]\n别名: 老陈\n阵营: 行会结算处\n状态: 当众受挫准备断供\n---\n\n# 陈管事\n\n> 角色 ID：rival-chen\n\n- 叙事功能：前期直接压迫源\n- 外在目标：吞并旧仓名额\n- 内在需要：守住自己在东家面前的体面\n- 核心矛盾：贪利却极度怕担责\n- 能力与限制：掌握结算签字权，但账目经不起细查\n- 外貌与辨识特征：四十出头，微胖圆脸，穿深蓝绸褂，右手食指戴一枚黄玉扳指，说话前爱先轻磕桌面\n- 行为与声音：语速慢，喜用规矩压人\n- 秘密与知情边界：知晓货单动过手脚，不知主角已保留底联\n- 关系张力：与 [[林辰]] 正面争夺货款与旧仓控制权\n- 人物弧检查点：当前占尽上风，首次失算后会狗急跳墙\n- 不可漂移项：绝不亲自做脏活，必先找替罪羊"
    }
  ],
  "actualTension": {
    "tension": 60,
    "emotion": {
      "kind": "pressure",
      "intensity": 3
    },
    "function": "hook",
    "evidence": ["陈管事的黄玉扳指在账册上轻磕两下，把扣款单推到桌沿。"],
    "confidence": 0.9
  }
}
```

## 11. 市场雷达快照与题材分析合同（`latest.yaml` & `genre-summary.yaml`）

- 榜单快照（Obsidian 多书库最外层: `<vault>/.ani-novel/market-radar/latest.yaml` + `<vault>/00_市场雷达/` 报告，单书子目录调用自动上浮至 `<vault>` / Standard: `workspace/market-radar/latest.yaml` / 未初始化普通项目: `<project>/market-radar/latest.yaml` / `--in-place`: `<dir>/latest.yaml`）：
```yaml
schemaVersion: 1
capturedAt: "2026-12-20T10:30:00.000Z"
sources:
  - id: fanqie-new
    platform: fanqie # fanqie | qidian | jinjiang
    label: 番茄小说 · 新书榜
    sourceUrl: "https://fanqienovel.com/rank/1_1"
    status: succeeded # succeeded | failed
    itemCount: 30
items:
  - id: "24位sha256前缀"
    sourceId: fanqie-new
    platform: fanqie
    rank: 1
    title: 书名
    author: 作者名 # 可选；缺失时 UI 显示“作者未公开”
    category: 分类 # 可选
    heatLabel: 在读标签 # 可选
    sourceUrl: "https://fanqienovel.com/page/..."
```

- 题材分析（`genre-summary.yaml` 与 `history/<ts>/summary.yaml`）：
```yaml
schemaVersion: 1
snapshotCapturedAt: "2026-12-20T10:30:00.000Z"
sourceIds: [fanqie-new]
selectedItemIds: ["..."]
selectedCount: 30
generatedAt: "2026-12-20T10:32:00.000Z"
overview: "2–4 句可见信号概述，并明确声明这不是成功保证。"
genres: # 2–8 项（推荐 2–4 项）
  - name: 题材名
    observation: 聚合观察
    evidence: ["所选榜单元数据中实际出现的书名/分类/标签"]
feelCards: # 4–8 张（推荐 4 张）
  - id: growth
    label: 成长破局
    prompt: "给开书阶段的直接中文原创需求（16–400 字）"
    reason: "来自本次公开快照的理由"
```

- 快速开书种子（`buildQuickStartSeeds` 返回）：每项包含 `id`、`kind`（`genre | feel`）、`label`、`guidedTitle`、`guidedPrompt`（3 候选引导模式，含原创声明）与 `autonomousPrompt`（`autonomous_opening` 第 1–3 章全自动授权模式，含原创声明）。

## 12. 番茄上传版目录与命名合同（`05_番茄上传版/` + `06_发布辅助/`）

> 新书、新章节默认按本合同生成；供 `fanqie-publisher` 勾选「自动建卷/切卷」时按卷子文件夹自动新建分卷并扫描单章。内部稳定正文仍在 `02_正文/`（Standard: `chapters/`），两者文字必须一致，上传版只去格式壳。

### 12.1 目录结构

```text
<单书根目录>/
├─ 02_正文/                              # 内部稳定正文（保留 frontmatter 与 ## 标题）
│  ├─ 第001章_旧仓夜雨里翻出第二本暗账.md
│  └─ 第002章_账册背面那枚陌生私印是谁盖的.md
├─ 05_番茄上传版/                         # fanqie-publisher 扫描根（只允许卷子文件夹 + 单章 txt）
│  ├─ 第1卷 旧仓风起/
│  │  ├─ 第001章_旧仓夜雨里翻出第二本暗账.txt
│  │  └─ 第002章_账册背面那枚陌生私印是谁盖的.txt
│  └─ 第2卷 番外·渡口来客/
│     └─ 第031章_渡口夜雾里追来一纸染血旧约.txt
└─ 06_发布辅助/                           # 与上传版同级，禁止放进上传扫描目录
   ├─ 目录与分章对照表.md
   ├─ 旧仓账本_全书合并版.txt
   └─ 自动上传.ps1
```

### 12.2 命名与格式硬合同

| 对象 | 规则 | 示例 |
| --- | --- | --- |
| 短标题 | 不含 `第X章 ` 前缀；**4–10 字**（硬上限 12 字，禁长标题与对称/双半句标题）；保留核心冲突/反转/爽点；单行不断句；标点仅中文全角或 `·`；非全书终章禁 `（大结局）/（完）/（全书完）` | `夜雨暗账`（4 字） |
| 卷子文件夹 | `第N卷 卷名` 或 `第N卷 番外·卷名`；阿拉伯数字序号开头；卷名简洁有力、无非法字符；卷序自然排列 | `第1卷 旧仓风起`、`第2卷 番外·渡口来客` |
| 单章 TXT 文件名 | `第NNN章_<短标题>.txt`；UTF-8 纯文本；章号固定三位零填充、全书连续（跨卷不重置）；不得平铺在 `05_番茄上传版/` 根层 | `第001章_夜雨暗账.txt` |
| TXT 首行与内文 | 首行 `第N章 <短标题>`（无 `#`/`##`）；空一行；直接正文；全文零 Markdown 符号（禁 `**`、`*`、`` ` ``、`>`、`---` 等、frontmatter、双链、列表、代码块、HTML），无 beats/摘要/字数说明 | `第1章 旧仓夜雨里翻出第二本暗账` + 空行 + 正文 |
| 单章正文字数 | **2000–2500 字，下限 1800 字**；不含首行标题与空行；快节奏短段 | — |
| 全书签约目标 | 立项/大纲阶段按 [10-fanqie-signing-and-publishing.md](./10-fanqie-signing-and-publishing.md) 锁定路线与卡档字数：完本女频 32–40 万字（约 160 章）、女频经营/快穿 52–60 万字、男频起步 52–60 万字（约 240 章）、升级换地图 82–88 万字（跨 15/30/50/80/100 万档留 2–3 万）；半连载 30 万字处留钩子；短篇 12,000–18,000 字 | — |
| 扫描目录隔离 | `05_番茄上传版/` 内仅卷子文件夹及其单章 `.txt`；合并 TXT、对照表、脚本、封面等一律放同级 `06_发布辅助/` | — |

- **标题禁用字符**：Windows 非法字符 `\ / : * ? " < > |` 及换行符严禁进入标题、卷名与文件名；标点统一中文全角标点或中圆点 `·`（如 `·` 而非英文句点）。
- **大结局标记限制**：只有真正全书正文最后一章才允许按主题使用完本提示；其余任何章节标题严禁出现 `（大结局）`、`（完）`、`（全书完）` 等字样。
- **三处一致**：内部正文标题、TXT 文件名、TXT 首行、`目录与分章对照表.md` 的章号与短标题必须完全一致；改标题时四处同步修改并重跑 5 项自检。

### 12.3 《目录与分章对照表》模板（`06_发布辅助/目录与分章对照表.md`）

每次新增/修改章节后同步更新该表：

```markdown
# 目录与分章对照表

| 卷文件夹 | 全局章号 | 短标题 | 标题字数 | 单章正文字数 | TXT 文件名 | TXT 首行 |
| --- | --- | --- | --- | --- | --- | --- |
| 第1卷 旧仓风起 | 1 | 旧仓夜雨里翻出第二本暗账 | 12 | 2310 | 第001章_旧仓夜雨里翻出第二本暗账.txt | 第1章 旧仓夜雨里翻出第二本暗账 |
```

### 12.4 交付前 5 项自检（全过才可交付/上传）

1. 全部章节短标题 4–10 字（硬上限 12，禁长标题与对称/双半句标题；非全书终章无 `（大结局）/（完）/（全书完）`）；
2. 每章文件名、TXT 首行与《目录与分章对照表》三处章号/短标题完全一致；
3. TXT 正文 0 处 Markdown 残留、0 处去 AI 味硬红线违规（`check-style` warnings 已清零：禁用套话/分层高敏词/禁用句式/破折号/逗号处乱换行/超 75 字段落或 46–75 字超 3 处），单章正文 2000–2500 字（下限 1800）；职场类题材另过 [10 第七节](./10-fanqie-signing-and-publishing.md) 专项检查（行业操作背景化、300 字内身份冲突、对话占比 ≥50%、前三章强冲突、最后一页真闭环、段落 15–45 字/46–75 字每章最多 3 处/硬上限 75 字、一句完整动作或对话单段、对话前后动作 ≤1 句、段间空一行、关键反转/打脸台词单段置首、零乱分行、破折号单章 0/全书 ≤4、严格高敏词 0/对白口角词每章 ≤2、套话/禁用句式、禁全名地名复读）；
4. 章号连续无缺口、无重复，各卷子文件夹章节分布与分卷大纲一致；
5. `05_番茄上传版/` 内无整本合并包、对照表、脚本等任何非章节杂项；整批用 `node <skill_dir>/scripts/novel_cli.mjs audit-upload <novel-dir> [--final]` 机检（覆盖 1–5 中可自动判定项），`passed: true` 才可交付。

> 专名复读检测可把地名/术语写在 `.ani-novel/entity-names.yaml`（`characters` / `places` / `terms` 三个列表，人物名会自动从台账与人物卡汇总），`check-style`（带 `--novel`）与 `audit-upload` 会自动读取。`--final` 仅在当前最大章号确为全书终章时声明，用于放行短标题中的 `（大结局）` 类标记。
> 去 AI 味、Critic 验收与原子提交仍以 04 与 05 为准：番茄上传版只是内部稳定正文的纯文本发布形态，不降低去 AI 味红线、不跳过 `check-style` / `check-overlap` / `commit-chapter`；`commit-chapter` 已内置 `check-style` 与单章字数硬门禁，失败时退出码 2 且不落盘。
