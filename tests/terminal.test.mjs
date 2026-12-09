import { test } from "node:test";
import assert from "node:assert/strict";
import { displayTitle, isTerminalTab, editorTabs, fallbackTab, leadTerminal, panelTerminals, pickShown, shellQuote, runFileLine, parseShellHistory, newTerminalCwd, terminalKeyCommand, terminalMouseCommands, agentArgs } from "../shared/terminal-core.js";
import { copySelectionCommands, selectionCommands, explicitSelection, requestEditorSelection, EDITOR_RUN_SELECTION_KEY, reusableShellArgv } from "../shared/terminal-core.js";

const SPACE_LABEL = "herdr-vscode.space";
const spaces = [
  { id: "s1", tabs: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "w" }] },
  { id: "s2", tabs: [{ id: "d" }] },
];
const panes = [
  { pane: "p1", tab: "a", terminal: "t1", title: "OC | fix the build", program: { name: "opencode", agent: true }, cwd: "/r" },
  { pane: "p2", tab: "b", terminal: null, mod: "herdr-vscode-files" },
  { pane: "p3", tab: "c", terminal: "t3", title: "Current Folder: ~/r", program: { name: "zsh", shell: true } },
  { pane: "p4", tab: "c", terminal: "t4", title: "vim", program: { name: "vim" }, focused: true },
  { pane: "p5", tab: "w", terminal: null, mod: "herdr-vscode-empty" },
  { pane: "p6", tab: "d", terminal: "t6", title: "x", program: { name: "zsh" } },
  { pane: "p7", tab: "b", terminal: "t7", title: "zsh" },
];

test("displayTitle: drops harness prefixes, shell folder titles and the program name", () => {
  assert.equal(displayTitle("OC | fix the build", "opencode"), "fix the build");
  assert.equal(displayTitle("Current Folder: ~/x", "zsh"), "");
  assert.equal(displayTitle("zsh", "zsh"), "");
});

test("isTerminalTab: terminals and no mod pane", () => {
  assert.equal(isTerminalTab("a", panes), true);
  assert.equal(isTerminalTab("b", panes), false);
  assert.equal(isTerminalTab("w", panes), false);
  assert.equal(isTerminalTab("missing", panes), false);
});

test("editorTabs and fallbackTab: most recent editor tab, else the first, else none", () => {
  assert.deepEqual(editorTabs(spaces[0], panes).map((tab) => tab.id), ["b", "w"]);
  assert.equal(fallbackTab(spaces[0], panes, ["a", "w", "b"]), "w");
  assert.equal(fallbackTab(spaces[0], panes, []), "b");
  assert.equal(fallbackTab(spaces[1], panes, []), null);
});

test("leadTerminal: focused pane, else the agent, else the first", () => {
  assert.equal(leadTerminal("c", panes), "t4");
  assert.equal(leadTerminal("a", panes), "t1");
  assert.equal(leadTerminal("b", panes), "t7");
});

test("panelTerminals: terminal tabs of the space, then the panel's own shells in start order", () => {
  const owned = [
    { address: "t9", labels: { [SPACE_LABEL]: "s1" }, program: { name: "zsh" } },
    { address: "t8", labels: {} },
    { address: "t5", labels: { [SPACE_LABEL]: "s2" } },
  ];
  const list = panelTerminals({ spaces, panes, owned, order: ["t8", "t9"], scope: "space", spaceId: "s1", spaceLabel: SPACE_LABEL });
  assert.deepEqual(list.map((entry) => entry.address), ["t1", "t3", "t4", "t8", "t9"]);
  assert.equal(list[0].title, "fix the build");
  assert.equal(list[0].label, "opencode");
  assert.equal(list[0].tab, "a");
  assert.equal(list[3].owned, true);
  const all = panelTerminals({ spaces, panes, owned, order: [], scope: "all", spaceId: "s1", spaceLabel: SPACE_LABEL });
  assert.deepEqual(all.map((entry) => entry.address), ["t1", "t3", "t4", "t6", "t9", "t8", "t5"]);
  const off = panelTerminals({ spaces, panes, owned, order: ["t8", "t9"], spaceId: "s1", inPanel: false, spaceLabel: SPACE_LABEL });
  assert.deepEqual(off.map((entry) => entry.address), ["t8", "t9"]);
});

