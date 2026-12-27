// Zero-dependency YAML 1.2 block + flow subset parser & canonical serializer.
// Supports nested maps, sequences (including sequences of maps), quoted strings,
// inline arrays/objects, block scalars (|, |-, >, >-), comments, and UTF-8.

function stripInlineComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inDouble) {
      if (ch === "\\") { i += 1; continue; }
      if (ch === '"') inDouble = false;
    } else if (inSingle) {
      if (ch === "'") {
        if (line[i + 1] === "'") { i += 1; continue; }
        inSingle = false;
      }
    } else {
      if (ch === '"') inDouble = true;
      else if (ch === "'") inSingle = true;
      else if (ch === "#" && (i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) {
        return line.slice(0, i).trimEnd();
      }
    }
  }
  return line.trimEnd();
}

function unquoteDouble(raw) {
  let out = "";
  for (let i = 1; i < raw.length - 1; i += 1) {
    const ch = raw[i];
    if (ch !== "\\") { out += ch; continue; }
    const next = raw[i + 1];
    i += 1;
    switch (next) {
      case '"': out += '"'; break;
      case "\\": out += "\\"; break;
      case "/": out += "/"; break;
      case "b": out += "\b"; break;
      case "f": out += "\f"; break;
      case "n": out += "\n"; break;
      case "r": out += "\r"; break;
      case "t": out += "\t"; break;
      case "u": {
        const hex = raw.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else {
          out += "\\u";
        }
        break;
      }
      default: out += next ?? "";
    }
  }
  return out;
}

function unquoteSingle(raw) {
  return raw.slice(1, -1).replaceAll("''", "'");
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === "" || s === "null" || s === "Null" || s === "NULL" || s === "~") return null;
  if (s === "true" || s === "True" || s === "TRUE") return true;
  if (s === "false" || s === "False" || s === "FALSE") return false;
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) return unquoteDouble(s);
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return unquoteSingle(s);
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(s)) return Number(s);
  return s;
}

function parseFlow(text, pos = { i: 0 }) {
  const skipWs = () => { while (pos.i < text.length && /\s/.test(text[pos.i])) pos.i += 1; };
  skipWs();
  const ch = text[pos.i];
  if (ch === "[") {
    pos.i += 1;
    const arr = [];
    skipWs();
    if (text[pos.i] === "]") { pos.i += 1; return arr; }
    while (pos.i < text.length) {
      arr.push(parseFlow(text, pos));
      skipWs();
      if (text[pos.i] === ",") { pos.i += 1; skipWs(); if (text[pos.i] === "]") { pos.i += 1; return arr; } continue; }
      if (text[pos.i] === "]") { pos.i += 1; return arr; }
      throw new SyntaxError(`YAML flow array expected ',' or ']' at position ${pos.i}`);
    }
    throw new SyntaxError("Unterminated YAML flow array");
  }
  if (ch === "{") {
    pos.i += 1;
    const obj = {};
    skipWs();
    if (text[pos.i] === "}") { pos.i += 1; return obj; }
    while (pos.i < text.length) {
      skipWs();
      let key;
      if (text[pos.i] === '"' || text[pos.i] === "'") {
        key = String(parseFlow(text, pos));
      } else {
        const start = pos.i;
        while (pos.i < text.length && text[pos.i] !== ":" && text[pos.i] !== "}" && text[pos.i] !== ",") pos.i += 1;
        key = text.slice(start, pos.i).trim();
      }
      skipWs();
      if (text[pos.i] !== ":") throw new SyntaxError(`YAML flow object expected ':' at position ${pos.i}`);
      pos.i += 1;
      obj[key] = parseFlow(text, pos);
      skipWs();
      if (text[pos.i] === ",") { pos.i += 1; skipWs(); if (text[pos.i] === "}") { pos.i += 1; return obj; } continue; }
      if (text[pos.i] === "}") { pos.i += 1; return obj; }
      throw new SyntaxError(`YAML flow object expected ',' or '}' at position ${pos.i}`);
    }
    throw new SyntaxError("Unterminated YAML flow object");
  }
  if (ch === '"') {
    const start = pos.i;
    pos.i += 1;
    while (pos.i < text.length) {
      if (text[pos.i] === "\\") { pos.i += 2; continue; }
      if (text[pos.i] === '"') { pos.i += 1; return unquoteDouble(text.slice(start, pos.i)); }
      pos.i += 1;
    }
    throw new SyntaxError("Unterminated double-quoted string in YAML flow");
  }
  if (ch === "'") {
    const start = pos.i;
    pos.i += 1;
    while (pos.i < text.length) {
      if (text[pos.i] === "'") {
        if (text[pos.i + 1] === "'") { pos.i += 2; continue; }
        pos.i += 1;
        return unquoteSingle(text.slice(start, pos.i));
      }
      pos.i += 1;
    }
    throw new SyntaxError("Unterminated single-quoted string in YAML flow");
  }
  const start = pos.i;
  while (pos.i < text.length && !",]}".includes(text[pos.i])) pos.i += 1;
  return parseScalar(text.slice(start, pos.i));
}

