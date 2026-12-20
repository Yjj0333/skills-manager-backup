# 07 · 文件合同与标准模板速查

> 本文汇总全部权威文件、工作文件与 Critic 验收 JSON 的标准模板，供 Agent 创建文件或人工核对时直接复用。

## 1. `novel-state.yaml`

```yaml
schemaVersion: 2
novelId: 00000000-0000-4000-8000-000000000001
title: 作品名
phase: discovery # discovery | writing | completed
currentVolume: 1
nextChapter: 1
approvalMode: milestone # milestone | autonomous_opening
confirmedPlan: # 仅在作者确认当前卷计划与曲线后存在
  volume: 1
  planSha256: "0000000000000000000000000000000000000000000000000000000000000000"
  curveSha256: "0000000000000000000000000000000000000000000000000000000000000000"
files:
  workspace/ideas.md:
    sha256: "0000000000000000000000000000000000000000000000000000000000000000"
    version: 1
    source: author # agent | author | imported
    protected: true
    updatedAt: "2026-01-01T00:00:00.000Z"
updatedAt: "2026-01-01T00:00:00.000Z"
```

## 2. `book/ledger.yaml`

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
worldRules:
  - id: rule-001
    rule: 会限制剧情的世界硬规则
    exceptions: []
openThreads:
  - id: thread-001
    kind: promise # promise | mystery | conflict
    text: 已建立的承诺、悬念或冲突
    status: open # open | advanced | resolved
    introducedChapter: 0
    lastAdvancedChapter: 0
continuity: []
```

## 3. `book/tension-curve.yaml`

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
      intensity: 3 # 1..5
    function: hook # hook|setup|escalation|turn|reveal|payoff|breather|climax|aftermath
    rationale: 第一章立刻触发危机与核心卖点
    source: ai # ai | author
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

## 4. `book/characters/<character-id>.md`

```markdown
# 角色名

> 角色 ID：hero

- 叙事功能：
- 外在目标：
- 内在需要：
- 核心矛盾：
- 能力与限制：
- 外貌与辨识特征：二十出头，偏瘦但肩背笔直，常穿洗旧的深灰工装夹克，左手腕戴一块停摆的旧机械表，思考时会用拇指摩挲表冠
- 行为与声音：
- 秘密与知情边界：
- 关系张力：
- 人物弧检查点：
- 不可漂移项：
```

## 5. `volumes/volume-001.md`

```markdown
# 第一卷：卷名

- 起点：
- 主要目标：
- 压力来源：
- 关系变化：
- 升级或损失：
- 中段翻转：
- 卷末钩子：

## 第 1 章：章节暂名

- **goal**：
- **resistance**：
- **turn**：
- **characterShift**：
- **payoff**：
- **hook**：
```

## 6. `volumes/volume-001-tension.yaml`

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
  - id: ch-002
    chapter: 2
    label: 杠杆验证
    tension: 66
    emotion:
      kind: anticipation
      intensity: 4
    function: escalation
    rationale: 暴露核心优势与边界代价
    source: ai
    locked: false
  - id: ch-003
    chapter: 3
    label: 首次兑现
    tension: 78
    emotion:
      kind: exhilaration
      intensity: 4
    function: payoff
    rationale: 交付首个可感知回报并引出更大威胁
    source: ai
    locked: false
```

## 7. `workspace/analysis/volume-001-tension-actual.yaml`

```yaml
schemaVersion: 1
kind: actual
volume: 1
basis:
  targetCurveSha256: "0000000000000000000000000000000000000000000000000000000000000000"
  volumePlanSha256: "0000000000000000000000000000000000000000000000000000000000000000"
  chapterHashes:
    "1": "0000000000000000000000000000000000000000000000000000000000000000"
  generatedAt: "2026-01-01T00:00:00.000Z"
points:
  - id: chapter-001
    chapter: 1
    tension: 60
    emotion:
      kind: pressure
      intensity: 3
    function: hook
    evidence:
      - "正文逐字可定位的短摘录"
    confidence: 0.85
diagnostics: []
```

