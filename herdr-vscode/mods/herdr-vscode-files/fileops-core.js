// Pure rules for Explorer file operations, remote links and auto save (no Herdr imports, so tests run them).
export const CLIPBOARD_KEY = "herdr-vscode.files.clipboard";
export const UNDO_DROP_KEY = "herdr-vscode.fileops.undo";
export const AUTOSAVE_OFF = "off";
export const AUTOSAVE_AFTER_DELAY = "afterDelay";
export const AUTOSAVE_ON_FOCUS_CHANGE = "onFocusChange";
export const AUTOSAVE_ON_WINDOW_CHANGE = "onWindowChange";
export const AUTOSAVE_DEFAULT = AUTOSAVE_AFTER_DELAY;
export const AUTOSAVE_DELAY_MS = 1000;
export const SAVE_ALL_KEY = "herdr-vscode-files.saveAll";

/** @param {string} path */
export function filePreviewKind(path) {
  if (/\.(png|jpe?g|gif|webp|avif|bmp|tiff?|svg|ico)$/i.test(path)) {
    return "image";
  }
  if (/\.(mp4|m4v|mov|webm|ogv)$/i.test(path)) {
    return "video";
  }
  return /\.(md|markdown|mdx)$/i.test(path) ? "markdown" : "source";
}

/** @param {number} generation @param {number} current @param {unknown} file @param {unknown} currentFile */
export function isCurrentPreview(generation, current, file, currentFile) {
  return generation === current && file === currentFile;
}

/** @param {string | null | undefined} text @param {string | undefined} previous @param {string} [error] */
export function previewTextResult(text, previous, error) {
  const problem = text === null ? "This file is no longer there."
    : text === undefined ? (/exceeds 1 MiB/i.test(error ?? "") ? "File exceeds Herdr’s 1 MiB preview limit." : "Could not read this file as UTF-8 text.")
    : text.includes("\0") ? "Binary file." : null;
  return { problem, changed: problem === null && text !== previous };
}

/** @param {{ kind: ReturnType<typeof filePreviewKind>, remote: boolean, markdownSource: boolean, hasText: boolean, truncated: boolean, writable: boolean | null | undefined }} options */
export function previewEditability({ kind, remote, markdownSource, hasText, truncated, writable }) {
  if (!hasText || kind === "image" || kind === "video" || (kind === "markdown" && !markdownSource)) {
    return "preview";
  }
  if (truncated) {
    return "truncated";
  }
  if (remote || writable === false) {
    return "read-only";
  }
  return writable === true ? "editable" : "unchecked";
}

const COPY_SUFFIX = " copy";

/** @param {unknown} path */
const nameOf = (path) => String(path ?? "").replace(/\/+$/, "").split("/").pop();

/** @param {string} name @returns {[string, string]} */
function splitExtension(name) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}

// "a.txt" → "a copy.txt", then "a copy 2.txt", … : the first name not in `taken`.
/** @param {string} name @param {Set<string>} taken */
export function copyName(name, taken) {
  const [stem, extension] = splitExtension(name);
  let candidate = `${stem}${COPY_SUFFIX}${extension}`;
  for (let index = 2; taken.has(candidate); index++) {
    candidate = `${stem}${COPY_SUFFIX} ${index}${extension}`;
  }
  return candidate;
}

// Where a pasted entry lands in `folder` (names = what is there now).
// { skip } when nothing would change; { conflict } when it would replace a file and needs asking.
/** @param {{ path?: string, cut?: boolean } | null | undefined} clip @param {string} folder @param {Iterable<string>} names */
export function pastePlan(clip, folder, names) {
  const source = String(clip?.path ?? "");
  const name = nameOf(source);
  const target = `${folder}/${name}`;
  if (!source || !name) {
    return { skip: true, reason: "nothing to paste" };
  }
  if (folder === source || folder.startsWith(`${source}/`)) {
    return { skip: true, reason: "a folder can't go inside itself" };
  }
  const taken = new Set(names);
  if (target === source) {
    return clip.cut ? { skip: true, reason: "already there" } : { source, target: `${folder}/${copyName(name, taken)}`, move: false, conflict: false };
  }
  if (taken.has(name) && source.startsWith(`${target}/`)) {
    return { skip: true, reason: "an item can't replace a folder that holds it" };
  }
  return { source, target, move: Boolean(clip.cut), conflict: taken.has(name) };
}

