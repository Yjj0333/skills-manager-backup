# 02 · 作品蓝图、连续性账本、角色档案与全书张力曲线

> 适用场景：作者从选题进入蓝图比较、确认开书并创建基础资产包，或新建/补全/调整角色档案、关系网与连续性账本。

## 一、双蓝图对比（仅 `milestone` 模式）

当作者在选题阶段选定方向后，正式落盘前先在**同一条普通 Markdown 回复**中提供“方案一”与“方案二”（不使用 JSON、表格、卡片字段）：

- **差异要求**：两份方案的差异必须落在**主角路径、冲突引擎、关系结构或回报循环**，不能只是换名字或换背景贴皮。
- **13 项必含要素**（每份蓝图必须完整覆盖）：
  1. 暂定书名
  2. 一句话 premise
  3. 目标读者
  4. 主要阅读回报
  5. 主角反差与欲望
  6. 核心冲突
  7. 故事发动机
  8. 开篇钩子
  9. 升级路线
  10. 关键角色关系
  11. 世界硬规则
  12. 终局方向
  13. 主要风险
- 结尾邀请作者用自然语言选择、混合或调整；**作者确认前不落盘正式文件**。
- *例外*：`autonomous_opening` 模式下不展示两份候选、不等待确认，直接基于内部择优方向完成单份蓝图并一次创建完整开书资产包。

## 二、开书资产一次性创建合同（兼容双布局与短篇）

作者确认蓝图后（或 `autonomous_opening` 内部定案后），一次创建齐以下基础资产（不得将多名角色合并到同一文件，不得夹带章节正文）：

| 资产 | Obsidian 布局（默认） | 标准布局（`standard`） | 说明 |
| --- | --- | --- | --- |
| 世界观与总纲/蓝图 | `00_设定/世界观.md` + `01_大纲/总纲.md` | `book/blueprint.md` | `世界观.md` 写规则/限制/代价/金手指或核心变量；`总纲.md` 写一句话故事 + 主线三幕 + 结局方向 + 蓝图 13 要素 |
| 连续性账本（机器事实） | `.ani-novel/ledger.yaml`（同步至 `03_台账/*.md`） | `book/ledger.yaml` | 只记录开篇前已成立事实（含人物状态、时间线、伏笔、物品/能力） |
| 全书目标张力曲线 | `.ani-novel/tension-curve.yaml` | `book/tension-curve.yaml` | 长篇必备（`progress` 0→100）；短篇（`scope: short`）可省略或极简 3 节点 |
| 开篇主要角色档案 | `00_设定/人物/<角色名>.md`（frontmatter 含稳定 `id`） | `book/characters/<character-id>.md` | 每名开篇主要角色独立一文件，含主角（欲望/缺陷/秘密/初始处境）、重要配角与反派 |

完整模式落盘后立即运行：

```bash
node <skill_dir>/scripts/novel_cli.mjs sync-hashes <novel-dir> --align-basis
node <skill_dir>/scripts/novel_cli.mjs validate <novel-dir>
node <skill_dir>/scripts/novel_cli.mjs sync-obsidian <novel-dir> # 仅 Obsidian 布局
```

通过后，`novel-state.yaml` 的 `phase` 从 `discovery` 进入 `writing`（修改已有设定、总纲、角色卡或账本均须先读取现有内容并经作者明确批准）。

## 三、连续性账本（Obsidian: `.ani-novel/ledger.yaml` / Standard: `book/ledger.yaml`）严苛合同

`ledger.yaml`（默认 Obsidian 为 `.ani-novel/ledger.yaml`，Standard 为 `book/ledger.yaml`）是“**截至最新稳定章节已经发生并成立的事实**”的唯一权威。严禁增加 `book`、`phase`、`openQuestions` 等未定义顶层字段；严禁把计划中的人物弧转折、背叛、死亡或秘密揭露提前写入账本。

