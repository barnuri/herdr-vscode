// Desktop file reads and writes in a chosen encoding. `readTextFile` and `writeTextFile` only know
// UTF-8, so every other encoding goes through `iconv` (shared/encoding-core.js holds the script).
import { exec, readTextFile, writeTextFile } from "herdr";
import { containerName, containerRun, readContainerFile, routeExec } from "./container-target-core.js";
import { WRITE_SCRIPT, iconvName, isPlainUtf8, normalizeEncoding, withBom, withoutBom } from "./encoding-core.js";

/** `exec` that also runs in a container when `on` is "docker:<name>". */
export const execOn = routeExec(exec);

const NO_SUCH_FILE = /no such file/i;
const STORED_AS_UTF8 = new Set(["utf8", "utf8bom"]);

/** The file's text in `encoding`, or null when the file is absent. @param {string} path @param {unknown} encoding @param {{ on?: string | null }} [options] */
export async function readEncoded(path, encoding, { on = null } = {}) {
  const id = normalizeEncoding(encoding);
  if (STORED_AS_UTF8.has(id)) {
    const container = containerName(on);
    const text = await (container ? readContainerFile(containerRun(exec, container), path) : readTextFile(path, { on }));
    return text === null ? null : withoutBom(text, id);
  }
  const result = await execOn("iconv", ["-f", iconvName(id), "-t", "UTF-8", "--", path], { on });
  if (result.code === 0) {
    return result.stdout;
  }
  if (NO_SUCH_FILE.test(result.stderr)) {
    return null;
  }
  throw new Error(`${path} cannot be read as ${iconvName(id)}: ${result.stderr.trim() || `iconv exited with code ${result.code}`}`);
}

/**
 * Writes `text` in `to` only if the file still holds `expected` in `from` (null: the file must not exist).
 * Rejects with "the file changed outside Herdr" on a stale snapshot. Local files only.
 * @param {string} path @param {string} text @param {string | null} expected @param {{ from?: unknown, to?: unknown }} [encodings]
 */
export async function writeEncoded(path, text, expected, { from = "utf8", to = "utf8" } = {}) {
  const fromId = normalizeEncoding(from);
  const toId = normalizeEncoding(to);
  if (isPlainUtf8(fromId) && isPlainUtf8(toId)) {
    await writeTextFile(path, text, expected);
    return;
  }
  if (STORED_AS_UTF8.has(fromId) && STORED_AS_UTF8.has(toId)) {
    await writeTextFile(path, withBom(text, toId), expected === null ? null : withBom(expected, fromId));
    return;
  }
  const made = await exec("mktemp", ["-d", "-t", "herdr-vscode-encoding"]);
  if (made.code !== 0) {
    throw new Error(made.stderr.trim() || "mktemp failed");
  }
  const dir = made.stdout.trim();
  await writeTextFile(`${dir}/new`, withBom(text, toId), null);
  if (expected !== null) {
    await writeTextFile(`${dir}/expected`, withBom(expected, fromId), null);
  }
  const result = await exec("sh", ["-c", WRITE_SCRIPT, "herdr-vscode-encoding", path, iconvName(fromId), iconvName(toId), expected === null ? "-" : `${dir}/expected`, `${dir}/new`, dir]);
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || `the text cannot be saved as ${iconvName(toId)} (exit ${result.code})`);
  }
}
