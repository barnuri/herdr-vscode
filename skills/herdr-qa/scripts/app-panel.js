// app-panel.js: drive Herdr's macOS "Open" folder panel with System Events (osascript -l JavaScript).
//   osascript -l JavaScript app-panel.js count          print how many "Open" panels Herdr has
//   osascript -l JavaScript app-panel.js cancel         raise each panel and press Escape
//   osascript -l JavaScript app-panel.js choose PATH    raise the panel, Go to Folder PATH, press Open
// Prints one line. app-workspace.sh calls it; you do not need it directly.
function run(argv) {
  ObjC.import("Foundation");
  const env = $.NSProcessInfo.processInfo.environment;
  const account = ObjC.unwrap(env.objectForKey("QA_DISPOSABLE_ACCOUNT"));
  if (!account || account !== ObjC.unwrap($.NSUserName())) throw new Error("native QA requires a disposable macOS account");
  const se = Application("System Events");
  const procs = se.processes.whose({ name: "Herdr" });
  if (procs.length !== 1) throw new Error("expected exactly one running Herdr process");
  const proc = procs[0];
  const panels = () => proc.windows.whose({ name: "Open" });
  const raise = () => {
    proc.frontmost = true;
    panels()[0].actions.byName("AXRaise").perform();
    delay(0.4);
  };
  const mode = argv[0];
  if (mode === "count") return String(panels().length);
  if (mode === "cancel") {
    for (let i = 0; i < 5 && panels().length; i += 1) {
      raise();
      se.keyCode(53);
      delay(0.6);
    }
    if (panels().length) throw new Error("a panel did not close");
    return "OK no folder panel open";
  }
  if (mode === "choose" && argv[1]) {
    const out = ObjC.unwrap(env.objectForKey("QA_OUT"));
    if (!out || argv[1] !== `${out}/fixture`) throw new Error("choose requires this run's fixture path");
    if (panels().length !== 1) throw new Error("expected one folder panel");
    // Never type blind: keys that miss the panel land in a terminal. Set the Go to Folder field by
    // Accessibility and press Return only while that field has focus.
    const panel = panels()[0];
    const goField = () => {
      if (!panel.sheets.length) return null;
      for (const e of panel.sheets[0].entireContents()) {
        try {
          if (e.role() === "AXTextField" || e.role() === "AXComboBox") return e;
        } catch (_) {}
      }
      return null;
    };
    let field = null;
    for (let i = 0; i < 3 && !field; i += 1) {
      raise();
      se.keystroke("g", { using: ["command down", "shift down"] });
      delay(1);
      field = goField();
    }
    if (!field) throw new Error("the Go to Folder field did not open");
    field.focused = true;
    field.value = argv[1];
    delay(0.5);
    if (!field.focused()) throw new Error("the Go to Folder field lost focus");
    se.keyCode(36);
    delay(1);
    if (!panels().length) return `OK chose ${argv[1]}`;
    raise();
    if (se.processes.whose({ frontmost: true })[0].name() !== "Herdr") throw new Error("the panel is not in front");
    se.keyCode(36);
    delay(1.5);
    if (panels().length) throw new Error("the panel is still open");
    return `OK chose ${argv[1]}`;
  }
  throw new Error("usage: app-panel.js count | cancel | choose PATH");
}
