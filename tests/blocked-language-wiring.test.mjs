import test from "node:test";
import assert from "node:assert/strict";
import { clearBlockedFeatureHosts, installBlockedFeatureHost, installBlockedFeatureToggle, blockedLanguageService, blockedLanguageUi, blockedEditorNavigation } from "../shared/blocked-features.js";
import { languageRegistrations, preparedLanguageRuntime, preparedQuickFixRuntime, preparedReviewRuntime } from "../shared/blocked-feature-wiring.js";
import { filesPreparedCommands } from "../shared/blocked-feature-palettes.js";

const fakeEditor = () => {
  let text = "abxx";
  const editor = {
    capabilities: ["popup", "hover", "inlineWidget", "decoration", "ghostText"],
    value: () => text,
    replace: (next) => { text = next; },
    set_selected_range: () => {},
    shown: [],
    showPopup: (value) => editor.shown.push(["popup", value]),
    showInline: (range, value) => editor.shown.push(["inline", range, value]),
    decorate: (value) => editor.shown.push(["decorate", value]),
    ghost: (range, value) => editor.shown.push(["ghost", range, value]),
  };
  return editor;
};

const futureHost = () => {
  const editor = fakeEditor();
  return {
    editor: { ...editor, navigation: { showPeek: (items) => editor.shown.push(["peek", items]), showInlineChat: (model) => editor.shown.push(["chat", model]), showReview: (items) => editor.shown.push(["review", items]) } },
    languageService: { create() {} },
    shown: editor.shown,
  };
};

test.afterEach(() => clearBlockedFeatureHosts());

test("real null adapters register nothing", () => {
  installBlockedFeatureToggle(() => true);
  assert.equal(blockedLanguageService(), null);
  assert.equal(blockedLanguageUi("popup"), null);
  assert.deepEqual(languageRegistrations({ service: blockedLanguageService(), ui: blockedLanguageUi("popup") }), []);
});

test("fake future adapters register, render and apply edits", () => {
  const host = futureHost();
  installBlockedFeatureToggle(() => true);
  installBlockedFeatureHost("languageIntelligence", host);
  const service = blockedLanguageService();
  const ui = blockedLanguageUi("popup");
  assert.ok(service);
  assert.ok(ui);
  const registrations = languageRegistrations({ service, ui });
  assert.ok(registrations.some((entry) => entry.id === "showCompletions"));
  assert.ok(filesPreparedCommands().some((entry) => entry.id === "goToTypeDefinition"));
  assert.ok(filesPreparedCommands().some((entry) => entry.id === "showCompletions"));
  const runtime = preparedLanguageRuntime({ service, ui }, host.editor, {
    path: "/r/a.ts", position: { line: 0, character: 4 }, range: { start: { line: 0, character: 2 }, end: { line: 0, character: 4 } },
    completion: [{ label: "cat", textEdit: { range: { start: { line: 0, character: 2 }, end: { line: 0, character: 4 } }, newText: "cat" } }],
    hover: { contents: "docs" }, signatures: { signatures: [{ label: "run()" }] },
    actions: [], inlays: [], tokens: { data: [] }, legend: {}, lenses: [], hierarchy: [], root: "/r", suggestion: "abxx!",
  });
  assert.ok(runtime.models.completion.length);
  assert.ok(host.shown.some(([kind]) => kind === "popup"));
  preparedQuickFixRuntime(ui, { actions: [{ title: "Fix", edit: {}, textEdit: { range: { start: { line: 0, character: 2 }, end: { line: 0, character: 4 } }, newText: "cat" } }] }, host.editor);
  assert.equal(host.editor.value(), "abcat");
});

test("fake navigation renders peek and review UI", () => {
  const host = futureHost();
  installBlockedFeatureToggle(() => true);
  installBlockedFeatureHost("editorInlineUi", host);
  const navigation = blockedEditorNavigation();
  assert.ok(navigation);
  preparedReviewRuntime(navigation, [{ id: "r", line: 2, body: "check" }]);
  assert.ok(host.shown.some(([kind]) => kind === "review"));
});
