import { createVm } from "/shared/vm-scm-web.js";
import { mountScm } from "../scm/dom.js";

export default {
  async mount(root, { host, repo }) {
    const vm = createVm(host, { repo });
    const unmount = mountScm(root, vm, [
      { id: "refresh", title: "Refresh", icon: "⟳" },
      { id: "pull", title: "Pull", icon: "↓" },
      { id: "push", title: "Push", icon: "↑" },
    ]);
    await vm.refresh();
    return unmount;
  },
};
