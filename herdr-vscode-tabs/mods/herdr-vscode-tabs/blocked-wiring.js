const DEBUG_COMMANDS = [
  { id: "debug.start", title: "Debug: Start Debugging", action: "start" },
  { id: "debug.stop", title: "Debug: Stop Debugging", action: "stop" },
  { id: "debug.continue", title: "Debug: Continue", action: "continue" },
  { id: "debug.stepOver", title: "Debug: Step Over", action: "stepOver" },
  { id: "debug.stepInto", title: "Debug: Step Into", action: "stepInto" },
  { id: "debug.stepOut", title: "Debug: Step Out", action: "stepOut" },
  { id: "debug.restart", title: "Debug: Restart", action: "restart" },
];

const EDITOR_COMMANDS = [
  { id: "debug.toggleBreakpoint", title: "Debug: Toggle Breakpoint", action: "toggleBreakpoint" },
  { id: "debug.runToCursor", title: "Debug: Run to Cursor", action: "runToCursor" },
  { id: "testing.runGutter", title: "Testing: Run or Debug at Cursor", action: "runGutter" },
  { id: "testing.showFailure", title: "Testing: Peek Last Failure", action: "showFailure" },
  { id: "testing.toggleCoverage", title: "Testing: Toggle Coverage Decorations", action: "toggleCoverage" },
];

const NOTEBOOK_COMMANDS = [
  { id: "notebook.open", title: "Notebook: Open", action: "open" },
  { id: "notebook.selectKernel", title: "Notebook: Select Kernel", action: "selectKernel" },
  { id: "notebook.showVariables", title: "Notebook: Show Variables", action: "showVariables" },
  { id: "notebook.showOutline", title: "Notebook: Show Outline", action: "showOutline" },
  { id: "notebook.diff", title: "Notebook: Compare Cells", action: "diff" },
];

export function buildBlockedRegistrations({ debug, editorIntegrations, notebooks } = {}) {
  return {
    debug: debug ? {
      capability: debug,
      commands: DEBUG_COMMANDS,
      views: [{ id: "debug", title: "Run and Debug", sections: ["variables", "watch", "callStack", "breakpoints", "console", "loadedScripts"] }],
      statusItems: [{ id: "debug-session", title: "Debug Session" }],
    } : null,
    editorIntegrations: editorIntegrations ? {
      capability: editorIntegrations,
      commands: EDITOR_COMMANDS,
      decorations: ["breakpoint", "inlineValue", "coverage"],
      statusItems: [{ id: "test-coverage", title: "Test Coverage" }],
    } : null,
    notebooks: notebooks ? {
      capability: notebooks,
      commands: NOTEBOOK_COMMANDS,
      views: [{ id: "notebook", title: "Notebook", sections: ["editor", "outputs", "variables", "outline"] }],
      statusItems: [{ id: "notebook-kernel", title: "Notebook Kernel" }],
    } : null,
  };
}

export function registrationsForOwner(registrations, owner) {
  const found = registrations?.[owner];
  return found ? { ...found, commands: [...found.commands] } : null;
}
