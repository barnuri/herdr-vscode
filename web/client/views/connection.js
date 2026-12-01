export const id = "connection";
export const title = "Connection";
export const icon = "↻";

export function mountConnection(root, context) {
  const draw = (state) => {
    if (!state || state.state === "connected") {
      root.replaceChildren();
      root.hidden = true;
      return;
    }
    root.hidden = false;
    const banner = document.createElement("div");
    banner.className = "connection-banner";
    banner.setAttribute("role", "status");
    banner.append(document.createTextNode(state.state === "retrying" ? `Reconnecting (attempt ${state.attempt})…` : "Connection lost. "));
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Reconnect";
    retry.onclick = () => context.reconnectHost();
    banner.append(retry);
    root.replaceChildren(banner);
  };
  const unsubscribe = context.subscribeConnection(draw);
  return unsubscribe;
}

export default { id, title, icon, mount: mountConnection };
