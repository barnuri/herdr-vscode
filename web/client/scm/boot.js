// Builds the host and the Source Control vm, then mounts the view.
// The two imports below point at web/interim/ stand-ins until the w0-scm (shared/vm/scm.js) and
// w1-server (web/client/host-ws.js) branches are merged; then switch them to the real modules.
import { createHttpHost, rpc } from "../../interim/host-http.js";
import { createVm } from "../../interim/vm-scm.js";
import { mountScm } from "./dom.js";

const { repo } = await rpc("config");
const vm = createVm(/** @type {any} */ (createHttpHost()), { repo });
mountScm(/** @type {HTMLElement} */ (document.getElementById("scm")), vm, [
  { id: "refresh", title: "Refresh", icon: "⟳" },
  { id: "pull", title: "Pull", icon: "↓" },
  { id: "push", title: "Push", icon: "↑" },
]);
await vm.refresh();
