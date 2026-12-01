import { useState, useEffect, useRef } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import {
  Users,
  LogIn,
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
  Clock,
  Pencil,
  KeyRound,
  LogIn as JoinIcon,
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
    joinWithCode,
    newRoomCode,
    renameRoom,
  } = useFriends();

  const [friendEmail, setFriendEmail] = useState('');
  // Room name editing (host)
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  // Join with a 4-digit code
  const [codeInput, setCodeInput] = useState('');
  const [codeJoining, setCodeJoining] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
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
        // Join right away (no waiting on a confirmation animation)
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
        }, 0);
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
        // Join right away (no waiting on a confirmation animation)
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
        }, 0);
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
      // Show the host's current name (the invite keeps the name from when it was made)
      const liveHostName = room?.participants?.[inv.hostId]?.displayName;
      if (isMounted && liveHostName && liveHostName !== inv.hostName) {
        setGuestInvite({ ...inv, hostName: liveHostName });
      }
      if (!room || room.status !== 'active') {
        // The host has closed this room: say so (and offer the room code) instead of waiting forever
        setWorkflowState('EXPIRED');
        setWorkflowError('This room has ended.');
        return;
      }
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

      // Check existing join request. Only an answer for the room session running now counts:
      // an old "accepted" / "rejected" (the room id is reused) is thrown away, so the guest
      // always asks again and the host always decides.
      let existingReq = await friendsService.getMyRequest(inv.roomId, user.id);
      const roomLive = Boolean(room && room.status === 'active');
      const isMember = Boolean(room?.participants?.[user.id]);
      if (existingReq && (!roomLive || (existingReq.status === 'accepted' && !isMember))) {
        await friendsService.forgetMyRequest(inv.roomId, user.id).catch(() => {});
        existingReq = null;
      }
      if (!isMounted) return;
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
        <div className="friends-card fr-start-card" style={{ marginTop: '24px', width: '100%', maxWidth: '480px' }}>
          {guestInvite ? (
            <div className="participant-avatar" style={{ width: 80, height: 80, fontSize: '2rem' }} aria-hidden="true">
              {guestInvite.hostName.charAt(0).toUpperCase()}
            </div>
          ) : (
            <div className="fr-hero-icons" aria-hidden="true">
              <Users size={44} />
              <Headphones size={56} />
              <Music2 size={44} />
            </div>
          )}
          <h2 className="fr-title">
            {guestInvite ? `${guestInvite.hostName} invited you` : 'Listen with friends'}
          </h2>
          <p className="fr-sub">Sign in first</p>
          <button
            type="button"
            className="fr-big-btn fr-big-btn-red fr-full"
            onClick={() => navigate('/login', { state: { from: returnPath } })}
          >
            <LogIn size={24} /> Sign in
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

  // Join with the 4-digit room code (used on the Start screen, the invite screen and expired links)
  const codeJoinForm = (
    <>
      <form
        className="fr-code-join"
        onSubmit={async (e) => {
          e.preventDefault();
          if (codeJoining) return;
          setCodeError(null);
          setCodeJoining(true);
          try {
            await joinWithCode(codeInput);
            setCodeInput('');
            setGuestInvite(null);
            setWorkflowState('JOINED');
            if (token) navigate('/friends', { replace: true });
          } catch (err) {
            setCodeError(err instanceof Error ? err.message : 'Could not join. Try again.');
          } finally {
            setCodeJoining(false);
          }
        }}
      >
        <input
          value={codeInput}
          onChange={(e) => { setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 4)); setCodeError(null); }}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="• • • •"
          aria-label="4-digit room code"
          className="fr-code-input"
          maxLength={4}
        />
        <button type="submit" className="fr-big-btn fr-big-btn-red" disabled={codeJoining || codeInput.length !== 4}>
          {codeJoining ? <RefreshCw size={22} className="animate-spin" /> : <JoinIcon size={22} />}
          {codeJoining ? 'Joining…' : 'Join'}
        </button>
      </form>
      {codeError && <p className="fr-code-error" role="alert">{codeError}</p>}
    </>
  );

  // Opened an invite link: show the invite (or why it can't open) — never the host's Start screen
  if (inviteToken && !guestInvite && workflowState !== 'JOINED' && !activeRoom) {
    const broken = workflowState === 'EXPIRED' || workflowState === 'FAILED';
    return (
      <div className="friends-page-container">
        <div className="friends-card fr-start-card" style={{ marginTop: '24px', width: '100%', maxWidth: '480px' }}>
          {broken ? (
            <>
              <Clock size={48} color="#fbbf24" />
              <h2 className="fr-title">This invite link has expired</h2>
              <p className="fr-sub">Ask your friend for the 4-digit room code and type it here</p>
              {codeJoinForm}
            </>
          ) : (
            <>
              <RefreshCw size={44} className="animate-spin" color="var(--brand-red)" />
              <h2 className="fr-title">Opening the invite…</h2>
            </>
          )}
        </div>
      </div>
    );
  }

  // If viewing an invitation as a guest user:
  if (guestInvite && workflowState !== 'JOINED' && (!activeRoom || activeRoom.id !== guestInvite.roomId)) {
    const isHostOfInvite = guestInvite.hostId === user.id;

    /** One big icon + one short line for each step of joining. */
    const stateBlock = (icon: React.ReactNode, color: string, text: string, detail?: string | null) => (
      <div className="fr-empty-song" style={{ color }} role="status" aria-live="polite" title={detail || undefined}>
        {icon}
        <span style={{ fontSize: '1.2rem', fontWeight: 800 }}>{text}</span>
      </div>
    );

    const goHomeButton = (
      <button type="button" className="fr-big-btn fr-big-btn-ghost fr-full" onClick={() => navigate('/friends')}>
        <Headphones size={24} /> OK
      </button>
    );

    return (
      <div className="friends-page-container">
        <div className="friends-card fr-start-card" style={{ marginTop: '24px', width: '100%', maxWidth: '480px' }}>
          <div className="participant-avatar" style={{ width: 80, height: 80, fontSize: '2rem' }} aria-hidden="true">
            {guestInvite.hostName.charAt(0).toUpperCase()}
          </div>
          <h2 className="fr-title">{guestInvite.hostName}</h2>
          <p className="fr-sub"><Headphones size={18} style={{ verticalAlign: 'middle' }} /> {guestInvite.roomTitle}</p>

          {isHostOfInvite ? (
            <>
              {stateBlock(<Crown size={48} />, '#f59e0b', 'This is your room')}
              <button type="button" className="fr-big-btn fr-big-btn-red fr-full" onClick={() => navigate('/friends')}>
                <Play size={24} fill="currentColor" /> Open
              </button>
            </>
          ) : (
            <div className="fr-stack">
              {/* 1. INVITED: Request to Join (or skip the wait with the room code) */}
              {workflowState === 'INVITED' && (
                <>
                  <button type="button" className="fr-big-btn fr-big-btn-red fr-full" onClick={handleRequestToJoin}>
                    <UserPlus size={26} /> Ask to join
                  </button>
                  <div className="fr-or"><span>have the room code? join straight away</span></div>
                  {codeJoinForm}
                </>
              )}

              {/* 2. REQUEST_PENDING: Waiting for Host */}
              {workflowState === 'REQUEST_PENDING' &&
                stateBlock(<Hourglass size={48} className="animate-pulse" />, '#facc15', 'Waiting for the host…')}

              {/* 3. APPROVED: Acceptance confirmed */}
              {workflowState === 'APPROVED' &&
                stateBlock(<Check size={48} strokeWidth={3} />, '#4ade80', 'You are in!')}

              {/* 4. JOINING: Loading session */}
              {workflowState === 'JOINING' &&
                stateBlock(<RefreshCw size={48} className="animate-spin" />, '#38bdf8', 'Joining…')}

              {/* 5. REJECTED: Host declined */}
              {workflowState === 'REJECTED' && (
                <>
                  {stateBlock(<X size={48} strokeWidth={3} />, '#f87171', 'The host said no')}
                  <button type="button" className="fr-big-btn fr-big-btn-ghost fr-full" onClick={() => setWorkflowState('INVITED')}>
                    <RefreshCw size={24} /> Ask again
                  </button>
                </>
              )}

              {/* 6. EXPIRED / REVOKED */}
              {workflowState === 'EXPIRED' && (
                <>
                  {stateBlock(<Clock size={48} />, '#fbbf24', 'This link has expired', workflowError)}
                  <p className="fr-sub">Ask your friend for the 4-digit room code</p>
                  {codeJoinForm}
                </>
              )}

              {/* 7. ROOM_FULL */}
              {workflowState === 'ROOM_FULL' && (
                <>
                  {stateBlock(<Users size={48} />, '#fbbf24', 'Room is full')}
                  {goHomeButton}
                </>
              )}

              {/* 8. FAILED: Error with real Retry action */}
              {workflowState === 'FAILED' && (
                <>
                  {stateBlock(<AlertCircle size={48} />, '#f87171', 'Something went wrong', workflowError)}
                  <button
                    type="button"
                    className="fr-big-btn fr-big-btn-red fr-full"
                    onClick={handleRetryJoin}
                    disabled={isJoiningRoom}
                  >
                    <RefreshCw size={24} className={isJoiningRoom ? 'animate-spin' : undefined} /> {isJoiningRoom ? 'Joining…' : 'Retry'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Host first, then you, then everyone else (in the order they joined)
  const participantsList = activeRoom
    ? Object.values(activeRoom.participants || {}).sort((a, b) => {
        const rank = (id: string) => (id === activeRoom.hostId ? 0 : id === user?.id ? 1 : 2);
        return rank(a.id) - rank(b.id) || (a.joinedAt || 0) - (b.joinedAt || 0);
      })
    : [];
  // Always show the host's CURRENT name and photo (the room keeps an old copy from when it started)
  const liveHost = activeRoom?.participants?.[activeRoom.hostId];
  const hostName = liveHost?.displayName || activeRoom?.hostName || 'Host';
  const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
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

          <div className="fr-or"><span>or join a friend's room with its code</span></div>
          {codeJoinForm}
        </div>
      )}

      {activeTab === 'room' && activeRoom && (
        <div className="fr-stack">
          {/* Room header: name (host can rename), room code (host), then everyone in the room */}
          <div className="friends-card fr-room-head">
            <div className="fr-room-head-top">
              <div style={{ minWidth: 0, flex: 1 }}>
                {isHost && editingName ? (
                  <form
                    className="fr-rename"
                    onSubmit={(e) => {
                      e.preventDefault();
                      renameRoom(nameDraft)
                        .then(() => setEditingName(false))
                        .catch(err => showToast(err?.message || 'Could not rename. Try again.', 'error'));
                    }}
                  >
                    <input
                      autoFocus
                      value={nameDraft}
                      maxLength={40}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Escape') setEditingName(false); }}
                      aria-label="Room name"
                      placeholder="Room name"
                    />
                    <button type="submit" className="fr-icon-btn fr-icon-btn-green" aria-label="Save name"><Check size={20} /></button>
                    <button type="button" className="fr-icon-btn" aria-label="Cancel" onClick={() => setEditingName(false)}><X size={20} /></button>
                  </form>
                ) : (
                  <button
                    type="button"
                    className="fr-room-title"
                    disabled={!isHost}
                    onClick={() => { setNameDraft(activeRoom.customName ? activeRoom.name : ''); setEditingName(true); }}
                    aria-label={isHost ? 'Rename room' : undefined}
                  >
                    <span className="fr-room-name">
                      {activeRoom.customName ? activeRoom.name : isHost ? 'Your room' : `${firstName(hostName)}'s room`}
                    </span>
                    {isHost && <Pencil size={16} className="fr-room-title-pen" />}
                  </button>
                )}
                <span className="active-room-status-badge"><span className="status-pulse-dot" /> LIVE</span>
              </div>
              <button
                type="button"
                className="fr-leave-btn"
                onClick={isHost ? endActiveRoom : leaveActiveRoom}
                aria-label={isHost ? 'End for everyone' : 'Leave'}
              >
                <LogOut size={18} /> {isHost ? 'End' : 'Leave'}
              </button>
            </div>

            {isHost && (
              <div className="fr-code-row">
                <div style={{ minWidth: 0 }}>
                  <p className="fr-code-label"><KeyRound size={15} /> Room code</p>
                  <p className="fr-code-hint">Friends type this to join</p>
                </div>
                <button
                  type="button"
                  className="fr-code-digits"
                  disabled={!activeRoom.joinCode}
                  onClick={async () => {
                    if (!activeRoom.joinCode) return;
                    try { await navigator.clipboard.writeText(activeRoom.joinCode); setCodeCopied(true); setTimeout(() => setCodeCopied(false), 1800); } catch { /* ignore */ }
                  }}
                  aria-label={activeRoom.joinCode ? `Room code ${activeRoom.joinCode.split('').join(' ')}, tap to copy` : 'Making a code'}
                >
                  {activeRoom.joinCode ? (codeCopied ? 'Copied' : activeRoom.joinCode) : '····'}
                </button>
                <button
                  type="button"
                  className="fr-icon-btn"
                  onClick={() => newRoomCode().then(() => showToast('New code ready', 'success')).catch(err => showToast(err?.message || 'Try again', 'error'))}
                  aria-label="New code"
                  title="New code (the old one stops working)"
                >
                  <RefreshCw size={18} />
                </button>
              </div>
            )}

            <p className="fr-people-title"><Users size={17} /> People ({participantsList.length})</p>
            <div className="fr-people">
              {participantsList.map((p) => {
                const online = isOnline(p.lastHeartbeat);
                const isRoomHost = p.id === activeRoom.hostId;
                const isMe = p.id === user.id;
                return (
                  <div key={p.id} className="fr-person-row">
                    <div className="fr-person-left">
                      <div style={{ position: 'relative' }}>
                        {avatar(p.displayName, p.photoURL, 40)}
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
            {isHost && participantsList.length === 1 && (
              <p className="fr-hint">Share the code or the WhatsApp link below to bring friends in</p>
            )}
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
                    <div className="fr-icon-circle fr-icon-circle-sm" style={{ background: 'rgba(74,222,128,0.18)', color: '#4ade80' }}>
                      <SlidersHorizontal size={20} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <p className="fr-person-name fr-wrap">You can control the music</p>
                      <span className="fr-person-note"><SkipBack size={14} /> <Play size={14} /> <SkipForward size={14} /> or tap any song</span>
                    </div>
                  </div>
                  <button type="button" className="fr-round-btn fr-round-red" onClick={() => navigate('/search')} aria-label="Find a song" title="Find a song">
                    <Search size={20} />
                  </button>
                </>
              ) : hasAskedForControl ? (
                <>
                  <div className="fr-person-left">
                    <div className="fr-icon-circle" style={{ background: 'rgba(250,204,21,0.18)', color: '#facc15' }}>
                      <Hourglass size={24} />
                    </div>
                    <div style={{ minWidth: 0 }}>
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
