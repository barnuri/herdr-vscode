// Assumed Herdr API: herdr editor.navigation provides showPeek(items), showInlineChat(model), and showReview(items).
// The current herdr.d.ts exposes none of these operations, so this adapter returns null.
export function editorNavigationCapability(api) {
  const navigation = api?.editor?.navigation;
  if (!navigation || typeof navigation.showPeek !== "function" || typeof navigation.showInlineChat !== "function" || typeof navigation.showReview !== "function") {
    return null;
  }
  return navigation;
}
