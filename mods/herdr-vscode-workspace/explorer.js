import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, shared } from "herdr";
import { active, setActive, git, rootFor } from "./ws.js";
import { TEXT, Icon, FileIcon, RootIcon, markColor, tint } from "./ui.js";
import { showInViewer } from "./tabs.js";
import { getSetting, setSetting, whenSettings } from "./settings.js";
import { withTreeIndent, twistieSlot, treePadding } from "./tree-ui.js";
import { activeGuideLevel, cachedExcludeMatcher, excludedPath, indexedSiblings, visibleTreeEntries, treeKeyAction, compactChain, problemMarks, treePathDrag, treeTransferPath } from "./tree-core.js";
import { selectClick, dropPlan, UNDO_DROP_KEY, journalTop } from "./fileops-core.js";
import { FIND_FILES_SCRIPT, parseFindFiles } from "./quickopen-core.js";
import { mergeProblemChecks } from "./explorer-core.js";

const ROW = 22;
const MAX_ROWS = 2500;
const COMPACT_DEPTH = 16;
const CHECKS_KEY = "herdr-vscode.checks";
const MAX_IGNORED = 5000;
const MAX_FILTER_HITS = 300;
const PER_FOLDER = 2000;
const DOUBLE_CLICK = 2;
const NAME_PREFIX_SCORE = 3;
const NAME_HIT_SCORE = 2;
const PATH_HIT_SCORE = 1;
const TRANSPARENT = "#00000000";
const DRAG_THRESHOLD_PX = 4;
const AUTO_EXPAND_MS = 500;
// A click that ends a drag must not also open or toggle the row under the pointer.
const DRAG_CLICK_GUARD_MS = 300;
const DRAGGED_OPACITY = 0.5;
const DROP_TINT = "1f";
// Before settings.json "show hidden files" lived in localStorage: still the default.
const OLD_DOTS_KEY = "dots";
const VIEWER_MOD = "herdr-vscode-files";
const HIDDEN = new Set([".git", ".DS_Store"]);
// "d|f", name pairs, null-separated; the folder is $1, never part of the script text.
const LIST = `cd -- "$1" || exit 2; n=0; for p in * .[!.]* ..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; if [ -d "$p" ]; then printf "d\\0%s\\0" "$p"; else printf "f\\0%s\\0" "$p"; fi; n=$((n+1)); [ $n -ge ${PER_FOLDER} ] && break; done; exit 0`;

/** @typedef {{path: string, name: string, on?: string|null}} WorkspaceRoot */
/** @typedef {{name: string, dir: boolean}} ListingEntry */
/** @typedef {{root: WorkspaceRoot, rel: string, score: number}} FilterHit */
/** @typedef {{files?: Array<{path: string, mark: string}>, branch?: string, upstream?: string, changed?: number, conflicts?: number, ahead?: number, behind?: number, error?: string}} GitStatus */
/** @typedef {{kind?: string, label?: string, number?: number|string}} CiSummary */
/** @typedef {{path: string, name: string, on?: string|null}} ExplorerRoot */
/** @typedef {{key: string, root: string, rel: string, dir: string, on: string|null, closed: boolean}} DropTarget */
/** @typedef {{keys: Set<string>, sources: string[], on: string|null, start: {x: number, y: number}, active: boolean, copy?: boolean, over: (DropTarget & {valid: boolean})|null}} DragState */

/** @param {string} left @param {string} right @returns {number} */
const natural = (left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });

/** @param {string} root @param {string} rel @returns {string} */
const entryKey = (root, rel) => `${root}\0${rel}`;

/** @param {string} key @returns {string} */
const keyPath = (key) => key.replace("\0", "/");
// VS Code's Explorer keys: ⌘C copies and ⌘X cuts the selected rows (⌘V pastes, ⌘Z undoes).
const CLIP_KEYS = { "cmd-c": "copy", "cmd-x": "cut" };

/** @param {ExplorerRoot} root @param {string} rel @param {boolean} closed @returns {DropTarget} */
const folderTarget = (root, rel, closed) => ({ key: entryKey(root.path, rel), root: root.path, rel, dir: rel ? `${root.path}/${rel}` : root.path, on: root.on ?? null, closed });

// A window-level pointer event whose position lies outside the element that registered it.
/** @param {{local_position?: {x: number, y: number}, bounds?: {width: number, height: number}}} event @returns {boolean} */
function isOutside(event) {
  const point = event.local_position;
  const bounds = event.bounds;
  if (!point || !bounds) {
    return false;
  }
  return point.x < 0 || point.y < 0 || point.x > bounds.width || point.y > bounds.height;
}

/** @param {string} rel @param {string} name @returns {string} */
const childPath = (rel, name) => (rel ? `${rel}/${name}` : name);

/** @param {string} stdout @returns {ListingEntry[]} */
function parseListing(stdout) {
  const fields = stdout.split("\0");
  const list = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (!HIDDEN.has(fields[i + 1])) {
      list.push({ name: fields[i + 1], dir: fields[i] === "d" });
    }
  }
  return list.sort((a, b) => Number(b.dir) - Number(a.dir) || natural(a.name, b.name));
}

