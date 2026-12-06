#!/usr/bin/env node
// qa.mjs: the herdr-qa case list, result recorder and bug report. Node, no dependencies.
// Run `node qa.mjs help` for the commands. Every command prints short lines and exits 1 on refusal.
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.dirname(SCRIPTS);
const REPO = path.resolve(SKILL, "../..");
const CASES = path.join(SKILL, "cases");
const CACHE = process.env.QA_CACHE || path.join(os.homedir(), ".cache/herdr-qa");
const LIMIT_S = Number(process.env.QA_CASE_LIMIT_S ?? 180);
const SURFACES = ["web", "app", "selftest"];
const STATUSES = ["pass", "fail", "blocked"];
const SEVERITIES = ["high", "medium", "low"];
// Exploration ids (X-<area>-<n>) are not cases: record and show them with --title.
const isExplore = (id) => /^X-[a-z0-9]+(?:-[a-z0-9]+)*-\d+$/u.test(id);
const areaOf = (id) => (id.startsWith("X-") ? id.split("-").slice(1, -1).join("-") : id.split("-")[1]);

const HELP = `usage: node qa.mjs <command>
  start --surface web|app [--tag smoke|full] [--area A] [--by MODEL] [--out DIR]
                                                     start a session (output: $QA_CACHE/runs unless --out is set)
  list [--surface S] [--area A] [--tag smoke|full]   print cases: id  tag  area  title
  areas [--surface S]                                print areas and case counts
  show <case-id>                                     print one case with exact steps; starts its 3-minute clock
  record <case-id> pass|fail|blocked --note "..." [--evidence FILE ...]
         fail also needs --actual "..." and an --evidence file; optional --severity high|medium|low,
         --same-as <case-id> (same defect as that case), --expected "...", --steps "a | b | c"
         X-<area>-<n> ids (exploration, no case file) need --title "..." and no show; fail also needs --expected and --steps
  todo                                               print the cases in this session not recorded yet
  report                                             write bugs.json and bugs.md, print a 5-line summary
  diff OLD.json NEW.json [NEW2.json ...]            list fixed, still open, new, not rechecked and accepted bugs;
                                                     several NEW files (same surface) merge: a later file is a rerun
  recheck BUGS.json [--surface web|app] [--cases id1,id2] [--by MODEL] [--out DIR]
                                                     start a session with only the cases of those bugs;
                                                     a merged file without a top-level surface needs --surface;
                                                     --cases narrows it to those case ids (a slice of a long recheck)
  selftest                                           test this CLI with the fixture cases in cases/selftest`;

