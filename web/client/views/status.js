import { READ, parseStatus } from "/shared/git-core.js";
import { changesLabel, statusModel } from "/shared/web-mods-core.js";
import { icon } from "../icons.js";

const STATUS_ARGS = ["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=all"];

// Branch and change count from the web server's git RPC. Null when git fails.
async function liveRepo(host, root) {
  const result = await host.exec("git", [...READ, ...STATUS_ARGS], { cwd: root });
  if (result.code !== 0) {
    return null;
  }
  const status = parseStatus(result.stdout);
  return { branch: status.detached ? null : status.branch, ahead: status.ahead, behind: status.behind, changed: status.files.length };
}

export default function renderStatus(context) {
  const paint = (live) => {
    const model = statusModel(context.host, live);
    const bar = context.el("div", "web-status");
    const items = [
      ["folder", model.folder], ["branch", model.branch],
      ["sync", `${model.ahead ? `↑${model.ahead} ` : ""}${model.behind ? `↓${model.behind}` : ""}`.trim()],
      ["changes", changesLabel(model.changed)],
    ].filter(([, value]) => value);
    const itemIcons = { folder: "folder", branch: "branch", sync: "sync", changes: "git-history" };
    for (const [kind, value] of items) {
      const item = context.el("span", `status-item ${kind}`);
      item.append(icon(itemIcons[kind], { size: 14 }), document.createTextNode(String(value)));
      bar.append(item);
    }
    if (context.status) {
      bar.append(context.el("span", "status-item error", context.status));
    }
    const problems = context.el("button", "status-action problems");
    problems.append(
      icon("x", { size: 14, className: "icon problem-error" }),
      document.createTextNode(String(model.errors)),
      icon("problems", { size: 14, className: "icon problem-warning" }),
      document.createTextNode(String(model.warnings)),
    );
    problems.title = `${model.errors} errors, ${model.warnings} warnings`;
    problems.addEventListener("click", () => context.showPanel("problems"));
    const ports = context.el("button", "status-action");
    ports.append(icon("plug", { size: 14 }), document.createTextNode(String(model.ports)));
    ports.title = `${model.ports} listening ports`;
    ports.addEventListener("click", () => context.showPanel("ports"));
    bar.append(problems, ports);
    context.mount(bar);
  };
  paint(null);
  if (context.root) {
    void liveRepo(context.host, context.root).then((live) => { if (live) { paint(live); } }, () => {});
  }
}
