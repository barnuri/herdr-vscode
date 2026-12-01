import { emptyKeyState, press, TERMINAL_KEYS } from "/shared/web-keys-core.js";
import { icon as svgIcon } from "../icons.js";

export const id = "keyboard";
export const title = "Terminal Keys";
export const icon = "⌨";

const ARROW_KEYS = new Set(["up", "down", "left", "right"]);
const KEY_ICONS = { up: "key-up", down: "key-down", left: "key-left", right: "key-right", esc: "key-escape", ctrl: "key-control", tab: "key-tab" };

export function mountKeyboard(root, context) {
  let keyState = emptyKeyState();
  let repeatTimer = 0;
  let repeatInterval = 0;
  const stopRepeat = () => {
    clearTimeout(repeatTimer);
    clearInterval(repeatInterval);
    repeatTimer = 0;
    repeatInterval = 0;
  };
  const send = (key) => {
    if (!context.activeTerminal) return;
    const result = press(keyState, key);
    keyState = result.state;
    root.classList.toggle("ctrl-active", keyState.ctrl);
    if (result.send.length) {
      void context.sendTerminalInput(result.send);
    }
  };
  const bar = document.createElement("div");
  bar.className = "terminal-keybar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Terminal keys");
  for (const key of TERMINAL_KEYS) {
    const button = document.createElement("button");
    button.type = "button";
    button.title = key.label;
    button.setAttribute("aria-label", key.label);
    const keyIcon = KEY_ICONS[key.id];
    if (keyIcon) {
      button.append(svgIcon(keyIcon));
    } else {
      button.textContent = key.label;
    }
    button.className = key.id === "ctrl" ? "terminal-key modifier" : "terminal-key";
    button.dataset.key = key.id;
    button.addEventListener("click", () => send(key.id));
    if (ARROW_KEYS.has(key.id)) {
      button.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "mouse") return;
        stopRepeat();
        repeatTimer = window.setTimeout(() => { repeatInterval = window.setInterval(() => send(key.id), 60); }, 400);
      });
      button.addEventListener("pointerup", stopRepeat);
      button.addEventListener("pointercancel", stopRepeat);
      button.addEventListener("pointerleave", stopRepeat);
    }
    bar.append(button);
  }
  const paste = document.createElement("button");
  paste.type = "button";
  paste.className = "terminal-key";
  paste.append(svgIcon("key-paste"));
  paste.title = "Paste";
  paste.setAttribute("aria-label", "Paste");
  paste.onclick = async () => {
    const text = await navigator.clipboard?.readText().catch(() => "");
    if (text) void context.sendTerminalInput([{ type: "send", text }]);
  };
  bar.append(paste);

  const upload = document.createElement("input");
  upload.type = "file";
  upload.accept = "image/png,image/jpeg,image/webp,image/gif";
  upload.hidden = true;
  upload.className = "terminal-upload-input";
  const photo = document.createElement("button");
  photo.type = "button";
  photo.className = "terminal-key";
  photo.append(svgIcon("key-photo"));
  photo.title = "Photo";
  photo.setAttribute("aria-label", "Photo");
  photo.onclick = () => upload.click();
  bar.append(photo, upload);

  const cameraInput = document.createElement("input");
  cameraInput.type = "file";
  cameraInput.accept = "image/*";
  cameraInput.capture = "environment";
  cameraInput.hidden = true;
  cameraInput.className = "terminal-upload-input";
  const camera = document.createElement("button");
  camera.type = "button";
  camera.className = "terminal-key";
  camera.append(svgIcon("key-camera"));
  camera.title = "Camera";
  camera.setAttribute("aria-label", "Camera");
  camera.onclick = () => cameraInput.click();
  bar.append(camera, cameraInput);

  const readUpload = async (file) => {
    if (!file || !context.activeTerminal) return;
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
      reader.onerror = () => reject(reader.error ?? new Error("Could not read image"));
      reader.readAsDataURL(file);
    });
    const result = await context.putTerminalFile({ address: context.activeTerminal, name: file.name, mime: file.type, base64 });
    if (result.path) void context.sendTerminalInput([{ type: "send", text: result.path }]);
  };
  upload.onchange = () => void readUpload(upload.files?.[0]).finally(() => { upload.value = ""; });
  cameraInput.onchange = () => void readUpload(cameraInput.files?.[0]).finally(() => { cameraInput.value = ""; });
  root.replaceChildren(bar);
  return () => { stopRepeat(); root.replaceChildren(); };
}

export default { id, title, icon, mount: mountKeyboard };