function die(message) {
  console.log(`REFUSED ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const positional = [];
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const key = arg.slice(2);
    if (Object.hasOwn(flags, key) && key !== "evidence") die(`duplicate --${key}`);
    const values = [];
    while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
      values.push(argv[i + 1]);
      i += 1;
    }
    if (!values.length || (key !== "evidence" && values.length !== 1)) die(`--${key} needs ${key === "evidence" ? "at least one value" : "one value"}`);
    flags[key] = [...(flags[key] || []), ...values];
  }
  const one = (key) => (flags[key] ? flags[key].join(" ") : undefined);
  return { positional, flags, one };
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
function replaceJson(file, value) {
  const temp = `${file}.${process.pid}.tmp`;
  writeJson(temp, value);
  fs.renameSync(temp, file);
}
const today = () => new Date().toISOString().slice(0, 10);
const now = () => Number(process.env.QA_NOW_MS || Date.now());

// All cases of one surface (or all surfaces), each with surface and area filled in.
function loadCases(surface) {
  const surfaces = surface ? [surface] : SURFACES;
  const cases = [];
  for (const name of surfaces) {
    const dir = path.join(CASES, name);
    if (!fs.existsSync(dir)) {
      continue;
    }
    for (const file of fs.readdirSync(dir).filter((entry) => entry.endsWith(".json")).sort()) {
      const data = readJson(path.join(dir, file));
      for (const item of data.cases || []) {
        cases.push({ surface: name, area: data.area, ...item, file: path.join("cases", name, file) });
      }
    }
  }
  return cases;
}

function validateCase(item) {
  const problems = [];
  for (const key of ["id", "area", "title", "expect", "judge", "tag"]) {
    if (typeof item[key] !== "string" || !item[key].trim()) {
      problems.push(`${key} missing`);
    }
  }
  for (const key of ["setup", "steps", "cleanup"]) {
    if (!Array.isArray(item[key]) || item[key].some((step) => typeof step !== "string" || !step.trim())) {
      problems.push(`${key} must be a list of nonempty strings`);
    }
  }
  if (Array.isArray(item.steps) && !item.steps.length) {
    problems.push("no steps");
  }
  if (!["smoke", "full"].includes(item.tag)) {
    problems.push(`tag ${item.tag} is not smoke|full`);
  }
  return problems;
}

// ---- session ----

function insideRepoSource(dir) {
  let parent = dir;
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  const resolved = path.resolve(fs.realpathSync(parent), path.relative(parent, dir));
  const rel = path.relative(fs.realpathSync(REPO), resolved);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function sessionDir() {
  const dir = process.env.QA_OUT || (fs.existsSync(path.join(CACHE, "current")) ? fs.readFileSync(path.join(CACHE, "current"), "utf8").trim() : "");
  if (!dir || !fs.existsSync(path.join(dir, "session.json"))) {
    die("no QA session: run `node qa.mjs start --surface web|app` first");
  }
  if (insideRepoSource(path.resolve(dir))) die("QA_OUT is inside the source tree");
  return fs.realpathSync(dir);
}

function loadSession() {
  const dir = sessionDir();
  const session = readJson(path.join(dir, "session.json"));
  return { dir, session, save: () => replaceJson(path.join(dir, "session.json"), session) };
}

function startSession({ surface, by, out, only = null, prev = null }) {
  if (!SURFACES.includes(surface)) {
    die("--surface must be web or app");
  }
  let dir = out;
  if (!dir) {
    const base = path.resolve(CACHE, "runs", `${today()}-${surface}`);
    dir = base;
    for (let n = 2; fs.existsSync(dir); n += 1) {
      dir = `${base}-${n}`;
    }
  }
  dir = path.resolve(dir);
  if (insideRepoSource(dir)) {
    die(`output ${dir} is inside the source tree ${REPO}: use a new --out directory outside it`);
  }
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  if (fs.existsSync(dir)) die(`${dir} exists: pick a new --out directory`);
  fs.mkdirSync(dir, { mode: 0o700 });
  dir = fs.realpathSync(dir);
  fs.mkdirSync(path.join(dir, "evidence"));
  const session = { surface, by: by || process.env.QA_MODEL || "unknown", started: new Date(now()).toISOString(), only, prev, shown: {} };
  writeJson(path.join(dir, "session.json"), session);
  fs.writeFileSync(path.join(dir, "results.jsonl"), "");
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(path.join(CACHE, "current"), dir);
  const count = sessionCases(session).length;
  console.log(`OK session ${surface} at ${dir}`);
  console.log(`cases: ${count}${prev ? " (recheck)" : only ? " (filtered)" : ""}. Next: node ${path.relative(process.cwd(), path.join(SCRIPTS, "qa.mjs")) || "qa.mjs"} todo`);
  return dir;
}

// Cases of the session. A recheck also lists each X id in `only` as a pseudo case, with the title and
// steps of its entry in the previous bugs.json. An X id with no such entry keeps its id and says so in the title.
function sessionCases(session) {
  const cases = loadCases(session.surface);
  if (!session.only) return cases;
  const listed = cases.filter((item) => session.only.includes(item.id));
  const previous = session.prev && fs.existsSync(session.prev) ? readJson(session.prev).bugs || [] : [];
  const pseudo = session.only.filter((id) => isExplore(id) && !cases.some((item) => item.id === id)).map((id) => {
    const bug = previous.find((entry) => entry.case_ids?.includes(id));
    const known = Boolean(bug?.title);
    return {
      id,
      surface: session.surface,
      area: bug?.area || areaOf(id),
      title: known ? bug.title : `${id}: no entry in the previous bugs.json`,
      tag: "exploration",
      setup: [],
      steps: known && bug.steps ? bug.steps : [],
      cleanup: [],
      expect: bug?.expected || "",
      judge: known ? "re-run the steps of this bug" : "no previous steps: record with --title and --steps",
      severity: bug?.severity,
    };
  });
  return [...listed, ...pseudo];
}

function readResults(dir) {
  const file = path.join(dir, "results.jsonl");
  if (!fs.existsSync(file)) {
    return [];
  }
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.pop(); // A record commits only when its newline reaches disk.
  return lines.filter(Boolean).map((line) => JSON.parse(line));
}

// The last result per case id.
function latestResults(dir) {
  const latest = new Map();
  for (const result of readResults(dir)) {
    latest.set(result.case_id, result);
  }
  return latest;
}

// ---- commands ----

function cmdList(args) {
  const surface = args.one("surface");
  if (surface && !SURFACES.includes(surface)) {
    die("--surface must be web or app");
  }
  const area = args.one("area");
  const tag = args.one("tag");
  let cases = loadCases(surface).filter((item) => item.surface !== "selftest" || surface === "selftest");
  if (area) {
    cases = cases.filter((item) => item.area.toLowerCase() === area.toLowerCase());
  }
  if (tag) {
    cases = cases.filter((item) => item.tag === tag);
  }
  for (const item of cases) {
    console.log(`${item.id}  ${item.tag}  ${item.area}  ${item.title}`);
  }
  for (const name of SURFACES) {
    const rows = cases.filter((item) => item.surface === name);
    if (rows.length) console.log(`${name}: ${rows.filter((item) => item.tag === "smoke").length} smoke, ${rows.length} total (smoke + full)`);
  }
  console.log(`${cases.length} cases`);
}

function cmdAreas(args) {
  const surface = args.one("surface");
  if (surface && !SURFACES.includes(surface)) die("invalid --surface");
  const counts = new Map();
  for (const item of loadCases(surface)) {
    if (item.surface === "selftest" && surface !== "selftest") {
      continue;
    }
    const key = `${item.surface}  ${item.area}`;
    const entry = counts.get(key) || { all: 0, smoke: 0 };
    entry.all += 1;
    entry.smoke += item.tag === "smoke" ? 1 : 0;
    counts.set(key, entry);
  }
  for (const [key, entry] of counts) {
    console.log(`${key}  ${entry.all} cases, ${entry.smoke} smoke`);
  }
}

function findCase(id, surface) {
  const item = loadCases(surface).find((candidate) => candidate.id === id);
  if (!item) {
    die(`no case ${id}${surface ? ` on surface ${surface}` : ""} (node qa.mjs list --surface ${surface || "web"})`);
  }
  return item;
}

function cmdShow(args) {
  const id = args.positional[0];
  if (!id) {
    die("usage: show <case-id>");
  }
  if (isExplore(id)) {
    const recorded = loadSessionQuiet();
    const result = recorded && latestResults(recorded.dir).get(id);
    if (!result) die(`${id} is an exploration id: no result recorded in this session`);
    console.log(`${id}  [${recorded.session.surface} / ${result.area} / exploration]  ${result.title}`);
    console.log(`result: ${result.status}  ${result.note}`);
    return;
  }
  const state = loadSessionQuiet();
  const item = findCase(id, state?.session.surface);
  if (state && !sessionCases(state.session).some((entry) => entry.id === id)) die(`${id} is not in this session`);
  const list = (label, steps) => {
    console.log(`${label}:`);
    if (!steps.length) {
      console.log("  (none)");
    }
    steps.forEach((step, index) => console.log(`  ${index + 1}. ${step}`));
  };
  console.log(`${item.id}  [${item.surface} / ${item.area} / ${item.tag}]  ${item.title}`);
  list("setup", item.setup);
  list("steps", item.steps);
  console.log(`expect: ${item.expect}`);
  console.log(`judge: ${item.judge}`);
  list("cleanup", item.cleanup);
  console.log(`severity if it fails: ${item.severity || "medium"}`);
  if (state) {
    // The clock starts at the first show. A later show prints the time left and does not reset it.
    const first = state.session.shown[id];
    if (!first) {
      state.session.shown[id] = now();
      state.save();
      console.log(`clock started: record this case within ${LIMIT_S} s, else record it blocked`);
    } else {
      const left = Math.round(LIMIT_S - (now() - first) / 1000);
      console.log(left > 0 ? `clock running since the first show: ${left} s left` : `clock expired at the first show + ${LIMIT_S} s: record this case blocked`);
    }
  }
}

function loadSessionQuiet() {
  const dir = process.env.QA_OUT || (fs.existsSync(path.join(CACHE, "current")) ? fs.readFileSync(path.join(CACHE, "current"), "utf8").trim() : "");
  if (!dir || !fs.existsSync(path.join(dir, "session.json"))) {
    return null;
  }
  return loadSession();
}

function resolveEvidence(dir, file) {
  const root = fs.realpathSync(path.join(dir, "evidence"));
  if (root !== path.join(dir, "evidence")) return undefined;
  const candidate = path.isAbsolute(file) ? file : path.join(dir, "evidence", file.replace(/^evidence\//u, ""));
  if (!fs.existsSync(candidate)) return undefined;
  const resolved = fs.realpathSync(candidate);
  const stat = fs.statSync(resolved);
  return resolved.startsWith(root + path.sep) && stat.isFile() && stat.size > 0 ? resolved : undefined;
}

function cmdRecord(args) {
  const [id, status] = args.positional;
  if (!id || !STATUSES.includes(status)) {
    die("usage: record <case-id> pass|fail|blocked --note \"...\" [--evidence FILE ...]");
  }
  const { dir, session } = loadSession();
  const explore = isExplore(id);
  const item = explore ? null : findCase(id, session.surface);
  const title = args.one("title");
  if (explore && !title?.trim()) die(`${id} is an exploration id: record it with --title "what is wrong"`);
  const latest = latestResults(dir);
  if (latest.has(id)) die(`${id} is already recorded; use recheck for a new result`);
  if (session.only && !session.only.includes(id)) {
    die(`${id} is not in this session`);
  }
  const note = args.one("note");
  if (!note || !note.trim()) {
    die(status === "blocked" ? "blocked needs --note with the reason" : `${status} needs --note "what you saw"`);
  }
  const evidence = [];
  for (const file of args.flags.evidence || []) {
    const found = resolveEvidence(dir, file);
    if (!found) {
      die(`evidence file not found or empty: ${file}`);
    }
    evidence.push(found);
  }
  const shownAt = session.shown?.[id];
  if (!explore && !shownAt && status !== "blocked") {
    die(`run \`node qa.mjs show ${id}\` first and follow its steps`);
  }
  const elapsed = shownAt ? (now() - shownAt) / 1000 : null;
  if (status !== "blocked" && elapsed !== null && elapsed > LIMIT_S) {
    die(`${id} took ${elapsed} s (limit ${LIMIT_S} s): record it blocked with --note "took over 3 minutes: <where it stuck>"`);
  }
  if (status === "pass" && evidence.length < 1) {
    die("pass needs 1 --evidence file (screenshot or saved text). No evidence means blocked");
  }
  const result = { case_id: id, status, note: note.trim(), evidence, at: new Date(now()).toISOString(), elapsed_s: elapsed, by: session.by };
  if (explore) Object.assign(result, { area: areaOf(id), title: title.trim() });
  if (status === "fail") {
    const actual = args.one("actual");
    const expected = args.one("expected") || item?.expect;
    const steps = args.one("steps") ? args.one("steps").split("|").map((step) => step.trim()).filter(Boolean) : item?.steps || [];
    if (!actual || !actual.trim()) {
      die("fail needs --actual \"what happened\"");
    }
    if (!expected) {
      die("fail needs --expected");
    }
    if (!steps.length) {
      die("fail needs --steps");
    }
    if (!evidence.length) {
      die("fail needs an --evidence file that shows the defect. No evidence means blocked");
    }
    const severity = args.one("severity") || item?.severity || "medium";
    if (!SEVERITIES.includes(severity)) {
      die("--severity must be high, medium or low");
    }
    const sameAs = args.one("same-as");
    if (sameAs) {
      const target = latest.get(sameAs);
      if (target?.status !== "fail" || target.same_as) die("--same-as must name an earlier primary failure in this session");
    }
    Object.assign(result, { actual: actual.trim(), expected, steps, severity, same_as: sameAs || null });
  }
  const log = path.join(dir, "results.jsonl");
  const bytes = fs.readFileSync(log);
  if (bytes.length && bytes.at(-1) !== 10) fs.truncateSync(log, bytes.lastIndexOf(10) + 1);
  fs.appendFileSync(log, `${JSON.stringify(result)}\n`);
  const left = sessionCases(session).length - latest.size - 1;
  console.log(`OK ${id} ${status} (${left} cases left)`);
}

