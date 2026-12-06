#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { contractForArea, contractStates, preparationExpression } from "./parity-contract.mjs";
import { evaluateContract, hasOperationalFailure, normalizeContract, renderJson, renderMarkdown, sortResults, summarizeResults } from "./parity-core.mjs";

const usage = `usage: node parity.mjs measure --area readiness --width 1280 [--diagnostic] [--threshold FIELD=NUMBER]
  node parity.mjs report --area AREA --width WIDTH [--diagnostic] [--output NAME] --input FILE`;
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
  try {
    return contractForArea(area);
  } catch (error) {
    fail(error.message);
  }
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
  if (result.status !== 0) {
    const lines = output.split("\n");
    const errorIndex = lines.findIndex((line) => line.trim() === "### Error");
    const detail = errorIndex < 0 ? lines.find((line) => line.trim()) : lines.slice(errorIndex, errorIndex + 4).join(" ");
    throw new Error(detail?.slice(0, 500) || `playwright exited ${result.status}`);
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
  const property = JSON.stringify(row.property || "color");
  return `() => { const elements = [...document.querySelectorAll(${selector})]; if (!elements.length) return JSON.stringify(null); const element = elements[0]; const metric = ${metric}; let value; if (metric === "count") value = elements.length; else if (metric === "heightPx") value = element.getBoundingClientRect().height; else if (metric === "widthPx") value = element.getBoundingClientRect().width; else if (metric === "fontSizePx") value = parseFloat(getComputedStyle(element).fontSize); else if (metric === "color") value = getComputedStyle(element)[${property}]; else if (metric === "svg") { const svg = element.tagName.toLowerCase() === "svg" ? element : element.querySelector("svg"); if (!svg) return JSON.stringify(null); value = { viewBox: svg.getAttribute("viewBox") || "", nodes: [...svg.querySelectorAll("*")].map((node) => ({ tag: node.tagName.toLowerCase(), attrs: Object.fromEntries([...node.attributes].map((attr) => [attr.name, attr.value])) })) }; } else throw new Error("unsupported metric " + metric); return JSON.stringify(value); }`;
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
    const rawKey = row.key ?? `${row.surface}.${row.element}.${row.state}.${row.metric}@${row.width}`;
    const baseKey = rawKey.replace(/@\d+$/u, "");
    if (rawKey !== threshold.field && baseKey !== threshold.field && row.metric !== threshold.field) {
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

function writeReport(out, report, outputName) {
  const evidence = path.join(out, "evidence");
  fs.mkdirSync(evidence, { recursive: true });
  const base = outputName ? `parity-${report.area}-${report.width}-${outputName}` : `parity-${report.area}-${report.width}${report.diagnostic ? "-diagnostic" : ""}`;
  fs.writeFileSync(path.join(evidence, `${base}.json`), renderJson(report));
  fs.writeFileSync(path.join(evidence, `${base}.md`), renderMarkdown(report));
  console.log(`OK ${path.join(evidence, `${base}.json`)}`);
  console.log(`OK ${path.join(evidence, `${base}.md`)}`);
}

function measure(state, contract, width, options) {
  const actualByKey = Object.create(null);
  const errorsByKey = Object.create(null);
  for (const viewState of contractStates(contract.area)) {
    const rows = normalizeContract({ area: viewState.area, rows: viewState.rows }, width);
    try {
      playwrightEval(state, preparationExpression(viewState));
      for (const row of rows) {
        try {
          let measured = JSON.parse(playwrightEval(state, measurementExpression(row)));
          if (typeof measured === "string") {
            measured = JSON.parse(measured);
          }
          actualByKey[row.key] = measured;
        } catch (error) {
          errorsByKey[row.key] = error;
        }
      }
    } catch (error) {
      for (const row of rows) errorsByKey[row.key] = error;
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
    const input = JSON.parse(fs.readFileSync(options.input, "utf8"));
    if (Array.isArray(input.rows)) {
      const normalizedContract = normalizeContract(contract, width);
      const rows = input.rows.filter((row) => row.key.endsWith(`@${width}`)).map((saved) => {
        const contractRow = normalizedContract.find((row) => row.key === saved.key);
        if (!contractRow) throw new Error(`saved row is not in the contract: ${saved.key}`);
        const baseline = evaluateContract({ area: contract.area, rows: [contractRow] }, { [saved.key]: contractRow.expected }, { width })[0];
        const expectedMatches = saved.web === baseline.web;
        return { ...saved, expected: baseline.expected, delta: expectedMatches ? "" : saved.delta, result: expectedMatches ? "pass" : "fail" };
      });
      report = { area: contract.area, width, diagnostic: options.diagnostic === true, rows: sortResults(rows) };
    } else {
      report = { area: contract.area, width, diagnostic: options.diagnostic === true, rows: sortResults(evaluateContract(contract, input, { width, diagnostic: options.diagnostic === true })) };
    }
  }
  writeReport(out, report, options.output);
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
