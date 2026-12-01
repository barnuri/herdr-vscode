/** @param {any} host */
export function editorGroupsCapability(host) {
  const groups = host?.editorGroups;
  return typeof groups?.read === "function" && typeof groups?.close === "function" && typeof groups?.resize === "function" && typeof groups?.layout === "function"
    ? { read: groups.read.bind(groups), close: groups.close.bind(groups), resize: groups.resize.bind(groups), layout: groups.layout.bind(groups), apply: groups.layout.bind(groups) }
    : null;
}
