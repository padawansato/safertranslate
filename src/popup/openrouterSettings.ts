/**
 * OpenRouter settings form in the popup (API key + model).
 * Shown only while OpenRouter is the selected translation engine.
 */

import { getOpenRouterConfig, saveOpenRouterConfig } from '@/services/openrouter/config';

const NOTE_DEFAULT = 'キーはこの端末の拡張機能内に保存され、翻訳時に OpenRouter へ送られます。利用は従量課金です。';

export async function initOpenRouterSettings(providerSelect: HTMLSelectElement): Promise<void> {
  const form = document.getElementById('openrouter-settings') as HTMLFormElement | null;
  const keyInput = document.getElementById('openrouter-key') as HTMLInputElement | null;
  const modelInput = document.getElementById('openrouter-model') as HTMLInputElement | null;
  const note = document.getElementById('openrouter-note');
  if (!form || !keyInput || !modelInput || !note) return;

  const syncVisibility = (): void => {
    form.hidden = providerSelect.value !== 'openrouter';
  };
  providerSelect.addEventListener('change', syncVisibility);
  syncVisibility();

  try {
    const config = await getOpenRouterConfig();
    keyInput.value = config.apiKey;
    modelInput.value = config.model;
    note.textContent = config.apiKey ? NOTE_DEFAULT : `API キーが未設定です。${NOTE_DEFAULT}`;
  } catch (error) {
    note.textContent = `設定を読み込めませんでした: ${String(error)}`;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void (async () => {
      try {
        await saveOpenRouterConfig({ apiKey: keyInput.value, model: modelInput.value });
        const saved = await getOpenRouterConfig(); // shows the default when model was left blank
        modelInput.value = saved.model;
        note.textContent = saved.apiKey ? '保存しました。' : 'API キーが空です。保存しましたが翻訳はできません。';
      } catch (error) {
        note.textContent = `保存に失敗しました: ${String(error)}`;
      }
    })();
  });
}
