import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("./qa.mjs", import.meta.url));
const skill = path.dirname(path.dirname(cli));
const clock = 1733333300000;

function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-qa-test-"));
  const out = path.join(tmp, "session");
  const run = (args, options = {}) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: skill, encoding: "utf8", timeout: 5000,
      env: { ...process.env, QA_OUT: options.out ?? out, QA_CACHE: path.join(tmp, "cache"), QA_NOW_MS: String(options.now ?? clock), QA_CASE_LIMIT_S: "180" },
    });
    assert.ifError(result.error);
    assert.equal(result.status, options.status ?? 0, result.stdout + result.stderr);
    return result.stdout;
  };
  const start = () => run(["start", "--surface", "selftest", "--out", out]);
  const evidence = (id) => {
    fs.writeFileSync(path.join(out, "evidence", `${id}.txt`), "test evidence\n");
    return `evidence/${id}.txt`;
  };
  const pass = (id, options) => run(["record", id, "pass", "--note", "observed", "--evidence", evidence(id)], options);
  const fail = (id, extra = [], options) => run(["record", id, "fail", "--note", "observed", "--actual", "same words", "--evidence", evidence(id), ...extra], options);
  return { tmp, out, run, start, pass, fail };
}

test("default output works from the skill, and a stale QA_OUT does not redirect start", () => {
  const { tmp, run } = fixture();
  assert.ok(run(["start", "--surface", "web", "--tag", "smoke"]).includes(path.join(tmp, "cache", "runs")));
  assert.match(run(["todo"], { out: "" }), /cases not recorded/u);
});

test("rejects missing, invalid, unknown and duplicate arguments", () => {
  const { run } = fixture();
  for (const args of [["start", "--surface"], ["start", "--surface", "typo"], ["start", "--surface", "web", "--taag", "smoke"], ["start", "--surface", "web", "--surface", "app"], ["areas", "--surface", "../../"], ["todo", "extra"]]) {
    assert.match(run(args, { status: 1 }), /^REFUSED /u);
  }
});

test("refuses an existing output folder and a symlink into source", () => {
  const { tmp, run, start } = fixture();
  start();
  assert.throws(start, /exists: pick a new --out/u);
  const link = path.join(tmp, "link");
  fs.symlinkSync(skill, link);
  assert.match(run(["start", "--surface", "web", "--out", path.join(link, "never-created")], { status: 1 }), /inside the source tree/u);
});

test("refuses missing, empty, and external evidence", () => {
  const { out, run, start } = fixture();
  start();
  run(["show", "st-pass"]);
  fs.writeFileSync(path.join(out, "evidence", "empty.txt"), "");
  fs.symlinkSync(cli, path.join(out, "evidence", "linked.txt"));
  for (const file of ["missing.txt", "empty.txt", "linked.txt", cli]) {
    assert.match(run(["record", "st-pass", "pass", "--note", "seen", "--evidence", file], { status: 1 }), /evidence file/u);
  }
});

test("rejects duplicate records and resumes after an interrupted append", () => {
  const { out, run, start, pass } = fixture();
  start();
  run(["show", "st-pass"]);
  pass("st-pass");
  assert.match(pass("st-pass", { status: 1 }), /already recorded/u);
  fs.appendFileSync(path.join(out, "results.jsonl"), '{"case_id":"st-blocked"');
  const todo = run(["todo"]);
  assert.match(todo, /3 of 4 cases not recorded/u);
  assert.doesNotMatch(todo, /st-pass/u);
  run(["record", "st-blocked", "blocked", "--note", "no evidence"]);
  assert.match(run(["todo"]), /2 of 4 cases not recorded/u);
});

test("enforces the clock and allows a blocked result after timeout", () => {
  const { run, start, pass } = fixture();
  start();
  run(["show", "st-pass"]);
  const now = clock + 180001;
  assert.match(pass("st-pass", { now, status: 1 }), /limit 180 s/u);
  assert.match(run(["record", "st-pass", "blocked", "--note", "timed out"], { now }), /OK st-pass blocked/u);
});

