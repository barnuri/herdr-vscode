import test from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_MATCHERS, lastWatchCycle, matchProblems, parseTasksJson, runOrder, taskGraph, substitute, taskShellLine, taskProblems } from "../shared/tasksjson-core.js";

const TASKS = `{
  // comments and trailing commas are fine
  "version": "2.0.0",
  "options": { "env": { "MODE": "dev" } },
  "tasks": [
    { "label": "build", "type": "shell", "command": "tsc", "args": ["-p", "\${workspaceFolder}/tsconfig.json"], "group": { "kind": "build", "isDefault": true }, "problemMatcher": "$tsc" },
    { "label": "watch", "type": "shell", "command": "tsc -w", "isBackground": true, "problemMatcher": ["$tsc-watch"] },
    { "label": "lint", "type": "process", "command": "eslint", "args": ["\${relativeFile}"], "options": { "cwd": "\${workspaceFolder}/web" }, "problemMatcher": { "base": "$eslint-stylish" } },
    { "label": "test", "type": "npm", "script": "test", "group": "test", "presentation": { "reveal": "silent", "panel": "dedicated" }, "runOptions": { "runOn": "folderOpen" } },
    { "label": "all", "dependsOn": ["lint", "build"] },
    { "label": "mac", "command": "echo linux", "osx": { "command": "echo mac" } },
  ],
}`;

test("parse tasks.json with variables, groups and matchers", () => {
  const tasks = parseTasksJson(TASKS, { root: "/w", context: { file: "/w/src/a.ts" } });
  assert.deepEqual(tasks.map((task) => task.label), ["build", "watch", "lint", "test", "all", "mac"]);
  const [build, watch, lint, npmTest, all, mac] = tasks;
  assert.deepEqual(build.argv, ["sh", "-c", "tsc -p /w/tsconfig.json"]);
  assert.equal(build.group, "build");
  assert.equal(build.isDefault, true);
  assert.equal(build.matchers[0].owner, "typescript");
  assert.equal(build.env.MODE, "dev");
  assert.equal(watch.isBackground, true);
  assert.deepEqual(lint.argv, ["eslint", "src/a.ts"]);
  assert.equal(lint.cwd, "/w/web");
  assert.equal(lint.matchers[0].owner, "eslint");
  assert.deepEqual(npmTest.argv, ["npm", "run", "test"]);
  assert.equal(npmTest.group, "test");
  assert.deepEqual(npmTest.presentation, { reveal: "silent", panel: "dedicated" });
  assert.equal(npmTest.runOptions.runOn, "folderOpen");
  assert.deepEqual(all.dependsOn, ["lint", "build"]);
  assert.equal(all.dependsOrder, "sequence");
  assert.deepEqual(mac.argv, ["sh", "-c", "echo mac"]);
  assert.deepEqual(parseTasksJson("{ bad", { root: "/w" }), []);
});

test("substitute variables", () => {
  const context = { workspaceFolder: "/w/app", file: "/w/app/src/main.test.ts", env: { HOME: "/h" }, lineNumber: 7 };
  assert.equal(substitute("${workspaceFolderBasename} ${relativeFileDirname} ${fileBasenameNoExtension} ${fileExtname}", context), "app src main.test .ts");
  assert.equal(substitute("${env:HOME}:${lineNumber}:${unknown}", context), "/h:7:${unknown}");
});

test("tsc, eslint stylish and gcc matchers", () => {
  const tsc = matchProblems("src/a.ts(3,5): error TS2322: Type 'x' is not assignable.\nsrc/b.ts:9:1 - warning TS6133: 'y' is unused.", BUILTIN_MATCHERS.$tsc, { cwd: "/w" });
  assert.deepEqual(tsc.map((p) => [p.file, p.line, p.col, p.level, p.rule]), [["/w/src/a.ts", 3, 5, "error", "2322"], ["/w/src/b.ts", 9, 1, "warning", "6133"]]);
  const stylish = "\n/w/src/a.js\n  1:10  error    'x' is defined but never used  no-unused-vars\n  2:1   warning  Unexpected console statement  no-console\n\n/w/src/b.js\n  5:3  error  Missing semicolon  semi\n\n✖ 3 problems";
  const lint = matchProblems(stylish, BUILTIN_MATCHERS["$eslint-stylish"], { cwd: "/w" });
  assert.deepEqual(lint.map((p) => [p.file, p.line, p.level, p.rule]), [["/w/src/a.js", 1, "error", "no-unused-vars"], ["/w/src/a.js", 2, "warning", "no-console"], ["/w/src/b.js", 5, "error", "semi"]]);
  const gcc = matchProblems("main.c:4:2: error: expected ';'", BUILTIN_MATCHERS.$gcc, { cwd: "/w" });
  assert.equal(gcc[0].message, "expected ';'");
  const custom = matchProblems("E file.py:3 bad", { pattern: { regexp: "^E (\\S+):(\\d+) (.*)$", file: 1, line: 2, message: 3 } }, { cwd: "/w" });
  assert.deepEqual(custom.map((p) => [p.file, p.line, p.level]), [["/w/file.py", 3, "error"]]);
});

