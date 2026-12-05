// Pure logic for the web file editor (web/client/views/files.js): syntax colours, find marks,
// Markdown preview and the blame column. No DOM here: every function returns text or data.
import { languageOf, lexLines } from "./syntax-core.js";
import { VSCODE_SYNTAX } from "./vscode-syntax-core.js";
import { shortAge, heat, NOT_COMMITTED, blameHover } from "./blame-core.js";

// A file longer than this is shown without colours: lexing it on every key would stall typing.
export const MAX_HIGHLIGHT_CHARS = 300000;
const LINE_HEIGHT = 20;

/** @param {unknown} text */
export const escapeHtml = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const wrap = (/** @type {string} */ text, /** @type {string[]} */ classes) => {
  const html = escapeHtml(text);
  return classes.length ? `<span class="${classes.join(" ")}">${html}</span>` : html;
};

// The colour of each token kind, as CSS custom properties (`--tok-keyword: #569cd6;`), for the web theme background.
/** @param {string} [background] */
export function tokenColorCss(background = "#1f1f1f") {
  const colors = /** @type {Record<string, Record<string, string>>} */ (VSCODE_SYNTAX)[background.toLowerCase()] ?? VSCODE_SYNTAX["#1f1f1f"] ?? VSCODE_SYNTAX["#1e1e1e"];
  return Object.entries(colors).map(([kind, color]) => `--tok-${kind}: ${color};`).join(" ");
}

// The text as highlighted HTML, one source line per output line, joined by "\n" (for a white-space: pre element).
// `marks` ([{ start, end, current }], UTF-16 offsets) paint find matches. A trailing "\n" keeps the last empty line scrollable.
/** @param {string} text @param {string} path @param {{ start: number, end: number, current?: boolean }[]} [marks] */
export function highlightHtml(text, path, marks = []) {
  const lines = text.split("\n");
  const lang = text.length > MAX_HIGHLIGHT_CHARS ? "txt" : languageOf(path) ?? "txt";
  const lexed = lexLines(lines, lang);
  const out = [];
  let base = 0;
  let markIndex = 0;
  for (let row = 0; row < lines.length; row++) {
    const lineEnd = base + lines[row].length;
    while (markIndex < marks.length && marks[markIndex].end <= base) {
      markIndex++;
    }
    const here = [];
    for (let i = markIndex; i < marks.length && marks[i].start < lineEnd; i++) {
      here.push(marks[i]);
    }
    let html = "";
    let at = base;
    for (const run of lexed[row]) {
      const kind = run.kind && /^[A-Za-z]+$/.test(run.kind) ? [`tok-${run.kind}`] : [];
      const runEnd = at + run.text.length;
      let cut = at;
      for (const mark of here) {
        if (mark.end <= cut || mark.start >= runEnd) {
          continue;
        }
        const from = Math.max(mark.start, cut);
        const to = Math.min(mark.end, runEnd);
        if (from > cut) {
          html += wrap(run.text.slice(cut - at, from - at), kind);
        }
        html += wrap(run.text.slice(from - at, to - at), [...kind, mark.current ? "find-current" : "find-match"]);
        cut = to;
      }
      if (cut < runEnd) {
        html += wrap(run.text.slice(cut - at), kind);
      }
      at = runEnd;
    }
    out.push(html);
    base = lineEnd + 1;
  }
  return `${out.join("\n")}\n`;
}

// Zero-based line of a text offset.
/** @param {string} text @param {number} offset */
export function lineOfOffset(text, offset) {
  let line = 0;
  for (let at = text.indexOf("\n"); at !== -1 && at < offset; at = text.indexOf("\n", at + 1)) {
    line++;
  }
  return line;
}

// The scrollTop that puts `offset` near the middle of a viewport of `height` px.
/** @param {string} text @param {number} offset @param {number} height */
export const scrollTopForOffset = (text, offset, height) => Math.max(0, lineOfOffset(text, offset) * LINE_HEIGHT - Math.floor(height / 2));

// "3 of 12", "No results" or "" for the find bar.
/** @param {number} count @param {number} active @param {string} query @param {string | null} [error] */
export function findStatus(count, active, query, error = null) {
  if (error) {
    return "Invalid pattern";
  }
  if (!query) {
    return "";
  }
  return count ? `${active + 1} of ${count}` : "No results";
}

// One row per file line for the blame column: { text, title, heat (0..1) }. A line past the blame result is empty.
/** @param {{ line: number, sha: string, author: string, time: number, summary: string }[]} entries @param {number} lineCount @param {number} [now] */
export function blameRows(entries, lineCount, now = Date.now()) {
  const heats = heat(entries);
  const byLine = new Map(entries.map((entry, index) => [entry.line, { entry, heat: heats[index] }]));
  return Array.from({ length: lineCount }, (_, index) => {
    const found = byLine.get(index + 1);
    if (!found) {
      return { text: "", title: "", heat: 0 };
    }
    const { entry } = found;
    const text = NOT_COMMITTED.test(entry.sha) ? "You · now" : `${entry.author} · ${shortAge(entry.time, now)}`;
    return { text, title: blameHover(entry), heat: found.heat };
  });
}