test("a later show does not reset the clock", () => {
  const { run, start, pass } = fixture();
  start();
  run(["show", "st-pass"]);
  assert.match(run(["show", "st-pass"], { now: clock + 60000 }), /120 s left/u);
  assert.match(run(["show", "st-pass"], { now: clock + 180001 }), /expired/u);
  assert.match(pass("st-pass", { now: clock + 180001, status: 1 }), /limit 180 s/u);
});

test("--evidence repeats and takes several files", () => {
  const { out, run, start } = fixture();
  start();
  run(["show", "st-pass"]);
  for (const name of ["a.txt", "b.txt", "c.txt"]) fs.writeFileSync(path.join(out, "evidence", name), "seen\n");
  run(["record", "st-pass", "pass", "--note", "seen", "--evidence", "evidence/a.txt", "evidence/b.txt", "--evidence", "evidence/c.txt"]);
  const row = JSON.parse(fs.readFileSync(path.join(out, "results.jsonl"), "utf8").trim().split("\n").pop());
  assert.equal(JSON.stringify(row.evidence).match(/[abc]\.txt/gu).length, 3);
  assert.match(run(["record", "st-blocked", "blocked", "--note", "x", "--note", "y"], { status: 1 }), /duplicate --note/u);
});

test("same error text is not a duplicate without an explicit link", () => {
  const { run, start, fail } = fixture();
  start();
  run(["show", "st-fail"]);
  run(["show", "st-same"]);
  assert.match(fail("st-same", ["--same-as", "st-fail"], { status: 1 }), /earlier primary failure/u);
  fail("st-fail");
  fail("st-same");
  assert.match(run(["report"]), /bugs: 2/u);
});

test("a duplicate case left blocked prevents a false fixed verdict", () => {
  const { out, tmp, run, start, fail } = fixture();
  start();
  for (const id of ["st-fail", "st-same"]) run(["show", id]);
  fail("st-fail");
  fail("st-same", ["--same-as", "st-fail"]);
  assert.match(run(["report"]), /bugs: 1/u);
  const old = path.join(out, "bugs.json");
  const next = path.join(tmp, "recheck");
  run(["recheck", old, "--out", next]);
  const evidence = path.join(next, "evidence", "pass.txt");
  fs.writeFileSync(evidence, "simulated fix\n");
  run(["show", "st-fail"], { out: next });
  run(["record", "st-fail", "pass", "--note", "fixed", "--evidence", evidence], { out: next });
  run(["record", "st-same", "blocked", "--note", "missing dependency"], { out: next });
  run(["report"], { out: next });
  const diff = run(["diff", old, path.join(next, "bugs.json")]);
  assert.match(diff, /fixed: 0\n/u);
  assert.match(diff, /not rechecked .*: 1/u);
});

test("diff lists accepted bugs under their own heading and never counts them", () => {
  const { tmp, run } = fixture();
  const bug = (id, extra = {}) => ({ id, severity: "low", surface: "selftest", case_id: `c-${id}`, case_ids: [`c-${id}`], title: `bug ${id}`, fingerprint: `fp-${id}`, ...extra });
  const old = path.join(tmp, "old.json");
  const next = path.join(tmp, "new.json");
  fs.writeFileSync(old, JSON.stringify({ surface: "selftest", bugs: [
    bug("A", { status: "blocked_api", status_reason: "no drop event" }),
    bug("B", { status: "accepted", status_reason: "needs undo stack" }),
    bug("C", { status: "fixed_unit_tested", status_reason: "unit tested" }),
    bug("D", { status: "accepted" }),
    bug("E", { status: "open", status_reason: "ignored" }),
  ] }));
  // A fails again, B is not run (blocked), C is not run, D and E fail again.
  fs.writeFileSync(next, JSON.stringify({ surface: "selftest", passed_cases: [], bugs: [bug("A"), bug("D"), bug("E")] }));
  const diff = run(["diff", old, next]);
  assert.match(diff, /still open: 2\n {2}D .*\n {2}E /u);
  assert.match(diff, /not rechecked .*: 0\n/u);
  assert.match(diff, /accepted \(not counted\): 3\n {2}A \[blocked_api\] no drop event\n {2}B \[accepted\] needs undo stack\n {2}C \[fixed_unit_tested\] unit tested/u);
});

