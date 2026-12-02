// Source Control decisions as plain data: what the Commit button does, what Discard touches, one
// diff hunk as a patch git can apply.

const STAT_BLOCK_COUNT = 5;
const SUBJECT_SOFT_LIMIT = 50;
const SUBJECT_HARD_LIMIT = 72;
const PATCH_HEADER = /^(diff --git |index |--- |\+\+\+ |old mode |new mode )/;
// oxlint-disable-next-line no-control-regex -- git branch names reject ASCII control characters.
const INVALID_BRANCH = /\.\.|[~^:?*[\\\x00-\x1f\x7f]|@\{|\/\/|\/$|^\/|\.lock(?:\/|$)|(?:^|\/)\.|\.$|^-|^@$/;
const NEED_MESSAGE = "Type a message first";
const COMMIT_SHA = /^[0-9a-f]{4,40}$/i;
const GLOB_SPECIAL = /[\\*?[\]]/g;
const CONFLICT_MARKER = /^(<{7}|>{7})(?: |$)/m;

/**
 * @param {number} count
 * @param {string} word
 */
const plural = (count, word) => `${word}${count === 1 ? "" : "s"}`;

// The big button under the message box, VS Code's way: Commit, or Commit All when nothing is
// staged, or, with nothing to commit, Sync Changes / Publish Branch.
// state = { amend, staged, unstaged, conflicts, merging, ahead, behind, upstream, branch, head, message, busy }
/**
 * @param {{ amend?: boolean, staged?: number, unstaged?: number, conflicts?: number, merging?: boolean, ahead?: number, behind?: number, upstream?: string | null, branch?: string | null, head?: string | null, message?: string | null, busy?: boolean }} state
 */
export function primaryAction(state) {
  const hasMessage = Boolean(String(state.message ?? "").trim());
  if (state.conflicts) {
    return { kind: "commit", label: "Commit", enabled: false, tip: "Resolve the merge conflicts first, then Mark Resolved" };
  }
  if (state.merging && !state.amend && !state.staged && !state.unstaged) {
    return { kind: "commit", label: "Commit", enabled: hasMessage && !state.busy, tip: hasMessage ? "Commit the merge" : NEED_MESSAGE };
  }
  if (state.amend) {
    return { kind: "amend", label: "Amend Commit", enabled: Boolean(state.head && hasMessage && !state.busy), tip: "Rewrite the latest commit with the staged changes and this message" };
  }
  if (state.staged) {
    const tip = hasMessage ? `Commit ${state.staged} staged ${plural(state.staged, "file")}` : NEED_MESSAGE;
    return { kind: "commit", label: "Commit", enabled: hasMessage && !state.busy, tip };
  }
  if (state.unstaged) {
    const tip = hasMessage ? `Stage all ${state.unstaged} ${plural(state.unstaged, "change")}, then commit` : NEED_MESSAGE;
    return { kind: "commitAll", label: "Commit All", enabled: hasMessage && !state.busy, tip };
  }
  if (state.branch && state.head && !state.upstream) {
    return { kind: "publish", label: "Publish Branch", enabled: !state.busy, tip: `Push ${state.branch} to origin and track it` };
  }
  if (state.upstream && (state.ahead || state.behind)) {
    const tip = `Pull ${state.behind} and push ${state.ahead} with ${state.upstream}`;
    return { kind: "sync", label: "Sync Changes", enabled: !state.busy, tip, ahead: state.ahead, behind: state.behind };
  }
  return { kind: "commit", label: "Commit", enabled: false, tip: "Nothing to commit" };
}

// Discard for rows of Changes: tracked files go back to the index's copy (`git restore
// --worktree`), new files go to the Trash. Conflicted files are left alone.
/** @param {{ conflict?: boolean, untracked?: boolean, unstaged?: boolean, path: string }[] | null | undefined} files */
export function discardPlan(files) {
  const candidates = (files ?? []).filter((file) => !file.conflict);
  return {
    restore: candidates.filter((file) => !file.untracked && file.unstaged).map((file) => file.path),
    trash: candidates.filter((file) => file.untracked).map((file) => file.path),
  };
}

/** @param {unknown} path */
function ignoreLiteral(path) {
  return String(path ?? "").replace(/([\\*?[\]# !])/g, "\\$1");
}

/**
 * @param {unknown} path
 * @param {boolean} [directory]
 */
export function gitIgnorePattern(path, directory = false) {
  const relative = String(path ?? "").replace(/^\/+|\/+$/g, "");
  return `/${ignoreLiteral(relative)}${directory ? "/" : ""}`;
}

/**
 * @param {unknown} text
 * @param {unknown} path
 * @param {boolean} [directory]
 */
export function addGitIgnore(text, path, directory = false) {
  const current = String(text ?? "");
  const pattern = gitIgnorePattern(path, directory);
  const lines = current.split(/\r?\n/);
  if (!pattern || lines.includes(pattern)) {
    return current;
  }
  const newline = current.includes("\r\n") ? "\r\n" : "\n";
  const separator = !current || current.endsWith("\n") ? "" : newline;
  return `${current}${separator}${pattern}${newline}`;
}

// `git diff` output lines -> the header (diff --git, index, ---, +++) and its hunks.
/** @param {string[] | null | undefined} lines */
export function splitHunks(lines) {
  /** @type {string[]} */
  const head = [];
  /** @type {string[][]} */
  const hunks = [];
  for (const line of lines ?? []) {
    if (line.startsWith("@@")) {
      hunks.push([line]);
    } else if (hunks.length) {
      hunks[hunks.length - 1].push(line);
    } else {
      head.push(line);
    }
  }
  return { head, hunks };
}

// One hunk as a patch for `git apply --cached` (add --reverse to unstage a staged hunk).
/**
 * @param {string[]} head
 * @param {string[]} hunk
 */
export function hunkPatch(head, hunk) {
  const keep = head.filter((line) => PATCH_HEADER.test(line));
  return `${[...keep, ...hunk].join("\n")}\n`;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;
const NO_NEWLINE = "\\";

// A diff row's key for line selection: "-<old line>" for a removed line, "+<new line>" for an added
// one, null for context. diffRows() rows and parsed hunk lines give the same keys.
/** @param {{kind?: string, old?: number, next?: number} | null | undefined} row */
export function lineKey(row) {
  if (row?.kind === "-" && row.old !== undefined) {
    return `-${row.old}`;
  }
  if (row?.kind === "+" && row.next !== undefined) {
    return `+${row.next}`;
  }
  return null;
}

/** @param {number} start @param {number} count */
const lineBefore = (start, count) => (count ? start - 1 : start);

/** @param {number} before @param {number} count */
const startAfter = (before, count) => (count ? before + 1 : before);

// One hunk cut down to the selected lines. keepOld: the old side stays as it is (stage: `git apply
// --cached`); else the new side stays (unstage or discard: `git apply --reverse`). An unselected
// line of the other side is dropped, an unselected line of the kept side becomes context.
/** @param {string[]} hunk @param {Set<string>} selected @param {boolean} keepOld */
function cutHunk(hunk, selected, keepOld) {
  const match = HUNK_HEADER.exec(hunk[0] ?? "");
  if (!match) {
    return null;
  }
  let oldLine = Number(match[1]);
  let newLine = Number(match[3]);
  /** @type {string[]} */
  const body = [];
  let picked = false;
  let kept = false;
  for (const line of hunk.slice(1)) {
    const mark = line[0];
    if (mark === NO_NEWLINE) {
      if (kept) {
        body.push(line);
      }
      continue;
    }
    const key = mark === "-" ? `-${oldLine}` : `+${newLine}`;
    if (mark === "-") {
      oldLine += 1;
    } else if (mark === "+") {
      newLine += 1;
    } else {
      oldLine += 1;
      newLine += 1;
    }
    const chosen = mark !== " " && selected.has(key);
    picked ||= chosen;
    const ownSide = keepOld ? "-" : "+";
    kept = mark === " " || chosen || mark === ownSide;
    if (kept) {
      body.push(mark === " " || chosen ? line : ` ${line.slice(1)}`);
    }
  }
  return picked ? { match, body } : null;
}

// A side ending without a newline ("\ No newline at end of file") must be that side's last line.
/** @param {string[]} body */
function endsCleanly(body) {
  const closed = { old: false, new: false };
  let last = "";
  for (const line of body) {
    if (line[0] === NO_NEWLINE) {
      closed.old ||= last !== "+";
      closed.new ||= last !== "-";
      continue;
    }
    last = line[0];
    if ((last !== "+" && closed.old) || (last !== "-" && closed.new)) {
      return false;
    }
  }
  return true;
}

// The selected lines (lineKey() keys) of the hunks as a patch, VS Code's Stage / Unstage / Revert
// Selected Ranges. reverse false: for `git apply --cached` on an unstaged diff (stage). reverse
// true: for `git apply [--cached] --reverse` (unstage a staged diff, or discard from the working
// tree). Hunks without a selected line are left out; null when no line is selected. Throws when
// the cut would split a line that has no newline at the end of the file.
/**
 * @param {string[]} head
 * @param {string[][]} hunks
 * @param {Iterable<string>} keys
 * @param {boolean} [reverse]
 * @returns {string | null}
 */
export function linesPatch(head, hunks, keys, reverse = false) {
  const selected = new Set(keys);
  const keepOld = !reverse;
  /** @type {string[]} */
  const out = [];
  let shift = 0;
  for (const hunk of hunks) {
    const cut = cutHunk(hunk, selected, keepOld);
    if (!cut) {
      continue;
    }
    if (!endsCleanly(cut.body)) {
      throw new Error("Select the last lines of the file together: one of them has no newline at the end");
    }
    const oldCount = cut.body.filter((line) => line[0] === " " || line[0] === "-").length;
    const newCount = cut.body.filter((line) => line[0] === " " || line[0] === "+").length;
    const [, oldStart, oldWas = "1", newStart, newWas = "1", tail] = cut.match;
    // The kept side keeps its numbers; the other side follows it, shifted by the hunks before.
    const before = keepOld ? lineBefore(Number(oldStart), Number(oldWas)) : lineBefore(Number(newStart), Number(newWas));
    const oldAt = keepOld ? Number(oldStart) : startAfter(before - shift, oldCount);
    const newAt = keepOld ? startAfter(before + shift, newCount) : Number(newStart);
    shift += newCount - oldCount;
    out.push(`@@ -${oldAt},${oldCount} +${newAt},${newCount} @@${tail}`, ...cut.body);
  }
  return out.length ? hunkPatch(head, out) : null;
}

// The line keys of one diff row: a unified row, or a side-by-side pair (both sides).
/** @param {any} row @returns {string[]} */
export function rowLineKeys(row) {
  const keys = row?.kind === "pair" ? [lineKey(row.left), lineKey(row.right)] : [lineKey(row)];
  return /** @type {string[]} */ (keys.filter(Boolean));
}

// A click on diff row `index`: without shift it picks the row's lines, or drops them when all are
// picked. With shift and an earlier click (`anchor`), it picks every changed line from there to
// here. Returns the new set; rows without changed lines change nothing.
/**
 * @param {Set<string>} picked
 * @param {any[]} items
 * @param {number} index
 * @param {number | null} anchor
 * @param {boolean} shift
 */
export function pickLines(picked, items, index, anchor, shift) {
  const next = new Set(picked);
  const own = rowLineKeys(items[index]);
  if (shift && anchor !== null && items[anchor]) {
    const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
    for (const row of items.slice(from, to + 1)) {
      rowLineKeys(row).forEach((key) => next.add(key));
    }
    return next;
  }
  const all = own.length > 0 && own.every((key) => next.has(key));
  own.forEach((key) => (all ? next.delete(key) : next.add(key)));
  return next;
}

// "Maya Chen" -> "MC", "leo" -> "LE".
/** @param {unknown} name */
export function initials(name) {
  const words = String(name ?? "").replace(/[<(].*$/, "").trim().split(/[\s._-]+/).filter(Boolean);
  if (!words.length) {
    return "?";
  }
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/**
 * @param {number} add
 * @param {number} del
 * @param {number} filled
 * @param {number} total
 */
function plusBlocks(add, del, filled, total) {
  const rounded = Math.round((filled * add) / total);
  const plus = add && !rounded ? 1 : rounded;
  return del && plus === filled ? Math.max(add ? 1 : 0, filled - 1) : plus;
}

// GitHub's five little blocks for +add -del: ["+", "+", "-", " ", " "].
/**
 * @param {number | null | undefined} add
 * @param {number | null | undefined} del
 * @param {number} [n]
 */
export function statBlocks(add, del, n = STAT_BLOCK_COUNT) {
  const total = (add ?? 0) + (del ?? 0);
  if (!total) {
    return Array(n).fill(" ");
  }
  const filled = Math.min(n, Math.max(add && del ? 2 : 1, Math.ceil(Math.log2(total + 1) / 2)));
  const plus = plusBlocks(add, del, filled, total);
  return [...Array(plus).fill("+"), ...Array(filled - plus).fill("-"), ...Array(n - filled).fill(" ")];
}

/** @param {number} length */
function subjectLevel(length) {
  if (length > SUBJECT_HARD_LIMIT) {
    return "over";
  }
  return length > SUBJECT_SOFT_LIMIT ? "long" : "ok";
}

// The subject line's length against the usual 50 / 72 limits.
/** @param {unknown} message */
export function subjectInfo(message) {
  const len = String(message ?? "").split("\n")[0].trim().length;
  return { len, level: subjectLevel(len) };
}

// S-G11: VS Code's git.inputValidation for the body. Line 2 must be blank, and body lines over 72
// characters wrap badly in `git log`. Lines are 1-based like the editor.
/** @param {string} message @returns {{ blankMissing: boolean, long: { line: number, len: number }[] }} */
export function bodyInfo(message) {
  const lines = String(message ?? "").split("\n");
  const blankMissing = lines.length > 1 && lines[1].trim() !== "";
  const long = [];
  for (let index = 1; index < lines.length; index++) {
    const len = lines[index].trimEnd().length;
    if (len > SUBJECT_HARD_LIMIT) {
      long.push({ line: index + 1, len });
    }
  }
  return { blankMissing, long };
}

/**
 * Commit box Enter key: plain Enter commits, Alt, Ctrl or Shift + Enter adds a newline.
 * @param {{ key?: string, modifiers?: { platform?: boolean, control?: boolean, shift?: boolean, alt?: boolean } }} event
 * @returns {"commit" | "newline" | null}
 */
export function commitKeyAction(event) {
  if (event.key !== "enter") {
    return null;
  }
  const mods = event.modifiers ?? {};
  if (mods.alt || mods.control || mods.shift) {
    return "newline";
  }
  return mods.platform ? null : "commit";
}

/** A plain Enter in the textarea inserts one "\n". Returns the value without it, or null when `next` is not `prev` plus one "\n". @param {string} prev @param {string} next */
export function enterNewlineUndone(prev, next) {
  if (next.length !== prev.length + 1) {
    return null;
  }
  let i = 0;
  while (i < prev.length && prev[i] === next[i]) {
    i++;
  }
  return next[i] === "\n" && next.slice(0, i) + next.slice(i + 1) === prev ? prev : null;
}

/** Split diff divider: pointer x inside the body to a left-side share, clamped. @param {number} localX @param {number} width @param {number} [min] @param {number} [max] */
export function ratioFromPointer(localX, width, min = 0.15, max = 0.85) {
  if (!(width > 0) || !Number.isFinite(localX)) {
    return null;
  }
  return Math.min(max, Math.max(min, localX / width));
}

/** S-G11: one warning line for the commit box, or null. @param {string} message */
export function bodyWarning(message) {
  const { blankMissing, long } = bodyInfo(message);
  const parts = [];
  if (blankMissing) {
    parts.push("Leave line 2 empty");
  }
  if (long.length === 1) {
    parts.push(`Line ${long[0].line} has ${long[0].len} characters (limit ${SUBJECT_HARD_LIMIT})`);
  } else if (long.length > 1) {
    parts.push(`Lines ${long.map((item) => item.line).join(", ")} are over ${SUBJECT_HARD_LIMIT} characters`);
  }
  return parts.length ? parts.join(" · ") : null;
}

// SC-16: VS Code's Repositories section. roots = workspace roots, git = shared("herdr-vscode.git").
/**
 * @param {{ name: string, path: string, on?: string|null }[]} roots
 * @param {Record<string, { branch?: string, ahead?: number, behind?: number, changed?: number, conflicts?: number, error?: string }>} git
 * @param {string|null|undefined} current
 */
export function repoRows(roots, git, current) {
  return (roots ?? []).map((root) => {
    const status = git?.[root.path] ?? {};
    return {
      name: root.name,
      path: root.path,
      on: root.on ?? null,
      active: root.path === current,
      error: status.error ?? null,
      branch: status.branch ?? "",
      ahead: status.ahead ?? 0,
      behind: status.behind ?? 0,
      changed: status.changed ?? 0,
      conflicts: status.conflicts ?? 0,
    };
  });
}

// A web link to a commit for GitHub / GitLab remotes, else null. remote = parseRemote(url) with
// its host already resolved from an SSH alias.
/**
 * @param {{ host?: string, path?: string } | null | undefined} remote
 * @param {string | null | undefined} sha
 */
export function commitUrl(remote, sha) {
  if (!remote?.host || !sha) {
    return null;
  }
  const host = remote.host;
  if (/github/i.test(host)) {
    return `https://${host}/${remote.path}/commit/${sha}`;
  }
  if (/gitlab/i.test(host)) {
    return `https://${host}/${remote.path}/-/commit/${sha}`;
  }
  return null;
}

// The web page of a repo: remote = parseRemote(url) with its host already resolved from an SSH
// alias. Any host gets https://<host>/<path>; null when there is no remote.
/** @param {{ host?: string, path?: string } | null | undefined} remote */
export function repoWebUrl(remote) {
  if (!remote?.host || !remote.path) {
    return null;
  }
  return `https://${remote.host}/${remote.path}`;
}

// The real host in `ssh -G <alias>` output (Host entries in ~/.ssh/config), or null.
/** @param {unknown} output */
export function sshHostname(output) {
  return /^hostname\s+(\S+)/m.exec(String(output ?? ""))?.[1] ?? null;
}

// A branch name git would accept (the common rules of `git check-ref-format --branch`).
/** @param {unknown} name */
export function badBranchName(name) {
  const text = String(name ?? "");
  if (!text.trim()) {
    return "Type a name";
  }
  if (/\s/.test(text)) {
    return "No spaces";
  }
  return INVALID_BRANCH.test(text) ? "Not a valid branch name" : null;
}

// The `git log` arguments that follow the format for a commit search, or null when a "sha"
// query is not hex. Typed text never reaches git as an option or as pathspec glob syntax.
/**
 * @param {"message" | "author" | "file" | "sha"} mode
 * @param {string} query
 * @param {number} limit
 * @returns {string[] | null}
 */
export function commitSearchArgs(mode, query, limit) {
  if (mode === "sha") {
    return COMMIT_SHA.test(query) ? ["-n", "1", query] : null;
  }
  const all = ["-n", String(limit), "--all"];
  if (mode === "message") {
    return [...all, "-i", `--grep=${query}`];
  }
  if (mode === "author") {
    return [...all, "-i", `--author=${query}`];
  }
  return [...all, "--", `:(glob,icase)**/*${query.replace(GLOB_SPECIAL, "\\$&")}*`];
}

// A file still holding `<<<<<<<` or `>>>>>>>` lines from a merge.
/** @param {unknown} text */
export function hasConflictMarkers(text) {
  return CONFLICT_MARKER.test(String(text ?? ""));
}
