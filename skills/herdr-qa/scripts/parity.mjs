#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { evaluateContract, hasOperationalFailure, normalizeContract, renderJson, renderMarkdown, sortResults, summarizeResults } from "./parity-core.mjs";

const usage = `usage: node parity.mjs measure --area readiness --width 1280 [--diagnostic] [--threshold FIELD=NUMBER]
  node parity.mjs report --area AREA --width WIDTH [--diagnostic] --input FILE`;
const readinessContract = {
  area: "readiness",
  rows: [
    { surface: "web", element: "workbench", state: "idle", metric: "count", source: "web/client/index.html", selector: "#workbench", expected: 1, tolerance: 0, width: 1280 },
    { surface: "web", element: "workbench", state: "idle", metric: "count", source: "web/client/index.html", selector: "#workbench", expected: 1, tolerance: 0, width: 390 },
    { surface: "web", element: "sidebar", state: "idle", metric: "heightPx", source: "web/client/shell.css", selector: "#sidebar-body", expected: 1, tolerance: 10000, width: 1280 },
    { surface: "web", element: "sidebar", state: "idle", metric: "heightPx", source: "web/client/shell.css", selector: "#sidebar-body", expected: 1, tolerance: 10000, width: 390 },
  ],
};

function fail(message) {
  console.log(`FAIL ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = Object.create(null);
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value.startsWith("--")) {
      positional.push(value);
      continue;
    }
    const key = value.slice(2);
    if (key === "diagnostic") {
      options.diagnostic = true;
      continue;
    }
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      fail(`--${key} needs a value`);
    }
    if (Object.hasOwn(options, key)) {
      fail(`duplicate --${key}`);
    }
    options[key] = next;
    index += 1;
  }
  return { positional, options };
}

function validateSandboxState(out) {
  const sessionFile = path.join(out, "session.json");
  const stateFile = path.join(out, "web.json");
  if (!fs.existsSync(sessionFile) || !fs.existsSync(stateFile)) {
    fail("QA_OUT must identify an active web sandbox session");
  }
  let session;
  let state;
  try {
    session = JSON.parse(fs.readFileSync(sessionFile, "utf8"));
    state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    fail("cannot read web sandbox state");
  }
  if (session.surface !== "web") {
    fail("expected a web QA session");
  }
  let url;
  try {
    url = new URL(state.origin);
  } catch {
    fail("invalid sandbox origin");
  }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.port === "3333") {
    fail("refusing non-sandbox origin before browser commands");
  }
  if (!/^herdr-qa-[a-f0-9]{12}(?:-[a-z0-9-]+)?$/u.test(state.browser ?? "") || !/^[A-Za-z0-9_-]{32}$/u.test(state.auth ?? "")) {
    fail("invalid sandbox browser state");
  }
  return { ...state, origin: url.origin };
}

function contractFor(area) {
  if (area === "readiness") {
    return readinessContract;
  }
  const file = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "cases", "web", "parity.json");
  if (!fs.existsSync(file)) {
    fail(`area ${area} has no parity contract`);
  }
  const loaded = JSON.parse(fs.readFileSync(file, "utf8"));
  const rows = (loaded.contracts ?? []).filter((item) => item.area === area);
  if (rows.length !== 1) {
    fail(`area ${area} must have exactly one parity contract`);
  }
  return rows[0];
}

function playwrightEval(state, expression) {
  const result = spawnSync("playwright-cli", ["-s=" + state.browser, "eval", expression], {
    cwd: path.join(process.env.QA_OUT, ".playwright-cli"),
    encoding: "utf8",
    env: process.env,
    timeout: 25000,
  });
  if (result.error) {
    throw result.error;
  }
  const output = `${result.stdout}\n${result.stderr}`;
  if (result.status !== 0 || /(?:^|\n)(?:error|### Error)/iu.test(output)) {
    throw new Error(output.split("\n").find((line) => line.trim())?.slice(0, 200) || `playwright exited ${result.status}`);
  }
  const marker = output.indexOf("### Result\n");
  if (marker < 0) {
    throw new Error("playwright did not return a result");
  }
  return output.slice(marker + "### Result\n".length).split("\n")[0];
}

function measurementExpression(row) {
  const selector = JSON.stringify(row.selector);
  const metric = JSON.stringify(row.metric);
  return `() => { const elements = [...document.querySelectorAll(${selector})]; if (!elements.length) return null; const element = elements[0]; const metric = ${metric}; if (metric === "count") return elements.length; if (metric === "heightPx") return element.getBoundingClientRect().height; if (metric === "widthPx") return element.getBoundingClientRect().width; if (metric === "fontSizePx") return parseFloat(getComputedStyle(element).fontSize); if (metric === "color") return getComputedStyle(element).color; if (metric === "svg") { const svg = element.tagName.toLowerCase() === "svg" ? element : element.querySelector("svg"); if (!svg) return null; return { viewBox: svg.getAttribute("viewBox") || "", nodes: [...svg.querySelectorAll("*")].map((node) => ({ tag: node.tagName.toLowerCase(), attrs: Object.fromEntries([...node.attributes].map((attr) => [attr.name, attr.value])) })) }; } throw new Error("unsupported metric " + metric); }`;
}

function parseThreshold(value) {
  if (value === undefined) {
    return null;
  }
  const match = /^([A-Za-z][A-Za-z0-9_.@-]*)=(\d+(?:\.\d+)?)$/u.exec(value);
  if (!match) {
    fail("--threshold must be FIELD=NUMBER");
  }
  return { field: match[1], expected: Number(match[2]) };
}

function applyThreshold(contract, threshold) {
  if (!threshold) {
    return contract;
  }
  let matched = false;
  const rows = contract.rows.map((row) => {
    if (row.key !== threshold.field && row.metric !== threshold.field) {
      return row;
    }
    matched = true;
    return { ...row, expected: threshold.expected };
  });
  if (!matched) {
    fail(`--threshold field not found: ${threshold.field}`);
  }
  return { ...contract, rows };
}

function writeReport(out, report) {
  const evidence = path.join(out, "evidence");
  fs.mkdirSync(evidence, { recursive: true });
  const base = `parity-${report.area}-${report.width}${report.diagnostic ? "-diagnostic" : ""}`;
  fs.writeFileSync(path.join(evidence, `${base}.json`), renderJson(report));
  fs.writeFileSync(path.join(evidence, `${base}.md`), renderMarkdown(report));
  console.log(`OK ${path.join(evidence, `${base}.json`)}`);
  console.log(`OK ${path.join(evidence, `${base}.md`)}`);
}

function measure(state, contract, width, options) {
  const actualByKey = Object.create(null);
  const errorsByKey = Object.create(null);
  for (const row of normalizeContract(contract, width)) {
    try {
      const text = playwrightEval(state, measurementExpression(row));
      actualByKey[row.key] = JSON.parse(text);
    } catch (error) {
      errorsByKey[row.key] = error;
    }
  }
  const rows = sortResults(evaluateContract(contract, actualByKey, { width, errorsByKey, diagnostic: options.diagnostic === true }));
  return { area: contract.area, width, diagnostic: options.diagnostic === true, rows };
}

function main() {
  const { positional, options } = parseArgs(process.argv.slice(2));
  if (positional.length !== 1 || positional[0] !== "measure" && positional[0] !== "report") {
    fail(usage);
  }
  const width = Number(options.width);
  if (!Number.isInteger(width) || width < 200 || width > 4000) {
    fail("--width must be a whole number from 200 to 4000");
  }
  if (typeof options.area !== "string" || !options.area) {
    fail("--area is required");
  }
  const out = process.env.QA_OUT ? path.resolve(process.env.QA_OUT) : "";
  if (!out) {
    fail("export QA_OUT first");
  }
  const state = validateSandboxState(out);
  let contract = contractFor(options.area);
  if (contract.area !== options.area) {
    contract = { ...contract, area: options.area };
  }
  contract = applyThreshold(contract, parseThreshold(options.threshold));
  let report;
  if (positional[0] === "measure") {
    report = measure(state, contract, width, options);
  } else {
    if (!options.input || !fs.existsSync(options.input)) {
      fail("--input must identify an existing JSON measurement");
    }
    const actual = JSON.parse(fs.readFileSync(options.input, "utf8"));
    report = { area: contract.area, width, diagnostic: options.diagnostic === true, rows: sortResults(evaluateContract(contract, actual, { width, diagnostic: options.diagnostic === true })) };
  }
  writeReport(out, report);
  const summary = summarizeResults(report.rows);
  console.log(`OK ${contract.area} @${width}: ${JSON.stringify(summary)}`);
  if (hasOperationalFailure(report.rows) && !options.diagnostic) {
    process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  fail(error.message);
}