```yaml
version: 1
decisions:
  - id: decision-001
    text: 作者已经确认的方向或边界
    source: author
characters:
  - id: hero
    name: 角色名
    role: 主角
    goal: 当前目标
    state: 当前状态
    knowledge: []
    relationships:
      - "mentor: 师徒——导师已经收主角入门"
    items: []      # 可选：当前持有关键物品（字符串数组）
    abilities: []  # 可选：已证实掌握的能力/状态变化（字符串数组）
worldRules:
  - id: rule-001
    rule: 会限制剧情的世界规则
    exceptions: []
openThreads:
  - id: thread-001
    kind: promise
    text: 已建立的承诺、悬念或冲突
    status: open
    introducedChapter: 0
    lastAdvancedChapter: 0
    dueFrom: 3       # 可选（P1）：计划开始回收的章号，正整数
    dueTo: 8         # 可选（P1）：计划完成回收的章号，dueFrom <= dueTo
worldFacts: []        # 可选（P1）：正文已发生的物品/地点/秘密/势力/事件变化 [{ chapter, kind, subject, change }]
timeline: []       # 可选：按章推进的时间线节点 [{ chapter, time, event, location }]
continuity: []
```

### 字段红线（CLI `validate` 会强制拦截）

- `version`：必须为整数 `1`。
- 允许顶层键固定为 `version`、`decisions`、`characters`、`worldRules`、`openThreads`、`worldFacts`（可选，P1）、`timeline`（可选）、`continuity`。
- `characters[*].id`：小写英文/数字短横线（如 `hero`、`mentor-lu`），与标准布局文件名或 Obsidian 人物卡 frontmatter 中的 `id` 一一对应，角色改名后 `id` 保持不变。
- `characters[*].knowledge`、`relationships`、`items`、`abilities` 与 `worldRules[*].exceptions`：**必须是字符串数组**；空数组写 `[]`。
- `relationships` 每项**必须**写成 `"对方角色ID: 当前关系——已成立依据"` 形式的单个字符串，**绝不能写成 `{ id, type, note }` 对象**。
- `openThreads[*].kind` 仅允许 `promise` | `mystery` | `conflict`；`status` 仅允许 `open` | `advanced` | `resolved`；开篇已有线索的 `introducedChapter` 与 `lastAdvancedChapter` 为 `0`。
- `openThreads[*].dueFrom/dueTo`（可选，P1）：必须为正整数且 `dueFrom <= dueTo`；`assemble-context` 会据此按已逾期/回收期内/即将到期/已排期/未排期排序注入，`validate` 对逾期/临期未回收给非阻断 warning。
- `worldFacts[*]`（可选，P1）：每条 `{ chapter, kind, subject, change }`，`kind` 允许 `item|location|secret|faction|event`（或中文同义词 物品/地点/秘密/势力/事件）；由 Critic `continuityDelta.worldFacts` 经 `commit-chapter` 只追加正文已发生的变化，用于后续上下文。
- 未确认内容直接省略，不进入 `decisions`。

## 四、单角色档案规划（Obsidian 人物卡 / 标准角色档）

### 任务边界

- 开书阶段只展开开篇会实际承担剧情功能的主要角色（主角、重要配角、反派），不制造庞大角色百科；配角采用与戏份匹配的精度；一次性功能路人不建完整档案。
- 角色之间必须目标相交，不能各自拥有互不相干的背景故事。
- 角色档案保存**长期创作设计**；账本保存**已成立当前事实**。补全或调整已有角色时，先读取总纲/蓝图、目标角色文件与账本；若角色姓名、身份、目标、状态、知情、关系或物品/能力现状变化，必须同步更新账本（Obsidian 布局同步刷新 `03_台账/人物状态.md`）。
- 只修改单个角色时，严禁连带重写其他角色文件。Obsidian 布局下按 `00_设定/人物/<角色名>.md` 命名并用 `[[双链]]` 关联其他角色与设定，frontmatter 保留不可变 `id`、`tags: [人物]`、`别名`、`阵营`、`状态`；标准布局下保持 `book/characters/<character-id>.md` 且不按姓名重命名。

### 11 要素规划标准与文件模板

每个角色文件必须使用以下稳定结构（总长 80–12,000 字符；Obsidian 布局在顶部加 YAML frontmatter，详见 [08-obsidian-vault.md](./08-obsidian-vault.md)）：

