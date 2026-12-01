import { browserProxyUrl, createBrowserViewModel, normalizeBrowserUrl } from "/shared/browser-core.js";

/** @param {{ container: HTMLElement, onTitle?: (title: string) => void }} context */
export function browserView({ container, onTitle = () => {} }) {
  const host = {
    open: async (url) => url,
    title: (url) => new URL(url).hostname,
  };
  const model = createBrowserViewModel(host);
  let navigation = [model.snapshot().url];
  let navigationIndex = 0;

  container.replaceChildren();
  container.className = "browser-view";
  const toolbar = document.createElement("div");
  toolbar.className = "browser-toolbar";
  const back = iconButton("←", "Go back", () => navigateHistory(-1));
  const forward = iconButton("→", "Go forward", () => navigateHistory(1));
  const reload = iconButton("↻", "Reload page", () => loadFrame(frame.src));
  const form = document.createElement("form");
  form.className = "browser-address";
  const address = document.createElement("input");
  address.type = "url";
  address.inputMode = "url";
  address.autocomplete = "url";
  address.spellcheck = false;
  address.autocapitalize = "none";
  address.setAttribute("aria-label", "Web address");
  address.placeholder = "Enter a web address";
  const open = document.createElement("button");
  open.type = "submit";
  open.textContent = "Open";
  form.append(address, open);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void navigate(address.value);
  });
  toolbar.append(back, forward, reload, form);

  const notice = document.createElement("div");
  notice.className = "browser-notice";
  notice.setAttribute("role", "status");
  const viewport = document.createElement("div");
  viewport.className = "browser-viewport";
  const frame = document.createElement("iframe");
  frame.title = "Browser";
  frame.sandbox = "allow-downloads allow-forms allow-modals allow-popups allow-scripts allow-same-origin";
  frame.addEventListener("load", () => {
    container.classList.remove("loading");
    notice.textContent = "";
  });
  viewport.append(frame);
  container.append(toolbar, notice, viewport);

  const updateControls = () => {
    const state = model.snapshot();
    address.value = state.url;
    back.disabled = navigationIndex <= 0;
    forward.disabled = navigationIndex >= navigation.length - 1;
    reload.disabled = !frame.src;
    container.classList.toggle("loading", state.busy);
  };

  const loadFrame = (src) => {
    container.classList.add("loading");
    notice.textContent = "Loading…";
    frame.src = src;
  };

  const navigate = async (input) => {
    const state = await model.navigate(input);
    if (state.error) {
      notice.textContent = state.error;
      return;
    }
    navigation = navigation.slice(0, navigationIndex + 1);
    navigation.push(state.url);
    navigationIndex = navigation.length - 1;
    onTitle(state.title);
    loadFrame(browserProxyUrl(state.url));
    updateControls();
  };

  const navigateHistory = (delta) => {
    const next = navigation[navigationIndex + delta];
    if (!next) {
      return;
    }
    navigationIndex += delta;
    void model.navigate(next).then(() => {
      loadFrame(browserProxyUrl(next));
      updateControls();
    });
  };

  window.addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow || event.data?.type !== "browser-nav") {
      return;
    }
    const next = normalizeBrowserUrl(String(event.data.url ?? ""), navigation[navigationIndex]);
    navigation = navigation.slice(0, navigationIndex + 1);
    if (navigation.at(-1) !== next) {
      navigation.push(next);
      navigationIndex = navigation.length - 1;
    }
    void model.navigate(next).then((state) => {
      address.value = state.url;
      onTitle(String(event.data.title || state.title));
      updateControls();
    });
  });

  loadFrame(browserProxyUrl(model.snapshot().url));
  updateControls();
  return true;
}

/** @param {string} text @param {string} label @param {() => void} action */
function iconButton(text, label, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "browser-icon-button";
  button.textContent = text;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", action);
  return button;
}
