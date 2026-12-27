import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseYaml, stringifyYaml } from "../scripts/lib/simple-yaml.mjs";
import { LAOBAI_PROJECT_FORMAT, validateLaobaiBackup } from "../scripts/lib/laobai-export.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, "../scripts/novel_cli.mjs");

function runCli(args) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    return { status: 0, json: JSON.parse(stdout) };
  } catch (err) {
    const raw = err.stderr || err.stdout || "{}";
    return { status: err.status ?? 1, json: JSON.parse(raw) };
  }
}

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ani-laobai-export-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function setNextChapter(statePath, nextChapter) {
  const state = parseYaml(await readFile(statePath, "utf8"));
  state.nextChapter = nextChapter;
  state.phase = "writing";
  await writeFile(statePath, stringifyYaml(state), "utf8");
}

async function changeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, rel);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, "utf8");
  }
}

test("export-laobai-json maps a standard-layout ANI project to a valid website backup without touching the source", async () => {
  await withTempDir(async (tmp) => {
    const dir = path.join(tmp, "旧仓账本");
    const init = runCli(["init", dir, "--title", "旧仓账本", "--layout", "standard"]);
    assert.equal(init.status, 0);

    const blueprint = [
      "# 作品蓝图",
      "",
      "- **一句话故事（Premise）**：落魄账房少年用一本暗账翻盘旧仓。",
      "- **题材/平台与目标读者**：番茄男频，智斗经营。",
      "",
      "## 主线三幕与结局方向",
      "",
      "- **第一幕**：旧仓被扣货，主角被迫入局。",
      "",
    ].join("\n");
    const ledger = {
      version: 1,
      decisions: [{ id: "decision-001", text: "男主向经营智斗，不写感情主线", source: "author" }],
      characters: [
        {
          id: "hero",
          name: "林辰",
          role: "主角",
          goal: "在三日内凑齐违约金",
          state: "已拿到原始底联，正在争取缓冲期",
          knowledge: ["货单签名被篡改"],
          relationships: ["mentor: 师徒——老周教过林辰辨货记账"],
          items: ["停摆的旧机械表", "旧仓钥匙"],
          abilities: ["过目不忘的账目核对能力"],
        },
        {
          id: "mentor",
          name: "老周",
          role: "导师",
          goal: "保住旧仓的结算资格",
          state: "在码头联络老货主",
          knowledge: [],
          relationships: ["hero: 师徒——把辨货本事教给林辰"],
        },
      ],
      worldRules: [
        { id: "rule-001", rule: "行会结算必须三联单齐备方能生效", exceptions: ["东家手令可暂缓一日"] },
      ],
      openThreads: [
        {
          id: "thread-open",
          kind: "mystery",
          text: "旧仓暗账缺少最后一页",
          status: "open",
          introducedChapter: 0,
          lastAdvancedChapter: 0,
          dueFrom: 2,
          dueTo: 5,
        },
        {
          id: "thread-adv",
          kind: "promise",
          text: "三天内凑齐首笔违约金",
          status: "advanced",
          introducedChapter: 1,
          lastAdvancedChapter: 2,
        },
        {
          id: "thread-done",
          kind: "conflict",
          text: "旧仓钥匙归属",
          status: "resolved",
          introducedChapter: 0,
          lastAdvancedChapter: 2,
        },
      ],
      worldFacts: [{ chapter: 2, kind: "item", subject: "对账底联", change: "林辰持有原件" }],
      timeline: [{ chapter: 1, time: "第一日深夜", event: "当众拆穿扣款手脚", location: "旧仓结算堂" }],
      continuity: [{ chapter: 1, changes: ["林辰换得三天缓冲期"] }],
    };
    const heroProfile = [
      "# 林辰",
      "",
      "> 角色 ID：hero",
      "",
      "- 叙事功能：故事主视角与破局发动机",
      "- 外在目标：在三日内凑齐首笔违约金",
      "- 外貌与辨识特征：二十四岁，偏瘦挺拔，常穿洗旧工装，左手腕戴停摆机械表",
      "- 不可漂移项：绝不伪造假货坑害无辜买家",
      "",
    ].join("\n");
    const volume1 = [
      "# 第一卷：旧仓翻盘",
      "",
      "- 起点：主角收到停货通知。",
      "- 卷末钩子：暗账最后一页指向幕后东家。",
      "",
      "## 第 1 章：夜雨暗账",
      "",
      "- **goal**：当众亮出原始底联",
      "- **resistance**：陈管事扣单并威胁断供",
      "- **turn**：底联签名与货单不符",
      "- **characterShift**：林辰从忍让转为主动设局",
      "- **payoff**：拿到三天缓冲期",
      "- **hook**：陈管事宣布上游断供",
      "",
      "## 第 2 章：账册背面的私印",
      "",
      "- **goal**：查清陌生私印的归属",
      "- **resistance**：账房钥匙被收走",
      "- **turn**：私印与东家旧印同源",
      "- **characterShift**：老周选择交出旧账簿",
      "- **payoff**：找到暗账缺页的线索",
      "- **hook**：有人抢先一步去了码头",
      "",
    ].join("\n");
    const volume2 = [
      "# 第二卷：风起码头",
      "",
      "- 起点：主角赶往码头寻找持页人。",
      "",
      "## 第 3 章：新局",
      "",
      "- **goal**：确认持页人身份",
      "- **hook**：对方拿出第二本暗账",
      "",
    ].join("\n");
    const chapter1 = [
      "---",
      "chapter: 1",
      "volume: 1",
      "tags: [正文]",
      "summary: 林辰当众亮出原始底联，换来三天缓冲期。",
      "---",
      "",
      "## 第1章 夜雨暗账",
      "",
      "第一段正文：林辰把底联压在账册上，雨声顺着屋檐往下落。",
      "",
      "第二段正文：陈管事沉着脸收回扣款单，约定三日后重新结算。",
      "",
    ].join("\n");
    const chapter2 = [
      "## 第2章 账册背面的私印",
      "",
      "第二段正文：林辰吹干墨迹，看见账册封底压着一枚陌生的私印。",
      "",
    ].join("\n");

    await changeFiles(dir, {
      "book/blueprint.md": blueprint,
      "book/ledger.yaml": stringifyYaml(ledger),
      "book/characters/hero.md": heroProfile,
      "volumes/volume-001.md": volume1,
      "volumes/volume-002.md": volume2,
      "chapters/chapter-001.md": chapter1,
      "chapters/chapter-002.md": chapter2,
      "workspace/ideas.md": "# 灵感记录\n\n- 后续让老周拿出旧账簿。\n",
    });
    const statePath = path.join(dir, "novel-state.yaml");
    await setNextChapter(statePath, 3);

    const beforeState = await readFile(statePath, "utf8");
    const beforeLedger = await readFile(path.join(dir, "book/ledger.yaml"), "utf8");
    const beforeChapter = await readFile(path.join(dir, "chapters/chapter-001.md"), "utf8");
    const out = path.join(tmp, "旧仓账本_工程备份.json");
    const exp = runCli(["export-laobai-json", dir, "--out", out]);
    assert.equal(exp.status, 0);
    assert.equal(exp.json.ok, true);
    assert.equal(exp.json.chapterCount, 2);
    assert.equal(exp.json.characterCount, 2);
    assert.equal(exp.json.foreshadowCount, 3);
    assert.equal(exp.json.volumeCount, 2);
    assert.equal(exp.json.channel, "male");
    assert.equal(exp.json.mode, "完本模式");
    assert.ok(exp.json.warnings.some((line) => line.includes("--channel")));
    assert.ok(exp.json.warnings.some((line) => line.includes("--mode")));
    assert.ok(exp.json.warnings.some((line) => line.includes("mentor") || line.includes("老周")));

    const backup = JSON.parse(await readFile(out, "utf8"));
    assert.equal(backup.format, LAOBAI_PROJECT_FORMAT);
    assert.equal(backup.version, 1);
    assert.ok(Number.isFinite(backup.exportedAt));
    assert.deepEqual(backup.history, []);
    const p = validateLaobaiBackup(backup);
    assert.equal(p.title, "旧仓账本");
    assert.equal(p.channel, "male");
    assert.equal(p.mode, "完本模式");
    assert.match(p.id, /^P-ani-/);
    assert.equal(p.synopsis, "落魄账房少年用一本暗账翻盘旧仓。");
    assert.equal(p.volNumReset, "continuous");
    assert.equal(p.targetTotalChapters, 3);
    assert.equal(p.customCfg.volCount, 2);

    assert.match(p.settings, /【作品蓝图与总纲】/);
    assert.match(p.settings, /一句话故事/);
    assert.match(p.settings, /【世界硬规则（连续性账本）】/);
    assert.match(p.settings, /行会结算必须三联单齐备/);
    assert.match(p.settings, /东家手令可暂缓一日/);
    assert.match(p.settings, /【作者已确认的方向与边界】/);
    assert.match(p.settings, /男主向经营智斗/);

    assert.match(p.outline, /^第1卷：旧仓翻盘（第1-2章）/);
    assert.match(p.outline, /第2卷：风起码头（第3-3章）/);
    assert.match(p.outline, /\*\*goal\*\*：当众亮出原始底联/);
    assert.ok(!p.outline.includes("# 第一卷："));

    assert.equal(p.chapters.length, 2);
    assert.deepEqual({ num: p.chapters[0].num, title: p.chapters[0].title }, { num: 1, title: "第1章 夜雨暗账" });
    assert.match(p.chapters[0].content, /^第一段正文：/);
    assert.match(p.chapters[0].content, /第二段正文：陈管事/);
    assert.ok(!p.chapters[0].content.includes("summary:"));
    assert.ok(!p.chapters[0].content.includes("## 第1章"));
    assert.match(p.chapters[0].beat, /\*\*goal\*\*：当众亮出原始底联/);
    assert.match(p.chapters[0].beat, /\*\*hook\*\*：陈管事宣布上游断供/);
    assert.deepEqual({ num: p.chapters[1].num, title: p.chapters[1].title }, { num: 2, title: "第2章 账册背面的私印" });
    assert.match(p.chapters[1].content, /^第二段正文：林辰吹干墨迹/);
    assert.match(p.chapters[1].beat, /\*\*turn\*\*：私印与东家旧印同源/);

    assert.equal(p.characters.length, 2);
    const hero = p.characters.find((row) => row.id === "hero");
    assert.ok(hero);
    assert.equal(hero.name, "林辰");
    assert.equal(hero.role, "主角");
    assert.match(hero.desc, /叙事功能：故事主视角/);
    assert.match(hero.desc, /【连续性账本·当前状态/);
    assert.match(hero.desc, /当前状态：已拿到原始底联/);
    assert.match(hero.desc, /已证实知情：货单签名被篡改/);
    assert.match(hero.desc, /当前持有：停摆的旧机械表；旧仓钥匙/);
    const mentor = p.characters.find((row) => row.id === "mentor");
    assert.ok(mentor);
    assert.equal(mentor.name, "老周");
    assert.equal(mentor.role, "导师");
    assert.match(mentor.desc, /暂无独立人物档案/);
    assert.match(mentor.desc, /当前目标：保住旧仓的结算资格/);

    assert.equal(p.foreshadows.length, 3);
    const open = p.foreshadows.find((row) => row.id === "thread-open");
    assert.equal(open.text, "旧仓暗账缺少最后一页");
    assert.equal(open.ch, 0);
    assert.equal(open.done, false);
    assert.equal(open.kind, "mystery");
    assert.equal(open.status, "open");
    assert.equal(open.dueFrom, 2);
    assert.equal(open.dueTo, 5);
    const advanced = p.foreshadows.find((row) => row.id === "thread-adv");
    assert.equal(advanced.ch, 1);
    assert.equal(advanced.done, false);
    assert.equal(advanced.status, "advanced");
    const done = p.foreshadows.find((row) => row.id === "thread-done");
    assert.equal(done.done, true);
    assert.equal(done.status, "resolved");

    assert.match(p.storyMemory, /【章节摘要】\n第1章：林辰当众亮出原始底联/);
    assert.match(p.storyMemory, /【时间线】\n第1章｜第一日深夜｜旧仓结算堂：当众拆穿扣款手脚/);
    assert.match(p.storyMemory, /【已发生事实变化】\n第2章｜item｜对账底联：林辰持有原件/);
    assert.match(p.storyMemory, /【连续性变更】\n第1章：林辰换得三天缓冲期/);
    assert.match(p.memo, /后续让老周拿出旧账簿/);

    assert.equal(await readFile(statePath, "utf8"), beforeState);
    assert.equal(await readFile(path.join(dir, "book/ledger.yaml"), "utf8"), beforeLedger);
    assert.equal(await readFile(path.join(dir, "chapters/chapter-001.md"), "utf8"), beforeChapter);
  });
});

