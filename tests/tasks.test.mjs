import { test } from "node:test";
import assert from "node:assert/strict";
import { groupOf, parseMakeTargets, parseJustRecipes, npmTasks, makeTasks, justTasks, cargoTasks, goTasks, detectTasks, pickGroupTask, filterTasks, taskSections, withRecent, searchDirs, taskPresentation, taskCommandLine, tasksOnOpen, taskReuse } from "../shared/tasks-core.js";

test("groupOf follows the npm extension: build / compile / watch build, exactly test tests", () => {
  assert.equal(groupOf("build"), "build");
  assert.equal(groupOf("build:prod"), "build");
  assert.equal(groupOf("compile"), "build");
  assert.equal(groupOf("watch"), "build");
  assert.equal(groupOf("test"), "test");
  assert.equal(groupOf("test:unit"), null);
  assert.equal(groupOf("lint"), null);
});

test("parseMakeTargets keeps explicit targets and skips variables, specials, patterns and recipes", () => {
  const makefile = [
    "CC := gcc",
    "FLAGS = -O2",
    "FLAGS ?= -O2",
    ".PHONY: all build test",
    "all: build",
    "build test: deps",
    "\techo build: done",
    "%.o: %.c",
    "$(OUT): main.c",
    "clean::",
    "release: CFLAGS += -O3",
    "# comment: no",
    "export PATH := /bin",
    "out/app.bin: main.o",
  ].join("\n");
  assert.deepEqual(parseMakeTargets(makefile), ["all", "build", "test", "clean", "release", "out/app.bin"]);
  assert.deepEqual(parseMakeTargets(null), []);
});

test("parseJustRecipes skips settings, aliases, assignments and private recipes", () => {
  const justfile = [
    "set shell := [\"bash\", \"-c\"]",
    "alias b := build",
    "version := \"1\"",
    "export FOO := \"x\"",
    "# Build it",
    "build:",
    "    cargo build",
    "@test filter='':",
    "    cargo test {{filter}}",
    "_helper:",
    "    true",
    "[private]",
    "secret:",
    "    true",
    "[group('ci')]",
    "deploy env *args: build",
    "    echo {{env}}",
  ].join("\n");
  assert.deepEqual(parseJustRecipes(justfile), [
    { name: "build", params: [] },
    { name: "test", params: ["filter=''"] },
    { name: "deploy", params: ["env", "args"] },
  ]);
});

test("npmTasks labels workspace packages like VS Code and keeps the script entry", () => {
  const project = {
    root: "/r",
    groups: [
      { name: "app", dir: "/r", scripts: [{ name: "build", cmd: "tsc" }, { name: "test", cmd: "node --test" }] },
      { name: "@a/ui", dir: "/r/packages/ui", rel: "packages/ui", scripts: [{ name: "build", cmd: "vite build" }] },
    ],
  };
  const tasks = npmTasks(project, "pnpm");
  assert.deepEqual(tasks.map((task) => task.label), ["npm: build", "npm: test", "npm: build - packages/ui"]);
  assert.deepEqual(tasks[2].argv, ["pnpm", "run", "build"]);
  assert.equal(tasks[2].cwd, "/r/packages/ui");
  assert.equal(tasks[2].script.key, "packages/ui::build");
  assert.equal(tasks[0].script.key, "::build");
  assert.deepEqual(tasks.map((task) => task.group), ["build", "test", "build"]);
  assert.deepEqual(npmTasks(null, "npm"), []);
});

test("makeTasks and justTasks run the target in the file's folder", () => {
  const make = makeTasks("all: app\napp:\n\tcc\ntest:\n", "/r/sub", "/r");
  assert.deepEqual(make.map((task) => [task.label, task.argv.join(" "), task.group]), [
    ["make: all - sub", "make all", "build"],
    ["make: app - sub", "make app", null],
    ["make: test - sub", "make test", "test"],
  ]);
  assert.equal(make[0].cwd, "/r/sub");
  const just = justTasks("build:\n  x\ndeploy env:\n  y\n", "/r", "/r");
  assert.deepEqual(just.map((task) => [task.label, task.detail, task.group]), [["just: build", "just build", "build"], ["just: deploy", "just deploy <env>", null]]);
});

test("cargoTasks: package gets run, workspace builds every member", () => {
  const pkg = cargoTasks("[package]\nname = \"x\"\n", "/r", "/r");
  assert.deepEqual(pkg.map((task) => [task.label, task.detail, task.group]), [
    ["rust: cargo build", "cargo build", "build"],
    ["rust: cargo check", "cargo check", "build"],
    ["rust: cargo test", "cargo test", "test"],
    ["rust: cargo clean", "cargo clean", null],
    ["rust: cargo run", "cargo run", null],
  ]);
  const workspace = cargoTasks("[workspace]\nmembers = [\"a\"]\n", "/r", "/r");
  assert.deepEqual(workspace.map((task) => task.detail), ["cargo build --workspace", "cargo check --workspace", "cargo test --workspace", "cargo clean"]);
  assert.deepEqual(cargoTasks(null, "/r", "/r"), []);
});

