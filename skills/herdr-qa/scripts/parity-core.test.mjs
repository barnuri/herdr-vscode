import assert from "node:assert/strict";
import test from "node:test";
import { compareRow, evaluateContract, hasOperationalFailure, normalizeActual, normalizeColor, normalizeContract, renderJson, renderMarkdown, sortResults } from "./parity-core.mjs";

const row = (overrides = {}) => ({
  surface: "web",
  element: "activity",
  state: "idle",
  metric: "widthPx",
  source: "web/client/shell.css",
  selector: "#activity-bar",
  expected: 48,
  tolerance: 1,
  width: 1280,
  ...overrides,
});

const contract = (rows) => ({ area: "shell", rows });

test("normalizes colors across hex and rgba spellings", () => {
  assert.equal(normalizeColor("#f008"), "rgba(255, 0, 0, 0.533)");
  assert.equal(normalizeColor("rgba(255, 0, 0, 0.533)"), "rgba(255, 0, 0, 0.533)");
  assert.equal(normalizeColor("rgb(10, 20, 30)"), "rgba(10, 20, 30, 1)");
});

test("normalizes SVG structure while sorting nodes and attributes", () => {
  const measurement = normalizeActual(row({ metric: "svg" }), {
    viewBox: "0  0 16 16",
    nodes: [
      { tag: "path", attrs: { stroke: "red", d: "M1 1", "data-ignore": "x" } },
      { tag: "circle", attrs: { r: "2", cx: "1" } },
    ],
  });
  assert.equal(measurement.value, "viewBox=0 0 16 16|circle(cx=1,r=2)|path(d=M1 1,stroke=red)");
});

test("selects a width, builds stable keys, and sorts rows", () => {
  const rows = normalizeContract(contract([
    row({ element: "z", width: 390 }),
    row({ element: "b" }),
    row({ element: "a" }),
    row({ element: "phone-only", width: 390 }),
  ]), 1280);
  assert.deepEqual(rows.map((item) => item.key), [
    "web.a.idle.widthPx@1280",
    "web.b.idle.widthPx@1280",
  ]);
});

test("rejects duplicate keys and invalid tolerances", () => {
  assert.throws(() => normalizeContract(contract([row(), row()]), 1280), /duplicate parity key/u);
  assert.throws(() => normalizeContract(contract([row({ tolerance: -1 })]), 1280), /cannot be negative/u);
  assert.throws(() => normalizeContract(contract([row({ metric: "area" })]), 1280), /unsupported metric/u);
});

test("numeric values pass within tolerance and fail outside it", () => {
  const normalized = normalizeContract(contract([row()]), 1280)[0];
  assert.equal(compareRow(normalized, 49).result, "pass");
  const failed = compareRow(normalized, 49.01);
  assert.equal(failed.result, "fail");
  assert.equal(failed.delta, 1.009999999999998);
});

test("exceptions retain actual values and mark the row as exception", () => {
  const normalized = normalizeContract(contract([row({ exception: "native uses 50 px" })]), 1280)[0];
  const result = compareRow(normalized, 50);
  assert.equal(result.result, "exception");
  assert.equal(result.web, 50);
  assert.equal(result.reason, "native uses 50 px");
});

test("missing selectors fail even in diagnostic mode", () => {
  const normalized = normalizeContract(contract([row()]), 1280)[0];
  const result = compareRow(normalized, null, { diagnostic: true });
  assert.equal(result.result, "fail");
  assert.equal(result.reason, "missing selector");
  assert.equal(result.diagnostic, true);
});

test("measurement errors are blocked and diagnostics do not hide missing selectors", () => {
  const current = normalizeContract(contract([row({ element: "a" }), row({ element: "b" })]), 1280);
  const results = evaluateContract(contract(current), { [current[1].key]: null }, {
    width: 1280,
    diagnostic: true,
    errorsByKey: { [current[0].key]: new Error("page closed") },
  });
  assert.deepEqual(results.map((item) => item.result), ["blocked", "fail"]);
  assert.equal(hasOperationalFailure(results), true);
});

test("reports are deterministic and include the full row contract", () => {
  const first = normalizeContract(contract([row({ element: "z" }), row({ element: "a" })]), 1280);
  const rows = sortResults(first.map((item) => compareRow(item, Number(item.expected))));
  const report = { area: "shell", width: 1280, diagnostic: false, rows };
  const json = JSON.parse(renderJson(report));
  assert.equal(json.rows[0].key, "web.a.idle.widthPx@1280");
  assert.match(renderMarkdown(report), /\| key \| native source \| expected \| web \| delta \| result \| reason \|/u);
  assert.equal(hasOperationalFailure(rows), false);
});
