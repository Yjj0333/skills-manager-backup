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

支持 **Obsidian 布局（默认，每本占根目录第一层）** 与 **Standard 布局（`--layout standard`）**，兼容 CLI/纯对话。

## 七条铁律

1. **文件即权威**：写/改前先读人物卡、上一章结尾、台账与大纲（`assemble-context`）；绝不凭聊天记忆编造设定、进度或角色状态。
2. **设计与事实严格分离**：设定/大纲是长期设计；连续性台账（`ledger.yaml`、`03_台账/`）只记**正文已发生**事实，计划中的转折、背叛、死亡严禁提前入账。
3. **作者主权与防覆盖**：不覆盖作者改过/受保护文件、`locked: true` 节点与既有 Obsidian 笔记；涉及**主要角色死亡、核心 CP 确立/反转、结局走向**，须先给 2–3 个选项。
4. **单章节拍、字数与可控节奏**：日常只写 **1 章（2000–2500 字，下限 1800）**，写前列 **3–5 个节拍**，写完即停。可串行续写（单次≤5 章）；`autonomous_opening` 1–3 章即停并切回 `milestone`。签约路线与卡档字数按 [10](./references/10-fanqie-signing-and-publishing.md) 锁定；职场类另守：行业仅背景板、300 字内身份冲突、对话 ≥50%、前三章强冲突、末页真闭环禁假大结局、零乱分行/破折号清零/禁专名复读。
5. **去 AI 味、限制视角与人类区间**：展示而非告知、冲突段短句、角色只知渠道信息。硬红线以 [04 第三节](./references/04-chapter-production-and-critique.md) 为准：禁用套话（嘴角勾起、宛如等）、高敏词与「不是……而是」句式；比喻超密度、哲理拔高或顿悟收束必须重写；破折号单章 0、每段 40–130 字（≤150）、零逗号换行与碎片分行。人类区间：`似乎/不禁/缓缓/微微/不由得` 按预算控制，单次自然用法保留，**不逐词清零、不写病句或表演口语**。草稿可按需用去 AI 味 Skill 润色（默认 `de-AI-writing`，见下表），但 04 红线、`check-style`、Critic 优先，外部 Skill 不替代门禁。
6. **Writer 与独立 Critic 严格分离**：有子智能体时交**无聊天记忆**的只读 Critic；单智能体切换独立验收轮次。每章最多重写 2 次，不得降标；仍未过立即停止并保留稳定章节。
7. **尊重文本与干净交付（默认番茄上传版）**：不做道德化/尺度说教。内部正文（Obsidian `02_正文/第NNN章_标题.md`，`## 第N章 标题` 开头，无创作说明）落盘，对话另附“本章摘要”“台账更新”。新章**默认同步生成番茄上传版**：`05_番茄上传版/第N卷 卷名/第NNN章_短标题.txt`（UTF-8，首行 `第N章 短标题` + 空行 + 纯正文，零 Markdown 残留）；**标题（不含前缀）12–16 字，上限 20，绝不超番茄 25 字线**，非全书终章禁用 `（大结局）/（完）/（全书完）`，文件名、首行、对照表三处一致；扫描目录只放卷子文件夹与单章 `.txt`，辅助放 `06_发布辅助/`；交付前用 `audit-upload` 过 5 项番茄自检（04/05/07）。对外用自然简体中文。

## 按需加载路由表（勿一次全读）

