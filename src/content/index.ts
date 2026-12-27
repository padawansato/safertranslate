/**
 * Content Script - Entry point
 * Injected into web pages to handle translation
 */

import type {
  ExtensionMessage,
  TranslationStartedMessage,
  TranslationStartFailedMessage,
  TranslationProgressMessage,
  TranslationCompleteMessage,
  TranslationFailedMessage,
} from '@/services/types';
import { translate } from '@/services/translator';
import { extractTranslatableElements } from './textExtractor';
import { injectTranslation, removeAllTranslations, hasTranslations } from './domInjector';
import { runtime } from '@/lib/browser';
import { runOnceInContentScript } from '@/lib/singletonContentScript';
import { setupE2EHooks } from './e2e-hooks';
import { pageTriggerAllowed, sessionMayTranslate, type TranslationSession } from './pageTriggerGuard';
import { startVideoSubtitles, stopVideoSubtitles, isVideoSubtitlesActive } from './video';
import './styles.css';

const BATCH_SIZE = 5;
const BATCH_DELAY_MS = 200;

type SendResponseFn = (response: ExtensionMessage) => void;

/** The session now running, if any (see pageTriggerGuard.ts). */
let currentSession: TranslationSession | undefined;

/** Stop the current run and take everything it put on the page back off. */
function turnOff(): void {
  if (currentSession) currentSession.cancelled = true; // stops its loops too
  currentSession = undefined;
  removeAllTranslations();
  stopVideoSubtitles();
}

/**
 * Core TRANSLATE_PAGE handler, shared by the runtime message listener and
 * the E2E hooks. The second-click "remove translations" behavior and the
 * immediate TRANSLATION_STARTED ack both live here so hooks get identical
 * semantics to a popup click.
 */
function handleTranslatePage(sendResponse: SendResponseFn, pageStarted: boolean): void {
  try {
    // Either feature being on means this click is the "off" click — a page
    // may have video subtitles running with no translated text at all.
    if (hasTranslations() || isVideoSubtitlesActive()) {
      console.log('[SaferTranslate] Removing existing translations');
      turnOff();
      const ack: TranslationStartedMessage = { type: 'TRANSLATION_STARTED', total: 0 };
      sendResponse(ack);
      const complete: TranslationCompleteMessage = {
        type: 'TRANSLATION_COMPLETE',
        translatedCount: 0,
        elapsedMs: 0,
      };
      void runtime.sendMessage(complete);
      return;
    }

    const elements = extractTranslatableElements();
    console.log(`[SaferTranslate] Found ${elements.length} elements to translate`);

    const ack: TranslationStartedMessage = {
      type: 'TRANSLATION_STARTED',
      total: elements.length,
    };
    sendResponse(ack);

    if (currentSession) currentSession.cancelled = true;
    const session: TranslationSession = { pageStarted, cancelled: false };
    currentSession = session;
    startVideoSubtitles(session);
    void runTranslation(elements, session);
  } catch (error) {
    const startFailed: TranslationStartFailedMessage = {
      type: 'TRANSLATION_START_FAILED',
      error: String(error),
    };
    sendResponse(startFailed);
  }
}

/**
 * Listen for messages from popup/background.
 *
 * For TRANSLATE_PAGE, we respond IMMEDIATELY (via sendResponse) with a
 * TRANSLATION_STARTED ack that includes the element count. The actual
 * translation runs asynchronously afterwards and emits progress via
 * runtime.sendMessage so the popup can track per-batch progress.
 *
 * The singleton guard (#8, rules/safari-messaging.md) ensures this
 * listener is registered only once per isolated-world window even when
 * the content script is injected twice (manifest + executeScript fallback).
 */
runOnceInContentScript('__safertranslate_listener_v1', () => {
  runtime.onMessage.addListener(
    (message: ExtensionMessage, _sender, sendResponse) => {
      if (message.type !== 'TRANSLATE_PAGE') return false;

      handleTranslatePage(sendResponse, false); // popup click: the user's own request

      // return true — see rules/safari-messaging.md. Safari 17 drops
      // sync sendResponse when a listener returns false.
      return true;
    },
  );

  // E2E hooks: URL query flag + window.postMessage. sendResponse is a no-op
  // since there's no message-channel caller in these cases; progress still
  // flows through runtime.sendMessage as normal.
  // A page can fire these, so paid providers are refused (pageTriggerGuard.ts).
  setupE2EHooks(window, () => {
    void pageTriggerAllowed().then((allowed) => {
      if (allowed) handleTranslatePage(() => { /* no-op */ }, true);
      else console.warn('[SaferTranslate] Page-started translation refused for a paid provider');
    });
  });
});

