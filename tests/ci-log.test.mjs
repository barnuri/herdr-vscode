import { test } from "node:test";
import assert from "node:assert/strict";
import { parseJobLog, nextError, widestRow } from "../mods/herdr-vscode-ci/ci-log-core.js";

const ESC = "\x1b";

test("GitHub log: timestamps, groups, commands, errors and the failed step", () => {
  const text = [
    "\uFEFF2026-11-30T21:22:05.3380756Z Current runner version: '2.330.0'",
    "2026-11-30T21:22:05.3404867Z ##[group]Run actions/checkout@v4",
    "2026-11-30T21:22:05.3404867Z with:",
    "2026-11-30T21:22:05.3410525Z ##[endgroup]",
    "2026-11-30T21:22:06.4036411Z ##[group]Initializing the repository",
    "2026-11-30T21:22:06.4036411Z [command]/usr/bin/git init",
    "2026-11-30T21:22:06.4302765Z ##[endgroup]",
    "2026-11-30T21:22:08.4554689Z ##[group]Run npm test",
    `2026-11-30T21:22:08.4555051Z ${ESC}[36;1mnpm test${ESC}[0m`,
    "2026-11-30T21:22:08.4555051Z ##[endgroup]",
    "2026-11-30T21:22:08.8686059Z not ok 2 - mods carry the current shared code",
    "2026-11-30T21:22:09.3363112Z ##[error]Process completed with exit code 1.",
    "2026-11-30T21:22:09.6316589Z ##[warning]Node.js 20 is deprecated.",
    "",
  ].join("\n");
  const log = parseJobLog(text, "github");
  assert.deepEqual(log.rows.map((row) => [row.kind, row.text]), [
    ["plain", "Current runner version: '2.330.0'"],
    ["group", "Run actions/checkout@v4"],
    ["plain", "with:"],
    ["group", "Initializing the repository"],
    ["command", "/usr/bin/git init"],
    ["group", "Run npm test"],
    ["plain", "npm test"],
    ["plain", "not ok 2 - mods carry the current shared code"],
    ["error", "Process completed with exit code 1."],
    ["warning", "Node.js 20 is deprecated."],
  ]);
  assert.deepEqual(log.errors, [8]);
  assert.deepEqual(log.warnings, [9]);
  // The step header above the first error, not the nested "Initializing" group.
  assert.equal(log.failedStep, 5);
});

test("GitLab trace: sections, carriage-return rewrites, red and ERROR lines", () => {
  const text = [
    `section_start:1700000000:prepare_executor\r${ESC}[0K${ESC}[0K${ESC}[36;1mPreparing the "docker" executor${ESC}[0;m`,
    "Using Docker executor",
    `section_end:1700000001:prepare_executor\r${ESC}[0K`,
    `section_start:1700000002:step_script[collapsed=true]\r${ESC}[0K${ESC}[0K${ESC}[36;1mExecuting "step_script" stage${ESC}[0;m`,
    "Downloading 10%\rDownloading 50%\rDownloading 100%",
    `${ESC}[31;1mnpm ERR! test failed${ESC}[0;m`,
    `section_end:1700000003:step_script\r${ESC}[0K`,
    `${ESC}[31;1mERROR: Job failed: exit code 1${ESC}[0;m`,
    "WARNING: cache not found",
  ].join("\n");
  const log = parseJobLog(text, "gitlab");
  assert.deepEqual(log.rows.map((row) => [row.kind, row.text]), [
    ["group", 'Preparing the "docker" executor'],
    ["plain", "Using Docker executor"],
    ["group", 'Executing "step_script" stage'],
    ["plain", "Downloading 100%"],
    ["error", "npm ERR! test failed"],
    ["error", "ERROR: Job failed: exit code 1"],
    ["warning", "WARNING: cache not found"],
  ]);
  assert.deepEqual(log.errors, [4, 5]);
  assert.equal(log.failedStep, 2);
});

test("no errors: no failed step; tabs become spaces; empty log", () => {
  const log = parseJobLog("2026-01-01T00:00:00Z a\tb\n", "github");
  assert.deepEqual(log.rows, [{ text: "a    b", kind: "plain" }]);
  assert.equal(log.failedStep, -1);
  assert.deepEqual(parseJobLog("", "github").rows, []);
  assert.deepEqual(parseJobLog(null, "gitlab").rows, []);
});

test("an error with no step header above it is its own target", () => {
  assert.equal(parseJobLog("##[error]boom", "github").failedStep, 0);
  assert.equal(parseJobLog("##[group]Setup\n##[endgroup]\n##[error]boom", "github").failedStep, 0);
});

test("nextError wraps both ways", () => {
  assert.equal(nextError([], 0, 1), -1);
  assert.equal(nextError([3, 7], -1, 1), 3);
  assert.equal(nextError([3, 7], 3, 1), 7);
  assert.equal(nextError([3, 7], 7, 1), 3);
  assert.equal(nextError([3, 7], -1, -1), 7);
  assert.equal(nextError([3, 7], 7, -1), 3);
  assert.equal(nextError([3, 7], 3, -1), 7);
});

test("widestRow", () => {
  assert.equal(widestRow([{ text: "ab", kind: "plain" }, { text: "abcd", kind: "plain" }]), 4);
  assert.equal(widestRow([]), 0);
});
