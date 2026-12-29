import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  NOTIFICATION_MAX,
  NOTIFICATION_TTL_MS,
  addNotification,
  dismissNotification,
  notificationLevel,
  notificationText,
  visibleNotifications,
} from "../shared/web-notification-core.js";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");

test("a notification shows its title and body, and defaults to the info level", () => {
  assert.equal(notificationText({ title: "Not created", body: "A file exists." }), "Not created: A file exists.");
  assert.equal(notificationText({ title: "File saved" }), "File saved");
  assert.equal(notificationText({ body: "Only a body" }), "Only a body");
  assert.equal(notificationText({}), "");
  assert.equal(notificationLevel({}), "info");
  assert.equal(notificationLevel({ level: "error" }), "error");
  assert.equal(notificationLevel({ level: "loud" }), "info");
});

test("an empty note is dropped and a real one expires after the ttl", () => {
  assert.deepEqual(addNotification([], {}, 0), []);
  assert.deepEqual(addNotification([], { title: "" }, 0), []);
  const [entry] = addNotification([], { title: "File saved", body: "a.js" }, 1000);
  assert.equal(entry.level, "info");
  assert.equal(entry.expiresAt, 1000 + NOTIFICATION_TTL_MS);
  assert.deepEqual(visibleNotifications([entry], 1000 + NOTIFICATION_TTL_MS - 1), [entry]);
  assert.deepEqual(visibleNotifications([entry], 1000 + NOTIFICATION_TTL_MS), []);
});

test("the same message again counts up instead of stacking a duplicate", () => {
  let list = addNotification([], { title: "Path copied", body: "/repo" }, 0);
  list = addNotification(list, { title: "Path copied", body: "/repo" }, 500);
  assert.equal(list.length, 1);
  assert.equal(list[0].count, 2);
  assert.equal(list[0].expiresAt, 500 + NOTIFICATION_TTL_MS);
});

test(`the stack keeps the last ${NOTIFICATION_MAX} notifications`, () => {
  let list = [];
  for (let index = 0; index < NOTIFICATION_MAX + 3; index++) {
    list = addNotification(list, { title: `note ${index}` }, index);
  }
  assert.equal(list.length, NOTIFICATION_MAX);
  assert.equal(list.at(-1).title, `note ${NOTIFICATION_MAX + 2}`);
  assert.equal(list[0].title, "note 3");
});

test("dismissing a notification removes only that one", () => {
  let list = addNotification(addNotification([], { title: "a" }, 0), { title: "b" }, 0);
  list = dismissNotification(list, list[0].id);
  assert.deepEqual(list.map((entry) => entry.title), ["b"]);
  assert.deepEqual(dismissNotification(list, "missing"), list);
});

test("the shell renders host notifications in a live-region toast stack", () => {
  const html = read("web/client/index.html");
  const region = /<div id="notifications"[^>]*>/u.exec(html)?.[0] ?? "";
  assert.match(region, /aria-live="polite"/u, "the toast stack is a polite live region");
  const shell = read("web/client/shell.js");
  assert.match(shell, /mountNotifications\(/u, "the shell mounts the toast host");
  assert.doesNotMatch(shell, /console\.log\(note\)/u, "a notification is no longer dropped into the console");
  const view = read("web/client/views/notifications.js");
  assert.match(view, /role", "status"|role="status"|setAttribute\("role", "status"\)/u, "each toast is announced");
  assert.match(view, /aria-label", "Dismiss notification"/u, "the close button has an accessible name");
});
