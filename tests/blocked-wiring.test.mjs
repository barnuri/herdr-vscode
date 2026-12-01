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
import fs from "node:fs";
import {
  blockedAccessibilityView,
  blockedProductIcon,
  lockBlockedGroup,
  registeredBlockedCommands,
  runBlockedCommand,
  sendBlockedModalInput,
  setBlockedEditorDecorations,
  watchBlockedTerminal,
} from "../shared/blocked-wiring-core.js";
import { modalInputCapability } from "../shared/caps-blocked-modal-input.js";
import { editorDecorationsCapability } from "../shared/caps-blocked-editor.js";
import { mergeEditorCapability } from "../shared/caps-blocked-merge.js";
import { terminalEventsCapability } from "../shared/caps-blocked-terminal.js";
import { extensionLifecycleCapability } from "../shared/caps-blocked-extensions.js";
import { workbenchLayoutCapability } from "../shared/caps-blocked-workbench.js";
import { accessibilityCapability } from "../shared/caps-blocked-accessibility.js";
import { productIconCapability } from "../shared/caps-blocked-icons.js";

const futureHost = (calls) => ({
  setEditorDecorations: (...args) => calls.push(["decorations", ...args]),
  editorGroups: () => [{ id: "one" }],
  setEditorGroupLayout: (...args) => calls.push(["layout", ...args]),
  watchTerminal: (...args) => calls.push(["terminal", ...args]),
  extensions: {
    query: (...args) => { calls.push(["query", ...args]); return { items: [{ id: "x", name: "X" }] }; },
    install: (...args) => calls.push(["install", ...args]),
    uninstall: (...args) => calls.push(["uninstall", ...args]),
    setEnabled: (...args) => calls.push(["enabled", ...args]),
    importPackage: (...args) => calls.push(["import", ...args]),
  },
  windows: { open: (...args) => calls.push(["window", ...args]) },
  setEditorGroupState: (...args) => calls.push(["group", ...args]),
  accessibility: () => ({ screenReader: true, dimUnfocused: 0.2 }),
  accessibleView: (...args) => calls.push(["accessible", ...args]),
  productIconTheme: () => ({ save: "disk" }),
  modalInputState: () => ({ mode: "normal" }),
  modalInput: (...args) => calls.push(["modal", ...args]),
});

function futureCapabilities(host) {
  return {
    editor: editorDecorationsCapability(host),
    merge: mergeEditorCapability(host),
    terminal: terminalEventsCapability(host),
    extensions: extensionLifecycleCapability(host),
    workbench: workbenchLayoutCapability(host),
    accessibility: accessibilityCapability(host),
    icons: productIconCapability(host),
    modalInput: modalInputCapability(host),
  };
}

test("fake future adapter registers and runs blocked commands", async () => {
  const calls = [];
  const capabilities = futureCapabilities(futureHost(calls));
  assert.equal(registeredBlockedCommands(capabilities).length, 10);
  assert.deepEqual(await runBlockedCommand(capabilities, { command: "view.showExtensionsMarketplace", query: "vim" }), [{ id: "x", name: "X", description: "", version: "", prerelease: false }]);
  await runBlockedCommand(capabilities, { command: "extension.enable", id: "x" });
  await runBlockedCommand(capabilities, { command: "window.openFloating", key: "editor", size: { width: 100 } });
  assert.ok(calls.some(([name]) => name === "enabled"));
  assert.ok(calls.some(([name]) => name === "window"));
});

test("fake future adapter activates rendering, events, layout and modal edits", () => {
  const calls = [];
  const capabilities = futureCapabilities(futureHost(calls));
  setBlockedEditorDecorations(capabilities, "editor-1", "<<<<<<< HEAD\n=======\n  watchBlockedTerminal(capabilities, "terminal-1", () => {});
  lockBlockedGroup(capabilities, [{ id: "one" }], "one", true);
  assert.deepEqual(blockedAccessibilityView(capabilities), { enabled: true, verbosity: "focused", opacity: 0.35 });
  assert.equal(blockedProductIcon(capabilities, "save", "fallback"), "disk");
  sendBlockedModalInput(capabilities, capabilities.modalInput.state(), "i");
  assert.deepEqual(calls.map(([name]) => name), ["decorations", "terminal", "group", "modal"]);
});

test("owning mods import the facade and gate future registrations", () => {
  const owners = {
    "mods/herdr-vscode-files/preview.js": ["blockedFeatureCapabilities", "setBlockedEditorDecorations", "sendBlockedModalInput"],
    "mods/herdr-vscode-changes/main.js": ["blockedFeatureCapabilities", "runBlockedCommand"],
    "mods/herdr-vscode-panel/main.js": ["blockedTerminalEvents", "watchBlockedTerminal"],
    "mods/herdr-vscode-activity/main.js": ["blockedFeatureCapabilities", "blockedAccessibilityView", "runBlockedCommand"],
    "mods/herdr-vscode-tabs/main.js": ["blockedFeatureCapabilities", "runBlockedCommand"],
    "mods/herdr-vscode-icons/main.js": ["blockedFeatureCapabilities", "blockedProductIcon"],
  };
  for (const [file, markers] of Object.entries(owners)) {
    const source = fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    for (const marker of markers) {
      assert.match(source, new RegExp(`\\b${marker}\\b`), `${file} wires ${marker}`);
    }
  }
});

test("real null adapters register nothing and stay inert", async () => {
  const capabilities = futureCapabilities({});
  assert.deepEqual(registeredBlockedCommands(capabilities), []);
  assert.equal(await runBlockedCommand(capabilities, { command: "view.mergeEditor" }), null);
  assert.equal(setBlockedEditorDecorations(capabilities, "e", "text"), null);
  assert.equal(watchBlockedTerminal(capabilities, "t", () => {}), null);
  assert.equal(lockBlockedGroup(capabilities, [{ id: "one" }], "one", true), null);
  assert.equal(blockedAccessibilityView(capabilities), null);
  assert.equal(blockedProductIcon(capabilities, "save", "fallback"), "fallback");
  assert.equal(sendBlockedModalInput(capabilities, {}, "i"), null);
>>>>>>> parity4/w4
});