```md
---
id: hero
tags: [人物, 主角]
aliases: [别名]
别名: 别名
阵营: 所属阵营
状态: 初始处境
---

# 角色名

> 角色 ID：hero

- 叙事功能：给主线带来什么压力、帮助、镜像或诱惑，移除后故事会损失什么
- 外在目标：当前主动追求什么
- 内在需要：真正需要面对但尚未承认什么（含核心缺陷）
- 核心矛盾：欲望、价值观、能力或处境之间可反复制造选择的冲突
- 能力与限制：能解决什么、不能解决什么，以及使用优势的代价
- 外貌与辨识特征：年龄感、身形轮廓、五官或气质、常见服饰，以及能在场景中反复识别的一至两个动作或物件
- 行为与声音：压力下的决策倾向、表达习惯、称呼习惯和不能随意漂移的行为辨识点
- 秘密与知情边界：秘密内容、当前知情者、允许揭露的阶段
- 关系张力：双方各自想从对方得到什么、当前关系、主要摩擦和可能改变关系的事件（Obsidian 中用 [[角色名]] 双链）
- 人物弧检查点：当前起点、本卷必须出现的选择、下一次不可逆转折、终局方向（写转变条件，不预写死全部情节）
- 不可漂移项：绝对不能 OOC 的性格/原则底线
```

> **强制外貌校验规则**：`外貌与辨识特征` 必须具体、可观察、可直接进入正文（至少 4 字），**绝不能留空或填写 `暂无`、`未知`、`待补充`、`待确认`、`待作者确认`、`未设定`**。新手输入不足时直接给出明确具象默认方案，不把问卷丢给作者。

## 五、全书目标张力曲线（Obsidian: `.ani-novel/tension-curve.yaml` / Standard: `book/tension-curve.yaml`）

全书张力曲线是作者确认的宏观情绪与节奏方向（不是正文评分）。曲线必须有积累、释放、转折与真正高峰，不要把“全程高压”误当精彩。

### 硬性约束

- `schemaVersion: 1`，`kind: book`，`points` 数量 2–60，节点 `id` 不可重复。
- `points[0].progress` 必须为 `0`，末节点 `progress` 必须为 `100`，中间节点严格递增。
- `tension`：0–100 整数；`emotion.intensity`：1–5 整数；`source`：`ai`（新建）或 `author`；新建时 `locked: false`。
- `basis.blueprintSha256`：对应蓝图/总纲文件（Obsidian: `01_大纲/总纲.md`；Standard: `book/blueprint.md`）的 64 位 SHA-256（可用 `sync-hashes` 自动对齐）；`calibration` 初始为 `status: aligned`、`reasons: []`。

### 合法枚举表

| 字段 | 合法枚举（英文值 · 中文含义） |
| --- | --- |
| `emotion.kind`（8 种） | `anticipation`（期待）、`curiosity`（好奇）、`pressure`（压迫）、`fear`（恐惧）、`exhilaration`（爽感）、`grief`（悲伤）、`warmth`（温暖）、`relief`（释然） |
| `function`（9 种） | `hook`（钩子）、`setup`（铺垫）、`escalation`（升级）、`turn`（转折）、`reveal`（揭示）、`payoff`（兑现）、`breather`（喘息）、`climax`（高潮）、`aftermath`（余波） |

### 锁定节点保护

修改已有曲线前，必须先读取现有文件并**原样保留所有 `locked: true` 节点**。只有作者明确要求“整条替换”并知情批准覆盖哪些节点后，才可替换锁定节点。

## 六、纯对话模式核对清单

若无终端运行 `validate`，交付开书资产前手工逐项确认：
- [ ] 四类资产齐全（蓝图、账本、全书曲线、每个主要角色独立档案）？
- [ ] `ledger.yaml` 无多余顶层字段、`knowledge`/`relationships` 全为字符串数组、未写入尚未发生的未来剧情？
- [ ] 每个角色都有具体可观察的 `外貌与辨识特征`（无占位词）？
- [ ] 全书曲线 `progress` 严格从 `0` 递增到 `100`，所有 `emotion.kind` 与 `function` 命中上方枚举？
- [ ] 建书时已提示作者选择文风卡（12 张，建议单选 1 张）和写作规则卡（或已明确暂不启用）？
