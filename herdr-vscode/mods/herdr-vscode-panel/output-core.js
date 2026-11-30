// Output panel channels read from the herdr-vscode log (pure, no herdr imports).

export const OUTPUT_CHANNELS = [["git", "Git"], ["all", "Log (herdr-vscode)"]];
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
