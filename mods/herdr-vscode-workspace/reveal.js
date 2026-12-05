import { ScrollHandle } from "gpui-base";
import { shared, spaces } from "herdr";
import { REVEAL_KEY } from "./links.js";
import { parentDirs } from "./links-core.js";
import { describeTab } from "./kinds.js";
import { getSetting } from "./settings.js";

/** @typedef {{at: number, abs: string}} RevealState */
/** @typedef {{path: string, name: string, on?: string|null}} RevealRoot */
/** @typedef {{roots?: RevealRoot[]}} RevealWorkspace */

/** @param {string} root @param {string} rel @returns {string} */
const entryKey = (root, rel) => `${root}\0${rel}`;

// The file the active tab shows (a preview or a kept file tab), as an absolute path, or null.
function activeFilePath() {
  const space = spaces().find((candidate) => candidate.active);
  const tab = space?.tabs?.find((candidate) => candidate.active);
  if (!tab) {
    return null;
  }
  const description = describeTab(tab, space.id);
  const value = description.kind === "preview" ? description.value : null;
  return value?.root && value.rel ? { abs: `${value.root.replace(/\/$/, "")}/${value.rel}`, on: value.on ?? null } : null;
}

// A path link was opened (links.js, tools/hv), or the active tab shows another file: expand its
// folders in the Explorer, select the file and scroll it into view, like VS Code's "Reveal in Explorer".
export const revealMethods = {
  /** @this {any} */
  initReveal() {
    this.bodyScroll = ScrollHandle.new();
    /** @type {RevealState|null|undefined} */
    const revealSeenState = /** @type {RevealState|null|undefined} */ (shared(REVEAL_KEY));
    this.revealSeen = revealSeenState?.at ?? 0;
    this.activeFileSeen = null;
  },

  /** @param {any} cx @this {any} */
  followReveal(cx) {
    /** @type {RevealState|null|undefined} */
    const reveal = /** @type {RevealState|null|undefined} */ (shared(REVEAL_KEY));
    if (reveal && reveal.at !== this.revealSeen && this.revealPath(reveal.abs, cx, null)) {
      this.revealSeen = reveal.at;
    }
    this.followActiveFile(cx);
  },

  // Reveals the active file only when it changed. Refresh does not reveal: it keeps the user's collapsed folders collapsed.
  /** @param {any} cx @this {any} */
  followActiveFile(cx) {
    if (getSetting("explorer", "autoReveal", true) === false) {
      return;
    }
    const active = activeFilePath();
    if (!active || active.abs === this.activeFileSeen) {
      return;
    }
    if (this.revealPath(active.abs, cx, active.on)) {
      this.activeFileSeen = active.abs;
    }
  },

  // The palette "Reveal Active File in Explorer": reveals the active file whatever explorer.autoReveal says.
  /** @param {any} cx @this {any} */
  revealActiveFile(cx) {
    const active = activeFilePath();
    if (!active) {
      return;
    }
    if (this.revealPath(active.abs, cx, active.on)) {
      this.activeFileSeen = active.abs;
    }
  },

  // False when no workspace folder holds `abs`.
  /** @param {string} abs @param {any} cx @param {string|null} on @returns {boolean} @this {any} */
  revealPath(abs, cx, on = null) {
    const root = (this.ws?.roots ?? []).filter((/** @type {RevealRoot} */ candidate) => (candidate.on ?? null) === on && abs.startsWith(`${candidate.path.replace(/\/$/, "")}/`))
      .sort((/** @type {RevealRoot} */ a, /** @type {RevealRoot} */ b) => b.path.length - a.path.length)[0];
    if (!root) {
      return false;
    }
    const rel = abs.slice(root.path.replace(/\/$/, "").length + 1);
    const dirs = ["", ...parentDirs(rel)];
    dirs.forEach((dir) => this.open.add(entryKey(root.path, dir)));
    this.selected = entryKey(root.path, rel);
    this.selection = new Set([this.selected]);
    this.anchor = this.selected;
    this.revealKey = this.selected;
    cx.spawn(async (/** @type {any} */ cx) => {
      for (const dir of dirs) {
        if (!this.entries.has(entryKey(root.path, dir))) {
          await this.loadDir(root.path, dir).catch(() => {});
        }
      }
      cx.notify();
    });
    return true;
  },

  // From pushRootTree: the row about to be pushed at `index` shows `key`.
  /** @param {string} key @param {number} index @this {any} */
  noteRevealRow(key, index) {
    if (key === this.revealKey) {
      this.revealIndex = index;
    }
  },

  // After the body's rows are in: scroll the revealed one into view (`before`: children above them).
  /** @param {number} before @this {any} */
  scrollToReveal(before) {
    if (this.revealIndex === undefined || this.revealIndex === null) {
      return;
    }
    this.bodyScroll.scroll_to_item(before + this.revealIndex);
    this.revealIndex = null;
    this.revealKey = null;
  },
};