// The paths to trash: no duplicates, and none inside another path in the list. Each path checks
// its own parent folders against a set, so the cost is linear in the total path length.
/** @param {string[] | null | undefined} paths */
export function trashTargets(paths) {
  const unique = [...new Set((paths ?? []).filter(Boolean))].sort();
  const pathSet = new Set(unique);
  const kept = [];
  
  for (const path of unique) {
    let hasParent = false;
    
    // Check all possible parents, not just immediate parent
    for (let cut = path.lastIndexOf("/"); cut > 0; cut = path.lastIndexOf("/", cut - 1)) {
      const parent = path.slice(0, cut);
      if (pathSet.has(parent)) {
        hasParent = true;
        break;
      }
    }
    
    if (!hasParent) {
      kept.push(path);
    }
  }
  
  return kept;
}

// What a drop of `sources` on `targetDir` does (names = what is in it now). Nested and duplicate
// sources collapse to the outermost; each move is { from, to, conflict }, each refusal { from, reason }.
/** @param {string[] | null | undefined} sources @param {string} targetDir @param {{ copy?: boolean, names?: Iterable<string> }} [options] */
export function dropPlan(sources, targetDir, { copy = false, names = [] } = {}) {
  /** @type {{ from: string, to: string, conflict: boolean }[]} */
  const moves = [];
  /** @type {{ from: string, reason: string }[]} */
  const rejected = [];
  const taken = new Set(names);
  const planned = new Set();
  for (const source of trashTargets(sources)) {
    const plan = pastePlan({ path: source, cut: !copy }, targetDir, taken);
    if (plan.skip) {
      rejected.push({ from: source, reason: plan.reason });
      continue;
    }
    const name = nameOf(plan.target);
    if (planned.has(name)) {
      rejected.push({ from: source, reason: `another dropped item is named ${name}` });
      continue;
    }
    planned.add(name);
    taken.add(name);
    moves.push({ from: plan.source, to: plan.target, conflict: plan.conflict });
  }
  return { moves, rejected, conflicts: moves.filter((move) => move.conflict) };
}

/** @param {string} path @param {string} name */
export function renameSteps(path, name) {
  const parent = path.slice(0, path.lastIndexOf("/"));
  const target = `${parent}/${name}`;
  if (nameOf(path).toLowerCase() !== name.toLowerCase()) {
    return [{ cmd: "mv", args: ["-n", path, target] }];
  }
  const temporary = `${path}.__rename_tmp`;
  return [
    { cmd: "mv", args: ["-n", path, temporary] },
    { cmd: "mv", args: ["-n", temporary, target] },
  ];
}

// The steps that reverse a drop: moves go back in reverse order, copies go to the Trash.
/** @param {{ moves?: { from?: string, to: string }[], copy?: boolean } | null | undefined} record */
export function undoDropSteps(record) {
  const moves = record?.moves ?? [];
  if (!moves.length) {
    return [];
  }
  if (record.copy) {
    return [{ cmd: "trash", args: ["-v", ...moves.map((move) => move.to)] }];
  }
  return [...moves].reverse().map((move) => ({ cmd: "mv", args: ["-n", move.to, move.from] }));
}

// The paths on the Explorer clipboard: { paths, cut, on }, or an older one-path { path, cut }.
/** @param {{ path?: string, paths?: string[] } | null | undefined} clip @returns {string[]} */
export function clipPaths(clip) {
  if (Array.isArray(clip?.paths)) {
    return clip.paths.filter(Boolean);
  }
  return clip?.path ? [clip.path] : [];
}

// What a paste of the clipboard into `folder` does (names = what is in it now). Nested and duplicate
// paths collapse to the outermost; each item is { from, to, conflict }, each refusal { from, reason }.
/** @param {{ path?: string, paths?: string[], cut?: boolean } | null | undefined} clip @param {string} folder @param {Iterable<string>} names */
export function pastePlans(clip, folder, names) {
  /** @type {{ from: string, to: string, conflict: boolean }[]} */
  const moves = [];
  /** @type {{ from: string, reason: string }[]} */
  const rejected = [];
  const taken = new Set(names);
  const planned = new Set();
  const cut = Boolean(clip?.cut);
  for (const source of trashTargets(clipPaths(clip))) {
    const plan = pastePlan({ path: source, cut }, folder, taken);
    if (plan.skip) {
      rejected.push({ from: source, reason: plan.reason });
      continue;
    }
    const name = nameOf(plan.target);
    if (planned.has(name)) {
      rejected.push({ from: source, reason: `another pasted item is named ${name}` });
      continue;
    }
    planned.add(name);
    taken.add(name);
    moves.push({ from: plan.source, to: plan.target, conflict: plan.conflict });
  }
  return { moves, rejected, conflicts: moves.filter((move) => move.conflict), move: cut };
}

