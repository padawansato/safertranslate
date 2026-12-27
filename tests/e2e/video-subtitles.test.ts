/**
 * E2E test for translated video subtitles (PAD-411).
 *
 * Runs the built extension against tests/fixtures/x-video/, a page that
 * reproduces how x.com delivers captions (see the comment in its index.html).
 * It needs no phone, no Mac and no network: the `test-stub` provider
 * translates "Hello" to "こんにちは" and marks unknown text with "[stub]".
 *
 * Proves the whole chain: Resource Timing discovery -> master playlist ->
 * subtitle rendition -> WebVTT -> translation -> overlay on the video,
 * and that the second trigger turns it off again.
 *
 * Set PW_CHROMIUM_PATH to use a Chromium other than Playwright's own.
 */

import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const extensionPath = resolve(__dirname, '../../dist');
const FIXTURE_URL = 'http://localhost:3333/x-video/index.html';
const SUBTITLE = '.safertranslate-subtitle';

let context: BrowserContext;

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext('', {
    headless: false,
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
    ],
  });

  let worker = context.serviceWorkers().find((w) => w.url().includes('chrome-extension://'));
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 10000 });
  }
  const extensionId = worker.url().split('/')[2]!;

  const helper = await context.newPage();
  await helper.goto(`chrome-extension://${extensionId}/src/popup/index.html`);
  await helper.evaluate(async () => {
    await chrome.storage.local.set({ settings: { provider: 'test-stub' } });
  });
  await helper.close();
});

test.afterAll(async () => {
  await context?.close();
});

/** Same effect as pressing the popup's translate button (see e2e-hooks.ts). */
async function toggleTranslation(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.postMessage({ type: 'SAFERTRANSLATE_TEST_TRIGGER' }, '*');
  });
}

test('shows translated subtitles over an X-style video and turns off again', async () => {
  const page = await context.newPage();
  await page.goto(FIXTURE_URL);
  await page.waitForLoadState('load');

  // Precondition taken from the real-device observation.
  const video = await page.evaluate(() => {
    const v = document.querySelector('video')!;
    return { src: v.currentSrc, tracks: v.textTracks.length };
  });
  expect(video).toEqual({ src: '', tracks: 0 });

  await toggleTranslation(page);

  const subtitle = page.locator(SUBTITLE);
  await expect(subtitle).toBeVisible({ timeout: 10000 });
  await expect(subtitle).toHaveText('こんにちは', { timeout: 10000 });

  // The overlay sits inside the video's box, in its lower part.
  const overlayBox = (await subtitle.boundingBox())!;
  const videoBox = (await page.locator('video').boundingBox())!;
  expect(overlayBox.x).toBeGreaterThanOrEqual(videoBox.x);
  expect(overlayBox.x + overlayBox.width).toBeLessThanOrEqual(videoBox.x + videoBox.width + 1);
  expect(overlayBox.y).toBeGreaterThan(videoBox.y + videoBox.height / 2);
  expect(overlayBox.y + overlayBox.height).toBeLessThanOrEqual(videoBox.y + videoBox.height);

  await toggleTranslation(page);
  await expect(subtitle).toHaveCount(0);

  await page.close();
});
