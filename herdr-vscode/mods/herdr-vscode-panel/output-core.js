// Output panel channels read from the herdr-vscode log (pure, no herdr imports).

export const OUTPUT_CHANNELS = [["git", "Git"], ["all", "Log (herdr-vscode)"], ["web", "Web server"]];
export const OUTPUT_PATHS = Object.freeze({
  git: "Library/Logs/herdr-vscode/herdr-vscode.log",
  all: "Library/Logs/herdr-vscode/herdr-vscode.log",
  web: "Library/Logs/herdr-vscode-web.log",
});
/** @param {keyof typeof OUTPUT_PATHS | string} channel */
export const outputPath = (channel) => OUTPUT_PATHS[/** @type {keyof typeof OUTPUT_PATHS} */ (channel)] ?? OUTPUT_PATHS.all;
export const OUTPUT_MAX_LINES = 500;

/** A log line belongs to the Git channel when it ran git or gh. @param {string} line */
export function isGitLine(line) {
  return /\]\s.*(?:^|[\s:])(?:git|gh)\s/.test(line) || /\[herdr-vscode-(?:changes|graph)\]/.test(line);
}

/**
 * The last lines of one channel, oldest first.
 * @param {string} text the log file
 * @param {string} channel "git" or "all"
 * @param {number} [max]
 * @returns {string[]}
 */
export function channelLines(text, channel, max = OUTPUT_MAX_LINES) {
  const lines = String(text ?? "").split("\n").filter(Boolean);
  const picked = channel === "git" ? lines.filter(isGitLine) : lines;
  return picked.slice(-max);
}

/**
 * The child index that Following scrolls to: the newest line, which is the last child of the rows.
 * ScrollHandle.scroll_to_item takes a child index, not Infinity.
 * @param {number} lineCount
 */
export const followIndex = (lineCount) => Math.max(0, lineCount - 1);

/**
 * Follow mode moves the view to the newest line only when the shown log changed (a new channel, a new last line
 * or a new line count). A render caused by the mouse wheel does not change it, so scrolling up is not undone.
 * @param {string} channel @param {string[]} lines
 */
export const followKey = (channel, lines) => `${channel}|${lines.length}|${lines.at(-1) ?? ""}`;

/** A repo changed (bump) after the Output log was last read: read the log again now. @param {number} changedAt @param {number} readAt */
export const outputRefreshDue = (changedAt, readAt) => changedAt > readAt;

/** @param {string[]} lines @param {string|null|undefined} clearedAfter */
export function linesAfterClear(lines, clearedAfter) {
  if (!clearedAfter) {
    return lines;
  }
  const index = lines.lastIndexOf(clearedAfter);
  return index >= 0 ? lines.slice(index + 1) : lines;
}
