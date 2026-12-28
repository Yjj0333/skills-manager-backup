// Shared, immutable public catalogues. Books pin one version; only explicit preparation downloads.
import { mkdir, readFile, rename, stat } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CliError, atomicWrite, contentHash, normalizedProse, readOptional } from "./common.mjs";
import { memeFile } from "./meme-selection.mjs";

const base = "https://raw.githubusercontent.com/";
const mj = base + "merlinyan05/mj-universe-wiki/main/";
const upstream = {
  dsh: base + "thawline/dsh-memewiki/main/data/memes.db",
  notice: base + "thawline/dsh-memewiki/main/NOTICE",
  dict: base + "re-skylar/chinese-meme-dict/main/data/memes.json",
  pinyin: base + "mozillazg/pinyin-data/master/pinyin.txt",
  characters: mj + "characters/README.md", memes: mj + "memes/README.md",
};
const credits = {
  dsh: "cnmeme.wiki / thawline/dsh-memewiki · https://github.com/thawline/dsh-memewiki/blob/main/NOTICE",
  dict: "chinese-meme-dict — 作者：sky（出力）、楠（出token）— CC BY 4.0 https://github.com/re-skylar/chinese-meme-dict",
  mj: "MJ 宇宙设定资料库贡献者 · CC BY-SA 4.0 · 提取名称和关系索引 https://github.com/merlinyan05/mj-universe-wiki",
  pinyin: "mozillazg/pinyin-data · MIT · https://github.com/mozillazg/pinyin-data",
};
export const libraryRoot = () => path.resolve(process.env.ANI_MEME_HOME || path.join(os.homedir(), ".ani-novel", "meme-library"));
const versionPattern = /^[0-9a-f]{20}$/;
const directory = version => {
  if (!versionPattern.test(version)) throw new CliError("INVALID_LIBRARY", "词库版本无效。");
  return path.join(libraryRoot(), version);
};
const file = (book, name) => memeFile(book.dir, book.layout, name);
const json = async p => JSON.parse(await readOptional(p) ?? "null");
export const memeId = t => "m-" + contentHash(normalizedProse(t) || t).slice(0, 12);
const compact = (s, n = 90) => String(s ?? "").replace(/[\p{Cc}\p{Cf}<>]/gu, " ").replace(/\s+/g," ").trim().slice(0,n);
const split = t => String(t ?? "").split(/[,，、;；|]/).map(v => compact(v,40)).filter(Boolean);
const availableSqlite = async () => {
  if (process.env.ANI_MEME_JSON_ONLY === "1") return null;
  try { return (await import("node:sqlite")).DatabaseSync; } catch { return null; }
};
async function fetchPublic(key, url, cache, refresh) {
  const dir = path.join(libraryRoot(), "downloads");
  const p = path.join(dir, contentHash(url));
  const prior = cache[key];
  if (prior?.url === url && !refresh && (await stat(p).catch(() => null))?.size === prior.size) return p;
  const headers = prior?.url === url && prior.etag && (await stat(p).catch(() => null))?.size===prior.size ? { "if-none-match": prior.etag } : {};
  const res = await fetch(url, { redirect:"error", signal:AbortSignal.timeout(45000), headers });
  if (res.status === 304 && headers["if-none-match"]) return p;
  if (!res.ok) throw new CliError("LIBRARY_DOWNLOAD", key + " 下载失败，HTTP " + res.status);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > 40000000) throw new CliError("LIBRARY_DOWNLOAD", "公共词库文件超过大小限制。");
    chunks.push(chunk);
  }
  const buf = Buffer.concat(chunks);
  if (!size || buf.subarray(0,60).toString().toLowerCase().includes("<html")) throw new CliError("LIBRARY_DOWNLOAD","词库响应为空或格式错误。");
  await atomicWrite(p,buf);
  cache[key] = {url, size, etag:res.headers.get("etag"), hash:contentHash(buf)};
  return p;
}
async function readDsh(p, Database) {
  const sql = "SELECT title,slug,aliases,tags,substr(summary,1,100) AS summary,substr(usage,1,100) AS usage FROM memes";
  if (Database) {
    const db = new Database(p, { readOnly:true });
    try { return db.prepare(sql).all(); } finally { db.close(); }
  }
  // Node 20 only needs Python for a first import, never for subsequent JSON matching.
  const script = "import sqlite3,sys,json,pathlib; d=sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri()+'?mode=ro',uri=True);d.row_factory=sqlite3.Row;print(json.dumps([dict(x) for x in d.execute(sys.argv[2])]))";
  for (const python of ["python3","python"]) {
    try { return JSON.parse((await promisify(execFile)(python,["-c",script,p,sql],{maxBuffer:64000000,windowsHide:true})).stdout); }
    catch { /* try the other executable */ }
  }
  throw new CliError("DSH_SQLITE_REQUIRED","首次导入 DSH 需要 Node 22.13+ 或带 sqlite3 的 Python 3，已有 JSON 索引仍可离线使用。");
}
export function familyRows(person, markdown) {
  const rows = [];
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^\|\s*(父亲|母亲|爷爷|奶奶|祖父|祖母|儿子|女儿|姐姐|哥哥|妹妹|弟弟)\s*\|\s*([^|]+)\|/);
    if (!match) continue;
    const role = match[1];
    for (const value of split(match[2].replace(/（[^）]*）/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g,"$1"))) {
      if (!/^[\p{Script=Han}]{2,7}$/u.test(value) || /不明|未知|待核|未提|没有|未确认/.test(value)) continue;
      const names = role === "父亲" ? ["爸爸","爹","父亲","老爸"] : role === "母亲" ? ["妈妈","娘","母亲","老妈"] : [role];
      rows.push({ title:value, aliases:names.flatMap(n=>[person+"的"+n,person+n]), tags:["姓名梗","家谱","姓名接龙","反差","校园","二创"],
        relation:{person,role}, note:person+"的"+role+"，仅为二创版本，可能有多种写法。", url:"https://github.com/merlinyan05/mj-universe-wiki/blob/main/characters/"+encodeURIComponent(person)+".md" });
    }
  }
  return rows;
}
function soundTable(raw) {
  const sounds = {};
  for (const [,hex,syllable] of raw.matchAll(/^U\+([0-9A-F]+): ([^, \r\n]+)/gm)) {
    sounds[String.fromCodePoint(parseInt(hex,16))] = syllable.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
  }
  return sounds;
}
export const pronounce = (t, sounds) => Array.from(normalizedProse(t), c=>sounds[c] || c).join("");
export function buildEntries(sources,sounds) {
  const merged = new Map();
  for (const [source,rows] of Object.entries(sources)) for (const row of rows) {
    const title = compact(row.title,75);
    if (!title) continue;
    const id = memeId(title);
    const e = merged.get(id) ?? { id,title, sound:pronounce(title,sounds), aliases:[], tags:[], references:[] };
    e.aliases = [...new Set([...e.aliases,...(row.aliases ?? [])])].filter(v=>v!==title);
    e.tags = [...new Set([...e.tags,...(row.tags ?? [])])];
    e.references.push({source, ...(row.relation ? {relation:row.relation}:{}), ...(row.url?{url:row.url}:{}),
      note:compact(row.note), ...(row.year?{year:compact(row.year,12)}:{}), ...(row.origin ? {origin:compact(row.origin,55)}:{}),
      ...(row.usage?{usage:compact(row.usage,65)}:{})});
    merged.set(id,e);
  }
  return [...merged.values()];
}
export async function pinnedLibrary(book) {
  if (!book) return json(path.join(libraryRoot(),"current.json"));
  const pin = await json(await file(book,"library.json"));
  if (pin && pin.novelId !== book.state.novelId) throw new CliError("INVALID_LIBRARY","词库绑定不属于本书。");
  return pin;
}
export async function libraryStatus(book) {
  const pin = await pinnedLibrary(book);
  if (!pin) return { ok:true, ready:false, bookBound:Boolean(book) };
  const dir = directory(pin.version);
  const info = await json(path.join(dir,"info.json"));
  if (!info || info.version!==pin.version) throw new CliError("INVALID_LIBRARY","所绑定的词库缺失，请重新准备。");
  const exists = async name => {
    const item = await stat(path.join(dir, name)).catch(() => null);
    return item?.isFile() && item.size > 0;
  };
  if (!await exists("entries.json") && !(info.sqlite && await availableSqlite() && await exists("index.sqlite"))) {
    throw new CliError("INVALID_LIBRARY", "本地词库索引缺失，请恢复版本目录或重新准备。");
  }
  return {ok:true,ready:true,...info,bookBound:Boolean(book),pinnedAt:pin.pinnedAt,boardCards:pin.boards?.length ?? 0};
}
export async function localEntries(book, query = "") {
  const info = await libraryStatus(book);
  if (!info.ready) return { entries:[],sounds:{},info };
  const dir = directory(info.version);
  let entries;
  const Database = info.sqlite && await availableSqlite();
  if (Database) {
    let db;
    try {
      db = new Database(path.join(dir,"index.sqlite"),{readOnly:true});
      const rows=db.prepare("SELECT body FROM entries").all();
      if (rows.length && (!info.total || rows.length===info.total)) entries=rows.map(r=>JSON.parse(r.body));
    } catch { /* the equivalent portable index is available */ } finally { db?.close(); }
  }
  entries ??= await json(path.join(dir,"entries.json"));
  if (!Array.isArray(entries) || !entries.length || (info.total && entries.length !== info.total)) {
    throw new CliError("INVALID_LIBRARY", "本地词库索引不完整，请恢复版本目录或重新准备。");
  }
  const sounds = query ? (await json(path.join(dir,"sounds.json")) ?? {}) : {};
  return {entries,sounds,info};
}

