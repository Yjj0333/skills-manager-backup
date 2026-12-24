// 平台规则与硬阈值的单一事实源。
// prose-style.mjs / novel_cli.mjs / upload-audit.mjs 与文档均以此为准，避免多处手抄后漂移。
// 维护提示：平台审核口径变化时，只改本文件与对应文档的指向说明，并同步 bump PLATFORM_RULES_VERSION。

export const PLATFORM_RULES_VERSION = "2026-12-24";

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

export const HIGH_SENSITIVE_WORDS = [...new Set(Object.values(HIGH_SENSITIVE_WORD_GROUPS).flat())];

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
  paragraphTargetMin: 40,
  paragraphTargetMax: 130,
  paragraphHardMax: 150,
  openingWindowChars: 300,
};

// 番茄短标题：目标 12–16 字，硬上限 20 字，平台截断线 25 字。
export const FANQIE_TITLE = {
  min: 12,
  targetMax: 16,
  hardMax: 20,
  platformLimit: 25,
};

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
