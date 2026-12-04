import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { grepArgs, rgArgs, parseGrep, parseRgJson, searchExcludeMap, searchPathFilter } from "../shared/search-core.js";
import { readWorkspaceLayers, resolveScopedSetting, workspaceSources } from "../shared/settings-core.js";
import { CHECK_SIBLINGS_SCRIPT, excludeMatcher, visibleTreeEntries } from "../shared/tree-core.js";

test("discovery reads per-folder settings and explicit false overrides after a reload", async () => {
  const user = { files: { exclude: { "**/dist/**": true } } };
  const roots = [{ path: "/a" }, { path: "/b", on: "remote" }];
  const sources = workspaceSources({ file: "/w/project.code-workspace", roots });
  const read = (showHidden, ignored) => async ({ kind, root }) => JSON.stringify(kind === "workspace"
    ? { settings: { "search.exclude": { "**/dist/**": false }, "explorer.showHidden": true } }
    : root.path === "/a" ? { "explorer.showHidden": showHidden, "files.exclude": { "*.js": { when: "$(basename).ts" } }, "search.exclude": { "*.js": ignored } } : {});
  const layers = await readWorkspaceLayers(sources, null, read(false, false));
  const updated = await readWorkspaceLayers(sources, layers, read(true, true));
  const settings = (layers, root) => {
    const get = (section, key) => resolveScopedSetting(user, layers, root, section, key).value;
    return { files: get("files", "exclude"), search: get("search", "exclude"), show: get("explorer", "showHidden") };
  };
  const a = settings(layers, roots[0]);
  assert.deepEqual(a, { files: { "**/dist/**": true, "*.js": { when: "$(basename).ts" } }, search: { "**/dist/**": false, "*.js": false }, show: false });
  assert.deepEqual(settings(layers, roots[1]), { files: { "**/dist/**": true }, search: { "**/dist/**": false }, show: true });
  assert.equal(searchExcludeMap(a.files, a.search)["**/dist/**"], false);
  assert.equal(searchExcludeMap(a.files, a.search)["*.js"], false);
  assert.deepEqual(searchExcludeMap(a.files, a.search, false), {});
  const visible = (layer) => {
    const { files, show } = settings(layer, roots[0]);
    return visibleTreeEntries(excludeMatcher(files), "", [{ name: ".hidden", dir: false }], show).map(({ name }) => name);
  };
  assert.deepEqual(visible(layers), []);
  assert.deepEqual(visible(updated), [".hidden"]);
  assert.equal(settings(updated, roots[0]).search["*.js"], true);
});

test("Git and ripgrep apply the same configured exclusions before counting results", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "herdr-excludes-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: "utf8" });
  run("git", ["init", "-q"]);
  const files = ["dist/x.txt", "dist-more/x.txt", "Bin/x.txt", "src/fixture.ts", "src/pair.js", "src/solo.js", "root-only/x.txt", "src/root-only/x.txt", "src/drop.txt", "ignored.txt"];
  for (const file of files) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    writeFileSync(join(root, file), "needle\n");
  }
  writeFileSync(join(root, ".gitignore"), "ignored.txt\nsrc/pair.ts\n");
  writeFileSync(join(root, "src/pair.ts"), "no match\n");
  const map = searchExcludeMap({ "**/fixture.ts": true, "**/dist/**": true }, {
    "**/fixture.ts": false, "**/[Bb]in": true, "**/*.js": { when: "$(basename).ts" }, "./root-only/**": true,
  });
  const options = { include: "*.txt, *.js, *.ts", exclude: "src/drop.txt", excludeMap: map };
  const expected = ["dist-more/x.txt", "src/fixture.ts", "src/root-only/x.txt", "src/solo.js"];
  const check = async (paths) => run("sh", ["-c", CHECK_SIBLINGS_SCRIPT, "test", ...paths]);
  assert.ok(grepArgs("needle", options).includes(":(exclude,glob)**/dist/**"));
  assert.ok(rgArgs("needle", options).includes("!/root-only/**"));
  assert.ok(!grepArgs("needle", { ...options, ignoreFiles: false }).includes(":(exclude,glob)**/dist/**"));
  assert.ok(!rgArgs("needle", { ...options, ignoreFiles: false }).includes("!/root-only/**"));
  const grep = run("git", grepArgs("needle", options));
  const gitHits = parseGrep(grep, { maxMatches: 4, accept: await searchPathFilter(grep, false, map, check) });
  assert.deepEqual(gitHits.files.map(({ rel }) => rel).sort(), expected);
  assert.equal(gitHits.truncated, false);
  assert.ok(parseGrep(run("git", grepArgs("needle", { ...options, ignoreFiles: false }))).files.some(({ rel }) => rel === "ignored.txt"));
  try {
    run("rg", ["--version"]);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return t.diagnostic("ripgrep is not installed");
  }
  const rg = run("rg", rgArgs("needle", { ...options, filterInclude: true }));
  const rgHits = parseRgJson(rg, { maxMatches: 4, accept: await searchPathFilter(rg, true, map, check, options.include, options.exclude) });
  assert.deepEqual(rgHits.files.map(({ rel }) => rel).sort(), expected);
  assert.equal(rgHits.truncated, false);
  assert.ok(parseRgJson(run("rg", rgArgs("needle", { ...options, ignoreFiles: false }))).files.some(({ rel }) => rel === "ignored.txt"));
});
