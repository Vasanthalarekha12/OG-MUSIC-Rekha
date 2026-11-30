import { useEffect, useState } from 'react';
import type { Song } from '../../types';

/**
 * Lyrics from LRCLIB (https://lrclib.net): free, no API key, CORS enabled.
 * Only the song title, artist and length are sent.
 */

export interface LyricLine {
  time: number; // seconds
  text: string;
}

export interface Lyrics {
  synced: LyricLine[] | null; // time-coded lines, when available
  plain: string | null;
}

interface LrcLibRecord {
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const API = 'https://lrclib.net/api';
const cache = new Map<string, Promise<Lyrics | null>>();

/** "Song Name (From \"Movie\") | Lyrical Video" -> "Song Name" */
export function cleanSongTitle(title: string, artist = ''): string {
  // "Artist - Song (Official Video)": keep the song part, not the artist part
  const dash = title.split(/\s[–—-]\s/);
  if (dash.length > 1 && artist && dash[0].toLowerCase().includes(artist.toLowerCase().split(/[,&]/)[0].trim())) {
    title = dash.slice(1).join(' - ');
  }
  return title
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&quot;/g, "'")
    .replace(/\s*[([{][^)\]}]*[)\]}]/g, ' ')
    .replace(/\s*[|–—-]\s.*$/, ' ')
    .replace(/\b(official|lyrical|lyrics?|full\s+(video|song|audio)|video\s+song|audio\s+song|hd|4k)\b/gi, ' ')
    .replace(/\b(ft|feat)\.?\s.*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstArtist(artist: string): string {
  return (artist || '').split(/,|&|\bfeat\.?|\bft\.?|\bx\b/i)[0].replace(/\s*-\s*topic$/i, '').trim();
}

export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,2}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (stamps.length === 0) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of stamps) {
      const time = parseInt(m[1], 10) * 60 + parseFloat(m[2].replace(':', '.'));
      lines.push({ time, text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

function toLyrics(rec: LrcLibRecord | null | undefined): Lyrics | null {
  if (!rec || rec.instrumental) return null;
  const synced = rec.syncedLyrics ? parseLrc(rec.syncedLyrics) : [];
  const plain = rec.plainLyrics?.trim() || null;
  if (synced.length === 0 && !plain) return null;
  return { synced: synced.length > 0 ? synced : null, plain };
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** Prefer synced lyrics, then a length close to the song's length. */
function pickBest(records: LrcLibRecord[], duration: number): LrcLibRecord | null {
  const usable = records
    .filter(r => !r.instrumental && (r.syncedLyrics || r.plainLyrics))
    // Synced lines from a different-length version would be out of time: show them as plain text instead
    .map(r => (duration > 40 && r.duration && Math.abs(r.duration - duration) > 8 && r.syncedLyrics
      ? { ...r, syncedLyrics: null }
      : r));
  if (usable.length === 0) return null;
  const score = (r: LrcLibRecord) => {
    let s = r.syncedLyrics ? 100 : 0;
    if (duration > 0 && r.duration) s -= Math.min(60, Math.abs(r.duration - duration));
    return s;
  };
  return usable.sort((a, b) => score(b) - score(a))[0];
}

async function lookup(song: Song, duration: number): Promise<Lyrics | null> {
  const artist = firstArtist(song.artistName);
  const title = cleanSongTitle(song.title, artist);
  if (!title) return null;

  // All lookups start at the same moment (not one after another), so lyrics are ready
  // about as fast as the song itself. Preference order is kept: exact match, then
  // title + artist search, then a free-text search.
  const exactP: Promise<Lyrics | null> = artist && duration > 40
    ? getJson<LrcLibRecord>(`${API}/get?${new URLSearchParams({ track_name: title, artist_name: artist, duration: String(Math.round(duration)) })}`)
        .then(r => { const l = toLyrics(r); return l?.synced ? l : null; })
    : Promise.resolve(null);
  const searchP = (params: URLSearchParams | null): Promise<Lyrics | null> => params
    ? getJson<LrcLibRecord[]>(`${API}/search?${params}`).then(results => {
        const best = results ? pickBest(results.slice(0, 20), duration) : null;
        return best ? toLyrics(best) : null;
      })
    : Promise.resolve(null);
  const byTitleArtist = searchP(artist ? new URLSearchParams({ track_name: title, artist_name: artist }) : null);
  const freeText = searchP(new URLSearchParams({ q: artist ? `${title} ${artist}` : title }));

  // Return the moment the best available answer is known, without waiting for slower ones
  const ordered = [exactP, byTitleArtist, freeText];
  return new Promise<Lyrics | null>(resolve => {
    const results: (Lyrics | null | undefined)[] = [undefined, undefined, undefined];
    const settle = () => {
      // First synced result whose better-ranked lookups have all finished
      for (let i = 0; i < ordered.length; i++) {
        const r = results[i];
        if (r === undefined) return; // a better lookup is still running
        if (r?.synced) { resolve(r); return; }
      }
      // Nothing synced anywhere: fall back to plain lyrics, in the same order
      resolve(results.find(r => r) || null);
    };
    ordered.forEach((p, i) => p.catch(() => null).then(r => { results[i] = r; settle(); }));
  });
}

// ---- Lyrics remembered on this phone, so a song played before shows its lyrics instantly ----
const STORE_KEY = 'og_music_lyrics_v1';
const STORE_MAX = 120;
type Stored = Record<string, { l: Lyrics; t: number }>;
let storeMem: Stored | null = null;
function readStore(): Stored {
  if (!storeMem) {
    try { storeMem = JSON.parse(localStorage.getItem(STORE_KEY) || '{}') as Stored; } catch { storeMem = {}; }
  }
  return storeMem;
}
function writeStore(id: string, lyrics: Lyrics) {
  try {
    const all = readStore();
    all[id] = { l: lyrics, t: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > STORE_MAX) {
      keys.sort((a, b) => all[a].t - all[b].t).slice(0, keys.length - STORE_MAX).forEach(k => delete all[k]);
    }
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch { /* storage full / blocked: memory cache still works */ }
}
/** Lyrics already known for this song (memory or saved on the phone), without any network */
export function getCachedLyrics(song: Song | null): Lyrics | null {
  if (!song) return null;
  return readStore()[song.id]?.l || null;
}

export function fetchLyrics(song: Song, duration: number): Promise<Lyrics | null> {
  const saved = getCachedLyrics(song);
  if (saved?.synced) return Promise.resolve(saved);

  const hasLen = duration > 40;
  const key = `${song.id}|${hasLen ? 'len' : 'nolen'}`;
  let pending = cache.get(key);
  if (!pending) {
    // A lookup without the length may already have found synced lyrics: reuse it
    const earlier = hasLen ? cache.get(`${song.id}|nolen`) : undefined;
    pending = (earlier
      ? earlier.then(r => (r?.synced ? r : lookup(song, duration)))
      : lookup(song, duration)
    ).then(r => r || saved || null);
    cache.set(key, pending);
    pending.then(r => {
      if (r) writeStore(song.id, r);
      // Don't remember network failures forever: allow a retry later
      else setTimeout(() => cache.delete(key), 5 * 60 * 1000);
    });
  }
  return pending;
}

/**
 * Start looking up lyrics before they are shown (the moment a song is picked, and for the
 * next song in the queue), so they appear together with the music.
 */
export function prefetchLyrics(song: Song | null | undefined): void {
  if (!song) return;
  const len = song.originalDuration || (song.duration && song.duration > 40 ? song.duration : 0);
  fetchLyrics(song, len).catch(() => {});
}

export type LyricsStatus = 'idle' | 'loading' | 'ready' | 'none';

/** Lyrics for the given song, shown as soon as they are known (no waiting for the song length). */
export function useLyrics(song: Song | null, duration: number): { status: LyricsStatus; lyrics: Lyrics | null } {
  const [state, setState] = useState<{ id: string | null; status: LyricsStatus; lyrics: Lyrics | null }>({
    id: null,
    status: 'idle',
    lyrics: null,
  });
  const songId = song?.id ?? null;
  const knownLength = duration > 40 ? duration : (song?.originalDuration || song?.duration || 0);
  const hasLength = knownLength > 40;

  useEffect(() => {
    if (!song) {
      setState({ id: null, status: 'idle', lyrics: null });
      return;
    }
    let cancelled = false;
    // Show saved lyrics instantly; otherwise "loading" (but keep lyrics already on screen for this song)
    const saved = getCachedLyrics(song);
    setState(prev => (saved
      ? { id: song.id, status: 'ready', lyrics: saved }
      : prev.id === song.id && prev.lyrics ? prev : { id: song.id, status: 'loading', lyrics: null }));
    fetchLyrics(song, knownLength).then(lyrics => {
      if (cancelled) return;
      setState(prev => {
        // Never replace synced lyrics with a worse result
        if (prev.id === song.id && prev.lyrics?.synced && !lyrics?.synced) return prev;
        return { id: song.id, status: lyrics ? 'ready' : 'none', lyrics };
      });
    });
    return () => { cancelled = true; };
    // Re-run only when the song changes (or its length first becomes known)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songId, hasLength]);

  if (state.id !== songId) {
    const saved = getCachedLyrics(song);
    if (saved) return { status: 'ready', lyrics: saved };
    return { status: song ? 'loading' : 'idle', lyrics: null };
  }
  return { status: state.status, lyrics: state.lyrics };
}

/** Index of the line being sung at `time` (-1 before the first line). */
export function activeLineIndex(lines: LyricLine[], time: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= time + 0.25) idx = i;
    else break;
  }
  return idx;
}