test("diff lists a new bug on an accepted old bug's case under accepted, not new", () => {
  const { tmp, run } = fixture();
  const bug = (id, caseId, extra = {}) => ({ id, severity: "low", surface: "selftest", case_id: caseId, case_ids: [caseId], title: `bug ${id}`, fingerprint: `fp-${id}`, ...extra });
  const old = path.join(tmp, "old.json");
  const next = path.join(tmp, "new.json");
  fs.writeFileSync(old, JSON.stringify({ surface: "selftest", bugs: [
    bug("X-9", "case-a", { status: "accepted", status_reason: "needs undo stack" }),
    bug("O-1", "case-b", { status: "open" }),
  ] }));
  fs.writeFileSync(next, JSON.stringify({ surface: "selftest", passed_cases: [], bugs: [bug("BUG-021", "case-a"), bug("BUG-022", "case-b"), bug("BUG-023", "case-c")] }));
  const diff = run(["diff", old, next]);
  assert.match(diff, /new: 2\n {2}BUG-022 .*\n {2}BUG-023 /u);
  assert.match(diff, /accepted \(not counted\): 2\n {2}X-9 \[accepted\] needs undo stack\n {2}BUG-021 \[accepted\] same case as X-9: bug BUG-021/u);
});

test("recheck --cases keeps a slice and refuses unknown or unlisted ids", () => {
  const { out, tmp, run, start, fail } = fixture();
  start();
  for (const id of ["st-fail", "st-same"]) run(["show", id]);
  fail("st-fail");
  fail("st-same");
  run(["report"]);
  const old = path.join(out, "bugs.json");
  const bugs = JSON.parse(fs.readFileSync(old, "utf8")).bugs;
  assert.equal(bugs.length, 2);
  run(["recheck", old, "--cases", "st-same", "--out", path.join(tmp, "slice")]);
  const todo = run(["todo"], { out: path.join(tmp, "slice") });
  assert.ok(todo.includes("st-same") && !todo.includes("st-fail"), todo);
  assert.match(run(["recheck", old, "--cases", "st-fail,nope-1", "--out", path.join(tmp, "s2")], { status: 1 }), /unknown case id nope-1/u);
  assert.match(run(["recheck", old, "--cases", "st-pass", "--out", path.join(tmp, "s3")], { status: 1 }), /no bug in .* lists case st-pass/u);
});

test("diff merges several NEW files: union of bugs and passes, a later pass overrides an earlier fail", () => {
  const { tmp, run } = fixture();
  const bug = (id, extra = {}) => ({ id, severity: "low", surface: "selftest", case_id: `c-${id}`, case_ids: [`c-${id}`], title: `bug ${id}`, fingerprint: `fp-${id}`, ...extra });
  const write = (name, data) => {
    const file = path.join(tmp, name);
    fs.writeFileSync(file, JSON.stringify({ surface: "selftest", ...data }));
    return file;
  };
  const old = write("old.json", { bugs: [bug("A"), bug("B"), bug("C"), bug("D"), bug("E")] });
  // Slice 1: A still fails, B passes, C fails. Slice 2: C passes (rerun), D still fails, a new bug N appears, B is not run.
  const one = write("new1.json", { passed_cases: ["c-B"], bugs: [bug("A"), bug("C")] });
  const two = write("new2.json", { passed_cases: ["c-C"], bugs: [bug("D"), bug("N")] });
  const diff = run(["diff", old, one, two]);
  assert.match(diff, /^new files read \(2, later overrides earlier\): .*new1\.json, .*new2\.json\n/u);
  assert.match(diff, /fixed: 2\n {2}B .*\n {2}C /u);
  assert.match(diff, /still open: 2\n {2}A .*\n {2}D /u);
  assert.match(diff, /new: 1\n {2}N /u);
  assert.match(diff, /not rechecked .*: 1\n {2}E /u);
  assert.match(run(["diff", old, one, write("other.json", { surface: "web", bugs: [] })], { status: 1 }), /same surface/u);
  // One NEW file prints no "new files read" line.
  assert.doesNotMatch(run(["diff", old, one]), /new files read/u);
});

