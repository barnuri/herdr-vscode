import test from "node:test";
import assert from "node:assert/strict";
import { blockedFeatureRegistrations, blockedOwnerRegistration } from "../shared/blocked-features.js";
import { buildBlockedRegistrations } from "../shared/blocked-wiring.js";

const enabled = () => true;

function futureHost() {
  const calls = [];
  return {
    calls,
    host: {
      openDebugAdapter(options) {
        calls.push(["debug", options]);
        return { send() {}, close() {} };
      },
      editor: {
        onDidChangeSelection(listener) {
          calls.push(["selection", listener]);
          return () => {};
        },
        positionOf(editor) {
          calls.push(["position", editor]);
          return { line: 7, column: 3 };
        },
        setDecorations(editor, decorations) {
          calls.push(["decorations", editor, decorations]);
        },
      },
      notebooks: {
        openKernel(spec) {
          calls.push(["kernel", spec]);
          return { send() {}, close() {} };
        },
      },
      webview: {
        render(html, sandbox) {
          calls.push(["render", html, sandbox]);
          return { close() {} };
        },
      },
    },
  };
}

test("future host registers commands, views, edits and status items", async () => {
  const { host, calls } = futureHost();
  const registrations = blockedFeatureRegistrations(host, enabled);
  assert.equal(registrations.debug.commands.length, 7);
  assert.equal(registrations.debug.views[0].id, "debug");
  assert.equal(registrations.editorIntegrations.commands.length, 5);
  assert.equal(registrations.notebooks.views[0].id, "notebook");
  assert.equal(registrations.debug.statusItems[0].id, "debug-session");

  const session = await registrations.debug.capability.open({ name: "fake" });
  registrations.editorIntegrations.capability.setDecorations("editor-1", [{ kind: "gutter", line: 7 }]);
  const kernel = registrations.notebooks.capability.openKernel({ name: "python" });
  registrations.notebooks.capability.render("<pre>ok</pre>", "strict");
  assert.ok(session);
  assert.ok(kernel);
  assert.deepEqual(calls.map(([kind]) => kind), ["debug", "decorations", "kernel", "render"]);
});

test("real null host registers nothing and does not open, render or subscribe", () => {
  const registrations = blockedFeatureRegistrations({}, enabled);
  assert.deepEqual(registrations, { debug: null, editorIntegrations: null, notebooks: null });
  assert.equal(blockedOwnerRegistration("debug", {}, enabled), null);
  assert.equal(blockedOwnerRegistration("editorIntegrations", {}, enabled), null);
  assert.equal(blockedOwnerRegistration("notebooks", {}, enabled), null);
});

test("disabled toggles suppress complete future capabilities", () => {
  const { host } = futureHost();
  const registrations = blockedFeatureRegistrations(host, (feature) => feature !== "notebooks");
  assert.ok(registrations.debug);
  assert.ok(registrations.editorIntegrations);
  assert.equal(registrations.notebooks, null);
});

test("registration projection makes command ownership explicit", () => {
  const registrations = buildBlockedRegistrations({ debug: {}, editorIntegrations: {}, notebooks: {} });
  assert.deepEqual(registrations.debug.views[0].sections, ["variables", "watch", "callStack", "breakpoints", "console", "loadedScripts"]);
  assert.ok(registrations.editorIntegrations.decorations.includes("breakpoint"));
  assert.ok(registrations.notebooks.commands.some((command) => command.id === "notebook.showVariables"));
});
