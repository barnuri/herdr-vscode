import { test } from "node:test";
import assert from "node:assert/strict";
import { applyInput, clampSize, controlKey, emptyLine, isAddress, keyBytes, openArgs, opArgs, parseControl, screenFrame, streamPath, terminalSize } from "../shared/web-terminal-core.js";
import { ACTIVITY_VIEWS, WEB_ACTIVITY_BAR, WEB_COMMANDS, activityButtonOf, clickActivity, commandForKey, filterCommands, initialShell, keyLabel, restoreActivity, showFile, shortcutRows, showPanelView, toggleSidebar, togglePanel, toggleTerminal } from "../shared/web-shell-core.js";
import { createTerminalService } from "../web/server/terminal-service.mjs";

test("controlKey names control characters and leaves printable ones", () => {
  assert.equal(controlKey("\r"), "enter");
  assert.equal(controlKey("\t"), "tab");
  assert.equal(controlKey("\u007f"), "backspace");
  assert.equal(controlKey("\u0003"), "ctrl+c");
  assert.equal(controlKey("\u0004"), "ctrl+d");
  assert.equal(controlKey("a"), null);
  assert.equal(controlKey("!"), null);
});

test("applyInput buffers text, echoes it, and sends the line on Enter", () => {
  let result = applyInput(emptyLine(), "echo \"hi\"!");
  assert.deepEqual(result.ops, []);
  assert.equal(result.echo, "echo \"hi\"!");
  result = applyInput(result.state, "\r");
  assert.deepEqual(result.ops, [{ type: "send", text: "echo \"hi\"!" }, { type: "keys", keys: ["enter"] }]);
  assert.equal(result.state.line, "");
  assert.equal(result.echo, "\r\n");
});

test("applyInput erases locally, and presses keys for control input", () => {
  let result = applyInput(emptyLine(), "ab\u007f");
  assert.equal(result.state.line, "a");
  assert.equal(result.echo, "ab\b \b");
  assert.deepEqual(result.ops, []);
  result = applyInput(emptyLine(), "\u007f\r\u0003\u001b[A\u001b[D\u001b");
  assert.deepEqual(result.ops, [{ type: "keys", keys: ["backspace", "enter", "ctrl+c", "up", "left", "esc"] }]);
});

test("applyInput keeps the order of sends and keys", () => {
  const result = applyInput(emptyLine(), "ls\r\u0003pwd\r");
  assert.deepEqual(result.ops, [
    { type: "send", text: "ls" },
    { type: "keys", keys: ["enter", "ctrl+c"] },
    { type: "send", text: "pwd" },
    { type: "keys", keys: ["enter"] },
  ]);
});

test("streamPath builds the attach WebSocket path for a valid address", () => {
  assert.equal(streamPath("vps/t7", 80, 24), "/term/ws?address=vps%2Ft7&cols=80&rows=24");
  assert.equal(streamPath("t1; rm", 80, 24), null);
  assert.equal(streamPath("--all", 80, 24), null);
  assert.equal(streamPath("t7", 9999, 0), "/term/ws?address=t7&cols=500&rows=2");
});

test("clampSize keeps sizes in 2..500 and maps non-numbers to 2", () => {
  assert.equal(clampSize(1), 2);
  assert.equal(clampSize(80.9), 80);
  assert.equal(clampSize(501), 500);
  assert.equal(clampSize("abc"), 2);
  assert.equal(clampSize(undefined), 2);
});

test("keyBytes turns hc key names and text into terminal bytes in order", () => {
  assert.equal(keyBytes([{ type: "keys", keys: ["enter", "tab", "esc", "backspace"] }]), "\r\t\u001b\u007f");
  assert.equal(keyBytes([{ type: "keys", keys: ["up", "left", "delete", "f1", "f5"] }]), "\u001b[A\u001b[D\u001b[3~\u001bOP\u001b[15~");
  assert.equal(keyBytes([{ type: "keys", keys: ["ctrl+c", "ctrl+a"] }]), "\u0003\u0001");
  assert.equal(keyBytes([{ type: "send", text: "ls" }, { type: "keys", keys: ["enter"] }]), "ls\r");
  assert.equal(keyBytes([{ type: "keys", keys: ["unknown"] }]), "");
});

