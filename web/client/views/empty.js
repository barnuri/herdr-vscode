import { EMPTY_SHORTCUTS } from "/shared/web-mods-core.js";

export default function renderEmpty(context) {
  const list = context.el("div", "empty-shortcuts");
  for (const shortcut of EMPTY_SHORTCUTS) {
    const button = context.el("button", "empty-shortcut");
    button.type = "button";
    button.title = `${shortcut.label}: ${shortcut.keys}`;
    button.append(context.el("span", "empty-label", shortcut.label), context.el("kbd", "", shortcut.keys));
    button.onclick = () => context.command(shortcut.action);
    list.append(button);
  }
  context.mount(list);
}
