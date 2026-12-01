import { browserView } from "./browser.js";

export const viewRegistry = new Map([
  ["browser", browserView],
]);

export const renderView = (name, context) => viewRegistry.get(name)?.(context) ?? null;
