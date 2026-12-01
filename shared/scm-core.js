// Source Control decisions as plain data: what the Commit button does, what Discard touches, one
// diff hunk as a patch git can apply.

const STAT_BLOCK_COUNT = 5;
const SUBJECT_SOFT_LIMIT = 50;
const SUBJECT_HARD_LIMIT = 72;
const PATCH_HEADER = /^(diff --git |index |--- |\+\+\+ |old mode |new mode )/;
const INVALID_BRANCH = /\.\.|[~^:?*[\\]|@\{|\/\/|\/$|^\/|\.lock$|\.$|^-/;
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