test("empty-editor setup closes tabs with a selector that matches one element", () => {
  const cases = JSON.parse(fs.readFileSync(path.join(skill, "cases", "web", "empty-editor.json"), "utf8")).cases;
  for (const testCase of cases.filter((item) => item.id === "web-emp-01" || item.id === "web-emp-02")) {
    const closes = testCase.setup.filter((line) => line.includes("tab-close"));
    assert.ok(closes.length > 0, `${testCase.id} setup closes no tab`);
    for (const line of closes) {
      assert.ok(line.includes("'#tabs .tab-close >> nth=0'"), `${testCase.id} has a strict-mode-unsafe selector: ${line}`);
    }
  }
});

test("app-scm-05 cleanup restores the user scm.view, and app-prb-03 clicks the status bar counts by label", () => {
  const scm = JSON.parse(fs.readFileSync(path.join(skill, "cases", "app", "scm-app.json"), "utf8")).cases.find((item) => item.id === "app-scm-05");
  assert.ok(scm.setup.some((line) => line.includes("app-guard.sh save app-scm-05")), "app-scm-05 does not save the user settings");
  assert.ok(scm.cleanup.some((line) => line.includes("app-guard.sh restore app-scm-05")), "app-scm-05 cleanup does not restore the user scm.view");
  assert.ok(!scm.cleanup.some((line) => line.includes('view:"flat"')), "app-scm-05 cleanup overwrites scm.view");
  const prb = JSON.parse(fs.readFileSync(path.join(skill, "cases", "app", "problems.json"), "utf8")).cases.find((item) => item.id === "app-prb-03");
  assert.ok(prb.steps.some((line) => line.startsWith("scripts/app-click.sh label ")), "app-prb-03 does not click by label");
});

test("app Output log: the fixture replaces the user log, restore keeps user lines and app lines", () => {
  const { tmp, out, start } = fixture();
  start();
  const log = path.join(tmp, "Library", "herdr-vscode.log");
  const env = { ...process.env, QA_OUT: out, QA_OUTPUT_LOG: log, QA_CACHE: path.join(tmp, "cache") };
  const sh = (script, args = []) => spawnSync(path.join(path.dirname(cli), script), args, { encoding: "utf8", env, timeout: 60000 });
  const made = sh("fixture-create.sh");
  assert.equal(made.status, 0, made.stdout + made.stderr);
  const fixtureLog = fs.readFileSync(path.join(out, "fixture", "output.log"), "utf8");
  assert.equal(fixtureLog.split("\n").filter(Boolean).length, 80);
  assert.match(sh("app-output-log.sh", ["check"]).stdout, /^FAIL no Output log/);

  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, "user line one\nuser line two\n");
  assert.match(sh("app-output-log.sh", ["check"]).stdout, /^FAIL the Output log is not the fixture log/);
  const saved = path.join(tmp, "saved");
  fs.mkdirSync(saved);
  assert.match(sh("app-output-log.sh", ["install", saved]).stdout, /^OK fixture log installed \(80 lines\)/);
  assert.equal(fs.readFileSync(log, "utf8"), fixtureLog, "the log is the fixture log, no user line");
  assert.match(sh("app-output-log.sh", ["check"]).stdout, /^OK/);
  fs.appendFileSync(log, "2026-12-05T10:00:00Z INFO [app] appended during the run\n");
  assert.equal(sh("app-output-log.sh", ["lines"]).stdout.trim(), "81");
  assert.match(sh("app-output-log.sh", ["summary"]).stdout, /^OK fixture=80 appended=1\n$/);

  assert.match(sh("app-output-log.sh", ["restore", saved]).stdout, /^OK log restored \(1 lines the app appended kept\)/);
  assert.equal(fs.readFileSync(log, "utf8"), "user line one\nuser line two\n2026-12-05T10:00:00Z INFO [app] appended during the run\n");
  assert.match(sh("app-output-log.sh", ["restore", saved]).stdout, /^OK log already restored/);
  assert.match(sh("fixture-port.sh", ["stop"]).stdout, /^OK listener pid \d+ stopped/);
});

