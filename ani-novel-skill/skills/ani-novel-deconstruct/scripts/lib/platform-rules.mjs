// 平台规则与硬阈值的单一事实源。
// prose-style.mjs / novel_cli.mjs / upload-audit.mjs 与文档均以此为准，避免多处手抄后漂移。
// 维护提示：平台审核口径变化时，只改本文件与对应文档的指向说明，并同步 bump PLATFORM_RULES_VERSION。

export const PLATFORM_RULES_VERSION = "2026-12-26";

// 高敏辱骂 / 粗口 / 低俗侮辱词：正文 0 处，改用事实反讽。
// 分三类维护：长词优先匹配由扫描器按长度排序保证，避免「他妈的 / 妈的」重复计数。
export const HIGH_SENSITIVE_WORD_GROUPS = {
  insult: [
    "废物", "蠢货", "蠢猪", "猪脑子", "白痴", "脑残", "智障", "神经病", "残废",
    "混蛋", "王八蛋", "畜生", "禽兽", "人渣", "败类", "杂种", "狗杂种", "狗东西",
    "狗娘养的", "龟儿子", "傻叉", "傻比", "煞笔", "傻屌", "找死", "滚蛋",
  ],
  profanity: [
    "他妈的", "妈的", "他妈", "卧槽", "操你妈", "草你妈", "日你妈", "狗日的", "草泥马",
  ],
  vulgar: [
    "贱人", "贱货", "婊子", "婊子养的", "绿茶婊", "骚货", "荡妇", "淫妇", "傻逼", "去死",
  ],
};

// 真脏话、低俗性侮辱与极端辱骂，全文 0 容忍。剧情口角词单独放到
// DIALOGUE_CONFLICT_INSULTS，由 prose-style.mjs 按引号内外与单章预算判定。
export const STRICT_SENSITIVE_WORDS = Object.freeze([
  ...HIGH_SENSITIVE_WORD_GROUPS.profanity,
  "婊子", "婊子养的", "绿茶婊", "骚货", "荡妇", "淫妇", "傻逼", "傻叉", "傻比", "煞笔", "傻屌",
  "杂种", "狗杂种", "狗娘养的", "龟儿子", "去死",
]);

export const DIALOGUE_CONFLICT_INSULTS = Object.freeze([
  "废物", "蠢货", "蠢猪", "白痴", "脑残", "智障", "神经病", "残废", "混蛋", "王八蛋",
  "畜生", "禽兽", "人渣", "败类", "狗东西", "猪脑子", "找死", "滚蛋", "贱人", "贱货",
]);

export const DIALOGUE_INSULT_BUDGET = Object.freeze({
  maxPerChapterInDialogue: 2,
  allowInNarration: false,
});

// 保留旧导出，调用方若仍按 HIGH_SENSITIVE_WORDS 扫描，仍会得到完整高敏集合。
export const HIGH_SENSITIVE_WORDS = [...new Set([
  ...STRICT_SENSITIVE_WORDS,
  ...DIALOGUE_CONFLICT_INSULTS,
])];

// 单章正文字数：目标 2000–2500，硬下限 1800，硬上限 2500。
export const CHAPTER_LENGTH = {
  targetMin: 2000,
  targetMax: 2500,
  hardMin: 1800,
  hardMax: 2500,
};

// 破折号：单章默认 0 处，全书累计 ≤4 处。
export const DASH_LIMIT = {
  perChapter: 0,
  book: 4,
};

// 职场类专项阈值。
export const WORKPLACE_RULES = {
  dialogueRatio: 0.5,
  paragraphTargetMin: 15,
  paragraphTargetMax: 45,
  paragraphHardMax: 75,
  overTargetParagraphMaxPerChapter: 3,
  openingWindowChars: 300,
};

// 女频全题材对话节奏门禁。所有分析器、Prompt 与上传审计统一读取这里。
export const DIALOGUE_RHYTHM = Object.freeze({
  generalTurnHardMin: 10,
  generalTurnTargetMin: 12,
  generalTurnTargetMax: 24,
  workplaceTurnHardMin: 12,
  soloChapterTurnHardMin: 4,
  minCharCountForTurnGate: 1200,
  maxConsecutiveBareDialogueAdvisory: 4,
  maxConsecutiveBareDialogueHard: 5,
  singleSpeechAdvisoryMaxChars: 45,
  singleSpeechHardMaxChars: 75,
  minRealSpeechChars: 4,
  maxSameParagraphSpeechesHard: 3,
  sameParagraphMiddleNarrationAdvisoryChars: 20,
});

// 番茄短标题：目标 4–10 字，硬上限 12 字，禁止双半句/对称拼接。
export const FANQIE_TITLE = {
  min: 2,
  targetMin: 4,
  targetMax: 10,
  hardMax: 12,
  platformLimit: 25,
};

export const TITLE_STYLE_RULES = Object.freeze({
  separators: /[，,、；;：:｜|—\-/／\s]/u,
  symmetryPatterns: [
    /一面[^，。！？\n]{0,12}一面/u,
    /一边[^，。！？\n]{0,12}一边/u,
    /半是[^，。！？\n]{0,12}半是/u,
    /前脚[^，。！？\n]{0,12}后脚/u,
    /既[^，。！？\n]{0,12}又/u,
  ],
  chapterStylePatterns: [
    /^第[零〇一二两三四五六七八九十百千万\d]+[回节话篇卷]/u,
    /^(?:上|下|终|番外)?篇[：:·\s]?/u,
  ],
});

// 非全书终章禁止出现的大结局标记。
export const FORBIDDEN_ENDING_MARKERS = ["（大结局）", "(大结局)", "（完）", "(完)", "（全书完）", "(全书完)"];

// 专名复读启发式阈值：每千字出现次数、同段出现次数、连续含名段落数。
export const NAME_REPEAT = {
  maxPer1k: 4,
  maxInParagraph: 3,
  maxConsecutiveParagraphs: 3,
};

// 上传版目录与命名约定。
export const FANQIE_UPLOAD = {
  uploadDirName: "05_番茄上传版",
  auxiliaryDirName: "06_发布辅助",
  volumeDirPattern: /^第(\d+)卷(?:\s+(.+))?$/,
  filenamePattern: /^第(\d{3})章_(.+)\.txt$/,
  firstLinePattern: /^第(\d+)章\s+(.+)$/,
};
