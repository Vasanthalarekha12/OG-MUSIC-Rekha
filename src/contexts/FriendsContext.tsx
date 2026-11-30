import { createContext, useContext, useState, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { usePlayer } from './PlayerContext';
import type { RemoteControlRequest } from './PlayerContext';
import { showToast } from '../components/ui/Toast';
import { friendsService, getServerClockOffset, toMillis } from '../services/friends/friendsService';
import type { User, Song } from '../types';
import type {
  ListeningRoom,
  RoomInvitation,
  RoomJoinRequest,
  FriendRequest,
  RoomMessage,
  RoomParticipant,
  RoomControlCommand,
} from '../types/friends';

interface FriendsContextType {
  activeRoom: ListeningRoom | null;
  isHost: boolean;
  isListener: boolean;
  /** Host, or a member the host allowed to control the music. */
  canControl: boolean;
  /** This member has asked the host for control and is waiting. */
  hasAskedForControl: boolean;
  /** Members waiting for the host to allow them control (host only). */
  controlRequests: RoomParticipant[];
  askForControl: () => Promise<void>;
  cancelControlAsk: () => Promise<void>;
  setMemberControl: (participantId: string, allowed: boolean) => Promise<void>;
  isSynced: boolean;
  syncDrift: number;
  friends: User[];
  pendingRequests: RoomJoinRequest[];
  sentInvitations: RoomInvitation[];
  activeInvitation: RoomInvitation | null;
  inviteLink: string;
  joinRequestStatus: 'idle' | 'pending' | 'accepted' | 'rejected';
  
  createRoom: (roomName?: string) => Promise<ListeningRoom>;
  endActiveRoom: () => Promise<void>;
  leaveActiveRoom: () => Promise<void>;
  kickParticipant: (participantId: string) => Promise<void>;
  generateNewInvite: () => Promise<RoomInvitation>;
  revokeInvite: (token: string) => Promise<void>;
  copyInviteLink: () => Promise<boolean>;
  shareOnWhatsApp: () => void;
  requestJoinRoom: (invite: RoomInvitation) => Promise<void>;
  joinRoomSession: (roomId: string) => Promise<boolean>;
  setJoinRequestStatus: (status: 'idle' | 'pending' | 'accepted' | 'rejected') => void;
  acceptJoinRequest: (req: RoomJoinRequest) => Promise<void>;
  rejectJoinRequest: (req: RoomJoinRequest) => Promise<void>;
  removeFriend: (friendId: string) => Promise<void>;
  incomingFriendRequests: FriendRequest[];
  outgoingFriendRequests: FriendRequest[];
  sendFriendRequest: (email: string) => Promise<FriendRequest>;
  respondToFriendRequest: (req: FriendRequest, accept: boolean) => Promise<void>;
  cancelFriendRequest: (requestId: string) => Promise<void>;
  roomMessages: RoomMessage[];
  sendRoomMessage: (text: string) => Promise<void>;
  sendRoomReaction: (emoji: string) => Promise<void>;
}

const FriendsContext = createContext<FriendsContextType | undefined>(undefined);

const ACTIVE_ROOM_KEY = 'og_music_active_room_id';

export const FriendsProvider = ({ children }: { children: ReactNode }) => {
  const { user } = useAuth();
  const player = usePlayer();

  const [activeRoom, setActiveRoom] = useState<ListeningRoom | null>(null);
  const [friends, setFriends] = useState<User[]>([]);
  const [pendingRequests, setPendingRequests] = useState<RoomJoinRequest[]>([]);
  const [sentInvitations, setSentInvitations] = useState<RoomInvitation[]>([]);
  const [activeInvitation, setActiveInvitation] = useState<RoomInvitation | null>(null);
  const [joinRequestStatus, setJoinRequestStatus] = useState<'idle' | 'pending' | 'accepted' | 'rejected'>('idle');
  const [incomingFriendRequests, setIncomingFriendRequests] = useState<FriendRequest[]>([]);
  const [outgoingFriendRequests, setOutgoingFriendRequests] = useState<FriendRequest[]>([]);
  const [roomMessages, setRoomMessages] = useState<RoomMessage[]>([]);
  const [isSynced, setIsSynced] = useState(true);
  const [syncDrift, setSyncDrift] = useState(0);

  const isHost = Boolean(activeRoom && user && activeRoom.hostId === user.id);
  const isListener = Boolean(
    activeRoom && user && activeRoom.hostId !== user.id && activeRoom.participants[user.id]
  );

  const myParticipant = activeRoom && user ? activeRoom.participants?.[user.id] : undefined;
  const canControl = isHost || Boolean(isListener && myParticipant?.canControl);
  const hasAskedForControl = Boolean(isListener && myParticipant?.wantsControl && !myParticipant?.canControl);
  const controlRequests = isHost && activeRoom
    ? Object.values(activeRoom.participants || {}).filter(p => p.id !== activeRoom.hostId && p.wantsControl && !p.canControl)
    : [];

  const isApplyingRemoteSyncRef = useRef(false);

  // Sync listener mode to player to prevent independent queue progression
  useEffect(() => {
    player.setIsListenerMode(isListener);
  }, [isListener, player]);

  // Shared control (listener side): once the host allows it, this member's play/pause/next/seek/
  // song picks are sent to the host's device, which plays them for the whole room.
  const listenerHasControl = Boolean(isListener && myParticipant?.canControl);
  const roomIdForControl = activeRoom?.id;
  const { setRemoteControlSender } = player;
  useEffect(() => {
    if (!listenerHasControl || !roomIdForControl || !user) {
      setRemoteControlSender(null);
      return;
    }
    setRemoteControlSender((request: RemoteControlRequest) => {
      // Long lists: send a 50-song window around the tapped song so the right one plays
      let req = request;
      if (req.action === 'PLAY_LIST' && req.songs.length > 50) {
        const start = Math.max(0, Math.min(req.index - 10, req.songs.length - 50));
        req = { action: 'PLAY_LIST', songs: req.songs.slice(start, start + 50), index: req.index - start };
      }
      const command: RoomControlCommand = {
        ...req,
        id: `${user.id}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        by: user.id,
        byName: user.displayName || (user.email || 'Friend').split('@')[0],
        createdAt: Date.now(),
      };
      friendsService.sendControlCommand(roomIdForControl, command).catch(() => {
        showToast('Could not reach the room. Please try again.', 'error');
      });
    });
    return () => setRemoteControlSender(null);
  }, [listenerHasControl, roomIdForControl, user, setRemoteControlSender]);

  // 1. Restore active room from localStorage on mount / user change
  useEffect(() => {
    if (!user) {
      setActiveRoom(null);
      return;
    }
    const savedRoomId = localStorage.getItem(ACTIVE_ROOM_KEY);
    if (savedRoomId) {
      friendsService.getRoom(savedRoomId).then(room => {
        if (room && room.status === 'active') {
          // Host reopened the app: their player starts silent, so stop telling listeners
          // the room is "playing" (otherwise everyone races ahead of a host who is not playing).
          if (room.hostId === user.id && room.playbackState === 'playing') {
            const elapsed = Math.max(0, (Date.now() - (room.baseTimestamp || Date.now())) / 1000);
            const duration = room.currentTrack?.duration || room.currentTrack?.originalDuration || 0;
            const pos = (room.basePosition || 0) + elapsed;
            friendsService.updatePlaybackState(room.id, user.id, {
              playbackState: 'paused',
              basePosition: duration > 0 ? Math.min(pos, duration) : pos,
              lastCommandId: `host_reconnected_${Date.now()}`,
            }).catch(() => {});
          }
          setActiveRoom(room);
        } else {
          localStorage.removeItem(ACTIVE_ROOM_KEY);
        }
      });
    }
  }, [user]);

  // 2. Real-time subscription to activeRoom
  useEffect(() => {
    if (!activeRoom?.id) return;

    const unsub = friendsService.subscribeToRoom(activeRoom.id, (room) => {
      if (!room || room.status === 'ended') {
        setActiveRoom(null);
        localStorage.removeItem(ACTIVE_ROOM_KEY);
      } else {
        // If listener was removed by host
        if (user && room.hostId !== user.id && !room.participants[user.id]) {
          friendsService.forgetMyRequest(room.id, user.id).catch(() => {});
          setActiveRoom(null);
          localStorage.removeItem(ACTIVE_ROOM_KEY);
        } else {
          setActiveRoom(room);
        }
      }
    }, user?.id);

    return () => unsub();
  }, [activeRoom?.id, user]);

  // 2b. Room chat & reactions (only while the user is a member of the room)
  const isRoomMember = Boolean(activeRoom && user && activeRoom.participants?.[user.id]);
  useEffect(() => {
    if (!activeRoom?.id || !isRoomMember) {
      setRoomMessages([]);
      return;
    }
    return friendsService.subscribeToRoomMessages(activeRoom.id, activeRoom.createdAt || 0, setRoomMessages);
  }, [activeRoom?.id, activeRoom?.createdAt, isRoomMember]);

  // 3. Subscribe to Friends and Pending Requests for current user
  useEffect(() => {
    if (!user) {
      setFriends([]);
      setPendingRequests([]);
      setSentInvitations([]);
      setIncomingFriendRequests([]);
      setOutgoingFriendRequests([]);
      return;
    }

    const unsubFriendReqs = friendsService.subscribeToFriendRequests(
      user,
      setIncomingFriendRequests,
      setOutgoingFriendRequests
    );

    const unsubFriends = friendsService.subscribeToFriends(user.id, (list) => {
      setFriends(list);
    });

    const unsubReqs = friendsService.subscribeToIncomingRequests(user.id, (reqs) => {
      setPendingRequests(reqs);
    });

    friendsService.getSentInvitations(user.id).then(invs => {
      const active = invs.filter(i => i.status === 'active' && i.expiresAt > Date.now());
      setSentInvitations(active);
      if (active.length > 0) {
        setActiveInvitation(active[0]);
      }
    });

    return () => {
      unsubFriends();
      unsubReqs();
      unsubFriendReqs();
    };
  }, [user]);

  // 4. Heartbeat for room participants
  useEffect(() => {
    if (!activeRoom || !user || activeRoom.status !== 'active') return;

    const currentPlaybackState =
      player.playbackVerifiedState === 'PLAYING'
        ? 'playing'
        : player.playbackVerifiedState === 'BUFFERING' || player.playbackVerifiedState === 'SOURCE_RESOLVING'
        ? 'buffering'
        : player.playbackVerifiedState === 'PAUSED'
        ? 'paused'
        : player.playbackVerifiedState === 'FAILED'
        ? 'failed'
        : 'idle';

    // Immediate heartbeat on mount/change
    friendsService.sendHeartbeat(activeRoom.id, user, currentPlaybackState);

    const interval = setInterval(() => {
      friendsService.sendHeartbeat(activeRoom.id, user, currentPlaybackState);
    }, 15000);

    return () => clearInterval(interval);
  }, [activeRoom?.id, user, player.playbackVerifiedState]);

  // 5. HOST BROADCASTER: Broadcasts playback commands authoritatively
  // playerRef always holds the latest player state, so broadcasts never send a stale queue/position.
  const playerRef = useRef(player);
  useEffect(() => {
    playerRef.current = player;
  });

  const lastTrackIdRef = useRef<string | null>(null);

  const pushHostState = async (
    reason: string,
    overrides: { track?: Song | null; playbackState?: 'playing' | 'paused'; position?: number } = {}
  ) => {
    if (!activeRoom || !user) return;
    const p = playerRef.current;
    const track = overrides.track !== undefined ? overrides.track : p.currentTrack;
    const position = overrides.position !== undefined ? overrides.position : await p.getExactTime();
    const playbackState = overrides.playbackState ?? (p.isPlaying ? 'playing' : 'paused');
    lastTrackIdRef.current = track?.id || null;
    try {
      await friendsService.updatePlaybackState(activeRoom.id, user.id, {
        currentTrack: track,
        playbackState,
        basePosition: position,
        queue: p.queue,
        queueIndex: p.queueIndex,
        shuffleEnabled: p.isShuffle,
        repeatMode: p.repeatMode,
        lastCommandId: `${reason}_${Date.now()}`,
      });
    } catch (err) {
      console.warn('Playback broadcast error:', err);
    }
  };
  const pushHostStateRef = useRef(pushHostState);
  useEffect(() => {
    pushHostStateRef.current = pushHostState;
  });

  useEffect(() => {
    if (!isHost || !activeRoom || !user) {
      player.setOnPlaybackBroadcast(null);
      return;
    }

    // Direct imperative action broadcast hook (fires on PLAY, PAUSE, SEEK, TRACK_CHANGE, QUEUE_CHANGE)
    player.setOnPlaybackBroadcast((cmd) => {
      if (isApplyingRemoteSyncRef.current) return;
      // Let React commit the queue/index state first, then read the latest values via playerRef
      window.setTimeout(() => {
        switch (cmd.type) {
          case 'TRACK_CHANGE':
            // Listeners pre-load the new song paused at 0:00; the 'anchor_playing' update below
            // starts them the moment the host's audio actually begins (no head start while host buffers).
            pushHostStateRef.current('TRACK_CHANGE', { track: cmd.track, playbackState: 'paused', position: 0 });
            break;
          case 'PAUSE':
            // Exact engine time (the polled cmd.position can be ~0.5s stale)
            pushHostStateRef.current('PAUSE', { track: cmd.track, playbackState: 'paused' });
            break;
          case 'PLAY':
            pushHostStateRef.current('PLAY', { track: cmd.track, playbackState: 'playing' });
            break;
          case 'SEEK':
            pushHostStateRef.current('SEEK', { track: cmd.track, position: cmd.position });
            break;
          default:
            pushHostStateRef.current('QUEUE_CHANGE', { track: cmd.track });
        }
      }, 80);
    });

    return () => {
      player.setOnPlaybackBroadcast(null);
    };
  }, [isHost, activeRoom?.id, user, player.setOnPlaybackBroadcast]);

  // 5b. Detect natural track transition when a song ends and player auto-advances
  useEffect(() => {
    if (!isHost || !activeRoom || !user || !player.currentTrack) return;
    if (lastTrackIdRef.current && lastTrackIdRef.current !== player.currentTrack.id) {
      pushHostStateRef.current('natural_next', { track: player.currentTrack, playbackState: 'paused', position: 0 });
    } else if (!lastTrackIdRef.current) {
      lastTrackIdRef.current = player.currentTrack.id;
    }
  }, [isHost, activeRoom?.id, user, player.currentTrack]);

  // 5c. Re-anchor the exact position whenever the host actually starts sounding
  // (after loading/buffering), so listeners don't run ahead of the host.
  useEffect(() => {
    if (!isHost || !activeRoom || !user) return;
    if (player.playbackVerifiedState !== 'PLAYING') return;
    const t = window.setTimeout(() => pushHostStateRef.current('anchor_playing', { playbackState: 'playing' }), 300);
    return () => window.clearTimeout(t);
  }, [isHost, activeRoom?.id, user, player.playbackVerifiedState]);

  // 5d. Low-frequency anchor every 20 seconds during playback to cancel long-term drift
  useEffect(() => {
    if (!isHost || !activeRoom || !user || !player.isPlaying) return;
    const interval = window.setInterval(() => {
      pushHostStateRef.current('anchor', { playbackState: 'playing' });
    }, 20000);
    return () => window.clearInterval(interval);
  }, [isHost, activeRoom?.id, user, player.isPlaying]);

  // 5e. Shared control (host side): carry out commands sent by members the host allowed to control.
  // The host's player does the work, so the normal broadcast keeps everyone in sync.
  // Commands arrive as a queue: each runs exactly once, in order, and is then deleted.
  const hostRoomId = isHost ? activeRoom?.id : undefined;
  useEffect(() => {
    if (!hostRoomId) return;
    return friendsService.subscribeToControlCommands(hostRoomId, (cmd) => {
      const room = activeRoomRef.current;
      // Only members who still have permission (and are still in the room)
      if (!room?.participants?.[cmd.by]?.canControl) return;
      const p = playerRef.current;
      switch (cmd.action) {
        case 'PLAY_SONG':
          if (cmd.song) {
            p.play(cmd.song);
            showToast(`${cmd.byName} played “${cmd.song.title}”`, 'info');
          }
          break;
        case 'PLAY_LIST':
          if (cmd.songs?.length) {
            const idx = Math.min(Math.max(cmd.index ?? 0, 0), cmd.songs.length - 1);
            p.playList(cmd.songs, idx);
            showToast(`${cmd.byName} played “${cmd.songs[idx].title}”`, 'info');
          }
          break;
        case 'PAUSE':
          if (p.isPlaying) p.pause();
          break;
        case 'RESUME':
          if (!p.isPlaying) p.togglePlay();
          break;
        case 'NEXT':
          p.next();
          break;
        case 'PREVIOUS':
          p.previous();
          break;
        case 'SEEK':
          if (typeof cmd.position === 'number') p.seek(cmd.position);
          break;
        case 'ADD_TO_QUEUE':
          if (cmd.song) {
            p.addToQueue(cmd.song);
            showToast(`${cmd.byName} added “${cmd.song.title}”`, 'info');
          }
          break;
        case 'PLAY_NEXT':
          if (cmd.song) {
            p.playNext(cmd.song);
            showToast(`${cmd.byName} added “${cmd.song.title}” to play next`, 'info');
          }
          break;
        case 'JUMP': {
          // Find the song by its queue id: the host's queue may have shifted since the tap
          const byId = cmd.itemId ? p.queue.findIndex(q => q.id === cmd.itemId) : -1;
          const target = byId >= 0 ? byId : cmd.index;
          if (typeof target === 'number' && target >= 0) p.jumpToQueue(target);
          break;
        }
      }
    });
  }, [hostRoomId]);

  // 6. LISTENER RECONCILIATION: follow the host's authoritative state
  const lastAppliedTrackKeyRef = useRef<string | null>(null);
  const lastAppliedVersionRef = useRef<number>(-1);
  const lastSeekTimestampRef = useRef<number>(0);
  const activeRoomRef = useRef(activeRoom);
  useEffect(() => {
    activeRoomRef.current = activeRoom;
  }, [activeRoom]);

  const trackKey = (t: Song | null | undefined) => (t ? `${t.id}|${t.youtubeId || ''}` : '');

  /** Where the host is RIGHT NOW, in seconds, corrected for device clock skew */
  const expectedHostPosition = (room: ListeningRoom): number => {
    const basePos = room.basePosition || 0;
    if (room.playbackState !== 'playing') return basePos;
    const offset = getServerClockOffset();
    const serverMs = toMillis(room.baseServerTime);
    const elapsedMs = serverMs !== null && offset !== null
      ? Date.now() + offset - serverMs
      : Date.now() - (room.baseTimestamp || Date.now());
    return Math.max(0, basePos + Math.max(0, elapsedMs) / 1000);
  };

  useEffect(() => {
    if (!isListener) {
      lastAppliedTrackKeyRef.current = null;
      lastAppliedVersionRef.current = -1;
      return;
    }
    const room = activeRoom;
    if (!room || !room.currentTrack) return;
    const version = room.stateVersion || 0;
    if (version === lastAppliedVersionRef.current) return;
    lastAppliedVersionRef.current = version;

    const p = playerRef.current;
    const remoteTrack = room.currentTrack;
    const shouldPlay = room.playbackState === 'playing';
    const expected = expectedHostPosition(room);
    isApplyingRemoteSyncRef.current = true;

    // a) Track changed (or first sync after joining)
    if (trackKey(remoteTrack) !== lastAppliedTrackKeyRef.current || p.currentTrack?.id !== remoteTrack.id) {
      lastAppliedTrackKeyRef.current = trackKey(remoteTrack);
      p.remotePlayTrack(remoteTrack, expected, shouldPlay, room.queue, room.queueIndex);
      lastSeekTimestampRef.current = Date.now();
    } else if (!shouldPlay) {
      // b) Host paused
      p.remotePause(room.basePosition || 0);
    } else {
      // c) Host playing: resume if needed, and honour explicit seeks immediately
      const isSeekCmd = (room.lastCommandId || '').startsWith('SEEK');
      if (!p.isPlaying) {
        // Lead compensates for the engine's start-up latency after resume
        p.remoteResume(expected + 0.35);
        lastSeekTimestampRef.current = Date.now();
      } else if (isSeekCmd) {
        p.remoteSeek(expected);
        lastSeekTimestampRef.current = Date.now();
      }
    }
    window.setTimeout(() => { isApplyingRemoteSyncRef.current = false; }, 400);
  }, [isListener, activeRoom?.stateVersion, activeRoom?.currentTrack, activeRoom?.playbackState]);

  // 6b. Continuous drift correction for listeners (every 2 seconds, exact engine time)
  useEffect(() => {
    if (!isListener) return;
    const interval = window.setInterval(async () => {
      const room = activeRoomRef.current;
      const p = playerRef.current;
      if (!room || !room.currentTrack || room.playbackState !== 'playing') {
        setSyncDrift(0);
        setIsSynced(true);
        return;
      }
      // Not actually producing sound (autoplay blocked / stuck loading) => not in sync
      if (p.playbackVerifiedState !== 'PLAYING') {
        setIsSynced(false);
        if (!p.isPlaying || p.buffering || p.loading) return;
      }
      const expected = expectedHostPosition(room);
      const actual = await p.getExactTime();
      const drift = Math.abs(actual - expected);
      setSyncDrift(Math.round(drift * 10) / 10);
      setIsSynced(drift <= 1.0);

      const now = Date.now();
      if (drift > 0.7 && now - lastSeekTimestampRef.current > 5000) {
        lastSeekTimestampRef.current = now;
        // Small lead compensates for the time the engine needs to resume after a seek
        p.remoteSeek(expected + 0.25);
      }
    }, 2000);
    return () => window.clearInterval(interval);
  }, [isListener]);

  // ==========================================
  // CONTEXT ACTIONS
  // ==========================================

  const createRoom = async (roomName?: string): Promise<ListeningRoom> => {
    if (!user) throw new Error('You must be signed in to create a listening room.');
    const room = await friendsService.createOrGetRoom(user, roomName);
    setActiveRoom(room);
    localStorage.setItem(ACTIVE_ROOM_KEY, room.id);

    // Also ensure active invitation is available for sharing
    let inv = activeInvitation;
    if (!inv || inv.expiresAt < Date.now()) {
      inv = await friendsService.createInvitation(user, room.name);
      setActiveInvitation(inv);
    }
    return room;
  };

  const endActiveRoom = async (): Promise<void> => {
    if (!activeRoom || !user || activeRoom.hostId !== user.id) return;
    await friendsService.endRoom(activeRoom.id, user.id);
    setActiveRoom(null);
    localStorage.removeItem(ACTIVE_ROOM_KEY);
  };

  const leaveActiveRoom = async (): Promise<void> => {
    if (!activeRoom || !user) return;
    await friendsService.leaveRoom(activeRoom.id, user.id);
    setActiveRoom(null);
    localStorage.removeItem(ACTIVE_ROOM_KEY);
  };

  const kickParticipant = async (participantId: string): Promise<void> => {
    if (!activeRoom || !user || activeRoom.hostId !== user.id) return;
    await friendsService.removeParticipant(activeRoom.id, user.id, participantId);
  };

  const generateNewInvite = async (): Promise<RoomInvitation> => {
    if (!user) throw new Error('You must be signed in.');
    const inv = await friendsService.createInvitation(user, activeRoom?.name);
    setActiveInvitation(inv);
    const updated = [inv, ...sentInvitations.filter(i => i.id !== inv.id)];
    setSentInvitations(updated);
    return inv;
  };

  const revokeInvite = async (token: string): Promise<void> => {
    if (!user) return;
    await friendsService.revokeInvitation(token, user.id);
    setSentInvitations(prev => prev.filter(i => i.id !== token));
    if (activeInvitation?.id === token) {
      setActiveInvitation(null);
    }
  };

  const buildShareUrl = (token: string): string => {
    const hostName = user?.displayName || user?.email?.split('@')[0] || 'Host';
    const roomTitle = activeRoom?.name || `${hostName}'s Room`;
    const hostId = user?.id || '';
    const roomId = activeRoom?.id || `room_${hostId}`;
    const params = new URLSearchParams({
      h: hostName,
      r: roomTitle,
      hid: hostId,
      rid: roomId,
    });
    return `${window.location.origin}/friends/invite/${encodeURIComponent(token)}?${params.toString()}`;
  };

  const inviteLink = activeInvitation
    ? buildShareUrl(activeInvitation.id)
    : '';

  const copyInviteLink = async (): Promise<boolean> => {
    try {
      let targetToken = activeInvitation?.id;
      if (!targetToken && user) {
        const newInv = await generateNewInvite();
        targetToken = newInv.id;
      }
      if (!targetToken) return false;

      const linkToCopy = buildShareUrl(targetToken);

      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(linkToCopy);
          return true;
        } catch {
          // Fall through to textarea fallback
        }
      }

      // Safe fallback for older browsers or non-secure contexts
      const textArea = document.createElement('textarea');
      textArea.value = linkToCopy;
      textArea.style.position = 'fixed';
      textArea.style.opacity = '0';
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      const successful = document.execCommand('copy');
      document.body.removeChild(textArea);
      return successful;
    } catch {
      return false;
    }
  };

  const shareOnWhatsApp = async () => {
    let targetToken = activeInvitation?.id;
    if (!targetToken && user) {
      try {
        const newInv = await generateNewInvite();
        targetToken = newInv.id;
      } catch {}
    }
    const link = targetToken
      ? buildShareUrl(targetToken)
      : `${window.location.origin}/friends`;
    const hostName = user?.displayName || 'Your friend';
    const message = `Hey! Join ${hostName} on OG MUSIC and let's listen to music together in real-time. Open this invitation: ${link}`;
    const url = `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank');
  };

  const joinRoomSession = async (roomId: string): Promise<boolean> => {
    if (!user) return false;

    // Retry fetching room up to 10 times (at 400ms interval = 4s total)
    let room = await friendsService.getRoom(roomId);
    let retries = 10;
    while (retries > 0 && (!room || room.status !== 'active' || !room.participants?.[user.id])) {
      await new Promise(r => setTimeout(r, 400));
      room = await friendsService.getRoom(roomId);
      retries--;
    }

    if (room && room.status === 'active') {
      setActiveRoom(room);
      localStorage.setItem(ACTIVE_ROOM_KEY, room.id);
      return true;
    }
    return false;
  };

  const requestJoinRoom = async (invite: RoomInvitation): Promise<void> => {
    if (!user) throw new Error('Please sign in to request access.');
    setJoinRequestStatus('pending');

    const req = await friendsService.requestToJoin(invite, user);

    // Listen for host's acceptance
    const unsub = friendsService.subscribeToMyRequest(req.roomId, user.id, async (updatedReq) => {
      if (updatedReq?.status === 'accepted') {
        setJoinRequestStatus('accepted');
        unsub();
        await joinRoomSession(invite.roomId);
      } else if (updatedReq?.status === 'rejected') {
        setJoinRequestStatus('rejected');
        unsub();
      }
    });
  };

  const acceptJoinRequest = async (req: RoomJoinRequest): Promise<void> => {
    if (!user) return;
    const updatedRoom = await friendsService.respondToRequest(req, user, true);
    if (updatedRoom) {
      setActiveRoom(updatedRoom);
    }
    setPendingRequests(prev => prev.filter(r => r.id !== req.id));
  };

  const rejectJoinRequest = async (req: RoomJoinRequest): Promise<void> => {
    if (!user) return;
    const updatedRoom = await friendsService.respondToRequest(req, user, false);
    if (updatedRoom) {
      setActiveRoom(updatedRoom);
    }
    setPendingRequests(prev => prev.filter(r => r.id !== req.id));
  };

  const askForControl = async (): Promise<void> => {
    if (!activeRoom || !user || isHost) return;
    await friendsService.setWantsControl(activeRoom.id, user.id, true);
  };

  const cancelControlAsk = async (): Promise<void> => {
    if (!activeRoom || !user || isHost) return;
    await friendsService.setWantsControl(activeRoom.id, user.id, false);
  };

  const setMemberControl = async (participantId: string, allowed: boolean): Promise<void> => {
    if (!activeRoom || !user || activeRoom.hostId !== user.id) return;
    await friendsService.setParticipantControl(activeRoom.id, user.id, participantId, allowed);
  };

  // Fewer taps: people already on the host's friends list are let in automatically;
  // only strangers need the host's ✓ / ✗.
  const autoAdmittedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!isHost || !activeRoom || !user || friends.length === 0) return;
    const friendIds = new Set(friends.map(f => f.id));
    for (const req of pendingRequests) {
      if (req.status !== 'pending' || req.roomId !== activeRoom.id) continue;
      if (!friendIds.has(req.userId) || autoAdmittedRef.current.has(req.id)) continue;
      autoAdmittedRef.current.add(req.id);
      friendsService.respondToRequest(req, user, true)
        .then(updatedRoom => {
          if (updatedRoom) setActiveRoom(updatedRoom);
          setPendingRequests(prev => prev.filter(r => r.id !== req.id));
          showToast(`${req.userDisplayName || 'Your friend'} joined`, 'success');
        })
        .catch(() => { autoAdmittedRef.current.delete(req.id); });
    }
  }, [isHost, activeRoom?.id, user, friends, pendingRequests]);

  const sendRoomMessage = async (text: string): Promise<void> => {
    if (!activeRoom || !user) return;
    await friendsService.sendRoomMessage(activeRoom.id, user, 'text', text);
  };

  const sendRoomReaction = async (emoji: string): Promise<void> => {
    if (!activeRoom || !user) return;
    await friendsService.sendRoomMessage(activeRoom.id, user, 'reaction', emoji);
  };

  const removeFriend = async (friendId: string): Promise<void> => {
    if (!user) return;
    await friendsService.removeFriend(user.id, friendId);
    setFriends(prev => prev.filter(f => f.id !== friendId));
  };

  const sendFriendRequest = async (email: string): Promise<FriendRequest> => {
    if (!user) throw new Error('Please sign in to send friend requests.');
    const target = email.trim().toLowerCase();
    if (friends.some(f => (f.email || '').toLowerCase() === target)) {
      throw new Error('You are already friends with this person.');
    }
    return friendsService.sendFriendRequestByEmail(user, target);
  };

  const respondToFriendRequest = async (req: FriendRequest, accept: boolean): Promise<void> => {
    if (!user) return;
    await friendsService.respondToFriendRequest(req, user, accept);
    setIncomingFriendRequests(prev => prev.filter(r => r.id !== req.id));
  };

  const cancelFriendRequest = async (requestId: string): Promise<void> => {
    await friendsService.cancelFriendRequest(requestId);
    setOutgoingFriendRequests(prev => prev.filter(r => r.id !== requestId));
  };

  return (
    <FriendsContext.Provider
      value={{
        activeRoom,
        isHost,
        isListener,
        canControl,
        hasAskedForControl,
        controlRequests,
        askForControl,
        cancelControlAsk,
        setMemberControl,
        isSynced,
        syncDrift,
        friends,
        pendingRequests,
        sentInvitations,
        activeInvitation,
        inviteLink,
        joinRequestStatus,
        setJoinRequestStatus,
        joinRoomSession,
        createRoom,
        endActiveRoom,
        leaveActiveRoom,
        kickParticipant,
        generateNewInvite,
        revokeInvite,
        copyInviteLink,
        shareOnWhatsApp,
        requestJoinRoom,
        acceptJoinRequest,
        rejectJoinRequest,
        removeFriend,
        incomingFriendRequests,
        outgoingFriendRequests,
        sendFriendRequest,
        respondToFriendRequest,
        cancelFriendRequest,
        roomMessages,
        sendRoomMessage,
        sendRoomReaction,
      }}
    >
      {children}
    </FriendsContext.Provider>
  );
};

export const useFriends = () => {
  const context = useContext(FriendsContext);
  if (!context) {
    throw new Error('useFriends must be used within a FriendsProvider');
  }
  return context;
};
