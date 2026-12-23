---
name: de-ai-router
description: >-
  去 AI 味写作套件总路由：当用户要求去 AI 味、减少 AI 痕迹、把文字改得像人写的、润色改稿、审阅 AI 味，
  或问“该用哪个去 AI 味 skill”时，按最低 Token 原则把任务分派到图上优选的 6 个 Skill
  （de-AI-writing、good-writing、Author-written、my-writing、humanizer-zh-3、humanizer-zh-2）中的一个，
  默认首选 de-AI-writing，并约定与 ani-novel-writer 章节去 AI 味的协作边界。
  Triggers: 去AI味, 去AI味路由, 去AI味用哪个skill, 像人写的, humanize, 减少AI感, 消除AI痕迹,
  AI写作痕迹审阅, 润色改稿, 改写降AI, de-ai-router.
---

# 去 AI 味写作套件总路由（De-AI Router）

本 Skill 是轻量级**调度协议**，自身不承载写作细则。收到请求后先判定任务类型，**只读取对应的那一个专职 Skill**，不要一次加载多个（规则互相叠加会冲突，也浪费 Token）。

## 1. 优选名单与默认顺序

只用下面 6 个图上优选 Skill（均来自 OUBIGFA 去 AI 味套件），按此优先级选择：

| 优先级 | Skill | 一句话定位 |
| --- | --- | --- |
| 1（默认） | `de-AI-writing` | 中性去 AI 味主力：信息守恒、四种操作、分层 references、含小说叙事层 |
| 2 | `good-writing` | 特定作者中文风格复现与终稿精修：厚段长句、事实先行、锋利判断 |
| 3 | `Author-written` | 强词禁令 + 风格转换 + 方舟子式杂文示例 + 质量评分 |
| 4 | `my-writing` | 独立人格专栏/评论体：第一人称、假想敌、攻击性与锐度 |
| 5 | `humanizer-zh-3` | 轻量快速 humanizer（约 21K）：核心规则 + 结构模式 |
| 6 | `humanizer-zh-2` | 旧版全量 humanizer 备用（与 humanizer-zh-3 同源） |

- 不要用 `deslop`（UI 代码清理）或其他非图上 Skill 顶替去 AI 味任务。
- 同一请求命中多个 Skill 时，按上表优先级高者胜。

## 2. 路由分派表

| 用户意图 / 文本类型 | 路由目标 Skill | 说明 |
| --- | --- | --- |
| 通用去 AI 味：保留原意的修补/重写、审阅 AI 痕迹、结构保真翻译、技术/说明文清晰化、不确定选哪个 | `de-AI-writing` | 默认首选；按它自己的“读取策略”按层读 references，叙事类先读 `references/narrative-pass.md` |
| 按特定作者风格写/仿写、书评/散文/评论的风格审阅、终稿精修 | `good-writing` | 带 style-dna、writing-samples 等 11 个参考文件 |
| 整篇强风格改写，需要严格词句禁令（儿化音、翻译腔、咱们、加粗、AI 高频词、极值判断、冒号限制）并要质量评分 | `Author-written` | 约 64K 大全，含 4 篇长风格示例；改写量大或用户点名时用 |
| 把 AI 文本改成有独立人格的专栏/评论/杂文，需要第一人称、假想敌、锐度与反问推进 | `my-writing` | 专栏作家人格版 |
| 快速轻量去 AI 味：只做核心规则与结构模式排查，不需要长示例 | `humanizer-zh-3` | 约 21K 精简版，含 Heading Coverage Hard Rule |
| 要完整维基百科式 humanizer 模式清单（24 类模式 + 改写示例）且不要最新禁令/评分 | `humanizer-zh-2` | 旧版全量备用 |

## 3. 复合任务的串联规则

1. **先诊断后修补**（审阅 → 修补）：先用选中 Skill 的审阅模式出缺陷清单，再进入修补；不要跳过清单直接改写。
2. **去 AI 味 → 作者风格**：先用 `de-AI-writing` 清模板，需要风格复现再切 `good-writing`；想一步到位就直接用 `good-writing` 的写作/重写模式。
3. **风格 + 评分**：需要质量评分表与强禁令的成品交付，直接用 `Author-written`。
4. **专栏体创作**：直接用 `my-writing`。
5. **不确定时**：`de-AI-writing` 兜底，不要同时调用多个 Skill。
6. **串行交接**：上一阶段产出落盘或给出文本后，再激活下一个 Skill；每次只激活一个。

## 4. 与 ANI 网文套件协作

- 在 `ani-novel-writer` 项目内写章、改稿的去 AI 味：走它自带的去 AI 味红线与 `check-style`，不要用本路由的通用 Skill 覆盖小说项目约定。
- 小说章节/段落的纯文本去 AI 味（不在 ani-novel 项目流程内）：首选 `de-AI-writing`（先读 `references/narrative-pass.md`），重度风格改造可用 `Author-written`。
- 整条网文流水线（扫榜→开书→拆书→写作→导出）：走 `ani-novel-router`。

## 5. 执行约定

- 命中后**先打印一行路由说明**，再按目标 Skill 的流程执行：

```text
Skill: <选中的 Skill>；理由：<一句话>。
```

- 只读取选中 Skill 的 `SKILL.md` 及其按需 references，不要把多个 Skill 的规则混在一起用。
- 目标 Skill 缺失或未部署时，明确告知缺失的 Skill 名，并用 `de-AI-writing` 等价兜底（若它可用）。
- 交付默认全简体中文；回复末尾附 1 行下一步推荐（目标 Skill + 可直接复制的话术）。
