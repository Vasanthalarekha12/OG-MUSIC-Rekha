import { useState } from 'react';
import { Download, Share, PlusSquare, X } from 'lucide-react';
import { useInstallApp } from '../../utils/installApp';
import { showToast } from './Toast';

const DISMISS_KEY = 'og_music_install_banner_dismissed';

/** iPhone / iPad: Safari has no install button, so show the two taps that do it */
const IosSteps = ({ onClose }: { onClose: () => void }) => (
  <div
    role="dialog"
    aria-label="Install OG MUSIC on iPhone"
    onClick={onClose}
    style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
  >
    <div
      onClick={(e) => e.stopPropagation()}
      style={{ width: '100%', maxWidth: '460px', margin: '12px', marginBottom: 'calc(env(safe-area-inset-bottom) + 12px)', padding: '20px', borderRadius: '20px', background: 'var(--surface-elevated, #1a1a1f)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
        <strong style={{ fontSize: '1.1rem' }}>Install OG MUSIC</strong>
        <button type="button" onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '4px' }}><X size={22} /></button>
      </div>
      <ol style={{ margin: 0, paddingLeft: '20px', display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '1rem', lineHeight: 1.4 }}>
        <li>Tap <Share size={18} style={{ verticalAlign: 'middle' }} /> <b>Share</b> at the bottom of Safari</li>
        <li>Tap <PlusSquare size={18} style={{ verticalAlign: 'middle' }} /> <b>Add to Home Screen</b>, then <b>Add</b></li>
      </ol>
    </div>
  </div>
);

/**
 * Install button. `variant="banner"`: a dismissible card for the Home page.
 * `variant="row"`: a full-width row for Settings / the menu. Hidden when already installed
 * or when this browser can't install apps.
 */
export const InstallApp = ({ variant = 'row', onDone }: { variant?: 'banner' | 'row'; onDone?: () => void }) => {
  const { mode, install } = useInstallApp();
  const [showIos, setShowIos] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });

  if (mode === 'installed' || mode === 'unavailable') return null;
  if (variant === 'banner' && dismissed) return null;

  const onInstall = async () => {
    if (mode === 'ios') { setShowIos(true); return; }
    const ok = await install();
    if (ok) { showToast('OG MUSIC installed', 'success'); onDone?.(); }
  };

  const iosSheet = showIos && <IosSteps onClose={() => setShowIos(false)} />;

  if (variant === 'banner') {
    return (
      <>
        <div style={{
          display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 14px', margin: '0 0 24px',
          borderRadius: '16px', background: 'linear-gradient(90deg, rgba(220,38,38,0.18), rgba(255,255,255,0.04))',
          border: '1px solid rgba(220,38,38,0.35)',
        }}>
          <img src="/icon-192.png" alt="" width={40} height={40} style={{ borderRadius: '10px', flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, color: 'var(--text-primary)' }}>Get the OG MUSIC app</div>
            <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Opens full screen, right from your home screen</div>
          </div>
          <button
            type="button"
            onClick={onInstall}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', height: '40px', padding: '0 16px', borderRadius: '999px', border: 'none', background: 'var(--brand-red)', color: '#fff', fontWeight: 800, cursor: 'pointer', flexShrink: 0 }}
          >
            <Download size={18} /> Install
          </button>
          <button
            type="button"
            aria-label="Not now"
            onClick={() => { setDismissed(true); try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* ignore */ } }}
            style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', padding: '4px', flexShrink: 0 }}
          >
            <X size={18} />
          </button>
        </div>
        {iosSheet}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={onInstall}
        style={{
          display: 'flex', alignItems: 'center', gap: '14px', width: '100%', padding: '14px 16px',
          borderRadius: 'var(--radius-md)', border: '1px solid rgba(220,38,38,0.35)', background: 'rgba(220,38,38,0.1)',
          color: 'var(--text-primary)', fontSize: '1rem', fontWeight: 700, cursor: 'pointer', textAlign: 'left',
        }}
      >
        <Download size={22} color="var(--brand-red)" />
        <span style={{ flex: 1 }}>Install app</span>
      </button>
      {iosSheet}
    </>
  );
};
