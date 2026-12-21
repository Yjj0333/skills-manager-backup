# 07 · 文件合同与标准模板速查（Obsidian & Standard 双布局）

> 本文汇总 Obsidian 知识库布局（默认）与标准工程布局下全部权威文件、台账同步模板与 Critic 验收 JSON 模板。

## 1. `novel-state.yaml`（Obsidian: `.ani-novel/novel-state.yaml` / Standard: `novel-state.yaml`）

```yaml
schemaVersion: 2
novelId: 00000000-0000-4000-8000-000000000001
title: 作品名
layout: obsidian # obsidian | standard
scope: long      # long | short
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

## 第1章 标题

（纯净正文，正文前后绝不夹带节拍提纲、解释或创作说明。）
```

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
        "status": "open"
      }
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
