// Stands in for `gpui-kit` so shared modules that build elements load in node tests.
export const div = () => {
  throw new Error("gpui-kit is not available in node tests");
};