test("pickShown: keeps a listed terminal, else the last one", () => {
  const entries = [{ address: "t1" }, { address: "t2" }];
  assert.equal(pickShown("t1", entries), "t1");
  assert.equal(pickShown("gone", entries), "t2");
  assert.equal(pickShown("t1", []), null);
});

test("runFileLine quotes the active file's path for the shell", () => {
  assert.equal(shellQuote("/r/a.sh"), "/r/a.sh");
  assert.equal(shellQuote("/r/it's here.py"), "'/r/it'\\''s here.py'");
  assert.equal(runFileLine({ root: "/r", rel: "bin/run me.sh" }), "'/r/bin/run me.sh'");
  assert.equal(runFileLine(null), null);
});

test("TM-12 parseShellHistory: zsh extended lines, continuations, newest first, cd dirs", () => {
  const zsh = [": 1700000000:0;npm test", ": 1700000001:0;cd ~/code/app", ": 1700000002:0;git status", ": 1700000003:0;echo a \\", "b", ": 1700000004:0;npm test", ": 1700000005:0;ls", ""].join("\n");
  const { commands, dirs } = parseShellHistory(zsh, 20, "/home/me");
  assert.deepEqual(commands, ["npm test", "echo a \nb", "git status", "cd ~/code/app"]);
  assert.deepEqual(dirs, ["/home/me/code/app"]);
  assert.deepEqual(parseShellHistory("make\nmake\ncd -\n", 5), { commands: ["cd -", "make"], dirs: [] });
  assert.deepEqual(parseShellHistory(null), { commands: [], dirs: [] });
  assert.equal(parseShellHistory("a\nb\nc", 2).commands.length, 2);
});

test("TM-12 replays only unambiguous absolute directories, quoted once", () => {
  const history = [
    "cd ~/a", 'cd "$HOME/a b"', "cd ${HOME}/c", "cd '/literal/$HOME'", 'cd "/a b"',
    "cd ../rel", "cd -- /opt", "cd /a /b", "cd /a; pwd", "cd /a*", 'cd "~/literal"', "cd '$HOME/literal'",
  ].join("\n");
  const { dirs } = parseShellHistory(history, 20, "/home/me");
  assert.deepEqual(dirs, ["/a b", "/literal/$HOME", "/home/me/c", "/home/me/a b", "/home/me/a"]);
  assert.equal(shellQuote(dirs[0]), "'/a b'");
});

test("TM-13 newTerminalCwd: a split inherits the shown terminal's folder", () => {
  assert.equal(newTerminalCwd({ split: true, shownCwd: "/r/sub", rootPath: "/r", home: "/h" }), "/r/sub");
  assert.equal(newTerminalCwd({ split: false, shownCwd: "/r/sub", rootPath: "/r", home: "/h" }), "/r");
  assert.equal(newTerminalCwd({ split: true, shownCwd: null, contextCwd: "/c", home: "/h" }), "/c");
  assert.equal(newTerminalCwd({ home: "/h" }), "/h");
});