/** @param {string} rel @param {string} query @returns {number} */
function matchScore(rel, query) {
  const lower = rel.toLowerCase();
  const name = lower.slice(lower.lastIndexOf("/") + 1);
  if (name.startsWith(query)) {
    return NAME_PREFIX_SCORE;
  }
  if (name.includes(query)) {
    return NAME_HIT_SCORE;
  }
  return lower.includes(query) ? PATH_HIT_SCORE : 0;
}

// One dot says the most important thing: failing CI, running CI, conflicts, changes.
/** @param {Record<string, string>} t @param {GitStatus|null|undefined} status @param {CiSummary|null|undefined} ci @returns {string|null} */
function rootDotColor(t, status, ci) {
  if (ci?.kind === "failure" || status?.conflicts) {
    return t.ansi1;
  }
  if (ci?.kind === "running") {
    return t.ansi4;
  }
  return status?.changed ? t.ansi3 : null;
}

/** @param {GitStatus|null|undefined} status @returns {string} */
function branchLine(status) {
  if (status?.branch) {
    return `${status.branch}${status.upstream ? ` → ${status.upstream}` : ""}`;
  }
  return status?.error ?? "";
}

/** @param {GitStatus|null|undefined} status @returns {string} */
function changesLine(status) {
  if (status?.changed) {
    return `${status.changed} changed${status.conflicts ? `, ${status.conflicts} conflicts` : ""}`;
  }
  return status?.branch ? "clean" : "";
}

/** @param {WorkspaceRoot} root @param {GitStatus|null|undefined} status @param {CiSummary|null|undefined} ci @returns {string} */
function rootTooltip(root, status, ci) {
  const detail = [
    branchLine(status),
    status?.ahead || status?.behind ? `↑${status.ahead} ↓${status.behind}` : "",
    changesLine(status),
    ci ? `CI ${ci.label}${ci.number ? ` #${ci.number}` : ""}` : "",
  ].filter(Boolean).join("\n");
  return `${root.path}\n${detail}`;
}

/** @param {Record<string, string>} t @param {string|null|undefined} mark @param {boolean} below @param {boolean} ignored @returns {string} */
function entryColor(t, mark, below, ignored) {
  if (mark) {
    return markColor(mark, t);
  }
  if (below) {
    return t.ansi3;
  }
  return ignored ? t.dim : t.foreground;
}

/** @param {Record<string, string>} t @param {string} text @returns {any} */
function note(t, text) {
  return div().px(12).py(4).text_size(TEXT.caption).text_color(/** @type {`#${string}`} */ (t.dim)).child(text);
}

