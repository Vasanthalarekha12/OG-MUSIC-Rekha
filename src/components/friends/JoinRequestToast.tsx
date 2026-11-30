import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Check, X, UserPlus } from 'lucide-react';
import { useFriends } from '../../contexts/FriendsContext';

/**
 * Floating admission prompt for the room host.
 * The host is usually on Home/Search picking songs, not on the Friends page,
 * so join requests must be visible (and actionable) from anywhere in the app.
 */
export const JoinRequestToast = () => {
  const { pendingRequests, acceptJoinRequest, rejectJoinRequest, activeRoom, isHost } = useFriends();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const location = useLocation();

  const onFriendsPage = location.pathname.startsWith('/friends');
  // Only requests for the room the host is currently running
  const visible = pendingRequests.filter(r => !activeRoom || r.roomId === activeRoom.id);
  if (onFriendsPage || visible.length === 0 || (activeRoom && !isHost)) return null;

  const req = visible[0];

  const respond = async (accept: boolean) => {
    setBusyId(req.id);
    setError(null);
    try {
      if (accept) await acceptJoinRequest(req);
      else await rejectJoinRequest(req);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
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
        background: 'rgba(18,18,20,0.96)',
        border: '1px solid rgba(239,68,68,0.35)',
        borderRadius: '14px',
        padding: '14px 16px',
        boxShadow: '0 12px 32px rgba(0,0,0,0.5)',
        color: '#fff',
        backdropFilter: 'blur(10px)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <div style={{ width: 38, height: 38, borderRadius: '50%', background: 'var(--brand-red, #dc2626)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden' }}>
          {req.userPhotoURL
            ? <img src={req.userPhotoURL} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : <UserPlus size={18} />}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: '0.9rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {req.userDisplayName || 'A friend'} wants to join
          </p>
          <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: '#a1a1aa' }}>
            Listen-together room{visible.length > 1 ? ` · +${visible.length - 1} more waiting` : ''}
          </p>
        </div>
      </div>
      {error && <p style={{ margin: '8px 0 0', fontSize: '0.75rem', color: '#f87171' }}>{error}</p>}
      <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
        <button
          type="button"
          className="og-btn-primary"
          style={{ flex: 1, padding: '8px', fontSize: '0.82rem' }}
          disabled={busyId === req.id}
          onClick={() => respond(true)}
        >
          <Check size={14} /> Accept
        </button>
        <button
          type="button"
          className="og-btn-danger"
          style={{ flex: 1, padding: '8px', fontSize: '0.82rem' }}
          disabled={busyId === req.id}
          onClick={() => respond(false)}
        >
          <X size={14} /> Decline
        </button>
      </div>
    </div>
  );
};