/**
 * Serialize an unknown thrown value into a human-readable string. Provider
 * errors are often plain objects ({ code, message }) rather than Error
 * instances, which `String(error)` renders as the useless "[object Object]".
 */
function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object') {
    const obj = error as { message?: unknown; code?: unknown };
    if (typeof obj.message === 'string') {
      return typeof obj.code === 'string' ? `${obj.code}: ${obj.message}` : obj.message;
    }
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}

/**
 * Run the translation loop and emit progress/complete/failed events.
 *
 * Per-element errors no longer vanish silently: each is logged with its full
 * detail and counted. If EVERY element failed (a totally broken provider, e.g.
 * the local-llm relay never reaching the model), we emit TRANSLATION_FAILED
 * with the first real error instead of a deceptive "TRANSLATION_COMPLETE, 0
 * translated" — which previously made a total failure look like success.
 */
async function runTranslation(
  elements: { element: HTMLElement; text: string }[],
  session: TranslationSession,
): Promise<void> {
  const startedAt = Date.now();
  let done = 0;
  let translatedCount = 0;
  let failedCount = 0;
  let firstError: string | undefined;
  const total = elements.length;

  // Immediately emit a zero-progress tick so the popup knows work has begun
  // even before the first batch completes (e.g. during model download).
  emitProgress(0, total, 'translate');

  try {
    for (let i = 0; i < elements.length; i += BATCH_SIZE) {
      if (session.cancelled) return; // turned off: the off click already reported
      const batch = elements.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async ({ element, text }) => {
          try {
            if (!(await sessionMayTranslate(session))) throw new Error('translation session stopped or refused');
            const result = await translate(text);
            if (session.cancelled) return;
            if (result.translatedText && result.translatedText !== text) {
              injectTranslation(element, result.translatedText);
              translatedCount++;
            }
          } catch (error) {
            failedCount++;
            const detail = describeError(error);
            if (firstError === undefined) firstError = detail;
            console.warn('[SaferTranslate] Failed to translate element:', detail, error);
          }
        }),
      );
      done += batch.length;
      emitProgress(done, total, 'translate');

      if (i + BATCH_SIZE < elements.length) {
        await delay(BATCH_DELAY_MS);
      }
    }

    // Turned off or replaced during the last batch: that click already
    // reported, and a late result here would land on the newer run.
    if (session.cancelled) return;

    // Every element errored → the provider is broken, not "done with 0 results".
    // Surface it as a failure so the popup shows the real error.
    if (total > 0 && failedCount === total) {
      failRun(firstError ?? 'すべての要素で翻訳に失敗しました');
      console.error(`[SaferTranslate] All ${total} elements failed: ${firstError}`);
      return;
    }

    const complete: TranslationCompleteMessage = {
      type: 'TRANSLATION_COMPLETE',
      translatedCount,
      elapsedMs: Date.now() - startedAt,
    };
    void runtime.sendMessage(complete);
    console.log(`[SaferTranslate] Translated ${translatedCount} / ${total} elements (${failedCount} failed)`);
  } catch (error) {
    if (!session.cancelled) failRun(describeError(error));
  }
}

/**
 * Report a failed run and switch the page back off. Without this the subtitle
 * observer the run started keeps counting as "on", so the user's next click
 * would turn translation off instead of retrying.
 */
function failRun(error: string): void {
  const failed: TranslationFailedMessage = {
    type: 'TRANSLATION_FAILED',
    error,
    phase: 'translate',
  };
  void runtime.sendMessage(failed);
  turnOff();
}

function emitProgress(done: number, total: number, phase: 'model' | 'translate'): void {
  const progress: TranslationProgressMessage = {
    type: 'TRANSLATION_PROGRESS',
    done,
    total,
    phase,
  };
  void runtime.sendMessage(progress);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

console.log('[SaferTranslate] Content script loaded');
