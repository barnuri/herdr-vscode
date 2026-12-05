// Run and Debug side section (G61). A DebugController drives a Node DAP bridge (dap-bridge.mjs) that runs in a
// hidden hc terminal on 127.0.0.1 and is reached with net.connect, the same way lsp.js reaches its bridge.
// The file viewer that receives a palette command publishes it to shared(); this section runs it.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, spaces, exec, appHome, shared, setShared, readTextFile, writeTextFile } from "herdr";
import net from "net";
import { DebugController, debugPaletteCommand } from "./debug-core.js";
import { lineOfOffset } from "./conflict-core.js";
import { describeTab } from "./kinds.js";
import { SectionHead, sectionOpen } from "./side-sections.js";
import { IconButton, TEXT } from "./ui.js";
import { featureEnabled } from "./settings.js";
import { logError, logInfo } from "./log.js";

const MOD = "herdr-vscode-files";
export const DEBUG_REQUEST_KEY = "herdr-vscode.debug.request";
const BRIDGE_LABEL = "herdr-vscode.dap";
const START_WAIT_MS = 30000;
const START_POLL_MS = 200;
const TICK_MS = 250;
const ROW_HEIGHT = 22;
const ICON_SIZE = 18;
const LIST_MAX = 60;
const TOOLBAR_ICON = /** @type {Record<string, string>} */ ({
  "debug.start": "play",
  "debug.stop": "stop",
  "debug.restart": "retry",
  "debug.continue": "play",
  "debug.pause": "minus",
  "debug.stepOver": "forward",
  "debug.stepInto": "arrow-down",
  "debug.stepOut": "arrow-up",
});

/** @param {any} cx @param {number} ms @returns {Promise<void>} */
const sleep = (cx, ms) => new Promise((resolve) => {
  cx.timer.after(ms, () => resolve());
});

/** The file of the active editor tab, as the program to debug. */
function activeProgram() {
  const space = spaces().find((/** @type {any} */ candidate) => candidate.active);
  const tab = space?.tabs?.find((/** @type {any} */ candidate) => candidate.active);
  const value = tab ? describeTab(tab, space.id).value : null;
  const rel = value?.rel ?? value?.path ?? null;
  return value?.root && rel && !value.on ? { program: `${value.root}/${rel}`, cwd: value.root } : null;
}

/** Start a bridge in a hidden terminal and connect to it. @param {any} cx @param {string} cwd */
async function connectBridge(cx, cwd) {
  const file = `${appHome()}/data/herdr-vscode-dap/bridge.json`;
  const node = (await exec("/bin/zsh", ["-lc", "command -v node"])).stdout?.trim() || "node";
  const bridge = `${appHome()}/mods/${MOD}/dap-bridge.mjs`;
  await writeTextFile(file, "{}", await readTextFile(file).catch(/** @returns {null} */ () => null));
  logInfo(MOD, "dap start bridge");
  const started = await exec("hc", ["run", "--json", "--cwd", cwd || appHome(), "--label", `${BRIDGE_LABEL}=${Date.now()}`, "--", "/bin/zsh", "-lc",
    [node, bridge, file].map((part) => JSON.stringify(part)).join(" ")]);
  if (started.code !== 0) {
    throw new Error(`hc run failed: ${started.stderr || started.stdout}`);
  }
  for (let waited = 0; waited < START_WAIT_MS; waited += START_POLL_MS) {
    const text = await readTextFile(file).catch(/** @returns {null} */ () => null);
    const port = text ? (() => {
      try {
        return JSON.parse(text).port;
      } catch {
        return null;
      }
    })() : null;
    if (port) {
      const socket = await net.connect("127.0.0.1", port);
      return {
        /** @param {string} data */
        write: (data) => {
          socket.write(data).catch(() => {});
        },
        close: () => socket.close(),
        /** @param {(chunk: any) => void} listener */
        onData: (listener) => {
          cx.spawn(async (/** @type {any} */ inner) => {
            for (;;) {
              const bytes = await socket.read();
              if (!bytes) {
                break;
              }
              listener(bytes);
              inner.notify();
            }
          });
        },
      };
    }
    await sleep(cx, START_POLL_MS);
  }
  throw new Error(`the debug bridge did not start in ${START_WAIT_MS / 1000} s`);
}

/** @param {any} t @param {string} text */
const hint = (t, text) => div().px(20).py(4).text_size(TEXT.small).text_color(t.dim).child(text);

