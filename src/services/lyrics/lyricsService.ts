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

  // 1. Exact match (fast, uses the song length)
  if (artist && duration > 40) {
    const params = new URLSearchParams({ track_name: title, artist_name: artist, duration: String(Math.round(duration)) });
    const exact = toLyrics(await getJson<LrcLibRecord>(`${API}/get?${params}`));
    if (exact?.synced) return exact;
  }

  // 2. Search by title + artist, then by title only
  const searches = [
    artist ? new URLSearchParams({ track_name: title, artist_name: artist }) : null,
    new URLSearchParams({ q: artist ? `${title} ${artist}` : title }),
  ].filter(Boolean) as URLSearchParams[];

  for (const params of searches) {
    const results = await getJson<LrcLibRecord[]>(`${API}/search?${params}`);
    const best = results ? pickBest(results.slice(0, 20), duration) : null;
    if (best) return toLyrics(best);
  }
  return null;
}

export function fetchLyrics(song: Song, duration: number): Promise<Lyrics | null> {
  // Cache per song and per "length known or not", so a better match is tried once the length arrives
  const key = `${song.id}|${duration > 40 ? 'len' : 'nolen'}`;
  let pending = cache.get(key);
  if (!pending) {
    pending = lookup(song, duration);
    cache.set(key, pending);
    // Don't remember network failures forever: allow a retry later
    pending.then(r => { if (!r) setTimeout(() => cache.delete(key), 5 * 60 * 1000); });
  }
  return pending;
}

export type LyricsStatus = 'idle' | 'loading' | 'ready' | 'none';

/** Lyrics for the given song. Waits briefly for the real song length so the best match is found. */
export function useLyrics(song: Song | null, duration: number): { status: LyricsStatus; lyrics: Lyrics | null } {
  const [state, setState] = useState<{ id: string | null; status: LyricsStatus; lyrics: Lyrics | null }>({
    id: null,
    status: 'idle',
    lyrics: null,
  });
  const songId = song?.id ?? null;
  const knownLength = duration > 40 ? duration : (song?.originalDuration || 0);
  const hasLength = knownLength > 40;

  useEffect(() => {
    if (!song) {
      setState({ id: null, status: 'idle', lyrics: null });
      return;
    }
    let cancelled = false;
    setState({ id: song.id, status: 'loading', lyrics: null });
    // Give the player a moment to report the real length (better match), but don't wait forever
    const delay = hasLength ? 0 : 1500;
    const timer = window.setTimeout(() => {
      fetchLyrics(song, knownLength).then(lyrics => {
        if (!cancelled) setState({ id: song.id, status: lyrics ? 'ready' : 'none', lyrics });
      });
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // Re-run only when the song changes (or its length first becomes known)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songId, hasLength]);

  if (state.id !== songId) return { status: song ? 'loading' : 'idle', lyrics: null };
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
