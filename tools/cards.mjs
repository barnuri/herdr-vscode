export const CARDS = {
  "herdr-vscode-workspace": ["herdr-vscode-workspace", "herdr-vscode-files"],
  "herdr-vscode-changes": ["herdr-vscode-changes", "herdr-vscode-graph"],
  "herdr-vscode-ci": ["herdr-vscode-ci"],
  "herdr-vscode-tabs": ["herdr-vscode-tabs", "herdr-vscode-scripts", "herdr-vscode-empty"],
  "herdr-vscode-status": ["herdr-vscode-status"],
  "herdr-vscode-icons": ["herdr-vscode-icons"],
  "herdr-vscode-running": ["herdr-vscode-running"],
  "herdr-vscode-projects": ["herdr-vscode-projects", "herdr-vscode-pending"],
};

// ⌃1 to ⌃9: herdr-vscode-tabs.openEditor1 to openEditor9 (⌃9 opens the last editor).
const EDITOR_INDEX_KEYS = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`ctrl-${n}`, `herdr-vscode-tabs.openEditor${n}`]));

export const LAYOUT_CARDS = {
  "herdr-vscode": {
    layout: "herdr-vscode",
    // These open at runtime (graph tabs, the herdr-vscode-updates and herdr-vscode-browser extensions), so the layout does not name them.
    extra: ["herdr-vscode-graph", "herdr-vscode-updates", "herdr-vscode-browser"],
    themes: ["one-monokai", "herdr-vscode-dark-plus", "herdr-vscode-dark-modern", "herdr-vscode-light-modern"],
    keys: {
      "layout:herdr-vscode": {
        "cmd-p": "herdr-vscode-titlebar.goto",
        "cmd-shift-o": "herdr-vscode-titlebar.symbols",
        "cmd-t": "herdr-vscode-titlebar.workspaceSymbols",
        "cmd-shift-f": "herdr-vscode-activity.search",
        "cmd-shift-h": "herdr-vscode-search.replace",
        // G56: ⇧⌘M Problems and ⇧⌘U Output (VS Code's macOS keys); G99: ⌃G Go to Line (the `:` prefix of Quick Open).
        "cmd-shift-m": "herdr-vscode-activity.problems",
        "cmd-shift-u": "herdr-vscode-activity.output",
        "ctrl-g": "herdr-vscode-titlebar.line",
        "f4": "herdr-vscode-search.nextResult",
        "shift-f4": "herdr-vscode-search.prevResult",
        "cmd-shift-e": "herdr-vscode-activity.explorer",
        "cmd-shift-g": "herdr-vscode-activity.scm",
        "ctrl-shift-g": "herdr-vscode-activity.scm",
        "cmd-shift-p": "herdr-vscode-titlebar.commands",
        "cmd-shift-r": "herdr-vscode-activity.running",
        "cmd-j": "herdr-vscode-activity.panel",
        "ctrl-`": "herdr-vscode-activity.panel",
        "cmd-e": "herdr-vscode-files.edit",
        "cmd-\\": "herdr-vscode-tabs.splitright",
        "cmd-alt-b": "herdr-vscode-activity.secondary",
        "cmd-s": "herdr-vscode-files.save",
        "cmd-f": "herdr-vscode-files.find",
        "cmd-alt-f": "herdr-vscode-files.replace",
        "cmd-w": "herdr-vscode-tabs.close",
        "cmd-shift-t": "herdr-vscode-tabs.reopenClosed",
        "ctrl--": "herdr-vscode-tabs.back",
        "ctrl-shift--": "herdr-vscode-tabs.forward",
        "cmd-,": "herdr-vscode-activity.settings",
        "cmd-shift-b": "herdr-vscode-scripts.buildTask",
        "f8": "herdr-vscode-panel.nextProblem",
        "shift-f8": "herdr-vscode-panel.prevProblem",
        // F7 and ⌥F5: next and previous change in the diff view (VS Code's keys).
        "f7": "herdr-vscode-changes.nextChange",
        "shift-f7": "herdr-vscode-changes.prevChange",
        "alt-f5": "herdr-vscode-changes.nextChange",
        "shift-alt-f5": "herdr-vscode-changes.prevChange",
        // G52: ⌃1-9 open the editor tab at that index, next and previous editor step through the tabs.
        ...EDITOR_INDEX_KEYS,
        "cmd-alt-right": "herdr-vscode-tabs.nextEditor",
        "cmd-alt-left": "herdr-vscode-tabs.prevEditor",
      },
      terminal: {
        "ctrl-shift-`": "herdr-vscode-panel.new",
        "cmd-\\": "herdr-vscode-panel.split",
        "ctrl-shift-5": "herdr-vscode-panel.split",
      },
      // Editor commands, only while the file viewer has focus (VS Code's macOS keys).
      "mod:herdr-vscode-files": {
        // Find Next / Previous. ⇧⌘G is also bound to SCM in the layout section; the mod-focused binding applies while the file viewer has focus.
        "cmd-g": "herdr-vscode-files.findNext",
        "cmd-shift-g": "herdr-vscode-files.findPrev",
        // Ctrl+F finds and Ctrl+H replaces (VS Code on Windows and Linux); ⌘F and ⌥⌘F stay on the layout.
        "ctrl-f": "herdr-vscode-files.find",
        "ctrl-h": "herdr-vscode-files.replace",
        // Toggle Word Wrap flips editor.wordWrap; the open editor follows on its next settings sync.
        "alt-z": "herdr-vscode-files.toggleWordWrap",
        "cmd-/": "herdr-vscode-files.toggleLineComment",
        "shift-alt-a": "herdr-vscode-files.toggleBlockComment",
        "alt-up": "herdr-vscode-files.moveLinesUp",
        "alt-down": "herdr-vscode-files.moveLinesDown",
        "shift-alt-up": "herdr-vscode-files.copyLinesUp",
        "shift-alt-down": "herdr-vscode-files.copyLinesDown",
        "cmd-shift-k": "herdr-vscode-files.deleteLines",
        "cmd-shift-\\": "herdr-vscode-files.jumpToBracket",
        "ctrl-j": "herdr-vscode-files.joinLines",
        "cmd-]": "herdr-vscode-files.indentLines",
        "cmd-[": "herdr-vscode-files.outdentLines",
        "ctrl-shift-cmd-right": "herdr-vscode-files.expandSelection",
        "ctrl-shift-cmd-left": "herdr-vscode-files.shrinkSelection",
        "shift-alt-f": "herdr-vscode-files.formatDocument",
      },
    },
  },
};

const VX_PREFIX = "herdr-vscode-";
const ICON_MOD = "herdr-vscode-icons";

// Every other herdr-vscode mod draws its icons from herdr-vscode-icons, so a layout always needs it.
export function layoutMods(tree, extra = []) {
  const mods = new Set([ICON_MOD, ...extra]);
  const walk = (node) => {
    const mod = node?.content?.mod;
    if (mod && mod.startsWith(VX_PREFIX)) {
      mods.add(mod);
    }
    for (const child of node?.children ?? []) {
      walk(child);
    }
  };
  walk(tree);
  return [...mods].sort();
}