test("app Output log: restore of a log that did not exist keeps only the app's lines, and a replaced log is refused", () => {
  const { tmp, out, start } = fixture();
  start();
  const log = path.join(tmp, "Library", "herdr-vscode.log");
  const env = { ...process.env, QA_OUT: out, QA_OUTPUT_LOG: log, QA_CACHE: path.join(tmp, "cache") };
  const sh = (script, args = []) => spawnSync(path.join(path.dirname(cli), script), args, { encoding: "utf8", env, timeout: 60000 });
  assert.equal(sh("fixture-create.sh").status, 0);
  const saved = path.join(tmp, "saved");
  fs.mkdirSync(saved);
  assert.match(sh("app-output-log.sh", ["install", saved]).stdout, /^OK fixture log installed/);
  fs.appendFileSync(log, "app line\n");
  assert.match(sh("app-output-log.sh", ["restore", saved]).stdout, /^OK log restored/);
  assert.equal(fs.readFileSync(log, "utf8"), "app line\n");

  const saved2 = path.join(tmp, "saved2");
  fs.mkdirSync(saved2);
  fs.writeFileSync(log, "user line\n");
  assert.match(sh("app-output-log.sh", ["install", saved2]).stdout, /^OK fixture log installed/);
  fs.writeFileSync(log, "somebody replaced the log\n");
  const refused = sh("app-output-log.sh", ["restore", saved2]);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /^FAIL .* no longer starts with the fixture log/);
  assert.equal(fs.readFileSync(path.join(saved2, "output.log"), "utf8"), "user line\n", "the saved user lines stay in the backup");
  assert.match(sh("fixture-port.sh", ["stop"]).stdout, /^OK listener pid \d+ stopped/);
});

