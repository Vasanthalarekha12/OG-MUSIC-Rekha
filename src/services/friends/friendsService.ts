import {
  collection,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  deleteField,
  arrayUnion,
  arrayRemove,
  increment,
  orderBy,
  limit,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { onAppResume } from '../firebase/resume';
import type { User, Song, QueueItem } from '../../types';
import type {
  ListeningRoom,
  RoomInvitation,
  RoomJoinRequest,
  Friendship,
  FriendRequest,
  RoomParticipant,
  RoomControlCommand,
  RoomMessage
} from '../../types/friends';
import {
  publishRelayMessage,
  pollRelayMessages,
  subscribeRelayTopic
} from './cloudRelay';

// ------------------------------------------------------------------
// Transport policy
// Firestore is the single source of truth whenever it is configured.
// The public ntfy.sh relay is ONLY used as an offline/unconfigured fallback:
//  - it is public (anyone who guesses a topic can read emails / room data)
//  - it rejects payloads > 4KB (a room with a queue is bigger than that)
//  - replaying old relay messages caused stale room states to overwrite fresh ones
// ------------------------------------------------------------------
const relayPublish = (topic: string, data: unknown): Promise<boolean> =>
  db ? Promise.resolve(false) : publishRelayMessage(topic, data);
const relaySubscribe = <T,>(topic: string, cb: (data: T) => void): (() => void) =>
  db ? () => {} : subscribeRelayTopic<T>(topic, cb);
const relayPoll = <T,>(topic: string): Promise<T[]> =>
  db ? Promise.resolve([]) : pollRelayMessages<T>(topic);

// ------------------------------------------------------------------
// Server clock offset (serverTime - localTime), estimated from heartbeat round-trips.
// Phones' clocks are often several seconds off; without this, listeners in another city
// would compute the host's position wrongly.
// ------------------------------------------------------------------
const offsetSamples: number[] = [];
let pendingProbe: { t0: number; t1?: number; serverMs?: number } | null = null;

function finalizeProbe() {
  if (!pendingProbe || pendingProbe.t1 === undefined || pendingProbe.serverMs === undefined) return;
  const { t0, t1, serverMs } = pendingProbe;
  pendingProbe = null;
  if (t1 - t0 > 5000) return; // too slow to be accurate
  offsetSamples.push(serverMs - (t0 + t1) / 2);
  if (offsetSamples.length > 7) offsetSamples.shift();
}

export function getServerClockOffset(): number | null {
  if (offsetSamples.length === 0) return null;
  const sorted = [...offsetSamples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Converts a Firestore Timestamp / number / null into epoch ms */
export function toMillis(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === 'number') return value;
  const v = value as { toMillis?: () => number };
  return typeof v.toMillis === 'function' ? v.toMillis() : null;
}

// ------------------------------------------------------------------
// Current name & photo of a user (what they set in Settings), read from their profile document.
// ------------------------------------------------------------------
type PublicProfile = { displayName?: string; photoURL?: string };
function readPublicProfile(d: Record<string, unknown>): PublicProfile {
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const plainPhoto = str(d.photoURL);
  return {
    displayName: str(d.customDisplayName) || str(d.displayName),
    photoURL: str(d.customPhotoThumb)
      || (d.customPhotoRemoved ? undefined : (plainPhoto && !plainPhoto.startsWith('data:') ? plainPhoto : undefined)),
  };
}

/**
 * Short, easy-to-share invite code (8 letters/digits, no look-alikes like 0/o or 1/l).
 * 31^8 ≈ 850 billion combinations, so codes can't be guessed.
 */
function shortInviteCode(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => alphabet[b % alphabet.length]).join('');
}

/**
 * The photo to store in shared documents (rooms, friends, requests). An uploaded photo is kept
 * as a tiny thumbnail there, so room updates stay small and fast.
 */
function sharedPhoto(user: User): string | undefined {
  if (user.photoThumbURL) return user.photoThumbURL;
  if (user.photoURL && !user.photoURL.startsWith('data:')) return user.photoURL;
  return undefined;
}

/** Strip undefined (Firestore rejects them) and heavy fields from songs stored in rooms */
function slimSong(song: Song | null | undefined): Song | null {
  if (!song) return null;
  const { lyrics: _lyrics, ...rest } = song;
  void _lyrics;
  return JSON.parse(JSON.stringify(rest));
}

function slimQueue(queue: QueueItem[] | undefined): QueueItem[] {
  return (queue || []).slice(0, 50).map(q => ({ id: q.id, song: slimSong(q.song) as Song }));
}

/** Up to 50 queue songs around the playing one (10 before it), with the index inside that window */
function queueWindow(queue: QueueItem[], index: number): { queue: QueueItem[]; index: number } {
  const all = queue || [];
  const i = Math.max(0, Math.min(index, all.length - 1));
  const start = Math.max(0, Math.min(i - 10, all.length - 50));
  return { queue: slimQueue(all.slice(start, start + 50)), index: all.length ? i - start : 0 };
}

// Local storage keys for testing / offline fallback
const LS_ROOMS = 'og_music_ls_rooms';
const LS_INVITES = 'og_music_ls_invites';
const LS_REQUESTS = 'og_music_ls_requests';
const LS_FRIENDSHIPS = 'og_music_ls_friendships';

// BroadcastChannel for instant multi-tab event synchronization
const channel = typeof window !== 'undefined' && 'BroadcastChannel' in window
  ? new BroadcastChannel('og_music_friends_sync_channel')
  : null;

function readLocal<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocal<T>(key: string, data: Record<string, T>) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
    if (channel) {
      channel.postMessage({ type: 'SYNC_UPDATE', key });
    }
  } catch {}
}

export class FriendsService {
  // ==========================================
  // INVITATIONS
  // ==========================================

  async createInvitation(host: User, roomTitleArg?: string): Promise<RoomInvitation> {
    const inviteToken = shortInviteCode();
    const roomId = 'room_' + host.id;
    const now = Date.now();
    const expiresAt = now + 7 * 24 * 60 * 60 * 1000; // 7 days

    // Ensure the listening room exists before generating invitation; the invite shows the real room name
    const room = await this.createOrGetRoom(host, roomTitleArg);
    const roomTitle = roomTitleArg || room.name;

    const invitation: RoomInvitation = {
      id: inviteToken,
      roomId,
      hostId: host.id,
      hostName: host.displayName || host.email.split('@')[0],
      hostEmail: host.email,
      roomTitle,
      status: 'active',
      createdAt: now,
      expiresAt,
    };

    // 1. Primary: Save to Firestore if available
    if (db) {
      try {
        await setDoc(doc(db, 'roomInvitations', inviteToken), invitation);
      } catch (err) {
        console.warn('Firestore invitation write skipped:', err);
      }
    }

    // 2. Global Cloud Relay: Broadcast so recipients on any network can resolve it immediately
    relayPublish(`og_inv_${inviteToken}`, invitation).catch(() => {});

    // 3. Local storage mirror
    const all = readLocal<RoomInvitation>(LS_INVITES);
    all[inviteToken] = invitation;
    writeLocal(LS_INVITES, all);

    return invitation;
  }

