import fs from "node:fs";
import path from "node:path";

// Matches `from "./x.js"`, `import "./x.js"` and `import("./x.js")` (also inside JSDoc types).
const LOCAL_IMPORT = /\b(?:from|import)\s*\(?\s*["']\.\/([\w.-]+\.js)["']/g;

/** @param {string} text @returns {string[]} */
export function localImports(text) {
  return [...text.matchAll(LOCAL_IMPORT)].map((match) => match[1]);
}

/** @param {string} modDir @param {Set<string>} sharedFiles @returns {string[]} */
export function ownFiles(modDir, sharedFiles) {
  return fs.readdirSync(modDir).filter((file) => file.endsWith(".js") && !sharedFiles.has(file));
}

/**
 * The shared files a mod imports, directly or through other shared files.
 * @param {string} modDir @param {string} sharedDir @param {Set<string>} sharedFiles
 * @returns {{ closure: string[], missing: string[] }} `missing`: imports found neither in the mod nor in shared/
 */
export function sharedClosure(modDir, sharedDir, sharedFiles) {
  const own = ownFiles(modDir, sharedFiles);
  const closure = new Set();
  const missing = new Set();
  const pending = own.map((file) => path.join(modDir, file));
  while (pending.length) {
    for (const imported of localImports(fs.readFileSync(pending.pop(), "utf8"))) {
      if (sharedFiles.has(imported) && !closure.has(imported)) {
        closure.add(imported);
        pending.push(path.join(sharedDir, imported));
      } else if (!sharedFiles.has(imported) && !own.includes(imported)) {
        missing.add(imported);
      }
    }
  }
  return { closure: [...closure].toSorted(), missing: [...missing].toSorted() };
}