// ---- Markdown preview ----
// Every piece of source text is escaped before it reaches the HTML, and a link keeps only an http(s) or mailto target.

/** @param {string} url */
export function safeUrl(url) {
  const trimmed = url.trim();
  return /^(?:https?:\/\/|mailto:)/i.test(trimmed) ? trimmed : null;
}

/** @param {string} source */
function inlineHtml(source) {
  const stash = /** @type {string[]} */ ([]);
  const keep = (/** @type {string} */ html) => `\uE000${stash.push(html) - 1}\uE000`;
  let text = source.replace(/`([^`]+)`/g, (_, code) => keep(`<code>${escapeHtml(code)}</code>`));
  text = text.replace(/!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (match, label, url) => {
    const target = safeUrl(url);
    if (match.startsWith("!") || !target) {
      return keep(escapeHtml(label || url));
    }
    return keep(`<a href="${escapeHtml(target)}" target="_blank" rel="noopener noreferrer">${inlineHtml(label)}</a>`);
  });
  text = escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<strong>${a ?? b}</strong>`)
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\*)|(^|[^_\w])_([^_\s][^_]*)_(?!\w)/g, (_, p1, a, p2, b) => `${p1 ?? p2}<em>${a ?? b}</em>`)
    .replace(/~~([^~]+)~~/g, "<del>$1</del>");
  return text.replace(/\uE000(\d+)\uE000/g, (_, index) => stash[Number(index)]);
}

const FENCE = /^ {0,3}(```|~~~)\s*([\w+-]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/** @param {string} line */
const startsBlock = (line) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || /^\s*>/.test(line) || LIST_ITEM.test(line);

/** @param {string} line */
const tableCells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());

/** @param {string} markdown @returns {string} */
export function renderMarkdown(markdown) {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const html = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body = [];
      for (i++; i < lines.length && !lines[i].trimStart().startsWith(fence[1]); i++) {
        body.push(lines[i]);
      }
      i++;
      html.push(`<pre class="md-code"><code>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      html.push(`<h${heading[1].length}>${inlineHtml(heading[2])}</h${heading[1].length}>`);
      i++;
      continue;
    }
    if (RULE.test(line)) {
      html.push("<hr>");
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) {
        body.push(lines[i].replace(/^\s*>\s?/, ""));
      }
      html.push(`<blockquote>${renderMarkdown(body.join("\n"))}</blockquote>`);
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const head = tableCells(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) {
        rows.push(tableCells(lines[i]));
      }
      const row = (/** @type {string[]} */ cells, /** @type {string} */ tag) => `<tr>${cells.map((cell) => `<${tag}>${inlineHtml(cell)}</${tag}>`).join("")}</tr>`;
      html.push(`<table><thead>${row(head, "th")}</thead><tbody>${rows.map((cells) => row(cells, "td")).join("")}</tbody></table>`);
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      const ordered = /\d/.test(item[2]);
      const items = /** @type {string[]} */ ([]);
      for (; i < lines.length; i++) {
        const next = LIST_ITEM.exec(lines[i]);
        if (next && /\d/.test(next[2]) === ordered && next[1].length <= item[1].length + 1) {
          items.push(next[3]);
        } else if (next) {
          // A deeper item belongs to the item above it.
          items[items.length - 1] = `${items[items.length - 1]}\n${lines[i].slice(Math.min(next[1].length, item[1].length + 2))}`;
        } else if (lines[i].trim() && /^\s+\S/.test(lines[i]) && items.length) {
          items[items.length - 1] += `\n${lines[i].trim()}`;
        } else {
          break;
        }
      }
      const tag = ordered ? "ol" : "ul";
      html.push(`<${tag}>${items.map((text) => `<li>${renderListItem(text)}</li>`).join("")}</${tag}>`);
      continue;
    }
    const paragraph = [line];
    for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines[i]); i++) {
      paragraph.push(lines[i]);
    }
    html.push(`<p>${paragraph.map(inlineHtml).join("<br>")}</p>`);
  }
  return html.join("\n");
}

// An item's first line is inline text. Lines after it (a nested list) are rendered as blocks.
/** @param {string} text */
function renderListItem(text) {
  const [first, ...rest] = text.split("\n");
  const task = /^\[([ xX])\]\s+(.*)$/.exec(first);
  const head = task ? `<input type="checkbox" disabled${task[1] === " " ? "" : " checked"}> ${inlineHtml(task[2])}` : inlineHtml(first);
  return rest.length ? `${head}${renderMarkdown(rest.join("\n"))}` : head;
}

/** @param {unknown} path */
export const isMarkdownPath = (path) => /\.(?:md|markdown|mdx)$/i.test(String(path ?? ""));