  /**
   * Resolves an invitation across Firestore, Cloud Relay, URL parameters, and local cache.
   * Guarantees recipient sees authentic host details even before Firestore sync.
   */
  async getInvitation(inviteToken: string, searchParams?: URLSearchParams): Promise<RoomInvitation | null> {
    if (!inviteToken) return null;

    // 1. Instant resolution from URL search parameters if available
    let paramFallback: RoomInvitation | null = null;
    if (searchParams) {
      const hostName = searchParams.get('h');
      const roomTitle = searchParams.get('r');
      const hostId = searchParams.get('hid');
      const roomId = searchParams.get('rid');
      if (hostName && hostId) {
        paramFallback = {
          id: inviteToken,
          roomId: roomId || `room_${hostId}`,
          hostId,
          hostName,
          hostEmail: '',
          roomTitle: roomTitle || `${hostName}'s Room`,
          status: 'active',
          createdAt: Date.now(),
          expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
        };
      }
    }

    // 2. Check Firestore
    if (db) {
      try {
        const snap = await getDoc(doc(db, 'roomInvitations', inviteToken));
        if (snap.exists()) {
          const inv = snap.data() as RoomInvitation;
          if (inv.expiresAt < Date.now()) {
            return { ...inv, status: 'expired' };
          }
          return inv;
        }
      } catch (err) {
        console.warn('Firestore invitation lookup fallback:', err);
      }
    }

    // 3. Check Global Cloud Relay
    try {
      const relayMessages = await relayPoll<RoomInvitation>(`og_inv_${inviteToken}`);
      if (relayMessages.length > 0) {
        const inv = relayMessages[relayMessages.length - 1];
        if (inv.expiresAt < Date.now()) {
          return { ...inv, status: 'expired' };
        }
        return inv;
      }
    } catch {}

    // 4. Check local store
    const all = readLocal<RoomInvitation>(LS_INVITES);
    const inv = all[inviteToken] || null;
    if (inv) {
      if (inv.expiresAt < Date.now()) {
        return { ...inv, status: 'expired' };
      }
      return inv;
    }

    // 5. Fall back to parsed URL parameters if present
    return paramFallback;
  }

  // ==========================================
  // 4-DIGIT ROOM CODES
  // Stored as public "invitations" with id code_1234 (anyone can look a code up; only its host
  // can create, change or delete it). The guest's join request carries the code and the host's
  // phone admits them automatically when it matches.
  // ==========================================

  /** Give the host's room a fresh 4-digit code (replacing the old one) */
  async assignRoomCode(room: ListeningRoom, host: User): Promise<string | null> {
    if (!db) return null;
    const firestore = db;
    const now = Date.now();
    for (let attempt = 0; attempt < 20; attempt++) {
      const bytes = new Uint16Array(1);
      crypto.getRandomValues(bytes);
      const code = String(1000 + (bytes[0] % 9000));
      if (code === room.joinCode) continue;
      const ref = doc(firestore, 'roomInvitations', `code_${code}`);
      try {
        const existing = await getDoc(ref);
        if (existing.exists() && (existing.data() as RoomInvitation).hostId !== host.id) continue; // someone else's
        const codeDoc: RoomInvitation = {
          id: `code_${code}`,
          roomId: room.id,
          hostId: host.id,
          hostName: host.displayName || host.email.split('@')[0],
          hostEmail: '', // public document: no email
          roomTitle: room.name,
          status: 'active',
          createdAt: now,
          expiresAt: now + 24 * 60 * 60 * 1000,
          isCode: true,
        };
        await setDoc(ref, codeDoc);
      } catch {
        continue; // taken (not ours) or offline: try another number
      }
      await updateDoc(doc(firestore, 'listeningRooms', room.id), { joinCode: code });
      if (room.joinCode) this.deleteRoomCode(room.joinCode).catch(() => {});
      return code;
    }
    return null;
  }

  async deleteRoomCode(code: string): Promise<void> {
    if (!db || !code) return;
    await deleteDoc(doc(db, 'roomInvitations', `code_${code}`));
  }

  /** Guest typed a code: the room it opens, or null if the code is wrong / old */
  async findRoomByCode(code: string): Promise<RoomInvitation | null> {
    if (!db || !/^\d{4}$/.test(code)) return null;
    try {
      const snap = await getDocFromServer(doc(db, 'roomInvitations', `code_${code}`));
      if (!snap.exists()) return null;
      const inv = snap.data() as RoomInvitation;
      if (!inv.isCode || inv.status !== 'active' || inv.expiresAt < Date.now()) return null;
      const room = await this.getRoom(inv.roomId);
      if (!room || room.status !== 'active' || room.joinCode !== code) return null;
      return { ...inv, hostName: room.participants?.[room.hostId]?.displayName || inv.hostName, roomTitle: room.name };
    } catch {
      return null;
    }
  }

  /** Host renames the room */
  async renameRoom(roomId: string, name: string): Promise<void> {
    const clean = name.trim().slice(0, 40);
    if (!clean) throw new Error('Please type a name.');
    if (db) {
      await updateDoc(doc(db, 'listeningRooms', roomId), { name: clean, customName: true, updatedAt: Date.now() });
      return;
    }
    const room = await this.getRoom(roomId);
    if (room) await this.saveRoom({ ...room, name: clean, customName: true, updatedAt: Date.now() });
  }

  async revokeInvitation(inviteToken: string, hostId: string): Promise<void> {
    if (db) {
      try {
        const ref = doc(db, 'roomInvitations', inviteToken);
        const snap = await getDoc(ref);
        if (snap.exists() && (snap.data() as RoomInvitation).hostId === hostId) {
          await updateDoc(ref, { status: 'revoked' });
        }
      } catch (err) {
        console.warn('Firestore revoke error:', err);
      }
    }

    relayPublish(`og_inv_${inviteToken}`, { status: 'revoked', id: inviteToken }).catch(() => {});

    const all = readLocal<RoomInvitation>(LS_INVITES);
    if (all[inviteToken] && all[inviteToken].hostId === hostId) {
      all[inviteToken].status = 'revoked';
      writeLocal(LS_INVITES, all);
    }
  }

  async getSentInvitations(hostId: string): Promise<RoomInvitation[]> {
    if (db) {
      try {
        const q = query(
          collection(db, 'roomInvitations'),
          where('hostId', '==', hostId)
        );
        const snap = await getDocs(q);
        // Room codes live in the same collection (code_1234) but are not shareable invite links
        return snap.docs
          .map(d => d.data() as RoomInvitation)
          .filter(inv => !inv.isCode && !inv.id.startsWith('code_'));
      } catch (err) {
        console.warn('Firestore sent invitations fallback:', err);
      }
    }

    const all = readLocal<RoomInvitation>(LS_INVITES);
    return Object.values(all).filter(inv => inv.hostId === hostId);
  }