test("tsc watch: last finished cycle only", () => {
  const matcher = BUILTIN_MATCHERS["$tsc-watch"];
  const first = "[10:00:00 AM] Starting compilation in watch mode...\nsrc/a.ts(1,1): error TS1: old\n[10:00:02 AM] Found 1 error. Watching for file changes.\n";
  const second = "[10:01:00 AM] File change detected. Starting incremental compilation...\n[10:01:01 AM] Found 0 errors. Watching for file changes.\n";
  assert.match(lastWatchCycle(first, matcher), /old/);
  assert.equal(matchProblems(lastWatchCycle(first + second, matcher), matcher, { cwd: "/w" }).length, 0);
  assert.equal(lastWatchCycle(first + "[10:02:00 AM] File change detected. Starting incremental compilation...\n", matcher), null);
});

test("restart order runs dependencies first", () => {
  const tasks = parseTasksJson(TASKS, { root: "/w" });
  assert.deepEqual(runOrder(tasks, "all").map((task) => task.label), ["lint", "build", "all"]);
  assert.deepEqual(runOrder(tasks, "nope"), []);
  const parallel = [...tasks, task("parallel", { dependsOn: ["lint", "build"], dependsOrder: "parallel" })];
  assert.deepEqual(taskGraph(parallel, "parallel").map((stage) => stage.map((item) => item.label)), [["lint", "build"], ["parallel"]]);
  assert.doesNotThrow(() => taskShellLine([task("cycle", { dependsOn: ["cycle"] })], "cycle"));
});

const task = (label, extra = {}) => ({ id: label, source: "workspace", name: label, label, detail: "", argv: ["sh", "-c", `echo ${label}`], cwd: "/r", group: null, isDefault: false, isBackground: false, matchers: [], dependsOn: [], env: {}, ...extra });

test("taskShellLine runs dependencies first and tees to the log (TK-05, TK-10)", () => {
  const tasks = [task("build", { dependsOn: ["gen"], env: { MODE: "a b" } }), task("gen", { cwd: "/r/x" })];
  assert.equal(taskShellLine(tasks, "gen"), "cd /r/x && sh -c 'echo gen'");
  assert.equal(taskShellLine(tasks, "build"), "(cd /r/x && sh -c 'echo gen') && (cd /r && MODE='a b' sh -c 'echo build')");
  assert.equal(taskShellLine(tasks, "gen", { log: "/tmp/l.log" }), "{ cd /r/x && sh -c 'echo gen'; } 2>&1 | tee /tmp/l.log");
});

test("taskProblems matches output, relative to the root; watch tasks wait for a cycle (TK-07, PB-01)", () => {
  const tsc = task("tsc", { matchers: [BUILTIN_MATCHERS.$tsc] });
  assert.deepEqual(taskProblems("src/a.ts(3,5): error TS2322: Bad type.", tsc, "/r"), [{ rel: "src/a.ts", line: 3, col: 5, level: "error", message: "Bad type.", rule: "2322" }]);
  const watch = task("watch", { isBackground: true, matchers: [BUILTIN_MATCHERS["$tsc-watch"]] });
  const start = "[10:00:00 AM] Starting compilation in watch mode...";
  assert.equal(taskProblems(`${start}\nsrc/a.ts(1,1): error TS1: X.`, watch, "/r"), null);
  const done = `${start}\nsrc/a.ts(1,1): error TS1: X.\n[10:00:01 AM] Found 1 error. Watching for file changes.`;
  assert.equal(taskProblems(done, watch, "/r")?.length, 1);
});