function parseInlineValue(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const pos = { i: 0 };
    const value = parseFlow(trimmed, pos);
    return value;
  }
  return parseScalar(trimmed);
}

function splitKeyValue(content) {
  let inSingle = false;
  let inDouble = false;
  let flowDepth = 0;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (inDouble) {
      if (ch === "\\") { i += 1; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (content[i + 1] === "'") { i += 1; continue; }
        inSingle = false;
      }
      continue;
    }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === "[" || ch === "{") { flowDepth += 1; continue; }
    if (ch === "]" || ch === "}") { flowDepth = Math.max(0, flowDepth - 1); continue; }
    if (flowDepth === 0 && ch === ":" && (i === content.length - 1 || content[i + 1] === " " || content[i + 1] === "\t")) {
      const rawKey = content.slice(0, i).trim();
      if (!rawKey) return null;
      const key = (rawKey.startsWith('"') && rawKey.endsWith('"'))
        ? unquoteDouble(rawKey)
        : (rawKey.startsWith("'") && rawKey.endsWith("'"))
          ? unquoteSingle(rawKey)
          : rawKey;
      const rest = content.slice(i + 1).trim();
      return { key, rest };
    }
  }
  return null;
}

function isBlockScalarHeader(rest) {
  return /^[|>][-+]?$/.test(rest);
}

export function parseYaml(source) {
  const normalized = String(source ?? "").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const rawLines = normalized.split("\n");
  let idx = 0;

  function peekNextSignificant() {
    let i = idx;
    while (i < rawLines.length) {
      const cleaned = stripInlineComment(rawLines[i]);
      if (cleaned.trim() !== "" && cleaned.trim() !== "---" && cleaned.trim() !== "...") {
        const indent = rawLines[i].match(/^ */)[0].length;
        return { lineIndex: i, indent, content: cleaned.slice(indent) };
      }
      i += 1;
    }
    return null;
  }

  function consumeBlockScalar(header, parentIndent) {
    const style = header[0]; // | or >
    const chomp = header[1] ?? ""; // "", "-", "+"
    const collected = [];
    let blockIndent = null;

    while (idx < rawLines.length) {
      const line = rawLines[idx];
      if (line.trim() === "") {
        collected.push("");
        idx += 1;
        continue;
      }
      const lineIndent = line.match(/^ */)[0].length;
      if (lineIndent <= parentIndent) break;
      if (blockIndent === null) blockIndent = lineIndent;
      if (lineIndent < blockIndent) break;
      collected.push(line.slice(blockIndent));
      idx += 1;
    }

    let trailingNewlines = 0;
    while (collected.length > 0 && collected[collected.length - 1] === "") {
      collected.pop();
      trailingNewlines += 1;
    }

    let body;
    if (style === "|") {
      body = collected.join("\n");
    } else {
      const parts = [];
      for (let i = 0; i < collected.length; i += 1) {
        const cur = collected[i];
        if (i === 0) { parts.push(cur); continue; }
        const prev = collected[i - 1];
        if (cur === "" || prev === "") parts.push("\n" + cur);
        else parts.push(" " + cur);
      }
      body = parts.join("");
    }

    if (chomp === "-") return body;
    if (chomp === "+") return body + "\n".repeat(trailingNewlines + (collected.length ? 1 : 0));
    return collected.length ? body + "\n" : "";
  }

  function parseValueAfterColon(rest, parentIndent) {
    if (rest === "") {
      const next = peekNextSignificant();
      if (!next || next.indent < parentIndent) return null;
      if (next.indent === parentIndent && !(next.content === "-" || next.content.startsWith("- "))) return null;
      return parseBlock(next.indent);
    }
    if (isBlockScalarHeader(rest)) return consumeBlockScalar(rest, parentIndent);
    return parseInlineValue(rest);
  }

  function parseMapping(baseIndent, initialObj = {}) {
    const obj = initialObj;
    while (true) {
      const next = peekNextSignificant();
      if (!next || next.indent < baseIndent) break;
      if (next.indent > baseIndent) throw new SyntaxError(`Unexpected indentation on line ${next.lineIndex + 1}`);
      if (next.content === "-" || next.content.startsWith("- ")) break;
      const kv = splitKeyValue(next.content);
      if (!kv) throw new SyntaxError(`Expected mapping entry 'key: value' on line ${next.lineIndex + 1}: ${next.content}`);
      idx = next.lineIndex + 1;
      obj[kv.key] = parseValueAfterColon(kv.rest, baseIndent);
    }
    return obj;
  }

  function parseSequence(baseIndent) {
    const arr = [];
    while (true) {
      const next = peekNextSignificant();
      if (!next || next.indent < baseIndent) break;
      if (next.indent > baseIndent) throw new SyntaxError(`Unexpected indentation in sequence on line ${next.lineIndex + 1}`);
      if (!(next.content === "-" || next.content.startsWith("- ") || next.content.startsWith("-\t"))) break;
      idx = next.lineIndex + 1;

      if (next.content === "-") {
        const child = peekNextSignificant();
        if (!child || child.indent <= baseIndent) arr.push(null);
        else arr.push(parseBlock(child.indent));
        continue;
      }

      const afterDashMatch = next.content.match(/^-([ \t]+)(.*)$/);
      const itemIndent = baseIndent + 1 + afterDashMatch[1].length;
      const rest = afterDashMatch[2];

      if (isBlockScalarHeader(rest)) {
        arr.push(consumeBlockScalar(rest, baseIndent));
        continue;
      }

      const kv = splitKeyValue(rest);
      if (kv) {
        const itemObj = {};
        itemObj[kv.key] = parseValueAfterColon(kv.rest, itemIndent);
        parseMapping(itemIndent, itemObj);
        arr.push(itemObj);
        continue;
      }

      arr.push(parseInlineValue(rest));
    }
    return arr;
  }

  function parseBlock(minIndent) {
    const next = peekNextSignificant();
    if (!next || next.indent < minIndent) return null;
    if (next.content === "-" || next.content.startsWith("- ") || next.content.startsWith("-\t")) {
      return parseSequence(next.indent);
    }
    if (splitKeyValue(next.content)) {
      return parseMapping(next.indent);
    }
    idx = next.lineIndex + 1;
    if (isBlockScalarHeader(next.content)) return consumeBlockScalar(next.content, next.indent);
    return parseInlineValue(next.content);
  }

  const first = peekNextSignificant();
  if (!first) return null;
  return parseBlock(0);
}

