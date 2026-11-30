/**
 * MARUDHAM OG MUSIC — Universal Full Song Resolution Engine
 * Ensures played tracks play the COMPLETE full song instead of the 30-second iTunes preview.
 *
 * Strategy:
 *  1. Verified catalog (exact title match only — no fuzzy substring guessing).
 *  2. Cached resolution (versioned, so stale/wrong IDs from older builds are ignored).
 *  3. YouTube search → ranked candidates. Candidates are scored on title/artist match,
 *     junk keywords (cover, karaoke, slowed, jukebox, ...) and — when available — how close
 *     the video length is to the real song length reported by iTunes.
 *  4. If the YouTube player later reports the video as non-embeddable / removed,
 *     PlayerContext calls `markUnplayable()` and asks for the next candidate.
 */

import { youtubeService } from '../youtube/youtubeService';
import { YOUTUBE_API_BASE, YOUTUBE_API_KEY } from '../youtube/youtubeApi';
import { slugify } from '../../utils/stringUtils';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase/config';
import type { Song } from '../../types';

// Verified (checked against YouTube oEmbed) full-length official video IDs.
// Keys must equal the cleaned, lowercased song title exactly.
const POPULAR_FULL_TRACK_CATALOG: Record<string, string> = {
  // Devara
  'fear song': 'CKpbdCciELk',
  'chuttamalle': 'GWNrPJyRTcA',

  // Pushpa 1 & 2
  'daakko daakko meka': 'gKKDbWAKL9U',
  'angaaron': '0DVAM48BhQU',
  'angaaron the couple song': '0DVAM48BhQU',
  'the couple song': '0DVAM48BhQU',

  // RRR
  'naatu naatu': '4_eEgJhsBMo',

  // Kalki 2898 AD
  'bhairava anthem': '5UfGZFrXKig',

  // Leo & Jailer (Anirudh)
  'naa ready': '3wDiqlTNlfQ',
  'hukum': 'DsjRNPrvq6U',
  'hukum thalaivar alappara': 'DsjRNPrvq6U',

  // Guntur Kaaram
  'kurchi madathapetti': 'gh3FyLT7WVg',

  // Animal
  'arjan vailly': 'zqGW6x_5N0k',

  // Kick / DC
  'hangover': '1gqBb4Y7LJA',
  'hangova': '8fYBnwVEdx8',

  // Others
  'kadalalle': '2ySr4lR0XFg',
  'butta bomma': '2mDCVzruYzQ',
  'buttabomma': '2mDCVzruYzQ',
  'arabic kuthu': 'KUN5Uf9mObQ',
};

// Bump when resolution logic changes so stale cached IDs are discarded.
const CACHE_PREFIX = 'og_full_song_v2_';
const BAD_IDS_KEY = 'og_full_song_bad_ids_v1';

const JUNK_KEYWORDS = [
  'cover', 'karaoke', 'instrumental', 'reaction', 'slowed', 'reverb', '8d', 'lofi', 'lo-fi',
  'remix', 'jukebox', 'teaser', 'promo', 'shorts', '#shorts', 'status', 'ringtone', 'bgm',
  'making', 'behind the scenes', 'dance cover', 'tutorial', 'piano', 'guitar', 'live',
  'mashup', 'whatsapp', 'trailer', 'review', 'unplugged', 'sped up', 'nightcore',
];
const GOOD_KEYWORDS = ['full video', 'full song', 'video song', 'official audio', 'lyrical', 'audio song', 'official video'];

const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

// Shared cross-user cache: one user's YouTube search result is reused by everybody,
// so the 10k/day YouTube quota is spent once per song instead of once per listener.
const SHARED_COLLECTION = 'resolvedTracks';

