---
name: ani-novel-writer
description: >-
  中文长篇/短篇网文全流程创作 Skill（零依赖 CLI + 纯对话，默认 Obsidian 双链库）：
  选题与双蓝图、设定/人物卡/连续性台账、分卷与张力曲线、3–5 节拍单章写作与去 AI 味、
  独立 Critic 验收与事务提交、改稿与项目审查、纯净 TXT 导出。
  Triggers: 写小说, 网文, 短篇小说, 开书, 立项, 总纲, 大纲, 设定, 续写, 写下一章,
  改稿, 去AI味, 台账, 伏笔, 时间线, Obsidian写小说, 双链台账,
  张力曲线, 角色档案, 连续性账本, 章节验收, 项目审查, 审稿, 导出TXT,
  番茄上传版, fanqie-publisher, 分卷上传, 番茄签约, novel writing, web novel.
---

# ANI 网文全流程创作（Obsidian 双链版）

支持 **Obsidian 知识库布局（默认，每本小说占根目录独立第一层文件夹）** 与 **Standard 布局（`--layout standard`）**，兼容 CLI 与纯对话双模式。

## 七条铁律

1. **文件即权威（先检索再落笔）**：动笔或改稿前先读相关人物卡、上一章结尾、台账与大纲（有 CLI 时用 `assemble-context`）；绝不凭聊天记忆编造设定、进度或角色状态。
2. **设计与事实严格分离**：设定/人物卡/大纲是长期设计，连续性台账（`ledger.yaml` 与 `03_台账/`）只记录**正文已发生**的事实；计划中的转折、背叛、死亡严禁提前入账。
3. **作者主权、重大转折与防覆盖**：不覆盖作者改过的文件、受保护文件与 `locked: true` 节点；不覆盖或批量删除用户已有 Obsidian 笔记。凡涉及**主要角色死亡、核心 CP 确立/反转、结局走向**，须先给 2–3 个选项。
4. **单章节拍、字数与可控节奏**：日常默认一次只写 **1 章（2000–2500 字，下限 1800 字，番茄上传版标准；按作者指定调整）**，写前先列 **3–5 个场景节拍（beats）**，写完即停。支持按需串行续写（单次最多 5 章）与作者授权的 `autonomous_opening`（自动写完 1–3 章即停并切回 `milestone`）。番茄「完本模式」签约目标在立项/大纲阶段保证全书正文 **≥15 万字**。
5. **去 AI 味、限制视角与人类区间**：场景化推进（目标/阻力/变化）、展示而非告知、冲突段短句短段、角色只知晓渠道内信息。硬红线以 [04 第三节](./references/04-chapter-production-and-critique.md) 为准：高辨识度套话模板（嘴角勾起、眼中闪过一丝、空气仿佛凝固等）出现即改；“不是……而是……”全章至多 1 处；比喻/比拟超密度、结尾哲理拔高或“终于明白”式顿悟收束必须重写。同时守人类区间：`似乎/不禁/缓缓/微微/不由得` 等常用词按密度预算控制，单次自然用法保留，**不逐词清零、不为了去 AI 味写病句或表演口语**。章节草稿阶段可按需调用已导入的去 AI 味 Skill 做辅助润色（默认 `de-AI-writing`，见下表与 04 Step B2），但 04 红线、`check-style` 与独立 Critic 的优先级更高，外部 Skill 不得替代验收或修改门禁。
6. **Writer 与独立 Critic 严格分离**：有子智能体时交由**不共享聊天记忆**的只读 Critic 验收；单智能体须显式切换独立验收轮次。每章最多自动重写 2 次，不得降标；仍未通过立即停止并保留此前稳定章节。
7. **尊重文本与干净交付（番茄上传版为默认发布形态）**：验收不加入道德化或敏感尺度说教。内部稳定正文按布局落盘（Obsidian `02_正文/第NNN章_标题.md`，以 `## 第N章 标题` 开头；正文前后不加创作说明），对话中另附“本章摘要”和“台账更新”。新书新章**默认同步生成番茄上传版**：`05_番茄上传版/第N卷 卷名/第NNN章_短标题.txt`（UTF-8，首行 `第N章 短标题`，空一行后纯正文，零 Markdown 残留）；**标题（不含前缀）12–16 字，硬上限 20 字，绝不超过番茄 25 字截断线**，非全书终章禁用 `（大结局）/（完）/（全书完）`，文件名、首行、对照表三处一致；上传扫描目录内只放卷子文件夹与单章 `.txt`，辅助文件放同级 `06_发布辅助/`；交付前必过 5 项番茄自检（04/05/07 详规）。对外输出全用自然简体中文。

