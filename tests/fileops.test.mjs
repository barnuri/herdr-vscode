import { test } from "node:test";
import assert from "node:assert/strict";
import { copyName, pastePlan, lineAnchor, fileWebUrl, remoteLinkItems, autoSaveDue, autoSaveMode, windowDeactivated, trashTargets, selectClick, dropPlan, undoDropSteps, renameSteps } from "../shared/fileops-core.js";
import { filePreviewKind, isCurrentPreview, previewEditability, previewTextResult } from "../shared/fileops-core.js";

test("latest preview rejects a late completion, even after reopening the same resource", async () => {
  const first = { rel: "index.html" };
  const second = { rel: "video.mp4" };
  let file = first;
  let generation = 1;
  let displayed;
  let finishFirst;
  const pending = new Promise((resolve) => { finishFirst = resolve; });
  const load = async (requestedFile, requestGeneration, result) => {
    const value = await result;
    if (isCurrentPreview(requestGeneration, generation, requestedFile, file)) {
      displayed = value;
    }
  };
  const slow = load(first, generation, pending);
  file = second;
  await load(second, ++generation, "video");
  assert.equal(displayed, "video");
  file = first;
  await load(first, ++generation, "new source");
  finishFirst("old source");
  await slow;
  assert.equal(displayed, "new source");
  assert.equal(isCurrentPreview(generation, generation, second, file), false);
});

test("restoring identical text clears missing, binary, and read errors without relayout", () => {
  const text = "same contents";
  for (const failed of [null, "binary\0data", undefined]) {
    assert.ok(previewTextResult(failed, text).problem);
    assert.deepEqual(previewTextResult(text, text), { problem: null, changed: false });
  }
  assert.deepEqual(previewTextResult("", text), { problem: null, changed: true });
  assert.match(previewTextResult(undefined, text, "Text file exceeds 1 MiB").problem, /1 MiB/);
});

test("HTML variants open as source while images, video and Markdown keep their previews", () => {
  for (const path of ["index.html", "view.HTM", "view.xhtml", "app.js"]) {
    assert.equal(filePreviewKind(path), "source");
  }
  assert.equal(filePreviewKind("logo.SVG"), "image");
  assert.equal(filePreviewKind("clip.webm"), "video");
  assert.equal(filePreviewKind("readme.mdx"), "markdown");
});

test("editability distinguishes preview, pending permission, read-only and truncated source", () => {
  const source = { kind: "source", hasText: true, remote: false, markdownSource: false, truncated: false, writable: true };
  assert.equal(previewEditability(source), "editable");
  assert.equal(previewEditability({ ...source, writable: null }), "unchecked");
  assert.equal(previewEditability({ ...source, writable: false }), "read-only");
  assert.equal(previewEditability({ ...source, remote: true }), "read-only");
  assert.equal(previewEditability({ ...source, truncated: true }), "truncated");
  assert.equal(previewEditability({ ...source, hasText: false }), "preview");
  assert.equal(previewEditability({ ...source, kind: "image" }), "preview");
  assert.equal(previewEditability({ ...source, kind: "video" }), "preview");
  assert.equal(previewEditability({ ...source, kind: "markdown" }), "preview");
  assert.equal(previewEditability({ ...source, kind: "markdown", markdownSource: true }), "editable");
});

test("renameSteps handles case-only renames through a temporary path", () => {
  assert.deepEqual(renameSteps("/r/Foo.ts", "foo.ts"), [
    { cmd: "mv", args: ["-n", "/r/Foo.ts", "/r/Foo.ts.__rename_tmp"] },
    { cmd: "mv", args: ["-n", "/r/Foo.ts.__rename_tmp", "/r/foo.ts"] },
  ]);
  assert.deepEqual(renameSteps("/r/a.ts", "b.ts"), [{ cmd: "mv", args: ["-n", "/r/a.ts", "/r/b.ts"] }]);
});

test("trashTargets drops duplicates and paths inside another target", () => {
  assert.deepEqual(trashTargets(["/r/d/a", "/r/d", "/r/b", "/r/b", "/r/dx"]), ["/r/b", "/r/d", "/r/dx"]);
  assert.deepEqual(trashTargets([]), []);
  assert.deepEqual(trashTargets(undefined), []);
});

test("trashTargets: a sibling that sorts between a folder and its child does not hide the child", () => {
  assert.deepEqual(trashTargets(["/r/a", "/r/a-b", "/r/a/c", "/r/a-b/d/e"]), ["/r/a", "/r/a-b"]);
});

test("trashTargets: 20 000 paths in under 500 ms (timing guard, was O(n²))", () => {
  const paths = Array.from({ length: 20000 }, (_unused, index) => `/r/d${index % 100}/f${index}`);
  paths.push("/r/d7");
  // Warm the JIT so measured calls are steady-state, not first-call compilation.
  trashTargets(paths);
  // Take the median of several batches so parallel-suite load cannot turn this
  // performance guard into a flaky test; the limit still catches the old O(n²)
  // behavior.
  const batches = 7;
  const perBatch = [];
  for (let batch = 0; batch < batches; batch++) {
    const started = performance.now();
    const kept = trashTargets(paths);
    perBatch.push(performance.now() - started);
    assert.equal(kept.length, 20000 - 200 + 1);
  }
  perBatch.sort((a, b) => a - b);
  const median = perBatch[batches >> 1];
  assert.ok(median < 500, `took ${median.toFixed(1)} ms (median of ${batches} batches)`);
});

