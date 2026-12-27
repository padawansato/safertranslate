/**
 * Translation Router
 * Dispatches translation requests to the configured provider
 */

import type {
  TranslationProvider,
  TranslationRequest,
  TranslationResponse,
  TranslationProviderType,
} from './types';
import { getProvider } from './settings';
import { myMemoryProvider } from './providers/mymemory';
import { localLlmProvider } from './providers/local-llm';
import { testStubProvider } from './providers/test-stub';
import { openRouterProvider } from './providers/openrouter';

const providers: Record<TranslationProviderType, TranslationProvider> = {
  'mymemory': myMemoryProvider,
  'local-llm': localLlmProvider,
  'openrouter': openRouterProvider,
  'test-stub': testStubProvider,
};

function getProviderInstance(name: TranslationProviderType): TranslationProvider {
  return providers[name];
}

export async function translate(
  text: string,
  options?: Partial<TranslationRequest>
): Promise<TranslationResponse> {
  const providerName = await getProvider();
  const provider = getProviderInstance(providerName);
  return provider.translate(text, options);
}

export async function translateBatch(
  texts: string[],
  options?: Partial<TranslationRequest>
): Promise<TranslationResponse[]> {
  const providerName = await getProvider();
  const provider = getProviderInstance(providerName);
  const results: TranslationResponse[] = [];
  const DELAY_MS = 100;

  for (const text of texts) {
    const result = await provider.translate(text, options);
    results.push(result);

    if (providerName === 'mymemory' && texts.indexOf(text) < texts.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    }
  }

  return results;
}

/** Texts per translateEach call that suit the configured provider. */
const MANY_BATCH_SIZE = 20;

export async function batchSizeHint(): Promise<number> {
  return getProviderInstance(await getProvider()).translateMany ? MANY_BATCH_SIZE : 1;
}

/**
 * Translate each text, never throwing: a failed text comes back as null.
 * Providers with translateMany get one round trip for the whole list (and
 * lose it as a whole on failure); the others are called one text at a time.
 */
export async function translateEach(
  texts: string[],
  options?: Partial<TranslationRequest>,
): Promise<(string | null)[]> {
  if (texts.length === 0) return [];
  const provider = getProviderInstance(await getProvider());

  if (provider.translateMany) {
    try {
      const results = await provider.translateMany(texts, options);
      return texts.map((_, i) => results[i]?.translatedText || null);
    } catch (error) {
      console.warn('[SaferTranslate] Batch translation failed:', error);
      return texts.map(() => null);
    }
  }

  const results: (string | null)[] = [];
  for (const text of texts) {
    try {
      results.push((await provider.translate(text, options)).translatedText || null);
    } catch (error) {
      console.warn('[SaferTranslate] Translation failed:', error);
      results.push(null);
    }
  }
  return results;
}

export type { TranslationRequest, TranslationResponse };
