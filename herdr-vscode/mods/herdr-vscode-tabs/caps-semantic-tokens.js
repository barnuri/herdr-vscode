export function semanticTokenCapability(api) {
  const editor = api?.editor;
  if (!editor?.capabilities?.includes("semanticTokens") || typeof editor.setSemanticTokens !== "function") {
    return null;
  }
  return editor;
}
