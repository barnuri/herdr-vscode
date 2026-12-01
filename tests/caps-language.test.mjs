import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decorationCapability, editorLanguageCapability, ghostTextCapability, inlineWidgetCapability,
  languageHoverCapability, languagePopupCapability,
} from "../shared/caps-language-ui.js";
import { languageServiceCapability } from "../shared/caps-language-service.js";
import { editorNavigationCapability } from "../shared/caps-editor-navigation.js";
import { commandForCapability, ghostTextState, insertGhostText, reviewDecorations } from "../shared/editor-cap-core.js";

const settingValue = (_section, feature) => feature !== "off";

test("all missing APIs are unavailable today", () => {
  assert.equal(editorLanguageCapability({}, "popup"), null);
  assert.equal(languageServiceCapability({}), null);
  assert.equal(editorNavigationCapability({}), null);
});

test("future UI API shape is feature-detected", () => {
  const editor = { capabilities: ["popup", "hover", "inlineWidget", "decoration", "ghostText"], showPopup() {}, showInline() {}, decorate() {}, ghost() {} };
  const api = { editor };
  assert.equal(languagePopupCapability(api), editor);
  assert.equal(languageHoverCapability(api), editor);
  assert.equal(inlineWidgetCapability(api), editor);
  assert.equal(decorationCapability(api), editor);
  assert.equal(ghostTextCapability(api), editor);
});

test("future service and navigation adapters expose their assumed API", () => {
  const languageService = { create() {} };
  const navigation = { showPeek() {}, showInlineChat() {}, showReview() {} };
  assert.equal(languageServiceCapability({ languageService }), languageService);
  assert.equal(editorNavigationCapability({ editor: { navigation } }), navigation);
});

test("feature gate requires setting and capability", () => {
  assert.equal(commandForCapability(() => ({}), settingValue, "completion", "open"), "open");
  assert.equal(commandForCapability(() => null, settingValue, "completion", "open"), null);
  assert.equal(commandForCapability(() => ({}), settingValue, "off", "open"), null);
});

test("review, peek and ghost-text models stay pure", () => {
  assert.equal(reviewDecorations([{ id: "b", line: 3 }, { id: "a", line: 1 }])[0].id, "a");
  assert.deepEqual(ghostTextState("co", "const"), { text: "const", suffix: "nst", accepts: true });
  assert.deepEqual(insertGhostText("foo()", { start: 4, end: 4 }, "bar"), { text: "foo(bar)", selection: 7 });
});