test("app guard: user-scope files are saved and restored byte for byte, a file the user lacked is trashed", () => {
  const { tmp, out, start } = fixture();
  start();
  const home = path.join(tmp, "home");
  const bin = path.join(tmp, "bin");
  const trashed = path.join(tmp, "trashed");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "trash"), `#!/bin/sh\nfor f in "$@"; do mkdir -p "${trashed}" && mv "$f" "${trashed}/$(basename "$f")" || exit 1; done\n`, { mode: 0o755 });
  const env = { ...process.env, QA_OUT: out, QA_GUARD_HOME: home, PATH: `${bin}:${process.env.PATH}` };
  const sh = (args) => spawnSync(path.join(path.dirname(cli), "app-guard.sh"), args, { encoding: "utf8", env, timeout: 30000 });
  const vs = path.join(home, ".config", "herdr-vscode", "settings.json");
  const exp = path.join(home, ".config", "herdr-vscode", "settings-export.json");
  const keys = path.join(home, ".config", "herdr-app", "keys.json");
  fs.mkdirSync(path.dirname(vs), { recursive: true });
  fs.mkdirSync(path.dirname(keys), { recursive: true });
  const original = Buffer.from('{\n  "editor": { "wordWrap": false },\r\n  "x": "\u00e9"\n}  \n');
  fs.writeFileSync(vs, original);
  fs.writeFileSync(keys, "[]\n");

  assert.match(sh(["check", "never"]).stdout, /^FAIL guard never was not saved/);
  assert.match(sh(["save", "bad/tag"]).stdout, /^FAIL usage/);
  assert.match(sh(["save", "app-set-06"]).stdout, /^OK guard app-set-06 saved 6 files/);
  assert.match(sh(["check", "app-set-06"]).stdout, /^OK guard app-set-06 unchanged/);

  fs.writeFileSync(vs, '{"editor":{"wordWrap":true}}\n');
  fs.writeFileSync(exp, "exported\n");
  fs.unlinkSync(keys);
  const changed = sh(["check", "app-set-06"]);
  assert.equal(changed.status, 1);
  assert.match(changed.stdout, /^FAIL guard app-set-06: changed .*settings\.json .*settings-export\.json .*keys\.json/);

  const restored = sh(["restore", "app-set-06"]);
  assert.equal(restored.status, 0, restored.stdout);
  assert.match(restored.stdout, /^OK guard app-set-06 restored .*SHA-256 matches/);
  assert.ok(fs.readFileSync(vs).equals(original), "settings.json is byte for byte the original");
  assert.equal(fs.readFileSync(keys, "utf8"), "[]\n");
  assert.ok(!fs.existsSync(exp), "settings-export.json did not exist before the case");
  assert.equal(fs.readFileSync(path.join(trashed, "settings-export.json"), "utf8"), "exported\n");
  assert.match(sh(["restore", "app-set-06"]).stdout, /^OK guard app-set-06 not saved/);

  // A restore that cannot reach the saved checksum fails and keeps the backup.
  assert.match(sh(["save", "stuck"]).stdout, /^OK guard stuck saved/);
  fs.writeFileSync(vs, "changed\n");
  fs.writeFileSync(path.join(bin, "trash"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  fs.writeFileSync(exp, "again\n");
  const stuck = sh(["restore", "stuck"]);
  assert.equal(stuck.status, 1);
  assert.match(stuck.stdout, /^FAIL guard stuck: SHA-256 still differs after restore: .*settings-export\.json/);
  assert.ok(fs.existsSync(path.join(out, "native", "guard-stuck", "manifest")), "the backup stays after a failed restore");
  assert.ok(fs.readFileSync(vs).equals(original), "the other files are restored even when one fails");
});

test("app cases that write user-scope files save and restore them through app-guard.sh", () => {
  const ids = { "keybindings.json": ["app-key-02"], "settings.json": ["app-set-05", "app-set-06", "app-set-08", "app-set-10"], "ports.json": ["app-prt-08"], "projects-app.json": ["app-prj-01", "app-prj-02"], "pending-app.json": ["app-pen-01", "app-pen-02"] };
  for (const [file, list] of Object.entries(ids)) {
    const cases = JSON.parse(fs.readFileSync(path.join(skill, "cases", "app", file), "utf8")).cases;
    for (const id of list) {
      const item = cases.find((c) => c.id === id);
      assert.ok(item.setup.some((l) => l.startsWith(`scripts/app-guard.sh save ${id}`)), `${id} setup does not save the guard`);
      assert.ok(item.cleanup.some((l) => l.startsWith(`scripts/app-guard.sh restore ${id}`)), `${id} cleanup does not restore the guard`);
      if (/^app-(prj|pen)-/.test(id)) {
        assert.ok(item.setup.some((l) => l === `scripts/app-sources.sh install ${id}`), `${id} setup does not install the fixture sources`);
      }
    }
  }
  const space = fs.readFileSync(path.join(path.dirname(cli), "app-space.sh"), "utf8");
  assert.ok(space.includes("app-guard.sh\" save run") && space.includes("app-guard.sh\" restore run"), "app-space.sh open/close do not use the guard");
});

