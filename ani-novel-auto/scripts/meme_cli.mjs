#!/usr/bin/env node
// ANI meme radar. Node.js 20+, no packages required.
import path from "node:path";
import { CliError, parseFlags, parseListFlag } from "./lib/common.mjs";
import { assembleChapterContext, loadState } from "./lib/novel-store.mjs";
import { libraryStatus, syncLibrary, prepareLibrary, localEntries, pinnedLibrary } from "./lib/meme-library.mjs";
import { recommend, preferences, usageHistory } from "./lib/meme-writing.mjs";
import { PLATFORMS } from "./lib/meme-sources.mjs";
import { bookBoardCards, listMemes, scanMemes } from "./lib/meme-radar.mjs";
import { changeMemeSelection, readMemeSelection } from "./lib/meme-selection.mjs";

const filters = ["scene", "query", "platforms", "limit"];
const commands = {
  prepare: ["offline","refresh","days","timeout"],
  sync: [], status: [], history: [], settings:["style","ban","confirm"],
  recommend:["chapter","scene","query","limit"],
  scan: [...filters, "days", "source", "searxng", "from-file", "timeout"],
  list: filters,
  pick: ["chapter", "id", "adapt", "confirm"],
  show: ["chapter"],
  clear: ["chapter", "id", "confirm"],
};
const usage = [
  "prepare <书目录> [--offline | --refresh] [--days 2] 首次备库，再次调用复用已绑定版本",
  "sync | status [书目录] | history <书目录>",
  "recommend [书目录] [--chapter N] [--scene 场景] [--query 提示词] [--limit 3] 仅本地匹配",
  "settings <书目录> [--style auto|off|serious|normal|comedy|absurd] [--ban 逗号分隔禁用词] [--confirm]",
  "scan [书目录] [--source auto|searxng|boards] [--searxng URL] [--days 1..7] [--timeout 毫秒] [--from-file JSON]",
  "list <书目录>   （scan 和 list 可选 --platforms douyin,xiaohongshu,weibo --query 公开关键词 --scene 本地场景 --limit 8）",
  "pick <书目录> --chapter N --id m-... --adapt 本章原创用法 --confirm",
  "show <书目录> [--chapter N]",
  "clear <书目录> --chapter N --id m-... --confirm",
];

function check(condition, message) {
  if (!condition) throw new CliError("INVALID_ARGS", message, undefined, 2);
}

function integer(value, flag, min, max) {
  check(/^\d+$/.test(String(value)) && Number(value) >= min && Number(value) <= max, "--" + flag + " 超出范围或不是整数。");
  return Number(value);
}