  // ==========================================
  // JOIN REQUESTS & APPROVAL FLOW
  // ==========================================

  async requestToJoin(invite: RoomInvitation, user: User, joinCode?: string): Promise<RoomJoinRequest> {
    if (invite.hostId === user.id) {
      throw new Error('You cannot join your own room as a guest listener.');
    }
    if (invite.status !== 'active') {
      throw new Error(`This invitation is ${invite.status}. Please ask the host for a new link.`);
    }

    // Enforce 10-member total room capacity
    const room = await this.getRoom(invite.roomId);
    const maxCap = room?.maxCapacity || 10;
    const memberCount = room ? Object.keys(room.participants || {}).length : 1;
    if (memberCount >= maxCap) {
      throw new Error(`This listening room is full (${maxCap}/${maxCap} members). Cannot send request.`);
    }

    const requestId = `${invite.roomId}_${user.id}`;
    const now = Date.now();
    const request: RoomJoinRequest = {
      id: requestId,
      roomId: invite.roomId,
      inviteToken: invite.id,
      hostId: invite.hostId,
      userId: user.id,
      userDisplayName: user.displayName || user.email.split('@')[0],
      userEmail: user.email,
      userPhotoURL: sharedPhoto(user),
      ...(joinCode ? { joinCode } : {}),
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };

    // 1. Primary: Save to Firestore
    if (db) {
      try {
        // Always a fresh "pending" request: any earlier answer for this room is replaced
        await setDoc(doc(db, 'roomJoinRequests', requestId), request);
      } catch (err) {
        console.warn('Join request could not be sent:', err);
        throw new Error('Could not send your request. Check your internet and try again.');
      }
    }

    // 2. Global Cloud Relay: Deliver directly to host's device in real-time
    relayPublish(`og_reqs_${invite.hostId}`, request).catch(() => {});

    // 3. Local storage mirror
    const all = readLocal<RoomJoinRequest>(LS_REQUESTS);
    all[requestId] = request;
    writeLocal(LS_REQUESTS, all);

    return request;
  }

  async respondToRequest(
    request: RoomJoinRequest,
    host: User,
    accept: boolean
  ): Promise<ListeningRoom | null> {
    if (request.hostId !== host.id) {
      throw new Error('Unauthorized: Only the room host can approve or reject join requests.');
    }

    const newStatus = accept ? 'accepted' : 'rejected';
    const now = Date.now();

    // 1. Update Request status in Firestore. When accepting, this happens only AFTER the guest has
    //    been added to the room, so their phone finds them inside on the first look (no retry wait).
    const markRequest = async () => {
      if (!db) return;
      try {
        await updateDoc(doc(db, 'roomJoinRequests', request.id), {
          status: newStatus,
          updatedAt: now,
        });
      } catch (err) {
        console.warn('Firestore respond request fallback:', err);
      }
    };
    if (!accept) await markRequest();

    // 2. Local store update
    const reqs = readLocal<RoomJoinRequest>(LS_REQUESTS);
    if (reqs[request.id]) {
      reqs[request.id].status = newStatus;
      reqs[request.id].updatedAt = now;
      writeLocal(LS_REQUESTS, reqs);
    }

    // 3. Global Cloud Relay: Notify recipient device instantly
    relayPublish(`og_appr_${request.roomId}_${request.userId}`, {
      status: newStatus,
      requestId: request.id,
      roomId: request.roomId,
      hostName: host.displayName || host.email.split('@')[0],
      updatedAt: now,
    }).catch(() => {});

    if (accept) {
      // 4. Add as participant to the room
      let room = await this.getRoom(request.roomId);
      if (!room) {
        room = await this.createOrGetRoom(host);
      }

      const maxCap = room.maxCapacity || 10;
      const currentCount = Object.keys(room.participants || {}).length;
      if (currentCount >= maxCap) {
        throw new Error(`This room is at maximum capacity of ${maxCap} members.`);
      }

      const participant: RoomParticipant = {
        id: request.userId,
        displayName: request.userDisplayName,
        email: request.userEmail,
        photoURL: request.userPhotoURL,
        role: 'listener',
        joinedAt: now,
        lastHeartbeat: now,
        playbackState: 'idle',
      };
      const updatedParticipants = {
        ...room.participants,
        [request.userId]: participant,
      };

      const updatedRoom: ListeningRoom = {
        ...room,
        participants: updatedParticipants,
        memberUids: Object.keys(updatedParticipants),
        updatedAt: now,
      };

      if (db) {
        // Field-level update: never clobbers playback state written concurrently by the host
        await updateDoc(doc(db, 'listeningRooms', room.id), {
          [`participants.${request.userId}`]: JSON.parse(JSON.stringify(participant)),
          memberUids: arrayUnion(request.userId),
          updatedAt: now,
        });
      } else {
        await this.saveRoom(updatedRoom);
      }

      await markRequest();

      // 5. Establish permanent Friendship
      await this.createFriendship(host, {
        id: request.userId,
        displayName: request.userDisplayName,
        email: request.userEmail,
        photoURL: request.userPhotoURL,
      });

      return updatedRoom;
    }
    return null;
  }

  subscribeToIncomingRequests(
    hostId: string,
    callback: (requests: RoomJoinRequest[]) => void
  ): () => void {
    const activeRequestsMap = new Map<string, RoomJoinRequest>();

    const emit = () => {
      const list = Array.from(activeRequestsMap.values()).filter(r => r.status === 'pending');
      callback(list);
    };

    // Pre-populate from local store (offline mode only: in cloud mode it can be out of date)
    if (!db) {
      const local = readLocal<RoomJoinRequest>(LS_REQUESTS);
      for (const r of Object.values(local)) {
        if (r.hostId === hostId) {
          activeRequestsMap.set(r.id, r);
        }
      }
    }
    emit();

    let unsubFirestore = () => {};
    if (db) {
      try {
        const q = query(
          collection(db, 'roomJoinRequests'),
          where('hostId', '==', hostId)
        );
        const apply = (docs: { data: () => unknown }[]) => {
          // Exactly what is in the cloud now (removed requests are dropped too)
          activeRequestsMap.clear();
          for (const docSnap of docs) {
            const data = docSnap.data() as RoomJoinRequest;
            activeRequestsMap.set(data.id, data);
          }
          emit();
        };
        const unsubLive = onSnapshot(q, (snapshot) => apply(snapshot.docs),
          (err) => console.warn('Join request listener error:', err));
        // Safety net: if the phone's live connection is asleep, still see a request within ~3s.
        // (Asks the server directly; cheap: only this host's few requests.)
        let polling = false;
        const check = () => {
          if (polling || document.visibilityState !== 'visible') return;
          // Only while running a room (nobody else can receive join requests)
          if (!localStorage.getItem('og_music_active_room_id')) return;
          polling = true;
          getDocsFromServer(q).then(s => apply(s.docs)).catch(() => {}).finally(() => { polling = false; });
        };
        const timer = window.setInterval(check, 3000);
        const unsubResume = onAppResume(check);
        unsubFirestore = () => { unsubLive(); window.clearInterval(timer); unsubResume(); };
      } catch {}
    }

    // Subscribe to Global Cloud Relay for instant multi-network delivery
    const unsubRelay = relaySubscribe<RoomJoinRequest>(`og_reqs_${hostId}`, (req) => {
      if (req && req.id && req.hostId === hostId) {
        activeRequestsMap.set(req.id, req);
        const all = readLocal<RoomJoinRequest>(LS_REQUESTS);
        all[req.id] = req;
        writeLocal(LS_REQUESTS, all);
        emit();
      }
    });

    const handler = (e: MessageEvent) => {
      if (db) return; // cloud mode: the Firestore listener above is authoritative
      if (e.data?.key === LS_REQUESTS || e.data?.type === 'SYNC_UPDATE') {
        const updated = readLocal<RoomJoinRequest>(LS_REQUESTS);
        for (const r of Object.values(updated)) {
          if (r.hostId === hostId) activeRequestsMap.set(r.id, r);
        }
        emit();
      }
    };
    if (channel) channel.addEventListener('message', handler);
    window.addEventListener('storage', emit);

    return () => {
      unsubFirestore();
      unsubRelay();
      if (channel) channel.removeEventListener('message', handler);
      window.removeEventListener('storage', emit);
    };
  }

