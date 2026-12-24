// Deterministic prompt contracts for ANI Writer / Critic / Verifier / Repair.
// Thresholds are sourced from platform-rules.mjs and prose-style.mjs to avoid drift with check-style.

import {
  CHAPTER_LENGTH,
  DASH_LIMIT,
  FANQIE_TITLE,
  FORBIDDEN_ENDING_MARKERS,
  HIGH_SENSITIVE_WORDS,
  NAME_REPEAT,
  WORKPLACE_RULES,
} from "./platform-rules.mjs";
import { STRONG_CLICHES, WEAK_CLICHES } from "./prose-style.mjs";

export const PROMPT_CONTRACT_VERSION = "1.0.0";

function compact(text) {
  return String(text ?? "").replace(/\r\n/g, "\n").trim();
}

function renderJson(value) {
  return JSON.stringify(value, null, 2);
}

function proseCharCount(text) {
  const raw = String(text ?? "").replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  const withoutHeading = raw.replace(/^#{1,6}\s+[^\r\n]*\r?\n?/, "");
  return withoutHeading.replace(/\s+/g, "").length;
}

function section(title, body) {
  const value = compact(body);
  return value ? `## ${title}\n${value}\n` : "";
}

function buildHardRules(state) {
  const lines = [
    `- 正文字数：目标 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax} 字，硬下限 ${CHAPTER_LENGTH.hardMin}，硬上限 ${CHAPTER_LENGTH.hardMax}；超过硬区间或低于硬下限视为未完成。`,
    `- 破折号：单章 ${DASH_LIMIT.perChapter} 处，全书累计 ≤${DASH_LIMIT.book} 处；禁止用破折号拼碎句或代替标点。`,
    `- 高敏辱骂/粗口/低俗词：0 处（共 ${HIGH_SENSITIVE_WORDS.length} 个，完整词表见 platform-rules.mjs）。`,
    `- 禁用句式：不是……而是 / 不是……，是 / 并非……而是，0 处。`,
    `- 高辨识度 AI 套话/模板词：0 处（如 ${STRONG_CLICHES.slice(0, 10).join("、")} 等；完整词表见 prose-style.mjs）。`,
    `- 弱模板词（${WEAK_CLICHES.join("、")}）：每千字 ≤1 处，全章保底允许 2 处；预算 = max(2, floor(字数÷1000))，只替换重复或连段堆叠，不逐词清零。`,
    "- 比喻/比拟：每千字 ≤3 处且全章至少允许 2 处；优先白描与精准动词。",

    `- 段落：目标 ${WORKPLACE_RULES.paragraphTargetMin}–${WORKPLACE_RULES.paragraphTargetMax} 字，硬上限 ${WORKPLACE_RULES.paragraphHardMax} 字（独立对白短句不适用下限）；禁止行尾逗号/顿号/分号处硬换行，禁止无意义碎片单句分行。`,
    `- 专名复读：每千字 ≤${NAME_REPEAT.maxPer1k} 次、同段 ≤${NAME_REPEAT.maxInParagraph} 次、连续含名段落 <${NAME_REPEAT.maxConsecutiveParagraphs}；自然切换她/他/动作指代。`,
    "- 结尾：最后两段落在实际事件钩子上，禁止哲理解读/顿悟总结拔高。",
    "- 视角与事实：严格限制视角与知情边界；只写正文已经发生的事实，不把计划、猜测、梦境当作已发生。",
    "- 连续性：不得复演上一章，不复制/近似改写上一章主体事件；上一章只作承接锚点。",
  ];
  if (state?.genre && /workplace|职场/i.test(state.genre)) {
    lines.push(
      `- 职场类专项：行业操作只作背景板；开篇 ${WORKPLACE_RULES.openingWindowChars} 字内抛出生活化身份落差/反差冲突；活人对话占比 ≥${Math.round(WORKPLACE_RULES.dialogueRatio * 100)}%；每章至少 1 个强情绪钩子；非全书终章禁结局标记（${FORBIDDEN_ENDING_MARKERS.join(" ")}）。`,
    );
  }
  return lines.join("\n");
}

function renderContextForWriter(layers) {
  const parts = [];
  if (layers?.brief) parts.push(section("作者本次 brief（最高优先级）", layers.brief));
  parts.push(section("当前章节卡（唯一职责来源）", layers?.chapterCard ?? "（缺失章节卡；请先回到卷规划补卡，不要凭空捏造本章职责。）"));
  if (Array.isArray(layers?.tensionWindow) && layers.tensionWindow.length) {
    parts.push(section("当前张力窗口（只作方向约束，不在正文输出分数）", layers.tensionWindow.map((p) => `- 第${p.chapter}章：tension=${p.tension ?? "未定"}，function=${p.function ?? "未定"}${p.emotion?.kind ? `，emotion=${p.emotion.kind}` : ""}`).join("\n")));
  }
  if (layers?.nextRoadmap?.chapters?.length) {
    parts.push(section("下一章只读路标（只控制章尾钩子与伏笔方向，禁止把下一章事件提前写完）", layers.nextRoadmap.text));
  }
  if (layers?.rollingMemory?.text) {
    parts.push(section("滚动前情记忆（仅已提交章节摘要；按开篇锚点 + 近期进展压缩）", layers.rollingMemory.text));
  }
  if (layers?.previousChapter?.content) {
    const prefix = layers.previousChapter.truncated ? "（仅保留上一章结尾锚点，前文已截断；不得把截断当作情节缺失）\n" : "";
    parts.push(section("上一章承接锚点（只承接，不复演）", `${prefix}${layers.previousChapter.content}`));
  }
  const design = layers?.globalDesign;
  if (design?.blueprint) {
    parts.push(section("总纲/蓝图（预算裁剪后；完整文件以磁盘为准）", design.blueprint));
  }
  if (design?.world) {
    parts.push(section("世界观与硬规则（预算裁剪后；完整文件以磁盘为准）", design.world));
  }
  if (Array.isArray(layers?.characters) && layers.characters.length) {
    parts.push(section("本章相关人物卡（长期设计，不等于已经发生）", layers.characters.map((c) => `### ${c.name}（${c.id}）\n${compact(c.content)}`).join("\n\n")));
  }
  if (layers?.ledger) {
    const ledger = layers.ledger;
    const ledgerView = {
      decisions: ledger.decisions ?? [],
      characters: ledger.characters ?? [],
      worldRules: ledger.worldRules ?? [],
      unresolvedThreads: ledger.unresolvedThreads ?? [],
      timelineTail: ledger.timeline ?? [],
      continuityTail: ledger.continuity ?? [],
    };
    parts.push(section("连续性台账（稳定事实，只含已提交章节；不得把计划当已发生）", renderJson(ledgerView)));
  }
  if (Array.isArray(layers?.activeAdaptations) && layers.activeAdaptations.length) {
    parts.push(section("已批准机制迁移约束（仅生效范围）", renderJson(layers.activeAdaptations)));
  }
  if (Array.isArray(layers?.recentPreferences) && layers.recentPreferences.length) {
    parts.push(section("作者近期偏好（只作倾向参考，不覆盖硬规则与作者主权）", renderJson(layers.recentPreferences)));
  }
  return parts.join("\n");
}

function renderContextForCritic(layers) {
  const parts = [];
  if (layers?.brief) parts.push(section("作者本次 brief / 评价合同", layers.brief));
  parts.push(section("当前章节卡（章节职责）", layers?.chapterCard ?? "（缺失章节卡）"));
  if (Array.isArray(layers?.tensionWindow) && layers.tensionWindow.length) {
    parts.push(section("目标张力窗口", renderJson(layers.tensionWindow)));
  }
  if (layers?.nextRoadmap?.text) parts.push(section("下一章路标（只作“是否透支下一章”判断参考）", layers.nextRoadmap.text));
  if (layers?.rollingMemory?.text) parts.push(section("滚动前情记忆（已提交摘要）", layers.rollingMemory.text));
  if (layers?.previousChapter?.content) {
    parts.push(section("上一章承接锚点（检查承接与防复演）", layers.previousChapter.truncated ? `（上一章仅保留结尾锚点）\n${layers.previousChapter.content}` : layers.previousChapter.content));
  }
  if (layers?.globalDesign?.blueprint) parts.push(section("总纲/蓝图（预算裁剪后）", layers.globalDesign.blueprint));
  if (layers?.globalDesign?.world) parts.push(section("世界观与硬规则（预算裁剪后）", layers.globalDesign.world));
  if (Array.isArray(layers?.characters) && layers.characters.length) {
    parts.push(section("本章相关人物卡（核对言行/知情边界/外貌一致）", layers.characters.map((c) => `### ${c.name}（${c.id}）\n${compact(c.content)}`).join("\n\n")));
  }
  if (layers?.ledger) {
    const ledger = layers.ledger;
    parts.push(section("连续性台账（稳定事实；只以正文已发生为准）", renderJson({
      decisions: ledger.decisions ?? [],
      characters: ledger.characters ?? [],
      worldRules: ledger.worldRules ?? [],
      unresolvedThreads: ledger.unresolvedThreads ?? [],
      timelineTail: ledger.timeline ?? [],
      continuityTail: ledger.continuity ?? [],
    })));
  }
  if (Array.isArray(layers?.activeAdaptations) && layers.activeAdaptations.length) {
    parts.push(section("已批准机制迁移约束（仅生效范围）", renderJson(layers.activeAdaptations)));
  }
  return parts.join("\n");
}

function writerPrompt({ state, layers, chapter, task }) {
  const taskLabel = task === "short_write" ? "短篇章节" : "章节";
  const outputFormat = `## 输出合同（最后强调）
- 只输出第 ${chapter} 章的完整草稿：首行 \`## 第${chapter}章 <短标题>\`（短标题 ${FANQIE_TITLE.min}–${FANQIE_TITLE.targetMax} 字，硬上限 ${FANQIE_TITLE.hardMax}），空一行后直接接纯净正文。
- 不输出 frontmatter、摘要、创作说明、节拍提纲、自检清单、字数统计、解释、英文思考过程、\`<think>\` 标签、Markdown 粗体/列表/代码围栏或 \`（本章完）\` 之类的元标记。`;
  return `# ANI Writer 提示词合同（v${PROMPT_CONTRACT_VERSION}）

## 身份与唯一任务
你是 ANI 网文工作流的 Writer。只创作《${state?.title ?? "未命名"}》第 ${chapter} 章（${taskLabel}），只执行【当前章节卡】的职责与作者 brief；写完本章即停，绝不续写下一章。

## 项目硬约束
- 书名：${state?.title ?? "未命名"}；频道/模式：见任务元数据；题材：${state?.genre ?? "未指定"}；scope：${state?.scope ?? "long"}；layout：${state?.layout ?? "standard"}。
- 作者主权：涉及主要角色死亡、核心 CP 确立/反转、结局走向等重大转折，如章节卡未明确授权，先停下来提出 2–3 个方向；不得擅自决定。计划不是事实，连续性台账只以已提交正文为准。

${buildHardRules(state)}

## 本次写作方法
1. 落笔前先在内部列出 3–5 个场景节拍（每拍：场景目标 → 遭遇阻力 → 局面变化）；节拍提纲绝不写入最终正文。
2. 开头直接进入上一章结尾后的新行动、压力或决定；每个场景必须有目标、阻力、变化，不写流水账和背景说明。
3. 展示而非告知；对白有目的、贴合身份与当下权力关系；避免冗余对话标签、连续裸对白和总结式心理结论。
4. 每章至少一项不可撤回推进：新信息、新冲突、关系变化、资源/能力变化或危机升级。
5. 只写本章；不得提前透支下一章路标，不得复演上一章，不得在正文写出“第X章/上一章/细纲/大纲/前文”等元文本字眼。

${renderContextForWriter(layers)}

${outputFormat}
`;
}

function criticPrompt({ state, layers, chapter, draft, extra = {} }) {
  const draftText = compact(draft) || "（请在此处附上待验收的完整章节草稿；若未提供草稿，不得凭空给出 accepted。）";
  const preflight = extra.preflight ? section("调用方预检结果（check-overlap / check-style；硬门禁不可由 Critic 撤销）", typeof extra.preflight === "string" ? extra.preflight : renderJson(extra.preflight)) : "";
  return `# ANI Critic 独立验收提示词合同（v${PROMPT_CONTRACT_VERSION}）

## 身份与边界
你是独立、只读、无聊天历史的 Critic。只验收，不改写、不补写、不产出正文，也不执行工具写文件。只能依据下方权威上下文、待验收草稿与调用方预检结果作出裁决。

## 放行优先（避免过度返工）
- 如果草稿没有真实影响阅读、逻辑自洽、连续性、签约/平台红线或作者本次 brief 的硬伤，直接判 \`accepted\`；不要为了显得严格而硬找毛病、扩写审美偏好。
- \`repair\` 只用于可通过保留既定事件结果的局部修订解决的问题；\`replan\` 只用于章节目标与总纲/卷计划/人物长期设计/稳定事实结构性冲突，仅改文字无法解决。
- 只列有原文证据的问题；每条 evidence 必须能在下方草稿中逐字核对。无法定位的指控不要写。

## 待验收草稿
\`\`\`markdown
${draftText}
\`\`\`

${preflight}
${renderContextForCritic(layers)}

## 验收清单
1. 章节职责：是否完成当前章节卡的核心事件、阻力、转折/钩子；是否抢写下一章、漏掉必须职责或复演上一章。
2. 连续性：人物言行/外貌/称呼/关系/知情边界/物品与能力/时间线/伏笔是否符合人物卡与账本；是否把计划、猜测、梦境、谣言写成已发生事实。
3. 去 AI 味与阅读质感：按硬规则核查 AI 套话、禁用句式、弱模板词预算、比喻密度、段落、破折号、对话占比（如题材适用）、专名复读；不要重述整篇文档，只列违规证据与最小修法。
4. 逻辑与节奏：冲突是否具体、因果是否成立、爽点/回报是否兑现、章尾钩子是否落在真实事件上。
5. 作者本次 brief 是否被尊重；已批准机制迁移约束是否被落实且未带原文证据。

## 输出合同（只输出一个 JSON 对象，不要解释或 Markdown 围栏）
字段按 references/07-file-contracts-and-schemas.md 的 Critic JSON 合同：
- \`verdict\`: "accepted" | "repair" | "replan"
- \`summary\`: 一句话验收结论
- \`issues\`: 数组；每项含 \`severity\`（critical/high/medium/low）、\`category\`、\`quote\`（原文短摘录）、\`problem\`、\`fixDirection\`；无问题为 []
- \`continuityDelta\`: 只记录最终草稿中已经发生的事实净变化：\`characterUpdates\`, \`worldRules\`, \`threads\`, \`timelineEvents\`, \`changes\`；没有就给空数组
- \`newCharacterProfiles\`: 新长期角色档案（最多 5 份；正文必须给出可引用外貌特征），无则 []
- \`actualTension\`: \`{tension: 0-100, emotion:{kind,intensity}, function, evidence:[逐字短摘录], confidence:0-1}\`

目标元数据：title=${state?.title ?? "未命名"}；scope=${state?.scope ?? "long"}；genre=${state?.genre ?? "未指定"}；chapter=${chapter}。
`;
}

function verifierPrompt({ state, layers, chapter, draft, issues, extra = {} }) {
  const issueText = issues ? compact(typeof issues === "string" ? issues : renderJson(issues)) : "（调用方未提供初审 issues；请直接输出空数组并说明无待核验项。）";
  const draftText = compact(draft) || "（请附上被审章节真实原文；没有原文无法核验。）";
  return `# ANI Verifier 二审提示词合同（v${PROMPT_CONTRACT_VERSION}）

## 身份与边界
你是独立、只读、无聊天历史的 Verifier（二审复核）。初审 Critic 已提出下方问题清单；你只对照真实原文和权威上下文逐条核验问题是否真的成立，不重写章节、不新增写作建议清单、不执行写文件。

## 核验铁律
1. 对初审清单每个 id 都必须给出 \`"confirmed"\` 或 \`"dismissed"\`：
   - 问题真实存在、会影响阅读/逻辑/连续性/平台红线或章节职责 → \`confirmed\`，并给最小修法 \`minimalFix\`（不改既定事件）；
   - 初审误读原文、忽略上下文/角色说谎/可接受悬念，或纯属吹毛求疵 → \`dismissed\`，写明 \`reason\`；
2. 不因“想显得严格”而确认问题；对已达标且证据不足的条目直接 dismissed。
3. 只输出一个 JSON 数组，覆盖初审每一个 id，不要输出 Markdown 围栏或解释；缺失条目的覆盖率不足视为复核失败。
4. 不修改正文，不改变作者已确认的设定/结局/CP/主要角色死亡安排。

## 待验收草稿（真实原文）
\`\`\`markdown
${draftText}
\`\`\`

## 初审问题清单
\`\`\`json
${issueText}
\`\`\`

${renderContextForCritic(layers)}
${extra.preflight ? section("调用方预检结果", typeof extra.preflight === "string" ? extra.preflight : renderJson(extra.preflight)) : ""}

## 输出合同
只输出如下 JSON 数组（不要外层对象）：
[
  {"id":"对应初审id","verdict":"confirmed"|"dismissed","reason":"核验结论，≤80字","minimalFix":"confirmed时的最小局部改法，≤100字；dismissed留空"}
]
目标：${state?.title ?? "未命名"} 第 ${chapter} 章。
`;
}

function repairPrompt({ state, layers, chapter, draft, repairInstructions, task, extra = {} }) {
  const draftText = compact(draft) || "（请附上需要处理的原文全文）";
  const rawCount = proseCharCount(draftText);
  const isExpand = task === "expand";
  const isTrim = task === "trim";
  const targetMin = CHAPTER_LENGTH.targetMin;
  const targetMax = CHAPTER_LENGTH.targetMax;
  let taskInstruction;
  if (isExpand) {
    const needLow = Math.max(0, targetMin - rawCount);
    const needHigh = Math.max(needLow, targetMax - rawCount);
    taskInstruction = `本次是【低字数补写】：原文约 ${rawCount} 字。请紧接最后一句后的情节无缝补写约 ${needLow}–${needHigh} 字，使全文落在 ${targetMin}–${targetMax} 字（绝不超过 ${CHAPTER_LENGTH.hardMax} 字）。严禁重复已写内容、不得重写已有段落、不得另起下一章；补写应推进当前章节卡未完成的冲突/动作细节/爽点，并在章尾落到真实钩子。`;
  } else if (isTrim) {
    taskInstruction = `本次是【高字数精简】：原文约 ${rawCount} 字。请在不删核心事件、关键台词、打脸反转、伏笔物证与章尾钩子的前提下，删去重复情绪渲染、废话副词、解释性旁白与多余景物铺陈，将全文收紧到 ${targetMin}–${targetMax} 字（绝不低于 ${CHAPTER_LENGTH.hardMin} 字，不超过 ${CHAPTER_LENGTH.hardMax} 字）；保留原作鲜活口语与长短句呼吸感，直接输出完整正文。`;
  } else {
    taskInstruction = `本次是【定向微修】：只处理下方编号清单列出的问题，保留主线事件结果、人物姓名/关系、设定事实、对白信息与章尾钩子；未点名的正常段落尽量保留原句与原有语感，严禁整体重写成另一种文风。全文目标字数 ${targetMin}–${targetMax} 字（硬区间 ${CHAPTER_LENGTH.hardMin}–${CHAPTER_LENGTH.hardMax}），不要大幅扩写或删成摘要。`;
  }
  const items = repairInstructions
    ? compact(typeof repairInstructions === "string" ? repairInstructions : renderJson(repairInstructions))
    : "（调用方未提供 repairInstructions；请把 check-style/check-overlap/audit-upload 的具体问题逐条附在此处。）";
  return `# ANI Repair 提示词合同（v${PROMPT_CONTRACT_VERSION}）

## 身份与唯一任务
你是 ANI 网文工作流的定向修改编辑。${taskInstruction}

## 不可违背的事实/文风锁
- 只修改问题清单点名的句子或局部；保留已成立的事件因果、人物姓名与称呼、设定与知情边界、对白信息、关键强度与章尾钩子。
- 禁止新增主要事件、主要角色、未获授权的重大转折（主要角色死亡、核心 CP 确立/反转、结局走向）；如问题清单与这些事实冲突，停止修改并在正文外说明冲突（仅这一次允许说明）。
- 遵守本文件附带的红线；不得引入新的套话/高敏词/破折号/超长段。字数按上面本次任务要求控制。

${buildHardRules(state)}

## 待处理问题清单
${items}

${renderContextForWriter(layers)}

## 原文 / 待处理正文
\`\`\`markdown
${draftText}
\`\`\`

## 输出合同
只输出处理后的完整章节草稿：首行保留 \`## 第${chapter}章 <短标题>\`（若原文已有标题则沿用），空一行后接纯净正文；不要输出修改说明、自检、字数统计、解释、Markdown 围栏或 \`<think>\`。
`;
}

export function buildPromptContract({
  state,
  layers,
  role = "writer",
  task,
  chapter,
  draft = null,
  issues = null,
  repairInstructions = null,
  extra = {},
}) {
  const normalizedRole = String(role || "writer");
  const normalizedTask = String(task || (normalizedRole === "critic" ? "critic" : normalizedRole === "verifier" ? "verify" : "write_chapter"));
  let prompt;
  if (normalizedRole === "writer" && ["repair", "expand", "trim"].includes(normalizedTask)) {
    prompt = repairPrompt({ state, layers, chapter, draft, repairInstructions, task: normalizedTask, extra });
  } else if (normalizedRole === "writer") {
    prompt = writerPrompt({ state, layers, chapter, task: normalizedTask });
  } else if (normalizedRole === "critic") {
    prompt = criticPrompt({ state, layers, chapter, draft, extra });
  } else if (normalizedRole === "verifier") {
    prompt = verifierPrompt({ state, layers, chapter, draft, issues, extra });
  } else {
    throw new Error(`不支持的 prompt role：${normalizedRole}`);
  }
  return {
    promptVersion: PROMPT_CONTRACT_VERSION,
    role: normalizedRole,
    task: normalizedTask,
    chapter,
    charCount: prompt.length,
    prompt: prompt.trim() + "\n",
  };
}
