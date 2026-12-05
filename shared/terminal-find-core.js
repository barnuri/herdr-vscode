// Find in Terminal (TM-09) over `terminalRows`: rows are joined along soft wraps into logical
// lines, matched as text, and every match maps back to inclusive terminal cells for
// `terminal.select`. A wide grapheme occupies two columns and its spacer cell is omitted from the
// rows, so columns are counted from each cell's `wide` flag, not from the cell index.

export const ROWS_PER_READ = 128;
export const MAX_ROWS = 20000;

/**
 * @typedef {{ text: string, wide?: boolean }} FindCell
 * @typedef {{ cells: FindCell[], wrapped?: boolean }} FindRow
 * @typedef {{ row: number, col: number }} FindPos
 * @typedef {{ text: string, at: FindPos[] }} FindLine
 * @typedef {{ start: FindPos, end: FindPos }} FindMatch
 */

/** Joins rows along soft wraps. `at[i]` is the cell where UTF-16 index i of `text` starts.
 * @param {FindRow[]} rows @param {number} [firstRow] row number of rows[0]
 * @returns {FindLine[]} */
export function logicalLines(rows, firstRow = 0) {
  /** @type {FindLine[]} */
  const lines = [];
  /** @type {FindLine | null} */
  let line = null;
  rows.forEach((row, index) => {
    line ??= { text: "", at: [] };
    const cells = row.cells ?? [];
    // A row that does not wrap drops its trailing empty cells; a wrapping row keeps them as spaces.
    let end = cells.length;
    if (!row.wrapped) {
      while (end > 0 && !cells[end - 1].text) {
        end -= 1;
      }
    }
    let col = 0;
    for (let i = 0; i < end; i += 1) {
      const text = cells[i].text || " ";
      for (let unit = 0; unit < text.length; unit += 1) {
        line.at.push({ row: firstRow + index, col });
      }
      line.text += text;
      col += cells[i].wide ? 2 : 1;
    }
    if (!row.wrapped) {
      lines.push(line);
      line = null;
    }
  });
  if (line) {
    lines.push(line);
  }
  return lines;
}

/** @param {string} query @param {{ caseSensitive?: boolean, regex?: boolean, wholeWord?: boolean }} [options] @returns {RegExp | null} */
export function findPattern(query, options = {}) {
  if (!query) {
    return null;
  }
  let source = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (options.wholeWord) {
    source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  }
  try {
    return new RegExp(source, options.caseSensitive ? "gu" : "giu");
  } catch {
    return null;
  }
}

/** The inclusive last cell of the grapheme that starts at `pos`.
 * @param {FindCell | undefined} cell @param {FindPos} pos @returns {FindPos} */
function lastCol(cell, pos) {
  return cell?.wide ? { row: pos.row, col: pos.col + 1 } : pos;
}

/** @param {FindRow[]} rows @param {string} query @param {{ caseSensitive?: boolean, regex?: boolean, wholeWord?: boolean }} [options] @param {number} [firstRow]
 * @returns {FindMatch[]} matches in reading order; endpoints are inclusive cells */
export function findMatches(rows, query, options = {}, firstRow = 0) {
  const pattern = findPattern(query, options);
  if (!pattern) {
    return [];
  }
  /** @type {Map<number, FindCell[]>} */
  const cellsByRow = new Map(rows.map((row, index) => [firstRow + index, row.cells ?? []]));
  /** @param {FindPos} pos */
  const wideAt = (pos) => {
    let col = 0;
    for (const cell of cellsByRow.get(pos.row) ?? []) {
      if (col === pos.col) {
        return cell;
      }
      col += cell.wide ? 2 : 1;
    }
    return undefined;
  };
  /** @type {FindMatch[]} */
  const matches = [];
  for (const line of logicalLines(rows, firstRow)) {
    pattern.lastIndex = 0;
    for (let found = pattern.exec(line.text); found; found = pattern.exec(line.text)) {
      if (found[0] === "") {
        pattern.lastIndex += 1;
        continue;
      }
      const start = line.at[found.index];
      const last = line.at[found.index + found[0].length - 1];
      matches.push({ start, end: lastCol(wideAt(last), last) });
    }
  }
  return matches;
}

/** Reads the newest `max` rows (the oldest history may be dropped), `ROWS_PER_READ` at a time.
 * @param {(from: number, count: number) => { total: number, rows: FindRow[] } | null} read
 * @param {number} [max] @returns {{ rows: FindRow[], firstRow: number } | null} */
export function readAllRows(read, max = MAX_ROWS) {
  const head = read(0, 1);
  if (!head) {
    return null;
  }
  const firstRow = Math.max(0, head.total - max);
  /** @type {FindRow[]} */
  const rows = [];
  for (let from = firstRow; from < head.total; from += ROWS_PER_READ) {
    const chunk = read(from, Math.min(ROWS_PER_READ, head.total - from));
    if (!chunk) {
      return null;
    }
    rows.push(...chunk.rows);
    if (!chunk.rows.length) {
      break;
    }
  }
  return { rows, firstRow };
}

/** The next index in reading order, wrapping around. -1 means no current match.
 * @param {number} count @param {number} current @param {1 | -1} direction */
export function stepIndex(count, current, direction) {
  if (!count) {
    return -1;
  }
  if (current < 0) {
    return direction > 0 ? 0 : count - 1;
  }
  return (current + direction + count) % count;
}

/** @param {string} address @param {FindMatch} match */
export function selectMatchCommand(address, match) {
  return { name: "terminal.select", args: { terminal: address, at: match.start, to: match.end, mode: "cell" } };
}