  /** Forget a join request after leaving / being removed, so the next invite starts a fresh request */
  async forgetMyRequest(roomId: string, userId: string): Promise<void> {
    const requestId = `${roomId}_${userId}`;
    const all = readLocal<RoomJoinRequest>(LS_REQUESTS);
    if (all[requestId]) {
      delete all[requestId];
      writeLocal(LS_REQUESTS, all);
    }
    if (db) {
      try {
        await deleteDoc(doc(db, 'roomJoinRequests', requestId));
      } catch {}
    }
  }

  async getMyRequest(roomId: string, userId: string): Promise<RoomJoinRequest | null> {
    const requestId = `${roomId}_${userId}`;
    // Firestore is authoritative when configured (local copies can be stale after leaving a room)
    if (db) {
      try {
        const snap = await getDoc(doc(db, 'roomJoinRequests', requestId));
        return snap.exists() ? (snap.data() as RoomJoinRequest) : null;
      } catch (err) {
        console.warn('Firestore getMyRequest error:', err);
      }
    }
    // 1. Check local store
    const local = readLocal<RoomJoinRequest>(LS_REQUESTS);
    if (local[requestId]) {
      return local[requestId];
    }
    // 2. Check Firestore
    if (db) {
      try {
        const snap = await getDoc(doc(db, 'roomJoinRequests', requestId));
        if (snap.exists()) {
          const req = snap.data() as RoomJoinRequest;
          const all = readLocal<RoomJoinRequest>(LS_REQUESTS);
          all[requestId] = req;
          writeLocal(LS_REQUESTS, all);
          return req;
        }
      } catch (err) {
        console.warn('Firestore getMyRequest error:', err);
      }
    }
    return null;
  }