async function readShared(cacheKey: string): Promise<string | null> {
  if (!db || !cacheKey) return null;
  try {
    const snap = await getDoc(doc(db, SHARED_COLLECTION, cacheKey.slice(0, 200)));
    const id = snap.exists() ? (snap.data().youtubeId as string) : null;
    return id && YT_ID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

function writeShared(cacheKey: string, youtubeId: string, title: string, artist: string) {
  if (!db || !cacheKey) return;
  setDoc(doc(db, SHARED_COLLECTION, cacheKey.slice(0, 200)), {
    youtubeId,
    title: title.slice(0, 200),
    artist: artist.slice(0, 200),
    updatedAt: Date.now(),
  }).catch(() => {
    // Not signed in / rules not deployed — local cache still works
  });
}

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/feat\..*$|ft\..*$/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const parseIsoDuration = (iso: string): number => {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '');
  if (!m) return 0;
  return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
};

interface Candidate {
  id: string;
  title: string;
  channel: string;
  duration?: number;
}

class FullTrackResolver {
  private memoryCache = new Map<string, string>();
  private candidateCache = new Map<string, string[]>();
  private badIds: Set<string>;

  constructor() {
    try {
      this.badIds = new Set<string>(JSON.parse(localStorage.getItem(BAD_IDS_KEY) || '[]'));
    } catch {
      this.badIds = new Set();
    }
  }

  private getCacheKey(title: string, artist: string): string {
    return slugify(`${title}_${artist}`);
  }

  /**
   * Determine if an audio source is only a short preview bit
   */
  public isPreviewAudio(song: Song): boolean {
    if (!song.audioUrl) return true;
    const url = song.audioUrl.toLowerCase();
    return (
      url.includes('apple.com') ||
      url.includes('mzstatic.com') ||
      url.includes('preview') ||
      url.includes('/audio-preview') ||
      Boolean(song.isPreview)
    );
  }

  /**
   * Called when the YouTube player reports a video it cannot play (embedding disabled,
   * removed, region-blocked). The ID is never chosen again for any song.
   */
  public markUnplayable(song: Song, ytid: string) {
    this.badIds.add(ytid);
    try {
      localStorage.setItem(BAD_IDS_KEY, JSON.stringify(Array.from(this.badIds).slice(-300)));
    } catch {}
    const cacheKey = this.keyForSong(song);
    if (this.memoryCache.get(cacheKey) === ytid) this.memoryCache.delete(cacheKey);
    try {
      if (localStorage.getItem(CACHE_PREFIX + cacheKey) === ytid) {
        localStorage.removeItem(CACHE_PREFIX + cacheKey);
      }
    } catch {}
  }

  /**
   * Returns the next best playable candidate after an ID failed.
   */
  public async resolveNextCandidate(song: Song, failedId: string): Promise<string | null> {
    this.markUnplayable(song, failedId);
    const cacheKey = this.keyForSong(song);
    const candidates = this.candidateCache.get(cacheKey);
    if (candidates) {
      const next = candidates.find(id => !this.badIds.has(id));
      if (next) {
        this.cacheResolved(cacheKey, next);
        writeShared(cacheKey, next, normalize(song.title), normalize(song.artistName || ''));
        return next;
      }
    }
    // Nothing left in memory — run a fresh search (catalog/cache skipped because the ID is now bad)
    return this.resolveFullTrack({ ...song, youtubeId: undefined, sourceType: 'og_music' });
  }

  private keyForSong(song: Song): string {
    return this.getCacheKey(normalize(song.title), normalize(song.artistName || ''));
  }

  /**
   * Resolves a full-length playable YouTube video ID for any track
   */
  public async resolveFullTrack(song: Song): Promise<string | null> {
    // If the track is already a YouTube track
    if (song.sourceType === 'youtube' && song.id && YT_ID_RE.test(song.id) && !this.badIds.has(song.id)) {
      return song.id;
    }
    if (song.youtubeId && YT_ID_RE.test(song.youtubeId) && !this.badIds.has(song.youtubeId)) {
      return song.youtubeId;
    }

    const cleanTitle = normalize(song.title);
    const cleanArtist = normalize(song.artistName || '');
    const cacheKey = this.getCacheKey(cleanTitle, cleanArtist);

    // 1. In-memory cache
    const mem = this.memoryCache.get(cacheKey);
    if (mem && !this.badIds.has(mem)) return mem;

    // 2. localStorage cache
    try {
      const stored = localStorage.getItem(CACHE_PREFIX + cacheKey);
      if (stored && !this.badIds.has(stored)) {
        this.memoryCache.set(cacheKey, stored);
        return stored;
      }
    } catch {}

    // 3. Verified catalog — exact title match only
    const catalogId = POPULAR_FULL_TRACK_CATALOG[cleanTitle];
    if (catalogId && !this.badIds.has(catalogId)) {
      this.cacheResolved(cacheKey, catalogId);
      return catalogId;
    }

    // 3b. Shared Firestore cache (resolved earlier by any OG MUSIC user)
    const sharedId = await readShared(cacheKey);
    if (sharedId && !this.badIds.has(sharedId)) {
      this.cacheResolved(cacheKey, sharedId);
      return sharedId;
    }

    // 4. YouTube search with ranking
    const targetDuration = song.originalDuration || (song.duration && song.duration > 35 ? song.duration : 0);
    const queries = [
      `${cleanTitle} ${cleanArtist} ${song.albumName ? normalize(song.albumName) : ''} full video song`.replace(/\s+/g, ' ').trim(),
      `${cleanTitle} ${cleanArtist} official audio`,
      `${cleanTitle} lyrical video song`,
    ];

    for (const q of queries) {
      try {
        const ranked = await this.searchAndRank(q, cleanTitle, cleanArtist, targetDuration);
        if (ranked.length > 0) {
          this.candidateCache.set(cacheKey, ranked);
          this.cacheResolved(cacheKey, ranked[0]);
          writeShared(cacheKey, ranked[0], cleanTitle, cleanArtist);
          return ranked[0];
        }
      } catch (err) {
        console.warn('[FullTrackResolver] search failed:', q, err);
        // Both the API and the key-free fallback failed (offline?) — no point retrying more queries
        break;
      }
    }

    return null;
  }

  private async searchAndRank(
    query: string,
    cleanTitle: string,
    cleanArtist: string,
    targetDuration: number
  ): Promise<string[]> {
    const res = await youtubeService.search(query, 6);
    const candidates: Candidate[] = (res.items || [])
      .filter(item => item.id && YT_ID_RE.test(item.id) && !this.badIds.has(item.id))
      .map(item => ({ id: item.id, title: normalize(item.title || ''), channel: normalize(item.artistName || ''), duration: item.duration }));
    if (candidates.length === 0) return [];

    // Key-free search already returns lengths; only ask the API when they are missing
    const durations: Record<string, number> = {};
    for (const c of candidates) if (c.duration) durations[c.id] = c.duration;
    if (Object.keys(durations).length === 0) {
      Object.assign(durations, await this.fetchDurations(candidates.map(c => c.id)));
    }
    const titleWords = cleanTitle.split(' ').filter(w => w.length > 1);
    const artistWords = cleanArtist.split(' ').filter(w => w.length > 2);

    const scored = candidates.map((c, index) => {
      let score = 10 - index; // YouTube relevance order
      const hay = `${c.title} ${c.channel}`;

      const titleHits = titleWords.filter(w => hay.includes(w)).length;
      score += titleWords.length ? (titleHits / titleWords.length) * 30 : 0;
      if (titleWords.length && titleHits === 0) score -= 40;

      const artistHits = artistWords.filter(w => hay.includes(w)).length;
      score += artistWords.length ? (artistHits / artistWords.length) * 8 : 0;

      for (const junk of JUNK_KEYWORDS) {
        // Only penalise junk words that are NOT part of the real song title
        if (c.title.includes(junk) && !cleanTitle.includes(junk)) score -= 25;
      }
      for (const good of GOOD_KEYWORDS) {
        if (c.title.includes(good)) score += 6;
      }

      const dur = durations[c.id];
      if (dur) {
        if (dur < 60) score -= 50; // shorts / snippets
        if (dur > 15 * 60) score -= 50; // jukebox / full album
        if (targetDuration > 0) {
          const diff = Math.abs(dur - targetDuration);
          if (diff <= 15) score += 25;
          else if (diff <= 40) score += 12;
          else if (diff > 120) score -= 15;
        }
      }
      return { id: c.id, score };
    });

    return scored
      .filter(s => s.score > -20)
      .sort((a, b) => b.score - a.score)
      .map(s => s.id);
  }

  /** videos.list costs 1 quota unit for up to 50 IDs — cheap way to compare real lengths */
  private async fetchDurations(ids: string[]): Promise<Record<string, number>> {
    if (!YOUTUBE_API_KEY || ids.length === 0) return {};
    try {
      const url = `${YOUTUBE_API_BASE}/videos?part=contentDetails&id=${ids.join(',')}&key=${YOUTUBE_API_KEY}`;
      const res = await fetch(url);
      if (!res.ok) return {};
      const data = await res.json();
      const out: Record<string, number> = {};
      for (const item of data.items || []) {
        out[item.id] = parseIsoDuration(item.contentDetails?.duration);
      }
      return out;
    } catch {
      return {};
    }
  }

  private cacheResolved(cacheKey: string, ytid: string) {
    this.memoryCache.set(cacheKey, ytid);
    try {
      localStorage.setItem(CACHE_PREFIX + cacheKey, ytid);
    } catch {}
  }
}

export const fullTrackResolver = new FullTrackResolver();
