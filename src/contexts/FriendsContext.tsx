import { createContext, useContext, useState, useEffect, useRef, useMemo } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { usePlayer } from './PlayerContext';
import type { RemoteControlRequest } from './PlayerContext';
import { showToast } from '../components/ui/Toast';
import { friendsService, getServerClockOffset, toMillis } from '../services/friends/friendsService';
import { fullTrackResolver } from '../services/audio/fullTrackResolver';
import { subscribeLive, writeLive, setLiveMembers, clearLive, getLiveServerOffset, packTrack } from '../services/friends/liveSync';
import type { LiveState } from '../services/friends/liveSync';
import type { User, Song, QueueItem } from '../types';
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
  /** Join a room by typing its 4-digit code (no waiting for the host to tap anything) */
  joinWithCode: (code: string) => Promise<void>;
  /** Host: give the room a new code (the old one stops working) */
  newRoomCode: () => Promise<void>;
  /** Host: rename the room */
  renameRoom: (name: string) => Promise<void>;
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

/** A real invite link (not a 4-digit room code, which changes every session) that hasn't expired */
const isShareableInvite = (inv: RoomInvitation | null | undefined): boolean =>
  Boolean(inv && !inv.isCode && !inv.id.startsWith('code_') && inv.status === 'active' && inv.expiresAt > Date.now());