test("goTasks needs a module line", () => {
  const tasks = goTasks("module example.com/x\n\ngo 1.22\n", "/r", "/r");
  assert.deepEqual(tasks.map((task) => [task.label, task.detail, task.group]), [
    ["go: build workspace", "go build ./...", "build"],
    ["go: test workspace", "go test ./...", "test"],
    ["go: vet workspace", "go vet ./...", null],
  ]);
  assert.deepEqual(goTasks("", "/r", "/r"), []);
});

test("detectTasks lists sources in order with unique ids", () => {
  const tasks = detectTasks({
    root: "/r",
    project: { root: "/r", groups: [{ name: "x", dir: "/r", scripts: [{ name: "test", cmd: "jest" }] }] },
    pm: "npm",
    make: { text: "test:\n", dir: "/r" },
    just: { text: "test:\n", dir: "/r" },
    go: { text: "module m\n", dir: "/r" },
  });
  assert.deepEqual([...new Set(tasks.map((task) => task.source))], ["npm", "make", "just", "go"]);
  assert.equal(new Set(tasks.map((task) => task.id)).size, tasks.length);
});

test("pickGroupTask runs the only task, asks for several, reports none", () => {
  const build = { id: "a", group: "build" };
  const build2 = { id: "b", group: "build" };
  const test1 = { id: "c", group: "test" };
  assert.deepEqual(pickGroupTask(/** @type {any} */ ([build, test1]), "build"), { run: build });
  assert.deepEqual(pickGroupTask(/** @type {any} */ ([build, build2, test1]), "build"), { choose: [build, build2] });
  assert.deepEqual(pickGroupTask(/** @type {any} */ ([build, { ...build2, isDefault: true }, test1]), "build"), { run: { ...build2, isDefault: true } });
  assert.deepEqual(pickGroupTask(/** @type {any} */ ([build]), "test"), { none: true });
});

test("filterTasks matches every word in the label or command", () => {
  const tasks = /** @type {any} */ ([{ label: "npm: build", detail: "tsc -p ." }, { label: "make: test", detail: "make test" }]);
  assert.deepEqual(filterTasks(tasks, "npm tsc"), [tasks[0]]);
  assert.deepEqual(filterTasks(tasks, "  "), tasks);
  assert.deepEqual(filterTasks(tasks, "cargo"), []);
});

test("taskSections puts recently used first, then one section per source", () => {
  const tasks = /** @type {any} */ ([{ id: "n1", source: "npm" }, { id: "m1", source: "make" }, { id: "n2", source: "npm" }]);
  const sections = taskSections(tasks, ["m1", "gone"]);
  assert.deepEqual(sections.map((section) => [section.title, section.tasks.map((task) => task.id)]), [["recently used", ["m1"]], ["npm", ["n1", "n2"]]]);
  assert.deepEqual(taskSections(tasks, []).map((section) => section.title), ["npm", "make"]);
});

test("withRecent moves the task to the front and caps the list", () => {
  assert.deepEqual(withRecent(["a", "b", "c"], "c", 3), ["c", "a", "b"]);
  assert.deepEqual(withRecent(["a", "b", "c"], "d", 3), ["d", "a", "b"]);
});

test("searchDirs walks from the start folder up to the repo top", () => {
  assert.deepEqual(searchDirs("/r/a/b", "/r", 6), ["/r/a/b", "/r/a", "/r"]);
  assert.deepEqual(searchDirs("/r", "/r", 6), ["/r"]);
  assert.deepEqual(searchDirs("/x/y", "/r", 6), ["/x/y"]);
  assert.deepEqual(searchDirs("/r/a/b/c", "/r", 2), ["/r/a/b/c", "/r/a/b", "/r/a"]);
});

test("task presentation normalizes reveal, panel and reuse policies", () => {
  assert.deepEqual(taskPresentation({ reveal: "silent", panel: "dedicated", clear: 1, focus: 1 }), {
    reveal: "silent", panel: "dedicated", clear: true, echo: true, focus: true, showReuseMessage: true,
  });
  assert.equal(taskPresentation({ reveal: "invalid", panel: "invalid" }).reveal, "always");
  assert.equal(taskReuse([{ id: "a" }], { id: "a" }).reuse, true);
  assert.equal(taskReuse([{ id: "a" }], { id: "a", presentation: { panel: "new" } }).reuse, false);
  assert.equal(taskCommandLine("npm test", taskPresentation({ clear: true, echo: false })), "clear; npm test");
  assert.equal(taskCommandLine("npm test", taskPresentation({ clear: false, echo: false })), "npm test");
});

test("tasksOnOpen keeps only folderOpen tasks", () => {
  const tasks = [{ id: "a", runOptions: { runOn: "folderOpen" } }, { id: "b", runOptions: {} }];
  assert.deepEqual(tasksOnOpen(tasks), [tasks[0]]);
});
