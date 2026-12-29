// In-app confirm and prompt dialogs. Native window.confirm / window.prompt are forbidden: they block
// the page, ignore the theme, and cannot be styled or tested. A dialog traps focus, closes on Escape
// and returns focus to the element that opened it.

let current = null;
let nextId = 0;

const FOCUSABLE = "button, input, select, textarea, a[href], [tabindex]:not([tabindex=\"-1\"])";

function focusable(panel) {
  return [...panel.querySelectorAll(FOCUSABLE)].filter((node) => !node.disabled && node.getClientRects().length > 0);
}

/**
 * @param {{
 *   title: string,
 *   message?: string,
 *   label?: string,
 *   value?: string,
 *   confirmLabel?: string,
 *   cancelLabel?: string,
 *   danger?: boolean,
 *   prompt?: boolean,
 * }} spec
 * @returns {Promise<boolean | string | null>}
 */
function open(spec) {
  if (typeof document === "undefined") {
    return Promise.resolve(spec.prompt ? null : false);
  }
  current?.cancel();
  const restore = document.activeElement;
  const id = `dialog-${++nextId}`;
  const overlay = document.createElement("div");
  overlay.className = "dialog-overlay";
  const panel = document.createElement("div");
  panel.className = "dialog";
  panel.setAttribute("role", spec.prompt ? "dialog" : "alertdialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", `${id}-title`);
  if (spec.message) {
    panel.setAttribute("aria-describedby", `${id}-message`);
  }
  const title = document.createElement("h2");
  title.className = "dialog-title";
  title.id = `${id}-title`;
  title.textContent = spec.title;
  panel.append(title);

  if (spec.message) {
    const message = document.createElement("p");
    message.className = "dialog-message";
    message.id = `${id}-message`;
    message.textContent = spec.message;
    panel.append(message);
  }

  let input = null;
  let form = null;
  if (spec.prompt) {
    form = document.createElement("form");
    form.className = "dialog-form";
    form.noValidate = true;
    const label = document.createElement("label");
    label.className = "dialog-label";
    label.htmlFor = `${id}-input`;
    label.textContent = spec.label ?? "Value";
    input = document.createElement("input");
    input.className = "dialog-input";
    input.id = `${id}-input`;
    input.type = "text";
    input.autocomplete = "off";
    input.value = spec.value ?? "";
    form.append(label, input);
    panel.append(form);
  }

  const actions = document.createElement("div");
  actions.className = "dialog-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "dialog-cancel";
  cancel.textContent = spec.cancelLabel ?? "Cancel";
  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.className = spec.danger ? "dialog-confirm dialog-danger" : "dialog-confirm";
  confirm.textContent = spec.confirmLabel ?? "OK";
  actions.append(cancel, confirm);
  panel.append(actions);
  overlay.append(panel);
  document.body.append(overlay);

  return new Promise((resolve) => {
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      overlay.remove();
      if (current?.overlay === overlay) current = null;
      if (restore instanceof HTMLElement && restore.isConnected) {
        restore.focus({ preventScroll: true });
      }
      resolve(result);
    };
    current = { overlay, cancel: () => finish(spec.prompt ? null : false) };
    const accept = () => finish(spec.prompt ? input.value : true);
    cancel.addEventListener("click", () => finish(spec.prompt ? null : false));
    confirm.addEventListener("click", accept);
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      accept();
    });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(spec.prompt ? null : false);
        return;
      }
      if (event.key !== "Tab") return;
      const nodes = focusable(panel);
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
    // A destructive answer starts on Cancel; a prompt starts in its field.
    const initial = spec.danger ? cancel : input ?? confirm;
    (initial ?? confirm).focus({ preventScroll: true });
    if (input) input.select();
  });
}

/**
 * Ask to continue. Resolves false on Cancel, Escape or a backdrop-free dismissal.
 * @param {{ title: string, message?: string, confirmLabel?: string, cancelLabel?: string, danger?: boolean }} spec
 * @returns {Promise<boolean>}
 */
export function confirmAction(spec) {
  return open({ ...spec, prompt: false }).then((value) => value === true);
}

/**
 * Ask for one line of text. Resolves null on Cancel or Escape.
 * @param {{ title: string, label?: string, value?: string, confirmLabel?: string, cancelLabel?: string }} spec
 * @returns {Promise<string | null>}
 */
export function promptAction(spec) {
  return open({ ...spec, prompt: true }).then((value) => (typeof value === "string" ? value : null));
}
