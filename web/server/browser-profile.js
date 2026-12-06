// Chromium executable discovery and the private profile directory for the web Browser.
// Pure node: no Playwright import, so tests run with temporary homes and fake executables.
//
// Profile: <home>/.config/herdr-vscode/browser-profile, owned by the service user, mode 0700, no
// symlink anywhere below the home directory. A wrong owner, type or mode is refused, never repaired
// (a repair could follow an attacker-chosen path). The profile holds cookies and local storage.

import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import path from "node:path";

const PROFILE_PARTS = Object.freeze([".config", "herdr-vscode", "browser-profile"]);
const LOCK_NAME = "herdr-engine.lock";
const PRIVATE_DIR_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const RESTRICTIVE_UMASK = 0o077;

export const EXECUTABLE_ENV = "HERDR_BROWSER_EXECUTABLE";

/** Known absolute macOS and Linux install paths, tried last. */
export const KNOWN_EXECUTABLES = Object.freeze([
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
]);

export class BrowserProfileError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = "BrowserProfileError";
    this.code = code;
  }
}

/** @param {string} home */
export const profilePath = (home) => path.join(home, ...PROFILE_PARTS);

/** @param {string} value */
const isAbsoluteFile = (value) => typeof value === "string" && path.isAbsolute(value);

/** @param {string} file */
function isExecutableFile(file) {
  try {
    const stat = statSync(file);
    return stat.isFile() && (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

/**
 * Where Playwright keeps its browsers, derived from the service home, not from a shell.
 * @param {{ home: string, env: Record<string, string | undefined>, platform: string }} input
 */
export function playwrightBrowsersRoot({ home, env, platform }) {
  const fromEnv = env.PLAYWRIGHT_BROWSERS_PATH;
  if (fromEnv && fromEnv !== "0" && isAbsoluteFile(fromEnv)) {
    return fromEnv;
  }
  return platform === "darwin" ? path.join(home, "Library", "Caches", "ms-playwright") : path.join(home, ".cache", "ms-playwright");
}

/**
 * Full Chromium executable paths inside one Playwright browsers root for one revision.
 * @param {string} root @param {string} revision @param {string} platform @param {string} arch
 */
export function playwrightChromiumCandidates(root, revision, platform, arch) {
  const dir = path.join(root, `chromium-${revision}`);
  if (platform === "darwin") {
    const folder = arch === "arm64" ? "chrome-mac-arm64" : "chrome-mac-x64";
    const app = path.join(dir, folder, "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing");
    const legacy = path.join(dir, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium");
    return [app, legacy];
  }
  return [path.join(dir, "chrome-linux64", "chrome"), path.join(dir, "chrome-linux", "chrome")];
}

/**
 * Executable order: explicit env (an invalid value is an error), the Playwright Chromium that
 * matches the pinned revision, then known absolute paths. Never downloads anything.
 * @param {{ home: string, env?: Record<string, string | undefined>, platform?: string, arch?: string, revision?: string | null, isExecutable?: (file: string) => boolean }} input
 * @returns {{ path: string, source: "env" | "playwright" | "system" }}
 */
export function resolveExecutable({ home, env = process.env, platform = process.platform, arch = process.arch, revision = null, isExecutable = isExecutableFile }) {
  const explicit = env[EXECUTABLE_ENV];
  if (explicit !== undefined && explicit !== "") {
    if (!isAbsoluteFile(explicit) || !isExecutable(explicit)) {
      throw new BrowserProfileError("bad-executable", `${EXECUTABLE_ENV} must be an absolute path to an executable file`);
    }
    return { path: explicit, source: "env" };
  }
  if (revision) {
    const root = playwrightBrowsersRoot({ home, env, platform });
    for (const candidate of playwrightChromiumCandidates(root, revision, platform, arch)) {
      if (isExecutable(candidate)) {
        return { path: candidate, source: "playwright" };
      }
    }
  }
  for (const candidate of KNOWN_EXECUTABLES) {
    if (isExecutable(candidate)) {
      return { path: candidate, source: "system" };
    }
  }
  throw new BrowserProfileError("no-browser", `no Chromium found: set ${EXECUTABLE_ENV} or install Playwright Chromium`);
}

/** @param {string} dir @param {number} uid @param {boolean} exactPrivate */
function checkDirectory(dir, uid, exactPrivate) {
  const stat = lstatSync(dir);
  if (stat.isSymbolicLink()) {
    throw new BrowserProfileError("symlink", `${dir} is a symlink`);
  }
  if (!stat.isDirectory()) {
    throw new BrowserProfileError("not-directory", `${dir} is not a directory`);
  }
  if (uid >= 0 && stat.uid !== uid) {
    throw new BrowserProfileError("wrong-owner", `${dir} is not owned by the service user`);
  }
  const mode = stat.mode & 0o777;
  if (exactPrivate ? mode !== PRIVATE_DIR_MODE : (mode & 0o022) !== 0) {
    throw new BrowserProfileError("wrong-mode", `${dir} has mode ${mode.toString(8)}, ${exactPrivate ? "expected 700" : "must not be group or world writable"}`);
  }
}

/**
 * Create the profile directory when it is missing and refuse it when it is not private.
 * Walks every component below `home`. Missing components are created 0700.
 * @param {{ home: string, uid?: number }} input
 * @returns {string} the profile directory
 */
export function prepareProfileDir({ home, uid = typeof process.getuid === "function" ? process.getuid() : -1 }) {
  if (!isAbsoluteFile(home)) {
    throw new BrowserProfileError("bad-home", "home must be an absolute path");
  }
  let current = home;
  PROFILE_PARTS.forEach((part, index) => {
    current = path.join(current, part);
    const last = index === PROFILE_PARTS.length - 1;
    let exists = true;
    try {
      lstatSync(current);
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") {
        throw error;
      }
      exists = false;
    }
    if (!exists) {
      mkdirSync(current, { mode: PRIVATE_DIR_MODE });
    }
    checkDirectory(current, uid, last);
  });
  return current;
}

/** @param {number} pid */
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === "EPERM";
  }
}

/** Profile directories this process holds a lock for. Two engines in one process must not share one. */
const heldInProcess = new Set();

/**
 * One owner per profile: an exclusive lock file holding the owner pid. A lock whose pid is gone is
 * replaced. A live owner makes this throw `profile-busy`. No process is ever killed.
 * @param {string} profileDir
 * @param {{ pid?: number, alive?: (pid: number) => boolean }} [options]
 * @returns {{ release: () => void }}
 */
export function acquireProfileLock(profileDir, { pid = process.pid, alive = isProcessAlive } = {}) {
  const file = path.join(profileDir, LOCK_NAME);
  if (heldInProcess.has(profileDir)) {
    throw new BrowserProfileError("profile-busy", "the browser profile is in use by this service");
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, PRIVATE_FILE_MODE);
      try {
        writeSync(fd, JSON.stringify({ pid, startedAt: Date.now() }));
      } finally {
        closeSync(fd);
      }
      heldInProcess.add(profileDir);
      let released = false;
      return {
        release() {
          if (released) {
            return;
          }
          released = true;
          heldInProcess.delete(profileDir);
          try {
            unlinkSync(file);
          } catch {
            // already gone
          }
        },
      };
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EEXIST") {
        throw error;
      }
    }
    const owner = readLockOwner(file);
    if (owner !== null && alive(owner)) {
      throw new BrowserProfileError("profile-busy", "the browser profile is in use by another process");
    }
    try {
      unlinkSync(file);
    } catch {
      // another process replaced it first: the next attempt decides
    }
  }
  throw new BrowserProfileError("profile-busy", "the browser profile lock could not be taken");
}

