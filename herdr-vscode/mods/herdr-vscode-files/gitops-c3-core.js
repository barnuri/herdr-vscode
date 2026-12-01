const ISSUE_FIELDS = "number,title,state,author,labels,assignees,url,updatedAt";

/** @param {string} text */
export function commitEditorMessage(text) {
  return text.trim();
}

/** @param {string} value @param {string} fallback */
export function commitMessageBuffer(value, fallback = "") {
  return String(value ?? "").trim() || String(fallback ?? "").trim();
}

/** @param {{author?: string, time?: number, summary?: string, sha?: string}|null|undefined} blame */
export function blameStatusText(blame) {
  if (!blame) {
    return "";
  }
  const date = blame.time ? new Date(blame.time * 1000).toISOString().slice(0, 10) : "";
  const short = /^0+$/.test(blame.sha ?? "") ? "uncommitted" : String(blame.sha ?? "").slice(0, 8);
  return [blame.author, date, short, blame.summary].filter(Boolean).join(" · ");
}

/** @param {{state?: string, mine?: boolean}} [options] */
export function issueListArgs({ state = "open", mine = false } = {}) {
  const args = ["issue", "list", "--state", state, "--limit", "50", "--json", ISSUE_FIELDS];
  if (mine) {
    args.push("--assignee", "@me");
  }
  return args;
}

/** @param {string} stdout */
export function parseIssueList(stdout) {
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
    state: String(row.state ?? ""),
    author: String(row.author?.login ?? ""),
    labels: Array.isArray(row.labels) ? row.labels.map((/** @type {any} */ label) => String(label?.name ?? "")).filter(Boolean) : [],
    assignees: Array.isArray(row.assignees) ? row.assignees.map((/** @type {any} */ assignee) => String(assignee?.login ?? "")).filter(Boolean) : [],
    url: String(row.url ?? ""),
    updatedAt: String(row.updatedAt ?? ""),
  }));
}

/** @param {string} kind @param {string} subject */
export function aiHandoffPrompt(kind, subject = "", root = "") {
  const target = subject.trim() ? ` ${subject.trim()}` : "";
  const location = root.trim() ? ` Work in ${root.trim()}.` : "";
  if (kind === "commit") {
    return `Review the staged diff.${location} Write a concise commit message and enter it in the commit message editor. Do not commit.`;
  }
  if (kind === "conflict") {
    return `Resolve the Git conflict in${target || " the selected file"}.${location} Preserve the intended behavior, remove all conflict markers, and run the relevant tests. Do not commit or mark the file staged.`;
  }
  if (kind === "pr") {
    return `Review pull request${target}.${location} Summarize the change, inspect risks and missing tests, then suggest concrete feedback. Do not merge or post comments.`;
  }
  return "";
}

/** @param {{hash: string, subject: string, author: string, refs?: string[]}[]} commits @param {string} query */
export function filterGraphCommits(commits, query) {
  const needle = String(query ?? "").trim().toLowerCase();
  if (!needle) {
    return commits.map((_commit, index) => index);
  }
  return commits.flatMap((commit, index) => [commit.hash, commit.subject, commit.author, ...(commit.refs ?? [])].join(" ").toLowerCase().includes(needle) ? [index] : []);
}