  subscribeToMyRequest(
    roomId: string,
    userId: string,
    callback: (request: RoomJoinRequest | null) => void
  ): () => void {
    const requestId = `${roomId}_${userId}`;
    let isFinished = false;

    // Local store seed only in offline mode (Firestore delivers the authoritative state immediately)
    const local = readLocal<RoomJoinRequest>(LS_REQUESTS);
    if (!db && local[requestId]) {
      callback(local[requestId]);
    }

    let unsubFirestore = () => {};
    if (db) {
      try {
        const ref = doc(db, 'roomJoinRequests', requestId);
        const unsubLive = onSnapshot(ref, (snap) => {
          if (isFinished) return;
          if (snap.exists()) {
            callback(snap.data() as RoomJoinRequest);
          }
        }, () => {});
        // Safety net: the host's answer arrives within ~3s even if the live connection is asleep
        let lastStatus = '';
        const check = () => {
          if (isFinished || document.visibilityState !== 'visible') return;
          getDocFromServer(ref).then(snap => {
            if (isFinished || !snap.exists()) return;
            const req = snap.data() as RoomJoinRequest;
            if (req.status !== 'pending' && req.status !== lastStatus) {
              lastStatus = req.status;
              callback(req);
            }
          }).catch(() => {});
        };
        const timer = window.setInterval(check, 3000);
        const unsubResume = onAppResume(check);
        unsubFirestore = () => { unsubLive(); window.clearInterval(timer); unsubResume(); };
      } catch {}
    }

    // Subscribe to Cloud Relay for approval broadcast
    const unsubRelay = relaySubscribe<{ status: 'accepted' | 'rejected'; roomId: string }>(
      `og_appr_${roomId}_${userId}`,
      (payload) => {
        if (isFinished) return;
        if (payload?.status) {
          const req: RoomJoinRequest = {
            id: requestId,
            roomId,
            inviteToken: '',
            hostId: '',
            userId,
            userDisplayName: '',
            userEmail: '',
            status: payload.status,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          const all = readLocal<RoomJoinRequest>(LS_REQUESTS);
          all[requestId] = req;
          writeLocal(LS_REQUESTS, all);
          callback(req);
        }
      }
    );

    const update = () => {
      if (isFinished || db) return; // Firestore mode: ignore possibly-stale local mirror
      const all = readLocal<RoomJoinRequest>(LS_REQUESTS);
      if (all[requestId]) callback(all[requestId]);
    };
    if (channel) channel.addEventListener('message', update);
    window.addEventListener('storage', update);

    return () => {
      isFinished = true;
      unsubFirestore();
      unsubRelay();
      if (channel) channel.removeEventListener('message', update);
      window.removeEventListener('storage', update);
    };
  }

  // ==========================================
  // FRIENDSHIPS (ACCEPTED FRIENDS)
  // ==========================================

  async createFriendship(userA: User, userB: User): Promise<void> {
    const sortedIds = [userA.id, userB.id].sort();
    const friendshipId = `${sortedIds[0]}_${sortedIds[1]}`;
    const now = Date.now();

    const friendship: Friendship = {
      id: friendshipId,
      users: [userA.id, userB.id],
      userA: {
        id: userA.id,
        displayName: userA.displayName || userA.email.split('@')[0],
        email: userA.email,
        ...(sharedPhoto(userA) ? { photoURL: sharedPhoto(userA) } : {}),
      },
      userB: {
        id: userB.id,
        displayName: userB.displayName || userB.email.split('@')[0],
        email: userB.email,
        ...(sharedPhoto(userB) ? { photoURL: sharedPhoto(userB) } : {}),
      },
      status: 'accepted',
      createdAt: now,
      updatedAt: now,
    };

    if (db) {
      try {
        await setDoc(doc(db, 'friendships', friendshipId), friendship, { merge: true });
      } catch (err) {
        console.warn('Firestore friendship write fallback:', err);
      }
    }

    const all = readLocal<Friendship>(LS_FRIENDSHIPS);
    all[friendshipId] = friendship;
    writeLocal(LS_FRIENDSHIPS, all);
  }

  /** After a profile change: show my new name and photo in the room I'm in, right away */
  async updateMyRoomProfile(roomId: string, user: User): Promise<void> {
    if (!db) return;
    await updateDoc(doc(db, 'listeningRooms', roomId), {
      [`participants.${user.id}.displayName`]: user.displayName || user.email.split('@')[0],
      [`participants.${user.id}.photoURL`]: sharedPhoto(user) ?? null,
    });
  }

  /** After a profile change: show the new name and photo to every friend */
  async syncProfileToFriends(user: User): Promise<void> {
    if (!db) return;
    const firestore = db;
    const snap = await getDocs(query(collection(firestore, 'friendships'), where('users', 'array-contains', user.id)));
    const photo = sharedPhoto(user) ?? null;
    const name = user.displayName || user.email.split('@')[0];
    await Promise.all(snap.docs.map(d => {
      const f = d.data() as Friendship;
      const side = f.userA?.id === user.id ? 'userA' : f.userB?.id === user.id ? 'userB' : null;
      if (!side) return Promise.resolve();
      return updateDoc(d.ref, {
        [`${side}.displayName`]: name,
        [`${side}.photoURL`]: photo,
        updatedAt: Date.now(),
      }).catch(() => {});
    }));
  }

  async removeFriend(userId: string, friendId: string): Promise<void> {
    const sortedIds = [userId, friendId].sort();
    const friendshipId = `${sortedIds[0]}_${sortedIds[1]}`;

    if (db) {
      try {
        await deleteDoc(doc(db, 'friendships', friendshipId));
      } catch {}
    }

    const all = readLocal<Friendship>(LS_FRIENDSHIPS);
    delete all[friendshipId];
    writeLocal(LS_FRIENDSHIPS, all);
  }

  subscribeToFriends(
    userId: string,
    callback: (friends: User[]) => void
  ): () => void {
    if (db) {
      try {
        const q = query(
          collection(db, 'friendships'),
          where('users', 'array-contains', userId)
        );
        // Live profile of every friend: a name / photo change shows up the moment it is saved
        const firestore = db;
        const profiles = new Map<string, PublicProfile>();
        const profileUnsubs = new Map<string, () => void>();
        let base: User[] = [];
        const emitFriends = () => callback(base.map(f => {
          const prof = profiles.get(f.id);
          return prof ? { ...f, displayName: prof.displayName || f.displayName, photoURL: prof.photoURL ?? f.photoURL } : f;
        }));
        const unsubFriendships = onSnapshot(q, (snap) => {
          const list = snap.docs.map(d => d.data() as Friendship);
          const friends: User[] = list
            .filter(f => f.status === 'accepted')
            .map(f => {
              const other = f.userA.id === userId ? f.userB : f.userA;
              return {
                id: other.id,
                displayName: other.displayName,
                email: other.email,
                photoURL: other.photoURL,
              };
            });
          base = friends;
          // Start listening to new friends' profiles, stop for removed ones
          const ids = new Set(friends.map(f => f.id));
          for (const id of ids) {
            if (profileUnsubs.has(id)) continue;
            profileUnsubs.set(id, onSnapshot(doc(firestore, 'users', id), (u) => {
              if (u.exists()) profiles.set(id, readPublicProfile(u.data() as Record<string, unknown>));
              emitFriends();
            }, () => {}));
          }
          for (const [id, un] of profileUnsubs) {
            if (!ids.has(id)) { un(); profileUnsubs.delete(id); profiles.delete(id); }
          }
          emitFriends();
        });
        return () => {
          unsubFriendships();
          profileUnsubs.forEach(un => un());
          profileUnsubs.clear();
        };
      } catch {}
    }

    const update = () => {
      const all = readLocal<Friendship>(LS_FRIENDSHIPS);
      const friends: User[] = Object.values(all)
        .filter(f => f.users.includes(userId) && f.status === 'accepted')
        .map(f => {
          const other = f.userA.id === userId ? f.userB : f.userA;
          return {
            id: other.id,
            displayName: other.displayName,
            email: other.email,
            photoURL: other.photoURL,
          };
        });
      callback(friends);
    };

    update();
    const handler = () => update();
    if (channel) channel.addEventListener('message', handler);
    window.addEventListener('storage', update);

    return () => {
      if (channel) channel.removeEventListener('message', handler);
      window.removeEventListener('storage', update);
    };
  }

  // ==========================================
  // EMAIL FRIEND REQUESTS
  // ==========================================

  /**
   * Sends a friend request addressed to an email. Keyed by email so the
   * recipient sees it as soon as they sign in, even if they have no account yet.
   */
  async sendFriendRequestByEmail(from: User, rawEmail: string): Promise<FriendRequest> {
    const toEmail = rawEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
      throw new Error('Please enter a valid email address.');
    }
    if (toEmail === (from.email || '').toLowerCase()) {
      throw new Error('You cannot send a friend request to yourself.');
    }
    if (!db) {
      throw new Error('Friend requests need a cloud connection. Please try again online.');
    }

    const requestId = `${from.id}_${toEmail}`;
    const now = Date.now();
    const req: FriendRequest = {
      id: requestId,
      fromId: from.id,
      fromName: from.displayName || from.email.split('@')[0],
      fromEmail: from.email,
      ...(sharedPhoto(from) ? { fromPhotoURL: sharedPhoto(from) } : {}),
      toEmail,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };

    await setDoc(doc(db, 'friendRequests', requestId), req);
    return req;
  }

  async respondToFriendRequest(req: FriendRequest, me: User, accept: boolean): Promise<void> {
    if (!db) throw new Error('Cloud connection unavailable.');
    if ((me.email || '').toLowerCase() !== req.toEmail) {
      throw new Error('This friend request is not addressed to you.');
    }

    if (accept) {
      await this.createFriendship(
        { id: req.fromId, displayName: req.fromName, email: req.fromEmail, photoURL: req.fromPhotoURL },
        me
      );
    }
    await updateDoc(doc(db, 'friendRequests', req.id), {
      status: accept ? 'accepted' : 'declined',
      updatedAt: Date.now(),
    });
  }

  async cancelFriendRequest(requestId: string): Promise<void> {
    if (!db) return;
    await deleteDoc(doc(db, 'friendRequests', requestId));
  }

