import { useEffect, useMemo, useRef, useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useFriends } from '../../contexts/FriendsContext';

const REACTIONS = ['🔥', '❤️', '😍', '👏', '🎶', '😂'];
const FLOAT_WINDOW_MS = 4000;

const timeLabel = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Live chat + emoji reactions for a listen-together room.
 * Reactions float up over the card for everyone in the room.
 */
export const RoomChat = () => {
  const { user } = useAuth();
  const { roomMessages, sendRoomMessage, sendRoomReaction, activeRoom } = useFriends();
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const listRef = useRef<HTMLDivElement>(null);

  const textMessages = useMemo(() => roomMessages.filter(m => m.type === 'text'), [roomMessages]);

  // Re-render while reactions are in flight so they disappear after the animation
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const floating = roomMessages.filter(m => m.type === 'reaction' && now - m.createdAt < FLOAT_WINDOW_MS);

  // Keep the newest message in view
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [textMessages.length]);

  if (!activeRoom || !user) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      await sendRoomMessage(text);
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Message not sent');
    } finally {
      setSending(false);
    }
  };

  const react = (emoji: string) => {
    sendRoomReaction(emoji).catch(err => setError(err instanceof Error ? err.message : 'Reaction not sent'));
  };

  return (
    <div className="friends-card" style={{ marginTop: '16px', position: 'relative', overflow: 'hidden' }}>
      <style>{`
        @keyframes ogReactionFloat {
          0% { transform: translateY(0) scale(0.6); opacity: 0; }
          15% { transform: translateY(-20px) scale(1.15); opacity: 1; }
          100% { transform: translateY(-220px) scale(1); opacity: 0; }
        }
      `}</style>

      {/* Floating reactions */}
      <div aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 2 }}>
        {floating.map((m) => {
          // Stable pseudo-random horizontal lane per reaction
          const lane = (m.id.charCodeAt(0) * 7 + m.id.charCodeAt(1) * 13) % 80;
          return (
            <span
              key={m.id}
              title={activeRoom?.participants?.[m.userId]?.displayName || m.displayName}
              style={{
                position: 'absolute',
                bottom: '70px',
                left: `${10 + lane}%`,
                fontSize: '1.9rem',
                animation: `ogReactionFloat ${FLOAT_WINDOW_MS}ms ease-out forwards`,
              }}
            >
              {m.text}
            </span>
          );
        })}
      </div>

      <div className="friends-card-header">
        <h2 className="friends-card-title">
          <MessageCircle size={20} color="var(--brand-red)" /> Room Chat
        </h2>
        <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
          Only people in this room can see these messages
        </span>
      </div>

      <div
        ref={listRef}
        style={{ maxHeight: '280px', minHeight: '120px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', padding: '4px 2px' }}
      >
        {textMessages.length === 0 ? (
          <p style={{ margin: 'auto', fontSize: '0.85rem', color: 'var(--text-muted)', textAlign: 'center' }}>
            No messages yet. Say hi or react to the song 🎶
          </p>
        ) : (
          textMessages.map((m) => {
            const mine = m.userId === user.id;
            const isHostMsg = m.userId === activeRoom.hostId;
            return (
              <div key={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start' }}>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: '2px' }}>
                  {mine ? 'You' : (activeRoom.participants?.[m.userId]?.displayName || m.displayName)}{isHostMsg ? ' · Host' : ''} · {timeLabel(m.createdAt)}
                </span>
                <span
                  style={{
                    maxWidth: '80%',
                    padding: '8px 12px',
                    borderRadius: '12px',
                    fontSize: '0.88rem',
                    lineHeight: 1.4,
                    wordBreak: 'break-word',
                    color: mine ? '#fff' : 'var(--text-primary)',
                    background: mine ? 'var(--brand-red, #dc2626)' : 'rgba(var(--overlay-rgb), 0.07)',
                  }}
                >
                  {m.text}
                </span>
              </div>
            );
          })
        )}
      </div>

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '12px' }}>
        {REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className="hover-lift"
            onClick={() => react(emoji)}
            aria-label={`React ${emoji}`}
            style={{ fontSize: '1.2rem', padding: '6px 10px', borderRadius: '10px', background: 'rgba(var(--overlay-rgb), 0.05)', border: '1px solid rgba(var(--overlay-rgb), 0.08)', cursor: 'pointer' }}
          >
            {emoji}
          </button>
        ))}
      </div>

      <form onSubmit={submit} style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={500}
          placeholder="Message the room..."
          aria-label="Room chat message"
          style={{ flex: 1, minWidth: 0, padding: '10px 14px', borderRadius: '10px', border: '1px solid rgba(var(--overlay-rgb), 0.12)', background: 'rgba(var(--overlay-rgb), 0.04)', color: 'var(--text-primary)', fontSize: '0.9rem' }}
        />
        <button type="submit" className="og-btn-primary" disabled={sending || !draft.trim()} aria-label="Send message">
          <Send size={16} />
        </button>
      </form>
      {error && <p style={{ margin: '8px 0 0', fontSize: '0.8rem', color: '#f87171' }}>{error}</p>}
    </div>
  );
};