function cmdTodo() {
  const { dir, session } = loadSession();
  const done = latestResults(dir);
  const left = sessionCases(session).filter((item) => !done.has(item.id));
  for (const item of left) {
    console.log(`${item.id}  ${item.tag}  ${item.area}  ${item.title}`);
  }
  console.log(`${left.length} of ${sessionCases(session).length} cases not recorded`);
}

const fingerprintOf = (surface, caseId) => createHash("sha1").update(`${surface}|${caseId}`).digest("hex").slice(0, 12);

function buildBugs(dir, session) {
  const cases = new Map(loadCases(session.surface).map((item) => [item.id, item]));
  const latest = latestResults(dir);
  const bugs = [];
  const byFingerprint = new Map();
  const previousBugs = session.prev ? readJson(session.prev).bugs : [];
  for (const result of latest.values()) {
    if (result.status !== "fail") {
      continue;
    }
    const item = cases.get(result.case_id);
    const previous = previousBugs.find((bug) => bug.case_ids.includes(result.case_id));
    // Exploration results carry their own area and title; case results take them from the case file.
    const fingerprint = previous?.fingerprint || fingerprintOf(session.surface, result.same_as || result.case_id);
    const existing = byFingerprint.get(fingerprint);
    if (existing) {
      existing.case_ids = [...new Set([...existing.case_ids, result.case_id])];
      existing.evidence = [...new Set([...existing.evidence, ...result.evidence])];
      continue;
    }
    const bug = {
      id: "",
      fingerprint,
      severity: result.severity,
      surface: session.surface,
      area: item?.area || result.area || "",
      case_id: result.same_as || result.case_id,
      case_ids: [result.case_id],
      title: item?.title || result.title || result.case_id,
      steps: result.steps,
      expected: result.expected,
      actual: result.actual,
      note: result.note,
      evidence: result.evidence,
      found_by: result.by,
      found_at: result.at,
    };
    bugs.push(bug);
    byFingerprint.set(fingerprint, bug);
  }
  const rank = { high: 0, medium: 1, low: 2 };
  bugs.sort((a, b) => rank[a.severity] - rank[b.severity] || a.case_id.localeCompare(b.case_id));
  // Stable ids: keep the id a fingerprint had in the previous bugs.json.
  const prevIds = new Map();
  let next = 1;
  if (session.prev && fs.existsSync(session.prev)) {
    for (const bug of readJson(session.prev).bugs || []) {
      prevIds.set(bug.fingerprint, bug.id);
      next = Math.max(next, Number(bug.id.replace(/\D/g, "")) + 1);
    }
  }
  for (const bug of bugs) {
    bug.id = prevIds.get(bug.fingerprint) || `BUG-${String(next++).padStart(3, "0")}`;
  }
  return { latest, bugs };
}