## 8. `workspace/references/adaptations/<id>.yaml`

```yaml
schemaVersion: 1
id: 00000000-0000-4000-8000-000000000010
referenceId: ref-001
analysisId: analysis-001
analysisSha256: "0000000000000000000000000000000000000000000000000000000000000000"
authorityFiles:
  book/blueprint.md: "0000000000000000000000000000000000000000000000000000000000000000"
  book/ledger.yaml: "0000000000000000000000000000000000000000000000000000000000000000"
selectedInsightIds:
  - insight-01
selectedInsights:
  - id: insight-01
    title: 信息差反杀节拍
    mechanism: 延迟揭示主角已掌握的关键筹码，先放大对手优势再当场反制
    fitFor:
      - 谈判或公开博弈场景
    doNotCopy:
      - 不得复制参考书的专有角色名、宗门制度、赌局规则与原句
    adaptationHint: 用本作的行业规则与账本已有线索构建筹码
scope:
  fromChapter: 4
  toChapter: 6
summary: 说明这些机制如何服务目标作品第 4–6 章
constraints:
  planning:
    - "第 4 章中段埋下本作主角的筹码来源，不在当章揭底"
  writing:
    - "第 5 章对峙先写对手按常规推演施压，再由本作主角抛出已证实事实翻盘"
  review:
    - "检查反杀筹码是否已在账本中铺垫，且未复用参考书任何专名、设定组合或句式"
status: proposed # proposed | approved | rejected | stale
staleReasons: []
createdAt: "2026-01-01T00:00:00.000Z"
updatedAt: "2026-01-01T00:00:00.000Z"
```

## 9. `workspace/author-preferences.yaml`

```yaml
schemaVersion: 1
version: 1
signals:
  - id: pref-001
    kind: like # choice | like | dislike
    scope: novel # novel | global
    value: 偏好快节奏商业博弈，主角冷静果断
    excerpt: ""
    createdAt: "2026-01-01T00:00:00.000Z"
updatedAt: "2026-01-01T00:00:00.000Z"
```

## 10. `workspace/proposals/<id>.yaml`

```yaml
id: 00000000-0000-4000-8000-000000000020
intent: 修改第一卷第 2 章章节卡以强化反击代价
summary: 调整第 2 章阻力与转折，保留已锁定张力节点
approval: author # auto | author
status: pending # pending | approved | rejected | applied
changes:
  - operation: replace # create | replace
    path: volumes/volume-001.md
    baseSha256: "0000000000000000000000000000000000000000000000000000000000000000"
    summary: 更新第 2 章章节卡的 resistance 与 turn 字段
createdAt: "2026-01-01T00:00:00.000Z"
```

## 11. Critic 独立验收 JSON 合同（供 `commit-chapter --critic` 使用）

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
        "relationships": ["rival-chen: 对立——对方当众扣押了主角货款"]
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
    "changes": ["主角被迫接下三日赌约并取得旧仓钥匙"]
  },
  "newCharacterProfiles": [
    {
      "id": "rival-chen",
      "content": "# 陈管事\n\n> 角色 ID：rival-chen\n\n- 叙事功能：前期直接压迫源\n- 外在目标：吞并旧仓名额\n- 内在需要：守住自己在东家面前的体面\n- 核心矛盾：贪利却极度怕担责\n- 能力与限制：掌握结算签字权，但账目经不起细查\n- 外貌与辨识特征：四十出头，微胖圆脸，穿深蓝绸褂，右手食指戴一枚黄玉扳指，说话前爱先轻磕桌面\n- 行为与声音：语速慢，喜用规矩压人\n- 秘密与知情边界：知晓货单动过手脚，不知主角已保留底联\n- 关系张力：与主角正面争夺货款与旧仓控制权\n- 人物弧检查点：当前占尽上风，首次失算后会狗急跳墙\n- 不可漂移项：绝不亲自做脏活，必先找替罪羊"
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