test("parseControl accepts a resize message and rejects everything else", () => {
  assert.deepEqual(parseControl("{\"type\":\"resize\",\"cols\":100,\"rows\":30}"), { type: "resize", cols: 100, rows: 30 });
  assert.deepEqual(parseControl("{\"type\":\"resize\",\"cols\":9000,\"rows\":1}"), { type: "resize", cols: 500, rows: 2 });
  assert.equal(parseControl("{\"type\":\"resize\",\"cols\":\"x\",\"rows\":30}"), null);
  assert.equal(parseControl("{\"type\":\"other\"}"), null);
  assert.equal(parseControl("not json"), null);
});

test("opArgs and openArgs build hc argv", () => {
  assert.deepEqual(opArgs("t7", { type: "send", text: "ls" }), ["send", "t7", "ls"]);
  assert.deepEqual(opArgs("t7", { type: "keys", keys: ["up", "enter"] }), ["keys", "t7", "up", "enter"]);
  assert.deepEqual(openArgs(), ["run", "--bg", "--no-parent", "--json"]);
  assert.deepEqual(openArgs({ folder: "/repo", argv: ["zsh"] }), ["run", "--bg", "--no-parent", "--json", "--cwd", "/repo", "zsh"]);
});

test("screenFrame redraws only on change and trims padding", () => {
  assert.equal(screenFrame("a", "a"), null);
  assert.equal(screenFrame(null, "$ ls   \nfile  \n\n\n"), "\u001b[H\u001b[2J$ ls\r\nfile");
});

test("terminalSize fits content with a usable minimum", () => {
  assert.deepEqual(terminalSize(800, 400), { cols: 98, rows: 23 });
  assert.deepEqual(terminalSize(0, 0), { cols: 2, rows: 2 });
});

test("isAddress accepts hc addresses and names only", () => {
  assert.ok(isAddress("t1hq"));
  assert.ok(isAddress("vps/t7"));
  assert.ok(isAddress("my-term_1"));
  assert.ok(!isAddress("t1; rm -rf /"));
  assert.ok(!isAddress("--all"));
  assert.ok(!isAddress(""));
  assert.ok(!isAddress(7));
});

test("clickActivity follows VS Code: the active icon hides the side bar", () => {
  const shell = initialShell();
  assert.equal(clickActivity(shell, "explorer").sidebar, false);
  const hidden = toggleSidebar(shell);
  assert.deepEqual(clickActivity(hidden, "scm"), { ...shell, view: "scm", sidebar: true });
  assert.equal(ACTIVITY_VIEWS[0].id, "explorer");
  assert.deepEqual(restoreActivity({ ...shell, sidebar: false }, "scm"), { ...shell, view: "scm" });
});

test("toggleTerminal hides only a panel that shows the terminal", () => {
  const shell = initialShell();
  assert.equal(toggleTerminal(shell).panel, false);
  const problems = showPanelView(shell, "problems");
  assert.deepEqual(toggleTerminal(problems), { ...shell, panelView: "terminal" });
  assert.deepEqual(toggleTerminal(togglePanel(shell)), shell);
  assert.deepEqual(showPanelView(shell, "ports", true), { ...shell, panelView: "ports", sidebar: false });
});

test("showFile hides the side bar only on a compact screen", () => {
  const shell = { ...initialShell(), view: "explorer", sidebar: true };
  assert.deepEqual(showFile(shell, true), { ...shell, sidebar: false });
  assert.equal(showFile(shell, false), shell);
  assert.equal(showFile(shell).sidebar, true);
});

test("commandForKey maps VS Code workbench keybindings", () => {
  assert.equal(commandForKey({ key: "`", code: "Backquote", ctrlKey: true }, true), "workbench.action.terminal.toggleTerminal");
  assert.equal(commandForKey({ key: "~", code: "Backquote", ctrlKey: true, shiftKey: true }, true), "workbench.action.terminal.new");
  assert.equal(commandForKey({ key: "b", metaKey: true }, true), "workbench.action.toggleSidebarVisibility");
  assert.equal(commandForKey({ key: "j", ctrlKey: true }, false), "workbench.action.togglePanel");
  assert.equal(commandForKey({ key: "j", ctrlKey: true }, true), null);
  assert.equal(commandForKey({ key: "a" }, true), null);
});

