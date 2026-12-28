---
name: ani-novel-deconstruct
description: >-
  中文长篇小说 70 维结构拆书与反抄袭机制迁移 Skill（零依赖 Node CLI）：
  支持 UTF-8/GB18030 自动分章与 ≤18k 字分批、6 步分层拆解、七大体系 70 维结构雷达、
  角色深研、原文证据偏移核验，以及强制剥离原文证据的反抄袭机制迁移提案。
  Triggers: 拆书, 仿写, 机制迁移, 70维拆书, 小说拆解, 结构雷达, 拉片拆书, 参考书分析, book deconstruction.
---

# ANI 长篇拆书与反抄袭机制迁移

零运行时依赖（Node.js 20+）的长篇参考书拆解与机制提炼模块。完整 6 步流程与 70 维雷达清单见 [06-deconstruction-and-adaptation.md](./references/06-deconstruction-and-adaptation.md)。

## 五条铁律

1. **先切分再分批，严禁整本硬吞**：必须先经 `split-reference` 自动识别 UTF-8 / GB18030 编码、ReDoS 安全分章并按 ≤18,000 字打包，按 `quick` / `standard` / `complete` 预设分层推进。
2. **证据必须可核验**：拆书结论与原文摘录须通过 `verify-evidence` 计算精确字符偏移，自动剔除凭空编造的幻觉摘录。
3. **机制迁移强制剥离原文证据（反抄袭铁律）**：把拆解到的结构规律迁移到本作前，必须通过 `adapt-proposal` **强制剥离一切原文 `evidence` 摘录**（触发 `ADAPTATION_EVIDENCE_LEAK` 阻断），绝不复制参考书专名、设定组合、情节组合或原句；参考书事实绝不写入本作台账。
4. **作者审批与过期保护**：迁移提案默认 `proposed`，必须经作者审核原创性并通过 `approve-adaptation --action approve` 后才生效；若本作权威规划变更则自动标记 `stale`。
5. **尊重文本、客观分析**：拆书与评价只聚焦结构、叙事、情绪与商业机制，不加入题材道德化、平台审核或敏感尺度说教；输出自然具体的简体中文。

## CLI 速查（`node <skill_dir>/scripts/deconstruct_cli.mjs <cmd>`）

| 命令 | 作用 | 时机 |
| --- | --- | --- |
| `split-reference <source-file> --out <out-dir> [--pattern <re>] [--preset quick\|standard\|complete] [--from N] [--to M]` | UTF-8/GB18030 解码、ReDoS 安全分章、≤18k 字分批与 Token 估算 | 拆书第 1 步 |
| `verify-evidence <source-or-dir> --input <json-or-yaml>` | 核验原文摘录并计算精确字符偏移，剔除幻觉摘录 | 输出拆书报告前 |
| `radar-score <observations-json> [--out <radar-yaml>]` | 校验稀疏 70 维观察，计算七大体系加权得分与推荐洞察 | 拆书第 5 步 |
| `adapt-proposal <novel-dir> --input <json-or-yaml> [--from N] [--to M]` | 强制剥离原文 `evidence` 并生成机制迁移提案（锁定权威规划哈希） | 向本作迁移机制时 |
| `approve-adaptation <novel-dir> --id <id> --action approve\|reject` | 审批/拒绝迁移提案，审批后自动供 `ani-novel-draft` 的 `assemble-context` 注入 | 作者复核原创性后 |

## 阶段交接

分析喜剧铺垫、误导、反转与回扣。搜梗交 `ani-meme-radar`，迁移只取机制。

- **切分完** → `ani-novel-deconstruct`｜按 `quick/standard/complete` 预设继续分批拆解与计分｜可直接复制：“按 standard 预设继续拆解并跑 radar-score”
- **某批拆解完但证据核验有幻觉/缺失** → `ani-novel-deconstruct`｜回读原文重做本批摘录或剔除无证据条目，不进入迁移提案｜可直接复制：“修正本批无证据摘录后重新核验”
- **70 维雷达/角色深研完成** → `ani-novel-deconstruct`｜把可迁移机制做成无原文证据的 `adapt-proposal`，指向目标书｜可直接复制：“把节奏和爽点机制做成迁移提案放到《书名》”
- **提案待审批** → `ani-novel-deconstruct`｜请作者复核原创性后 `approve-adaptation --action approve|reject`｜可直接复制：“审批迁移提案 <id> 为 approve”
- **提案审批通过** → `ani-novel-draft`｜用已批准机制约束写《书名》下一章（`assemble-context` 自动注入）｜可直接复制：“用已批准的机制约束写《书名》下一章”
- **提案被拒或标记 stale** → `ani-novel-deconstruct`｜按拒绝原因调整机制或重新拆解/重新提案｜可直接复制：“按拒绝原因重新生成迁移提案”
- **只想先看拆书结论，不迁移** → `ani-novel-deconstruct`｜输出/汇总当前报告，保留参考书结论不写入本作台账｜可直接复制：“汇总当前拆书结论和可迁移机制清单”

细则见 [06-deconstruction-and-adaptation.md](./references/06-deconstruction-and-adaptation.md)。

## 完成后下一步推荐

每次回复（完成、中间、失败、阻塞）末尾空一行，仅给一个首选。单步等作者确认再切换。全自动仅在停下、暂停、阻断或完卷时输出。书内优先依据 `novel_cli.mjs workflow-next <projectDir>`，无此工具按本阶段实际进度，失败先解阻。备选只写正文。

**下一步推荐**：`<目标 Skill>`｜<具体动作/原因>｜可直接复制：“<一句话术>”
