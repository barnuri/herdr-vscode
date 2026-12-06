/** @param {string} path */
function normalizePath(path) {
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "..") {
      parts.pop();
    } else if (part && part !== ".") {
      parts.push(part);
    }
  }
  return `/${parts.join("/")}`;
}

/** @param {any} value */
export function resourceKey(value) {
  if (!value?.root || !value.rel || value.untitled || value.virtual || value.history) {
    return null;
  }
  return JSON.stringify([value.on ?? "", normalizePath(`${value.root}/${value.rel}`)]);
}

/** @param {any[]} editors @param {any} value @param {boolean} keep @param {string | null} focusedPane */
export function editorTarget(editors, value, keep, focusedPane) {
  const key = resourceKey(value);
  const matches = editors.filter((editor) => key && !editor.isolated && resourceKey(editor.value) === key);
  return matches.find((editor) => editor.pane === focusedPane) ?? matches.find((editor) => !editor.preview) ?? matches[0]
    ?? (keep || !key ? null : editors.find((editor) => editor.preview && !editor.isolated && !editor.dirty && resourceKey(editor.value)));
}

/** @param {any} globalPreview @param {any} quickPreview @param {{keep?: boolean, quickOpen?: boolean}} options */
export const keepEditor = (globalPreview, quickPreview, options) => options.keep || globalPreview === false || (options.quickOpen && quickPreview !== true);

/** @param {any} root @param {Set<string>} live @param {any} props */
export function matchingPaneIds(root, live, props) {
  if (!root || !live.size) {
    return [];
  }
  const candidate = root.content?.props;
  const matches = props.editorToken ? candidate?.editorToken === props.editorToken : sameProps(candidate, props);
  if (live.has(root.id) && root.content?.mod === "herdr-vscode-files" && matches) {
    return [root.id];
  }
  return (root.children ?? []).flatMap((/** @type {any} */ node) => matchingPaneIds(node, live, props));
}

/** @param {any} a @param {any} b @returns {boolean} */
function sameProps(a, b) {
  if (a === b) {
    return true;
  }
  return Boolean(a && b && typeof a === "object" && typeof b === "object"
    && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => sameProps(a[key], b[key])));
}

/** @param {{tabs?: {active?: boolean}[]}|null|undefined} space @param {{terminal?: boolean, pane?: string}|null|undefined} focus */
export function closeCommandTab(space, focus) {
  if (focus?.terminal && !focus.pane) {
    return null;
  }
  return (space?.tabs ?? []).find((tab) => tab.active) ?? null;
}

/** @param {string[]} ids @param {string} from @param {string} anchor @param {"before"|"after"} side */
export function nativeDropIndex(ids, from, anchor, side) {
  if (from === anchor || !ids.includes(from)) {
    return null;
  }
  const index = ids.filter((id) => id !== from).indexOf(anchor);
  return index < 0 ? null : index + (side === "after" ? 2 : 1);
}
