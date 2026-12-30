// A package imported by shipped runtime code must be declared in package.json. Removing a
// dependency that a lazily loaded module imports (node-pty in web/server/terminal-stream.mjs)
// keeps the stubbed test suite green but breaks a fresh `npm install`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const declared = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})]);
// Supplied by the Herdr host at runtime, not installed from npm.
const HOST_MODULES = new Set(["herdr", "gpui-base", "gpui-kit"]);
const BUILTINS = new Set(builtinModules.map((name) => name.replace(/^node:/u, "")));

/** @param {string} dir @returns {string[]} */
function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return /\.(?:js|mjs)$/u.test(entry.name) ? [full] : [];
  });
}

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gmu;
// A bare specifier that is not a package name (e.g. the word "from" inside a shell string) is
// not an import; only names shaped like npm packages are checked.
const PACKAGE_NAME = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/iu;

/** @param {string} file @returns {Set<string>} npm package names this file imports */
function importedPackages(file) {
  const found = new Set();
  for (const match of readFileSync(file, "utf8").matchAll(SPECIFIER)) {
    const specifier = match[1];
    if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("node:") || BUILTINS.has(specifier) || HOST_MODULES.has(specifier)) {
      continue;
    }
    const name = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
    if (PACKAGE_NAME.test(name)) {
      found.add(name);
    }
  }
  return found;
}

test("shipped runtime code imports only packages declared in package.json", () => {
  const missing = [];
  for (const dir of ["shared", "web", "tools"]) {
    for (const file of sourceFiles(path.join(root, dir))) {
      for (const pkg of importedPackages(file)) {
        if (!declared.has(pkg)) {
          missing.push(`${path.relative(root, file)} imports "${pkg}"`);
        }
      }
    }
  }
  assert.deepEqual(missing, [], `undeclared runtime dependencies:\n${missing.join("\n")}`);
});