function cmdReport() {
  const { dir, session } = loadSession();
  const { latest, bugs } = buildBugs(dir, session);
  const listed = sessionCases(session);
  const counts = { pass: 0, fail: 0, blocked: 0 };
  for (const result of latest.values()) {
    counts[result.status] += 1;
  }
  const unrecorded = listed.filter((item) => !latest.has(item.id)).map((item) => item.id);
  const blocked = [...latest.values()].filter((result) => result.status === "blocked").map((result) => ({ case_id: result.case_id, reason: result.note }));
  const report = {
    generated: new Date(now()).toISOString(),
    surface: session.surface,
    out: dir,
    found_by: session.by,
    recheck_of: session.prev || null,
    checked_cases: [...latest.values()].filter((result) => result.status !== "blocked").map((result) => result.case_id),
    passed_cases: [...latest.values()].filter((result) => result.status === "pass").map((result) => result.case_id),
    counts: { ...counts, listed: listed.length, unrecorded: unrecorded.length },
    bugs,
    blocked,
    unrecorded,
  };
  writeJson(path.join(dir, "bugs.json"), report);
  const md = [`# QA bugs: ${session.surface}`, "", `Run by ${session.by}, ${report.generated}. Cases: ${listed.length}, pass ${counts.pass}, fail ${counts.fail}, blocked ${counts.blocked}, not recorded ${unrecorded.length}.`, ""];
  for (const bug of bugs) {
    md.push(`## ${bug.id} [${bug.severity}] ${bug.area}: ${bug.title}`, "", `- Case: ${bug.case_ids.join(", ")}`, `- Expected: ${bug.expected}`, `- Actual: ${bug.actual}`, `- Note: ${bug.note}`, "- Steps:");
    bug.steps.forEach((step, index) => md.push(`  ${index + 1}. ${step}`));
    md.push(`- Evidence: ${bug.evidence.join(", ")}`, `- Found by: ${bug.found_by}`, `- Fingerprint: ${bug.fingerprint}`, "");
  }
  if (blocked.length) {
    md.push("## Blocked", "", ...blocked.map((entry) => `- ${entry.case_id}: ${entry.reason}`), "");
  }
  if (unrecorded.length) {
    md.push("## Not recorded", "", unrecorded.join(", "), "");
  }
  fs.writeFileSync(path.join(dir, "bugs.md"), md.join("\n"));
  const sev = (level) => bugs.filter((bug) => bug.severity === level).length;
  console.log(`QA report ${session.surface}: ${dir}`);
  console.log(`cases: ${listed.length} listed, ${latest.size} recorded, ${unrecorded.length} not recorded`);
  console.log(`pass ${counts.pass}  fail ${counts.fail}  blocked ${counts.blocked}`);
  console.log(`bugs: ${bugs.length} (high ${sev("high")}, medium ${sev("medium")}, low ${sev("low")})`);
  console.log(`files: ${path.join(dir, "bugs.json")} ${path.join(dir, "bugs.md")}`);
}

// Statuses in the OLD file that take a bug out of the open count, with a status_reason.
const ACCEPTED_STATUSES = ["blocked_api", "accepted", "fixed_unit_tested"];

