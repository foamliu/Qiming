/**
 * Markdown for the desktop webview: GFM tables, fenced code (with a small built-in highlighter),
 * images and the inline styles models actually emit. No dependencies, no build step.
 */

import { icon } from "./icons.js";
import { t } from "./i18n.js";
import { isMermaidLanguage } from "./mermaid-view.js";

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ---- code highlighting ---------------------------------------------------- */

const NUMBER = String.raw`\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b`;
const C_COMMENT = String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`;
const C_STRING = String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;
const TICK_STRING = "`(?:\\\\.|[^`\\\\])*`";
const HASH_COMMENT = String.raw`#[^\n]*`;
const QUOTED = String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;

// Keywords are shared across close relatives (ts/js, c/cpp) so the table stays small.
const TS_KEYWORDS =
  "abstract as async await break case catch class const constructor continue debugger declare default " +
  "delete do else enum export extends finally for from function get if implements import in infer " +
  "instanceof interface is keyof let namespace new of private protected public readonly return satisfies " +
  "set static super switch this throw try type typeof var void while with yield";
const C_KEYWORDS =
  "auto break case char const continue default do double else enum extern float for goto if inline int " +
  "long register return short signed sizeof static struct switch typedef union unsigned void volatile while";
const JAVA_KEYWORDS =
  "abstract boolean break byte case catch char class const continue default do double else enum extends " +
  "final finally float for if implements import instanceof int interface long native new package private " +
  "protected public return short static super switch synchronized this throw throws try void volatile while";

const SPECS = {
  js: {
    comment: C_COMMENT,
    string: `${C_STRING}|${TICK_STRING}`,
    number: NUMBER,
    keywords: TS_KEYWORDS,
    literals: "true false null undefined NaN Infinity",
  },
  json: {
    comment: C_COMMENT,
    string: QUOTED,
    number: NUMBER,
    literals: "true false null",
  },
  py: {
    comment: HASH_COMMENT,
    string: String.raw`"""[\s\S]*?"""|'''[\s\S]*?'''|${QUOTED}`,
    number: NUMBER,
    keywords:
      "and as assert async await break class continue def del elif else except finally for from global if " +
      "import in is lambda nonlocal not or pass raise return try while with yield",
    literals: "True False None self cls",
  },
  sh: {
    comment: HASH_COMMENT,
    string: QUOTED,
    extra: String.raw`\$(?:\{[^}\n]*\}|[\w@#?*!$-]+)`,
    number: NUMBER,
    keywords:
      "if then else elif fi for in do done while until case esac function return export local readonly " +
      "declare set unset shift source alias break continue",
    literals: "true false",
  },
  go: {
    comment: C_COMMENT,
    string: `${C_STRING}|${TICK_STRING}`,
    number: NUMBER,
    keywords:
      "break case chan const continue default defer else fallthrough for func go goto if import interface " +
      "map package range return select struct switch type var",
    literals: "true false nil iota",
  },
  rust: {
    comment: C_COMMENT,
    string: C_STRING,
    extra: String.raw`'[a-z_][a-z0-9_]*`,
    number: NUMBER,
    keywords:
      "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod " +
      "move mut pub ref return self Self static struct super trait type unsafe use where while",
    literals: "true false None Some Ok Err",
  },
  java: {
    comment: C_COMMENT,
    string: C_STRING,
    number: NUMBER,
    keywords: JAVA_KEYWORDS,
    literals: "true false null",
  },
  c: {
    comment: C_COMMENT,
    string: C_STRING,
    number: NUMBER,
    keywords: C_KEYWORDS,
    literals: "NULL true false",
  },
  cpp: {
    comment: C_COMMENT,
    string: C_STRING,
    number: NUMBER,
    keywords:
      `${C_KEYWORDS} class namespace template typename public private protected virtual override new delete ` +
      "using try catch throw nullptr constexpr",
    literals: "nullptr true false NULL",
  },
  csharp: {
    comment: C_COMMENT,
    string: C_STRING,
    number: NUMBER,
    keywords: `${JAVA_KEYWORDS} namespace using var async await get set value readonly struct record`,
    literals: "null true false",
  },
  sql: {
    comment: String.raw`--[^\n]*|\/\*[\s\S]*?\*\/`,
    string: String.raw`'(?:''|[^'])*'`,
    number: NUMBER,
    keywords:
      "select from where group by order having join left right inner outer full on as insert into values " +
      "update set delete create alter drop table index view limit offset distinct union all and or not in " +
      "like between exists case when then else end primary key foreign references",
    literals: "null true false",
  },
  yaml: {
    comment: HASH_COMMENT,
    string: QUOTED,
    extra: String.raw`^[ \t-]*[\w./-]+(?=[ \t]*:)`,
    number: NUMBER,
    literals: "true false null yes no on off",
  },
  toml: {
    comment: HASH_COMMENT,
    string: QUOTED,
    extra: String.raw`^[ \t]*[\w.-]+(?=[ \t]*=)|^[ \t]*\[[^\]\n]+\]`,
    number: NUMBER,
    literals: "true false",
  },
  ruby: {
    comment: HASH_COMMENT,
    string: QUOTED,
    extra: String.raw`[@$][a-zA-Z_]\w*`,
    number: NUMBER,
    keywords:
      "and begin break case class def do else elsif end ensure for if in module next not or redo rescue " +
      "retry return self super then unless until when while yield require attr_accessor",
    literals: "true false nil",
  },
};

const LANG_ALIASES = {
  ts: "js",
  typescript: "js",
  tsx: "js",
  mts: "js",
  cts: "js",
  javascript: "js",
  js: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  node: "js",
  json: "json",
  jsonc: "json",
  json5: "json",
  python: "py",
  py: "py",
  py3: "py",
  bash: "sh",
  sh: "sh",
  shell: "sh",
  zsh: "sh",
  console: "sh",
  go: "go",
  golang: "go",
  rust: "rust",
  rs: "rust",
  java: "java",
  kotlin: "java",
  kt: "java",
  scala: "java",
  groovy: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  csharp: "csharp",
  cs: "csharp",
  "c#": "csharp",
  sql: "sql",
  postgres: "sql",
  sqlite: "sql",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  ini: "toml",
  cfg: "toml",
  ruby: "ruby",
  rb: "ruby",
  html: "html",
  xml: "html",
  svg: "html",
  vue: "html",
  xhtml: "html",
  css: "css",
  scss: "css",
  less: "css",
};

const regexCache = new Map();

function resolveLang(lang) {
  const name = String(lang || "").trim().toLowerCase();
  return LANG_ALIASES[name] ?? "";
}

function keywordsPattern(words) {
  return words.split(/\s+/).filter(Boolean).join("|");
}

function specRegex(name, spec) {
  const cached = regexCache.get(name);
  if (cached) return cached;
  const parts = [];
  if (spec.comment) parts.push(`(?<comment>${spec.comment})`);
  if (spec.string) parts.push(`(?<string>${spec.string})`);
  if (spec.extra) parts.push(`(?<extra>${spec.extra})`);
  if (spec.number) parts.push(`(?<number>${spec.number})`);
  if (spec.keywords) parts.push(`(?<keyword>\\b(?:${keywordsPattern(spec.keywords)})\\b)`);
  if (spec.literals) parts.push(`(?<literal>\\b(?:${keywordsPattern(spec.literals)})\\b)`);
  // A call after strings/comments, so `if (` stays a keyword and `foo(` is a call.
  parts.push(String.raw`(?<fn>\b[A-Za-z_$][\w$]*(?=\s*\())`);
  const regex = new RegExp(parts.join("|"), "gm");
  regexCache.set(name, regex);
  return regex;
}

function tokenize(code, regex) {
  let out = "";
  let last = 0;
  for (const match of code.matchAll(regex)) {
    const start = match.index ?? 0;
    if (start > last) out += escapeHtml(code.slice(last, start));
    let kind = "text";
    for (const [name, value] of Object.entries(match.groups ?? {})) {
      if (value !== undefined) {
        kind = name;
        break;
      }
    }
    out += `<span class="tok-${kind}">${escapeHtml(match[0])}</span>`;
    last = start + match[0].length;
  }
  if (last < code.length) out += escapeHtml(code.slice(last));
  return out;
}

const HTML_RE = new RegExp(
  String.raw`(?<comment><!--[\s\S]*?-->)|(?<string>"[^"]*"|'[^']*')|(?<tag><\/?[A-Za-z][\w:.-]*)` +
    String.raw`|(?<attr>\s[A-Za-z_:@][\w:.-]*(?=\s*=))`,
  "g",
);

const CSS_RE = new RegExp(
  String.raw`(?<comment>\/\*[\s\S]*?\*\/)|(?<string>"[^"\n]*"|'[^'\n]*')` +
    String.raw`|(?<extra>@[\w-]+|--[\w-]+|#[0-9a-fA-F]{3,8}\b)|(?<attr>[-a-zA-Z]+(?=\s*:))` +
    String.raw`|(?<number>-?\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|vmin|vmax|s|ms|deg|fr|ch)?)` +
    String.raw`|(?<fn>[\w-]+(?=\())`,
  "g",
);

export function highlight(code, lang) {
  const name = resolveLang(lang);
  if (name === "html") return tokenize(code, HTML_RE);
  if (name === "css") return tokenize(code, CSS_RE);
  const spec = SPECS[name];
  if (!spec) return escapeHtml(code);
  return tokenize(code, specRegex(name, spec));
}

/* ---- inline --------------------------------------------------------------- */

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)(?:[?#].*)?$/i;

/** Local images come from the sidecar, which only serves files inside the workspace. */
export function resolveImageSrc(raw) {
  const src = String(raw || "").trim();
  if (!src) return "";
  if (/^data:image\//i.test(src)) return src;
  if (/^https?:\/\//i.test(src)) return src;
  let path = src;
  if (/^file:\/\//i.test(path)) {
    path = path.replace(/^file:\/\//i, "");
    try {
      path = decodeURIComponent(path);
    } catch {
      // Keep the path as written when it is not valid percent-encoding.
    }
    path = path.replace(/^\/([A-Za-z]:)/, "$1");
  }
  if (!IMAGE_EXT.test(path)) return "";
  return `/api/file?path=${encodeURIComponent(path.replace(/\\/g, "/"))}`;
}

function stripAngles(value) {
  return value.startsWith("<") && value.endsWith(">") ? value.slice(1, -1) : value;
}

function renderImage(rawSrc, alt, title) {
  const src = resolveImageSrc(rawSrc);
  if (!src) return `<span class="md-image-missing">${escapeHtml(alt || rawSrc)}</span>`;
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
  return (
    `<img class="md-image" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${titleAttr} loading="lazy">`
  );
}

function holdInto(stash, html) {
  stash.push(html);
  return `\u0000${stash.length - 1}\u0000`;
}

function restoreInline(html, stash, depth = 0) {
  if (depth > 16) return html;
  return html.replace(/\u0000(\d+)\u0000/g, (match, index) => {
    const held = stash[Number(index)];
    return held === undefined ? "" : restoreInline(held, stash, depth + 1);
  });
}

/** Renders inline markdown. Stashed HTML keeps code and links out of the emphasis pass. */
export function inline(text) {
  const stash = [];
  const held = inlinePass(String(text ?? "").replace(/\u0000/g, ""), stash);
  return restoreInline(held, stash);
}

function inlinePass(text, stash) {
  const hold = (html) => holdInto(stash, html);

  // Code spans first: whatever is inside backticks stays literal.
  text = text.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (match, ticks, code) => {
    const trimmed =
      code.length > 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim() ? code.slice(1, -1) : code;
    return hold(`<code>${escapeHtml(trimmed)}</code>`);
  });

  text = text.replace(
    /!\[([^\]]*)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)/g,
    (match, alt, src, double, single) => hold(renderImage(stripAngles(src), alt, double ?? single ?? "")),
  );

  text = text.replace(
    /\[([^\]]+)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)/g,
    (match, label, href, double, single) => {
      const url = stripAngles(href);
      // Relative links have nothing to open in the desktop window; keep the label readable.
      if (!/^(https?:|mailto:)/i.test(url)) return hold(inlinePass(label, stash));
      const title = double ?? single;
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      const inner = inlinePass(label, stash);
      return hold(`<a href="${escapeHtml(url)}"${titleAttr} target="_blank" rel="noreferrer">${inner}</a>`);
    },
  );

  text = text.replace(/\b(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g, (url) =>
    hold(`<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(url)}</a>`),
  );

  text = escapeHtml(text);
  text = text.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/__(?=\S)([\s\S]*?\S)__(?!\w)/g, "<strong>$1</strong>");
  text = text.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>");
  text = text.replace(/(^|[^*])\*(?=\S)([^*]*?\S)\*(?!\*)/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^\w_])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1<em>$2</em>");
  return text;
}

function codeBlock(code, lang, closed = true) {
  const language = String(lang || "").trim();
  // A finished mermaid fence becomes a diagram; while the reply streams it stays source code.
  if (closed && isMermaidLanguage(language)) return mermaidBlock(code);
  const slug = language.toLowerCase().replace(/[^\w+#.-]/g, "") || "text";
  const label = escapeHtml(language || "text");
  return (
    `<div class="code-block"><div class="code-head"><span class="code-lang">${label}</span>` +
    `<button class="code-copy" type="button" title="${t("Copy code")}">` +
    `${icon("copy", 12)}<span>${t("Copy")}</span></button></div>` +
    `<pre><code class="language-${slug}">${highlight(code, language)}</code></pre></div>`
  );
}

function mermaidBlock(source) {
  return (
    `<div class="mermaid-block"><div class="mermaid-head"><span class="code-lang">mermaid</span>` +
    `<div class="mermaid-actions">` +
    `<button class="mermaid-toggle" type="button" title="${t("Show source")}">${t("Source")}</button>` +
    `<button class="code-copy mermaid-copy" type="button" title="${t("Copy code")}">` +
    `${icon("copy", 12)}<span>${t("Copy")}</span></button>` +
    `</div></div>` +
    `<div class="mermaid-body"><div class="mermaid-canvas" aria-label="Mermaid diagram"></div>` +
    `<pre class="mermaid-source" hidden>${escapeHtml(source)}</pre></div></div>`
  );
}

/* ---- blocks --------------------------------------------------------------- */

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])[ \t]+(.*)$/;
const HR = /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;

export function markdown(text) {
  return renderBlocks(String(text ?? "").replace(/\r\n?/g, "\n").split("\n"));
}

/** Every fenced code block in *text*, joined by a blank line; empty when there is none. */
export function extractCodeBlocks(text) {
  const lines = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const blocks = [];
  let current = null;
  let marker = "";
  let length = 0;
  for (const line of lines) {
    if (current === null) {
      const open = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (open) {
        marker = open[1][0];
        length = open[1].length;
        current = [];
      }
      continue;
    }
    const close = new RegExp(`^\\s{0,3}${marker}{${length},}\\s*$`);
    if (close.test(line)) {
      blocks.push(current.join("\n"));
      current = null;
      continue;
    }
    current.push(line);
  }
  // An unclosed fence still counts while a reply is streaming.
  if (current !== null) blocks.push(current.join("\n"));
  return blocks.join("\n\n");
}

function renderBlocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = /^\s{0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/.exec(line);
    if (fence) {
      const marker = fence[1][0] === "~" ? "~" : "`";
      const close = new RegExp(`^\\s{0,3}${marker}{${fence[1].length},}\\s*$`);
      const body = [];
      let closed = false;
      i++;
      while (i < lines.length) {
        if (close.test(lines[i])) {
          i++;
          closed = true;
          break;
        }
        body.push(lines[i]);
        i++;
      }
      out.push(codeBlock(body.join("\n"), fence[2], closed));
      continue;
    }

    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*$/.exec(line);
    if (heading) {
      const depth = Math.min(4, heading[1].length + 1);
      const title = heading[2].replace(/\s+#+\s*$/, "");
      out.push(`<h${depth}>${inline(title)}</h${depth}>`);
      i++;
      continue;
    }

    if (HR.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    if (/^\s{0,3}>/.test(line)) {
      const quoted = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
        quoted.push(lines[i].replace(/^\s{0,3}> ?/, ""));
        i++;
      }
      out.push(`<blockquote>${renderBlocks(quoted)}</blockquote>`);
      continue;
    }

    if (isTableStart(lines, i)) {
      const head = splitTableRow(line);
      const align = parseAlignments(lines[i + 1]);
      i += 2;
      const rows = [];
      while (i < lines.length) {
        const row = lines[i];
        if (!row.trim() || !row.includes("|") || startsBlock(row)) break;
        rows.push(splitTableRow(row));
        i++;
      }
      out.push(renderTable(head, align, rows));
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const list = readList(lines, i);
      out.push(list.html);
      i = list.next;
      continue;
    }

    const paragraph = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i];
      if (!next.trim() || startsBlock(next) || LIST_ITEM.test(next) || isTableStart(lines, i)) break;
      paragraph.push(next);
      i++;
    }
    out.push(`<p>${paragraph.map(inline).join("<br>")}</p>`);
  }
  return out.join("\n");
}