async function activateVersion(version) {
  // A directory can exist after a partial copy. Verify the portable index before
  // making it the default, including on the fast path for an unchanged fingerprint.
  const dir = directory(version);
  let info, entries, sounds;
  try {
    info = await json(path.join(dir,"info.json"));
    entries = await json(path.join(dir,"entries.json"));
    sounds = await json(path.join(dir,"sounds.json"));
  } catch { /* treated as an incomplete download below */ }
  if (info?.version !== version || !Array.isArray(entries) || !entries.length || entries.length !== info.total ||
      !entries.every(e => typeof e?.title === "string" && e.id === memeId(e.title) && Array.isArray(e.references) &&
        e.references.length && Array.isArray(e.aliases) && Array.isArray(e.tags)) ||
      !sounds || Object.keys(sounds).length < 1000) {
    throw new CliError("INVALID_LIBRARY","目标版本索引不完整，未切换公共库。请恢复此版本目录后重试。");
  }
  await atomicWrite(path.join(libraryRoot(),"current.json"),JSON.stringify({version,checkedAt:new Date().toISOString()}));
  return {ok:true,ready:true,...info,bookBound:false,boardCards:0};
}
async function publishIndex(version, sources, sounds, Database, notice, fingerprints) {
  const root = libraryRoot();
  const final = directory(version);
  if (!await stat(path.join(final,"info.json")).catch(()=>null)) {
    const temp = path.join(root,"building-"+randomUUID());
    await mkdir(temp,{recursive:true});
    const entries = buildEntries(sources,sounds);
    await atomicWrite(path.join(temp,"entries.json"),JSON.stringify(entries));
    await atomicWrite(path.join(temp,"sounds.json"),JSON.stringify(sounds));
    await atomicWrite(path.join(temp,"NOTICE.txt"),Object.values(credits).join("\n")+"\n\n"+notice);
    if (Database) {
      const db = new Database(path.join(temp,"index.sqlite"));
      try {
        db.exec("CREATE TABLE entries(id TEXT PRIMARY KEY,sound TEXT,title TEXT,body TEXT); BEGIN");
        const insert=db.prepare("INSERT INTO entries VALUES(?,?,?,?)");
        for(const e of entries) insert.run(e.id,e.sound,e.title,JSON.stringify(e));
        db.exec("COMMIT; CREATE INDEX phonetic ON entries(sound); CREATE INDEX exact ON entries(title)");
      } finally { db.close(); }
    }
    const info={version,createdAt:new Date().toISOString(),sqlite:Boolean(Database),total:entries.length,
      counts:Object.fromEntries(Object.entries(sources).map(([k,v])=>[k,v.length])),credits};
    await atomicWrite(path.join(temp,"sources.json"),JSON.stringify(fingerprints,null,2));
    await atomicWrite(path.join(temp,"info.json"),JSON.stringify(info,null,2));
    await rename(temp,final);
  }
  return activateVersion(version);
}
export async function syncLibrary({refresh=true}={}) {
  const root=libraryRoot(), cachePath=path.join(root,"downloads.json");
  await mkdir(root,{recursive:true});
  const cache=await json(cachePath) ?? {};
  const files={};
  const get=async (k,u)=>{files[k]=await fetchPublic(k,u,cache,refresh);};
  const batch=async jobs=>{
    const queue=[...jobs];
    const errors=[];
    await Promise.all(Array.from({length:4},async()=>{
      while(queue.length){
        const [key,url]=queue.shift();
        try { await get(key,url); } catch {
          try { await get(key,url); } catch (err) { errors.push({key,reason:err.code ?? err.name}); }
        }
      }
    }));
    await atomicWrite(cachePath,JSON.stringify(cache,null,2));
    if(errors.length)throw new CliError("LIBRARY_DOWNLOAD","部分来源未成功，未切换版本。重试 sync。",errors);
  };
  await batch(Object.entries(upstream));
  const read=k=>readFile(files[k],"utf8");
  const names=[...new Set(Array.from((await read("characters")).matchAll(/^\|\s*\[[^\]]+\]\(([^/()#]+)\.md\)/gm),m=>m[1]).filter(v=>/^[\p{L}\p{N}·_-]{1,40}$/u.test(v)))];
  if (!names.length) throw new CliError("MJ_FORMAT","未能读取 MJ 人物索引。");
  await batch(names.map(n=>["mj-"+n,mj+"characters/"+encodeURIComponent(n)+".md"]));
  const fingerprints = Object.fromEntries(Object.keys(files).sort().map(k=>[k,cache[k]]));
  const version = contentHash("ani-library-2\n"+JSON.stringify(Object.values(fingerprints).map(x=>x.hash))).slice(0,20);
  if (await stat(path.join(directory(version),"info.json")).catch(()=>null)) {
    return activateVersion(version);
  }
  const Database=await availableSqlite();
  const dsh=(await readDsh(files.dsh,Database)).map(r=>({title:r.title,aliases:[...split(r.aliases),...split(r.slug)],tags:split(r.tags),note:r.summary,usage:r.usage}));
  const dictRaw=JSON.parse(await read("dict"));
  const dict=dictRaw.entries.map(r=>({title:r.t,tags:r.tag,note:r.m,year:r.d,origin:r.o}));
  const mjRows=(await Promise.all(names.map(async n=>familyRows(n,await read("mj-"+n))))).flat();
  for (const [,title] of (await read("memes")).matchAll(/^- \[([^\]]+)\]\([^/()]+\.md\)/gm)) {
    mjRows.push({title,tags:["二创","校园","口头禅"],url:"https://github.com/merlinyan05/mj-universe-wiki/tree/main/memes"});
  }
  const sounds=soundTable(await read("pinyin"));
  if (!dsh.length || dictRaw.count!==dict.length || !dict.length || !mjRows.some(r=>r.relation) || Object.keys(sounds).length<1000) {
    throw new CliError("LIBRARY_FORMAT","词库内容不完整，保留原版本。");
  }
  return publishIndex(version,{dict,dsh,mj:mjRows},sounds,Database,await read("notice"),fingerprints);
}
export async function prepareLibrary(book, {refresh=false, offline=false, scan}={}) {
  const pin=await pinnedLibrary(book);
  if(pin && !refresh)return {...await libraryStatus(book),reused:true};
  let current=await libraryStatus(null);
  const warnings=[];
  const lastCheck=(await pinnedLibrary(null))?.checkedAt??current.createdAt;
  if(!offline && (refresh || !current.ready || Date.now()-Date.parse(lastCheck)>86400000)){
    try { current=await syncLibrary({refresh:true}); }
    catch(err){if(!current.ready || refresh)throw err; warnings.push("公共词库更新失败，沿用上次成功的版本。");}
  }
  if(!current.ready)throw new CliError("NO_LIBRARY","请先联网运行 sync，或复制已生成的共享库。");
  let boards=pin?.boards ?? [], boardDays=pin?.boardDays ?? 2;
  if(!offline && scan) {
    try {
      const data=await scan();
      if(data.cards?.length) {
        boards=data.cards;
        boardDays=data.days ?? 2;
      }
      else warnings.push("本次无榜单候选。");
    } catch {warnings.push("榜单暂不可用，保留本地资料。");}
  }
  await atomicWrite(await file(book,"library.json"),JSON.stringify({novelId:book.state.novelId,version:current.version,pinnedAt:new Date().toISOString(),boards,boardDays}));
  return {...await libraryStatus(book),reused:false,warnings};
}
