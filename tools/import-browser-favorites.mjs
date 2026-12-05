#!/usr/bin/env node
// Imports the old web-terminal Browser favorites into herdr-vscode's Browser favorites.
//
//   node tools/import-browser-favorites.mjs --config <config.json> --standalone <browser-favorites.json>
//        [--merge] [--server http://127.0.0.1:3333] [--include-internal]
//
// Default is a dry run: it reads the two files you name, writes nothing and prints counts only (never a name or a URL).
// `--merge` adds the new entries through the service's Browser API (POST /browser/favorites), the only writer of
// settings.json. The service must run, `browser.enabled` must be on, and a token-mode service needs the token in
// HERDR_VSCODE_TOKEN. The server must be a loopback http address. Existing favorites are never changed.
// Entries with credentials or an autologin link are always skipped. Loopback and private-network entries are skipped
// unless you review them and pass `--include-internal`.
import { readFile } from "node:fs/promises";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { mergeFavoritesViaApi, planFavoritesImport } from "../web/server/browser-favorites.js";

const DEFAULT_SERVER = "http://127.0.0.1:3333";
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** @param {string[]} argv */
export function parseArgs(argv) {
  const options = { config: null, standalone: null, merge: false, server: DEFAULT_SERVER, includeInternal: false };
  /** @type {string[]} */
  const errors = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--merge") {
      options.merge = true;
    } else if (arg === "--include-internal") {
      options.includeInternal = true;
    } else if (arg === "--config" || arg === "--standalone" || arg === "--server") {
      const value = argv[++index];
      if (!value || value.startsWith("--")) {
        errors.push(`${arg} needs a value`);
      } else {
        options[/** @type {"config" | "standalone" | "server"} */ (arg.slice(2))] = value;
      }
    } else {
      errors.push(`unknown option ${arg}`);
    }
  }
  if (!options.config && !options.standalone) {
    errors.push("give --config and/or --standalone");
  }
  return { options, errors };
}

/** Reads JSON. A parse error never quotes the file: config.json holds secrets. @param {string} file @param {(file: string) => Promise<string>} read */
async function readJson(file, read) {
  let text;
  try {
    text = await read(file);
  } catch (error) {
    throw new Error(`cannot read ${file}: ${/** @type {any} */ (error)?.code ?? "error"}`, { cause: error });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON`);
  }
}

/** @param {string} server @param {string | undefined} token @returns {(body: Record<string, unknown>) => Promise<{ status: number, body: Record<string, any> }>} */
export function httpSender(server, token) {
  const url = new URL(server);
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname) || url.username || url.password) {
    throw new Error("--server must be an http loopback address (127.0.0.1, localhost or [::1])");
  }
  return (body) => new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const request = http.request({
      hostname: url.hostname === "[::1]" ? "::1" : url.hostname,
      port: url.port || 80,
      path: "/browser/favorites",
      method: "POST",
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(payload),
        origin: url.origin,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    }, (response) => {
      /** @type {Buffer[]} */
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          request.destroy(new Error("response too large"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        try {
          resolve({ status: response.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        } catch {
          // A redirect or an HTML page is not the Browser API: never follow it.
          reject(new Error(`the server answered ${response.statusCode} and not with the Browser API`));
        }
      });
    });
    request.on("timeout", () => request.destroy(new Error("request timed out")));
    request.on("error", reject);
    request.end(payload);
  });
}

/**
 * @param {string[]} argv
 * @param {{ read?: (file: string) => Promise<string>, send?: (body: Record<string, unknown>) => Promise<{ status: number, body: Record<string, any> }>, out?: (line: string) => void, env?: Record<string, string | undefined> }} [deps]
 * @returns {Promise<number>} the exit code
 */
export async function runImport(argv, { read = (file) => readFile(file, "utf8"), send, out = console.log, env = process.env } = {}) {
  const { options, errors } = parseArgs(argv);
  if (errors.length > 0) {
    out(errors.join("\n"));
    return 2;
  }
  try {
    const config = options.config ? await readJson(options.config, read) : null;
    const standalone = options.standalone ? await readJson(options.standalone, read) : null;
    const { entries, counts } = planFavoritesImport({ config, standalone, includeInternal: options.includeInternal });
    out(`mode: ${options.merge ? "merge" : "dry run (nothing written)"}`);
    out(`read: ${counts.configRead} config, ${counts.standaloneRead} standalone`);
    out(`skipped: ${counts.invalid} invalid, ${counts.skippedCredentials} with credentials or autologin, ${counts.skippedInternal} internal${options.includeInternal ? " (included by flag)" : ""}`);
    out(`duplicates collapsed: ${counts.duplicates}`);
    out(`importable: ${counts.importable}`);
    if (!options.merge) {
      out("run again with --merge to add them through the service");
      return 0;
    }
    const sender = send ?? httpSender(options.server, env.HERDR_VSCODE_TOKEN);
    const merged = await mergeFavoritesViaApi(sender, entries);
    out(`added: ${merged.added}, already present: ${merged.alreadyPresent}, failed: ${merged.failed}${merged.stoppedAtLimit ? " (favorites limit reached)" : ""}`);
    if ("error" in merged) {
      out(`the service refused the list request: ${merged.error}`);
    }
    return merged.failed > 0 ? 1 : 0;
  } catch (error) {
    out(`import failed: ${/** @type {Error} */ (error).message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runImport(process.argv.slice(2));
}