// Merge NEW reports of one surface, in order. A later file is a rerun of an earlier one:
// bugs are the union by fingerprint, passed_cases the union, and a later record of a case
// replaces the earlier one (a bug whose every case passes later is dropped, a case that
// fails later is no longer passed).
function mergeNewReports(files) {
  const reports = files.map((file) => readJson(file));
  const surface = reports[0].surface;
  for (const [index, report] of reports.entries()) {
    if (report.surface !== surface) die(`reports must use the same surface (${files[index]})`);
  }
  const bugs = new Map();
  const passed = new Set();
  for (const report of reports) {
    const reportPassed = new Set(report.passed_cases || []);
    for (const [print, bug] of bugs) {
      if (bug.case_ids.every((id) => reportPassed.has(id))) bugs.delete(print);
    }
    for (const bug of report.bugs) {
      bugs.set(bug.fingerprint, bug);
      for (const id of bug.case_ids) passed.delete(id);
    }
    for (const id of reportPassed) passed.add(id);
  }
  return { surface, bugs: [...bugs.values()], passed_cases: [...passed] };
}

function cmdDiff(args) {
  const [oldFile, ...newFiles] = args.positional;
  if (!oldFile || !newFiles.length) {
    die("usage: diff OLD.json NEW.json [NEW2.json ...]");
  }
  const older = readJson(oldFile);
  const newer = newFiles.length === 1 ? readJson(newFiles[0]) : mergeNewReports(newFiles);
  if (newFiles.length > 1) {
    console.log(`new files read (${newFiles.length}, later overrides earlier): ${newFiles.join(", ")}`);
  }
  // A merged OLD file has no top-level surface: keep only the bugs of NEW's surface.
  if (older.surface && older.surface !== newer.surface) die("reports must use the same surface");
  if (!older.surface && !newer.surface) die("reports must use the same surface");
  if (newer.surface) older.bugs = older.bugs.filter((bug) => !bug.surface || bug.surface === newer.surface);
  const newPrints = new Map(newer.bugs.map((bug) => [bug.fingerprint, bug]));
  const oldPrints = new Set(older.bugs.map((bug) => bug.fingerprint));
  const passed = new Set(newer.passed_cases || []);
  const fixed = [];
  const open = [];
  const unchecked = [];
  const accepted = [];
  for (const bug of older.bugs) {
    if (ACCEPTED_STATUSES.includes(bug.status) && typeof bug.status_reason === "string" && bug.status_reason) {
      accepted.push(bug);
    } else if (newPrints.has(bug.fingerprint)) {
      open.push(bug);
    } else if (bug.case_ids.every((id) => passed.has(id))) {
      fixed.push(bug);
    } else {
      unchecked.push(bug);
    }
  }
  // A new fingerprint on a case that an old accepted bug already covers is the same defect: list it as accepted.
  const acceptedOld = older.bugs.filter((bug) => ACCEPTED_STATUSES.includes(bug.status) && typeof bug.status_reason === "string" && bug.status_reason);
  const added = [];
  const acceptedNew = [];
  for (const bug of newer.bugs) {
    if (oldPrints.has(bug.fingerprint)) continue;
    const ids = new Set([bug.case_id, ...(bug.case_ids || [])]);
    const same = acceptedOld.find((old) => (old.case_ids || []).some((id) => ids.has(id)));
    if (same) acceptedNew.push({ bug, same });
    else added.push(bug);
  }
  const line = (bug) => `  ${bug.id} [${bug.severity}] ${bug.case_id}: ${bug.title}`;
  console.log(`fixed: ${fixed.length}`);
  fixed.forEach((bug) => console.log(line(bug)));
  console.log(`still open: ${open.length}`);
  open.forEach((bug) => console.log(line(newPrints.get(bug.fingerprint))));
  console.log(`new: ${added.length}`);
  added.forEach((bug) => console.log(line(bug)));
  console.log(`not rechecked (case blocked or not run): ${unchecked.length}`);
  unchecked.forEach((bug) => console.log(line(bug)));
  console.log(`accepted (not counted): ${accepted.length + acceptedNew.length}`);
  accepted.forEach((bug) => console.log(`  ${bug.id} [${bug.status}] ${bug.status_reason}`));
  acceptedNew.forEach(({ bug, same }) => console.log(`  ${bug.id} [${same.status}] same case as ${same.id}: ${bug.title}`));
  return { fixed, open, added, unchecked, accepted };
}

// start --tag smoke|full and --area A narrow the session to those cases.
function cmdStart(args) {
  const surface = args.one("surface");
  const tag = args.one("tag");
  const area = args.one("area");
  if (tag && !["smoke", "full"].includes(tag)) die("--tag must be smoke or full");
  let only = null;
  if (tag || area) {
    if (!SURFACES.includes(surface)) {
      die("--surface must be web or app");
    }
    only = loadCases(surface)
      .filter((item) => (!tag || item.tag === tag) && (!area || item.area.toLowerCase() === area.toLowerCase()))
      .map((item) => item.id);
    if (!only.length) {
      die(`no ${surface} cases match --tag ${tag || "*"} --area ${area || "*"}`);
    }
  }
  startSession({ surface, by: args.one("by"), out: args.one("out"), only });
}

