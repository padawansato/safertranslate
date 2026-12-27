/**
 * OpenRouter settings (API key + model).
 *
 * Stored under its own storage key, apart from `settings`: saveSettings()
 * replaces that object wholesale, which would otherwise wipe the key every
 * time the provider dropdown changes. Only the background relay and the
 * popup read it; the content script never does.
 */

import { storage } from '@/lib/browser';

export interface OpenRouterConfig {
  apiKey: string;
  model: string;
}

export const OPENROUTER_STORAGE_KEY = 'openrouter';

/** A model id used in OpenRouter's own API examples. Change it in the popup. */
export const DEFAULT_OPENROUTER_MODEL = 'openai/gpt-4o-mini';

export async function getOpenRouterConfig(): Promise<OpenRouterConfig> {
  const result = await storage.local.get(OPENROUTER_STORAGE_KEY);
  const saved = (result[OPENROUTER_STORAGE_KEY] ?? {}) as Partial<OpenRouterConfig>;
  return {
    apiKey: typeof saved.apiKey === 'string' ? saved.apiKey.trim() : '',
    model:
      typeof saved.model === 'string' && saved.model.trim()
        ? saved.model.trim()
        : DEFAULT_OPENROUTER_MODEL,
  };
}

export async function saveOpenRouterConfig(config: OpenRouterConfig): Promise<void> {
  await storage.local.set({
    [OPENROUTER_STORAGE_KEY]: { apiKey: config.apiKey.trim(), model: config.model.trim() },
  });
}
