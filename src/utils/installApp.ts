import { useEffect, useState } from 'react';

/**
 * "Install app" support (Add to Home Screen).
 * - Android / desktop Chrome & Edge: the browser offers an install prompt we can show on a tap.
 * - iPhone / iPad Safari: no prompt exists; people use Share -> Add to Home Screen, so we show those steps.
 */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());

export function isRunningAsApp(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && 'ontouchend' in document);
}

/** Call once at startup: registers the service worker and catches the browser's install prompt */
export function setupInstallApp(): void {
  if (typeof window === 'undefined') return;
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(err => console.warn('Service worker not registered:', err));
    });
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own button instead of the browser's mini bar
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

export type InstallMode = 'prompt' | 'ios' | 'installed' | 'unavailable';

/** What the Install button can do on this device right now */
export function useInstallApp(): { mode: InstallMode; install: () => Promise<boolean> } {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force(n => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);

  const mode: InstallMode = isRunningAsApp()
    ? 'installed'
    : deferredPrompt
      ? 'prompt'
      : isIos()
        ? 'ios'
        : 'unavailable';

  const install = async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    const ev = deferredPrompt;
    await ev.prompt();
    const choice = await ev.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
    if (choice.outcome === 'accepted') {
      deferredPrompt = null;
      notify();
      return true;
    }
    return false;
  };

  return { mode, install };
}