test("export-laobai-json maps Obsidian-layout short fiction, infers channel, extracts aliases and falls back to blueprint beats", async () => {
  await withTempDir(async (tmp) => {
    const dir = path.join(tmp, "雾港来信");
    const init = runCli(["init", dir, "--title", "雾港来信", "--layout", "obsidian", "--scope", "short"]);
    assert.equal(init.status, 0);

    const world = [
      "---",
      "tags: [设定, 世界观]",
      "---",
      "",
      "# 世界观与核心规则",
      "",
      "## 世界硬规则（含限制与代价）",
      "1. **潮汐信箱**：只在退潮后的半小时开启；每次寄信都会抹去寄信人的一个名字。",
      "",
    ].join("\n");
    const blueprint = [
      "---",
      "tags: [大纲, 总纲]",
      "---",
      "",
      "# 《雾港来信》总纲",
      "",
      "- **一句话故事（Premise）**：失忆邮差在退潮时收到寄给自己的未来来信。",
      "- **题材/平台与目标读者**：番茄女频，悬疑成长短篇。",
      "- **核心冲突与故事发动机**：每送出一封信，就失去一段关于收件人的记忆。",
      "",
      "## 第1章 雾中来信",
      "",
      "- **goal**：找到第一封信的收件人",
      "- **hook**：信封里写着邮差自己的名字",
      "",
      "## 第2章 第二封信",
      "",
      "- **goal**：判断第二封信寄出的时间",
      "- **hook**：落款日期是十年后",
      "",
    ].join("\n");
    const profile = [
      "---",
      "id: lin-wan",
      "tags: [人物, 主角]",
      "aliases: [阿晚, 小晚]",
      "别名: 晚晚",
      "阵营: 雾港邮局",
      "状态: 刚到港口",
      "---",
      "",
      "# 林晚",
      "",
      "> 角色 ID：lin-wan",
      "",
      "- 叙事功能：追索真相的视角人物",
      "- 外在目标：把每封信送到正确的收件人手里",
      "- 外貌与辨识特征：二十出头，齐耳短发，制服袖口总别着一枚铜质潮汐徽章",
      "- 不可漂移项：不拆不属于自己的信",
      "",
    ].join("\n");
    const ledger = {
      version: 1,
      decisions: [{ id: "decision-001", text: "悬疑治愈向，不写感情副线", source: "author" }],
      characters: [
        {
          id: "lin-wan",
          name: "林晚",
          role: "主角",
          goal: "查清未来来信的寄信人",
          state: "刚拆开第一封信，尚不知寄信人身份",
          knowledge: ["信上的墨迹尚未干透"],
          relationships: ["postmaster: 上下级——局长把第一封信交给她"],
          items: ["铜质潮汐徽章", "第一封信"],
          abilities: ["能读懂潮汐刻度"],
        },
      ],
      worldRules: [{ id: "rule-001", rule: "潮汐信箱只在退潮后开启", exceptions: [] }],
      openThreads: [
        {
          id: "thread-001",
          kind: "mystery",
          text: "第一封信的落款为什么是林晚自己",
          status: "open",
          introducedChapter: 1,
          lastAdvancedChapter: 1,
        },
      ],
      timeline: [],
      continuity: [],
    };
    const chapter1 = [
      "---",
      "chapter: 1",
      "volume: 1",
      "tags: [正文]",
      "summary: 林晚在退潮后的信箱里摸到一封写着自己名字的信。",
      "---",
      "",
      "## 第1章 雾中来信",
      "",
      "退潮后的石阶还挂着水光，林晚把邮袋挪到膝头，摸到一封没有寄件人的信。",
      "",
    ].join("\n");
    const chapter2 = [
      "---",
      "chapter: 2",
      "volume: 1",
      "tags: [正文]",
      "---",
      "",
      "## 第2章 第二封信",
      "",
      "第二天傍晚，局长把第二封信按在柜台上，封蜡上刻着十年后的日期。",
      "",
    ].join("\n");
    await changeFiles(dir, {
      "00_设定/世界观.md": world,
      "01_大纲/总纲.md": blueprint,
      "00_设定/人物/林晚.md": profile,
      ".ani-novel/ledger.yaml": stringifyYaml(ledger),
      "02_正文/第001章_雾中来信.md": chapter1,
      "02_正文/第002章_第二封信.md": chapter2,
      ".ani-novel/ideas.md": "# 灵感记录\n\n- 结尾让邮差把最后一封信烧掉。\n",
    });
    const statePath = path.join(dir, ".ani-novel/novel-state.yaml");
    await setNextChapter(statePath, 3);
    const beforeState = await readFile(statePath, "utf8");
    const beforeLedger = await readFile(path.join(dir, ".ani-novel/ledger.yaml"), "utf8");

    const exp = runCli(["export-laobai-json", dir]);
    assert.equal(exp.status, 0);
    assert.equal(exp.json.chapterCount, 2);
    assert.equal(exp.json.channel, "female");
    assert.equal(exp.json.mode, "短篇模式");
    assert.ok(!exp.json.warnings.some((line) => line.includes("长篇已默认")));
    assert.ok(!exp.json.warnings.some((line) => line.includes("未找到独立分卷计划文件")));
    assert.equal(exp.json.exportPath, path.join(dir, "04_资料与审查/exports/雾港来信_工程备份.json"));
    const backup = JSON.parse(await readFile(exp.json.exportPath, "utf8"));
    const p = validateLaobaiBackup(backup);
    assert.equal(p.title, "雾港来信");
    assert.equal(p.channel, "female");
    assert.equal(p.mode, "短篇模式");
    assert.equal(p.synopsis, "失忆邮差在退潮时收到寄给自己的未来来信。");
    assert.match(p.settings, /【世界观与核心规则】/);
    assert.match(p.settings, /潮汐信箱只在退潮后开启/);
    assert.match(p.settings, /【总纲与作品蓝图】/);
    assert.match(p.settings, /【作者已确认的方向与边界】/);

    assert.equal(p.chapters.length, 2);
    assert.equal(p.chapters[0].title, "第1章 雾中来信");
    assert.match(p.chapters[0].content, /^退潮后的石阶还挂着水光/);
    assert.ok(!p.chapters[0].content.includes("summary:"));
    assert.ok(!p.chapters[0].content.includes("## 第1章"));
    assert.match(p.chapters[0].beat, /\*\*goal\*\*：找到第一封信的收件人/);
    assert.equal(p.chapters[1].title, "第2章 第二封信");
    assert.match(p.chapters[1].content, /^第二天傍晚/);
    assert.match(p.chapters[1].beat, /\*\*hook\*\*：落款日期是十年后/);
    assert.match(p.outline, /《雾港来信》总纲/);
    assert.match(p.outline, /## 第1章 雾中来信/);

    assert.equal(p.characters.length, 1);
    assert.equal(p.characters[0].id, "lin-wan");
    assert.equal(p.characters[0].name, "林晚");
    assert.equal(p.characters[0].role, "主角");
    assert.equal(p.characters[0].aliases, "阿晚、小晚、晚晚");
    assert.match(p.characters[0].desc, /外貌与辨识特征：二十出头/);
    assert.ok(!p.characters[0].desc.includes("tags: [人物"));
    assert.ok(!p.characters[0].desc.includes("角色 ID：lin-wan"));
    assert.match(p.characters[0].desc, /【连续性账本·当前状态/);
    assert.match(p.characters[0].desc, /当前状态：刚拆开第一封信/);
    assert.match(p.characters[0].desc, /已证实能力：能读懂潮汐刻度/);

    assert.equal(p.foreshadows.length, 1);
    assert.equal(p.foreshadows[0].ch, 1);
    assert.equal(p.foreshadows[0].done, false);
    assert.match(p.storyMemory, /第1章：林晚在退潮后的信箱里/);
    assert.ok(!p.storyMemory.includes("第2章："));
    assert.match(p.memo, /结尾让邮差把最后一封信烧掉/);
    assert.equal(p.customCfg, undefined);
    assert.equal(await readFile(statePath, "utf8"), beforeState);
    assert.equal(await readFile(path.join(dir, ".ani-novel/ledger.yaml"), "utf8"), beforeLedger);

    const customOut = path.join(tmp, "custom.json");
    const overridden = runCli(["export-laobai-json", dir, "--out", customOut, "--channel", "male", "--mode", "连载模式"]);
    assert.equal(overridden.status, 0);
    const overriddenProject = JSON.parse(await readFile(customOut, "utf8")).project;
    assert.equal(overriddenProject.channel, "male");
    assert.equal(overriddenProject.mode, "连载模式");
    assert.ok(!overridden.json.warnings.some((line) => line.includes("--channel")));
    assert.ok(!overridden.json.warnings.some((line) => line.includes("--mode")));
  });
});

test("export-laobai-json refuses empty projects, bad flags and non-JSON output paths without creating output", async () => {
  await withTempDir(async (tmp) => {
    const dir = path.join(tmp, "空书");
    assert.equal(runCli(["init", dir, "--title", "空书", "--layout", "standard"]).status, 0);

    const none = runCli(["export-laobai-json", dir, "--out", path.join(tmp, "none.json")]);
    assert.notEqual(none.status, 0);
    assert.equal(none.json.code, "NO_CHAPTERS");
    assert.equal(await access(path.join(tmp, "none.json")).then(() => true, () => false), false);

    const badChannel = runCli(["export-laobai-json", dir, "--channel", "other"]);
    assert.notEqual(badChannel.status, 0);
    assert.equal(badChannel.json.code, "INVALID_ARGS");

    const badMode = runCli(["export-laobai-json", dir, "--mode", "未知模式"]);
    assert.notEqual(badMode.status, 0);
    assert.equal(badMode.json.code, "INVALID_ARGS");

    const badOut = runCli(["export-laobai-json", dir, "--out", path.join(tmp, "out.txt")]);
    assert.notEqual(badOut.status, 0);
    assert.equal(badOut.json.code, "INVALID_ARGS");

    const missingArg = runCli(["export-laobai-json"]);
    assert.notEqual(missingArg.status, 0);
    assert.equal(missingArg.json.code, "INVALID_ARGS");
  });
});
