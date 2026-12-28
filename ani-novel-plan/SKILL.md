---
name: ani-novel-plan
description: >-
  中文网文立项、Obsidian 建库与策划建档。选题、双蓝图、总纲、人物卡、连续性台账、
  分卷大纲、张力曲线、作者自选规则卡、确认计划与手动推进下一卷。
  Triggers: 小说立项, 开书, 总纲, 世界观, 角色档案, 章节卡, advance-volume.
---

# ANI 立项与分卷策划

按当前步骤只读对应参考。CLI 入口为 `node <skill_dir>/scripts/novel_cli.mjs <命令> <书目录>`。没有终端时给出可保存的中文资产与待确认项，不声称已落盘。

## 先定位作品

- 先读 `workflow-next` 和已有文件。新书按 [08](./references/08-obsidian-vault.md) 在 `<Vault>/<书名>/` 初始化，使用 `init <目录> --title <书名>`，可加 `--genre workplace`、`--scope short` 或 `--layout standard`。建书（`init`）后必须先向作者展示并提示选择文风卡（12 张，建议单选 1 张）和写作规则卡（15 张 / 快捷套餐），或明确回复暂不启用；未经选择不得自动开启。禁止在共享库根初始化。扫榜共享区只归库根的 `ani-market-radar`。
- 默认 Obsidian。保留手写笔记、作者改动和 `locked: true` 的节点。先检查 `status` 的外部修改和缺失，核对后才同步，双链台账只更新 ani-sync 区块。不要用初始化覆盖已有作品。
- 按 [01](./references/01-discovery-and-market.md) 最多问三个关键问题，结合感觉卡或偏好给三个原创候选，写明主角行动、核心冲突、兑现和连载空间。已定方向直接建档。需要拆书交 `ani-novel-deconstruct`，仅接受已批准的机制，不带原句或专名。
- 番茄目标先锁定签约路线和卡档余量。完本或半连载、连载快测、短篇三条路线按作者目标选择，规则细节由 `ani-novel-publish` 的 10 负责。已授权全自动开篇由 `ani-novel-auto` 接管。

## 定案后建档

建新书用 `init <目录> --prepare-memes`，保留其他立项参数，联网只在首次准备。离线开书加 `--offline`。已建书用 `node <skill_dir>/scripts/meme_cli.mjs prepare <目录>`，绑定后重复调用不联网。备库失败继续立项，不重复 init。把全书喜剧程度、谁会接梗、谁听不懂、何时收住写入蓝图和人物卡，临时梗不固化成设定。按作者指定的风格用 `settings <目录> --style normal|comedy|absurd|serious|off|auto --confirm`。

1. 按 [02](./references/02-blueprint-ledger-characters.md) 和 [07](./references/07-file-contracts-and-schemas.md) 分开写世界设定与叙事蓝图、总纲、每人独立人物卡、台账和全书曲线。人物卡须含具象外貌辨识特征、动机、知情边界及不可漂移项。台账只登记正文已发生的事实，禁止预写未来转折。
2. **建书必问文风卡与规则卡**：按 [13](./references/13-rule-card-presets.md) 分组展示 12 张文风卡（建议单选 1 张）、15 张写作规则卡及快捷套餐（`female-core`、`female-nocp`、`core-lean`、`original-12`）与“暂不启用”。默认关闭，先 `rule-cards <目录> --list`；作者确认后用 `--preset ... --enable <文风卡id>`、`--only` 或 `--preset none` 落盘。硬门禁始终优先。
3. 长篇按 [03](./references/03-volume-and-tension.md) 划分卷目标、高潮和逐章六要素章节卡。卷计划与曲线逐章对应，保留作者锁定节点。角色死亡、核心 CP 和结局先给 2–3 个选项。短篇可凭精简总纲和台账进入写作，跳过分卷。
4. 核对权威文件后用 `sync-hashes` 同步，必要时校准 `--align-basis`，运行 `validate`。说明计划范围、张力与待定项。仅在作者确认当前卷后执行 `sync-hashes <目录> --confirm-plan`。计划变更需重新校准和确认，禁止代签或绕过门禁。

## 卷间交接

普通写作交 `ani-novel-draft`。整卷自动仅限长篇卷首且须单独授权。卷末先由作者抽检跨章审查与卷报，确认后才执行 `advance-volume`，保留下一章号并清除旧卷确认，随后重新规划。终卷交发布流程，不擅自推进。

## 完成后下一步推荐

每次回复（完成、中间、失败、阻塞）末尾空一行，仅给一个首选。单步等作者确认再切换。全自动仅在停下、暂停、阻断或完卷时输出。书内优先依据 `novel_cli.mjs workflow-next <projectDir>`，无此工具按本阶段实际进度，失败先解阻。备选只写正文。

**下一步推荐**：`<目标 Skill>`｜<具体动作/原因>｜可直接复制：“<一句话术>”
