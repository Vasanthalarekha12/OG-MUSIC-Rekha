import { ref, onValue, update, set, serverTimestamp, increment } from 'firebase/database';
import { rtdb } from '../firebase/config';

/**
 * Live playback channel for listening rooms (Firebase Realtime Database, Singapore region).
 *
 * Play / pause / seek / position go through here: an always-open WebSocket to a nearby server,
 * so a tap reaches every phone in a fraction of a second (the same idea as Supabase-style
 * "broadcast" used by listen-together apps). Song, queue, members and chat stay in Firestore.
 *
 *   live/{roomId}/members/{uid} = { c: canControl }   written by the host only
 *   live/{roomId}/state         = { s, p, t, c, k, by, n }  written by the host or a member with control
 */
export interface LiveState {
  s: 'playing' | 'paused'; // playback state
  p: number;               // position (seconds) at server time t
  t: number;               // server time (ms) the position was true
  c: string;               // command id (e.g. PAUSE_m_<uid>_<ts>, anchor_<ts>)
  k: string;               // track key `${id}|${youtubeId}` the state belongs to
  by: string;              // uid of the writer
  n: number;               // increasing counter
  /** The song itself (small JSON), so a song change reaches everyone at live-channel speed */
  tr?: string;
}

let serverOffsetMs: number | null = null;
let offsetSubscribed = false;
function ensureOffset() {
  if (offsetSubscribed || !rtdb) return;
  offsetSubscribed = true;
  onValue(ref(rtdb, '.info/serverTimeOffset'), (snap) => {
    const v = snap.val();
    if (typeof v === 'number') serverOffsetMs = v;
  });
}

/** serverTime - localTime in ms, measured by the live channel (null until known) */
export function getLiveServerOffset(): number | null {
  ensureOffset();
  return serverOffsetMs;
}

export function liveAvailable(): boolean {
  return Boolean(rtdb);
}

export async function writeLive(
  roomId: string,
  state: { s: 'playing' | 'paused'; p: number; c: string; k: string; by: string; tr?: string },
): Promise<void> {
  if (!rtdb) throw new Error('live channel unavailable');
  ensureOffset();
  await update(ref(rtdb, `live/${roomId}/state`), {
    s: state.s,
    p: Math.max(0, Number.isFinite(state.p) ? state.p : 0),
    c: state.c,
    k: state.k,
    by: state.by,
    ...(state.tr ? { tr: state.tr } : {}),
    t: serverTimestamp(),
    n: increment(1),
  });
}

/** Host: who may read the live channel, and who may control it */
export async function setLiveMembers(roomId: string, members: Record<string, { c: boolean }>): Promise<void> {
  if (!rtdb) return;
  await set(ref(rtdb, `live/${roomId}/members`), members);
}

export async function clearLive(roomId: string): Promise<void> {
  if (!rtdb) return;
  // The rules allow writing `members` and `state`, not the room node itself
  await update(ref(rtdb, `live/${roomId}`), { members: null, state: null });
}

/**
 * Follow the room's live state. A new member may be refused for a moment until the host's phone
 * lists them, so a refused subscription retries every second (up to ~1 minute).
 */
export function subscribeLive(roomId: string, cb: (state: LiveState | null) => void): () => void {
  if (!rtdb) return () => {};
  const database = rtdb;
  ensureOffset();
  let stopped = false;
  let unsub: () => void = () => {};
  let retries = 0;
  let timer: number | undefined;
  const start = () => {
    if (stopped) return;
    unsub = onValue(
      ref(database, `live/${roomId}/state`),
      (snap) => { retries = 0; cb((snap.val() as LiveState | null) ?? null); },
      () => {
        if (stopped || retries++ > 60) return;
        timer = window.setTimeout(start, 1000);
      },
    );
  };
  start();
  return () => {
    stopped = true;
    if (timer) window.clearTimeout(timer);
    unsub();
  };
}

/** Just what a phone needs to start playing the song (keeps live messages small) */
export function packTrack(song: {
  id: string; title: string; artistName?: string; coverUrl?: string; youtubeId?: string;
  sourceType?: string; duration?: number; originalDuration?: number; albumName?: string;
  albumId?: string; artistId?: string; audioUrl?: string;
} | null | undefined): string | undefined {
  if (!song) return undefined;
  const slim = {
    id: song.id, title: song.title, artistName: song.artistName, coverUrl: song.coverUrl,
    youtubeId: song.youtubeId, sourceType: song.sourceType, duration: song.duration,
    originalDuration: song.originalDuration, albumName: song.albumName, albumId: song.albumId,
    artistId: song.artistId, audioUrl: song.audioUrl,
  };
  const json = JSON.stringify(slim);
  return json.length < 2900 ? json : undefined;
}