export const explorerMethods = {
  /** @param {any} cx */
  /** @param {any} cx @this {any} */
  initExplorer(cx) {
    this.entries = new Map();
    this.open = new Set();
    this.selected = null;
    this.selection = new Set();
    this.anchor = null;
    this.rowOrder = [];
    this.keyRows = [];
    this.keyEntries = new Map();
    this.drag = null;
    /** @type {DragState|null} */
    this.dnd = null;
    this.dragEndedAt = 0;
    this.treeFocus = cx.focus_handle();
    this.ignored = new Map();
    this.index = new Map();
    this.dotDefault = localStorage.getItem(OLD_DOTS_KEY) !== "0";
    whenSettings(cx);
  },

  /** @this {any} */
  showDots() {
    return getSetting("explorer", "showHidden", this.dotDefault) !== false;
  },

  /** @param {string} root @returns {string|null} @this {any} */
  onOf(root) {
    return (this.ws?.roots ?? []).find((/** @type {ExplorerRoot} */ candidate) => candidate.path === root)?.on ?? null;
  },

  /** @param {string} root @returns {Promise<void>} */
  /** @this {any} */
  async loadIgnored(/** @type {string} */ root) {
    const result = await git(["ls-files", "-z", "-o", "-i", "--exclude-standard", "--directory"], { cwd: root, on: this.onOf(root) }).catch(() => /** @type {null} */ (null));
    const paths = result?.code === 0 ? result.stdout.split("\0") : [];
    this.ignored.set(root, new Set(paths.filter(Boolean).slice(0, MAX_IGNORED).map((/** @type {string} */ path) => path.replace(/\/$/, ""))));
  },

  /** @param {string} root @param {string} rel @returns {boolean} @this {any} */
  isIgnored(root, rel) {
    const set = this.ignored.get(root);
    if (!set?.size) {
      return false;
    }
    if (set.has(rel)) {
      return true;
    }
    for (let i = rel.indexOf("/"); i > 0; i = rel.indexOf("/", i + 1)) {
      if (set.has(rel.slice(0, i))) {
        return true;
      }
    }
    return false;
  },

  /** @param {any} cx @this {any} */
  toggleDots(cx) {
    setSetting("explorer", "showHidden", !this.showDots());
    cx.notify();
  },

  /** @param {any} cx @this {any} */
  buildIndex(cx) {
    const roots = this.ws?.roots ?? [];
    const missing = roots.filter((/** @type {ExplorerRoot} */ root) => !this.index.has(root.path));
    if (!missing.length || this.indexing) {
      return;
    }
    this.indexing = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        for (const root of /** @type {ExplorerRoot[]} */ (missing)) {
          const result = await git(["ls-files", "-z", "-co", "--exclude-standard"], { cwd: root.path, on: root.on ?? null }).catch(() => /** @type {null} */ (null));
          let paths = result?.code === 0 ? result.stdout.split("\0").filter(Boolean) : null;
          if (!paths) {
            const found = await exec("sh", ["-c", FIND_FILES_SCRIPT, "herdr-vscode-explorer", root.path], { on: root.on ?? null }).catch(() => /** @type {null} */ (null));
            paths = found?.code === 0 ? parseFindFiles(found.stdout) : [];
          }
          this.index.set(root.path, paths);
        }
      } finally {
        this.indexing = false;
        cx.notify();
      }
    });
  },

  /** @param {string} query @returns {FilterHit[]} @this {any} */
  filterHits(query) {
    const lowerQuery = query.toLowerCase();
    const hits = [];
    for (const root of this.ws?.roots ?? []) {
      const paths = this.index.get(root.path) ?? [];
      const hasSibling = indexedSiblings(paths);
      const { matches, showHidden } = this.exclusionRules(root.path, root.on ?? null);
      for (const rel of paths) {
        const score = matchScore(rel, lowerQuery);
        if (score && !excludedPath(matches, rel, showHidden, hasSibling)) {
          hits.push({ root, rel, score });
        }
      }
    }
    return hits.sort((a, b) => b.score - a.score || a.rel.length - b.rel.length);
  },

  /** @param {Iterable<string>} paths @this {any} */
  pruneSelection(paths) {
    const removed = [...paths];
    const remains = (/** @type {string} */ key) => {
      const path = keyPath(key);
      return !removed.some((candidate) => path === candidate || path.startsWith(`${candidate}/`));
    };
    this.selection = new Set([...this.selection].filter(remains));
    if (this.selected && !remains(this.selected)) {
      this.selected = null;
      this.anchor = null;
    }
  },

  /** @param {Record<string, any>} t @param {FilterHit} hit @this {any} */
  filterHitRow(t, hit) {
    const slash = hit.rel.lastIndexOf("/");
    const name = hit.rel.slice(slash + 1);
    const dir = slash >= 0 ? hit.rel.slice(0, slash) : "";
    const row = h_flex().id(`fr-${hit.root.path}-${hit.rel}`).h(ROW).flex_none().pl(14).pr(8).gap(6).items_center().cursor_pointer().hover((style) => style.bg(t.hover)).text_size(TEXT.body)
      .on_click(() => {
        setActive(hit.root, "pick");
        showInViewer(VIEWER_MOD, { root: hit.root.path, on: hit.root.on ?? null, rel: hit.rel }, name);
      })
      .child(FileIcon(this.icons, `${hit.root.path}/${hit.rel}`, { size: 14 }))
      .child(div().flex_none().max_w(200).truncate().child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(dir));
    const path = treeTransferPath(hit.root.path, hit.rel);
    const drag = path && treePathDrag([path], hit.root.on ?? null);
    return drag ? row.drag_paths(drag.paths, drag.options) : row;
  },

  /** @param {Record<string, any>} t @param {string} query @returns {any[]} @this {any} */
  filterRows(t, query) {
    const hits = this.filterHits(query);
    const rows = [];
    let lastRoot = null;
    for (const hit of hits.slice(0, MAX_FILTER_HITS)) {
      if (hit.root !== lastRoot) {
        lastRoot = hit.root;
        rows.push(div().id(`fh-${hit.root.path}`).h(ROW).px(10).flex().items_center().text_size(TEXT.caption).text_color(t.dim).child(hit.root.name.toUpperCase()));
      }
      rows.push(this.filterHitRow(t, hit));
    }
    if (!rows.length) {
      rows.push(div().px(12).py(6).text_size(TEXT.small).text_color(t.dim).child(this.indexing ? "Indexing…" : "No matching files."));
    } else if (hits.length > MAX_FILTER_HITS) {
      rows.push(note(t, `Showing ${MAX_FILTER_HITS} of ${hits.length}. Type more to narrow it.`));
    }
    return rows;
  },

  /** @returns {string} @this {any} */
  openStateKey() {
    return `open:${this.ws?.file ?? this.ws?.dir}`;
  },

  /** @this {any} */
  restoreOpen() {
    const saved = localStorage.getItem(this.openStateKey());
    try {
      this.open = new Set(JSON.parse(saved ?? "[]"));
    } catch {
      this.open = new Set();
    }
    const roots = this.ws?.roots ?? [];
    if (roots.length === 1) {
      this.open.add(entryKey(roots[0].path, ""));
    }
  },

  /** @this {any} */
  saveOpen() {
    localStorage.setItem(this.openStateKey(), JSON.stringify([...this.open]));
  },

  /** @param {string} root @param {string} rel @returns {Promise<void>} @this {any} */
  async loadDir(root, rel) {
    const dir = rel ? `${root}/${rel}` : root;
    const result = await exec("sh", ["-c", LIST, "herdr-vscode-ws", dir], { on: this.onOf(root) });
    if (result.code !== 0) {
      throw new Error(result.stderr.trim() || `Can't list ${dir}`);
    }
    this.entries.set(entryKey(root, rel), parseListing(result.stdout));
    if (!rel) {
      await this.loadIgnored(root);
    }
  },

  /** @param {any} cx @this {any} */
  /** @param {any} cx @this {any} */
  reloadOpen(cx) {
    const keys = [...this.open];
    cx.spawn(async (/** @type {any} */ cx) => {
      for (const key of keys) {
        const [root, rel] = key.split("\0");
        await this.loadDir(root, rel).catch(() => this.open.delete(key));
      }
      cx.notify();
    });
  },

  /** @param {string} root @param {string} rel @param {any} cx @this {any} */
  toggle(root, rel, cx) {
    const key = entryKey(root, rel);
    if (this.open.has(key)) {
      this.open.delete(key);
    } else {
      this.open.add(key);
      this.loadMissingDir(root, rel, cx);
    }
    this.saveOpen();
    cx.notify();
  },

  /** @param {string} root @param {string|null} on @this {any} */
  exclusionRules(root, on) {
    const context = { path: root, on };
    return {
      matches: cachedExcludeMatcher(getSetting("files", "exclude", {}, context)),
      showHidden: getSetting("explorer", "showHidden", this.dotDefault, context) !== false,
      excludeGitIgnore: getSetting("explorer", "excludeGitIgnore", false, context) === true,
    };
  },

  // A folder's loaded entries without hidden, excluded or (explorer.excludeGitIgnore) git-ignored
  // ones; undefined while not loaded.
  /** @param {string} root @param {string} rel @param {string|null} [on] @returns {ListingEntry[]|undefined} @this {any} */
  visibleEntries(root, rel, on = this.onOf(root)) {
    const list = this.entries.get(entryKey(root, rel));
    if (!list) return undefined;
    const { matches, showHidden, excludeGitIgnore } = this.exclusionRules(root, on);
    return visibleTreeEntries(matches, rel, list, showHidden, excludeGitIgnore ? (/** @type {string} */ path) => this.isIgnored(root, path) : null);
  },

  // Opening a folder that holds only one folder opens that one too (up to COMPACT_DEPTH), so the
  // compact row "a/b/c" opens at once, like VS Code.
  /** @param {string} root @param {string} rel @param {any} cx @this {any} */
  loadMissingDir(root, rel, cx) {
    cx.spawn(async (/** @type {any} */ cx) => {
      let current = rel;
      for (let depth = 0; depth < COMPACT_DEPTH; depth++) {
        if (!this.entries.has(entryKey(root, current))) {
          const loaded = await this.loadDir(root, current).then(() => true, () => false);
          if (!loaded) {
            break;
          }
        }
        const children = this.visibleEntries(root, current);
        if (children?.length !== 1 || !children[0].dir) {
          break;
        }
        current = childPath(current, children[0].name);
        this.open.add(entryKey(root, current));
      }
      this.saveOpen();
      cx.notify();
    });
  },

  /** @param {any} cx @this {any} */
  collapseAll(cx) {
    this.open = new Set();
    this.saveOpen();
    cx.notify();
  },

  // git marks of a root's files (from the status the panel already reads), by relative path.
  /** @param {ExplorerRoot} root @returns {Record<string, string>|null} @this {any} */
  marksOf(root) {
    /** @type {GitStatus|null|undefined} */
    const status = this.status.get(root.path);
    if (!status?.files) {
      return null;
    }
    /** @type {Record<string, string>} */
    const marks = {};
    for (const file of status.files) {
      marks[file.path.replace(/\/$/, "")] = file.mark;
    }
    return marks;
  },

  /** @param {any} event @param {any} cx @param {ExplorerRoot} root @param {number} index @this {any} */
  rootMouseDown(event, cx, root, index) {
    cx.stop_propagation();
    this.drag = { from: index, at: Date.now() };
    if (event.click_count === DOUBLE_CLICK) {
      this.drag = null;
      this.command({ cmd: "terminal", path: root.path });
    }
  },

  /** @param {any} cx @param {ExplorerRoot} root @param {number} index @this {any} */
  rootMouseUp(cx, root, index) {
    if (this.dnd?.active || this.dragJustEnded()) {
      return;
    }
    const drag = this.drag;
    this.drag = null;
    if (drag && drag.from !== index) {
      return this.command({ cmd: "move", path: this.ws.roots[drag.from].path, to: index });
    }
    setActive(root, "pick");
    this.toggle(root.path, "", cx);
  },

  /** @param {Record<string, any>} t @param {ExplorerRoot} root @param {number} index @this {any} */
  rootRow(t, root, index) {
    const status = this.status.get(root.path);
    /** @type {Record<string, CiSummary>} */
  const ciSummaries = /** @type {Record<string, CiSummary>} */ (shared("herdr-vscode.ci.summary") ?? {});
  const ci = ciSummaries[root.path];
    /** @type {{root?: string}|null|undefined} */
    const activeState = /** @type {{root?: string}|null|undefined} */ (active());
    const isActive = activeState?.root === root.path;
    const open = this.open.has(entryKey(root.path, ""));
    const dot = rootDotColor(t, status, ci);
    const dragging = this.drag && this.drag.from !== index;
    const target = folderTarget(root, "", !open);
    const drop = this.dropLook(target.key);
    return h_flex()
      .id(`root-${root.path}`).h(ROW + 2).flex_none().pl(treePadding(0)).pr(8).gap(4).items_center()
      .bg(isActive ? /** @type {`#${string}`} */ (t.selected) : /** @type {`#${string}`} */ (drop ? tint(t.accent, DROP_TINT) : TRANSPARENT)).when(!isActive, (el) => el.hover((style) => style.bg(t.hover)))
      .when(Boolean(dragging), (el) => el.border_t(1).border_color(t.accent))
      .when(drop === "target", (el) => el.border_1().border_color(t.accent))
      .on_mouse_move((event, cx) => this.dragOver(target, event, cx))
      .on_drop((event) => this.dropFromFinder(event.paths, target))
      .cursor_pointer().text_size(TEXT.body)
      .tooltip(rootTooltip(root, status, ci))
      .on_mouse_down("left", (event, cx) => this.rootMouseDown(event, cx, root, index))
      .on_mouse_up("left", (_event, cx) => this.rootMouseUp(cx, root, index))
      .on_mouse_down("right", (_event, cx) => {
        cx.stop_propagation();
        this.openMenu({ kind: "root", root, index, count: this.ws.roots.length });
      })
      .child(twistieSlot(Icon(open ? "chevron-down" : "chevron-right", 14).text_color(t.dim)))
      .child(RootIcon(open, 16))
      .child(div().flex_1().min_w(0).truncate().font_medium().text_color(isActive ? t.foreground : t.muted).child(root.name))
      .when(Boolean(status?.branch), (el) => el.child(div().flex_none().max_w(110).truncate().text_size(TEXT.caption).text_color(t.dim).child(status.branch)))
      .child(div().w(7).flex_none().h(7).rounded(4).when(Boolean(dot), (el) => el.bg(/** @type {`#${string}`} */ (dot))));
  },

  // cmd-click toggles a row and shift-click selects a range, without opening anything.
  /** @param {any} event @param {any} cx @param {ExplorerRoot} root @param {string} path @param {ListingEntry} entry @param {string} key @this {any} */
  clickEntry(event, cx, root, path, entry, key) {
    if (this.dnd?.active || this.dragJustEnded()) {
      return;
    }
    const cmd = Boolean(event?.modifiers?.platform);
    const shift = Boolean(event?.modifiers?.shift);
    const next = selectClick({ selection: this.selection, anchor: this.anchor, order: this.rowOrder, key, cmd, shift });
    this.selection = next.selection;
    this.anchor = next.anchor;
    this.selected = key;
    if (cmd || shift) {
      cx.notify();
      return;
    }
    if (entry.dir) {
      this.toggle(root.path, path, cx);
      return;
    }
    setActive(root, "pick");
    void showInViewer(VIEWER_MOD, { root: root.path, on: root.on ?? null, rel: path }, entry.name, { keep: event?.click_count === DOUBLE_CLICK });
    cx.notify();
  },

  // Right click on a row of a 2+ selection acts on all of it; on any other row, selects only that row.
  /** @param {any} cx @param {ExplorerRoot} root @param {string} path @param {ListingEntry} entry @param {string} key @this {any} */
  rightClickEntry(cx, root, path, entry, key) {
    if (!this.selection.has(key)) {
      this.selection = new Set([key]);
      this.anchor = key;
    }
    this.selected = key;
    if (this.selection.size > 1) {
      const paths = [...this.selection].filter((selectedKey) => !selectedKey.endsWith("\0")).map(keyPath);
      this.openMenu({ kind: "multi", paths });
    } else {
      this.openMenu({ kind: "entry", root, rel: path, dir: entry.dir });
    }
    cx.notify();
  },

  /** @param {Record<string, any>} t @param {ExplorerRoot} root @param {string} rel @param {ListingEntry} entry @param {number} depth @param {Record<string, string>|null} marks @this {any} */
  entryRow(t, root, rel, entry, depth, marks) {
    const path = childPath(rel, entry.name);
    const key = entryKey(root.path, path);
    const open = entry.dir && this.open.has(key);
    const mark = marks?.[path];
    const below = entry.dir && !mark && marks && Object.keys(marks).some((changed) => changed.startsWith(`${path}/`));
    const ignored = !mark && this.isIgnored(root.path, path);
    // EX-09: a file or folder with problems is red (errors) or yellow (warnings), with the count.
    const problem = this.problems?.get(`${root.path}/${path}`);
    const problemColor = problem ? (problem.level === "error" ? t.ansi1 : t.ansi3) : null;
    const color = problemColor ?? entryColor(t, mark, below, ignored);
    const selected = this.selection.has(key);
    const target = entry.dir ? folderTarget(root, path, !open) : folderTarget(root, rel, false);
    const drop = this.dropLook(key);
    const dragged = Boolean(this.dnd?.active && this.dnd.keys.has(key));
    const row = h_flex()
      .id(`e-${key}`).h(ROW).flex_none().pr(8).gap(4).items_center()
      .bg(selected ? t.selected : drop ? tint(t.accent, DROP_TINT) : TRANSPARENT).when(!selected, (el) => el.hover((style) => style.bg(t.hover)))
      .when(drop === "target", (el) => el.border_1().border_color(t.accent))
      .when(dragged, (el) => el.opacity(DRAGGED_OPACITY))
      .cursor_pointer().text_size(TEXT.body)
      .on_mouse_down("left", (event) => this.pressEntry(event, root, key))
      .on_mouse_move((event, cx) => this.dragOver(target, event, cx))
      .on_drop((event) => this.dropFromFinder(event.paths, target))
      .on_click((event, cx) => this.clickEntry(event, cx, root, path, entry, key))
      .on_mouse_down("right", (_event, cx) => {
        cx.stop_propagation();
        this.rightClickEntry(cx, root, path, entry, key);
      })
      .child(twistieSlot(entry.dir ? Icon(open ? "chevron-down" : "chevron-right", 14).text_color(t.dim) : null))
      .child(FileIcon(this.icons, `${root.path}/${path}`, { dir: entry.dir, open, size: 16 }))
      .child(div().flex_1().min_w(0).truncate().text_color(/** @type {`#${string}`} */ (color)).child(entry.name))
      .when(Boolean(problem), (el) => el.child(div().flex_none().text_size(TEXT.caption).text_color(/** @type {`#${string}`} */ (problemColor)).child(String(problem?.count))))
      .when(Boolean(mark), (el) => el.child(div().w(10).flex_none().text_size(TEXT.caption).text_color(/** @type {`#${string}`} */ (color)).child(mark)))
      .when(Boolean(below), (el) => el.child(div().size(5).flex_none().rounded(3).bg(t.ansi3)));
    const drag = treePathDrag(this.dragKeys(root, key).map(keyPath), root.on ?? null);
    if (drag) {
      row.drag_paths(drag.paths, drag.options);
    }
    return withTreeIndent(row, t, { depth, height: ROW, hovered: this.treeHovered, activeLevel: this.activeGuide(root, path) });
  },

  // The guide under the selected folder is brighter for the rows inside it.
  /** @param {ExplorerRoot} root @param {string} path @returns {number|null} @this {any} */
  activeGuide(root, path) {
    const prefix = `${root.path}\0`;
    if (!this.selected?.startsWith(prefix)) {
      return null;
    }
    const selectedRel = this.selected.slice(prefix.length);
    const shift = (this.ws?.roots?.length ?? 0) === 1 ? 1 : 0;
    if (!selectedRel) {
      return shift ? null : 0;
    }
    const level = activeGuideLevel(path, selectedRel, selectedRel.split("/").length);
    return level === null ? null : level - shift;
  },

  /** @param {Record<string, any>} t @param {any[]} rows @param {ExplorerRoot} root @param {number} firstDepth @this {any} */
  pushRootTree(t, rows, root, firstDepth = 1) {
    const marks = this.marksOf(root);
    /** @param {string} rel */
    const listing = (rel) => this.visibleEntries(root.path, rel, root.on ?? null);
    /** @param {string} rel @param {number} depth */
    const walk = (rel, depth) => {
      const list = listing(rel);
      if (!list) {
        rows.push(div().h(ROW).pl(treePadding(depth) + 22).text_size(TEXT.caption).text_color(t.dim).child("Loading…"));
        return;
      }
      for (const shown of list) {
        if (rows.length >= MAX_ROWS) {
          return;
        }
        // EX-08 compact folders: "a/b/c" in one row when a and b each hold only one folder.
        const chained = shown.dir ? compactChain(childPath(rel, shown.name), listing) : "";
        const entry = chained ? { ...shown, name: rel ? chained.slice(rel.length + 1) : chained } : shown;
        const path = childPath(rel, entry.name);
        const key = entryKey(root.path, path);
        this.noteRevealRow(key, rows.length);
        this.rowOrder.push(key);
        this.keyRows.push({ key, dir: entry.dir, open: entry.dir && this.open.has(key), parent: rel ? entryKey(root.path, rel) : null });
        this.keyEntries.set(key, { root, path, entry });
        rows.push(this.entryRow(t, root, rel, entry, depth, marks));
        if (entry.dir && this.open.has(entryKey(root.path, path))) {
          walk(path, depth + 1);
        }
      }
    };
    walk("", firstDepth);
  },

  /** @param {Record<string, any>} t @returns {any[]} @this {any} */
  explorerRows(t) {
    /** @type {any[]} */
    const rows = [];
    this.rowOrder = [];
    this.keyRows = [];
    this.keyEntries = new Map();
    this.problems = problemMarks(mergeProblemChecks(shared(CHECKS_KEY), shared("herdr-vscode.lsp.diagnostics")));
    const roots = this.ws?.roots ?? [];
    // One folder: like VS Code, its contents sit at the top level with no folder row.
    if (roots.length === 1) {
      this.pushRootTree(t, rows, roots[0], 0);
      return rows;
    }
    roots.forEach((/** @type {ExplorerRoot} */ root, /** @type {number} */ index) => {
      rows.push(this.rootRow(t, root, index));
      if (this.open.has(entryKey(root.path, ""))) {
        this.pushRootTree(t, rows, root);
      }
    });
    if (rows.length >= MAX_ROWS) {
      rows.push(note(t, "Collapse some folders to see more."));
    }
    return rows;
  },
  /** @param {ExplorerRoot} root @param {string} key @returns {string[]} @this {any} */
  dragKeys(root, key) {
    if (!this.selection.has(key)) {
      return [key];
    }
    const on = root.on ?? null;
    return [...this.selection].filter((/** @type {string} */ selectedKey) => !selectedKey.endsWith("\0") && this.onOf(selectedKey.split("\0")[0]) === on);
  },

  /** @param {any} event @param {ExplorerRoot} root @param {string} key @this {any} */
  pressEntry(event, root, key) {
    if (event.click_count > 1 || event.modifiers?.platform || event.modifiers?.shift) {
      return;
    }
    const keys = this.dragKeys(root, key);
    this.dnd = { keys: new Set(keys), sources: keys.map(keyPath), on: root.on ?? null, start: event.position, active: false, over: null };
  },

  /** @returns {boolean} @this {any} */
  dragJustEnded() {
    return Date.now() - this.dragEndedAt < DRAG_CLICK_GUARD_MS;
  },

  // "target" for the drop folder's own row, "inside" for the rows under it, else null.
  /** @param {string} key @returns {"target"|"inside"|null} @this {any} */
  dropLook(key) {
    const over = this.dnd?.active && this.dnd.over?.valid ? this.dnd.over : null;
    if (!over) {
      return null;
    }
    if (key === over.key) {
      return "target";
    }
    return key.startsWith(over.rel ? `${over.key}/` : over.key) ? "inside" : null;
  },

  /** @param {DragState} dnd @param {DropTarget} target @param {boolean} copy @returns {boolean} */
  canDrop(dnd, target, copy) {
    return target.on === dnd.on && dropPlan(dnd.sources, target.dir, { copy }).moves.length > 0;
  },

  /** @param {DropTarget|null} target @param {any} event @param {any} cx @this {any} */
  setDropTarget(target, event, cx) {
    const dnd = this.dnd;
    const copy = Boolean(event.modifiers?.alt);
    const changed = (dnd.over?.key ?? null) !== (target?.key ?? null);
    if (!changed && dnd.copy === copy) {
      return;
    }
    dnd.copy = copy;
    dnd.over = target && { ...target, valid: this.canDrop(dnd, target, copy) };
    if (changed && target?.closed) {
      cx.timer.after(AUTO_EXPAND_MS, (/** @type {any} */ cx) => this.autoExpand(target.key, cx));
    }
    cx.notify();
  },

  /** @param {any} cx @this {any} */
  clearDropTarget(cx) {
    if (this.dnd?.over) {
      this.dnd.over = null;
      cx.notify();
    }
  },

  /** @param {DropTarget|null} target @param {any} event @param {any} cx @this {any} */
  dragOver(target, event, cx) {
    if (this.dnd?.active) {
      this.setDropTarget(target, event, cx);
    }
  },

  // Like VS Code: a closed folder held under the pointer opens.
  /** @param {string} key @param {any} cx @this {any} */
  autoExpand(key, cx) {
    const over = this.dnd?.active ? this.dnd.over : null;
    if (over?.key === key && !this.open.has(key)) {
      this.toggle(over.root, over.rel, cx);
    }
  },

  // Any pointer move in the window: starts an armed drag past the threshold, and drops a drag
  // (or a root reorder) whose button came up where the panel could not see it.
  /** @param {any} event @param {any} cx @this {any} */
  dragWindowMove(event, cx) {
    const held = event.pressed_button === "left";
    if (this.drag && !held) {
      this.drag = null;
      cx.notify();
    }
    const dnd = this.dnd;
    if (!dnd) {
      return;
    }
    if (!held) {
      this.cancelDrag(cx);
      return;
    }
    if (!dnd.active) {
      if (Math.hypot(event.position.x - dnd.start.x, event.position.y - dnd.start.y) < DRAG_THRESHOLD_PX) {
        return;
      }
      dnd.active = true;
      cx.notify();
    }
    if (isOutside(event)) {
      this.clearDropTarget(cx);
    }
  },

  /** @param {any} event @param {any} cx @this {any} */
  dragWindowUp(event, cx) {
    if (this.drag && isOutside(event)) {
      this.drag = null;
      cx.notify();
    }
    const dnd = this.dnd;
    this.dnd = null;
    if (!dnd?.active) {
      return;
    }
    this.dragEndedAt = Date.now();
    cx.notify();
    const over = dnd.over;
    if (over?.valid && !isOutside(event)) {
      this.command({ cmd: "drop", paths: dnd.sources, folder: over.dir, on: over.on, copy: Boolean(event.modifiers?.alt) });
    }
  },

  /** @param {any} cx @this {any} */
  cancelDrag(cx) {
    if (!this.dnd && !this.drag) {
      return;
    }
    this.dnd = null;
    this.drag = null;
    cx.notify();
  },

  // Files dropped from Finder are copied into the folder, never moved.
  /** @param {string[]} paths @param {DropTarget|null} target @this {any} */
  dropFromFinder(paths, target) {
    if (paths?.length && target) {
      this.command({ cmd: "drop", paths, folder: target.dir, on: target.on, copy: true, external: true });
    }
  },

  // The empty area under the rows: drops there go into the root of a one-folder workspace.
  /** @returns {DropTarget|null} @this {any} */
  emptyAreaTarget() {
    const roots = this.ws?.roots ?? [];
    return roots.length === 1 ? folderTarget(roots[0], "", false) : null;
  },

  /** @param {any} event @param {any} cx @this {any} */
  treeKeyDown(event, cx) {
    if (!this.dnd && ["up", "down", "left", "right", "home", "end", "enter", "space"].includes(event.keystroke)) {
      const action = treeKeyAction(this.keyRows ?? [], this.selected, event.keystroke);
      if (action) {
        cx.stop_propagation();
        if ("select" in action) {
          this.selected = action.select;
          this.selection = new Set([action.select]);
          this.anchor = action.select;
        } else if ("toggle" in action) {
          const entry = this.keyEntries.get(action.toggle);
          if (entry) {
            this.toggle(entry.root.path, entry.path, cx);
          }
        } else if ("open" in action) {
          const entry = this.keyEntries.get(action.open);
          if (entry) {
            setActive(entry.root, "pick");
            showInViewer(VIEWER_MOD, { root: entry.root.path, on: entry.root.on ?? null, rel: entry.path }, entry.entry.name);
          }
        }
        cx.notify();
        return;
      }
    }
    if (event.keystroke === "escape" && this.dnd) {
      cx.stop_propagation();
      this.cancelDrag(cx);
      return;
    }
    if (event.keystroke === "cmd-z" && journalTop(shared(UNDO_DROP_KEY))) {
      cx.stop_propagation();
      this.command({ cmd: "undoDrop" });
      return;
    }
    const clip = CLIP_KEYS[/** @type {keyof typeof CLIP_KEYS} */ (event.keystroke)];
    const paths = [...this.selection].filter((key) => !key.endsWith("\0")).map(keyPath);
    if (clip && paths.length) {
      cx.stop_propagation();
      this.command({ cmd: "clip", paths, cut: clip === "cut" });
      return;
    }
    const folder = event.keystroke === "cmd-v" ? this.pasteFolder() : null;
    if (folder) {
      cx.stop_propagation();
      this.command({ cmd: "paste", folder });
    }
  },

  // Where ⌘V pastes: the focused row's folder, or the folder of the focused file.
  /** @returns {string|null} @this {any} */
  pasteFolder() {
    const key = this.selected && this.selection.has(this.selected) ? this.selected : [...this.selection][0];
    if (!key) {
      return null;
    }
    const [root, rel] = key.split("\0");
    if (!rel) {
      return root;
    }
    const parentRel = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
    const name = rel.slice(parentRel ? parentRel.length + 1 : 0);
    const entry = (this.entries.get(entryKey(root, parentRel)) ?? []).find((/** @type {ListingEntry} */ candidate) => candidate.name === name);
    return entry?.dir ? `${root}/${rel}` : parentRel ? `${root}/${parentRel}` : root;
  },

  // After a drop or an undo: the items at `paths` become the selection, their folders open.
  /** @param {string[]} paths @param {any} cx @this {any} */
  selectPaths(paths, cx) {
    const keys = [];
    for (const path of paths) {
      const root = rootFor(path, this.ws?.roots ?? []);
      if (root && root.path !== path) {
        keys.push(entryKey(root.path, path.slice(root.path.length + 1)));
      }
    }
    if (!keys.length) {
      return;
    }
    const firstRoot = rootFor(paths[0], this.ws?.roots ?? []);
    this.revealPath(paths[0], cx, firstRoot?.on ?? null);
    this.selection = new Set(keys);
    this.anchor = keys[0];
    cx.notify();
  },
};