test("commandForKey opens the activity views listed with ⌘⇧E, F, G and R", () => {
  assert.equal(commandForKey({ key: "E", metaKey: true, shiftKey: true }, true), "workbench.view.explorer");
  assert.equal(commandForKey({ key: "F", metaKey: true, shiftKey: true }, true), "workbench.view.search");
  assert.equal(commandForKey({ key: "G", metaKey: true, shiftKey: true }, true), "workbench.view.scm");
  assert.equal(commandForKey({ key: "R", metaKey: true, shiftKey: true }, true), "workbench.view.running");
  assert.equal(commandForKey({ key: "E", ctrlKey: true, shiftKey: true }, false), "workbench.view.explorer");
  assert.equal(commandForKey({ key: "E", metaKey: true, shiftKey: true, altKey: true }, true), null);
  assert.equal(commandForKey({ key: "E", metaKey: true }, true), null);
});

test("commandForKey maps ⌘, and Ctrl+, to Open Settings", () => {
  assert.equal(commandForKey({ key: ",", metaKey: true }, true), "workbench.action.openSettings");
  assert.equal(commandForKey({ key: ",", ctrlKey: true }, false), "workbench.action.openSettings");
  assert.equal(commandForKey({ key: ",", ctrlKey: true }, true), null);
  assert.equal(commandForKey({ key: ",", metaKey: true, shiftKey: true }, true), null);
  assert.ok(WEB_COMMANDS.some((command) => command.id === "workbench.action.openSettings" && command.title === "Preferences: Open Settings" && command.keys === "mod+,"));
  assert.deepEqual(filterCommands("open settings").map((command) => command.id), ["workbench.action.openSettings"]);
});

test("commandForKey maps ⌘P to Quick Open and ⇧⌘P or F1 to the command palette", () => {
  assert.equal(commandForKey({ key: "p", metaKey: true }, true), "workbench.action.quickOpen");
  assert.equal(commandForKey({ key: "P", metaKey: true, shiftKey: true }, true), "workbench.action.showCommands");
  assert.equal(commandForKey({ key: "P", ctrlKey: true, shiftKey: true }, false), "workbench.action.showCommands");
  assert.equal(commandForKey({ key: "F1" }, true), "workbench.action.showCommands");
  assert.equal(commandForKey({ key: "p", ctrlKey: true }, true), null);
});

test("every WEB_COMMANDS key is the key commandForKey maps to that command", () => {
  const press = (keys) => {
    const parts = keys.split("+");
    const key = parts.pop();
    return { key: parts.includes("shift") ? key.toUpperCase() : key, code: key === "`" ? "Backquote" : undefined, metaKey: parts.includes("mod"), ctrlKey: parts.includes("ctrl"), shiftKey: parts.includes("shift") };
  };
  const withKeys = WEB_COMMANDS.filter((command) => command.keys);
  assert.ok(withKeys.length >= 10);
  for (const command of withKeys) {
    assert.equal(commandForKey(press(command.keys), true), command.id, command.id);
  }
});

test("keyLabel writes ⇧⌘P on a Mac and Ctrl+Shift+P elsewhere", () => {
  assert.equal(keyLabel("mod+shift+P", true), "⇧⌘P");
  assert.equal(keyLabel("mod+shift+P", false), "Ctrl+Shift+P");
  assert.equal(keyLabel("ctrl+shift+`", true), "⌃⇧`");
  assert.equal(keyLabel("", true), "");
});

test("filterCommands needs every word in the title and lists titles that start with the query first", () => {
  assert.equal(filterCommands("").length, WEB_COMMANDS.length);
  assert.deepEqual(filterCommands("toggle panel").map((command) => command.id), ["workbench.action.togglePanel"]);
  assert.equal(filterCommands("zzz-nothing").length, 0);
  assert.equal(filterCommands("terminal")[0].title.startsWith("Terminal"), true);
  assert.ok(filterCommands("keyboard").some((command) => command.id === "workbench.action.openGlobalKeybindings"));
});

test("shortcutRows lists every command with its key label and filters by title, id or keys", () => {
  assert.equal(shortcutRows(true).length, WEB_COMMANDS.length);
  assert.equal(shortcutRows(true).find((row) => row.id === "workbench.action.showCommands")?.keys, "⇧⌘P");
  assert.deepEqual(shortcutRows(false, "ctrl+shift+p").map((row) => row.id), ["workbench.action.showCommands"]);
  assert.deepEqual(shortcutRows(true, "⇧⌘G").map((row) => row.id), ["workbench.view.scm"]);
});

/** @param {Record<string, { code?: number, stdout: string }>} answers */
function fakeHc(answers) {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args */
  const run = async (args) => {
    calls.push(args);
    const answer = answers[args[0]] ?? { stdout: "{}" };
    return { code: answer.code ?? 0, stdout: answer.stdout, stderr: "" };
  };
  return { run, calls };
}

