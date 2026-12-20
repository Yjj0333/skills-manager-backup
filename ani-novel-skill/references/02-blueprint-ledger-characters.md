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

## 二、开书资产一次性创建合同

作者确认蓝图后（或 `autonomous_opening` 内部定案后），必须在同一步骤中一次创建齐以下 4 类资产（不得漏项，不得将多名角色合并到同一文件，不得夹带章节正文）：

1. `book/blueprint.md`：清晰 Markdown 蓝图（含上述 13 要素与已确认修改）。
2. `book/ledger.yaml`：连续性账本（只记录开篇前已成立事实）。
3. `book/tension-curve.yaml`：全书目标张力曲线（`progress` 0→100）。
4. `book/characters/<character-id>.md`：每名开篇主要角色各占一个独立文件。

完整模式落盘后立即运行：

```bash
node <skill_dir>/scripts/novel_cli.mjs sync-hashes <novel-dir>
node <skill_dir>/scripts/novel_cli.mjs validate <novel-dir>
```

通过后，`novel-state.yaml` 的 `phase` 从 `discovery` 进入 `writing`（修改已有 `book/blueprint.md`、`book/ledger.yaml`、`book/tension-curve.yaml`、`book/characters/*.md` 均须先读取现有内容并经作者明确批准）。

## 三、连续性账本（`book/ledger.yaml`）严苛合同

`book/ledger.yaml` 是“**截至最新稳定章节已经发生并成立的事实**”的唯一权威。严禁增加 `book`、`phase`、`openQuestions` 等未定义顶层字段；严禁把计划中的人物弧转折、背叛、死亡或秘密揭露提前写入账本。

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
continuity: []
```

### 字段红线（CLI `validate` 会强制拦截）

- `version`：必须为整数 `1`。
- `characters[*].id`：小写英文/数字短横线（如 `hero`、`mentor-lu`），与 `book/characters/<id>.md` 一一对应，角色改名后 `id` 保持不变。
- `characters[*].knowledge`、`characters[*].relationships`、`worldRules[*].exceptions`：**必须是字符串数组**；空数组写 `[]`。
- `relationships` 每项**必须**写成 `"对方角色ID: 当前关系——已成立依据"` 形式的单个字符串，**绝不能写成 `{ id, type, note }` 对象**。
- `openThreads[*].kind` 仅允许 `promise` | `mystery` | `conflict`；`status` 仅允许 `open` | `advanced` | `resolved`；开篇已有线索的 `introducedChapter` 与 `lastAdvancedChapter` 为 `0`。
- 未确认内容直接省略，不进入 `decisions`。

## 四、单角色档案规划（`book/characters/<character-id>.md`）

### 任务边界

- 开书阶段只展开开篇会实际承担剧情功能的主要角色，不制造庞大角色百科；配角采用与戏份匹配的精度；一次性功能路人不建完整档案。
- 角色之间必须目标相交，不能各自拥有互不相干的背景故事。
- `book/characters/<character-id>.md` 保存**长期创作设计**；`book/ledger.yaml` 保存**已成立当前事实**。补全或调整已有角色时，先读取 `book/blueprint.md`、目标角色文件与 `book/ledger.yaml`；若角色姓名、身份、目标、状态、知情或关系现状变化，必须同步更新 `book/ledger.yaml`。
- 只修改单个角色时，严禁连带重写其他角色文件，严禁按姓名重命名已有文件。

### 11 要素规划标准与文件模板

每个角色文件必须使用以下稳定结构（总长 80–12,000 字符）：

```md
# 角色名

> 角色 ID：hero

- 叙事功能：给主线带来什么压力、帮助、镜像或诱惑，移除后故事会损失什么
- 外在目标：当前主动追求什么
- 内在需要：真正需要面对但尚未承认什么
- 核心矛盾：欲望、价值观、能力或处境之间可反复制造选择的冲突
- 能力与限制：能解决什么、不能解决什么，以及使用优势的代价
- 外貌与辨识特征：年龄感、身形轮廓、五官或气质、常见服饰，以及能在场景中反复识别的一至两个动作或物件
- 行为与声音：压力下的决策倾向、表达习惯和不能随意漂移的行为辨识点
- 秘密与知情边界：秘密内容、当前知情者、允许揭露的阶段
- 关系张力：双方各自想从对方得到什么、当前关系、主要摩擦和可能改变关系的事件
- 人物弧检查点：当前起点、本卷必须出现的选择、下一次不可逆转折、终局方向（写转变条件，不预写死全部情节）
- 不可漂移项：绝对不能 OOC 的性格/原则底线
```

> **强制外貌校验规则**：`外貌与辨识特征` 必须具体、可观察、可直接进入正文（至少 4 字），**绝不能留空或填写 `暂无`、`未知`、`待补充`、`待确认`、`待作者确认`、`未设定`**。新手输入不足时直接给出明确具象默认方案，不把问卷丢给作者。

## 五、全书目标张力曲线（`book/tension-curve.yaml`）

全书张力曲线是作者确认的宏观情绪与节奏方向（不是正文评分）。曲线必须有积累、释放、转折与真正高峰，不要把“全程高压”误当精彩。

### 硬性约束

- `schemaVersion: 1`，`kind: book`，`points` 数量 2–60，节点 `id` 不可重复。
- `points[0].progress` 必须为 `0`，末节点 `progress` 必须为 `100`，中间节点严格递增。
- `tension`：0–100 整数；`emotion.intensity`：1–5 整数；`source`：`ai`（新建）或 `author`；新建时 `locked: false`。
- `basis.blueprintSha256`：对应 `book/blueprint.md` 的 64 位 SHA-256（可用 `sync-hashes` 自动对齐）；`calibration` 初始为 `status: aligned`、`reasons: []`。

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
