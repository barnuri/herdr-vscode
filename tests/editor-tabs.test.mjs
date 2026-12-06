import test from "node:test";
import assert from "node:assert/strict";
import { closeCommandTab, editorTarget, keepEditor, matchingPaneIds, nativeDropIndex, resourceKey } from "../shared/editor-tabs-core.js";
import { stepLocation, visitLocation } from "../shared/nav-core.js";

const first = { root: "/work/project", rel: "lib/file.js" };
const second = { root: "/work/project", rel: "other.js" };

test("Cmd+W keeps the active tab target when Explorer focus has terminal metadata", () => {
  const active = { id: "active", active: true };
  const space = { tabs: [{ id: "other", active: false }, active] };
  assert.equal(closeCommandTab(space, null), active);
  assert.equal(closeCommandTab(space, { terminal: true, pane: "explorer" }), active);
  assert.equal(closeCommandTab(space, { terminal: true }), null);
});

test("editor identity normalizes paths but preserves machine and document kind", () => {
  assert.equal(resourceKey(first), resourceKey({ root: "/work/other/../project/", rel: "./lib//file.js", on: null }));
  assert.notEqual(resourceKey(first), resourceKey({ ...first, on: "remote" }));
  for (const kind of ["untitled", "history", "virtual"]) {
    assert.equal(resourceKey({ ...first, [kind]: true }), null);
  }
});

test("working file matches beat preview reuse, excluding isolated panes", () => {
  const preview = { pane: "preview", value: second, preview: true };
  const kept = { pane: "kept", value: first, preview: false };
  const remote = { pane: "remote", value: { ...first, on: "remote" }, preview: false };
  const isolated = { pane: "wait", value: first, isolated: true, preview: false };
  const editors = [preview, isolated, remote, kept];
  assert.equal(editorTarget(editors, first, false, "preview"), kept);
  assert.equal(editorTarget(editors, remote.value, true, null), remote);
  assert.equal(editorTarget(editors, { ...second, rel: "new.js" }, false, null), preview);
  assert.equal(editorTarget(editors, { ...second, rel: "new.js" }, true, null), null);
  assert.equal(editorTarget([{ ...preview, dirty: true }], first, false, null), undefined);
  assert.equal(editorTarget([isolated], first, false, null), undefined);
  assert.equal(editorTarget(editors, { ...first, virtual: true }, false, null), null);
});

test("managed editor tokens identify the exact split; ambiguous legacy props stay ambiguous", () => {
  const props = { mode: "view", file: first };
  const node = (id, props) => ({ id, content: { mod: "herdr-vscode-files", props } });
  const tree = { id: "split", children: [node("p1", props), node("p2", { file: first, mode: "view" }), node("p3", { ...props, editorToken: "token" })] };
  const live = new Set(["p1", "p2", "p3"]);
  assert.deepEqual(matchingPaneIds(tree, live, props), ["p1", "p2"]);
  assert.deepEqual(matchingPaneIds(tree, live, { editorToken: "token" }), ["p3"]);
});

test("Quick Open defaults to kept independently of global preview", () => {
  assert.equal(Boolean(keepEditor(true, false, {})), false);
  assert.equal(keepEditor(true, false, { quickOpen: true }), true);
  assert.equal(keepEditor(true, true, { quickOpen: true }), false);
  assert.equal(keepEditor(false, true, { quickOpen: true }), true);
  assert.equal(keepEditor(true, true, { keep: true }), true);
});

test("Back and Forward retain reused preview resources and same-file jump lines", () => {
  const entry = (value, line) => ({ tab: "preview", key: resourceKey(value), value, line });
  let history = visitLocation({ list: [], at: -1 }, entry(first, 1));
  history = visitLocation(history, entry(first, 12));
  history = visitLocation(history, entry(first, 20), true);
  history = visitLocation(history, entry(second, 3), true);
  const back = stepLocation(history, -1, new Set());
  assert.deepEqual(back.list[back.at], entry(first, 20));
  assert.equal(stepLocation(back, -1, new Set()).list[0].line, 12);
  assert.deepEqual(stepLocation(back, 1, new Set()).list[history.at], entry(second, 3));
});

test("drag indices include hidden tabs and account for source removal", () => {
  const ids = ["t1", "a", "t2", "b", "t3", "c"];
  assert.equal(nativeDropIndex(ids, "a", "c", "before"), 5);
  assert.equal(nativeDropIndex(ids, "a", "c", "after"), 6);
  assert.equal(nativeDropIndex(ids, "c", "a", "after"), 3);
  assert.equal(nativeDropIndex(ids, "a", "a", "after"), null);
});
