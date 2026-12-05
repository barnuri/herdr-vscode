import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRichCopyPayload,
  imageDropMarkdown,
  imageExtensionForType,
  parseMarkdownRenderBlocks,
  pasteImagePlan,
  sanitizeImageName,
} from "../shared/clipboard-render-core.js";

test("builds rich copy payloads from UTF-16 selection offsets", () => {
  const source = "before 😀<& after";
  const start = source.indexOf("😀");
  const end = start + "😀<&".length;
  assert.deepEqual(buildRichCopyPayload({ text: source, start, end }), {
    text: "😀<&",
    html: "<pre>😀&lt;&amp;</pre>",
    plain: "😀<&",
  });
  assert.deepEqual(buildRichCopyPayload("plain <text>"), {
    text: "plain <text>",
    html: "<pre>plain &lt;text&gt;</pre>",
    plain: "plain <text>",
  });
});

test("clamps selections and keeps host-supplied HTML", () => {
  assert.deepEqual(buildRichCopyPayload({ text: "abc", start: -20, end: 99 }), {
    text: "abc",
    html: "<pre>abc</pre>",
    plain: "abc",
  });
  assert.deepEqual(buildRichCopyPayload({ text: "abc", start: 2, end: 1, html: "<strong>c</strong>" }), {
    text: "",
    html: "<strong>c</strong>",
    plain: "",
  });
});

test("maps allowed image MIME types and rejects unsafe types", () => {
  assert.equal(imageExtensionForType("IMAGE/JPEG; charset=binary"), "jpg");
  assert.equal(imageExtensionForType("image/svg+xml"), "svg");
  assert.equal(imageExtensionForType("text/html"), null);
  assert.equal(imageExtensionForType(undefined), null);
});

test("sanitizes image names without paths or control characters", () => {
  assert.equal(sanitizeImageName("../../Screen Shot 2026.png"), "Screen-Shot-2026");
  assert.equal(sanitizeImageName("C:\\temp\\..\\report.final.webp"), "report.final");
  assert.equal(sanitizeImageName("\u0000 / "), "image");
  assert.equal(sanitizeImageName("diagram diagram"), "diagram-diagram");
});

test("creates deterministic Markdown and target paths for pasted images", () => {
  assert.deepEqual(imageDropMarkdown({
    name: "../../Plot (final).png",
    type: "image/png; charset=binary",
    directory: "assets\\screenshots",
  }), {
    markdown: "![Plot-final](assets-screenshots/Plot-final.png)",
    targetPath: "assets-screenshots/Plot-final.png",
    name: "Plot-final.png",
    extension: "png",
    mediaType: "image/png",
  });
  assert.deepEqual(imageDropMarkdown({ suggestedName: "photo.jpeg", mimeType: "image/jpeg" }), {
    markdown: "![photo](images/photo.jpg)",
    targetPath: "images/photo.jpg",
    name: "photo.jpg",
    extension: "jpg",
    mediaType: "image/jpeg",
  });
  assert.equal(imageDropMarkdown({ name: "payload.svg", type: "image/svg+xml<script>" }), null);
});

test("parses fenced mermaid and math blocks into renderer descriptors", () => {
  const markdown = "# Before\r\n\r\n```mermaid\r\ngraph TD\r\n  A-->B\r\n```\r\nafter\r\n~~~math\r\nx^2 + y^2\r\n~~~\r\n";
  const parsed = parseMarkdownRenderBlocks(markdown);
  assert.equal(parsed.text, markdown);
  assert.deepEqual(parsed.descriptors.map(({ type, source }) => ({ type, source })), [
    { type: "mermaid", source: "graph TD\n  A-->B\n" },
    { type: "math", source: "x^2 + y^2\n" },
  ]);
  assert.equal(parsed.descriptors[0].start, markdown.indexOf("```mermaid"));
  assert.equal(markdown.slice(parsed.descriptors[0].start, parsed.descriptors[0].end), "```mermaid\r\ngraph TD\r\n  A-->B\r\n```\r\n");
});

test("leaves ordinary and unsupported fenced Markdown unchanged", () => {
  const markdown = "Text with `inline` and ~~formatting~~.\n\n```js\nconst x = 1;\n```\n\n```mermaid title\nignored\n```\n";
  assert.deepEqual(parseMarkdownRenderBlocks(markdown), { text: markdown, descriptors: [] });
});

test("pasted image is saved next to the Markdown file and linked by name", () => {
  const now = new Date("2026-12-05T10:11:12.345Z");
  assert.deepEqual(pasteImagePlan("docs/notes/readme.md", now), {
    rel: "docs/notes/image-20261205101112345.png",
    name: "image-20261205101112345.png",
    markdown: "![image-20261205101112345](image-20261205101112345.png)",
  });
  assert.equal(pasteImagePlan("README.md", now).rel, "image-20261205101112345.png");
});