function cmdRecheck(args) {
  const file = args.positional[0];
  if (!file || !fs.existsSync(file)) {
    die("usage: recheck BUGS.json [--surface web|app]");
  }
  const old = readJson(file);
  if (!Array.isArray(old.bugs) || old.bugs.some((bug) => !Array.isArray(bug?.case_ids) || !bug.case_ids.length)) die("invalid bug report: expected bugs with case_ids");
  const wanted = args.one("surface");
  if (wanted && !SURFACES.includes(wanted)) die("--surface must be web or app");
  if (old.surface && wanted && old.surface !== wanted) die(`${file} is a ${old.surface} report: --surface ${wanted} does not match`);
  const surface = old.surface || wanted;
  if (!surface) die(`${file} has no top-level surface (merged report): pass --surface web|app`);
  const bugs = old.surface ? old.bugs : old.bugs.filter((bug) => bug.surface === surface);
  let only = [...new Set(bugs.flatMap((bug) => bug.case_ids))];
  if (!only.length) {
    die(`${file} has no ${surface} bugs to recheck`);
  }
  const slice = args.one("cases");
  if (slice !== undefined) {
    const wantedIds = slice.split(",").map((id) => id.trim()).filter(Boolean);
    if (!wantedIds.length) die("--cases needs at least one case id");
    for (const id of wantedIds) {
      if (only.includes(id)) continue;
      if (!isExplore(id) && !loadCases(surface).some((item) => item.id === id)) die(`--cases: unknown case id ${id} on surface ${surface}`);
      die(`--cases: no bug in ${file} lists case ${id}`);
    }
    only = only.filter((id) => wantedIds.includes(id));
  }
  for (const id of only.filter((entry) => !isExplore(entry))) findCase(id, surface);
  startSession({ surface, by: args.one("by"), out: args.one("out"), only, prev: path.resolve(file) });
  console.log(`recheck: run every case from todo, then report, then: node qa.mjs diff ${path.resolve(file)} <new bugs.json>`);
}

// ---- selftest ----

