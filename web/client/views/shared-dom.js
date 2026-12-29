// After this long the loader is not just slow: the view says so and offers a Retry, so a hung request
// never leaves the screen looking like an empty one (frontend-guidelines, "every loader has a deadline").
export const SLOW_MS = 8000;

export function button(label, action, options = {}) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.title = options.title ?? label;
  if (options.className) element.className = options.className;
  element.disabled = Boolean(options.disabled);
  element.addEventListener("click", (event) => {
    event.stopPropagation();
    void action();
  });
  return element;
}

export function text(tag, value, className = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = String(value ?? "");
  return element;
}

/** Rows with the height of the list while its first fetch runs, announced as a status for a screen reader. */
export function skeletonRows(count, label) {
  const wrap = document.createElement("div");
  wrap.className = "skeleton-list";
  wrap.setAttribute("role", "status");
  wrap.setAttribute("aria-label", label);
  for (let index = 0; index < count; index++) {
    const row = document.createElement("div");
    row.className = "skeleton-row";
    for (const width of ["30%", "90%", "60%"]) {
      const bar = document.createElement("span");
      bar.className = "skeleton-bar";
      bar.style.width = width;
      row.append(bar);
    }
    wrap.append(row);
  }
  return wrap;
}

/** The note a slow first fetch earns: what is happening, and a Retry that replaces it. */
export function slowNote(retry) {
  const note = document.createElement("div");
  note.className = "view-empty slow-note";
  note.append(text("span", "Still loading. The server is slow or busy."), button("Retry", async () => {
    note.remove();
    await retry();
  }, { className: "slow-retry" }));
  return note;
}

/** Shows the slow note under a skeleton after SLOW_MS, unless the view has moved on by then. */
export function noteWhenSlow(skeleton, retry) {
  setTimeout(() => {
    if (skeleton.isConnected) {
      skeleton.after(slowNote(retry));
    }
  }, SLOW_MS);
}

export function mountView(root, vm, render) {
  const draw = () => render(root, vm);
  const unsubscribe = vm.subscribe(draw);
  draw();
  void vm.refresh();
  return unsubscribe;
}
