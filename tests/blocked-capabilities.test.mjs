import test from "node:test";
import assert from "node:assert/strict";
import { DapDecoder, createDebugSession, dapRequest, encodeDapMessage, evaluateRequest, launchOrAttachRequest, parseLaunchConfigurations, reduceDebugSession, setBreakpointsRequest, stepRequest } from "../shared/debug-core.js";
import { debugAdapterCapability } from "../shared/caps-debug.js";
import { coverageMarks, failurePeek, toggleBreakpoint } from "../shared/editor-capability-core.js";
import { editorIntegrationsCapability } from "../shared/caps-editor-integrations.js";
import { kernelVariablesRequest, mapNotebookOutput, notebookDiff, notebookOutline, parseNotebook } from "../shared/prepared/notebook-core.js";
import { notebookCapability } from "../shared/caps-notebooks.js";

test("DAP frames, requests and session state", () => {
  const initialize = dapRequest(1, "initialize", { adapterID: "fake" });
  const output = encodeDapMessage(initialize);
  const split = output.indexOf("\r\n\r\n") + 4;
  const decoder = new DapDecoder();
  assert.deepEqual(decoder.push(output.slice(0, split + 3)), []);
  assert.deepEqual(decoder.push(output.slice(split + 3)), [initialize]);
  const running = reduceDebugSession(createDebugSession(4), { type: "event", event: "continued", seq: 2 });
  assert.equal(running.phase, "running");
  const stopped = reduceDebugSession(running, { type: "event", event: "stopped", seq: 3 });
  assert.equal(stopped.phase, "stopped");
  assert.equal(launchOrAttachRequest(2, "attach", { processId: 7 }).command, "attach");
  assert.equal(setBreakpointsRequest(3, "/repo/a.js", [{ line: 4, condition: "x > 1" }]).arguments.breakpoints[0].line, 4);
  assert.equal(stepRequest(4, 8, "next").command, "next");
  assert.equal(evaluateRequest(5, "x", 2).arguments.context, "watch");
  assert.equal(parseLaunchConfigurations('{ // comment\n "configurations": [{ "name": "x", }], }').length, 1);
});

test("debug adapter is absent today and accepts the assumed future stream", async () => {
  assert.equal(debugAdapterCapability({ exec() {} }), null);
  const fake = { send() {}, async *receive() { yield new Uint8Array([1]); }, close() {} };
  const capability = debugAdapterCapability({ openDebugAdapter: async () => fake });
  assert.ok(capability);
  assert.equal(await capability.open({ name: "node" }), fake);
});

test("editor integration pure logic covers breakpoints, coverage and failure peeks", () => {
  const breakpoint = { path: "a.js", line: 4, kind: "line", enabled: true };
  assert.deepEqual(toggleBreakpoint([], breakpoint), [ { ...breakpoint, column: 1 } ]);
  assert.deepEqual(toggleBreakpoint([breakpoint], breakpoint), []);
  assert.deepEqual(coverageMarks([{ line: 1, executed: 1 }, { line: 2, executed: 0 }]), [
    { line: 1, state: "covered" },
    { line: 2, state: "uncovered" },
  ]);
  assert.equal(failurePeek({ path: "a.test.js", line: 7, text: "expected 2" }).kind, "test-failure");
  assert.equal(editorIntegrationsCapability({}), null);
  const fake = { editor: { onDidChangeSelection() {}, positionOf() {}, setDecorations() {} } };
  assert.ok(editorIntegrationsCapability(fake));
});

const notebookText = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { kernelspec: { language: "python" }, language_info: { name: "python" } },
  cells: [
    { id: "heading", cell_type: "markdown", source: ["# Demo\n", "Text"] },
    { id: "run", cell_type: "code", source: "x = 2", execution_count: 1, outputs: [{ output_type: "stream", text: ["2\n"] }] },
  ],
});

test("notebook models, outline, diff, outputs and kernel request", () => {
  const notebook = parseNotebook(notebookText);
  assert.equal(notebook.cells[1].source, "x = 2");
  assert.deepEqual(notebookOutline(notebook), [{ cellId: "heading", line: 0, level: 1, label: "Demo" }]);
  assert.equal(notebookDiff(notebook, { ...notebook, cells: [...notebook.cells, { ...notebook.cells[1], id: "new" }] }).at(-1).kind, "added");
  assert.equal(mapNotebookOutput(notebook.cells[1].outputs[0]).text, "2\n");
  assert.deepEqual(mapNotebookOutput({ output_type: "error", ename: "E", evalue: "bad" }), { type: "error", text: "E\nbad" });
  assert.equal(kernelVariablesRequest(notebook).language, "python");
});

test("notebook adapter requires kernel and rich output APIs", () => {
  assert.equal(notebookCapability({ notebooks: { openKernel() {} } }), null);
  const fake = { notebooks: { openKernel() {} }, webview: { render() {} } };
  assert.ok(notebookCapability(fake));
});