// The undo journal (shared at UNDO_DROP_KEY): a list of entries, newest last. An entry is
// { label, moves: [{ from?, to }], copy, on, at }; undoDropSteps reverses it (copy: trash each `to`,
// else move each `to` back to its `from`).
export const UNDO_JOURNAL_MAX = 20;

/** @typedef {{ label?: string, moves: { from?: string, to: string }[], copy?: boolean, on?: string | null, at?: number }} UndoEntry */

// An older single drop record counts as a journal of one.
/** @param {unknown} journal @returns {UndoEntry[]} */
export function journalEntries(journal) {
  if (Array.isArray(journal)) {
    return journal;
  }
  return /** @type {any} */ (journal)?.moves?.length ? [/** @type {UndoEntry} */ (journal)] : [];
}

/** @param {unknown} journal @param {UndoEntry | null | undefined} entry @param {number} [max] @returns {UndoEntry[]} */
export function journalPush(journal, entry, max = UNDO_JOURNAL_MAX) {
  const entries = journalEntries(journal);
  if (!entry?.moves?.length) {
    return entries;
  }
  return [...entries, entry].slice(-max);
}

/** @param {unknown} journal @returns {UndoEntry | null} */
export const journalTop = (journal) => journalEntries(journal).at(-1) ?? null;

/** @param {unknown} journal @returns {UndoEntry[]} */
export const journalPop = (journal) => journalEntries(journal).slice(0, -1);

// "Undo Move", "Undo Rename", … for the newest entry; "Undo" when there is none.
/** @param {UndoEntry | null | undefined} entry */
export const undoLabel = (entry) => (entry ? `Undo ${entry.label ?? (entry.copy ? "Copy" : "Move")}` : "Undo");

// `trash -v` (macOS) prints `# Moved "<from>" to "<to>"` per item; `from` can be the real path
// (/private/var/… for /var/…). Returns { from, to } for each of `paths` it moved.
/** @param {string | null | undefined} stdout @param {string[]} paths */
export function parseTrashMoves(stdout, paths) {
  const moved = [];
  for (const line of String(stdout ?? "").split("\n")) {
    const split = line.lastIndexOf('" to "');
    if (line.startsWith('# Moved "') && split > 0 && line.endsWith('"')) {
      moved.push({ printed: line.slice('# Moved "'.length, split), to: line.slice(split + '" to "'.length, -1) });
    }
  }
  /** @type {{ from: string, to: string }[]} */
  const moves = [];
  for (const path of paths) {
    const found = moved.find((item) => item.printed === path || item.printed === `/private${path}`);
    if (found) {
      moves.push({ from: path, to: found.to });
    }
  }
  return moves;
}

// Explorer selection after a click on `key`. `order` = the visible row keys, top to bottom.
// cmd toggles one row; shift selects from the anchor to `key`; a plain click selects only `key`.
/** @param {{ selection: Iterable<string>, anchor: string, order: string[], key: string, cmd?: boolean, shift?: boolean }} args */
export function selectClick({ selection, anchor, order, key, cmd = false, shift = false }) {
  if (shift && anchor && order.includes(anchor) && order.includes(key)) {
    const [from, to] = [order.indexOf(anchor), order.indexOf(key)].sort((a, b) => a - b);
    return { selection: new Set(order.slice(from, to + 1)), anchor };
  }
  if (cmd) {
    const next = new Set(selection);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    return { selection: next, anchor: key };
  }
  return { selection: new Set([key]), anchor: key };
}

/** @param {unknown} rel */
const encodePath = (rel) => String(rel).split("/").map(encodeURIComponent).join("/");

// "#L5" or a range: GitHub writes "#L5-L9", GitLab "#L5-9".
/** @param {string} provider @param {{ start?: number, end?: number } | null | undefined} lines */
export function lineAnchor(provider, lines) {
  const start = lines?.start;
  if (!start) {
    return "";
  }
  const end = lines.end && lines.end > start ? lines.end : null;
  if (!end) {
    return `#L${start}`;
  }
  return provider === "gitlab" ? `#L${start}-${end}` : `#L${start}-L${end}`;
}

// The web page of `rel` at `ref` for a GitHub / GitLab remote ({ host, path }), else null.
/** @param {{ host?: string, path?: string } | null | undefined} remote @param {string} ref @param {string} rel @param {{ start?: number, end?: number } | null} [lines] */
export function fileWebUrl(remote, ref, rel, lines = null) {
  if (!remote?.host || !remote.path || !ref || !rel) {
    return null;
  }
  const provider = /github/i.test(remote.host) ? "github" : /gitlab/i.test(remote.host) ? "gitlab" : null;
  if (!provider) {
    return null;
  }
  const blob = provider === "gitlab" ? "-/blob" : "blob";
  return `https://${remote.host}/${remote.path}/${blob}/${encodePath(ref)}/${encodePath(rel)}${lineAnchor(provider, lines)}`;
}

