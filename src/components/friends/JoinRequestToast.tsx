import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Check, X, UserPlus, Hand } from 'lucide-react';
import { useFriends } from '../../contexts/FriendsContext';

interface PromptItem {
  key: string;
  name: string;
  photoURL?: string;
  kind: 'join' | 'control';
  respond: (yes: boolean) => Promise<void>;
}

/**
 * Floating prompt for the room host: someone wants to join, or wants to control the music.
 * The host is usually on Home/Search picking songs, not on the Friends page,
 * so these must be visible (and answerable with one tap) from anywhere in the app.
 */
export const JoinRequestToast = () => {
  const {
    pendingRequests,
    acceptJoinRequest,
    rejectJoinRequest,
    activeRoom,
    isHost,
    controlRequests,
    setMemberControl,
  } = useFriends();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const location = useLocation();

  const onFriendsPage = location.pathname.startsWith('/friends');
  if (onFriendsPage || (activeRoom && !isHost)) return null;

  const items: PromptItem[] = [
    // Only join requests for the room the host is currently running
    ...pendingRequests
      .filter(r => !activeRoom || r.roomId === activeRoom.id)
      .map(r => ({
        key: `join_${r.id}`,
        name: r.userDisplayName || 'A friend',
        photoURL: r.userPhotoURL,
        kind: 'join' as const,
        respond: (yes: boolean) => (yes ? acceptJoinRequest(r) : rejectJoinRequest(r)),
      })),
    ...controlRequests.map(p => ({
      key: `control_${p.id}`,
      name: p.displayName || 'A friend',
      photoURL: p.photoURL,
      kind: 'control' as const,
      respond: (yes: boolean) => setMemberControl(p.id, yes),
    })),
  ];
  if (items.length === 0) return null;

  const item = items[0];

  const respond = async (yes: boolean) => {
    setBusyKey(item.key);
    setError(null);
    try {
      await item.respond(yes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusyKey(null);
    }
  };

  const Icon = item.kind === 'join' ? UserPlus : Hand;
  const roundBtn: React.CSSProperties = {
    flex: 1,
    minHeight: '52px',
    borderRadius: '14px',
    border: 'none',
    color: '#fff',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  };

  return (
    <div
      role="dialog"
      aria-live="polite"
      style={{
        position: 'fixed',
        right: '16px',
        bottom: '96px',
        zIndex: 1200,
        width: 'min(340px, calc(100vw - 32px))',
        background: 'rgba(18,18,20,0.97)',
        border: '2px solid rgba(250,204,21,0.6)',
        borderRadius: '18px',
        padding: '16px',
        boxShadow: '0 12px 32px rgba(0,0,0,0.5)',
        color: '#fff',
        backdropFilter: 'blur(10px)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        <div style={{ width: 48, height: 48, borderRadius: '50%', background: 'var(--brand-red, #dc2626)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden' }}>
          {item.photoURL
            ? <img src={item.photoURL} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : <span style={{ fontWeight: 800, fontSize: '1.2rem' }}>{item.name.charAt(0).toUpperCase()}</span>}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <p style={{ margin: 0, fontWeight: 800, fontSize: '1rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {item.name}
          </p>
          <p style={{ margin: '2px 0 0', fontSize: '0.9rem', color: '#e4e4e7', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Icon size={16} color="#facc15" />
            {item.kind === 'join' ? 'wants to join' : 'wants to control music'}
            {items.length > 1 ? ` · +${items.length - 1}` : ''}
          </p>
        </div>
      </div>
      {error && <p style={{ margin: '8px 0 0', fontSize: '0.8rem', color: '#f87171' }}>{error}</p>}
      <div style={{ display: 'flex', gap: '10px', marginTop: '14px' }}>
        <button
          type="button"
          aria-label={item.kind === 'join' ? 'Let in' : 'Allow'}
          title={item.kind === 'join' ? 'Let in' : 'Allow'}
          style={{ ...roundBtn, background: '#16a34a' }}
          disabled={busyKey === item.key}
          onClick={() => respond(true)}
        >
          <Check size={28} strokeWidth={3} />
        </button>
        <button
          type="button"
          aria-label="Say no"
          title="Say no"
          style={{ ...roundBtn, background: '#dc2626' }}
          disabled={busyKey === item.key}
          onClick={() => respond(false)}
        >
          <X size={28} strokeWidth={3} />
        </button>
      </div>
    </div>
  );
};
