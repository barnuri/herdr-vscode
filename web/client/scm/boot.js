// Builds the host and the Source Control vm, then mounts the view.
import { connectWsHost } from "../host-ws.js";
import { createVm } from "/shared/vm-scm-web.js";
import { mountScm } from "./dom.js";

const host = await connectWsHost(`ws://${location.host}/rpc`);
const repoResult = await host.exec("git", ["rev-parse", "--show-toplevel"]);
const repo = repoResult.stdout.trim();
const vm = createVm(host, { repo });
mountScm(/** @type {HTMLElement} */ (document.getElementById("scm")), vm, [
  { id: "refresh", title: "Refresh", icon: "⟳" },
  { id: "pull", title: "Pull", icon: "↓" },
  { id: "push", title: "Push", icon: "↑" },
], { indent: () => host.settings.get("explorer", "indent", 16) });
await vm.refresh();