/** @param {any} t @param {string} title @param {any[]} rows @param {(row: any, index: number) => string} label */
function list(t, title, rows, label) {
  return v_flex().flex_none()
    .child(div().px(20).pt(4).text_size(TEXT.caption).text_color(t.dim).child(`${title.toUpperCase()} (${rows.length})`))
    .children(rows.slice(0, LIST_MAX).map((row, index) => div().h(ROW_HEIGHT).flex_none().pl(20).pr(8).items_center().flex().min_w(0).truncate()
      .text_size(TEXT.small).child(label(row, index))));
}

/** @type {Object<string, any>} */
export const debugMethods = {
  /** @param {any} initProps @param {any} cx */
  initDebug(initProps, cx) {
    this.section = initProps.block ?? "debug";
    this.debug = new DebugController(() => connectBridge(cx, this.debugCwd ?? ""));
    this.debugSeen = Date.now();
    cx.timer.every(TICK_MS, (/** @type {any} */ tick) => this.debugTick(tick));
  },

  /** Run the command the file viewer published, then reload the rows after a stop. @param {any} cx */
  debugTick(cx) {
    if (!featureEnabled("debug")) {
      return;
    }
    const request = /** @type {any} */ (shared(DEBUG_REQUEST_KEY));
    if (request && request.at > this.debugSeen) {
      this.debugSeen = request.at;
      this.debugRun(request.command, request, cx);
    }
    if (this.debug.dirty) {
      this.debug.refresh().then((/** @type {boolean} */ changed) => changed && cx.notify());
    }
  },

  /** @param {string} command @param {{ program?: string, cwd?: string, line?: number }} target @param {any} cx */
  debugRun(command, target, cx) {
    const debug = /** @type {DebugController} */ (this.debug);
    if (command === "debug.toggleBreakpoint") {
      if (target.program && target.line) {
        debug.toggleBreakpoint(target.program, target.line).then(() => cx.notify());
      }
      return;
    }
    const file = command === "debug.start" ? (target.program ? target : activeProgram()) : null;
    this.debugCwd = file?.cwd;
    debug.run(command, file ?? {}).then(() => cx.notify()).catch((/** @type {any} */ error) => logError(MOD, "debug", String(error)));
    cx.notify();
  },

  // File viewer side: a palette command is published once, by the viewer whose editor has the focus.
  /** @param {string} name @param {any} cx @returns {boolean} */
  debugPalette(name, cx) {
    const command = debugPaletteCommand(name);
    if (!command) {
      return false;
    }
    const file = this.file;
    if (this.receivesActiveFileCommand() && file && !file.on && !file.untitled) {
      const line = lineOfOffset(this.editor.value(), this.editor.selected_range().start);
      setShared(DEBUG_REQUEST_KEY, { command, program: `${file.root}/${file.rel}`, cwd: file.root, line, at: Date.now() });
    }
    cx.notify();
    return true;
  },

  renderDebug() {
    const t = /** @type {any} */ (theme());
    const open = sectionOpen(this.section);
    const view = /** @type {DebugController} */ (this.debug).snapshot();
    const root = v_flex().id("herdr-vscode-debug").size_full().bg(t.chrome).text_color(t.foreground).overflow_hidden()
      .child(SectionHead(t, { block: this.section, title: `Run and Debug${view.phase === "inactive" ? "" : ` · ${view.phase}`}`, open }));
    if (!open) {
      return root;
    }
    const toolbar = h_flex().id("debug-toolbar").h(ROW_HEIGHT + 4).flex_none().px(14).gap(2).items_center()
      .children(view.toolbar.map((button) => IconButton({
        id: `debug-${button.id}`, icon: TOOLBAR_ICON[button.id], label: button.title, size: ICON_SIZE, disabled: !button.enabled,
        onClick: (/** @type {any} */ cx) => this.debugRun(button.id, {}, cx),
      })));
    const body = v_flex().id("debug-body").flex_1().min_h(0).overflow_y_scrollbar();
    if (view.error) {
      body.child(div().px(20).py(4).text_size(TEXT.small).text_color(t.error ?? t.foreground).child(view.error));
    }
    if (view.phase === "inactive" && !view.breakpoints.length) {
      body.child(hint(t, "Start debugging, or toggle a breakpoint in an open file."));
    }
    if (view.stack.length) {
      body.child(list(t, "Call stack", view.stack, (row) => row.label));
    }
    for (const scope of view.scopes) {
      body.child(list(t, scope.name, scope.variables, (row) => `${row.name}: ${row.value}`));
    }
    if (view.breakpoints.length) {
      body.child(list(t, "Breakpoints", view.breakpoints, (row) => `${row.path.split("/").pop()}:${row.line}`));
    }
    if (view.console.length) {
      body.child(list(t, "Debug console", view.console.slice(-LIST_MAX), (row) => row.text.replace(/\n$/, "")));
    }
    return root.child(toolbar).child(body);
  },
};
