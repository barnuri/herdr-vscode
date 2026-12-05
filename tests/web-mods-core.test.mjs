import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeHost } from "./fake-host.mjs";
import { activityModel, changesLabel, EMPTY_SHORTCUTS, ICON_SAMPLES, orderActivity, panelLayoutModel, panelModel, panelViewTabs, runWebAction, statusModel, titlebarModel } from "../shared/web-mods-core.js";

test("status change label shows clean only for a known zero", () => {
  assert.equal(changesLabel(0), "clean");
  assert.equal(changesLabel(null), null);
  assert.equal(changesLabel(undefined), null);
  assert.equal(changesLabel(4), "4 changes");
  assert.equal(changesLabel(1), "1 change");
});

test("status model falls back to live git state when the app shared key is missing", () => {
  const host = createFakeHost({ shared: { "herdr-vscode.workspace": { name: "one", roots: [{ name: "one", path: "/one" }] } } });
  assert.equal(statusModel(host).changed, null);
  assert.equal(statusModel(host).branch, null);
  const live = statusModel(host, { branch: "main", ahead: 0, behind: 0, changed: 4 });
  assert.equal(live.branch, "main");
  assert.equal(changesLabel(live.changed), "4 changes");
  const appWins = createFakeHost({ shared: { "herdr-vscode.workspace": { roots: [{ path: "/one" }] }, "herdr-vscode.git": { "/one": { branch: "dev", changed: 1 } } } });
  assert.equal(statusModel(appWins, { branch: "main", changed: 4 }).branch, "dev");
});

test("activity model shows the pending repo count and hides zero", () => {
  assert.equal(activityModel(createFakeHost({ shared: { "herdr-vscode.pending.badge": 2 } })).badges.pending, "2");
  assert.equal(activityModel(createFakeHost({ shared: { "herdr-vscode.pending.badge": 1500 } })).badges.pending, "999+");
  assert.equal(activityModel(createFakeHost({ shared: { "herdr-vscode.pending.badge": null } })).badges.pending, null);
  assert.equal(activityModel(createFakeHost()).badges.pending, null);
});

test("panel view tabs list every view once", () => {
  const ids = panelViewTabs().map(([id]) => id);
  assert.deepEqual(ids, ["problems", "terminal", "ports", "output", "tests"]);
  assert.equal(new Set(ids).size, ids.length);
});

test("activity model exposes every real destination and derives badges", () => {
  const host = createFakeHost({
    shared: {
      "herdr-vscode.workspace": { roots: [{ path: "/r" }] },
      "herdr-vscode.git": { "/r": { changed: 1200 } },
      "herdr-vscode.ci.summary": { "/r": { kind: "failure" } },
    },
    terminals: [{ address: "t1", name: "agent", cwd: "/r", status: "working", live: true, agent: true }],
  });
  const model = activityModel(host);
  assert.equal(model.views.length, 9);
  assert.equal(model.badges.scm, "999+");
  assert.equal(model.badges.ci, "error");
  assert.equal(model.badges.agents, "1");
});

test("activity model badges Source Control from live git when the app key is missing", () => {
  const host = createFakeHost({ shared: { "herdr-vscode.workspace": { roots: [{ path: "/r" }] } } });
  assert.equal(activityModel(host).badges.scm, null);
  assert.equal(activityModel(host, { changed: 4 }).badges.scm, "4");
  assert.equal(activityModel(host, { changed: 0 }).badges.scm, null);
  const appWins = createFakeHost({ shared: { "herdr-vscode.workspace": { roots: [{ path: "/r" }] }, "herdr-vscode.git": { "/r": { changed: 1 } } } });
  assert.equal(activityModel(appWins, { changed: 4 }).badges.scm, "1");
});

test("status and titlebar models read shared state and settings", () => {
  const host = createFakeHost({
    shared: {
      "herdr-vscode.workspace": { name: "repo", roots: [{ name: "repo", path: "/r" }] },
      "herdr-vscode.git": { "/r": { branch: "main", ahead: 2, behind: 1, changed: 3 } },
      "herdr-vscode.checks": { "/r": { items: [{ level: "warning" }] } },
      "herdr-vscode.ports": 2,
    },
    settings: { panel: { visible: false } },
  });
  assert.deepEqual(statusModel(host), { folder: "repo", branch: "main", ahead: 2, behind: 1, changed: 3, errors: 0, warnings: 2, ports: 2 });
  assert.deepEqual(titlebarModel(host), { label: "repo", panelVisible: false, sidebarVisible: true });
});