function startsBlock(line) {
  return (
    /^\s{0,3}(?:`{3,}|~{3,})/.test(line) ||
    /^\s{0,3}#{1,6}\s/.test(line) ||
    /^\s{0,3}>/.test(line) ||
    HR.test(line)
  );
}

function isTableStart(lines, index) {
  const head = lines[index] ?? "";
  const next = lines[index + 1] ?? "";
  if (!head.includes("|") || !next.includes("-")) return false;
  const align = parseAlignments(next);
  return Boolean(align) && align.length === splitTableRow(head).length;
}

function parseAlignments(line) {
  if (!line || !line.includes("-")) return null;
  const cells = splitTableRow(line);
  if (!cells.length) return null;
  const align = [];
  for (const cell of cells) {
    if (!/^:?-+:?$/.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) align.push("center");
    else if (cell.endsWith(":")) align.push("right");
    else align.push("");
  }
  return align;
}

function splitTableRow(line) {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  const cells = [];
  let current = "";
  for (let k = 0; k < row.length; k++) {
    const char = row[k];
    if (char === "\\" && row[k + 1] === "|") {
      current += "|";
      k++;
      continue;
    }
    if (char === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function renderTable(head, align, rows) {
  const cell = (tag, text, index) => {
    const value = align[index];
    const style = value ? ` style="text-align:${value}"` : "";
    return `<${tag}${style}>${inline(text ?? "")}</${tag}>`;
  };
  const header = `<tr>${head.map((text, index) => cell("th", text, index)).join("")}</tr>`;
  const body = rows
    .map((row) => `<tr>${head.map((_, index) => cell("td", row[index] ?? "", index)).join("")}</tr>`)
    .join("");
  return `<div class="table-wrap"><table><thead>${header}</thead><tbody>${body}</tbody></table></div>`;
}

function readList(lines, start) {
  const first = LIST_ITEM.exec(lines[start]);
  const baseIndent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items = [];
  let i = start;

  while (i < lines.length) {
    const marker = LIST_ITEM.exec(lines[i]);
    if (!marker || marker[1].length !== baseIndent || /\d/.test(marker[2]) !== ordered) break;

    let text = marker[3];
    let task = null;
    const checkbox = /^\[([ xX])\][ \t]+(.*)$/.exec(text);
    if (checkbox) {
      task = checkbox[1].toLowerCase() === "x";
      text = checkbox[2];
    }

    const parts = [text];
    let children = "";
    let pendingBlank = false;
    i++;
    while (i < lines.length) {
      const current = lines[i];
      if (!current.trim()) {
        pendingBlank = true;
        i++;
        continue;
      }
      const nested = LIST_ITEM.exec(current);
      if (nested && nested[1].length > baseIndent) {
        pendingBlank = false;
        const sub = readList(lines, i);
        children += sub.html;
        i = sub.next;
        continue;
      }
      if (nested && nested[1].length <= baseIndent) {
        pendingBlank = false;
        break;
      }
      // A dedented plain line belongs to an outer list or paragraph, not to this item.
      if (/^\s*/.exec(current)[0].length < baseIndent) break;
      if (pendingBlank || startsBlock(current)) break;
      parts.push(current.trim());
      i++;
    }

    items.push({ text: parts.join("\n"), children, task });

    const sibling = i < lines.length ? LIST_ITEM.exec(lines[i]) : null;
    if (sibling && sibling[1].length === baseIndent && /\d/.test(sibling[2]) === ordered) continue;
    break;
  }

  const tag = ordered ? "ol" : "ul";
  const html = items
    .map((item) => {
      const box =
        item.task === null ? "" : `<input class="task-box" type="checkbox" disabled${item.task ? " checked" : ""}> `;
      const body = item.text.split("\n").map(inline).join("<br>");
      const cls = item.task === null ? "" : ' class="task"';
      return `<li${cls}>${box}${body}${item.children}</li>`;
    })
    .join("");
  return { html: `<${tag}>${html}</${tag}>`, next: i };
}
