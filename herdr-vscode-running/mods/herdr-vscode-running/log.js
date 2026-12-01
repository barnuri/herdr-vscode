// Appends to ~/Library/Logs/herdr-vscode/herdr-vscode.log, and errors also to herdr-vscode-error.log, so a failed
// action leaves a trace after its toast is gone.
import { exec, home, notify, shared, setShared } from "herdr";
import { NOTIFY_KEY, addNote, PROGRESS_KEY, startTask, endTask } from "./notify-core.js";

const LOG_DIR = "Library/Logs/herdr-vscode";
const LOG_FILE = "herdr-vscode.log";
const ERROR_FILE = "herdr-vscode-error.log";
const APPEND_SCRIPT = 'mkdir -p "$1" && printf "%s\\n" "$3" >> "$1/$2"';
const LOG_TIMEOUT_MS = 5000;

/**
 * @param {string} file
 * @param {string} line
 * @returns {Promise<any>}
 */
function append(file, line) {
  return exec("sh", ["-c", APPEND_SCRIPT, "herdr-vscode-log", `${home()}/${LOG_DIR}`, file, line], { timeout: LOG_TIMEOUT_MS }).catch(/** @returns {null} */ () => null);
}

/**
 * @param {string} level
 * @param {string} mod
 * @param {string} message
 * @param {unknown} [detail]
 */
function format(level, mod, message, detail) {
  const extra = detail === undefined ? "" : ` ${typeof detail === "string" ? detail : JSON.stringify(detail)}`;
  return `${new Date().toISOString()} ${level} [${mod}] ${message}${extra}`;
}

/**
 * @param {string} mod
 * @param {string} message
 * @param {unknown} [detail]
 */
export function logInfo(mod, message, detail) {
  return append(LOG_FILE, format("INFO", mod, message, detail));
}

/**
 * @param {string} mod
 * @param {string} message
 * @param {unknown} [detail]
 */
export async function logError(mod, message, detail) {
  const line = format("ERROR", mod, message, detail);
  await append(LOG_FILE, line);
  return append(ERROR_FILE, line);
}

// A toast that also leaves a log line: errors go to the error log too.
/**
 * @param {string} mod
 * @param {{ title: string, body?: string, level?: "error" | "info" | "success" | "warning", timeout?: number }} spec
 */
export function toast(mod, spec) {
  const detail = spec.body === undefined ? undefined : String(spec.body);
  if (spec.level === "error") {
    logError(mod, spec.title, detail);
  } else {
    logInfo(mod, spec.title, detail);
  }
  const { state, show } = addNote(shared(NOTIFY_KEY), { title: spec.title, body: detail, level: spec.level, mod, at: Date.now() });
  setShared(NOTIFY_KEY, state);
  return show ? notify(spec) : undefined;
}

// Shows `label` with a spinner in the status bar (NT-04) until the returned function runs.
/** @param {string} mod @param {string} label @returns {() => void} */
export function progress(mod, label) {
  const id = `${mod}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  setShared(PROGRESS_KEY, startTask(shared(PROGRESS_KEY), id, { label, mod, at: Date.now() }));
  return () => setShared(PROGRESS_KEY, endTask(shared(PROGRESS_KEY), id));
}
