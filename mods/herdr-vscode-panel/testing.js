// Testing view in the bottom panel (TS-01, TS-03, TS-05): detects the repo's test runner, runs it
// with a machine-readable reporter, and shows the results as a file > suite > test tree with
// Run All Tests and Rerun Failed Tests. Results live in shared "herdr-vscode.tests" per repo top.
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { exec, readTextFile, shared, setShared, playSound, watchFolder } from "herdr";
import { featureEnabled } from "./settings.js";
import { ctx, baseName, repoTop } from "./ws.js";
import { showInViewer } from "./tabs.js";
import { TEXT, Icon } from "./ui.js";
import { toast } from "./log.js";
import { detectRunners, testCommand, parseTestOutput, summarize, failedTests, mergeResults, testTree, filterTests, continuousChanges } from "./tests-core.js";

export const TESTS_KEY = "herdr-vscode.tests";
const TEST_TIMEOUT_MS = 600000;
const NOTIFY_MS = 4000;
const INDENT_PX = 14;
const PM_BY_LOCKFILE = [["bun.lock", "bunx"], ["bun.lockb", "bunx"], ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"]];
/** @type {Record<string, [string, string]>} */
const STATUS_LOOK = { passed: ["✓", "ansi2"], failed: ["✕", "ansi1"], skipped: ["○", "dim"] };

/** @returns {Record<string, any>} */
const allResults = () => /** @type {Record<string, any>} */ (shared(TESTS_KEY) ?? {});
/** @param {string} top @param {any} entry */
const setResults = (top, entry) => setShared(TESTS_KEY, { ...allResults(), [top]: entry });

// The runner of a repo top: package.json, the folder's file names and pyproject.toml.
/** @param {string} top @param {string|null|undefined} on */
async function detect(top, on) {
  const pkgText = await readTextFile(`${top}/package.json`, { on }).catch(() => /** @type {any} */ (null));
  const listing = await exec("ls", ["-A", "--", top], { on }).catch(() => /** @type {any} */ (null));
  const files = String(listing?.stdout ?? "").split("\n").filter(Boolean);
  const pyproject = await readTextFile(`${top}/pyproject.toml`, { on }).catch(() => "");
  /** @type {any} */
  let pkg = null;
  try {
    pkg = typeof pkgText === "string" ? JSON.parse(pkgText) : null;
  } catch {
    pkg = null;
  }
  const pm = PM_BY_LOCKFILE.find(([lock]) => files.includes(lock))?.[1] ?? "npx";
  return { runner: detectRunners({ pkg, files, pyproject: typeof pyproject === "string" ? pyproject : "" })[0] ?? null, pm };
}

export const testingMethods = {
  /** @param {any} cx @param {{ failedOnly?: boolean }} [options] */
  runTests(cx, { failedOnly = false } = {}) {
    const self = /** @type {any} */ (this);
    if (self.testing) {
      return;
    }
    const context = ctx();
    if (!context.cwd) {
      toast("herdr-vscode-panel", /** @type {any} */ ({ title: "No repo to test", body: "Pick a repo in the Explorer, or focus a terminal inside one." }));
      return;
    }
    self.testing = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const top = (await repoTop(self.tops ?? new Map(), context.cwd, context.on)) ?? context.cwd;
        await self.testRepo(top, context.on, failedOnly);
      } finally {
        self.testing = false;
        cx.notify();
      }
    });
  },

  /** @param {string} top @param {string|null|undefined} on @param {boolean} failedOnly */
  async testRepo(top, on, failedOnly) {
    const previous = allResults()[top];
    const { runner, pm } = await detect(top, on);
    if (!runner) {
      setResults(top, { at: Date.now(), runner: null, results: [], note: "No test runner found: vitest, jest, node --test or pytest." });
      return;
    }
    const only = failedOnly ? failedTests(previous?.results ?? []) : [];
    if (failedOnly && !only.length) {
      toast("herdr-vscode-panel", /** @type {any} */ ({ title: "No failed tests to rerun", level: "success", timeout: NOTIFY_MS }));
      return;
    }
    const report = runner === "pytest" ? `/tmp/herdr-vscode-pytest-${Date.now()}.xml` : "";
    const argv = testCommand(runner, { only, report, pm });
    setResults(top, { ...previous, running: argv.join(" ") });
    const result = await exec("sh", ["-lc", '"$@"', "sh", ...argv], { cwd: top, on, timeout: TEST_TIMEOUT_MS })
      .catch((/** @type {any} */ error) => ({ code: -1, stdout: "", stderr: String(error?.message ?? error) }));
    const text = report ? await readTextFile(report, { on }).catch(() => "") : result.stdout;
    const parsed = parseTestOutput(runner, typeof text === "string" ? text : "", { root: top });
    const results = failedOnly ? mergeResults(previous?.results ?? [], parsed) : parsed;
    const tail = String(result.stderr || result.stdout).trim().split("\n").slice(-2).join(" ");
    const note = parsed.length ? null : `${runner} exited ${result.code} with no results: ${tail}`;
    setResults(top, { at: Date.now(), runner, results, note, running: null });
    const changed = continuousChanges(previous?.results ?? [], results);
    const sum = summarize(results);
    if (changed.length) {
      setShared("herdr-vscode.tests.changed", { top, at: Date.now(), ids: changed.map((test) => test.id) });
    }
    playSound(sum.failed ? "blocked" : "done");
    toast("herdr-vscode-panel", /** @type {any} */ ({
      title: `Tests done in ${baseName(top)}`,
      body: `${sum.passed} passed, ${sum.failed} failed, ${sum.skipped} skipped`,
      level: sum.failed || note ? "error" : "success",
      timeout: NOTIFY_MS,
    }));
  },

  /** @param {any} cx */
  watchTests(cx) {
    const self = /** @type {any} */ (this);
    if (!featureEnabled("testing") || self.testingWatch) {
      return;
    }
    self.testingWatch = true;
    cx.spawn(async (/** @type {any} */ watchCx) => {
      for (;;) {
        const context = ctx();
        if (!context.cwd) {
          await new Promise((resolve) => watchCx.timer.after(1000, resolve));
          continue;
        }
        const top = (await repoTop(self.tops ?? new Map(), context.cwd, context.on)) ?? context.cwd;
        await watchFolder(top).catch(/** @returns {null} */ () => null);
        if (featureEnabled("testing")) {
          await self.testRepo(top, context.on, false);
        }
      }
    });
  },

  /** @param {any} t @param {string} top @param {any} node @param {number} depth @param {any[]} rows */
  testRows(t, top, node, depth, rows) {
    const self = /** @type {any} */ (this);
    self.testCollapsed ??= new Set();
    const [glyph, color] = STATUS_LOOK[node.status] ?? STATUS_LOOK.passed;
    const open = !self.testCollapsed.has(node.key);
    const test = node.test;
    rows.push(h_flex().id(`ts-${top}-${node.key}`).h(22).flex_none().pl(10 + depth * INDENT_PX).pr(10).gap(6).items_center().cursor_pointer()
      .hover((style) => style.bg(t.hover))
      .when(Boolean(test?.message), (el) => el.tooltip(test.message))
      .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => {
        if (test) {
          const rel = test.file.startsWith(`${top}/`) ? test.file.slice(top.length + 1) : test.file;
          if (rel) {
            showInViewer("herdr-vscode-files", { root: top, on: null, rel, line: test.line || 1 }, baseName(rel));
          }
          return;
        }
        if (open) {
          self.testCollapsed.add(node.key);
        } else {
          self.testCollapsed.delete(node.key);
        }
        cx.notify();
      })
      .child(div().w(10).flex_none().text_color(t.dim).child(test ? "" : open ? "▾" : "▸"))
      .child(div().w(14).flex_none().text_color(t[color] ?? t.dim).child(glyph))
      .child(div().flex_1().min_w(0).truncate().child(node.label))
      .when(Boolean(test?.duration), (el) => el.child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(`${Math.round(test.duration)} ms`))));
    if (open) {
      for (const child of node.children) {
        self.testRows(t, top, child, depth + 1, rows);
      }
    }
  },

  /** @param {any} t @returns {any} */
  renderTests(t) {
    const self = /** @type {any} */ (this);
    const all = allResults();
    const button = (/** @type {string} */ id, /** @type {string} */ label, /** @type {string} */ tip, /** @type {(cx: any) => void} */ act) =>
      div().id(id).h(22).px(8).gap(5).flex().items_center().rounded(5).cursor_pointer().bg(t.raised).text_color(t.foreground)
        .hover((style) => style.bg(t.hover)).tooltip(tip).on_click((/** @type {any} */ _e, /** @type {any} */ cx) => act(cx)).child(label);
    if (!self.testFilterInput) {
      self.testFilterInput = InputState.new({ placeholder: "Filter tests" });
      self.testFilterInput.on("change", (/** @type {any} */ _event, /** @type {any} */ cx) => {
        self.testFilter = self.testFilterInput.value();
        cx.notify();
      });
    }
    self.testFilter = self.testFilterInput.value();
    const running = Object.entries(all).find(([, entry]) => entry.running);
    const toolbar = h_flex().h(28).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().id("ts-run").h(22).px(8).gap(5).flex().items_center().rounded(5).cursor_pointer()
        .bg(running ? t.raised : t.solid ?? t.accent).text_color(running ? t.muted : t.solid_foreground ?? t.accent_foreground)
        .tooltip("Run All Tests of the repo you are in").on_click((/** @type {any} */ _e, /** @type {any} */ cx) => self.runTests(cx))
        .child(Icon(running ? "spinner" : "play", 11)).child(running ? `Running ${baseName(running[0])}…` : "Run All Tests"))
      .child(button("ts-failed", "Rerun Failed Tests", "Run only the tests that failed in the last run", (cx) => self.runTests(cx, { failedOnly: true })))
      .child(button("ts-watch", self.testingWatch ? "Watching…" : "Watch Tests", "Run tests again whenever the workspace changes", (cx) => self.watchTests(cx)))
      .child(div().w(180).flex_none().child(Input.new(self.testFilterInput).id("ts-filter")))
      .children(["all", "passed", "failed", "skipped"].map((status) => button(`ts-status-${status}`, status, `Show ${status} tests`, (cx) => {
        self.testStatus = status;
        cx.notify();
      })))
      .child(div().flex_1());
    const body = v_flex().id("vp-tests").size_full().bg(t.background).text_size(TEXT.small).text_color(t.foreground).child(toolbar);
    const rows = [];
    for (const [top, entry] of Object.entries(all)) {
      const filtered = filterTests(entry.results ?? [], { text: self.testFilter ?? "", status: self.testStatus ?? "all" });
      const sum = summarize(entry.results ?? []);
      rows.push(h_flex().id(`ts-h-${top}`).h(22).flex_none().px(10).gap(6).items_center().text_color(t.muted)
        .child(div().child(`${baseName(top)} · ${entry.runner ?? "no runner"}`))
        .child(div().text_size(TEXT.caption).text_color(t.dim).child(`${sum.passed} passed · ${sum.failed} failed · ${sum.skipped} skipped`)));
      if (entry.note) {
        rows.push(div().id(`ts-note-${top}`).pl(28).pr(10).py(2).text_size(TEXT.caption).text_color(t.dim).child(entry.note));
      }
      for (const node of testTree(filtered)) {
        self.testRows(t, top, node, 1, rows);
      }
    }
    if (!rows.length) {
      return body.child(div().p(12).text_color(t.dim).child("No test results yet. Run All Tests runs vitest, jest, node --test or pytest in the repo you are in."));
    }
    return body.child(v_flex().id("vp-test-rows").flex_1().min_h(0).overflow_y_scrollbar().py(4).children(rows));
  },
};