function cmdSelftest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-qa-selftest-"));
  const env = { ...process.env, QA_CACHE: path.join(tmp, "cache"), QA_OUT: "" };
  const self = fileURLToPath(import.meta.url);
  const run = (out, args, extra = {}) => spawnSync(process.execPath, [self, ...args], { env: { ...env, QA_OUT: out, ...extra }, encoding: "utf8", timeout: 5000 });
  const checks = [];
  const check = (name, condition, detail = "") => checks.push({ name, ok: Boolean(condition), detail });

  const badCases = loadCases().flatMap((item) => validateCase(item).map((problem) => `${item.file} ${item.id || "?"}: ${problem}`));
  const ids = loadCases().map((item) => item.id);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  check("every case has the required fields", !badCases.length, badCases.slice(0, 3).join("; "));
  check("case ids are unique", !duplicates.length, duplicates.join(", "));
  check("output in the source tree is refused", run("", ["start", "--surface", "selftest", "--out", path.join(SKILL, "out")]).status === 1);

  // Run 1: execute each fixture case's check command, record what happened.
  const out1 = path.join(tmp, "run1");
  check("start makes a session", run(out1, ["start", "--surface", "selftest", "--by", "selftest", "--out", out1]).status === 0);
  const fixtures = loadCases("selftest");
  check("fixture has a deliberately failing case", fixtures.some((item) => item.id === "st-fail"));
  check("record before show is refused", run(out1, ["record", "st-pass", "pass", "--note", "x", "--evidence", self]).status === 1);
  for (const item of fixtures) {
    run(out1, ["show", item.id]);
    if (!item.check) {
      run(out1, ["record", item.id, "blocked", "--note", "fixture: no check command"]);
      continue;
    }
    const exec = spawnSync("sh", ["-c", item.check], { encoding: "utf8" });
    const evidence = path.join(out1, "evidence", `${item.id}.txt`);
    fs.writeFileSync(evidence, `$ ${item.check}\nexit ${exec.status}\n${exec.stdout}${exec.stderr}`);
    if (exec.status === 0) {
      run(out1, ["record", item.id, "pass", "--note", "check exited 0", "--evidence", evidence]);
    } else {
      check(`fail without --evidence is refused (${item.id})`, run(out1, ["record", item.id, "fail", "--note", "n", "--actual", "a"]).status === 1);
      check(`fail without --actual is refused (${item.id})`, run(out1, ["record", item.id, "fail", "--note", "n", "--evidence", evidence]).status === 1);
      const same = item.id === "st-same" ? ["--same-as", "st-fail"] : [];
      run(out1, ["record", item.id, "fail", "--note", `check exited ${exec.status}`, "--actual", exec.stdout.trim() || `exit ${exec.status}`, "--evidence", evidence, ...same]);
    }
  }
  check("pass without evidence is refused", run(out1, ["record", "st-pass", "pass", "--note", "x"]).status === 1);
  check("blocked without a note is refused", run(out1, ["record", "st-blocked", "blocked"]).status === 1);
  check("missing evidence file is refused", run(out1, ["record", "st-pass", "pass", "--note", "x", "--evidence", "/nonexistent.png"]).status === 1);
  const report1 = run(out1, ["report"]);
  check("report prints 5 lines", report1.stdout.trim().split("\n").length === 5, report1.stdout);
  const bugs1 = readJson(path.join(out1, "bugs.json"));
  const failBug = bugs1.bugs.find((bug) => bug.case_id === "st-fail");
  check("the failing fixture case is recorded as a bug", failBug && failBug.id === "BUG-001", JSON.stringify(bugs1.bugs.map((bug) => bug.case_id)));
  check("bug has steps, expected, actual, evidence, fingerprint, found_by", failBug && failBug.steps.length && failBug.expected && failBug.actual && failBug.evidence.length && failBug.fingerprint && failBug.found_by === "selftest");
  check("bugs.md is written", fs.existsSync(path.join(out1, "bugs.md")));
  check("one bug per defect (same-as merges)", bugs1.bugs.length === 1, `${bugs1.bugs.length} bugs`);

  // The app fixture writes an Output log with fixture-only lines, so the Output cases never read the user's log.
  const made = spawnSync(path.join(SCRIPTS, "fixture-create.sh"), { env: { ...env, QA_OUT: out1 }, encoding: "utf8", timeout: 60000 });
  check("fixture-create.sh makes the fixture", made.status === 0, made.stdout.trim());
  const outputLog = path.join(out1, "fixture", "output.log");
  const logLines = fs.existsSync(outputLog) ? fs.readFileSync(outputLog, "utf8").split("\n").filter(Boolean) : [];
  check("fixture Output log has 80 dated, marked lines", logLines.length === 80 && logLines.every((line) => line.startsWith("2000-01-01T") && line.includes("qa-fixture-log")), `${logLines.length} lines`);
  const outputCore = path.join(SKILL, "..", "..", "shared", "output-core.js");
  if (fs.existsSync(outputCore) && logLines.length) {
    const probe = spawnSync(process.execPath, ["--input-type=module", "-e", `import { channelLines } from ${JSON.stringify(outputCore)}; import fs from "node:fs"; const t = fs.readFileSync(${JSON.stringify(outputLog)}, "utf8"); process.stdout.write(channelLines(t, "git").length + " " + channelLines(t, "all").length);`], { encoding: "utf8", timeout: 5000 });
    check("fixture Output log fills the git and all channels (git has fewer lines)", probe.stdout.trim() === "40 80", probe.stdout.trim() || probe.stderr.trim());
  }

  // The Projects and Pending Repos cases read fixture data only: one pending repo with one unpushed commit.
  const pendingRoot = path.join(out1, "fixture", "pending-root");
  const audit = spawnSync("python3", ["-I", path.join(out1, "fixture", "audit.py"), "--json", "--root", pendingRoot], { encoding: "utf8", timeout: 30000 });
  let pending = null;
  try { pending = JSON.parse(audit.stdout); } catch { /* reported by the check */ }
  check("fixture audit sees only qa-pending with one unpushed commit", pending && pending.scanned === 1 && pending.pending.length === 1 && path.basename(pending.pending[0].repo) === "qa-pending" && pending.pending[0].status.ahead === 1, audit.stdout.trim() || audit.stderr.trim());
  const sourceCases = ["projects-app", "pending-app"].flatMap((name) => readJson(path.join(SKILL, "cases", "app", `${name}.json`)).cases);
  check("app-prj and app-pen cases install the fixture sources and restore the guard", sourceCases.length === 4 && sourceCases.every((item) => item.setup.includes(`scripts/app-sources.sh install ${item.id}`) && item.cleanup.includes(`scripts/app-guard.sh restore ${item.id}`)), sourceCases.map((item) => item.id).join(" "));

  // The app fixture owns a loopback listener for the Ports cases: started by fixture-create.sh, stopped by pid.
  const fixtureDir = path.join(out1, "fixture");
  const markerPath = path.join(fixtureDir, ".herdr-qa-fixture");
  const readMarker = () => Object.fromEntries((fs.existsSync(markerPath) ? fs.readFileSync(markerPath, "utf8") : "").split("\n").filter(Boolean).map((line) => line.split("=")));
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const waitUntil = (done, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (done()) return true; spawnSync("sleep", ["0.1"]); } return done(); };
  const listens = (port) => spawnSync(process.execPath, ["-e", `require("node:net").connect(${Number(port)}, "127.0.0.1").on("connect", () => process.exit(0)).on("error", () => process.exit(1))`], { timeout: 5000 }).status === 0;
  const listener = readMarker();
  const listenerPid = Number(listener.listener_pid);
  const listenerPort = Number(listener.listener_port);
  check("fixture marker records the listener pid and port", listenerPid > 0 && listenerPort > 0, JSON.stringify(listener));
  check("fixture listener is alive and accepts a loopback connection", alive(listenerPid) && listens(listenerPort));
  const portCmd = spawnSync(path.join(SCRIPTS, "fixture-port.sh"), ["port"], { env: { ...env, QA_OUT: out1 }, encoding: "utf8", timeout: 20000 });
  check("fixture-port.sh port prints the marker port", portCmd.stdout.trim() === String(listenerPort), portCmd.stdout.trim());
  const restart = spawnSync(path.join(SCRIPTS, "fixture-port.sh"), ["start"], { env: { ...env, QA_OUT: out1 }, encoding: "utf8", timeout: 20000 });
  check("fixture-port.sh start keeps the running listener", restart.stdout.startsWith("OK") && readMarker().listener_pid === String(listenerPid), restart.stdout.trim());
  const reset = spawnSync(path.join(SCRIPTS, "fixture-reset.sh"), ["--remove"], { env: { ...env, QA_OUT: out1 }, encoding: "utf8", timeout: 60000 });
  check("fixture-reset.sh stops the listener by its pid", reset.status === 0 && waitUntil(() => !alive(listenerPid), 3000) && !listens(listenerPort), reset.stdout.trim());
  // A marker pid that is not the listener (a stale or reused pid) must never be killed.
  spawnSync(path.join(SCRIPTS, "fixture-create.sh"), { env: { ...env, QA_OUT: out1 }, encoding: "utf8", timeout: 60000 });
  const second = readMarker();
  const bystander = spawn("sleep", ["30"], { stdio: "ignore" });
  fs.writeFileSync(markerPath, `listener_pid=${bystander.pid}\nlistener_port=${second.listener_port}\n`);
  const guarded = spawnSync(path.join(SCRIPTS, "fixture-reset.sh"), ["--remove"], { env: { ...env, QA_OUT: out1 }, encoding: "utf8", timeout: 60000 });
  check("fixture-reset.sh leaves a pid that is not the listener alone", guarded.status === 0 && alive(bystander.pid), guarded.stdout.trim());
  bystander.kill();
  check("the listener exits by itself when the fixture marker is gone", waitUntil(() => !alive(Number(second.listener_pid)), 5000));
  if (alive(Number(second.listener_pid))) process.kill(Number(second.listener_pid));

  // Run 2: recheck where st-fail now passes, then diff.
  const out2 = path.join(tmp, "run2");
  check("recheck starts a session", run(out2, ["recheck", path.join(out1, "bugs.json"), "--by", "selftest", "--out", out2]).status === 0);
  const todo = run(out2, ["todo"]).stdout;
  check("recheck lists only the bug cases", todo.includes("st-fail") && todo.includes("st-same") && !todo.includes("st-pass"), todo);
  run(out2, ["show", "st-fail"]);
  run(out2, ["show", "st-same"]);
  for (const id of ["st-fail", "st-same"]) {
    const evidence = path.join(out2, "evidence", `${id}.txt`);
    fs.writeFileSync(evidence, "simulated fix\n");
    run(out2, ["record", id, "pass", "--note", "simulated fix", "--evidence", evidence]);
  }
  run(out2, ["report"]);
  const diff = run("", ["diff", path.join(out1, "bugs.json"), path.join(out2, "bugs.json")]).stdout;
  check("diff reports the bug fixed", /fixed: 1\n {2}BUG-001/.test(diff), diff);

  // Run 3: an exploration bug (X id) recorded with --title lands in bugs.json and show prints its title.
  const out3 = path.join(tmp, "run3");
  check("start an exploration session", run(out3, ["start", "--surface", "selftest", "--by", "selftest", "--out", out3]).status === 0);
  const xEvidence = path.join(out3, "evidence", "X-tab-1.txt");
  fs.writeFileSync(xEvidence, "exploration screenshot\n");
  const xArgs = ["--note", "tab stays blank", "--actual", "blank tab", "--expected", "tab shows its content", "--steps", "open tab | click it", "--evidence", xEvidence];
  check("record X without --title is refused", run(out3, ["record", "X-tab-1", "fail", ...xArgs]).status === 1);
  const recordX = run(out3, ["record", "X-tab-1", "fail", "--title", "Tab opens blank", ...xArgs]);
  check("record X fail with --title succeeds", recordX.status === 0, recordX.stdout);
  run(out3, ["report"]);
  const bugsX = readJson(path.join(out3, "bugs.json")).bugs;
  const xBug = bugsX.find((bug) => bug.case_id === "X-tab-1");
  check("X bug lands in bugs.json with area and title", xBug && xBug.area === "tab" && xBug.title === "Tab opens blank" && xBug.surface === "selftest" && xBug.id === "BUG-001", JSON.stringify(bugsX));
  check("show X prints the recorded title", run(out3, ["show", "X-tab-1"]).stdout.includes("Tab opens blank"));

  // Run 4: recheck the X bug from run 3. todo lists it from the previous bugs.json entry.
  const out4 = path.join(tmp, "run4");
  check("recheck of an X bug starts a session", run(out4, ["recheck", path.join(out3, "bugs.json"), "--by", "selftest", "--out", out4]).status === 0);
  const todoX = run(out4, ["todo"]).stdout;
  check("recheck todo lists X-tab-1 with its title", todoX.includes("X-tab-1  exploration  tab  Tab opens blank"), todoX);

  // Run 5: a merged bugs file (no top-level surface) with one web bug and one app bug.
  const webCase = loadCases("web")[0];
  const appCase = loadCases("app")[0];
  const mergedFile = path.join(tmp, "merged.json");
  const mergedBug = (id, item) => ({ id, surface: item.surface, case_id: item.id, case_ids: [item.id], fingerprint: fingerprintOf(item.surface, item.id), severity: "low", title: item.title });
  fs.writeFileSync(mergedFile, JSON.stringify({ bugs: [mergedBug("BUG-001", webCase), mergedBug("BUG-002", appCase)] }));
  check("recheck of a merged file without --surface is refused", run("", ["recheck", mergedFile, "--out", path.join(tmp, "run5a")]).status === 1);
  const out5 = path.join(tmp, "run5");
  check("recheck --surface web starts a session", run(out5, ["recheck", mergedFile, "--surface", "web", "--out", out5]).status === 0);
  const todo5 = run(out5, ["todo"]).stdout;
  check("recheck --surface web lists only the web case", todo5.includes(webCase.id) && !todo5.includes(appCase.id), todo5);
  check("recheck --surface that does not match the file surface is refused", run("", ["recheck", path.join(out1, "bugs.json"), "--surface", "web", "--out", path.join(tmp, "run5b")]).status === 1);

  for (const item of checks) {
    console.log(`${item.ok ? "ok  " : "FAIL"} ${item.name}${item.ok || !item.detail ? "" : `: ${item.detail}`}`);
  }
  const passed = checks.filter((item) => item.ok).length;
  console.log(`${passed === checks.length ? "OK" : "FAIL"} selftest ${passed}/${checks.length} checks (${tmp})`);
  const suite = spawnSync(process.execPath, ["--test", path.join(SCRIPTS, "qa.test.mjs")], { stdio: "inherit", timeout: 30000 });
  process.exit(passed === checks.length && suite.status === 0 ? 0 : 1);
}

