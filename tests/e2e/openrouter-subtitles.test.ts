/**
 * E2E test for the OpenRouter provider on video subtitles.
 *
 * Same X-style fixture as video-subtitles.test.ts, but translated through the
 * real path: content script -> background service worker -> fetch to
 * openrouter.ai. The request is answered by Playwright, so no network, no
 * account and no money are involved, and the key below is not a real one.
 *
 * Proves that the key is sent from the service worker only (the page never
 * talks to openrouter.ai) and that the reply ends up on the video.
 *
 * Needs PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1 so Playwright can see
 * service-worker requests; the test skips itself without it.
 * Set PW_CHROMIUM_PATH to use a Chromium other than Playwright's own.
 */

import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const extensionPath = resolve(__dirname, '../../dist');
// The query flag makes the content script start translating by itself once
// the page has loaded (see e2e-hooks.ts), so there is no race with injection.
// No "index.html" in the path: the fixture server redirects that to a clean
// URL and drops the query string on the way.
const FIXTURE_URL = 'http://localhost:3333/x-video/?safertranslate_test=1';
const FAKE_KEY = 'sk-or-e2e-not-a-real-key';

interface SeenRequest {
  authorization: string | undefined;
  model: string;
  texts: string[];
  fromServiceWorker: boolean;
}

let context: BrowserContext;
const seen: SeenRequest[] = [];

test.skip(
  process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS !== '1',
  'needs PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1',
);

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext('', {
    headless: false,
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
    ],
  });

  await context.route('https://openrouter.ai/**', async (route) => {
    const request = route.request();
    const body = request.postDataJSON() as { model: string; messages: { content: string }[] };
    const texts = JSON.parse(body.messages[1]?.content ?? '[]') as string[];
    seen.push({
      authorization: (await request.headerValue('authorization')) ?? undefined,
      model: body.model,
      texts,
      fromServiceWorker: request.serviceWorker() !== null,
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        choices: [{ message: { role: 'assistant', content: JSON.stringify(texts.map((t) => `訳:${t}`)) } }],
      }),
    });
  });

  let worker = context.serviceWorkers().find((w) => w.url().includes('chrome-extension://'));
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 10000 });
  }
  const extensionId = worker.url().split('/')[2]!;

  const helper = await context.newPage();
  await helper.goto(`chrome-extension://${extensionId}/src/popup/index.html`);
  await helper.evaluate(async (apiKey) => {
    await chrome.storage.local.set({
      settings: { provider: 'openrouter' },
      openrouter: { apiKey, model: 'e2e/model' },
      // Page-started translation is refused for paid providers without this.
      e2eAllowPaidProvider: true,
    });
  }, FAKE_KEY);
  await helper.close();
});

test.afterAll(async () => {
  await context?.close();
});

test('translates subtitles through the background relay', async () => {
  const page = await context.newPage();
  const pageRequests: string[] = [];
  page.on('request', (request) => {
    if (request.serviceWorker() === null) pageRequests.push(request.url());
  });

  await page.goto(FIXTURE_URL);

  await expect(page.locator('.safertranslate-subtitle')).toHaveText('訳:Hello', { timeout: 10000 });

  const subtitleRequests = seen.filter((r) => r.texts.includes('Hello'));
  expect(subtitleRequests).toHaveLength(1);
  expect(subtitleRequests[0]).toMatchObject({
    authorization: `Bearer ${FAKE_KEY}`,
    model: 'e2e/model',
    fromServiceWorker: true,
  });
  // The page itself never contacted OpenRouter, and cannot read the key.
  expect(pageRequests.filter((url) => url.includes('openrouter.ai'))).toEqual([]);
  const leaked = await page.evaluate((key) => document.documentElement.outerHTML.includes(key), FAKE_KEY);
  expect(leaked).toBe(false);

  await page.close();
});
