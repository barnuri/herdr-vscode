// Assumed Herdr API: editor capability exposes one of "popup", "hover", "inlineWidget", "decoration", or "ghostText"
// with methods bindPopup(owner, slot), showPopup(model), showInline(range, content), decorate(spans), and ghost(range, text).
// Today no editor method in herdr.d.ts or gpui-kit.d.ts provides these hooks, so this returns null.
export function editorLanguageCapability(api, name) {
  const editor = api?.editor;
  const supported = { popup: "popup", hover: "hover", inlineWidget: "inlineWidget", decoration: "decoration", ghostText: "ghostText" };
  const capability = supported[name];
  if (!capability || typeof editor !== "object" || editor === null || !Array.isArray(editor.capabilities)) {
    return null;
  }
  if (!editor.capabilities.includes(capability)) {
    return null;
  }
  const requiredMethods = {
    popup: "showPopup",
    hover: "showPopup",
    inlineWidget: "showInline",
    decoration: "decorate",
    ghostText: "ghost",
  };
  return typeof editor[requiredMethods[capability]] === "function" ? editor : null;
}

export function languagePopupCapability(api) {
  return editorLanguageCapability(api, "popup");
}

export function languageHoverCapability(api) {
  return editorLanguageCapability(api, "hover");
}

export function inlineWidgetCapability(api) {
  return editorLanguageCapability(api, "inlineWidget");
}

export function decorationCapability(api) {
  return editorLanguageCapability(api, "decoration");
}

export function ghostTextCapability(api) {
  return editorLanguageCapability(api, "ghostText");
}
