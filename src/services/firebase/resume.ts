import { disableNetwork, enableNetwork } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';

/**
 * Phones put a browser tab to sleep when you switch apps (e.g. to WhatsApp to share the room link).
 * When you come back, Firestore's live connection can take up to a minute to wake up on its own,
 * so join requests, room changes and chat seemed to need a page refresh.
 * This reconnects immediately whenever the app comes back to the screen or the internet returns,
 * and tells listeners (onAppResume) so they can fetch the latest data straight away.
 */
const resumeListeners = new Set<() => void>();
let installed = false;
let hiddenAt = 0;
let reconnecting = false;

export function onAppResume(cb: () => void): () => void {
  resumeListeners.add(cb);
  return () => { resumeListeners.delete(cb); };
}

export function installResumeReconnect(db: Firestore): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const reconnect = async (reason: string) => {
    if (reconnecting) return;
    reconnecting = true;
    try {
      await disableNetwork(db);
      await enableNetwork(db);
    } catch (err) {
      console.warn('[Firestore] reconnect failed', reason, err);
    } finally {
      reconnecting = false;
    }
    resumeListeners.forEach(cb => { try { cb(); } catch { /* ignore */ } });
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
    } else if (hiddenAt && Date.now() - hiddenAt > 1500) {
      // Was away for more than a moment: the connection may be asleep
      hiddenAt = 0;
      void reconnect('visible');
    }
  });
  window.addEventListener('online', () => { void reconnect('online'); });
  window.addEventListener('pageshow', (e) => { if ((e as PageTransitionEvent).persisted) void reconnect('pageshow'); });
}
