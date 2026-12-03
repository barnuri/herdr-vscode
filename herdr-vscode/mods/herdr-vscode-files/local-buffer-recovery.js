import { appHome, readTextFile, writeTextFile } from "herdr";
import { randomUUID } from "crypto";
import { unlink } from "fs/promises";
import {
  createRecoveryQueue, readRecoveryManifest, recoverableBuffer, recoveryChunks, recoveryFile, recoveryIdentity, recoveryManifest, validRecovery,
} from "./buffer-recovery-core.js";
import { toast } from "./log.js";

// Keep writes outside mods/: Herdr reloads the editors when that directory changes.
const RECOVERY_DIR = `${appHome()}/data/herdr-vscode-recovery`;
const LEGACY_RECOVERY_DIR = `${appHome()}/mods/herdr-vscode-files/recovery`;
const LOG_MOD = "buffer-recovery";
const ERROR_TOAST_MS = 6000;
const QUEUE_KEY = "herdr-vscode.buffer-recovery.v2";
// Herdr shares a JS runtime across panes, but hot reload can evaluate new module copies.
const queue = /** @type {ReturnType<typeof createRecoveryQueue>} */ (Reflect.get(globalThis, QUEUE_KEY) ?? createRecoveryQueue());
Reflect.set(globalThis, QUEUE_KEY, queue);
const failures = new Map();

/** @param {string} path @param {string} operation @param {unknown} error */
function reportFailure(path, operation, error) {
  const key = `${operation}:${path}`;
  const message = String(error);
  if (failures.get(key) === message) {
    return;
  }
  failures.set(key, message);
  toast(LOG_MOD, { title: `Draft recovery: ${operation} failed`, body: `${path}: ${message}`, level: "error", timeout: ERROR_TOAST_MS });
}

/** @param {string} path */
const targetFor = (path) => `${RECOVERY_DIR}/v2-${recoveryIdentity(path)}`;

/** @param {string} target @param {string} generation @param {number} chunk */
const chunkPath = (target, generation, chunk) => `${target}.${generation}.${chunk}`;

/** @param {string} target @param {string} generation @param {number} count */
async function removeChunks(target, generation, count) {
  await Promise.all(Array.from({ length: count }, (_, chunk) => unlink(chunkPath(target, generation, chunk))));
}

/** @param {string} target @param {string} path */
async function readManifest(target, path) {
  const raw = await readTextFile(target);
  return { raw, manifest: raw === null ? null : readRecoveryManifest(raw, path) };
}

/** @param {string} path @param {string} target */
async function readRecord(path, target) {
  const { manifest } = await readManifest(target, path);
  if (manifest) {
    if (!manifest.chunks) {
      return null;
    }
    let raw = "";
    for (let chunk = 0; chunk < manifest.chunks; chunk++) {
      const text = await readTextFile(chunkPath(target, manifest.generation, chunk));
      if (text === null) {
        throw new Error("A recovery chunk is missing.");
      }
      raw += text;
    }
    const record = JSON.parse(raw);
    if (!validRecovery(record, path)) {
      throw new Error("Recovery record does not match the file or format.");
    }
    return record;
  }
  const name = `${recoveryFile(path)}.json`;
  for (const dir of [RECOVERY_DIR, LEGACY_RECOVERY_DIR]) {
    const raw = await readTextFile(`${dir}/${name}`);
    const record = raw === null ? null : JSON.parse(raw);
    if (record?.path === path && !validRecovery(record, path)) {
      throw new Error("The legacy recovery record has an invalid format.");
    }
    if (validRecovery(record, path)) {
      return record;
    }
  }
  return null;
}

/**
 * @param {string} path @param {string|null|undefined} disk
 * @returns {Promise<(import("./buffer-recovery-core.js").RecoveryRecord & {diskChanged: boolean, revision: symbol|undefined})|null>}
 */
export function loadRecovery(path, disk) {
  const revision = queue.latest(path)?.revision;
  return queue.run(path, async () => {
    try {
      const record = await readRecord(path, targetFor(path));
      const recovered = record && recoverableBuffer(record, disk);
      failures.delete(`load:${path}`);
      return recovered ? { ...recovered, revision } : null;
    } catch (error) {
      reportFailure(path, "load", error);
      return null;
    }
  }).then((recovery) => queue.latest(path)?.revision === revision ? recovery : loadRecovery(path, disk));
}

/** @param {string} path */
export const latestRecovery = (path) => queue.latest(path);

/**
 * @param {string} path @param {string} owner
 * @param {{saved: string, text: string, at: number}|null} snapshot
 * @param {{revision: symbol|undefined}} [expected]
 */
export function writeRecovery(path, owner, snapshot, expected) {
  if (expected && queue.latest(path)?.revision !== expected.revision) {
    return Promise.resolve(false);
  }
  const revision = snapshot ? queue.claim(path, owner) : expected?.revision;
  return queue.run(path, async () => {
    if (queue.latest(path)?.revision !== revision) {
      return false;
    }
    const operation = snapshot ? "save" : "clear";
    try {
      const target = targetFor(path);
      const { raw, manifest } = await readManifest(target, path);
      const generation = snapshot ? randomUUID() : "";
      const chunks = snapshot ? recoveryChunks(JSON.stringify({ ...snapshot, path })) : [];
      const next = JSON.stringify(recoveryManifest(path, generation, chunks.length));
      let written = 0;
      try {
        for (const chunk of chunks) {
          await writeTextFile(chunkPath(target, generation, written), chunk, null);
          written++;
        }
        // Publish only once every chunk exists; an interrupted write leaves the previous draft readable.
        if (queue.latest(path)?.revision !== revision) {
          await removeChunks(target, generation, written).catch((error) => reportFailure(path, "cleanup", error));
          return false;
        }
        await writeTextFile(target, next, raw);
      } catch (error) {
        await removeChunks(target, generation, written).catch((cleanupError) => reportFailure(path, "cleanup", cleanupError));
        throw error;
      }
      if (manifest?.chunks) {
        await removeChunks(target, manifest.generation, manifest.chunks).catch((error) => reportFailure(path, "cleanup", error));
      }
      if (!snapshot && queue.latest(path)?.revision === revision) {
        queue.claim(path, owner);
      }
      failures.delete(`${operation}:${path}`);
      return true;
    } catch (error) {
      reportFailure(path, operation, error);
      return false;
    }
  });
}
