// Files on another machine (a space's `machine`), reached only through a program run there. Pure
// logic: the caller passes its own `exec(command, args)` already bound to the machine, so the same
// code serves the desktop mods (herdr `exec` with `on`) and the web host (`hc exec --on`).

/** @typedef {{ code: number, stdout: string, stderr: string }} RunResult */
/** @typedef {(command: string, args: string[]) => Promise<RunResult>} RunOn */

/** Raw bytes per write call: 45000 bytes are 60000 base64 characters, under the 128 KiB limit of one argument. */
export const WRITE_CHUNK_BYTES = 45000;

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Lists a folder as `d\0name\0f\0name\0...` (read by shared/host.js parseListing). `$1`: the folder. */
export const LIST_SCRIPT = [
  'cd -- "$1" || exit 2; n=0',
  'for p in * .[!.]* ..?*; do [ -e "$p" ] || [ -L "$p" ] || continue',
  `if [ -d "$p" ]; then printf 'd\\0%s\\0' "$p"; else printf 'f\\0%s\\0' "$p"; fi`,
  'n=$((n+1)); [ $n -ge 5000 ] && break; done; exit 0',
].join("; ");

/**
 * Starts the temp file: it copies the target first, so the new file keeps its mode and owner, then empties it.
 * `$1`: the file, `$2`: the temp file.
 */
export const WRITE_START_SCRIPT = 'mkdir -p -- "$(dirname -- "$1")" && if [ -e "$1" ]; then cp -p -- "$1" "$2" && : > "$2"; else : > "$2"; fi';

/** Appends one base64 chunk to the temp file. `$1`: the temp file, `$2`: the chunk. GNU base64 decodes with -d, old BSD with -D. */
export const WRITE_APPEND_SCRIPT = 'd=-d; printf "" | base64 -d >/dev/null 2>&1 || d=-D; printf %s "$2" | base64 $d >> "$1"';

/** @param {Uint8Array} bytes */
export function toBase64(bytes) {
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const rest = bytes.length - index;
    const group = (bytes[index] << 16) | ((bytes[index + 1] ?? 0) << 8) | (bytes[index + 2] ?? 0);
    out += BASE64[(group >> 18) & 63] + BASE64[(group >> 12) & 63] + (rest > 1 ? BASE64[(group >> 6) & 63] : "=") + (rest > 2 ? BASE64[group & 63] : "=");
  }
  return out;
}

/** @param {Uint8Array} bytes @param {number} [size] @returns {string[]} base64 text, one entry per write call */
export function base64Chunks(bytes, size = WRITE_CHUNK_BYTES) {
  /** @type {string[]} */
  const chunks = [];
  for (let index = 0; index < bytes.length; index += size) {
    chunks.push(toBase64(bytes.subarray(index, index + size)));
  }
  return chunks;
}

/** @param {string} what @param {RunResult} result */
function check(what, result) {
  if (result.code !== 0) {
    throw new Error(`${what}: ${result.stderr.trim() || `exit ${result.code}`}`);
  }
}

/**
 * Writes `bytes` to `path` on the machine `run` reaches: into a temp file next to it, then a rename.
 * It does not compare with an earlier copy: read the file first and refuse a stale one.
 * @param {RunOn} run @param {string} path @param {Uint8Array} bytes
 * @param {{ suffix?: string }} [options] `suffix`: makes the temp name unique
 */
export async function writeRemoteFile(run, path, bytes, { suffix = Math.random().toString(36).slice(2, 10) } = {}) {
  const temp = `${path}.herdr-${suffix}.tmp`;
  check(`write ${path}`, await run("sh", ["-c", WRITE_START_SCRIPT, "herdr-vscode-write", path, temp]));
  try {
    for (const chunk of base64Chunks(bytes)) {
      check(`write ${path}`, await run("sh", ["-c", WRITE_APPEND_SCRIPT, "herdr-vscode-write", temp, chunk]));
    }
    check(`write ${path}`, await run("mv", ["--", temp, path]));
  } catch (error) {
    await run("rm", ["-f", "--", temp]).catch(() => {});
    throw error;
  }
}
