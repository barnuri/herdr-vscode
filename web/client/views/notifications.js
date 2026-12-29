// The toast stack for host notifications: bottom end corner, one toast per message, each announced
// by the live region in index.html and gone on its own after the core's deadline or on its close
// button. The queue itself is in /shared/web-notification-core.js.
import { addNotification, dismissNotification, visibleNotifications } from "/shared/web-notification-core.js";
import { icon } from "../icons.js";

const SWEEP_MS = 500;

/** @typedef {import("/shared/web-notification-core.js").Toast} Toast */

/**
 * @param {HTMLElement} container the live region from index.html
 * @returns {{ show: (note: any) => void, clear: () => void }}
 */
export function mountNotifications(container) {
  /** @type {Toast[]} */
  let list = [];
  let timer = 0;

  const stop = () => {
    if (timer) {
      clearInterval(timer);
      timer = 0;
    }
  };
  const sweep = () => {
    const visible = visibleNotifications(list, Date.now());
    if (visible.length !== list.length) {
      list = visible;
      draw();
    }
    if (!list.length) {
      stop();
    }
  };
  const dismiss = (id) => {
    list = dismissNotification(list, id);
    draw();
    if (!list.length) {
      stop();
    }
  };

  /** @param {Toast} entry */
  const toast = (entry) => {
    const node = document.createElement("div");
    node.className = `toast toast-${entry.level}`;
    node.setAttribute("role", "status");
    const text = document.createElement("div");
    text.className = "toast-text";
    if (entry.title) {
      const title = document.createElement("strong");
      title.className = "toast-title";
      title.textContent = entry.count > 1 ? `${entry.title} (${entry.count})` : entry.title;
      text.append(title);
    }
    if (entry.body) {
      const body = document.createElement("span");
      body.className = "toast-body";
      body.textContent = entry.body;
      text.append(body);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "toast-close";
    close.title = "Dismiss notification";
    close.setAttribute("aria-label", "Dismiss notification");
    close.append(icon("close", { size: 12 }));
    close.addEventListener("click", () => dismiss(entry.id));
    node.append(text, close);
    return node;
  };

  const draw = () => {
    container.replaceChildren(...list.map(toast));
  };

  return {
    show(note) {
      list = addNotification(list, note, Date.now());
      draw();
      timer ||= setInterval(sweep, SWEEP_MS);
    },
    clear() {
      list = [];
      draw();
      stop();
    },
  };
}
