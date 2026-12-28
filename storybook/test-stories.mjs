import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { LAYOUT_THEME } from '../shared/web-theme-core.js';

const { entries } = JSON.parse(await readFile('storybook-static/index.json', 'utf8'));
const stories = Object.keys(entries).filter(id => entries[id].type === 'story');
assert.ok(stories.length, 'Storybook did not index any stories.');
const screenshots = '../.playwright-cli/screenshots';
await mkdir(screenshots, { recursive: true });
const server = await preview({ build: { outDir: 'storybook-static' }, preview: { host: '127.0.0.1', port: 0 } });
const origin = new URL(server.resolvedUrls.local[0]).origin;
const failures = [];
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: false });
  const page = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.on('pageerror', error => failures.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') { failures.push(message.text()); }
  });
  page.on('response', response => {
    if (response.status() >= 400) { failures.push(`${response.status()} ${new URL(response.url()).pathname}`); }
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) { return route.continue(); }
    failures.push(`Unexpected request to ${url.origin}`);
    return route.abort();
  });
  await page.routeWebSocket('**/*', socket => {
    failures.push('Unexpected WebSocket');
    return socket.close();
  });
  for (const theme of Object.keys(LAYOUT_THEME)) {
    for (const id of stories) {
      await checkStory(page, id, theme);
    }
  }
  assert.deepEqual(failures, []);
  console.log(`${stories.length} stories passed in both themes at four widths.`);
} finally {
  await browser?.close();
  await server.close();
}

async function checkStory(page, id, theme) {
  await page.goto(`${origin}/iframe.html?viewMode=story&id=${id}&globals=theme:${theme}`);
  const result = await page.waitForFunction(() => Reflect.get(window, '__STORYBOOK_ADDONS_CHANNEL__')?.last('storyFinished')?.[0], null, { timeout: 8000 });
  const status = await result.evaluate(event => event.status);
  assert.equal(status, 'success', `${id}: ${failures.join('\n')}`);
  assert.equal(await page.locator('html').getAttribute('data-theme'), LAYOUT_THEME[theme], id);
  assert.ok((await page.locator('#storybook-root').innerText()).trim(), id);
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const overflow = await page.locator('#storybook-root').evaluate(root => root.scrollWidth - root.clientWidth);
    assert.ok(overflow <= 1, `${id} at ${width}px overflows by ${overflow}px`);
    if (id === 'web-source-control--tree' && [390, 1440].includes(width)) {
      await page.screenshot({ path: `${screenshots}/${id}-${theme}-${width}.png`, animations: 'disabled' });
    }
  }
}
