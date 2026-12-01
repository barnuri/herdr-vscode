// Follow the OS light / dark appearance (TH-02, VS Code window.autoDetectColorScheme). Herdr does
// not expose the OS scheme, so the activity mod polls `defaults read -g AppleInterfaceStyle`.

export const OS_SCHEME_ARGS = ["read", "-g", "AppleInterfaceStyle"];
export const DEFAULT_LIGHT = "herdr-vscode-light-modern";
export const DEFAULT_DARK = "herdr-vscode-dark-modern";

// `defaults read` prints "Dark" in dark mode and fails (the key is unset) in light mode.
/** @param {{ code?: number, stdout?: string } | null | undefined} result @returns {"dark" | "light" | null} */
export function osScheme(result) {
  if (!result) {
    return null;
  }
  return result.code === 0 && /dark/i.test(result.stdout ?? "") ? "dark" : "light";
}

// The theme to switch to for `scheme`, or null to keep `current`: the current theme already has the
// right lightness, or the preferred theme is not installed.
/**
 * @param {"dark" | "light" | null} scheme @param {string | null | undefined} current
 * @param {{ name: string, light: boolean }[]} list @param {{ light?: string, dark?: string }} [prefs]
 */
export function themeForScheme(scheme, current, list, prefs = {}) {
  if (!scheme) {
    return null;
  }
  const wantLight = scheme === "light";
  const now = list.find((theme) => theme.name === current);
  if (now && now.light === wantLight) {
    return null;
  }
  const preferred = wantLight ? prefs.light || DEFAULT_LIGHT : prefs.dark || DEFAULT_DARK;
  const pick = list.find((theme) => theme.name === preferred) ?? list.find((theme) => theme.light === wantLight);
  return pick && pick.name !== current ? pick.name : null;
}
