// The in-app dialog: a decision (confirm) or one line of text (prompt). The browser's own confirm and
// prompt are not used — they cannot be themed, cannot name the target in the app's words and cannot be
// reached by tooling. A native <dialog> opened with showModal() gives the focus trap, Escape and the
// focus return to the trigger; the look comes from the theme tokens in shell.css.

let open = null;
let sequence = 0;

/**
 * @param {{ kind?: "confirm" | "prompt", title: string, message?: string, label?: string,
 *   value?: string, placeholder?: string, confirmLabel?: string, cancelLabel?: string,
 *   danger?: boolean }} options
 * @returns {Promise<true | string | null>} true for a confirm, the typed text for a prompt, null for cancel
 */
function openDialog({ kind = "confirm", title, message = "", label = "", value = "", placeholder = "", confirmLabel = "OK", cancelLabel = "Cancel", danger = false }) {
  open?.(null);
  return new Promise((resolve) => {
    const trigger = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "app-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    const titleId = `app-dialog-title-${++sequence}`;
    dialog.setAttribute("aria-labelledby", titleId);

    const body = document.createElement("div");
    body.className = "app-dialog-body";
    const heading = document.createElement("h2");
    heading.className = "app-dialog-title";
    heading.id = titleId;
    heading.textContent = title;
    body.append(heading);
    if (message) {
      const copy = document.createElement("p");
      copy.className = "app-dialog-message";
      copy.textContent = message;
      body.append(copy);
    }
    let input = null;
    if (kind === "prompt") {
      const field = document.createElement("label");
      field.className = "app-dialog-field";
      const caption = document.createElement("span");
      caption.textContent = label || title;
      input = document.createElement("input");
      input.type = "text";
      input.value = value;
      input.placeholder = placeholder;
      input.autocomplete = "off";
      input.spellcheck = false;
      field.append(caption, input);
      body.append(field);
    }

    const actions = document.createElement("div");
    actions.className = "app-dialog-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "app-dialog-cancel";
    cancel.textContent = cancelLabel;
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = `app-dialog-confirm${danger ? " app-dialog-danger" : ""}`;
    confirm.textContent = confirmLabel;
    actions.append(cancel, confirm);
    dialog.append(body, actions);

    const settle = (answer) => {
      if (!dialog.isConnected) {
        return;
      }
      open = null;
      dialog.close();
      dialog.remove();
      resolve(answer);
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus();
      }
    };
    open = settle;

    cancel.addEventListener("click", () => settle(null));
    confirm.addEventListener("click", () => settle(input ? input.value : true));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      settle(null);
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        settle(null);
      }
    });
    input?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        settle(input.value);
      }
    });

    document.body.append(dialog);
    dialog.showModal();
    if (input) {
      input.focus();
      input.select();
    } else {
      // A dangerous action starts on Cancel, so Enter does not delete anything by accident.
      (danger ? cancel : confirm).focus();
    }
  });
}

/**
 * @param {{ title: string, message?: string, confirmLabel?: string, cancelLabel?: string, danger?: boolean }} options
 * @returns {Promise<boolean>}
 */
export async function confirmDialog(options) {
  return (await openDialog({ ...options, kind: "confirm" })) === true;
}

/**
 * @param {{ title: string, message?: string, label?: string, value?: string, placeholder?: string, confirmLabel?: string }} options
 * @returns {Promise<string | null>} the text, or null when the user cancels
 */
export async function promptDialog(options) {
  const answer = await openDialog({ ...options, kind: "prompt" });
  return typeof answer === "string" ? answer : null;
}
