export const DEFAULT_BROWSER_URL = "https://github.com";
export const MAX_BROWSER_HISTORY = 50;

/** @param {string} input @param {string} [fallback] */
export function normalizeBrowserUrl(input, fallback = DEFAULT_BROWSER_URL) {
  const raw = String(input ?? "").trim() || fallback;
  const candidate = /^[a-z][a-z\d+.-]*:/iu.test(raw) ? raw : `https://${raw}`;
  const parsed = new URL(candidate);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("browser: only http and https URLs are supported");
  }
  parsed.hash = "";
  return parsed.href;
}

/** @param {string} value */
function encodeUtf8Base64Url(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

/** @param {string} value */
function decodeUtf8Base64Url(value) {
  const base64 = String(value).replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}

/** @param {string} origin */
export function encodeBrowserOrigin(origin) {
  const normalized = normalizeBrowserUrl(origin);
  return encodeUtf8Base64Url(new URL(normalized).origin);
}

/** @param {string} encoded */
export function decodeBrowserOrigin(encoded) {
  const origin = decodeUtf8Base64Url(encoded);
  const parsed = new URL(origin);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:" || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("browser: invalid encoded origin");
  }
  return parsed.origin;
}

/** @param {string} input @param {string} [baseOrigin] */
export function browserProxyUrl(input, baseOrigin = DEFAULT_BROWSER_URL) {
  const target = normalizeBrowserUrl(input, baseOrigin);
  const parsed = new URL(target);
  return `/browser/${encodeBrowserOrigin(parsed.origin)}${parsed.pathname}${parsed.search}`;
}

/** @param {string[]} history @param {string} url */
export function pushBrowserHistory(history, url) {
  if (!url) {
    return [...history];
  }
  const next = history.at(-1) === url ? [...history] : [...history, url];
  return next.length > MAX_BROWSER_HISTORY ? next.slice(-MAX_BROWSER_HISTORY) : next;
}

/**
 * @param {{ open(url: string): Promise<string>, title?(url: string): string }} host
 * @param {{ initialUrl?: string, maxHistory?: number }} [options]
 */
export function createBrowserViewModel(host, { initialUrl = DEFAULT_BROWSER_URL } = {}) {
  let url = normalizeBrowserUrl(initialUrl);
  let history = [url];
  let busy = false;
  let error = "";
  let title = "Browser";

  const snapshot = () => ({ url, title, busy, error, canBack: history.length > 1, canForward: false });

  return {
    snapshot,
    /** @param {unknown} input */
    async navigate(input) {
      busy = true;
      error = "";
      try {
        const next = normalizeBrowserUrl(String(input), url);
        const renderedUrl = await host.open(next);
        history = pushBrowserHistory(history, renderedUrl);
        url = renderedUrl;
        title = host.title?.(url) || new URL(url).hostname;
      } catch (failure) {
        error = String(failure instanceof Error ? failure.message : failure);
      } finally {
        busy = false;
      }
      return snapshot();
    },
  };
}