test("selectClick: plain, cmd toggle, shift range", () => {
  const order = ["a", "b", "c", "d"];
  const plain = selectClick({ selection: new Set(["a", "b"]), anchor: "a", order, key: "c" });
  assert.deepEqual([...plain.selection], ["c"]);
  assert.equal(plain.anchor, "c");
  const added = selectClick({ selection: new Set(["a"]), anchor: "a", order, key: "c", cmd: true });
  assert.deepEqual([...added.selection].sort(), ["a", "c"]);
  const removed = selectClick({ selection: added.selection, anchor: "c", order, key: "a", cmd: true });
  assert.deepEqual([...removed.selection], ["c"]);
  const range = selectClick({ selection: new Set(["d"]), anchor: "d", order, key: "b", shift: true });
  assert.deepEqual([...range.selection], ["b", "c", "d"]);
  assert.equal(range.anchor, "d");
  const noAnchor = selectClick({ selection: new Set(), anchor: null, order, key: "b", shift: true });
  assert.deepEqual([...noAnchor.selection], ["b"]);
});

test("copyName picks the first free copy name", () => {
  assert.equal(copyName("a.txt", new Set(["a.txt"])), "a copy.txt");
  assert.equal(copyName("a.txt", new Set(["a.txt", "a copy.txt"])), "a copy 2.txt");
  assert.equal(copyName(".env", new Set()), ".env copy");
});

test("pastePlan resolves the target and conflicts", () => {
  assert.deepEqual(pastePlan({ path: "/r/a.txt" }, "/r/d", ["b"]), { source: "/r/a.txt", target: "/r/d/a.txt", move: false, conflict: false });
  assert.equal(pastePlan({ path: "/r/a.txt", cut: true }, "/r/d", ["a.txt"]).conflict, true);
  assert.equal(pastePlan({ path: "/r/a.txt" }, "/r", ["a.txt"]).target, "/r/a copy.txt");
  assert.equal(pastePlan({ path: "/r/a.txt", cut: true }, "/r", ["a.txt"]).skip, true);
  assert.equal(pastePlan({ path: "/r/d", cut: true }, "/r/d/e", []).skip, true);
  assert.equal(pastePlan(null, "/r", []).skip, true);
});

test("remote file links carry the line anchor of each host", () => {
  assert.equal(lineAnchor("github", { start: 5 }), "#L5");
  assert.equal(lineAnchor("github", { start: 5, end: 9 }), "#L5-L9");
  assert.equal(lineAnchor("gitlab", { start: 5, end: 9 }), "#L5-9");
  assert.equal(lineAnchor("github", null), "");
  assert.equal(fileWebUrl({ host: "github.com", path: "o/r" }, "main", "src/a b.js", { start: 3 }), "https://github.com/o/r/blob/main/src/a%20b.js#L3");
  assert.equal(fileWebUrl({ host: "gitlab.example.com", path: "g/r" }, "feat/x", "a.js"), "https://gitlab.example.com/g/r/-/blob/feat/x/a.js");
  assert.equal(fileWebUrl({ host: "example.com", path: "o/r" }, "main", "a.js"), null);
  assert.equal(fileWebUrl(null, "main", "a.js"), null);
});

test("remote link rows: one plain pair, or the default branch and the side branch by name", () => {
  const one = remoteLinkItems([{ ref: "master", url: "u1" }]);
  assert.deepEqual(one.map((item) => [item.kind, item.label, item.url]), [
    ["open", "Git: Open Remote Link", "u1"],
    ["copy", "Git: Copy Remote Link", "u1"],
  ]);
  const two = remoteLinkItems([{ ref: "master", url: "u1" }, { ref: "feat/x", url: "u2" }]);
  assert.deepEqual(two.map((item) => [item.kind, item.label, item.url]), [
    ["open", "Git: Open master Remote Link", "u1"],
    ["open", "Git: Open feat/x Remote Link", "u2"],
    ["copy", "Git: Copy master Remote Link", "u1"],
    ["copy", "Git: Copy feat/x Remote Link", "u2"],
  ]);
  assert.equal(new Set(two.map((item) => item.id)).size, 4);
  assert.deepEqual(remoteLinkItems([{ ref: "master", url: null }]), []);
  assert.deepEqual(remoteLinkItems(null), []);
});

