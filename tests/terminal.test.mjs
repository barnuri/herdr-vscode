import { test } from "node:test";
import assert from "node:assert/strict";
import { displayTitle, isTerminalTab, editorTabs, fallbackTab, leadTerminal, panelTerminals, pickShown, shellQuote, runFileLine, parseShellHistory, newTerminalCwd, terminalKeyCommand, terminalMouseCommands, agentArgs } from "../shared/terminal-core.js";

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
  const { commands, dirs } = parseShellHistory(zsh);
  assert.deepEqual(commands, ["npm test", "echo a \nb", "git status", "cd ~/code/app"]);
  assert.deepEqual(dirs, ["~/code/app"]);
  assert.deepEqual(parseShellHistory("make\nmake\ncd -\n", 5), { commands: ["cd -", "make"], dirs: [] });
  assert.deepEqual(parseShellHistory(null), { commands: [], dirs: [] });
  assert.equal(parseShellHistory("a\nb\nc", 2).commands.length, 2);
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
  assert.deepEqual(terminalMouseCommands("t4").map((entry) => entry.id), ["selectAll", "copy", "scrollTop", "scrollBottom", "rightClickProgram", "rightClickMenu"]);
  assert.deepEqual(terminalMouseCommands(null), []);
});

test("AI-06 agent launch arguments stay explicit", () => {
  assert.deepEqual(agentArgs({ harness: "claude" }), ["claude"]);
  assert.deepEqual(agentArgs({}), ["opencode"]);
});