test("TM-18 terminal key commands target the shown terminal and reject unknown actions", () => {
  assert.deepEqual(terminalKeyCommand("terminal.selectAll", "t1"), { name: "terminal.select_all", args: { terminal: "t1" } });
  assert.deepEqual(terminalKeyCommand("terminal.scrollTop", "t2"), { name: "terminal.scroll", args: { to: "top", terminal: "t2" } });
  assert.deepEqual(terminalKeyCommand("terminal.rightClickMenu", "t3"), { name: "terminal.right_click", args: { to: "menu", terminal: "t3" } });
  assert.equal(terminalKeyCommand("terminal.unknown", "t1"), null);
  assert.equal(terminalKeyCommand("terminal.copy", null), null);
  assert.deepEqual(terminalKeyCommand("terminal.copy", "t2"), { name: "terminal.copy" });
  assert.deepEqual(terminalMouseCommands("t4").map((entry) => entry.id), ["selectAll", "copy", "scrollTop", "scrollBottom", "rightClickProgram", "rightClickMenu"]);
  assert.deepEqual(terminalMouseCommands(null), []);
});

test("native selection starts at the cursor only when needed and copies before clearing", () => {
  const extend = { name: "terminal.adjust_selection", args: { terminal: "t2", direction: "up" } };
  assert.deepEqual(selectionCommands("t2", false, "up"), [{ name: "terminal.select", args: { terminal: "t2", at: "cursor" } }, extend]);
  assert.deepEqual(selectionCommands("t2", true, "up"), [extend]);
  assert.deepEqual(copySelectionCommands("t2", "t1", true, true), []);
  assert.deepEqual(copySelectionCommands("t2", "t2", false, true), []);
  assert.deepEqual(copySelectionCommands("t2", "t2", true, false), [{ name: "terminal.copy" }]);
  assert.deepEqual(copySelectionCommands("t2", "t2", true, true), [{ name: "terminal.copy" }, { name: "terminal.clear_selection", args: { terminal: "t2" } }]);
});

test("Run Selected Text routes to a file pane and reads only the requested editor", () => {
  const panes = [{ pane: "p1", mod: "herdr-vscode-files" }, { pane: "p2", mod: "another-mod" }];
  const publish = (key, value) => ({ key, ...value });
  const warn = (title) => title;
  assert.equal(requestEditorSelection("p2", "t2", panes, publish, warn), "Focus the file editor with the selection first");
  assert.equal(requestEditorSelection("p1", null, panes, publish, warn), "No terminal selected");
  const { at, ...request } = requestEditorSelection("p1", "t2", panes, publish, warn);
  assert.ok(at > 0);
  assert.deepEqual(request, { key: EDITOR_RUN_SELECTION_KEY, pane: "p1", address: "t2" });
  let reads = 0;
  const editor = { selected_range: () => { reads++; return { start: 2, end: 8 }; }, value: () => "  echo x\n" };
  assert.equal(explicitSelection("p1", "p2", editor), null);
  assert.equal(reads, 0);
  assert.equal(explicitSelection("p1", "p1", editor), "echo x");
  assert.equal(explicitSelection("p1", "p1", { ...editor, selected_range: () => ({ start: 0, end: 0 }) }), "");
});

test("restart and duplicate preserve supported shell argv and reject busy or remote shells", () => {
  const shell = { address: "t2", argv: ["/bin/zsh", "-l"], pid: 20, foreground: { pid: 20 } };
  assert.deepEqual(reusableShellArgv(shell), shell.argv);
  assert.equal(reusableShellArgv({ ...shell, foreground: { pid: 40 } }), null);
  assert.equal(reusableShellArgv({ ...shell, address: "remote/t2" }), null);
  assert.equal(reusableShellArgv({ ...shell, argv: ["/bin/zsh", "-c", "sleep 5"] }), null);
});

test("AI-06 agent launch arguments stay explicit", () => {
  assert.deepEqual(agentArgs({ harness: "claude" }), ["claude"]);
  assert.deepEqual(agentArgs({}), ["opencode"]);
});

test("panelTerminals: a terminal seen twice is listed once", () => {
  const owned = [{ address: "t1", labels: { [SPACE_LABEL]: "s1" } }];
  const list = panelTerminals({ spaces, panes, owned, order: ["t1"], scope: "space", spaceId: "s1", spaceLabel: SPACE_LABEL });
  assert.equal(list.filter((entry) => entry.address === "t1").length, 1);
});