/** @param {string} file @returns {number | null} */
function readLockOwner(file) {
  try {
    if (!lstatSync(file).isFile()) {
      return null;
    }
    const value = JSON.parse(readFileSync(file, "utf8"));
    return Number.isInteger(value?.pid) && value.pid > 0 ? value.pid : null;
  } catch {
    return null;
  }
}

/**
 * Run `fn` with a restrictive umask so files Chromium creates in the profile are private, then
 * restore the previous mask. The mask is process-wide, so keep `fn` short (the launch only).
 * @template T @param {() => Promise<T>} fn @param {(mask: number) => number} [setMask]
 */
export async function withRestrictiveUmask(fn, setMask = (mask) => process.umask(mask)) {
  const previous = setMask(RESTRICTIVE_UMASK);
  try {
    return await fn();
  } finally {
    setMask(previous);
  }
}

/** Minimal environment for the browser child: no service tokens or credentials leak into pages. */
const ENV_ALLOWLIST = Object.freeze(["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "TZ", "SHELL", "XDG_RUNTIME_DIR", "DISPLAY"]);

/** @param {Record<string, string | undefined>} env @returns {Record<string, string>} */
export function browserChildEnv(env) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const name of ENV_ALLOWLIST) {
    if (typeof env[name] === "string") {
      out[name] = env[name];
    }
  }
  return out;
}

/** Launch arguments and options that must never appear. The engine refuses a launch that has one. */
const FORBIDDEN_ARGS = Object.freeze(["--no-sandbox", "--disable-setuid-sandbox", "--disable-web-security", "--ignore-certificate-errors", "--allow-running-insecure-content", "--disable-site-isolation-trials", "--remote-debugging-port", "--remote-debugging-address", "--proxy-server", "--proxy-bypass-list", "--proxy-pac-url", "--proxy-auto-detect", "--no-proxy-server", "--host-resolver-rules", "--auth-server-whitelist", "--user-data-dir", "--disable-features"]);

/**
 * Throws when launch options weaken the sandbox or TLS, expose a debugging port, or route around the
 * egress proxy. The proxy option, when present, is the loopback egress proxy with loopback NOT bypassed:
 * `<-loopback>` removes Chromium's implicit loopback and link-local bypass, so those hosts go to the proxy too.
 * `requireProxy` makes a missing proxy an error.
 * @param {{ args?: string[], chromiumSandbox?: boolean, ignoreHTTPSErrors?: boolean, bypassCSP?: boolean, acceptDownloads?: boolean, ignoreDefaultArgs?: unknown, proxy?: { server?: string, bypass?: string } }} options
 * @param {{ requireProxy?: boolean }} [rules]
 */
export function assertSafeLaunchOptions(options, rules = {}) {
  if (options.chromiumSandbox !== true) {
    throw new BrowserProfileError("unsafe-launch", "the Chromium sandbox must stay on");
  }
  if (options.ignoreHTTPSErrors || options.bypassCSP || options.acceptDownloads === true || options.ignoreDefaultArgs) {
    throw new BrowserProfileError("unsafe-launch", "unsafe launch option");
  }
  if (options.proxy === undefined ? rules.requireProxy : !/^http:\/\/127\.0\.0\.1:\d{1,5}$/u.test(String(options.proxy.server)) || options.proxy.bypass !== "<-loopback>") {
    throw new BrowserProfileError("unsafe-launch", "the browser must launch through the loopback egress proxy");
  }
  for (const arg of options.args ?? []) {
    const name = String(arg).split("=")[0];
    if (FORBIDDEN_ARGS.includes(name)) {
      throw new BrowserProfileError("unsafe-launch", `forbidden Chromium argument ${name}`);
    }
  }
}
