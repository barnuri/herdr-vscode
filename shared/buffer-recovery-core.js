import { createHash } from "crypto";
import { untitledDirtyKey } from "./untitled-core.js";

const CHUNK_SIZE = 256 * 1024;
// Two 1 MiB texts may each expand sixfold when encoded as JSON.
const MAX_CHUNKS = 64;
const VERSION = 2;

/** @typedef {{path: string, saved: string, text: string, at: number}} RecoveryRecord */
/** @typedef {{version: number, path: string, generation: string, chunks: number}} RecoveryManifest */

/** @param {string} path */
export const recoveryFile = (path) => encodeURIComponent(path).replace(/%/g, "_").slice(-180);

/** @param {string} path */
export const recoveryIdentity = (path) => String(createHash("sha256").update(path).digest("hex"));

/** @param {any} value @param {string} path @returns {value is RecoveryRecord} */
export function validRecovery(value, path) {
  return Boolean(value && value.path === path && typeof value.saved === "string" && typeof value.text === "string" && Number.isFinite(value.at));
}

/** @param {RecoveryRecord} record @param {string|null|undefined} disk */
export function recoverableBuffer(record, disk) {
  if (record.text === record.saved || record.text === disk) {
    return null;
  }
  return { ...record, diskChanged: disk !== record.saved };
}

/** @param {string} text */
export function recoveryChunks(text) {
  const chunks = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + CHUNK_SIZE, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) {
      end--;
    }
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

/** @param {string} path @param {string} [generation] @param {number} [chunks] */
export function recoveryManifest(path, generation = "", chunks = 0) {
  if (chunks > MAX_CHUNKS) {
    throw new Error("The draft exceeds the recovery size limit.");
  }
  return { version: VERSION, path, generation, chunks };
}

/** @param {string} raw @param {string} path @returns {RecoveryManifest} */
export function readRecoveryManifest(raw, path) {
  const value = JSON.parse(raw);
  if (value?.version !== VERSION || value.path !== path || !Number.isSafeInteger(value.chunks) || value.chunks < 0 || value.chunks > MAX_CHUNKS
    || (value.chunks ? typeof value.generation !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value.generation) : value.generation !== "")) {
    throw new Error("Recovery manifest does not match the file or format.");
  }
  return value;
}

export function createRecoveryQueue() {
  /** @type {Map<string, Promise<unknown>>} */
  const tails = new Map();
  /** @type {Map<string, {owner: string, revision: symbol}>} */
  const latest = new Map();
  return {
    /** @template T @param {string} path @param {() => Promise<T>} action */
    run(path, action) {
      const result = (tails.get(path) ?? Promise.resolve()).then(action);
      const tail = result.catch(() => {});
      tails.set(path, tail);
      void tail.then(() => {
        if (tails.get(path) === tail) {
          tails.delete(path);
        }
      });
      return result;
    },
    /** @param {string} path */
    latest: (path) => latest.get(path),
    /** @param {string} path @param {string} owner */
    claim(path, owner) {
      const revision = Symbol();
      latest.set(path, { owner, revision });
      return revision;
    },
  };
}

/** @param {{untitled?: boolean, bufferId?: string, root?: string, rel?: string, on?: string|null}|null|undefined} file */
export function bufferRecoveryKey(file) {
  if (!file || file.on) {
    return null;
  }
  return file.untitled ? (file.bufferId ? untitledDirtyKey(file.bufferId) : null) : `${file.root}/${file.rel}`;
}

/** @param {Parameters<typeof bufferRecoveryKey>[0]} file */
export const usesRecovery = (file) => bufferRecoveryKey(file) !== null;