test("terminal service lists, opens, reads, types and kills through hc", async () => {
  const { run, calls } = fakeHc({
    ls: { stdout: JSON.stringify({ terminals: [{ address: "t1", agent: "zsh", cwd: "/r", state: "live" }] }) },
    run: { stdout: JSON.stringify({ address: "t2", agent: "zsh", cwd: "/r", state: "live" }) },
    read: { stdout: JSON.stringify({ text: "$ ls" }) },
  });
  const service = createTerminalService(run);
  assert.deepEqual((await service["terminals.list"]()).map((/** @type {{ address: string }} */ terminal) => terminal.address), ["t1"]);
  assert.equal((await service["terminals.open"]({ folder: "/r" })).address, "t2");
  assert.equal(await service["terminals.read"]({ address: "t2", lines: 99_999 }), "$ ls");
  await service["terminals.input"]({ address: "t2", ops: [{ type: "send", text: "ls" }, { type: "keys", keys: ["ctrl+c"] }] });
  await service["terminals.kill"]({ address: "t2" });
  assert.deepEqual(calls, [
    ["ls", "--json"],
    ["run", "--bg", "--no-parent", "--json", "--cwd", "/r"],
    ["read", "t2", "--lines", "5000", "--json"],
    ["send", "t2", "ls", "--json"],
    ["keys", "t2", "ctrl+c", "--json"],
    ["kill", "t2", "--json"],
  ]);
});

test("terminal service uploads one image to hc and rejects invalid uploads", async () => {
  const { run, calls } = fakeHc({ put: { stdout: JSON.stringify({ path: "/tmp/landed.png" }) } });
  const service = createTerminalService(run);
  const result = await service["terminals.putFile"]({ address: "t2", name: "photo.png", mime: "image/png", base64: "iVBORw0KGgo=" });
  assert.deepEqual(result, { path: "/tmp/landed.png", filename: "landed.png" });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 3), ["put", "t2", calls[0][2]]);
  assert.equal(calls[0].at(-1), "--json");
  await assert.rejects(service["terminals.putFile"]({ address: "t2", name: "x.txt", mime: "text/plain", base64: "eA==" }), /expected a PNG/u);
  await assert.rejects(service["terminals.putFile"]({ address: "t2", name: "x.png", mime: "image/png", base64: "!" }), /invalid base64/u);
});

test("terminal service rejects bad addresses, bad input and hc errors", async () => {
  const { run, calls } = fakeHc({ kill: { code: 1, stdout: JSON.stringify({ error: { message: "no terminal \"t9\"" } }) } });
  const service = createTerminalService(run);
  await assert.rejects(service["terminals.read"]({ address: "--all" }), /bad terminal address/u);
  await assert.rejects(service["terminals.input"]({ address: "t1", ops: [{ type: "keys", keys: [1] }] }), /bad terminal input/u);
  await assert.rejects(service["terminals.kill"]({ address: "t9" }), /no terminal "t9"/u);
  assert.deepEqual(calls, [["kill", "t9", "--json"]]);
});

test("activityButtonOf maps every open view id to the button that marks it", () => {
  assert.equal(activityButtonOf("scm"), "changes");
  assert.equal(activityButtonOf("changes"), "changes");
  assert.equal(activityButtonOf("history"), "graph");
  assert.equal(activityButtonOf("workspace"), "explorer");
  assert.equal(activityButtonOf("search"), "search");
  assert.equal(activityButtonOf("unknown-view"), "unknown-view");
});

test("every activity view has a web activity bar button", () => {
  for (const view of ACTIVITY_VIEWS) {
    assert.ok(WEB_ACTIVITY_BAR.includes(activityButtonOf(view.id)), `${view.id} has no activity bar button`);
  }
  assert.equal(new Set(WEB_ACTIVITY_BAR).size, WEB_ACTIVITY_BAR.length);
  for (const id of ["browser", "chat"]) { assert.ok(WEB_ACTIVITY_BAR.includes(id)); }
  assert.ok(!ACTIVITY_VIEWS.some((view) => view.id === "debug" || view.id === "extensions"), "Blocked views are not listed");
});

test("a compact screen starts with the side bar hidden so the editor and tab strip show", () => {
  assert.equal(initialShell().sidebar, true);
  assert.deepEqual(initialShell(true), { ...initialShell(), sidebar: false });
  assert.equal(clickActivity(initialShell(true), "explorer").sidebar, true);
});