test("auto save separates delay, editor blur and window deactivation", () => {
  const base = { mode: "afterDelay", dirty: true, writable: true, editedAt: 1000 };
  assert.equal(autoSaveDue({ ...base, now: 1500 }), false);
  assert.equal(autoSaveDue({ ...base, now: 2000 }), true);
  assert.equal(autoSaveDue({ ...base, now: 1100, delay: 100 }), true);
  assert.equal(autoSaveDue({ ...base, now: 9000, trigger: "blur" }), false);
  assert.equal(autoSaveDue({ ...base, mode: "onFocusChange", now: 1100, trigger: "blur" }), true);
  assert.equal(autoSaveDue({ ...base, mode: "onFocusChange", now: 9000, trigger: "window" }), false);
  assert.equal(autoSaveDue({ ...base, mode: "onWindowChange", now: 1100, trigger: "window" }), true);
  assert.equal(autoSaveDue({ ...base, mode: "onWindowChange", now: 9000, trigger: "blur" }), false);
  assert.equal(autoSaveDue({ ...base, mode: "off", now: 9000 }), false);
  assert.equal(autoSaveDue({ ...base, mode: "unknown", now: 9000 }), false);
  assert.equal(autoSaveDue({ ...base, writable: false, now: 9000 }), false);
  assert.equal(autoSaveDue({ ...base, dirty: false, now: 9000 }), false);
  assert.equal(autoSaveMode(undefined), "afterDelay");
  assert.equal(windowDeactivated(true, false), true);
  assert.equal(windowDeactivated(false, false), false);
  assert.equal(windowDeactivated(undefined, false), false);
});

test("auto save skips the same failed buffer but can save a new edit", () => {
  const base = { mode: "afterDelay", dirty: true, writable: true, editedAt: 0, now: 2000, failedText: "draft" };
  assert.equal(autoSaveDue({ ...base, text: "draft" }), false);
  assert.equal(autoSaveDue({ ...base, text: "revised draft" }), true);
  assert.equal(autoSaveDue({ ...base, text: "revised draft", blocked: true }), false);
});

test("dropPlan moves the outermost sources and flags conflicts", () => {
  const plan = dropPlan(["/r/a.txt", "/r/d", "/r/d/x.txt"], "/r/e", { names: ["a.txt"] });
  assert.deepEqual(plan.moves, [
    { from: "/r/a.txt", to: "/r/e/a.txt", conflict: true },
    { from: "/r/d", to: "/r/e/d", conflict: false },
  ]);
  assert.deepEqual(plan.conflicts, [plan.moves[0]]);
  assert.deepEqual(plan.rejected, []);
});

test("dropPlan refuses a folder into itself, its child, and a move to the same folder", () => {
  const plan = dropPlan(["/r/d", "/r/e/f.txt"], "/r/d/sub");
  assert.deepEqual(plan.moves, [{ from: "/r/e/f.txt", to: "/r/d/sub/f.txt", conflict: false }]);
  assert.equal(plan.rejected[0].from, "/r/d");
  assert.equal(dropPlan(["/r/d"], "/r/d").moves.length, 0);
  const same = dropPlan(["/r/e/f.txt"], "/r/e", { names: ["f.txt"] });
  assert.deepEqual(same.moves, []);
  assert.equal(same.rejected[0].reason, "already there");
});

test("dropPlan with copy makes a copy name in the same folder and refuses two items of one name", () => {
  const copy = dropPlan(["/r/a.txt"], "/r", { copy: true, names: ["a.txt"] });
  assert.deepEqual(copy.moves, [{ from: "/r/a.txt", to: "/r/a copy.txt", conflict: false }]);
  const twins = dropPlan(["/x/a.txt", "/y/a.txt"], "/r");
  assert.equal(twins.moves.length, 1);
  assert.equal(twins.rejected.length, 1);
  assert.deepEqual(dropPlan([], "/r"), { moves: [], rejected: [], conflicts: [] });
});

test("pastePlan and dropPlan refuse to replace a folder that holds the source", () => {
  const reason = "an item can't replace a folder that holds it";
  assert.deepEqual(pastePlan({ path: "/r/a/x/x", cut: true }, "/r/a", ["x"]), { skip: true, reason });
  assert.deepEqual(pastePlan({ path: "/r/a/x/x" }, "/r/a", ["x"]), { skip: true, reason });
  for (const copy of [false, true]) {
    const plan = dropPlan(["/r/a/x/x"], "/r/a", { copy, names: ["x"] });
    assert.deepEqual(plan.moves, []);
    assert.deepEqual(plan.rejected, [{ from: "/r/a/x/x", reason }]);
  }
  assert.equal(dropPlan(["/r/a/x/x"], "/r/a", { names: [] }).moves.length, 1);
});

test("undoDropSteps reverses moves in reverse order and trashes copies", () => {
  const moves = [{ from: "/r/a", to: "/r/d/a" }, { from: "/r/b", to: "/r/d/b" }];
  assert.deepEqual(undoDropSteps({ moves }), [
    { cmd: "mv", args: ["-n", "/r/d/b", "/r/b"] },
    { cmd: "mv", args: ["-n", "/r/d/a", "/r/a"] },
  ]);
  assert.deepEqual(undoDropSteps({ moves, copy: true }), [{ cmd: "trash", args: ["-v", "/r/d/a", "/r/d/b"] }]);
  assert.deepEqual(undoDropSteps(null), []);
});