test("app fixture sources: Projects and Pending Repos read only the fixture, and the guard puts the user files back", () => {
  const { tmp, out, start } = fixture();
  start();
  const home = path.join(tmp, "home");
  const bin = path.join(tmp, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "trash"), `#!/bin/sh\nfor f in "$@"; do mv "$f" "${tmp}/trashed-$(basename "$f")" || exit 1; done\n`, { mode: 0o755 });
  const env = { ...process.env, QA_OUT: out, QA_GUARD_HOME: home, QA_CACHE: path.join(tmp, "cache"), PATH: `${bin}:${process.env.PATH}` };
  const sh = (script, args = []) => spawnSync(path.join(path.dirname(cli), script), args, { encoding: "utf8", env, timeout: 60000 });
  const made = sh("fixture-create.sh");
  assert.equal(made.status, 0, made.stdout + made.stderr);
  const fx = path.join(fs.realpathSync(out), "fixture");
  const projectsFile = path.join(home, ".config/herdr/plugins/config/barnuri.project-manager/projects.json");
  const cacheFile = path.join(home, ".config/herdr/plugins/state/barnuri.project-manager/projects-cache.json");
  const settingsFile = path.join(home, ".config/herdr-vscode/settings.json");
  for (const file of [projectsFile, settingsFile]) fs.mkdirSync(path.dirname(file), { recursive: true });
  const userProjects = '{\n  "globs": ["~/sandbox/**/.git"],\r\n  "projects": []\n}  \n';
  const userSettings = '{\n  "editor": { "wordWrap": true },\n  "pending": { "root": "~/mine" }\n}\n';
  fs.writeFileSync(projectsFile, userProjects);
  fs.writeFileSync(settingsFile, userSettings);

  assert.match(sh("app-sources.sh", ["install", "app-prj-01"]).stdout, /^FAIL save the guard first/);
  assert.equal(fs.readFileSync(projectsFile, "utf8"), userProjects, "a refused install writes nothing");
  assert.match(sh("app-guard.sh", ["save", "app-prj-01"]).stdout, /^OK guard app-prj-01 saved 6 files/);
  const installed = sh("app-sources.sh", ["install", "app-prj-01"]);
  assert.match(installed.stdout, /^OK fixture sources installed/, installed.stdout);

  const projects = JSON.parse(fs.readFileSync(projectsFile, "utf8"));
  assert.deepEqual(projects.globs, []);
  assert.deepEqual(projects.projects, [{ name: "qa-fixture-one", path: path.join(fx, "one") }]);
  assert.deepEqual(JSON.parse(fs.readFileSync(cacheFile, "utf8")), projects.projects);
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  assert.deepEqual(settings.editor, { wordWrap: true }, "other settings stay");
  assert.deepEqual(settings.pending, { root: path.join(fx, "pending-root"), auditScript: path.join(fx, "audit.py") });

  // The audit the view runs (python3 -I <script> --json --root DIR) sees one repo with one unpushed commit.
  const audit = spawnSync("python3", ["-I", settings.pending.auditScript, "--json", "--root", settings.pending.root], { encoding: "utf8", timeout: 30000 });
  assert.equal(audit.status, 0, audit.stderr);
  const result = JSON.parse(audit.stdout);
  assert.equal(result.scanned, 1);
  assert.equal(result.pending.length, 1);
  assert.equal(path.basename(result.pending[0].repo), "qa-pending");
  assert.equal(result.pending[0].status.ahead, 1);

  const restored = sh("app-guard.sh", ["restore", "app-prj-01"]);
  assert.match(restored.stdout, /^OK guard app-prj-01 restored .*SHA-256 matches/, restored.stdout);
  assert.equal(fs.readFileSync(projectsFile, "utf8"), userProjects);
  assert.equal(fs.readFileSync(settingsFile, "utf8"), userSettings);
  assert.ok(!fs.existsSync(cacheFile), "the user had no projects cache");

  assert.match(sh("app-guard.sh", ["save", "app-leak"]).stdout, /^OK guard app-leak saved/);
  assert.match(sh("app-guard.sh", ["leaks"]).stdout, /^FAIL unrestored guards: app-leak/);
  assert.match(sh("app-guard.sh", ["leaks", "app-leak"]).stdout, /^OK no unrestored guards/);
  sh("app-guard.sh", ["restore", "app-leak"]);
  assert.match(sh("app-guard.sh", ["leaks"]).stdout, /^OK no unrestored guards/);
  assert.match(sh("fixture-port.sh", ["stop"]).stdout, /^OK listener pid \d+ stopped/);
});