export const FriendsProvider = ({ children }: { children: ReactNode }) => {
  const { user } = useAuth();
  const player = usePlayer();

  const [activeRoom, setActiveRoom] = useState<ListeningRoom | null>(null);
  const [friends, setFriends] = useState<User[]>([]);
  const [allPendingRequests, setPendingRequests] = useState<RoomJoinRequest[]>([]);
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

  // Join requests the host must answer: still waiting, for the room running now, from people
  // not already inside (requests from earlier sessions are deleted when a new room starts)
  const pendingRequests = isHost && activeRoom
    ? allPendingRequests.filter(r =>
        r.status === 'pending' &&
        r.roomId === activeRoom.id &&
        !activeRoom.participants?.[r.userId] &&
        !(r.joinCode && r.joinCode === activeRoom.joinCode)) // let in automatically, see below
    : [];

  const isApplyingRemoteSyncRef = useRef(false);
  // Last pause/play/seek this device did itself (listener with control), so the room echo doesn't redo it
  const optimisticRef = useRef<{ action: 'PAUSE' | 'RESUME' | 'SEEK'; at: number } | null>(null);
  const lastSeekTimestampRef = useRef<number>(0);
  // Song this device started loading itself (listener with control) and is waiting for the room to confirm
  const pendingTrackRef = useRef<{ id: string; at: number } | null>(null);
  // Song this device started playing itself; once it sounds, its exact position is sent so the
  // host lines up with it (alignSent = done)
  const myTrackStartRef = useRef<{ id: string; at: number; alignSent: boolean } | null>(null);
  // Direct pause/play/seek is refused by older room rules: then use the host relay for this session
  const directBlockedRef = useRef(false);
  const lastAppliedTrackKeyRef = useRef<string | null>(null);
  const lastAppliedVersionRef = useRef<string>('');
  // Bumped to make the listener re-apply the room state (e.g. after a command could not be sent)
  const [resyncTick, setResyncTick] = useState(0);
  const resyncFromRoom = () => {
    optimisticRef.current = null;
    pendingTrackRef.current = null;
    lastAppliedVersionRef.current = '';
    setResyncTick(t => t + 1);
  };
  // playerRef always holds the latest player state, so broadcasts never send a stale queue/position.
  const playerRef = useRef(player);
  useEffect(() => {
    playerRef.current = player;
  });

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
      const p = playerRef.current;
      // Long lists: send a 50-song window around the tapped song so the right one plays
      let req: RemoteControlRequest = request;
      if (req.action === 'PLAY_LIST' && req.songs.length > 50) {
        const start = Math.max(0, Math.min(req.index - 10, req.songs.length - 50));
        req = { action: 'PLAY_LIST', songs: req.songs.slice(start, start + 50), index: req.index - start };
      }
      const tappedAt = Date.now();
      const offset = getServerClockOffset();

      // Song changes: work out here which song will play, so this phone shows and loads it at once.
      // Next / previous become a jump to that exact queue song, so the host plays the same one.
      const q = p.queue;
      const qi = p.queueIndex;
      let target: { song: Song; queue: QueueItem[]; index: number } | null = null;
      const jumpTo = (at: number) => {
        req = { action: 'JUMP', index: at, itemId: q[at].id };
        target = { song: q[at].song, queue: q, index: at };
      };
      switch (req.action) {
        case 'PLAY_SONG': {
          const song = req.song;
          const at = q.findIndex(item => item.song.id === song.id);
          target = at >= 0
            ? { song, queue: q, index: at }
            : { song, queue: [{ id: `${tappedAt}`, song }], index: 0 };
          break;
        }
        case 'PLAY_LIST': {
          const at = Math.min(Math.max(req.index, 0), req.songs.length - 1);
          if (at >= 0) {
            target = {
              song: req.songs[at],
              queue: req.songs.map((song, n) => ({ id: `${tappedAt}_${n}`, song })),
              index: at,
            };
          }
          break;
        }
        case 'JUMP': {
          const itemId = req.itemId;
          const at = itemId ? q.findIndex(item => item.id === itemId) : req.index;
          if (at >= 0 && q[at]) target = { song: q[at].song, queue: q, index: at };
          break;
        }
        case 'NEXT': {
          if (p.isShuffle && q.length > 1) {
            let at = qi;
            for (let n = 0; n < 10 && at === qi; n++) at = Math.floor(Math.random() * q.length);
            if (at !== qi) jumpTo(at);
          } else if (qi < q.length - 1) {
            jumpTo(qi + 1);
          } else if (p.repeatMode === 'all' && q.length > 0) {
            jumpTo(0);
          }
          // else: end of the queue — the host finds more songs and everyone follows
          break;
        }
        case 'PREVIOUS': {
          if (p.currentTime <= 3 && qi > 0) jumpTo(qi - 1);
          else if (p.currentTime <= 3 && p.repeatMode === 'all' && q.length > 1) jumpTo(q.length - 1);
          else {
            // Previous early in a song = back to its start
            req = { action: 'SEEK', position: 0 };
            p.remoteSeek(0);
          }
          break;
        }
      }

      if (req.action === 'PAUSE' || req.action === 'RESUME' || req.action === 'SEEK') {
        // This device already did it (see applyLocally); don't let the room echo redo it
        optimisticRef.current = { action: req.action, at: tappedAt };
        lastSeekTimestampRef.current = tappedAt;
      }

      const send = (extra: Partial<RoomControlCommand> = {}) => {
        const command: RoomControlCommand = {
          ...req,
          ...extra,
          ...(offset !== null ? { serverAt: tappedAt + offset } : {}),
          id: `${user.id}_${tappedAt}_${Math.random().toString(36).slice(2, 7)}`,
          by: user.id,
          byName: user.displayName || (user.email || 'Friend').split('@')[0],
          createdAt: tappedAt,
        };
        friendsService.sendControlCommand(roomIdForControl, command).catch(() => {
          showToast('Could not reach the room. Please try again.', 'error');
          // Undo what this phone did on its own and follow the room again
          resyncFromRoom();
        });
      };

      const picked = target as { song: Song; queue: QueueItem[]; index: number } | null;
      // A saved video id may be an older pick: let the resolver (cached) choose, like solo play does
      const t = picked && !/^[a-zA-Z0-9_-]{11}$/.test(picked.song.id)
        ? { ...picked, song: { ...picked.song, youtubeId: undefined } }
        : picked;
      if (t) {
        // The song starts on THIS phone the moment it is tapped; the host and everyone else
        // follow and line up with this phone's position (see the align step below)
        pendingTrackRef.current = { id: t.song.id, at: tappedAt };
        myTrackStartRef.current = { id: t.song.id, at: tappedAt, alignSent: false };
        optimisticRef.current = null;
        lastSeekTimestampRef.current = tappedAt;
        p.remotePlayTrack(t.song, 0, true, t.queue, t.index);
        // Tell the host right away. If the video is already known on this phone (almost always
        // for songs played before) it is included so the host skips the search; never wait long.
        const found = Promise.race([
          fullTrackResolver.resolveFullTrack(t.song).catch(() => null),
          new Promise<null>(resolve => window.setTimeout(() => resolve(null), 150)),
        ]);
        found.then(ytId => {
          const song: Song = ytId ? { ...t.song, youtubeId: ytId, sourceType: 'youtube' } : t.song;
          if (req.action === 'PLAY_LIST') {
            const at = t.index;
            send({ songs: req.songs.map((s, n) => (n === at ? song : s)) });
          } else {
            send({ song });
          }
        });
      } else if (req.action === 'PAUSE' || req.action === 'RESUME' || req.action === 'SEEK') {
        // Pause / play / seek go STRAIGHT to the room (one hop to every phone, the host's included),
        // with this phone's exact position. Falls back to asking the host's phone if not allowed.
        const action = req.action;
        // Already playing for everyone (this phone was just behind, e.g. sound was blocked):
        // pressing play joins the room where it is instead of moving everybody
        const roomNow = activeRoomRef.current;
        if (action === 'RESUME' && roomNow?.playbackState === 'playing' && roomNow.currentTrack?.id === p.currentTrack?.id) {
          p.remoteResume(expectedHostPosition(roomNow) + 0.3);
          return;
        }
        const posP: Promise<number> = action === 'SEEK' ? Promise.resolve(req.position) : p.getExactTime();
        posP.then(pos => {
          if (directBlockedRef.current) { send({ position: pos }); return; }
          const state: 'playing' | 'paused' = action === 'PAUSE' ? 'paused' : action === 'RESUME' ? 'playing' : (p.isPlaying ? 'playing' : 'paused');
          const tag = action === 'RESUME' ? 'PLAY' : action;
          const cmdId = `${tag}_m_${user.id}_${tappedAt}`;
          const k = p.currentTrack ? `${p.currentTrack.id}|${p.currentTrack.youtubeId || ''}` : '';
          // Fast path: the live channel reaches every phone at once. Firestore keeps the same
          // state for anyone joining later. Only if both are refused, ask the host's phone.
          Promise.allSettled([
            writeLive(roomIdForControl, { s: state, p: pos, c: cmdId, k, by: user.id }),
            friendsService.memberSetPlayback(roomIdForControl, state, pos, cmdId),
          ]).then(([liveRes, fsRes]) => {
            if (fsRes.status === 'rejected' && String(fsRes.reason?.code || fsRes.reason?.message || '').includes('permission')) {
              directBlockedRef.current = liveRes.status === 'rejected';
            }
            if (liveRes.status === 'rejected' && fsRes.status === 'rejected') send({ position: pos });
          });
        }).catch(() => send());
      } else {
        send();
      }
    });
    return () => setRemoteControlSender(null);
  }, [listenerHasControl, roomIdForControl, user, setRemoteControlSender]);

  // Shared control: once the song this member started is actually sounding here, send its exact
  // position so the host (and so everyone) plays from the same spot
  useEffect(() => {
    const mine = myTrackStartRef.current;
    if (!listenerHasControl || !roomIdForControl || !user || !mine || mine.alignSent) return;
    if (player.playbackVerifiedState !== 'PLAYING' || player.currentTrack?.id !== mine.id) return;
    if (Date.now() - mine.at > 20000) { myTrackStartRef.current = null; return; }
    mine.alignSent = true;
    player.getExactTime().then(pos => {
      const offset = getServerClockOffset();
      const now = Date.now();
      const command: RoomControlCommand = {
        id: `${user.id}_${now}_align`,
        by: user.id,
        byName: user.displayName || (user.email || 'Friend').split('@')[0],
        action: 'SEEK',
        position: pos,
        align: true,
        trackId: mine.id,
        ...(offset !== null ? { serverAt: now + offset } : {}),
        createdAt: now,
      };
      friendsService.sendControlCommand(roomIdForControl, command).catch(() => {});
    }).catch(() => {});
  }, [listenerHasControl, roomIdForControl, user, player.playbackVerifiedState, player.currentTrack?.id]);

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

  // 2a. LIVE CHANNEL (Realtime Database, Singapore): play / pause / seek / position in a fraction
  // of a second. Firestore still carries the song, queue and members.
  const [live, setLive] = useState<LiveState | null>(null);
  const liveRoomId = activeRoom && user && activeRoom.participants?.[user.id] ? activeRoom.id : null;

  // Pause / play / seek from the live channel are applied to the player the moment the message
  // arrives (before React re-renders), so the sound changes within a few hundredths of a second.
  // The render-time sync below sees the same state and skips it (liveAppliedNRef).
  const liveAppliedNRef = useRef<number>(-1);
  const onLiveRef = useRef<(s: LiveState | null) => void>(() => {});
  onLiveRef.current = (s) => {
    if (!s || !user) return;
    const room = activeRoomRef.current;
    if (!room) return;
    const p = playerRef.current;
    const key = p.currentTrack ? `${p.currentTrack.id}|${p.currentTrack.youtubeId || ''}` : '';
    if (!key || s.k !== key || s.by === user.id) return; // other song, or my own action
    const iAmHost = room.hostId === user.id;
    if (iAmHost && !s.c.includes('_m_')) return; // the host's own broadcasts
    if (!/^(PAUSE|PLAY|SEEK)/.test(s.c)) return; // anchors / song changes go through the normal sync
    liveAppliedNRef.current = s.n;
    isApplyingRemoteSyncRef.current = true;
    lastSeekTimestampRef.current = Date.now();
    if (s.s === 'paused') {
      if (Math.abs(p.currentTime - s.p) > 0.3) p.remotePause(s.p); else p.remotePause();
    } else {
      const expected = expectedHostPosition({ ...room, playbackState: 'playing', basePosition: s.p, baseServerTime: s.t, _live: true });
      // Already on (almost) the right spot: just press play. A seek makes YouTube re-buffer first.
      if (!p.isPlaying) p.remoteResume(Math.abs(p.currentTime - expected) < 0.6 ? undefined : expected + 0.3);
      else if (s.c.startsWith('SEEK') ? Math.abs(p.currentTime - expected) > 0.3 : Math.abs(p.currentTime - expected) > 0.6) p.remoteSeek(expected);
    }
    window.setTimeout(() => { isApplyingRemoteSyncRef.current = false; }, 400);
  };

  useEffect(() => {
    setLive(null);
    if (!liveRoomId) return;
    return subscribeLive(liveRoomId, (s) => {
      onLiveRef.current(s);
      setLive(s);
    });
  }, [liveRoomId]);

  // Host: keep the live channel's member list identical to the room (who may listen / control)
  const liveMembersKey = activeRoom && user && activeRoom.hostId === user.id
    ? Object.values(activeRoom.participants || {}).map(p => `${p.id}:${p.id === activeRoom.hostId || p.canControl ? 1 : 0}`).sort().join(',')
    : '';
  useEffect(() => {
    if (!liveMembersKey || !activeRoom) return;
    const members: Record<string, { c: boolean }> = {};
    for (const part of liveMembersKey.split(',')) {
      const [uid, c] = part.split(':');
      if (uid) members[uid] = { c: c === '1' };
    }
    setLiveMembers(activeRoom.id, members).catch((err) => console.warn('Live members update failed:', err));
  }, [liveMembersKey, activeRoom?.id]);

  // The room as everyone should play it: Firestore for the song, the live channel for timing
  // (whichever is newer for the same song)
  const syncRoom = useMemo<(ListeningRoom & { _live?: boolean }) | null>(() => {
    if (!activeRoom) return null;
    const fsTime = toMillis(activeRoom.baseServerTime) ?? 0;
    const key = activeRoom.currentTrack ? `${activeRoom.currentTrack.id}|${activeRoom.currentTrack.youtubeId || ''}` : '';
    const liveNewer = Boolean(live && typeof live.t === 'number' && live.t >= fsTime - 2000);
    if (live && liveNewer && key && live.k === key) {
      return {
        ...activeRoom,
        playbackState: live.s,
        basePosition: live.p,
        baseServerTime: live.t,
        lastCommandId: live.c,
        _live: true,
      };
    }
    // The host already switched song: the live message carries it, Firestore is still on its way
    if (live && liveNewer && live.k && live.k !== key && live.tr) {
      try {
        const song = JSON.parse(live.tr) as Song;
        if (song?.id && `${song.id}|${song.youtubeId || ''}` === live.k) {
          return {
            ...activeRoom,
            currentTrack: song,
            playbackState: live.s,
            basePosition: live.p,
            baseServerTime: live.t,
            lastCommandId: live.c,
            _live: true,
          };
        }
      } catch { /* fall back to Firestore */ }
    }
    return activeRoom;
  }, [activeRoom, live]);
  const syncVersion = `${activeRoom?.stateVersion ?? 0}:${syncRoom?._live ? live?.n ?? 0 : 'fs'}`;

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
      // Old long-format invites still open, but new shares always use a fresh short link
      const active = invs.filter(i => i.status === 'active' && i.expiresAt > Date.now() && !i.id.startsWith('og-inv-'));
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
  const lastTrackIdRef = useRef<string | null>(null);
  // Position a co-controller paused at; used by the next PAUSE broadcast instead of the host's own time
  const hostPositionOverrideRef = useRef<number | null>(null);
  // A member's phone is already playing the song they picked: where it was, and when
  const pendingAlignRef = useRef<{ trackId: string; position: number; serverAt?: number; at: number } | null>(null);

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
    const commandId = `${reason}_${Date.now()}`;
    writeLive(activeRoom.id, {
      s: playbackState,
      p: position,
      c: commandId,
      k: track ? `${track.id}|${track.youtubeId || ''}` : '',
      by: user.id,
      tr: packTrack(track),
    }).catch(() => { /* Firestore below still carries it */ });
    try {
      await friendsService.updatePlaybackState(activeRoom.id, user.id, {
        currentTrack: track,
        playbackState,
        basePosition: position,
        queue: p.queue,
        queueIndex: p.queueIndex,
        shuffleEnabled: p.isShuffle,
        repeatMode: p.repeatMode,
        lastCommandId: commandId,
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
      // Pause / play / seek go out right away; queue & track changes wait for React to commit first
      const quick = cmd.type === 'PAUSE' || cmd.type === 'PLAY' || cmd.type === 'SEEK';
      window.setTimeout(() => {
        switch (cmd.type) {
          case 'TRACK_CHANGE':
            // Listeners pre-load the new song paused at 0:00; the 'anchor_playing' update below
            // starts them the moment the host's audio actually begins (no head start while host buffers).
            pushHostStateRef.current('TRACK_CHANGE', { track: cmd.track, playbackState: 'paused', position: 0 });
            break;
          case 'PAUSE': {
            // Exact engine time (the polled cmd.position can be ~0.5s stale), or the spot a
            // co-controller paused at
            const override = hostPositionOverrideRef.current;
            hostPositionOverrideRef.current = null;
            pushHostStateRef.current('PAUSE', {
              track: cmd.track,
              playbackState: 'paused',
              ...(override !== null ? { position: override } : {}),
            });
            break;
          }
          case 'PLAY':
            pushHostStateRef.current('PLAY', { track: cmd.track, playbackState: 'playing' });
            break;
          case 'SEEK':
            pushHostStateRef.current('SEEK', { track: cmd.track, position: cmd.position });
            break;
          default:
            pushHostStateRef.current('QUEUE_CHANGE', { track: cmd.track });
        }
      }, quick ? 0 : 80);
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
    const t = window.setTimeout(() => {
      // A member started this song on their phone: join their position instead of 0:00
      const align = pendingAlignRef.current;
      const p = playerRef.current;
      if (align && p.currentTrack?.id === align.trackId && Date.now() - align.at < 20000) {
        pendingAlignRef.current = null;
        const offset = getServerClockOffset();
        const elapsed = align.serverAt !== undefined && offset !== null
          ? Math.max(0, (Date.now() + offset - align.serverAt) / 1000)
          : (Date.now() - align.at) / 1000;
        p.seek(align.position + Math.min(elapsed, 15)); // broadcasts the SEEK to everyone
        return;
      }
      pushHostStateRef.current('anchor_playing', { playbackState: 'playing' });
    }, 50);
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

  // 5d-2. Host follows pause / play / seek that a member wrote straight to the room
  const hostAppliedVersionRef = useRef('');
  useEffect(() => {
    if (!isHost || !syncRoom || !user) return;
    const room = syncRoom;
    const v = syncVersion;
    if (v === hostAppliedVersionRef.current) return;
    hostAppliedVersionRef.current = v;
    if (room._live && live && live.n === liveAppliedNRef.current) return; // applied on arrival
    const cmdId = room.lastCommandId || '';
    if (!cmdId.includes('_m_')) return; // the host's own update
    const p = playerRef.current;
    if (!room.currentTrack || p.currentTrack?.id !== room.currentTrack.id) return;
    isApplyingRemoteSyncRef.current = true;
    if (room.playbackState === 'paused') {
      const pos = room.basePosition || 0;
      if (Math.abs(p.currentTime - pos) > 0.3) p.remotePause(pos); else p.remotePause();
    } else {
      const expected = expectedHostPosition(room);
      // Already on (almost) the right spot: just press play. A seek makes YouTube re-buffer first.
      if (!p.isPlaying) p.remoteResume(Math.abs(p.currentTime - expected) < 0.6 ? undefined : expected + 0.3);
      else if (Math.abs(p.currentTime - expected) > (cmdId.startsWith('SEEK') ? 0.3 : 0.6)) p.remoteSeek(expected);
    }
    window.setTimeout(() => { isApplyingRemoteSyncRef.current = false; }, 400);
  }, [isHost, syncVersion]);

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
      // How long the command took to get here (server-clock based, so phone clock errors don't matter)
      const offset = getServerClockOffset();
      const travel = typeof cmd.serverAt === 'number' && offset !== null
        ? Math.min(3, Math.max(0, (Date.now() + offset - cmd.serverAt) / 1000))
        : 0.3;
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
          if (p.isPlaying) {
            // Stop on the exact spot the member paused at (when close), so nobody jumps
            // (seek first, then pause: a seek while paused can leave YouTube stuck "buffering")
            const pos = cmd.position;
            if (typeof pos === 'number' && Math.abs(p.currentTime - pos) < 6) {
              hostPositionOverrideRef.current = pos;
              if (Math.abs(p.currentTime - pos) > 0.3) p.remoteSeek(pos);
            }
            p.pause();
          }
          break;
        case 'RESUME':
          if (!p.isPlaying) {
            // The member's phone started playing `travel` seconds ago from `position`: join them there
            if (typeof cmd.position === 'number') p.remoteSeek(cmd.position + travel);
            p.togglePlay();
          }
          break;
        case 'NEXT':
          p.next();
          break;
        case 'PREVIOUS':
          p.previous();
          break;
        case 'SEEK':
          if (typeof cmd.position !== 'number') break;
          if (cmd.align) {
            // The member's phone is playing the song it picked. If this device is already playing
            // it, jump to where they are; otherwise do it the moment it starts (see 5c).
            if (p.currentTrack?.id === cmd.trackId && p.playbackVerifiedState === 'PLAYING') {
              p.seek(cmd.position + travel);
            } else {
              pendingAlignRef.current = { trackId: cmd.trackId || '', position: cmd.position, serverAt: cmd.serverAt, at: Date.now() };
            }
            break;
          }
          p.seek(cmd.position + (p.isPlaying ? travel : 0));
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
          if (typeof target === 'number' && target >= 0) p.jumpToQueue(target, cmd.song);
          break;
        }
      }
    });
  }, [hostRoomId]);

  // 6. LISTENER RECONCILIATION: follow the host's authoritative state
  const activeRoomRef = useRef<(ListeningRoom & { _live?: boolean }) | null>(syncRoom);
  useEffect(() => {
    activeRoomRef.current = syncRoom;
  }, [syncRoom]);

  const trackKey = (t: Song | null | undefined) => (t ? `${t.id}|${t.youtubeId || ''}` : '');

  /** Where the host is RIGHT NOW, in seconds, corrected for device clock skew */
  const expectedHostPosition = (room: ListeningRoom & { _live?: boolean }): number => {
    const basePos = room.basePosition || 0;
    if (room.playbackState !== 'playing') return basePos;
    // Live-channel times use the live channel's own (very precise) clock offset
    const offset = room._live ? (getLiveServerOffset() ?? getServerClockOffset()) : getServerClockOffset();
    const serverMs = toMillis(room.baseServerTime);
    const elapsedMs = serverMs !== null && offset !== null
      ? Date.now() + offset - serverMs
      : Date.now() - (room.baseTimestamp || Date.now());
    return Math.max(0, basePos + Math.max(0, elapsedMs) / 1000);
  };

  useEffect(() => {
    if (!isListener) {
      lastAppliedTrackKeyRef.current = null;
      lastAppliedVersionRef.current = '';
      return;
    }
    const room = syncRoom;
    if (!room || !room.currentTrack) return;
    const version = syncVersion;
    if (version === lastAppliedVersionRef.current) return;
    if (room._live && live && live.n === liveAppliedNRef.current && playerRef.current.currentTrack?.id === room.currentTrack.id) {
      lastAppliedVersionRef.current = version; // already applied when the live message arrived
      return;
    }

    const p = playerRef.current;
    const remoteTrack = room.currentTrack;

    // This phone already started loading a song it picked: ignore room updates that still
    // describe the old song until the host switches (re-checked when the wait runs out)
    const pending = pendingTrackRef.current;
    if (pending) {
      const waited = Date.now() - pending.at;
      if (remoteTrack.id === pending.id) {
        pendingTrackRef.current = null;
      } else if (waited < 12000) {
        const timer = window.setTimeout(() => setResyncTick(t => t + 1), 12000 - waited + 50);
        return () => window.clearTimeout(timer);
      } else {
        pendingTrackRef.current = null;
      }
    }
    lastAppliedVersionRef.current = version;

    const shouldPlay = room.playbackState === 'playing';
    const expected = expectedHostPosition(room);
    isApplyingRemoteSyncRef.current = true;

    const isNewTrack = trackKey(remoteTrack) !== lastAppliedTrackKeyRef.current || p.currentTrack?.id !== remoteTrack.id;
    // Same song & same video already loaded here (we picked it ourselves): no reload needed
    const alreadyLoaded = Boolean(
      remoteTrack.youtubeId &&
      p.currentTrack?.id === remoteTrack.id &&
      p.currentTrack?.youtubeId === remoteTrack.youtubeId
    );

    if (isNewTrack && !alreadyLoaded) {
      // a) Track changed (or first sync after joining)
      lastAppliedTrackKeyRef.current = trackKey(remoteTrack);
      p.remotePlayTrack(remoteTrack, expected, shouldPlay, room.queue, room.queueIndex);
      lastSeekTimestampRef.current = Date.now();
      window.setTimeout(() => { isApplyingRemoteSyncRef.current = false; }, 400);
      return;
    }
    lastAppliedTrackKeyRef.current = trackKey(remoteTrack);
    // Keep the up-next list identical to the host's (songs added, reordered, removed)
    p.remoteSyncQueue(room.queue || [], room.queueIndex ?? 0);

    const myStart = myTrackStartRef.current;
    const iStartedThis = Boolean(myStart && myStart.id === remoteTrack.id && Date.now() - myStart.at < 20000);
    const hostStillLoading = (room.lastCommandId || '').startsWith('TRACK_CHANGE') || (room.lastCommandId || '').startsWith('natural_next');
    if (!shouldPlay && iStartedThis && hostStillLoading) {
      // The host is still loading the song this phone already plays: keep playing, the host will
      // line up with us in a moment
    } else if (!shouldPlay) {
      // b) Host paused. Only move if we're noticeably off (a needless seek causes a stutter)
      const basePos = room.basePosition || 0;
      if (Math.abs(p.currentTime - basePos) > 0.4) p.remotePause(basePos);
      else p.remotePause();
    } else {
      // c) Host playing: resume if needed, and honour explicit seeks immediately
      const isSeekCmd = (room.lastCommandId || '').startsWith('SEEK');
      const mine = optimisticRef.current;
      const justPressedPlay = Boolean(mine && mine.action === 'RESUME' && Date.now() - mine.at < 4000);
      if (!p.isPlaying) {
        // (If we pressed play ourselves a moment ago, the engine is still starting: leave it)
        if (!justPressedPlay) {
          // Lead compensates for the engine's start-up latency after resume
          p.remoteResume(Math.abs(p.currentTime - expected) < 0.6 ? undefined : expected + 0.35);
          lastSeekTimestampRef.current = Date.now();
        }
      } else if (isSeekCmd && Math.abs(p.currentTime - expected) > 0.6) {
        p.remoteSeek(expected);
        lastSeekTimestampRef.current = Date.now();
      }
    }
    window.setTimeout(() => { isApplyingRemoteSyncRef.current = false; }, 400);
  }, [isListener, syncVersion, syncRoom?.currentTrack, syncRoom?.playbackState, resyncTick]);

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
      // The room still describes another song (host is switching): nothing to compare yet
      if (p.currentTrack?.id !== room.currentTrack.id) return;
      const expected = expectedHostPosition(room);
      const actual = await p.getExactTime();
      const drift = Math.abs(actual - expected);
      setSyncDrift(Math.round(drift * 10) / 10);
      setIsSynced(drift <= 1.0);

      const now = Date.now();
      if (drift > 0.5 && now - lastSeekTimestampRef.current > 4000) {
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
    // Start = a brand-new session: only the host inside, every guest must ask and be accepted
    const room = await friendsService.createOrGetRoom(user, roomName, { fresh: true });
    setActiveRoom(room);
    localStorage.setItem(ACTIVE_ROOM_KEY, room.id);

    // Also ensure active invitation is available for sharing
    let inv = activeInvitation;
    if (!isShareableInvite(inv) || inv!.expiresAt < Date.now()) {
      inv = await friendsService.createInvitation(user, room.name);
      setActiveInvitation(inv);
    }
    return room;
  };

  const endActiveRoom = async (): Promise<void> => {
    if (!activeRoom || !user || activeRoom.hostId !== user.id) return;
    await friendsService.endRoom(activeRoom.id, user.id);
    // After the room says "ended", so listeners never fall back to an old position first
    clearLive(activeRoom.id).catch(() => {});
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

  // Short link: everything else (host, room) is looked up from the invite code itself
  const buildShareUrl = (token: string): string =>
    `${window.location.origin}/j/${encodeURIComponent(token)}`;

  const inviteLink = isShareableInvite(activeInvitation)
    ? buildShareUrl(activeInvitation!.id)
    : '';

  const copyInviteLink = async (): Promise<boolean> => {
    try {
      let targetToken = isShareableInvite(activeInvitation) ? activeInvitation!.id : undefined;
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
    let targetToken = isShareableInvite(activeInvitation) ? activeInvitation!.id : undefined;
    if (!targetToken && user) {
      try {
        const newInv = await generateNewInvite();
        targetToken = newInv.id;
      } catch {}
    }
    const link = targetToken
      ? buildShareUrl(targetToken)
      : `${window.location.origin}/friends`;
    const hostName = user?.displayName || user?.email?.split('@')[0] || 'Your friend';
    // WhatsApp formatting: *bold*, one idea per line, link on its own line so it stays tappable
    const message = [
      '🎧 *OG MUSIC · Listen Together* 🎶',
      '',
      'Hey! 👋',
      `*${hostName}* is inviting you to listen to music together, live 🔴`,
      '',
      '✨ Same song, same moment, on every phone',
      '💬 Chat and send reactions while you listen',
      '',
      '👉 *Tap to join:*',
      link,
      ...(activeRoom?.joinCode ? [
        '',
        `🔢 *Or use room code: ${activeRoom.joinCode}*`,
        'Open OG MUSIC → Friends → type the code → Join',
      ] : []),
    ].join('\n');
    const url = `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank');
  };

  const joinRoomSession = async (roomId: string): Promise<boolean> => {
    if (!user) return false;

    // Retry fetching the room briefly (up to ~4s) in case the host's write hasn't landed yet
    let room = await friendsService.getRoom(roomId);
    let retries = 25;
    while (retries > 0 && (!room || room.status !== 'active' || !room.participants?.[user.id])) {
      await new Promise(r => setTimeout(r, 150));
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

  const joinWithCode = async (rawCode: string): Promise<void> => {
    if (!user) throw new Error('Please sign in first.');
    const code = rawCode.replace(/\D/g, '');
    if (code.length !== 4) throw new Error('Type the 4-digit code.');
    const inv = await friendsService.findRoomByCode(code);
    if (!inv) throw new Error('No room with this code. Check the number and try again.');
    if (inv.hostId === user.id) throw new Error('This is your own room.');
    if (activeRoom?.id === inv.roomId) return;
    await friendsService.requestToJoin(inv, user, code);
    // The host's phone lets us in within a moment
    await new Promise<void>((resolve, reject) => {
      let done = false;
      let unsub: () => void = () => {};
      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        unsub();
        if (err) reject(err); else resolve();
      };
      const timer = window.setTimeout(
        () => finish(new Error("The room didn't answer. Ask the host to keep the app open and try again.")),
        15000,
      );
      unsub = friendsService.subscribeToMyRequest(inv.roomId, user.id, async (r) => {
        if (r?.status === 'accepted') {
          const ok = await joinRoomSession(inv.roomId);
          finish(ok ? undefined : new Error('Could not open the room. Please try again.'));
        } else if (r?.status === 'rejected') {
          finish(new Error('The host did not let you in.'));
        }
      });
    });
  };

  const newRoomCode = async (): Promise<void> => {
    if (!activeRoom || !user || activeRoom.hostId !== user.id) return;
    const code = await friendsService.assignRoomCode(activeRoom, user);
    if (!code) throw new Error('Could not make a new code. Try again.');
  };

  const renameRoom = async (name: string): Promise<void> => {
    if (!activeRoom || !user || activeRoom.hostId !== user.id) return;
    await friendsService.renameRoom(activeRoom.id, name);
  };

  // Host: every room gets a 4-digit code
  const assigningCodeRef = useRef(false);
  useEffect(() => {
    if (!isHost || !activeRoom || !user || activeRoom.joinCode || assigningCodeRef.current) return;
    assigningCodeRef.current = true;
    friendsService.assignRoomCode(activeRoom, user)
      .catch(() => {})
      .finally(() => { assigningCodeRef.current = false; });
  }, [isHost, activeRoom?.id, activeRoom?.joinCode, user]);

  // Host: people who typed the right code come straight in (no Let in / Say no)
  const codeAdmittedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!isHost || !activeRoom?.joinCode || !user) return;
    for (const req of allPendingRequests) {
      if (req.status !== 'pending' || req.roomId !== activeRoom.id) continue;
      if (req.joinCode !== activeRoom.joinCode) continue;
      const key = `${req.id}_${req.createdAt}`;
      if (codeAdmittedRef.current.has(key)) continue;
      codeAdmittedRef.current.add(key);
      friendsService.respondToRequest(req, user, true)
        .then(() => showToast(`${req.userDisplayName || 'A friend'} joined with the code`, 'success'))
        .catch(() => { codeAdmittedRef.current.delete(key); });
    }
  }, [isHost, activeRoom?.id, activeRoom?.joinCode, user, allPendingRequests]);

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

  // Nobody joins without the host's answer: every join request (friend or not) is shown to
  // the host with Accept / Reject.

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
        joinWithCode,
        newRoomCode,
        renameRoom,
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
