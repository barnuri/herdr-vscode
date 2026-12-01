import { ICON_SAMPLES } from "/shared/web-mods-core.js";
import { iconFor } from "/shared/icons-core.js";

export default async function renderIcons(context) {
  const grid = context.el("div", "icons-grid");
  const table = JSON.parse((await context.host.fs.read("/mods/herdr-vscode-icons/icons.json")) ?? "null");
  if (!table) {
    context.mount(context.el("p", "view-copy", "Icon table is unavailable."));
    return;
  }
  for (const [name, dir] of ICON_SAMPLES) {
    const card = context.el("div", "icon-sample");
    const image = document.createElement("img");
    image.alt = "";
    image.src = `/${iconFor(table, name, { dir })}`;
    card.append(image, context.el("span", "icon-name", name));
    grid.append(card);
  }
  context.mount(grid);
}