test("record accepts exploration ids with a multi-word area", () => {
  const { run, start, out } = fixture();
  start();
  fs.writeFileSync(path.join(out, "evidence", "x.txt"), "x\n");
  run(["record", "X-git-hist-3", "pass", "--title", "odd", "--note", "seen", "--evidence", "evidence/x.txt"]);
  assert.match(fs.readFileSync(path.join(out, "results.jsonl"), "utf8"), /"area":"git-hist"/u);
});

test("web sandbox: stand-in hc lists, opens, types in, and kills a terminal; Projects and Pending are seeded", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-qa-hc-"));
  const state = path.join(tmp, "hc-state.json");
  const hc = (...args) => {
    const result = spawnSync(process.execPath, [path.join(path.dirname(cli), "fake-hc.mjs"), ...args], { encoding: "utf8", env: { ...process.env, QA_HC_STATE: state, QA_HC_CWD: tmp } });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
  };
  assert.deepEqual(JSON.parse(hc("ls", "--json")).terminals, []);
  hc("--qa", "seed");
  assert.equal(JSON.parse(hc("ls", "--json")).terminals[0].name, "qa-fixture");
  const { address } = JSON.parse(hc("run", "--bg", "--no-parent", "--json", "--cwd", tmp));
  hc("send", address, "echo QA_TERM_OK");
  assert.equal(JSON.parse(hc("read", address, "--lines", "0", "--json")).text.match(/QA_TERM_OK/gu).length, 2);
  hc("kill", address, "--json");
  assert.equal(JSON.parse(hc("ls", "--json")).terminals.length, 1);
  const sandbox = fs.readFileSync(path.join(path.dirname(cli), "web-sandbox.mjs"), "utf8");
  assert.match(sandbox, /projects\.json/u);
  assert.match(sandbox, /auditScript/u);
});

test("native cases name click targets by label, not literal coordinates", () => {
  const dir = path.join(skill, "cases", "app");
  for (const file of fs.readdirSync(dir)) {
    for (const item of JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).cases) {
      for (const line of [...item.setup, ...item.steps, ...item.cleanup]) {
        assert.ok(!/^scripts\/app-click\.sh (click |double |right |move )?\d+ \d+\b/u.test(line), `${item.id} clicks literal coordinates: ${line}`);
      }
    }
  }
});

test("web-emp and web-his cases use selectors that match one element", () => {
  const web = (file, id) => JSON.parse(fs.readFileSync(path.join(skill, "cases", "web", file), "utf8")).cases.find((item) => item.id === id);
  for (const id of ["web-emp-01", "web-emp-02"]) assert.ok(web("empty-editor.json", id).setup.join("\n").includes(".tab-close >> nth=0"), `${id} closes tabs with a multi-match selector`);
  for (const id of ["web-his-03", "web-his-04"]) {
    const text = web("history.json", id).steps.join("\n");
    assert.ok(!text.includes("#sidebar-body input") && !text.includes(":text("), `${id} uses a selector that matches nothing`);
  }
  const his04 = web("history.json", "web-his-04");
  assert.ok(his04.steps.some((line) => line.includes(".graph-detail .detail-file-open")), "web-his-04 counts the changed-file rows");
  assert.ok(/whole file/u.test(his04.judge) && /screenshot/u.test(his04.judge), "web-his-04 judge says to read the full text file, not the screenshot");
});
