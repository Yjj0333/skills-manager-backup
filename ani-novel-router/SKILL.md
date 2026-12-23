---
name: ani-novel-router
description: >-
  ANI 网文创作套件总路由与多阶段编排器：当需求横跨多个阶段（扫榜→开书→拆书迁移→连载写作→审查导出）
  或意图较宽泛时，按最低 Token 原则路由并串联 ani-market-radar、ani-novel-writer、ani-novel-deconstruct
  三个专职 Skill，并统一约定 Obsidian 多书库隔离与跨 Skill 磁盘交接合同。
  Triggers: 小说工作流, 网文全流程, 扫榜到开书, 扫榜开书, 拆书开书, 拆书并写小说,
  小说总路由, ani小说, 写长篇全流程, 去AI味, novel pipeline, novel workflow.
---

# ANI 网文套件总路由（Master Router）

本 Skill 是轻量级**调度与交接协议**（自身不承载长篇细则）。收到创作相关请求后，先判定任务属于哪一个专职域，**只读取对应专职 Skill**，不要一次性加载全部子 Skill。

## 1. 路由分派表

| 用户意图 | 路由目标 Skill | 说明 |
| --- | --- | --- |
| 更新榜单、扫榜入项目、两步式范围确认、AI 题材/感觉卡分析、HTML 选书、选卡开书提示词 | `ani-market-radar` | 仅采公开元数据；Obsidian 多书库强制放最外层 `00_市场雷达/` |
| 拆解参考小说、分章分批、70 维结构雷达、角色深研、证据偏移核验、反抄袭机制迁移 | `ani-novel-deconstruct` | 强制剥离原文证据后再写入目标书 `.ani-novel/` 提案 |
| 选题立项、双蓝图/总纲、人物卡、连续性台账、分卷与张力曲线、单章/批次写作、去 AI 味、独立 Critic 验收、改稿/项目审查、导出 TXT | `ani-novel-writer` | 默认 Obsidian 双链布局；每本小说独立占库根目录第一层文件夹 |
| 纯文本去 AI 味、润色、AI 痕迹审阅 | 图上优选 6 个 Skill（见 2.3） | 默认 `de-AI-writing` |

## 2. 跨 Skill 串联编排（端到端流水线）

当用户提出复合目标时，按阶段串行交接（上一阶段落盘后再激活下一阶段，严禁跨阶段跳步）：

1. **扫榜 → 开书流水线**：
   - 阶段一：调用 `ani-market-radar` 扫榜入最外层 `00_市场雷达/` 并等待用户确认分析范围 → 阶段二：独立只读分析并 `market-save-summary` → 阶段三：用户选定题材/感觉卡后 `market-quickstart`（可选 `--record-pref`），交由 `ani-novel-writer` 在独立小说目录初始化并开书（引导 3 候选或授权 `autonomous_opening`）。
2. **拆书 → 迁移 → 写作流水线**：
   - 阶段一：调用 `ani-novel-deconstruct` 完成 6 步拆书与 70 维雷达 → 阶段二：`adapt-proposal` 强制剥离原文证据并由作者 `approve-adaptation` 审批 → 阶段三：交由 `ani-novel-writer` 的 `assemble-context` 自动把生效机制约束注入写章上下文。
3. **去 AI 味路由（只读命中一个）**：默认 `de-AI-writing`（保原意修补/审阅/翻译）；风格精修 `good-writing`；强禁令评分 `Author-written`；专栏 `my-writing`；轻量 `humanizer-zh-3`；全量 `humanizer-zh-2`（章节内仍走 writer 铁律 5 与 04 参考）。

## 3. 共享磁盘合同（多书库与零冲突约定）

- **Obsidian 多书库目录规则**：第一层文件夹为相互独立的各小说目录（`<Vault>/<书名>/`），每本书拥有各自的 `.ani-novel/`、`00_设定/`、`01_大纲/`、`02_正文/`、`03_台账/`、`04_资料与审查/`；**只有扫榜雷达在最外层**（`<Vault>/00_市场雷达/` + `<Vault>/.ani-novel/market-radar/`），全库共享，绝不放进任何单本小说目录。
- **跨 Skill 降级原则**：若当前环境未启用目标专职 Skill，明确告知用户缺失的子 Skill 名称，或按对应目录合同以纯对话模式完成并提示后续可启用该 Skill。
- **收尾推荐原则**：每完成一个阶段，回复末尾用 1 行附上 **下一步推荐**（目标 Skill + 要做的事 + 可直接复制的话术），由用户确认后再切换，避免擅自跨阶段执行。
- **四条共享底线**：文件即权威、作者主权与 Obsidian 防覆盖、原创反抄袭边界（机制迁移禁带原文证据）、交付全简体中文。