  subscribeToFriendRequests(
    me: User,
    onIncoming: (reqs: FriendRequest[]) => void,
    onOutgoing: (reqs: FriendRequest[]) => void
  ): () => void {
    if (!db || !me.email) {
      onIncoming([]);
      onOutgoing([]);
      return () => {};
    }
    const unsubIn = onSnapshot(
      query(collection(db, 'friendRequests'), where('toEmail', '==', me.email.toLowerCase())),
      (snap) => onIncoming(snap.docs.map(d => d.data() as FriendRequest).filter(r => r.status === 'pending')),
      (err) => console.warn('Incoming friend requests listener error:', err)
    );
    const unsubOut = onSnapshot(
      query(collection(db, 'friendRequests'), where('fromId', '==', me.id)),
      (snap) => onOutgoing(snap.docs.map(d => d.data() as FriendRequest).filter(r => r.status === 'pending')),
      (err) => console.warn('Outgoing friend requests listener error:', err)
    );
    return () => {
      unsubIn();
      unsubOut();
    };
  }

  // ==========================================
  // LISTENING ROOMS (REAL-TIME PLAYBACK SYNC)
  // ==========================================

  async getRoom(roomId: string): Promise<ListeningRoom | null> {
    if (!roomId) return null;

    if (db) {
      try {
        const snap = await getDoc(doc(db, 'listeningRooms', roomId));
        return snap.exists() ? (snap.data() as ListeningRoom) : null;
      } catch (err) {
        console.warn('Firestore getRoom error, using local fallback:', err);
      }
    }

    // Offline / unconfigured fallback only
    try {
      const recent = await relayPoll<ListeningRoom>(`og_room_${roomId}`);
      if (recent.length > 0) {
        return recent.reduce((a, b) => ((b.stateVersion || 0) >= (a.stateVersion || 0) ? b : a));
      }
    } catch {}

    const all = readLocal<ListeningRoom>(LS_ROOMS);
    return all[roomId] || null;
  }

  async saveRoom(room: ListeningRoom): Promise<void> {
    const clean: ListeningRoom = JSON.parse(JSON.stringify({
      ...room,
      currentTrack: slimSong(room.currentTrack),
      queue: slimQueue(room.queue),
    }));

    if (db) {
      // Full overwrite (no merge) so removed participants really disappear
      await setDoc(doc(db, 'listeningRooms', room.id), clean);
    } else {
      relayPublish(`og_room_${room.id}`, clean).catch(() => {});
    }

    const all = readLocal<ListeningRoom>(LS_ROOMS);
    all[room.id] = clean;
    writeLocal(LS_ROOMS, all);
  }

  async createOrGetRoom(
    host: User,
    roomName: string = `${host.displayName || host.email.split('@')[0]}'s Room`,
    opts: { fresh?: boolean } = {}
  ): Promise<ListeningRoom> {
    const roomId = 'room_' + host.id;
    const existing = await this.getRoom(roomId);

    // `fresh` = the host pressed Start: always a new session with only the host inside.
    // (A room left open from an earlier day must not let its old members straight back in.)
    if (existing && existing.status === 'active' && !opts.fresh) {
      return existing;
    }
    // A new session gets a new code; the old one stops working
    if (existing?.joinCode) this.deleteRoomCode(existing.joinCode).catch(() => {});
    if (existing?.customName && existing.name) {
      roomName = existing.name;
    }

    const now = Date.now();
    const hostParticipant: RoomParticipant = {
      id: host.id,
      displayName: host.displayName || host.email.split('@')[0],
      email: host.email,
      ...(sharedPhoto(host) ? { photoURL: sharedPhoto(host) } : {}),
      role: 'host',
      joinedAt: now,
      lastHeartbeat: now,
    };

    const newRoom: ListeningRoom = {
      id: roomId,
      name: roomName,
      ...(existing?.customName ? { customName: true } : {}),
      hostId: host.id,
      hostName: host.displayName || host.email.split('@')[0],
      ...(sharedPhoto(host) ? { hostPhotoURL: sharedPhoto(host) } : {}),
      status: 'active',
      currentTrack: null,
      playbackState: 'paused',
      basePosition: 0,
      baseTimestamp: now,
      stateVersion: 1,
      queue: [],
      queueIndex: -1,
      participants: {
        [host.id]: hostParticipant,
      },
      memberUids: [host.id],
      maxCapacity: 10,
      shuffleEnabled: false,
      repeatMode: 'off',
      createdAt: now,
      updatedAt: now,
    };

    await this.saveRoom(newRoom);
    // A new session reuses the room id: clear every answer / request left from earlier sessions,
    // so nobody gets in on an old "accepted" and the host decides on each request again
    await this.clearJoinRequests(roomId, host.id);
    return newRoom;
  }

  private async clearJoinRequests(roomId: string, hostId: string): Promise<void> {
    if (!db) return;
    try {
      const reqs = await getDocs(query(collection(db, 'roomJoinRequests'), where('hostId', '==', hostId)));
      await Promise.all(reqs.docs
        .filter(d => (d.data() as RoomJoinRequest).roomId === roomId)
        .map(d => deleteDoc(d.ref).catch(() => {})));
    } catch (err) {
      console.warn('Old join requests could not be cleared:', err);
    }
  }

  async updatePlaybackState(
    roomId: string,
    hostId: string,
    update: {
      currentTrack?: Song | null;
      playbackState?: 'playing' | 'paused';
      basePosition?: number;
      queue?: QueueItem[];
      queueIndex?: number;
      shuffleEnabled?: boolean;
      repeatMode?: 'off' | 'all' | 'one';
      lastCommandId?: string;
    }
  ): Promise<void> {
    const now = Date.now();

    if (db) {
      // Single field-level write: no read-before-write round trip (lower latency),
      // never touches the participants map, and stamps the authoritative server time.
      const patch: Record<string, unknown> = {
        baseTimestamp: now,
        baseServerTime: serverTimestamp(),
        stateVersion: increment(1),
        lastCommandId: update.lastCommandId || `cmd_${now}`,
        updatedAt: now,
      };
      if (update.currentTrack !== undefined) {
        const t = slimSong(update.currentTrack);
        patch.currentTrack = t;
        patch.trackId = t?.id ?? null;
        patch.providerId = t?.sourceType ?? null;
        patch.trackTitle = t?.title ?? null;
        patch.artistName = t?.artistName ?? null;
        patch.albumId = t?.albumId ?? null;
      }
      if (update.playbackState !== undefined) patch.playbackState = update.playbackState;
      if (update.basePosition !== undefined) patch.basePosition = Math.max(0, update.basePosition);
      if (update.queue !== undefined) {
        // Long queues: keep a window around the playing song so listeners always see the right one
        const win = queueWindow(update.queue, update.queueIndex ?? 0);
        patch.queue = win.queue;
        patch.queueIndex = win.index;
      } else if (update.queueIndex !== undefined) {
        patch.queueIndex = update.queueIndex;
      }
      if (update.shuffleEnabled !== undefined) patch.shuffleEnabled = update.shuffleEnabled;
      if (update.repeatMode !== undefined) patch.repeatMode = update.repeatMode;

      await updateDoc(doc(db, 'listeningRooms', roomId), patch);
      return;
    }

    // ---- Offline fallback (local / relay) ----
    const room = await this.getRoom(roomId);
    if (!room || room.status !== 'active') return;
    if (room.hostId !== hostId) {
      throw new Error('Unauthorized: Only the host may broadcast playback updates.');
    }
    const currentTrack = update.currentTrack !== undefined ? update.currentTrack : room.currentTrack;
    await this.saveRoom({
      ...room,
      currentTrack,
      trackId: currentTrack?.id,
      providerId: currentTrack?.sourceType,
      trackTitle: currentTrack?.title,
      artistName: currentTrack?.artistName,
      albumId: currentTrack?.albumId,
      playbackState: update.playbackState ?? room.playbackState,
      basePosition: update.basePosition ?? room.basePosition,
      baseTimestamp: now,
      stateVersion: (room.stateVersion || 0) + 1,
      queue: update.queue ?? room.queue,
      queueIndex: update.queueIndex ?? room.queueIndex,
      shuffleEnabled: update.shuffleEnabled ?? room.shuffleEnabled,
      repeatMode: update.repeatMode ?? room.repeatMode,
      lastCommandId: update.lastCommandId || `cmd_${now}`,
      updatedAt: now,
    });
  }