// The Git remote link menu rows for `links` ([{ ref, url }]): one link gives the plain
// "Git: Open Remote Link"; on a side branch the default branch's link comes first and every
// label names its branch. Each row: { id, kind: "open" | "copy", label, url }.
/** @param {{ ref?: string, url?: string }[] | null | undefined} links */
export function remoteLinkItems(links) {
  const shown = (links ?? []).filter((link) => link?.url);
  const named = shown.length > 1;
  /** @param {string} kind @param {string} verb @param {{ ref?: string, url?: string }} link @param {number} index */
  const row = (kind, verb, link, index) => ({
    id: `remote-${kind}${named ? `-${index}` : ""}`,
    kind,
    label: named ? `Git: ${verb} ${link.ref} Remote Link` : `Git: ${verb} Remote Link`,
    url: link.url,
  });
  return [
    ...shown.map((link, index) => row("open", "Open", link, index)),
    ...shown.map((link, index) => row("copy", "Copy", link, index)),
  ];
}

/** @param {unknown} value */
export function autoSaveMode(value) {
  switch (value) {
    case undefined:
    case AUTOSAVE_AFTER_DELAY:
      return AUTOSAVE_AFTER_DELAY;
    case AUTOSAVE_ON_FOCUS_CHANGE:
    case AUTOSAVE_ON_WINDOW_CHANGE:
      return value;
    default:
      return AUTOSAVE_OFF;
  }
}

/** @param {{ mode?: unknown, dirty: boolean, writable: boolean, blocked?: boolean, text?: string, failedText?: string, editedAt: number, now: number, trigger?: string, delay?: unknown }} args */
export function autoSaveDue({ mode, dirty, writable, blocked = false, text, failedText, editedAt, now, trigger = "delay", delay = AUTOSAVE_DELAY_MS }) {
  if (!dirty || !writable || blocked || (failedText !== undefined && text === failedText)) {
    return false;
  }
  switch (autoSaveMode(mode)) {
    case AUTOSAVE_AFTER_DELAY:
      return trigger === "delay" && now - editedAt >= (typeof delay === "number" && Number.isFinite(delay) && delay >= 0 ? delay : AUTOSAVE_DELAY_MS);
    case AUTOSAVE_ON_FOCUS_CHANGE:
      return trigger === "blur";
    case AUTOSAVE_ON_WINDOW_CHANGE:
      return trigger === "window";
    default:
      return false;
  }
}

/** @param {boolean|undefined} previous @param {boolean|undefined} active */
export const windowDeactivated = (previous, active) => previous === true && active === false;

// N-G4 Files tree ops: the Files tree's right-click menu uses the Explorer's file operations. Each
// item either posts a command to the workspace mod (`cmd`) or opens one of its dialogs (`dialog`).
// A file on another machine gets none (the workspace commands run on this Mac's paths).
/**
 * @param {{root: string, rel: string, dir?: boolean, on?: string|null}} menu
 * @param {{path?: string}|null|undefined} clip
 * @returns {{id: string, icon: string, label: string, cmd?: Record<string, unknown>, dialog?: Record<string, unknown>}[]}
 */
export function treeOpItems(menu, clip) {
  if (menu.on) {
    return [];
  }
  const abs = menu.rel ? `${menu.root}/${menu.rel}` : menu.root;
  const folder = menu.dir ? abs : abs.slice(0, abs.lastIndexOf("/"));
  /** @type {{id: string, icon: string, label: string, cmd?: Record<string, unknown>, dialog?: Record<string, unknown>}[]} */
  const items = [
    { id: "newfile", icon: "plus", label: "New File…", dialog: { kind: "newFile", dir: folder } },
    { id: "cut", icon: "minus", label: "Cut", cmd: { cmd: "clip", path: abs, cut: true } },
    { id: "copyfile", icon: "copy", label: "Copy", cmd: { cmd: "clip", path: abs, cut: false } },
  ];
  if (clip?.path) {
    items.push({ id: "paste", icon: "download", label: `Paste ${nameOf(clip.path)}`, cmd: { cmd: "paste", folder } });
  }
  if (menu.rel) {
    items.push({ id: "rename", icon: "pencil", label: "Rename…", dialog: { kind: "renameFile", path: abs, name: nameOf(abs) } });
    items.push({ id: "delete", icon: "trash", label: "Delete", cmd: { cmd: "delete", paths: [abs] } });
  }
  return items;
}