## 按需加载路由表（勿一次全读）

| 用户意图 | 先读取 | 说明 |
| --- | --- | --- |
| Obsidian 库初始化、双链规范、多书库目录与防覆盖同步 | [08-obsidian-vault.md](./references/08-obsidian-vault.md) | 布局映射、frontmatter、`[[双链]]`、`ani-sync` 区块 |
| 空白/模糊立项、短/长篇选题、全自动开书、偏好记录 | [01-discovery-and-market.md](./references/01-discovery-and-market.md) | 最多 3 问补齐、短篇轻量路径、3 候选合同与 8 道闸门 |
| 世界观/设定、双蓝图与总纲、人物卡、台账、全书张力曲线 | [02-blueprint-ledger-characters.md](./references/02-blueprint-ledger-characters.md) | 三幕总纲、人物卡 11 要素、账本与曲线设计 |
| 分卷大纲、章节卡、小高潮/大高潮节奏、张力异常诊断 | [03-volume-and-tension.md](./references/03-volume-and-tension.md) | 5–10 章小高潮、6 要素章节卡、5 类张力诊断 |
| 写单章/批次续写、3–5 节拍、Critic 验收与提交 | [04-chapter-production-and-critique.md](./references/04-chapter-production-and-critique.md) | 9 层上下文、去 AI 味红线、番茄标题与 TXT 规范、防复演与提交 |
| 番茄上传版整理、分卷目录生成、上传前自检、导出 TXT | [04-chapter-production-and-critique.md](./references/04-chapter-production-and-critique.md) · [05-project-review-and-export.md](./references/05-project-review-and-export.md) · [07-file-contracts-and-schemas.md](./references/07-file-contracts-and-schemas.md) | 短标题 12–16 字（硬上限 20/禁超 25）、`第NNN章_短标题.txt`、卷子文件夹隔离与 5 项强制自检 |
| 改稿、项目连续性/节奏/伏笔审查、数据复盘、导出纯净 TXT | [05-project-review-and-export.md](./references/05-project-review-and-export.md) | 先诊断再修改、证据核验剔除幻觉、去 frontmatter 导出 |
| 查看或复制任意 Obsidian 笔记 / YAML / Critic JSON 模板 | [07-file-contracts-and-schemas.md](./references/07-file-contracts-and-schemas.md) | 双布局完整合同与模板速查 |
| 项目外/非章节文本去 AI 味、润色、AI 痕迹审阅 | 由 `ani-novel-router` 分流：默认 `de-AI-writing`；作者点名风格才用 `good-writing`；强禁令评分 `Author-written`；专栏 `my-writing`；轻量 `humanizer-zh-3`；全量 `humanizer-zh-2` | 只读其一；先由 router 分流，避免与项目内章节验收混淆 |
| 项目内章节草稿的辅助去 AI 味润色（可选，调用导入的 de-AI Skill） | 默认 `de-AI-writing`；轻量 `humanizer-zh-3`；完整示范 `humanizer-zh-2` | 仅在 04 Step B2 内作为草稿级辅助：不改情节事实、对白信息、章名与 frontmatter；`good-writing`、`my-writing` **禁用于网文正文**；润色后仍须过 `check-style` + Critic，不替代 04 红线或任何门禁；未导入时按 04 内置红线照常完成 |

## 高频 CLI 入口（`node <skill_dir>/scripts/novel_cli.mjs <cmd>`）

- **开工 / 校验**：`init`、`status`、`sync-hashes`、`validate`、`sync-obsidian`、`pref`
- **写章 / 验收 / 提交**：`assemble-context`、`check-style`、`check-overlap`、`commit-chapter`
- **卷推进 / 复盘 / 导出**：`advance-volume`、`set-phase`、`stats`、`diagnose-tension`、`verify-evidence`、`export-txt`

（细则按路由表查 `references/*.md`；`ok: false` 须按 `code` 修正重试，绝不跳过门禁。）

## 完成后下一步推荐（回复末尾必附 1 行）

- **空白立项 / 缺题材方向** → **`ani-market-radar`**（如：“更新榜单”）
- **想学参考书结构 / 卡节奏** → **`ani-novel-deconstruct`**（如：“拆解《参考书.txt》”）
- **立项 / 大纲 / 写完 1 章** → 本 Skill 下一步（“确认大纲并写第 1 章” / “继续写下一章” / “推进到第 N 卷” / “审查前 N 章” / “导出 TXT”）