  /**
   * A member with control pauses / plays / seeks: written straight to the room so every phone
   * (the host's too) follows in one hop. Throws if the room's rules don't allow it yet.
   */
  async memberSetPlayback(
    roomId: string,
    playbackState: 'playing' | 'paused',
    position: number,
    commandId: string,
  ): Promise<void> {
    if (!db) throw new Error('offline');
    const now = Date.now();
    await updateDoc(doc(db, 'listeningRooms', roomId), {
      playbackState,
      basePosition: Math.max(0, position),
      baseTimestamp: now,
      baseServerTime: serverTimestamp(),
      stateVersion: increment(1),
      lastCommandId: commandId,
      updatedAt: now,
    });
  }

  async sendHeartbeat(
    roomId: string,
    user: User,
    playbackState: 'idle' | 'buffering' | 'playing' | 'paused' | 'failed' = 'idle'
  ): Promise<void> {
    const now = Date.now();

    if (db) {
      try {
        const roomRef = doc(db, 'listeningRooms', roomId);
        const probe: { t0: number; t1?: number; serverMs?: number } = { t0: now };
        pendingProbe = probe;
        await updateDoc(roomRef, {
          [`participants.${user.id}.lastHeartbeat`]: now,
          [`participants.${user.id}.serverHeartbeat`]: serverTimestamp(),
          [`participants.${user.id}.playbackState`]: playbackState,
          [`participants.${user.id}.displayName`]: user.displayName || user.email.split('@')[0],
          [`participants.${user.id}.photoURL`]: sharedPhoto(user) || null,
        });
        if (pendingProbe === probe) {
          probe.t1 = Date.now();
          finalizeProbe();
        }
      } catch {
        // Participant may have been removed — ignore
      }
      return;
    }

    relayPublish(`og_hb_${roomId}`, {
      userId: user.id,
      lastHeartbeat: now,
      playbackState,
      displayName: user.displayName || user.email.split('@')[0],
      photoURL: sharedPhoto(user) || null,
    }).catch(() => {});

    const all = readLocal<ListeningRoom>(LS_ROOMS);
    if (all[roomId] && all[roomId].participants && all[roomId].participants[user.id]) {
      all[roomId].participants[user.id].lastHeartbeat = now;
      all[roomId].participants[user.id].playbackState = playbackState;
      writeLocal(LS_ROOMS, all);
    }
  }

  async leaveRoom(roomId: string, userId: string): Promise<void> {
    if (db) {
      const snap = await getDoc(doc(db, 'listeningRooms', roomId)).catch(() => null);
      const room = snap && snap.exists() ? (snap.data() as ListeningRoom) : null;
      if (!room) return;
      if (room.hostId === userId) {
        await this.endRoom(roomId, userId);
        return;
      }
      await updateDoc(doc(db, 'listeningRooms', roomId), {
        [`participants.${userId}`]: deleteField(),
        memberUids: arrayRemove(userId),
        updatedAt: Date.now(),
      });
      await this.forgetMyRequest(roomId, userId);
      return;
    }

    const room = await this.getRoom(roomId);
    if (!room) return;
    if (room.hostId === userId) {
      await this.endRoom(roomId, userId);
      return;
    }
    const updatedParticipants = { ...room.participants };
    delete updatedParticipants[userId];
    await this.saveRoom({
      ...room,
      participants: updatedParticipants,
      memberUids: Object.keys(updatedParticipants),
      updatedAt: Date.now(),
    });
  }

  async removeParticipant(roomId: string, hostId: string, participantId: string): Promise<void> {
    if (participantId === hostId) return;
    if (db) {
      await updateDoc(doc(db, 'listeningRooms', roomId), {
        [`participants.${participantId}`]: deleteField(),
        memberUids: arrayRemove(participantId),
        updatedAt: Date.now(),
      });
      // Remove the old approval so a kicked user must request again
      try {
        await deleteDoc(doc(db, 'roomJoinRequests', `${roomId}_${participantId}`));
      } catch {}
      return;
    }

    const room = await this.getRoom(roomId);
    if (!room || room.hostId !== hostId) return;
    const updatedParticipants = { ...room.participants };
    delete updatedParticipants[participantId];
    await this.saveRoom({
      ...room,
      participants: updatedParticipants,
      memberUids: Object.keys(updatedParticipants),
      updatedAt: Date.now(),
    });
  }

  // ==========================================
  // SHARED CONTROL (host lets friends control the music)
  // ==========================================

  /** Member asks the host for control (or withdraws the ask). */
  async setWantsControl(roomId: string, userId: string, wants: boolean): Promise<void> {
    if (db) {
      await updateDoc(doc(db, 'listeningRooms', roomId), {
        [`participants.${userId}.wantsControl`]: wants,
        updatedAt: Date.now(),
      });
      return;
    }
    const room = await this.getRoom(roomId);
    if (!room?.participants?.[userId]) return;
    room.participants[userId] = { ...room.participants[userId], wantsControl: wants };
    await this.saveRoom({ ...room, updatedAt: Date.now() });
  }

  /** Host gives or takes back control from a member. */
  async setParticipantControl(roomId: string, hostId: string, participantId: string, canControl: boolean): Promise<void> {
    if (participantId === hostId) return;
    if (db) {
      // Never recreate a half-empty entry for someone who has just left or been removed
      const snap = await getDoc(doc(db, 'listeningRooms', roomId));
      const current = snap.exists() ? (snap.data() as ListeningRoom) : null;
      if (!current?.participants?.[participantId]?.id) return;
      await updateDoc(doc(db, 'listeningRooms', roomId), {
        [`participants.${participantId}.canControl`]: canControl,
        [`participants.${participantId}.wantsControl`]: false,
        updatedAt: Date.now(),
      });
      return;
    }
    const room = await this.getRoom(roomId);
    if (!room || room.hostId !== hostId || !room.participants?.[participantId]) return;
    room.participants[participantId] = { ...room.participants[participantId], canControl, wantsControl: false };
    await this.saveRoom({ ...room, updatedAt: Date.now() });
  }