| 用户意图 | 先读取 | 说明 |
| --- | --- | --- |
| Obsidian 初始化、双链规范、多书库与防覆盖同步 | [08-obsidian-vault.md](./references/08-obsidian-vault.md) | 布局映射、frontmatter、`[[双链]]`、`ani-sync` 区块 |
| 空白/模糊立项、长/短篇选题、自动开书、偏好记录 | [01-discovery-and-market.md](./references/01-discovery-and-market.md) | 最多 3 问补齐、短篇路径、3 候选合同与 8 道闸门 |
| 世界观/设定、双蓝图与总纲、人物卡、台账、全书张力曲线 | [02-blueprint-ledger-characters.md](./references/02-blueprint-ledger-characters.md) | 三幕总纲、人物卡 11 要素、账本与曲线设计 |
| 分卷大纲、章节卡、小高潮/大高潮节奏、张力异常诊断 | [03-volume-and-tension.md](./references/03-volume-and-tension.md) | 5–10 章小高潮、6 要素章节卡、5 类张力诊断 |
| 写单章/批次续写、3–5 节拍、Critic 验收与提交 | [04-chapter-production-and-critique.md](./references/04-chapter-production-and-critique.md) | 9 层上下文、红线、番茄标题/TXT 规范、防复演与提交 |
| 构建上下文/完整提示词、二审复核、黄金三章诊断、定向修复、清洗/快照、文风母本与双稿抽卡 | [12-prompt-contracts.md](./references/12-prompt-contracts.md) | `assemble-context`、`build-prompt`、`apply-verifier`、`golden3-audit`、`repairInstructions`、`clean-draft`、`snapshot-draft/list-drafts/show-draft`、`style-sample`、`gacha-prompt` |
| 启用/停用作者写作规则卡（15 张老白同款预设） | [13-rule-card-presets.md](./references/13-rule-card-presets.md) | `rule-cards --list/--preset original-12/--enable/--disable/--only`；规则卡为补充偏好，硬红线/章节卡优先 |
| 番茄上传版整理、分卷目录生成、上传前自检、导出 TXT | [04-chapter-production-and-critique.md](./references/04-chapter-production-and-critique.md) · [05-project-review-and-export.md](./references/05-project-review-and-export.md) · [07-file-contracts-and-schemas.md](./references/07-file-contracts-and-schemas.md) | 短标题 12–16 字（上限 20/禁超 25）、`第NNN章_短标题.txt`、卷隔离与 5 项自检 |
| 改稿、项目审查、数据复盘、导出纯净 TXT | [05-project-review-and-export.md](./references/05-project-review-and-export.md) | 先诊断再修改、证据核验剔除幻觉、去 frontmatter 导出 |
| 任意 Obsidian 笔记 / YAML / JSON 模板 | [07-file-contracts-and-schemas.md](./references/07-file-contracts-and-schemas.md) | 双布局完整合同与模板速查 |
| 项目外/非章节文本去 AI 味、润色、AI 痕迹审阅 | 由 `ani-novel-router` 分流：默认 `de-AI-writing`；点名风格才用 `good-writing`；评分 `Author-written`；专栏 `my-writing`；轻量 `humanizer-zh-3`；全量 `humanizer-zh-2` | 只读其一；避免与章节验收混淆 |
| 整卷全自动跑完（状态机） | [11-auto-volume.md](./references/11-auto-volume.md) | start/next/submit/review/close；停 awaiting_author |
| 项目内章节草稿辅助润色（可选） | 默认 `de-AI-writing`；轻量 `humanizer-zh-3`；全量 `humanizer-zh-2` | 仅 04 Step B2 草稿辅助：不改情节/对白/章名/frontmatter；`good-writing`、`my-writing` 禁用于正文；润色后仍过 `check-style`+Critic，不替代门禁 |

## 高频 CLI 入口（`node <skill_dir>/scripts/novel_cli.mjs <cmd>`）

- **开工 / 校验**：`init`（`--genre workplace` 持久化题材）、`status`、`sync-hashes`、`validate`、`sync-obsidian`、`set-genre`、`pref`
- **写章 / 验收 / 提交**：`assemble-context`（含预算/滚动记忆/下一章路标）、`build-prompt`（Writer/Critic/Verifier/Repair 合同）、`apply-verifier`（Critic→有限二审合并）、`golden3-audit`（黄金三章过签/留存诊断提示词）、`check-style`（返回 `repairInstructions`）、`check-overlap`（`--against N|all`）、`clean-draft`（清洗模型元信息）、`commit-chapter`（自动清洗并跑样式+字数门禁）
- **快照 / 文风母本 / 抽卡**：`style-sample <dir> --set "<样章>"|--file <path>|--clear`（≤1600 字样章笔风母本，只注入 Writer/修复 Prompt）、`snapshot-draft/list-drafts/show-draft`（未采用/被拒草稿只读快照，保留最近 10 个；auto-volume 拒绝时自动保存）、`gacha-prompt --chapter N --focus opening|beats [--out-dir]`（显式开启才生成 A/B 候选提示词，不自动调用模型、不改稿）
- **写作规则卡**：`rule-cards <dir> --list | --preset original-12|all|none | --enable id[,id] | --disable id[,id] | --only id[,id]`（默认不启用；`original-12` 为截图里的原始 12 张开启组合；写入 `novel-state.yaml`，注入 Writer/修复/Critic Prompt，硬规则优先）
- **卷推进 / 复盘 / 导出**：`advance-volume`、`set-phase`、`stats`、`audit-upload`、`auto-volume`、`diagnose-tension`、`verify-evidence`、`export-txt`

（细则查 `references/*.md`；`ok: false` 按 `code` 修正重试，绝不跳过门禁。）

## 完成后下一步推荐（回复末尾必附 1 行，按节点分流）

- **空白立项/缺方向** → **`ani-market-radar`**（如：“更新榜单”）
- **想学参考书结构 / 卡节奏** → **`ani-novel-deconstruct`**（如：“拆解《参考书.txt》”）
- **立项/大纲定稿** → 本 Skill 下一步（“确认大纲并写第 1 章” / “推进到第 N 卷” / “导出 TXT”）
- **普通单章写完** → 推荐续写下一章（“继续写下一章”）
- **写完已规划章节卡批次（每满 10 章）、阶段大高潮或跨卷前** → **第一顺位推荐 `05` 跨章项目审查**（只读 Critic 分批体检、证据核验、作者抽检），作者确认后再规划下一批/跨卷，不得催写
