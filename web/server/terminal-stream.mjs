// Bridges one WebSocket to `hc attach <terminal>` under a node-pty.
// Client to server: binary = raw input bytes, text = JSON control `{"type":"resize","cols","rows"}`.
// Server to client: binary = raw output bytes, text = `{"type":"exit","code"}` before a 1000 close.
import { accessSync, chmodSync, constants } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { isAddress } from "../../shared/web-terminal-core.js";
import { resolveHc } from "./hc-path.mjs";

export const BATCH_MS = 8;
export const BATCH_BYTES = 64 * 1024;
export const PAUSE_ABOVE = 1024 * 1024;
export const RESUME_BELOW = 256 * 1024;
export const HISTORY_LINES = 200;
const MIN_SIZE = 2;
const MAX_SIZE = 500;
const OPEN = 1;

// Private copies: T3 switches these two to shared/web-terminal-core.js once T2 has landed.
/** @param {unknown} value @param {number} fallback */
export function clampSize(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(number)));
}

/** @param {string} text @returns {{ type: "resize", cols: number, rows: number } | null} */
export function parseControl(text) {
  try {
    const message = JSON.parse(text);
    if (message?.type === "resize" && Number.isFinite(Number(message.cols)) && Number.isFinite(Number(message.rows))) {
      return { type: "resize", cols: clampSize(message.cols, 80), rows: clampSize(message.rows, 24) };
    }
  } catch {
    // not JSON: ignore
  }
  return null;
}

/** @param {NodeJS.ProcessEnv} [base] */
export function streamEnv(base = process.env) {
  /** @type {Record<string, string>} */
  const env = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !key.startsWith("HERDR_") && key !== "HC_TERMINAL_ID") {
      env[key] = value;
    }
  }
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  if (!env.LANG || !/utf-?8/iu.test(env.LANG)) {
    env.LANG = "en_US.UTF-8";
  }
  return env;
}

/**
 * npm through some registry proxies unpacks node-pty's prebuilt spawn-helper without the execute bit,
 * and every spawn then fails with "posix_spawnp failed". Restore the bit before the first spawn.
 * @param {string} packageDir
 */
export function ensureSpawnHelperExecutable(packageDir) {
  for (const helper of [path.join(packageDir, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"), path.join(packageDir, "build", "Release", "spawn-helper")]) {
    try {
      accessSync(helper, constants.X_OK);
    } catch {
      try {
        chmodSync(helper, 0o755);
      } catch {
        // missing helper: the spawn error names it
      }
    }
  }
}

/** @type {Function | null} */
let ptySpawn = null;
/** Loads node-pty on first use, so a missing native build fails one attach, not the server. */
async function defaultSpawn() {
  if (!ptySpawn) {
    ensureSpawnHelperExecutable(path.dirname(createRequire(import.meta.url).resolve("node-pty/package.json")));
    ptySpawn = (await import("node-pty")).default.spawn;
  }
  return ptySpawn;
}

/**
 * @param {{ spawn?: Function, hcPath?: string, maxStreams?: number, log?: (message: string) => void, cwd?: string }} [options]
 */
export function createTerminalStreams({ spawn, hcPath = resolveHc(), maxStreams = 16, log = console.error, cwd = homedir() } = {}) {
  /** @type {Set<{ ws: any, kill: () => void }>} */
  const streams = new Set();

  /**
   * @param {any} ws a `ws` WebSocket
   * @param {{ address: string, cols?: number, rows?: number }} options
   */
  async function attach(ws, { address, cols, rows }) {
    if (!isAddress(address)) {
      ws.close(1008, "bad address");
      return;
    }
    if (streams.size >= maxStreams) {
      ws.close(1013, "too many terminals");
      return;
    }
    /** @type {any} */
    let term = null;
    let closed = false;
    let killed = false;
    let timer = /** @type {any} */ (null);
    /** @type {Buffer[]} */
    let pending = [];
    let pendingBytes = 0;
    let paused = false;
    /** @type {Array<{ data: any, isBinary: boolean }>} */
    const early = [];
    const entry = {
      ws,
      kill() {
        closed = true;
        clearTimeout(timer);
        if (killed) {
          return;
        }
        killed = true;
        try {
          term?.kill();
        } catch {
          // already gone
        }
      },
    };
    streams.add(entry);

    const handleMessage = (/** @type {any} */ data, /** @type {boolean} */ isBinary) => {
      if (!term) {
        early.push({ data, isBinary });
        return;
      }
      if (isBinary) {
        term.write(Buffer.isBuffer(data) ? data : Buffer.from(data));
        return;
      }
      const control = parseControl(String(data));
      if (control) {
        term.resize(control.cols, control.rows);
      }
    };
    const onClose = () => {
      streams.delete(entry);
      entry.kill();
    };
    ws.on("message", handleMessage);
    ws.on("close", onClose);
    ws.on("error", onClose);

    const resumeIfDrained = () => {
      if (paused && !closed && ws.bufferedAmount < RESUME_BELOW) {
        paused = false;
        term.resume();
      }
    };
    const flush = () => {
      clearTimeout(timer);
      timer = null;
      const bytes = pendingBytes;
      const all = Buffer.concat(pending, bytes);
      pending = [];
      pendingBytes = 0;
      if (!bytes || closed || ws.readyState !== OPEN) {
        return;
      }
      for (let at = 0; at < all.length; at += BATCH_BYTES) {
        ws.send(all.subarray(at, at + BATCH_BYTES), { binary: true }, resumeIfDrained);
      }
      if (!paused && ws.bufferedAmount > PAUSE_ABOVE) {
        paused = true;
        term.pause();
      }
    };
    const onData = (/** @type {string | Buffer} */ chunk) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      pending.push(bytes);
      pendingBytes += bytes.length;
      if (pendingBytes >= BATCH_BYTES) {
        flush();
      } else if (!timer) {
        timer = setTimeout(flush, BATCH_MS);
      }
    };
    const onExit = (/** @type {{ exitCode?: number }} */ result) => {
      flush();
      streams.delete(entry);
      clearTimeout(timer);
      closed = true;
      if (ws.readyState === OPEN) {
        ws.send(JSON.stringify({ type: "exit", code: result?.exitCode ?? 0 }));
        ws.close(1000);
      }
    };

    try {
      const spawnFn = spawn ?? (await defaultSpawn());
      if (closed) {
        return;
      }
      term = spawnFn(hcPath, ["attach", "--history", String(HISTORY_LINES), address], {
        name: "xterm-256color",
        cols: clampSize(cols, 80),
        rows: clampSize(rows, 24),
        cwd,
        env: streamEnv(),
        encoding: null,
      });
    } catch (error) {
      log(`terminal-stream: spawn failed for ${address}: ${error instanceof Error ? error.message : String(error)}`);
      streams.delete(entry);
      entry.kill();
      if (ws.readyState === OPEN) {
        ws.close(1011, "terminal unavailable");
      }
      return;
    }
    term.onData(onData);
    term.onExit(onExit);
    for (const { data, isBinary } of early.splice(0)) {
      handleMessage(data, isBinary);
    }
  }

  function closeAll() {
    for (const entry of streams) {
      streams.delete(entry);
      entry.kill();
      if (entry.ws.readyState === OPEN) {
        entry.ws.close(1001, "server closing");
      }
    }
  }

  return { attach, closeAll, get size() { return streams.size; } };
}
