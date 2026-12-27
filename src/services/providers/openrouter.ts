/**
 * OpenRouter Translation Provider
 *
 * Asks the background service worker to translate (see
 * background/openrouterRelay.ts). The API key stays there; this file, which
 * runs in the content script, never sees it.
 */

import type {
  OpenRouterTranslateMessage,
  OpenRouterTranslateResponse,
  TranslationProvider,
  TranslationRequest,
  TranslationResponse,
} from '../types';
import { runtime } from '@/lib/browser';

async function request(texts: string[], options?: Partial<TranslationRequest>): Promise<string[]> {
  const message: OpenRouterTranslateMessage = {
    type: 'OPENROUTER_TRANSLATE',
    texts,
    sourceLang: options?.sourceLang ?? 'en',
    targetLang: options?.targetLang ?? 'ja',
  };
  const response = (await runtime.sendMessage(message)) as OpenRouterTranslateResponse | undefined;
  if (!response) {
    throw { code: 'OPENROUTER_NO_RESPONSE', message: 'バックグラウンドから応答がありません' };
  }
  if ('error' in response) throw response.error;
  return response.translations;
}

export const openRouterProvider: TranslationProvider = {
  name: 'openrouter',

  async translate(text: string, options?: Partial<TranslationRequest>): Promise<TranslationResponse> {
    if (!text.trim()) return { translatedText: '', sourceText: text };
    const [translatedText] = await request([text], options);
    return { translatedText: translatedText ?? '', sourceText: text };
  },

  /** One request for many texts: cheaper, and the model sees the context. */
  async translateMany(
    texts: string[],
    options?: Partial<TranslationRequest>,
  ): Promise<TranslationResponse[]> {
    if (texts.length === 0) return [];
    const translations = await request(texts, options);
    return texts.map((sourceText, i) => ({ translatedText: translations[i] ?? '', sourceText }));
  },

  async isAvailable(): Promise<boolean> {
    return true;
  },
};
