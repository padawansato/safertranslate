/**
 * Background relay for the OpenRouter provider.
 *
 * Content scripts ask for translations with OPENROUTER_TRANSLATE; the API key
 * is read and used here, so it never reaches a web page and the request is
 * not subject to the page's CSP or CORS.
 */

import { runtime } from '@/lib/browser';
import { getOpenRouterConfig } from '@/services/openrouter/config';
import { translateTexts } from '@/services/openrouter/client';
import type { OpenRouterTranslateResponse, TranslationError } from '@/services/types';

const MAX_TEXTS = 200;
const MAX_TOTAL_CHARS = 60000;

function fail(code: string, message: string): OpenRouterTranslateResponse {
  return { error: { code, message } };
}

function toTranslationError(error: unknown): TranslationError {
  if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
    return { code: String(error.code), message: String(error.message) };
  }
  return { code: 'OPENROUTER_ERROR', message: error instanceof Error ? error.message : String(error) };
}

function validTexts(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_TEXTS &&
    value.every((item) => typeof item === 'string') &&
    value.reduce((sum: number, item: string) => sum + item.length, 0) <= MAX_TOTAL_CHARS
  );
}

/**
 * Answers an OPENROUTER_TRANSLATE message. Always answers through
 * sendResponse, possibly later, so the onMessage listener must `return true`
 * after calling this (rules/safari-messaging.md).
 */
export function answerOpenRouterTranslate(
  message: { texts?: unknown; sourceLang?: unknown; targetLang?: unknown },
  sender: { id?: string },
  sendResponse: (response: OpenRouterTranslateResponse) => void,
): void {
  if (sender.id !== runtime.id) {
    sendResponse(fail('FORBIDDEN', '拡張機能の外からの要求は受け付けません'));
    return;
  }
  const { texts } = message;
  if (!validTexts(texts)) {
    sendResponse(fail('BAD_REQUEST', '翻訳するテキストの指定が不正です'));
    return;
  }

  void (async () => {
    const config = await getOpenRouterConfig();
    if (!config.apiKey) {
      sendResponse(fail('OPENROUTER_NO_KEY', 'OpenRouter の API キーが未設定です。ポップアップで設定してください'));
      return;
    }
    const translations = await translateTexts(texts, {
      apiKey: config.apiKey,
      model: config.model,
      sourceLang: typeof message.sourceLang === 'string' ? message.sourceLang : 'en',
      targetLang: typeof message.targetLang === 'string' ? message.targetLang : 'ja',
    });
    sendResponse({ translations });
  })().catch((error: unknown) => sendResponse({ error: toTranslationError(error) }));
}