// ---- main ----

const [command, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);
const commands = {
  start: () => cmdStart(args),
  list: () => cmdList(args),
  areas: () => cmdAreas(args),
  show: () => cmdShow(args),
  record: () => cmdRecord(args),
  todo: () => cmdTodo(),
  report: () => cmdReport(),
  diff: () => cmdDiff(args),
  recheck: () => cmdRecheck(args),
  selftest: () => cmdSelftest(),
};
if (!Object.hasOwn(commands, command)) {
  console.log(HELP);
  process.exit(command && command !== "help" ? 1 : 0);
}
const shape = {
  start: [0, "surface tag area by out"], list: [0, "surface area tag"], areas: [0, "surface"],
  show: [1, ""], record: [2, "note evidence actual expected steps severity same-as title"],
  todo: [0, ""], report: [0, ""], diff: [2, ""], recheck: [1, "surface by out cases"], selftest: [0, ""],
};
const [count, allowed] = shape[command];
if (command === "diff" ? args.positional.length < count : args.positional.length !== count) die(`${command} needs ${command === "diff" ? "at least " : ""}${count} positional arguments (see help)`);
for (const key of Object.keys(args.flags)) {
  if (!allowed.split(" ").includes(key)) die(`unknown --${key} for ${command}`);
}
try {
  commands[command]();
} catch (error) {
  die(error.message);
}