async function main(argv) {
  const { positional: [cmd, dir, ...extra], flags } = parseFlags(argv);
  if (cmd === "help" || flags.help === true) return { ok: true, usage };
  check(Object.hasOwn(commands, cmd) && !extra.length && (dir || ["scan","status","sync","recommend"].includes(cmd)) && !(cmd==="sync"&&dir), usage.join("\n"));
  for (const [key, value] of Object.entries(flags)) {
    check(commands[cmd].includes(key), "不支持的参数 --" + key);
    check(["confirm","refresh","offline"].includes(key) ? value === true : typeof value === "string" && value.trim(), "请核对 --" + key + " 的值。");
  }
  const book = dir ? { dir: path.resolve(dir), ...await loadState(path.resolve(dir)) } : null;
  if (book) check(book.state.novelId, "缺少作品标识，请先核对作品状态。");
  if(cmd==="sync")return syncLibrary();
  if(cmd==="status")return libraryStatus(book);
  if(cmd==="history")return {ok:true,items:await usageHistory(book)};
  if(cmd==="prepare"){
    check(!(flags.offline&&flags.refresh),"--offline 与 --refresh 不能同时使用。");
    const days=integer(flags.days??2,"days",1,7), timeout=integer(flags.timeout??9000,"timeout",500,30000);
    return prepareLibrary(book,{refresh:flags.refresh,offline:flags.offline,
      scan:()=>scanMemes(null,{days,timeout,source:"auto",platforms:Object.keys(PLATFORMS),searxng:process.env.SEARXNG_URL,limit:50})});
  }
  if(cmd==="settings"){
    const write=flags.style||flags.ban;
    check(!write||flags.confirm===true,"修改本书用梗偏好需 --confirm。");
    return {ok:true,...await preferences(book,write?{style:flags.style,banned:flags.ban===undefined?undefined:flags.ban==="none"?[]:parseListFlag(flags.ban)}:undefined)};
  }
  if(cmd==="recommend"){
    const chapter=integer(flags.chapter??book?.state.nextChapter??1,"chapter",1,100000);
    const layers=book?(await assembleChapterContext(book.dir,{chapter})).layers:{};
    return {ok:true,...await recommend(book,{layers,chapter,query:flags.query,scene:flags.scene,limit:integer(flags.limit??3,"limit",1,50)})};
  }
  if (cmd === "scan" || cmd === "list") {
    const platforms = flags.platforms ? [...new Set(parseListFlag(flags.platforms))] : Object.keys(PLATFORMS);
    check(platforms.length && platforms.every(p => Object.hasOwn(PLATFORMS, p)), "平台仅支持 douyin、xiaohongshu、weibo。");
    check(!flags.query || /^[\p{L}\p{N} ]{1,32}$/u.test(flags.query), "公开关键词限 32 个文字、数字或空格。");
    const options = { platforms, scene: flags.scene, query: flags.query, limit: integer(flags.limit ?? 8, "limit", 1, 50) };
    if (cmd === "list") return listMemes(book, options);
    const source = flags.source ?? "auto";
    check(["auto", "boards", "searxng"].includes(source), "来源仅支持 auto、boards、searxng。");
    check(!(flags["from-file"] && (flags.source || flags.searxng)), "本地导入与联网来源不可同时指定。");
    return scanMemes(book, {
      ...options, source, fromFile: flags["from-file"], searxng: flags.searxng ?? process.env.SEARXNG_URL,
      days: integer(flags.days ?? 2, "days", 1, 7), timeout: integer(flags.timeout ?? 9000, "timeout", 500, 30000),
    });
  }
  const { state, layout } = book;
  const chapter = integer(flags.chapter ?? (cmd === "show" ? state.nextChapter : null), "chapter", 1, Number.MAX_SAFE_INTEGER);
  if (cmd === "show") return { ok: true, chapter, selection: await readMemeSelection(book.dir, layout, state, chapter) };
  check(/^m-[a-f0-9]{12}$/.test(flags.id), "请填入候选卡的完整 --id。");
  let card;
  if (cmd === "pick") {
    if ((await usageHistory(book)).some(h=>h.volume===state.currentVolume && h.id===flags.id)) {
      throw new CliError("MEME_ALREADY_USED","本卷已经用过这张卡，请换一张或跳过。");
    }
    card=(await bookBoardCards(book,await pinnedLibrary(book))).find(c=>c.id===flags.id);
    if(!card || card.stale){
      const local=await localEntries(book);
      const found=local.entries.find(c=>c.id===flags.id);
      if(found)card=found;
      else if(card?.stale)throw new CliError("STALE_MEME","榜单证据已过期。");
    }
  }
  return changeMemeSelection(book.dir, layout, state, {
    chapter, id: flags.id, adaptation: flags.adapt, card, clear: cmd === "clear", confirm: flags.confirm,
  });
}

main(process.argv.slice(2))
  .then(result => process.stdout.write(JSON.stringify(result, null, 2) + "\n"))
  .catch(err => {
    const known = err instanceof CliError;
    process.stderr.write(JSON.stringify({
      ok: false, code: err.code ?? "MEME_ERROR", message: known ? err.message : "读写失败，请检查文件路径、内容与权限。",
      ...(known && err.details ? { details: err.details } : {}),
    }, null, 2) + "\n");
    process.exitCode = err.exitCode ?? 1;
  });