test("panel model combines shared problems and filtered listening ports", async () => {
  const host = createFakeHost({
    shared: {
      "herdr-vscode.workspace": { roots: [{ name: "repo", path: "/r" }] },
      "herdr-vscode.git": { "/r": { behind: 2 } },
      "herdr-vscode.checks": { "/r": { items: [{ rel: "a.js", line: 4, level: "error", message: "bad" }] } },
    },
    settings: { ports: { visible: ["3000-4000"] } },
    exec: () => ({ stdout: "p1\ncnode\nn127.0.0.1:3000\np2\ncother\nn127.0.0.1:8000\n" }),
  });
  const model = await panelModel(host);
  assert.equal(model.problems.length, 2);
  assert.deepEqual(model.ports.map((port) => port.port), [3000]);
});

test("panel and status models merge LSP diagnostics with task checks on the same root", async () => {
  const host = createFakeHost({
    shared: {
      "herdr-vscode.workspace": { roots: [{ name: "repo", path: "/r" }] },
      "herdr-vscode.checks": { "/r": { items: [{ rel: "a.js", line: 4, level: "error", message: "bad" }] } },
      "herdr-vscode.lsp.diagnostics": { "/r": { "b.ts": [{ rel: "b.ts", line: 2, level: "warning", message: "lsp warn" }] } },
    },
    exec: () => ({ stdout: "" }),
  });
  const model = await panelModel(host);
  assert.deepEqual(model.problems.map((problem) => problem.text).toSorted(), ["a.js:4 bad", "b.ts:2 lsp warn"]);
  assert.deepEqual(statusModel(host), { folder: "repo", branch: null, ahead: 0, behind: 0, changed: null, errors: 1, warnings: 1, ports: 0 });
});

test("shared action model and static presentation data stay host-testable", async () => {
  const host = createFakeHost({ pickedFolder: "/picked" });
  await runWebAction(host, { panel: "ports" });
  await runWebAction(host, { view: "files" });
  assert.equal(host.settings.get("panel", "view"), "ports");
  assert.equal(host.calls.at(-1).type, "pickFolder");
  assert.equal(EMPTY_SHORTCUTS[0].action, "goto");
  assert.equal(ICON_SAMPLES.at(-1)[0], "Dockerfile");
});

// The web button ids in their built-in order (web-shell-core WEB_ACTIVITY_BAR).
const WEB_BUTTONS = ["explorer", "search", "changes", "graph", "ci", "browser", "chat", "running", "scripts", "projects", "pending", "updates"];

test("activity order and hidden follow the app ids, with unknown ids at the built-in position", () => {
  const prefs = {
    order: ["explorer", "running", "search", "scm", "projects", "history", "ci", "ext-pending", "spaces", "agents", "ext-updates"],
    hidden: ["ci"],
  };
  assert.deepEqual(orderActivity(WEB_BUTTONS, prefs), ["explorer", "running", "search", "changes", "projects", "graph", "pending", "updates", "browser", "chat", "scripts"]);
});

test("activity order without prefs keeps the built-in order", () => {
  assert.deepEqual(orderActivity(WEB_BUTTONS, { order: [], hidden: [] }), WEB_BUTTONS);
  assert.deepEqual(orderActivity(WEB_BUTTONS, {}), WEB_BUTTONS);
  assert.deepEqual(orderActivity(["a", "b"], { order: ["b"], hidden: ["a"] }), ["b"]);
});

test("panel layout reads the panel and terminal tab settings with defaults", () => {
  assert.deepEqual(panelLayoutModel(createFakeHost()), { height: 260, terminalTabs: { location: "left", width: 170 } });
  const host = createFakeHost({ settings: { panel: { height: 400 }, terminal: { "tabs.location": "right", "tabs.width": 220 } } });
  assert.deepEqual(panelLayoutModel(host), { height: 400, terminalTabs: { location: "right", width: 220 } });
  const clamped = createFakeHost({ settings: { panel: { height: 5000 }, terminal: { "tabs.width": 2 } } });
  assert.deepEqual(panelLayoutModel(clamped), { height: 2000, terminalTabs: { location: "left", width: 40 } });
});

test("panel model carries the layout settings", async () => {
  const model = await panelModel(createFakeHost({ exec: () => ({ stdout: "" }), settings: { panel: { height: 300 } } }));
  assert.equal(model.height, 300);
  assert.equal(model.terminalTabs.location, "left");
});