const RESERVED_PLAIN = /^(?:true|false|null|~|yes|no|on|off)$/i;
const NUMERIC_PLAIN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const LEADING_ZERO_INT = /^-?0\d+$/;

function isSafePlainString(str, isKey = false) {
  if (str === "") return false;
  if (/^\s|\s$/.test(str)) return false;
  if (/[\n\r\t\x00-\x1f\x7f]/.test(str)) return false;
  if (RESERVED_PLAIN.test(str) || NUMERIC_PLAIN.test(str) || LEADING_ZERO_INT.test(str)) return false;
  if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(str)) return false;
  if (str.includes(": ") || str.includes(" #") || str.endsWith(":")) return false;
  if (isKey && (str.includes(":") || str.includes("#") || /[\s[\]{},]/.test(str))) return false;
  if (!isKey && (str.includes("{") || str.includes("}") || str.includes("[") || str.includes("]") || str.includes('"'))) return false;
  return true;
}

function formatScalar(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  const str = String(value);
  return isSafePlainString(str, false) ? str : JSON.stringify(str);
}

function formatKey(key) {
  const str = String(key);
  return isSafePlainString(str, true) ? str : JSON.stringify(str);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function dumpNode(value, indent) {
  const pad = " ".repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const lines = [];
    for (const item of value) {
      if (Array.isArray(item)) {
        if (item.length === 0) lines.push(`${pad}- []`);
        else lines.push(`${pad}-\n${dumpNode(item, indent + 2)}`);
      } else if (isPlainObject(item)) {
        const entries = Object.entries(item).filter(([, v]) => v !== undefined);
        if (entries.length === 0) {
          lines.push(`${pad}- {}`);
        } else {
          const [firstKey, firstVal] = entries[0];
          lines.push(formatEntry(`${pad}- `, indent + 2, firstKey, firstVal));
          for (let i = 1; i < entries.length; i += 1) {
            const [k, v] = entries[i];
            lines.push(formatEntry(" ".repeat(indent + 2), indent + 2, k, v));
          }
        }
      } else {
        lines.push(`${pad}- ${formatScalar(item)}`);
      }
    }
    return lines.join("\n");
  }

  if (isPlainObject(value)) {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return "{}";
    return entries.map(([k, v]) => formatEntry(pad, indent, k, v)).join("\n");
  }

  return `${pad}${formatScalar(value)}`;
}

function formatEntry(prefix, baseIndent, key, value) {
  const k = formatKey(key);
  if (Array.isArray(value)) {
    if (value.length === 0) return `${prefix}${k}: []`;
    return `${prefix}${k}:\n${dumpNode(value, baseIndent + 2)}`;
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return `${prefix}${k}: {}`;
    return `${prefix}${k}:\n${dumpNode(value, baseIndent + 2)}`;
  }
  return `${prefix}${k}: ${formatScalar(value)}`;
}

export function stringifyYaml(value) {
  const out = dumpNode(value, 0);
  return out.endsWith("\n") ? out : `${out}\n`;
}
