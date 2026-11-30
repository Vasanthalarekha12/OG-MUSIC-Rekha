import { useState, useEffect, useRef } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import {
  Users,
  Radio,
  Copy,
  Check,
  UserPlus,
  Trash2,
  Volume2,
  Headphones,
  Crown,
  AlertCircle,
  Music2,
  LogOut,
  RefreshCw,
  MessageCircle,
  Mail,
  X,
  Pause,
  Play,
  Hand,
  Search,
  SlidersHorizontal,
  SkipBack,
  SkipForward,
  Hourglass,
  ListMusic,
  Send,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useFriends } from '../../contexts/FriendsContext';
import { usePlayer } from '../../contexts/PlayerContext';
import { friendsService } from '../../services/friends/friendsService';
import type { RoomInvitation, InvitationWorkflowState } from '../../types/friends';
import { RoomChat } from '../../components/friends/RoomChat';
import { showToast } from '../../components/ui/Toast';
import './Friends.css';

const formatDuration = (seconds: number) => {
  if (!seconds || isNaN(seconds)) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
};

export const Friends = () => {
  const { token } = useParams<{ token?: string }>();
  const [searchParams] = useSearchParams();
  const inviteToken = token || searchParams.get('invite');
  const navigate = useNavigate();
  const player = usePlayer();

  const { user } = useAuth();
  const {
    activeRoom,
    isHost,
    isSynced,
    canControl,
    hasAskedForControl,
    controlRequests,
    askForControl,
    cancelControlAsk,
    setMemberControl,
    friends,
    pendingRequests,
    createRoom,
    endActiveRoom,
    leaveActiveRoom,
    kickParticipant,
    copyInviteLink,
    shareOnWhatsApp,
    joinRoomSession,
    acceptJoinRequest,
    rejectJoinRequest,
    removeFriend,
    incomingFriendRequests,
    outgoingFriendRequests,
    sendFriendRequest,
    respondToFriendRequest,
    cancelFriendRequest,
  } = useFriends();

  const [friendEmail, setFriendEmail] = useState('');
  const [isSendingFriendReq, setIsSendingFriendReq] = useState(false);
  const [friendReqMsg, setFriendReqMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const handleSendFriendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!friendEmail.trim() || isSendingFriendReq) return;
    setIsSendingFriendReq(true);
    setFriendReqMsg(null);
    try {
      const req = await sendFriendRequest(friendEmail);
      setFriendReqMsg({ ok: true, text: `Friend request sent to ${req.toEmail}. They'll see it when they open OG MUSIC.` });
      setFriendEmail('');
    } catch (err) {
      setFriendReqMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not send friend request.' });
    } finally {
      setIsSendingFriendReq(false);
    }
  };

  const [activeTab, setActiveTab] = useState<'room' | 'friends'>('room');
  const [copied, setCopied] = useState(false);
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const [guestInvite, setGuestInvite] = useState<RoomInvitation | null>(null);
  const [workflowState, setWorkflowState] = useState<InvitationWorkflowState>('INVITED');
  const [workflowError, setWorkflowError] = useState<string | null>(null);
  const [isJoiningRoom, setIsJoiningRoom] = useState(false);
  // Cleanup for the "waiting for host" listeners started by the Request button
  const requestListenerCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    requestListenerCleanupRef.current?.();
  }, []);

  // Listen for host's admission response or direct participant addition
  const listenForHostResponse = (roomId: string) => {
    if (!user) return () => {};
    // Both the request listener and the room listener can detect admission — join only once
    let admitted = false;

    const unsubReq = friendsService.subscribeToMyRequest(roomId, user.id, async (updatedReq) => {
      if (updatedReq?.status === 'accepted') {
        if (admitted) return;
        admitted = true;
        unsubReq();
        setWorkflowState('APPROVED');
        setTimeout(async () => {
          setWorkflowState('JOINING');
          setIsJoiningRoom(true);
          const ok = await joinRoomSession(roomId);
          setIsJoiningRoom(false);
          if (ok) {
            setWorkflowState('JOINED');
            setGuestInvite(null);
            setActiveTab('room');
            if (token) navigate('/friends', { replace: true });
          } else {
            setWorkflowState('FAILED');
            setWorkflowError('Admission approved, but connecting to room timed out. Please click Retry.');
          }
        }, 400);
      } else if (updatedReq?.status === 'rejected') {
        unsubReq();
        setWorkflowState('REJECTED');
      }
    });

    const unsubRoom = friendsService.subscribeToRoom(roomId, async (updatedRoom) => {
      if (updatedRoom && updatedRoom.participants && updatedRoom.participants[user.id]) {
        if (admitted) return;
        admitted = true;
        unsubRoom();
        setWorkflowState('APPROVED');
        setTimeout(async () => {
          setWorkflowState('JOINING');
          setIsJoiningRoom(true);
          const ok = await joinRoomSession(roomId);
          setIsJoiningRoom(false);
          if (ok) {
            setWorkflowState('JOINED');
            setGuestInvite(null);
            setActiveTab('room');
            if (token) navigate('/friends', { replace: true });
          }
        }, 400);
      }
    });

    return () => {
      unsubReq();
      unsubRoom();
    };
  };

  // If there's an incoming route parameter or ?invite= query parameter, resolve the invitation
  useEffect(() => {
    if (!inviteToken) {
      setGuestInvite(null);
      return;
    }

    let isMounted = true;
    let cleanupListeners: (() => void) | null = null;
    setWorkflowError(null);

    // If user is not yet logged in, simply resolve the invite metadata for display
    if (!user) {
      friendsService.getInvitation(inviteToken, searchParams).then((inv) => {
        if (isMounted && inv) setGuestInvite(inv);
      }).catch(() => {});
      return;
    }

    friendsService.getInvitation(inviteToken, searchParams).then(async (inv) => {
      if (!isMounted) return;
      if (!inv) {
        setWorkflowState('EXPIRED');
        setWorkflowError('Invitation not found or has expired.');
        return;
      }
      if (inv.status === 'revoked' || inv.status === 'expired') {
        setWorkflowState('EXPIRED');
        setWorkflowError(`This invitation has ${inv.status}. Please request a fresh invitation link from the host.`);
        return;
      }

      setGuestInvite(inv);

      // If user is host:
      if (inv.hostId === user.id) {
        setWorkflowState('JOINED');
        setActiveTab('room');
        if (token) navigate('/friends', { replace: true });
        return;
      }

      // Check room state and membership
      const room = await friendsService.getRoom(inv.roomId);
      if (room && room.status === 'active') {
        // Already a member?
        if (room.participants && room.participants[user.id]) {
          setWorkflowState('APPROVED');
          setWorkflowState('JOINING');
          setIsJoiningRoom(true);
          const ok = await joinRoomSession(inv.roomId);
          if (isMounted) {
            setIsJoiningRoom(false);
            if (ok) {
              setWorkflowState('JOINED');
              setGuestInvite(null);
              setActiveTab('room');
              if (token) navigate('/friends', { replace: true });
              return;
            }
          }
        }

        // Room full check?
        const maxCap = room.maxCapacity || 10;
        const currentMembers = Object.keys(room.participants || {}).length;
        if (currentMembers >= maxCap && !room.participants?.[user.id]) {
          setWorkflowState('ROOM_FULL');
          return;
        }
      }

      // Check existing join request
      const existingReq = await friendsService.getMyRequest(inv.roomId, user.id);
      if (existingReq) {
        if (existingReq.status === 'accepted') {
          setWorkflowState('APPROVED');
          setWorkflowState('JOINING');
          setIsJoiningRoom(true);
          const ok = await joinRoomSession(inv.roomId);
          if (isMounted) {
            setIsJoiningRoom(false);
            if (ok) {
              setWorkflowState('JOINED');
              setGuestInvite(null);
              setActiveTab('room');
              if (token) navigate('/friends', { replace: true });
              return;
            } else {
              setWorkflowState('FAILED');
              setWorkflowError('Host approved your admission, but room state could not be loaded. Please click Retry Joining Room.');
              return;
            }
          }
        } else if (existingReq.status === 'pending') {
          setWorkflowState('REQUEST_PENDING');
          cleanupListeners = listenForHostResponse(inv.roomId);
          return;
        } else if (existingReq.status === 'rejected') {
          setWorkflowState('REJECTED');
          return;
        }
      }

      setWorkflowState('INVITED');
    }).catch(() => {
      if (isMounted) {
        setWorkflowState('FAILED');
        setWorkflowError('Failed to verify invitation. Please check your network connection.');
      }
    });

    return () => {
      isMounted = false;
      if (cleanupListeners) cleanupListeners();
    };
  }, [inviteToken, user, searchParams]);

  const handleCopy = async () => {
    const success = await copyInviteLink();
    if (success) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    }
  };

  const handleStartRoom = async () => {
    try {
      setIsCreatingRoom(true);
      await createRoom();
    } finally {
      setIsCreatingRoom(false);
    }
  };

  // If user is not logged in:
  if (!user) {
    const returnPath = inviteToken
      ? `/friends/invite/${encodeURIComponent(inviteToken)}${window.location.search || ''}`
      : '/friends';

    try {
      if (inviteToken) {
        sessionStorage.setItem('og_pending_invite_url', returnPath);
      }
    } catch {}

    return (
      <div className="friends-page-container">
        <div className="friends-hero-banner">
          <h1 className="friends-hero-title">
            <Users size={32} color="var(--brand-red, #dc2626)" /> Friends — Listen Together
          </h1>
          <p className="friends-hero-subtitle">
            Synchronize your music stream in real-time with friends. Wherever they are, listen to the exact same beat.
          </p>
        </div>

        <div className="friends-card" style={{ maxWidth: '480px', margin: '40px auto', textAlign: 'center' }}>
          <div className="friends-empty-icon" style={{ margin: '0 auto' }}>
            <Users size={28} />
          </div>
          <h2 style={{ margin: 0, fontSize: '1.25rem', color: '#fff' }}>
            {guestInvite ? `Join ${guestInvite.hostName}'s Room` : 'Sign in to Connect with Friends'}
          </h2>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            {guestInvite
              ? `You received an invitation to join "${guestInvite.roomTitle}" hosted by ${guestInvite.hostName}. Sign in to send your request.`
              : 'Create listening rooms, share synchronized audio sessions, and invite friends via WhatsApp.'}
          </p>
          <button
            type="button"
            className="og-btn-primary"
            style={{ width: '100%', marginTop: '8px' }}
            onClick={() => navigate('/login', { state: { from: returnPath } })}
          >
            Sign In to Join Room
          </button>
        </div>
      </div>
    );
  }

  const handleRequestToJoin = async () => {
    if (!guestInvite || !user) return;
    try {
      setWorkflowState('REQUEST_PENDING');
      await friendsService.requestToJoin(guestInvite, user);
      requestListenerCleanupRef.current?.();
      requestListenerCleanupRef.current = listenForHostResponse(guestInvite.roomId);
    } catch (err: any) {
      if (err?.message?.includes('full')) {
        setWorkflowState('ROOM_FULL');
      } else {
        setWorkflowState('FAILED');
        setWorkflowError(err?.message || 'Failed to send admission request.');
      }
    }
  };

  const handleRetryJoin = async () => {
    if (!guestInvite || !user) return;
    setWorkflowState('JOINING');
    setWorkflowError(null);
    setIsJoiningRoom(true);
    const ok = await joinRoomSession(guestInvite.roomId);
    setIsJoiningRoom(false);
    if (ok) {
      setWorkflowState('JOINED');
      setGuestInvite(null);
      setActiveTab('room');
      if (token) navigate('/friends', { replace: true });
    } else {
      setWorkflowState('FAILED');
      setWorkflowError('Unable to connect to listening room. Please verify the host is online and try again.');
    }
  };

  // If viewing an invitation as a guest user:
  if (guestInvite && workflowState !== 'JOINED' && (!activeRoom || activeRoom.id !== guestInvite.roomId)) {
    const isHostOfInvite = guestInvite.hostId === user.id;

    return (
      <div className="friends-page-container">
        <div className="friends-hero-banner">
          <h1 className="friends-hero-title">
            <Radio size={30} color="var(--brand-red, #dc2626)" /> Room Invitation
          </h1>
          <p className="friends-hero-subtitle">
            You were invited to a synchronized listening session on OG MUSIC.
          </p>
        </div>

        <div className="friends-card" style={{ maxWidth: '520px', margin: '20px auto', textAlign: 'center' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
            <div className="participant-avatar" style={{ width: '64px', height: '64px', fontSize: '1.4rem' }}>
              {guestInvite.hostName.charAt(0).toUpperCase()}
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.3rem', color: '#fff' }}>{guestInvite.roomTitle}</h2>
              <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                Hosted by <strong>{guestInvite.hostName}</strong>
              </p>
            </div>
          </div>

          {isHostOfInvite ? (
            <div style={{ marginTop: '16px' }}>
              <p style={{ color: 'var(--brand-red)', fontWeight: 600 }}>This is your own listening room invitation.</p>
              <button type="button" className="og-btn-primary" onClick={() => navigate('/friends')}>
                Open Your Listening Room
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '16px' }}>
              {/* 1. INVITED: Request to Join */}
              {workflowState === 'INVITED' && (
                <button
                  type="button"
                  className="og-btn-primary hover-lift"
                  style={{ width: '100%', padding: '12px', fontSize: '0.95rem' }}
                  onClick={handleRequestToJoin}
                >
                  <UserPlus size={18} /> Request to Join Room
                </button>
              )}

              {/* 2. REQUEST_PENDING: Waiting for Host */}
              {workflowState === 'REQUEST_PENDING' && (
                <div style={{ padding: '20px', background: 'rgba(255,255,255,0.04)', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <div style={{ width: '32px', height: '32px', border: '3px solid rgba(220,38,38,0.2)', borderTopColor: 'var(--brand-red)', borderRadius: '50%', animation: 'spin 0.8s linear infinite', margin: '0 auto 12px' }} />
                  <p style={{ margin: 0, fontWeight: 700, color: '#fff', fontSize: '1.05rem' }}>Request Sent to Host</p>
                  <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', display: 'block', marginTop: '4px' }}>
                    Waiting for <strong>{guestInvite.hostName}</strong> to approve your admission...
                  </span>
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'block', marginTop: '8px' }}>
                    You will automatically enter the room as soon as the host accepts.
                  </span>
                </div>
              )}

              {/* 3. APPROVED: Acceptance confirmed */}
              {workflowState === 'APPROVED' && (
                <div style={{ padding: '20px', background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.3)', borderRadius: '12px', color: '#4ade80' }}>
                  <Check size={28} style={{ margin: '0 auto 8px', display: 'block' }} />
                  <p style={{ margin: 0, fontWeight: 700, fontSize: '1.05rem' }}>Admission Approved!</p>
                  <span style={{ fontSize: '0.85rem', color: '#cbd5e1', display: 'block', marginTop: '4px' }}>
                    {guestInvite.hostName} accepted your request. Transitioning into the room...
                  </span>
                </div>
              )}

              {/* 4. JOINING: Loading session */}
              {workflowState === 'JOINING' && (
                <div style={{ padding: '20px', background: 'rgba(56,189,248,0.1)', border: '1px solid rgba(56,189,248,0.25)', borderRadius: '12px', color: '#38bdf8' }}>
                  <div style={{ width: '32px', height: '32px', border: '3px solid rgba(56,189,248,0.2)', borderTopColor: '#38bdf8', borderRadius: '50%', animation: 'spin 0.8s linear infinite', margin: '0 auto 12px' }} />
                  <p style={{ margin: 0, fontWeight: 700, fontSize: '1.05rem' }}>Entering Listening Room...</p>
                  <span style={{ fontSize: '0.85rem', color: '#cbd5e1', display: 'block', marginTop: '4px' }}>
                    Initializing synchronized audio session with {guestInvite.hostName}...
                  </span>
                </div>
              )}

              {/* 5. REJECTED: Host declined */}
              {workflowState === 'REJECTED' && (
                <div style={{ padding: '20px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '12px', color: '#f87171' }}>
                  <AlertCircle size={28} style={{ margin: '0 auto 8px', display: 'block' }} />
                  <p style={{ margin: 0, fontWeight: 700, fontSize: '1.05rem' }}>Admission Request Declined</p>
                  <span style={{ fontSize: '0.85rem', color: '#cbd5e1', display: 'block', marginTop: '4px' }}>
                    The host declined your request to join this session.
                  </span>
                  <button
                    type="button"
                    className="og-btn-secondary"
                    style={{ marginTop: '14px', width: '100%' }}
                    onClick={() => setWorkflowState('INVITED')}
                  >
                    Request Again
                  </button>
                </div>
              )}

              {/* 6. EXPIRED / REVOKED */}
              {workflowState === 'EXPIRED' && (
                <div style={{ padding: '20px', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.3)', borderRadius: '12px', color: '#fbbf24' }}>
                  <AlertCircle size={28} style={{ margin: '0 auto 8px', display: 'block' }} />
                  <p style={{ margin: 0, fontWeight: 700, fontSize: '1.05rem' }}>Invitation Expired or Revoked</p>
                  <span style={{ fontSize: '0.85rem', color: '#cbd5e1', display: 'block', marginTop: '4px' }}>
                    {workflowError || 'This invitation is no longer active. Please request a fresh invitation link from the host.'}
                  </span>
                  <button
                    type="button"
                    className="og-btn-secondary"
                    style={{ marginTop: '14px', width: '100%' }}
                    onClick={() => navigate('/friends')}
                  >
                    Go to Listening Rooms
                  </button>
                </div>
              )}

              {/* 7. ROOM_FULL (Capacity 10/10) */}
              {workflowState === 'ROOM_FULL' && (
                <div style={{ padding: '20px', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.3)', borderRadius: '12px', color: '#fbbf24' }}>
                  <Users size={28} style={{ margin: '0 auto 8px', display: 'block' }} />
                  <p style={{ margin: 0, fontWeight: 700, fontSize: '1.05rem' }}>Listening Room Full (10/10)</p>
                  <span style={{ fontSize: '0.85rem', color: '#cbd5e1', display: 'block', marginTop: '4px' }}>
                    This room has reached its maximum capacity of 10 participants.
                  </span>
                  <button
                    type="button"
                    className="og-btn-secondary"
                    style={{ marginTop: '14px', width: '100%' }}
                    onClick={() => navigate('/friends')}
                  >
                    Explore OG MUSIC
                  </button>
                </div>
              )}

              {/* 8. FAILED: Error with real Retry Joining Room action */}
              {workflowState === 'FAILED' && (
                <div style={{ padding: '20px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '12px', color: '#f87171' }}>
                  <AlertCircle size={28} style={{ margin: '0 auto 8px', display: 'block' }} />
                  <p style={{ margin: 0, fontWeight: 700, fontSize: '1.05rem' }}>Connection Failed</p>
                  <span style={{ fontSize: '0.85rem', color: '#cbd5e1', display: 'block', marginTop: '4px' }}>
                    {workflowError || 'Unable to join the listening room.'}
                  </span>
                  <button
                    type="button"
                    className="og-btn-primary hover-lift"
                    style={{ marginTop: '14px', width: '100%' }}
                    onClick={handleRetryJoin}
                    disabled={isJoiningRoom}
                  >
                    <RefreshCw size={16} /> {isJoiningRoom ? 'Connecting...' : 'Retry Joining Room'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const participantsList = activeRoom ? Object.values(activeRoom.participants || {}) : [];
  const isOnline = (lastHeartbeat?: number) => Date.now() - (lastHeartbeat || 0) < 30000;
  const friendBadgeCount = incomingFriendRequests.length;
  const roomBadgeCount = isHost ? pendingRequests.length + controlRequests.length : 0;

  /** One simple word + icon describing what the music is doing right now. */
  const renderPlayState = () => {
    if (!activeRoom?.currentTrack) return null;
    const pill = (color: string, icon: React.ReactNode, text: string) => (
      <span className="fr-state-pill" style={{ color, borderColor: color }}>{icon} {text}</span>
    );
    if (activeRoom.playbackState === 'paused') return pill('#cbd5e1', <Pause size={16} />, 'Paused');
    switch (player.playbackVerifiedState) {
      case 'PLAYING':
        return !isHost && !isSynced
          ? pill('#facc15', <RefreshCw size={16} />, 'Catching up…')
          : pill('#4ade80', <Volume2 size={16} />, 'Playing');
      case 'FAILED':
        return isHost
          ? pill('#ef4444', <AlertCircle size={16} />, 'Cannot play this song')
          : (
            <button type="button" className="fr-big-btn fr-big-btn-red" onClick={() => player.unlockAudio()}>
              <Volume2 size={22} /> Tap to hear
            </button>
          );
      default:
        return pill('#38bdf8', <RefreshCw size={16} className="animate-spin" />, 'Loading…');
    }
  };

  const yesNoButtons = (onYes: () => void, onNo: () => void, yesLabel = 'Yes', noLabel = 'No') => (
    <div className="fr-yes-no">
      <button type="button" className="fr-round-btn fr-round-yes" onClick={onYes} aria-label={yesLabel} title={yesLabel}>
        <Check size={26} strokeWidth={3} />
      </button>
      <button type="button" className="fr-round-btn fr-round-no" onClick={onNo} aria-label={noLabel} title={noLabel}>
        <X size={26} strokeWidth={3} />
      </button>
    </div>
  );

  const avatar = (name?: string, photo?: string, size = 44) => (
    <div className="participant-avatar" style={{ width: size, height: size, fontSize: size * 0.4, flexShrink: 0 }}>
      {photo ? (
        <img src={photo} alt="" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} />
      ) : (
        (name || 'U').charAt(0).toUpperCase()
      )}
    </div>
  );

  return (
    <div className="friends-page-container">
      {/* Two big tabs */}
      <div className="friends-nav-tabs fr-tabs">
        <button
          type="button"
          className={`friends-tab-btn ${activeTab === 'room' ? 'active' : ''}`}
          onClick={() => setActiveTab('room')}
        >
          <Headphones size={22} /> Listen Together
          {activeRoom && <span className="status-pulse-dot" style={{ width: '8px', height: '8px' }} />}
          {roomBadgeCount > 0 && <span className="friends-badge" style={{ background: 'var(--brand-red)' }}>{roomBadgeCount}</span>}
        </button>
        <button
          type="button"
          className={`friends-tab-btn ${activeTab === 'friends' ? 'active' : ''}`}
          onClick={() => setActiveTab('friends')}
        >
          <Users size={22} /> Friends
          {friendBadgeCount > 0 && <span className="friends-badge" style={{ background: 'var(--brand-red)' }}>{friendBadgeCount}</span>}
        </button>
      </div>

      {/* ================= LISTEN TOGETHER ================= */}
      {activeTab === 'room' && !activeRoom && (
        <div className="friends-card fr-start-card">
          <div className="fr-hero-icons" aria-hidden="true">
            <Users size={44} />
            <Headphones size={56} />
            <Music2 size={44} />
          </div>
          <h2 className="fr-title">Listen with friends</h2>
          <p className="fr-sub">Same song, same time, on every phone.</p>
          <button type="button" className="fr-big-btn fr-big-btn-red" onClick={handleStartRoom} disabled={isCreatingRoom}>
            {isCreatingRoom ? <RefreshCw size={24} className="animate-spin" /> : <Play size={24} fill="currentColor" />}
            {isCreatingRoom ? 'Starting…' : 'Start'}
          </button>
        </div>
      )}

      {activeTab === 'room' && activeRoom && (
        <div className="fr-stack">
          {/* Room header: name + leave/end */}
          <div className="friends-card fr-row-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
              {avatar(activeRoom.hostName, activeRoom.hostPhotoURL, 48)}
              <div style={{ minWidth: 0 }}>
                <p className="fr-room-name">{activeRoom.name}</p>
                <span className="active-room-status-badge"><span className="status-pulse-dot" /> LIVE</span>
              </div>
            </div>
            <button
              type="button"
              className="fr-big-btn fr-big-btn-outline-red"
              onClick={isHost ? endActiveRoom : leaveActiveRoom}
              aria-label={isHost ? 'End for everyone' : 'Leave'}
            >
              <LogOut size={22} /> {isHost ? 'End' : 'Leave'}
            </button>
          </div>

          {/* Listener: the phone needs one tap before it is allowed to play sound */}
          {!isHost && !player.isAudioUnlocked && (
            <button type="button" className="fr-big-btn fr-big-btn-red fr-full" onClick={() => player.unlockAudio()}>
              <Volume2 size={26} /> Tap to hear the music
            </button>
          )}

          {/* Host: people waiting to join, and people asking to control the music */}
          {isHost && (pendingRequests.length > 0 || controlRequests.length > 0) && (
            <div className="friends-card fr-attention">
              {pendingRequests.map((req) => (
                <div key={req.id} className="fr-person-row">
                  <div className="fr-person-left">
                    {avatar(req.userDisplayName, req.userPhotoURL)}
                    <div style={{ minWidth: 0 }}>
                      <p className="fr-person-name">{req.userDisplayName}</p>
                      <span className="fr-person-note"><UserPlus size={15} /> wants to join</span>
                    </div>
                  </div>
                  {yesNoButtons(() => acceptJoinRequest(req), () => rejectJoinRequest(req), 'Let in', 'Say no')}
                </div>
              ))}
              {controlRequests.map((p) => (
                <div key={p.id} className="fr-person-row">
                  <div className="fr-person-left">
                    {avatar(p.displayName, p.photoURL)}
                    <div style={{ minWidth: 0 }}>
                      <p className="fr-person-name">{p.displayName}</p>
                      <span className="fr-person-note"><Hand size={15} /> wants to control music</span>
                    </div>
                  </div>
                  {yesNoButtons(
                    () => setMemberControl(p.id, true).catch(() => showToast('Could not allow. Try again.', 'error')),
                    () => setMemberControl(p.id, false).catch(() => {}),
                    'Allow', 'Say no'
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Now playing */}
          <div className="friends-card active-room-box">
            {activeRoom.currentTrack ? (
              <div className="fr-now-playing">
                <img
                  src={activeRoom.currentTrack.coverUrl || '/placeholder.png'}
                  alt=""
                  className="fr-now-cover"
                />
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <p className="fr-now-title">{activeRoom.currentTrack.title}</p>
                  <p className="fr-now-artist">{activeRoom.currentTrack.artistName}</p>
                  <div className="fr-progress">
                    <span>{formatDuration(player.currentTime)}</span>
                    <div className="fr-progress-track">
                      <div
                        className="fr-progress-fill"
                        style={{ width: `${Math.min(100, (player.currentTime / (player.duration || activeRoom.currentTrack.duration || 1)) * 100)}%` }}
                      />
                    </div>
                    <span>{formatDuration(player.duration || activeRoom.currentTrack.duration || 0)}</span>
                  </div>
                  <div>{renderPlayState()}</div>
                </div>
              </div>
            ) : (
              <div className="fr-empty-song">
                <Music2 size={40} />
                <span>{canControl ? 'Pick any song to play for everyone' : 'Waiting for a song…'}</span>
                {canControl && (
                  <button type="button" className="fr-big-btn fr-big-btn-red" onClick={() => navigate('/search')}>
                    <Search size={22} /> Find a song
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Listener: ask the host for control */}
          {!isHost && (
            <div className="friends-card fr-row-card">
              {canControl ? (
                <>
                  <div className="fr-person-left">
                    <div className="fr-icon-circle" style={{ background: 'rgba(74,222,128,0.18)', color: '#4ade80' }}>
                      <SlidersHorizontal size={24} />
                    </div>
                    <div>
                      <p className="fr-person-name">You can control the music</p>
                      <span className="fr-person-note"><SkipBack size={14} /> <Play size={14} /> <SkipForward size={14} /> or tap any song</span>
                    </div>
                  </div>
                  <button type="button" className="fr-big-btn fr-big-btn-red" onClick={() => navigate('/search')} aria-label="Find a song">
                    <Search size={22} />
                  </button>
                </>
              ) : hasAskedForControl ? (
                <>
                  <div className="fr-person-left">
                    <div className="fr-icon-circle" style={{ background: 'rgba(250,204,21,0.18)', color: '#facc15' }}>
                      <Hourglass size={24} />
                    </div>
                    <div>
                      <p className="fr-person-name">Asked the host…</p>
                      <span className="fr-person-note">Waiting for yes</span>
                    </div>
                  </div>
                  <button type="button" className="fr-big-btn fr-big-btn-ghost" onClick={() => cancelControlAsk().catch(() => {})} aria-label="Cancel">
                    <X size={22} />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="fr-big-btn fr-big-btn-red fr-full"
                  onClick={() => askForControl().then(() => showToast('Asked the host', 'success')).catch(() => showToast('Could not ask. Try again.', 'error'))}
                >
                  <Hand size={26} /> Ask to control music
                </button>
              )}
            </div>
          )}

          {/* Host: invite */}
          {isHost && (
            <div className="friends-card">
              <p className="fr-section-label"><UserPlus size={18} /> Invite</p>
              <div className="fr-invite-buttons">
                <button type="button" className="og-btn-whatsapp fr-big-btn" onClick={shareOnWhatsApp}>
                  <MessageCircle size={24} /> WhatsApp
                </button>
                <button type="button" className="fr-big-btn fr-big-btn-ghost" onClick={handleCopy}>
                  {copied ? <Check size={24} color="#4ade80" /> : <Copy size={24} />} {copied ? 'Copied' : 'Copy link'}
                </button>
              </div>
            </div>
          )}

          {/* People in the room */}
          <div className="friends-card">
            <p className="fr-section-label"><Users size={18} /> People ({participantsList.length})</p>
            <div className="fr-people">
              {participantsList.map((p) => {
                const online = isOnline(p.lastHeartbeat);
                const isRoomHost = p.id === activeRoom.hostId;
                const isMe = p.id === user.id;
                return (
                  <div key={p.id} className="fr-person-row">
                    <div className="fr-person-left">
                      <div style={{ position: 'relative' }}>
                        {avatar(p.displayName, p.photoURL)}
                        <span className="fr-online-dot" style={{ background: online ? '#22c55e' : '#64748b' }} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <p className="fr-person-name">{p.displayName || 'Friend'}{isMe ? ' (you)' : ''}</p>
                        <span className="fr-person-note">
                          {isRoomHost ? <><Crown size={15} color="#f59e0b" /> Host</>
                            : p.canControl ? <><SlidersHorizontal size={15} color="#4ade80" /> Can control</>
                            : <><Headphones size={15} /> Listening</>}
                        </span>
                      </div>
                    </div>
                    {isHost && !isRoomHost && (
                      <div className="fr-yes-no">
                        <button
                          type="button"
                          className={`fr-chip-btn ${p.canControl ? 'on' : ''}`}
                          onClick={() => setMemberControl(p.id, !p.canControl).catch(() => showToast('Could not change. Try again.', 'error'))}
                          aria-pressed={Boolean(p.canControl)}
                          title={p.canControl ? 'Take back control' : 'Let them control music'}
                        >
                          <SlidersHorizontal size={18} /> {p.canControl ? 'On' : 'Off'}
                        </button>
                        <button
                          type="button"
                          className="fr-round-btn fr-round-ghost"
                          onClick={() => kickParticipant(p.id)}
                          aria-label="Remove from room"
                          title="Remove from room"
                        >
                          <X size={20} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {isHost && participantsList.length > 1 && (
              <p className="fr-hint"><SlidersHorizontal size={14} /> On = they can also play, pause and change songs</p>
            )}
          </div>

          {/* Up next */}
          {activeRoom.queue && activeRoom.queue.length > (activeRoom.queueIndex ?? 0) + 1 && (
            <div className="friends-card">
              <p className="fr-section-label"><ListMusic size={18} /> Up next</p>
              <div className="fr-queue">
                {activeRoom.queue.slice((activeRoom.queueIndex ?? 0) + 1, (activeRoom.queueIndex ?? 0) + 11).map((item, i) => {
                  const absoluteIndex = (activeRoom.queueIndex ?? 0) + 1 + i;
                  return (
                    <div
                      key={item.id || absoluteIndex}
                      className="fr-queue-row"
                      onClick={canControl ? () => player.jumpToQueue(absoluteIndex) : undefined}
                      style={{ cursor: canControl ? 'pointer' : 'default' }}
                    >
                      <img src={item.song.coverUrl || '/placeholder.png'} alt="" />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <p className="fr-queue-title">{item.song.title}</p>
                        <p className="fr-queue-artist">{item.song.artistName}</p>
                      </div>
                      {canControl && <Play size={18} />}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <RoomChat />
        </div>
      )}

      {/* ================= FRIENDS ================= */}
      {activeTab === 'friends' && (
        <div className="fr-stack">
          {/* New friend requests */}
          {incomingFriendRequests.length > 0 && (
            <div className="friends-card fr-attention">
              {incomingFriendRequests.map((req) => (
                <div key={req.id} className="fr-person-row">
                  <div className="fr-person-left">
                    {avatar(req.fromName, req.fromPhotoURL)}
                    <div style={{ minWidth: 0 }}>
                      <p className="fr-person-name">{req.fromName}</p>
                      <span className="fr-person-note"><UserPlus size={15} /> wants to be friends</span>
                    </div>
                  </div>
                  {yesNoButtons(
                    () => respondToFriendRequest(req, true).catch(err => showToast(err?.message || 'Could not accept', 'error')),
                    () => respondToFriendRequest(req, false).catch(() => {}),
                    'Accept', 'Say no'
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Add a friend */}
          <div className="friends-card">
            <p className="fr-section-label"><UserPlus size={18} /> Add a friend</p>
            <form onSubmit={handleSendFriendRequest} className="fr-add-form">
              <div className="fr-input-wrap">
                <Mail size={20} />
                <input
                  type="email"
                  required
                  value={friendEmail}
                  onChange={(e) => setFriendEmail(e.target.value)}
                  placeholder="friend@gmail.com"
                  aria-label="Friend's email"
                />
              </div>
              <button type="submit" className="fr-big-btn fr-big-btn-red" disabled={isSendingFriendReq} aria-label="Send">
                {isSendingFriendReq ? <RefreshCw size={22} className="animate-spin" /> : <Send size={22} />}
              </button>
            </form>
            {friendReqMsg && (
              <p className="fr-hint" style={{ color: friendReqMsg.ok ? '#4ade80' : '#ef4444' }}>
                {friendReqMsg.ok ? <Check size={16} /> : <AlertCircle size={16} />} {friendReqMsg.text}
              </p>
            )}
            <button type="button" className="og-btn-whatsapp fr-big-btn fr-full" onClick={shareOnWhatsApp}>
              <MessageCircle size={22} /> Invite on WhatsApp
            </button>
          </div>

          {/* Friend list */}
          <div className="friends-card">
            <p className="fr-section-label"><Users size={18} /> My friends ({friends.length})</p>
            {friends.length === 0 && outgoingFriendRequests.length === 0 ? (
              <div className="fr-empty-song">
                <Users size={40} />
                <span>No friends yet</span>
              </div>
            ) : (
              <div className="fr-people">
                {friends.map((f) => (
                  <div key={f.id} className="fr-person-row">
                    <div className="fr-person-left">
                      {avatar(f.displayName, f.photoURL)}
                      <div style={{ minWidth: 0 }}>
                        <p className="fr-person-name">{f.displayName}</p>
                        <span className="fr-person-note">{f.email}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="fr-round-btn fr-round-ghost"
                      onClick={() => removeFriend(f.id)}
                      aria-label="Remove friend"
                      title="Remove friend"
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>
                ))}
                {outgoingFriendRequests.map((r) => (
                  <div key={r.id} className="fr-person-row" style={{ opacity: 0.75 }}>
                    <div className="fr-person-left">
                      <div className="fr-icon-circle"><Hourglass size={20} /></div>
                      <div style={{ minWidth: 0 }}>
                        <p className="fr-person-name">{r.toEmail}</p>
                        <span className="fr-person-note">Waiting for yes</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="fr-round-btn fr-round-ghost"
                      onClick={() => cancelFriendRequest(r.id)}
                      aria-label="Cancel request"
                      title="Cancel request"
                    >
                      <X size={18} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
