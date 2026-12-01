// Pure helpers for branch, merge, worktree and pull request commands (no herdr imports).
import { ghKind } from "./ci-core.js";

export const PR_FIELDS = "number,title,headRefName,baseRefName,author,isDraft,url,updatedAt,reviewDecision";
const PR_LIMIT = 50;

/** @param {{ state?: string, mine?: boolean }} [options] @returns {string[]} */
export function prListArgs({ state = "open", mine = false } = {}) {
  const args = ["pr", "list", "--state", state, "--limit", String(PR_LIMIT), "--json", PR_FIELDS];
  if (mine) {
    args.push("--author", "@me");
  }
  return args;
}

/**
 * `gh pr list --json ...` output to plain rows. Bad JSON gives [].
 * @param {string} stdout
 * @returns {{ number: number, title: string, head: string, base: string, author: string, draft: boolean, url: string, updatedAt: string, review: string }[]}
 */
export function parsePrList(stdout) {
  let rows;
  try {
    rows = JSON.parse(stdout || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) {
    return [];
  }
  return rows.filter((row) => row && Number.isInteger(row.number)).map((row) => ({
    number: row.number,
    title: String(row.title ?? ""),
    head: String(row.headRefName ?? ""),
    base: String(row.baseRefName ?? ""),
    author: String(row.author?.login ?? ""),
    draft: Boolean(row.isDraft),
    url: String(row.url ?? ""),
    updatedAt: String(row.updatedAt ?? ""),
    review: String(row.reviewDecision ?? ""),
  }));
}

/**
 * `git worktree list --porcelain` to rows. The first row is the main worktree.
 * @param {string} stdout
 * @returns {{ path: string, head: string, branch: string|null, detached: boolean, bare: boolean, locked: boolean, prunable: boolean, main: boolean }[]}
 */
export function parseWorktreeList(stdout) {
  const out = [];
  for (const block of String(stdout ?? "").split(/\n\s*\n/)) {
    const lines = block.split("\n").filter(Boolean);
    const first = lines[0];
    if (!first?.startsWith("worktree ")) {
      continue;
    }
    /** @type {{ path: string, head: string, branch: string|null, detached: boolean, bare: boolean, locked: boolean, prunable: boolean, main: boolean }} */
    const row = { path: first.slice("worktree ".length), head: "", branch: null, detached: false, bare: false, locked: false, prunable: false, main: out.length === 0 };
    for (const line of lines.slice(1)) {
      const [key, ...rest] = line.split(" ");
      const value = rest.join(" ");
      if (key === "HEAD") {
        row.head = value;
      } else if (key === "branch") {
        row.branch = value.replace(/^refs\/heads\//, "");
      } else if (key === "detached") {
        row.detached = true;
      } else if (key === "bare") {
        row.bare = true;
      } else if (key === "locked") {
        row.locked = true;
      } else if (key === "prunable") {
        row.prunable = true;
      }
    }
    out.push(row);
  }
  return out;
}

/** "origin/feat/x" → { remote: "origin", branch: "feat/x" }; no slash → null. @param {string} name */
export function splitRemoteBranch(name) {
  const at = name.indexOf("/");
  return at > 0 && at < name.length - 1 ? { remote: name.slice(0, at), branch: name.slice(at + 1) } : null;
}

/** @param {string} remoteName "origin/feat/x" @returns {string[]|null} */
export function deleteRemoteBranchArgs(remoteName) {
  const parts = splitRemoteBranch(remoteName);
  return parts ? ["push", parts.remote, "--delete", parts.branch] : null;
}

/** @param {string} name @param {boolean} force @returns {string[]} */
export function deleteBranchArgs(name, force) {
  return ["branch", force ? "-D" : "-d", name];
}

/** @param {string} from @param {string} to @returns {string[]} */
export function renameBranchArgs(from, to) {
  return ["branch", "-m", from, to];
}

/** VS Code "Git: Merge Branch…" and "Git: Rebase Branch…". @param {"merge"|"rebase"} kind @param {string} ref */
export function integrateArgs(kind, ref) {
  return kind === "rebase" ? ["rebase", ref] : ["merge", ref];
}

/** @param {string} url @returns {string|null} the folder name `git clone` makes */
export function cloneFolderName(url) {
  const trimmed = String(url ?? "").trim().replace(/\/+$/, "");
  const last = trimmed.split(/[/:]/).pop() ?? "";
  const name = last.replace(/\.git$/, "");
  return name && name !== "." && name !== ".." ? name : null;
}

/** Sibling folder for a new worktree: /r/app + feat/x → /r/app-feat-x. @param {string} root @param {string} branch */
export function worktreePath(root, branch) {
  return `${String(root).replace(/\/+$/, "")}-${String(branch).replace(/[^\w.-]+/g, "-")}`;
}

/** `git worktree add -b <branch> <path>` for a new branch, or `git worktree add <path> <branch>` for an existing one. */
export function worktreeAddArgs(/** @type {string} */ root, /** @type {string} */ branch, /** @type {boolean} */ existing) {
  const path = worktreePath(root, branch);
  return existing ? ["worktree", "add", path, branch] : ["worktree", "add", "-b", branch, path];
}

export const MESSAGE_HISTORY_LIMIT = 50;

// PR-05: the in-app pull request overview reads `gh pr view <n> --json <PR_VIEW_FIELDS>`.
export const PR_VIEW_FIELDS = "number,title,body,state,isDraft,author,headRefName,baseRefName,url,reviewDecision,mergeable,additions,deletions,statusCheckRollup,files,reviews";
const STATUS_CONTEXT_KINDS = /** @type {Record<string, string>} */ ({ SUCCESS: "success", FAILURE: "failure", ERROR: "failure", PENDING: "queued", EXPECTED: "queued" });

/** @param {number} number @returns {string[]} */
export function prViewArgs(number) {
  return ["pr", "view", String(number), "--json", PR_VIEW_FIELDS];
}

/** A statusCheckRollup item (a CheckRun or a commit StatusContext) as { name, kind, url }. @param {any} check */
export function prCheck(check) {
  if (check?.__typename === "StatusContext" || (check?.context && !check?.name)) {
    return { name: String(check.context ?? ""), kind: STATUS_CONTEXT_KINDS[String(check.state ?? "").toUpperCase()] ?? "queued", url: check.targetUrl ?? null };
  }
  const name = check?.workflowName && check?.name && check.workflowName !== check.name ? `${check.workflowName} / ${check.name}` : String(check?.name ?? "");
  return { name, kind: ghKind(String(check?.status ?? "").toLowerCase(), String(check?.conclusion ?? "").toLowerCase()), url: check?.detailsUrl ?? null };
}

/**
 * `gh pr view --json` output to the overview shape. Bad JSON gives null.
 * @param {string} stdout
 */
export function parsePrView(stdout) {
  let pr;
  try {
    pr = JSON.parse(stdout || "null");
  } catch {
    return null;
  }
  if (!pr || !Number.isInteger(pr.number)) {
    return null;
  }
  const checks = (Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup : []).map(prCheck);
  /** @type {Record<string, number>} */
  const counts = {};
  for (const check of checks) {
    counts[check.kind] = (counts[check.kind] ?? 0) + 1;
  }
  /** @type {Map<string, string>} */
  const latestReview = new Map();
  for (const review of Array.isArray(pr.reviews) ? pr.reviews : []) {
    const login = review?.author?.login;
    if (login && review.state && review.state !== "COMMENTED") {
      latestReview.set(login, String(review.state));
    }
  }
  return {
    number: pr.number,
    title: String(pr.title ?? ""),
    body: String(pr.body ?? "").replace(/\r/g, ""),
    state: String(pr.state ?? ""),
    draft: Boolean(pr.isDraft),
    author: String(pr.author?.login ?? ""),
    head: String(pr.headRefName ?? ""),
    base: String(pr.baseRefName ?? ""),
    url: String(pr.url ?? ""),
    review: String(pr.reviewDecision ?? ""),
    mergeable: String(pr.mergeable ?? ""),
    additions: Number(pr.additions ?? 0),
    deletions: Number(pr.deletions ?? 0),
    checks,
    counts,
    reviews: [...latestReview].map(([author, state]) => ({ author, state })),
    files: (/** @type {any[]} */ (Array.isArray(pr.files) ? pr.files : [])).filter((file) => file?.path).map((file) => ({ path: String(file.path), additions: Number(file.additions ?? 0), deletions: Number(file.deletions ?? 0) })),
  };
}

/** "3 passed · 1 failed · 2 running" from parsePrView counts; "" when there are no checks. @param {Record<string, number>} counts */
export function checksSummary(counts) {
  const order = [["failure", "failed"], ["running", "running"], ["queued", "queued"], ["success", "passed"], ["canceled", "canceled"], ["skipped", "skipped"], ["manual", "manual"]];
  return order.filter(([kind]) => counts?.[kind]).map(([kind, word]) => `${counts[kind]} ${word}`).join(" · ");
}

/** S-G11: newest first, no duplicates, capped. @param {string[]} list @param {string} message @returns {string[]} */
export function pushMessageHistory(list, message) {
  const text = String(message ?? "").trim();
  if (!text) {
    return list;
  }
  return [text, ...list.filter((item) => item !== text)].slice(0, MESSAGE_HISTORY_LIMIT);
}

/** The next history index for ↑ (older, step 1) or ↓ (newer, step -1); -1 = back to the empty box. */
export function stepHistory(/** @type {number} */ index, /** @type {number} */ step, /** @type {number} */ length) {
  return Math.max(-1, Math.min(length - 1, index + step));
}