  /**
   * A co-controller sends a playback command; the host's device carries it out.
   * Each command is its own document (a queue), so quick taps or two controllers at once are never lost.
   */
  async sendControlCommand(roomId: string, command: RoomControlCommand): Promise<void> {
    const clean: RoomControlCommand = JSON.parse(JSON.stringify({
      ...command,
      ...(command.song ? { song: slimSong(command.song) } : {}),
      ...(command.songs ? { songs: command.songs.map(s => slimSong(s)) } : {}),
    }));
    if (db) {
      await setDoc(doc(db, 'listeningRooms', roomId, 'commands', clean.id), clean);
      return;
    }
    const room = await this.getRoom(roomId);
    if (!room || room.status !== 'active') return;
    await this.saveRoom({ ...room, controlCommand: clean, updatedAt: Date.now() });
  }

  /**
   * Host side: deliver each new command exactly once, oldest first, then delete it.
   * Commands already waiting when the host (re)connects are discarded, never replayed.
   */
  subscribeToControlCommands(roomId: string, onCommand: (cmd: RoomControlCommand) => void): () => void {
    const seen = new Set<string>();
    if (db) {
      const firestore = db;
      let initial = true;
      return onSnapshot(collection(firestore, 'listeningRooms', roomId, 'commands'), (snap) => {
        const added = snap.docChanges()
          .filter(c => c.type === 'added')
          .map(c => c.doc.data() as RoomControlCommand)
          .sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
        for (const cmd of added) {
          if (!cmd?.id || seen.has(cmd.id)) continue;
          seen.add(cmd.id);
          if (!initial) onCommand(cmd);
          deleteDoc(doc(firestore, 'listeningRooms', roomId, 'commands', cmd.id)).catch(() => {});
        }
        initial = false;
      }, (err) => console.warn('Control command listener error:', err));
    }
    // Offline fallback: the latest command lives on the room itself
    let initial = true;
    return this.subscribeToRoom(roomId, (room) => {
      const cmd = room?.controlCommand;
      if (cmd?.id && !seen.has(cmd.id)) {
        seen.add(cmd.id);
        if (!initial) onCommand(cmd);
      }
      initial = false;
    });
  }

  async endRoom(roomId: string, hostId: string): Promise<void> {
    if (db) {
      try {
        const current = await this.getRoom(roomId);
        if (current?.joinCode) await this.deleteRoomCode(current.joinCode);
      } catch { /* the code expires by itself */ }
      await updateDoc(doc(db, 'listeningRooms', roomId), {
        status: 'ended',
        playbackState: 'paused',
        updatedAt: Date.now(),
      });
      // Clean up the join requests for this room so the next session starts fresh
      await this.clearJoinRequests(roomId, hostId);
      return;
    }

    const room = await this.getRoom(roomId);
    if (!room || room.hostId !== hostId) return;
    await this.saveRoom({
      ...room,
      status: 'ended',
      playbackState: 'paused',
      updatedAt: Date.now(),
    });
  }

  // ==========================================
  // ROOM CHAT & REACTIONS
  // ==========================================

  async sendRoomMessage(roomId: string, user: User, type: 'text' | 'reaction', rawText: string): Promise<void> {
    const text = rawText.trim().slice(0, 500);
    if (!text) return;
    if (!db) throw new Error('Room chat needs a cloud connection.');
    const ref = doc(collection(db, 'listeningRooms', roomId, 'messages'));
    const msg: RoomMessage = {
      id: ref.id,
      roomId,
      userId: user.id,
      displayName: user.displayName || user.email.split('@')[0],
      ...(sharedPhoto(user) ? { photoURL: sharedPhoto(user) } : {}),
      type,
      text,
      createdAt: Date.now(),
    };
    await setDoc(ref, msg);
  }

  subscribeToRoomMessages(
    roomId: string,
    sinceMs: number,
    callback: (messages: RoomMessage[]) => void
  ): () => void {
    if (!db) {
      callback([]);
      return () => {};
    }
    const q = query(
      collection(db, 'listeningRooms', roomId, 'messages'),
      where('createdAt', '>=', sinceMs || 0),
      orderBy('createdAt', 'desc'),
      limit(80)
    );
    return onSnapshot(q, (snap) => {
      callback(snap.docs.map(d => d.data() as RoomMessage).reverse());
    }, (err) => console.warn('Room chat listener error:', err));
  }

  subscribeToRoom(
    roomId: string,
    callback: (room: ListeningRoom | null) => void,
    currentUserId?: string
  ): () => void {
    if (db) {
      let lastServerHeartbeat = 0;
      return onSnapshot(doc(db, 'listeningRooms', roomId), (snap) => {
        if (!snap.exists()) {
          callback(null);
          return;
        }
        const data = snap.data() as ListeningRoom;

        // Clock-offset probe: our own heartbeat's server timestamp came back
        if (currentUserId && !snap.metadata.hasPendingWrites) {
          const mine = data.participants?.[currentUserId] as (RoomParticipant & { serverHeartbeat?: unknown }) | undefined;
          const serverMs = toMillis(mine?.serverHeartbeat);
          if (serverMs && serverMs !== lastServerHeartbeat) {
            lastServerHeartbeat = serverMs;
            if (pendingProbe) {
              pendingProbe.serverMs = serverMs;
              if (pendingProbe.t1 === undefined) pendingProbe.t1 = Date.now();
              finalizeProbe();
            }
          }
        }
        callback(data);
      }, (err) => {
        console.warn('Room listener error:', err);
      });
    }

    // ---------------- Offline / unconfigured fallback ----------------
    let latestVersion = -1;
    const emitIfNewer = (room: ListeningRoom) => {
      const v = room.stateVersion || 0;
      if (v < latestVersion) return;
      latestVersion = v;
      callback(room);
    };

    const unsubRelay = relaySubscribe<ListeningRoom>(`og_room_${roomId}`, (updatedRoom) => {
      if (updatedRoom && updatedRoom.id === roomId) {
        const all = readLocal<ListeningRoom>(LS_ROOMS);
        all[roomId] = updatedRoom;
        writeLocal(LS_ROOMS, all);
        emitIfNewer(updatedRoom);
      }
    });

    const update = () => {
      const all = readLocal<ListeningRoom>(LS_ROOMS);
      if (all[roomId]) emitIfNewer(all[roomId]);
    };

    update();
    const handler = (e: MessageEvent) => {
      if (e.data?.key === LS_ROOMS || e.data?.type === 'SYNC_UPDATE') {
        update();
      }
    };
    if (channel) channel.addEventListener('message', handler);
    window.addEventListener('storage', update);

    return () => {
      unsubRelay();
      if (channel) channel.removeEventListener('message', handler);
      window.removeEventListener('storage', update);
    };
  }
}

export const friendsService = new FriendsService();
