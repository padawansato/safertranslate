/**
 * Guard for translations started by the web page (the E2E hooks).
 *
 * The hooks let any page start a translation with a postMessage or a URL
 * flag. That is harmless with free providers, but with a paid one the page
 * could spend the user's credits and choose the text that is sent. So a
 * page-started translation is refused for paid providers unless the
 * `e2eAllowPaidProvider` storage flag is set, which only extension code (an
 * E2E test's setup step) can do. The popup button is not affected.
 */

import { storage } from '@/lib/browser';
import type { TranslationProviderType, TranslationSettings } from '@/services/types';

export const E2E_ALLOW_PAID_FLAG = 'e2eAllowPaidProvider';
const PAID_PROVIDERS: readonly TranslationProviderType[] = ['openrouter'];

/**
 * One run of "translate this page", from its start to the click that turns
 * it off. Each run carries its own origin, so stopping or restarting can
 * never loosen the check for a loop that is still draining.
 */
export interface TranslationSession {
  /** Started by the page (E2E hook) and not by the user's popup click. */
  readonly pageStarted: boolean;
  /** Set when the session is turned off; nothing more may be translated. */
  cancelled: boolean;
}

/**
 * Checked before every translate call. A page-started session is re-checked
 * each time, because the provider is read again at each call: without this,
 * a session allowed under a free provider would go on (and start paying)
 * after the user switches to a paid one.
 */
export async function sessionMayTranslate(session: TranslationSession): Promise<boolean> {
  if (session.cancelled) return false;
  return session.pageStarted ? pageTriggerAllowed() : true;
}

export async function pageTriggerAllowed(): Promise<boolean> {
  try {
    const stored = await storage.local.get(['settings', E2E_ALLOW_PAID_FLAG]);
    const provider = (stored.settings as TranslationSettings | undefined)?.provider;
    if (!provider || !PAID_PROVIDERS.includes(provider)) return true;
    return stored[E2E_ALLOW_PAID_FLAG] === true;
  } catch (error) {
    console.warn('[SaferTranslate] Could not check the page-trigger guard:', error);
    return false; // fail closed
  }
}
