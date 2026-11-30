import { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Info } from 'lucide-react';

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem { id: number; kind: ToastKind; text: string }

const EVENT = 'og-toast';
let nextId = 1;

/** Fire-and-forget notification from anywhere (replaces blocking alert() popups) */
export function showToast(text: string, kind: ToastKind = 'info') {
  window.dispatchEvent(new CustomEvent<ToastItem>(EVENT, { detail: { id: nextId++, kind, text } }));
}

const ICONS = { success: CheckCircle2, error: AlertCircle, info: Info };
const COLORS = { success: '#4ade80', error: '#f87171', info: '#60a5fa' };

export const ToastHost = () => {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    const onToast = (e: Event) => {
      const item = (e as CustomEvent<ToastItem>).detail;
      setItems(prev => [...prev.slice(-2), item]);
      window.setTimeout(() => setItems(prev => prev.filter(t => t.id !== item.id)), 3200);
    };
    window.addEventListener(EVENT, onToast);
    return () => window.removeEventListener(EVENT, onToast);
  }, []);

  if (items.length === 0) return null;
  return (
    <div
      aria-live="polite"
      style={{
        position: 'fixed',
        left: '50%',
        transform: 'translateX(-50%)',
        top: 'calc(env(safe-area-inset-top, 0px) + 16px)',
        zIndex: 2000,
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        width: 'min(420px, calc(100vw - 32px))',
        pointerEvents: 'none',
      }}
    >
      {items.map(t => {
        const Icon = ICONS[t.kind];
        return (
          <div
            key={t.id}
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '12px 14px',
              borderRadius: '12px',
              background: 'rgba(18,18,20,0.97)',
              border: `1px solid ${COLORS[t.kind]}55`,
              color: '#fff',
              fontSize: '0.88rem',
              boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
            }}
          >
            <Icon size={18} color={COLORS[t.kind]} style={{ flexShrink: 0 }} />
            <span style={{ lineHeight: 1.35 }}>{t.text}</span>
          </div>
        );
      })}
    </div>
  );
};
