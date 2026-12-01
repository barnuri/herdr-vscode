const COMMANDS = Object.freeze({
  "ED-23": ["formatSelection", "formatOnPaste", "formatOnType"],
  "GH-10": ["openRebaseLaunchpad"],
  "ST-05": ["settingsSyncCloud"],
  "ST-08": ["editKeybinding", "resolveKeybindingConflict"],
  "WB-06": ["editorGroupClose", "editorGroupResize", "editorGroupGrid"],
  "XT-03": ["extensionGalleryDetails"],
  "XT-05": ["extensionBisectNext"],
  "MD-04": ["completeMarkdownPath"],
});

/** @param {string} id @param {any} capability */
export function partialFeatureWiring(id, capability) {
  if (!capability) {
    return { commands: [], render: false, apply: null };
  }
  return {
    commands: [...(COMMANDS[id] ?? [])],
    render: true,
    apply: typeof capability.apply === "function" ? capability.apply.bind(capability) : null,
  };
}

/** @param {any} capability @param {string} text @param {{start: number, end: number}} range */
export function formatEditCapability(capability, text, range) {
  if (!capability?.format) {
    return null;
  }
  return capability.format(text, range);
}

/** @param {any} capability @param {string} text @param {{start: number, end: number}} range */
export function markdownPathCompletion(capability, text, range) {
  return capability?.complete ? capability.complete(text, range) : [];
}

/** @param {any} capability @param {string} text */
export function editorOverviewMarks(capability, text) {
  return capability?.overview ? capability.overview(text) : [];
}

/** @param {any} capability @param {string} text @param {string} path */
export function editorLinkDecorations(capability, text, path) {
  return capability?.links ? capability.links(text, path) : [];
}

/** @param {any} capability @param {string} text @param {number} line */
export function inlineBlameDecoration(capability, text, line) {
  return capability?.blame ? capability.blame(text, line) : [];
}

/** @param {any} capability @param {string} event @param {any} value */
export function accessibilitySignal(capability, event, value) {
  return capability?.signal ? capability.signal(event, value) : false;
}
