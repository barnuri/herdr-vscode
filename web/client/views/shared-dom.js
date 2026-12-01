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

export function mountView(root, vm, render) {
  const draw = () => render(root, vm);
  const unsubscribe = vm.subscribe(draw);
  draw();
  void vm.refresh();
  return unsubscribe;
}
