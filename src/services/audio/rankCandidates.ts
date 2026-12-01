/**
 * Pure ranking of YouTube search candidates for "which video is the real, full song?".
 * Kept free of browser/Firebase imports so it can be unit-tested in Node
 * (see scripts/test-ranking.mjs).
 */

export interface RankCandidate {
  id: string;
  title: string;   // normalized (lowercase, no punctuation)
  channel: string; // normalized
  duration?: number; // seconds, if known
}

// Words that mark a non-original upload (unless the real song title contains them)
const JUNK_WORDS = [
  'cover', 'karaoke', 'instrumental', 'reaction', 'slowed', 'reverb', '8d', 'lofi',
  'remix', 'jukebox', 'teaser', 'promo', 'shorts', 'status', 'ringtone', 'bgm',
  'making', 'tutorial', 'piano', 'guitar', 'live', 'mashup', 'whatsapp', 'trailer',
  'review', 'unplugged', 'nightcore', 'performance', 'dance', 'drama', 'episode',
  'vs', 'parody', 'spoof', 'edit', 'version', 'female', 'male',
];
const JUNK_PHRASES = ['lo fi', 'sped up', 'behind the scenes', 'dance cover', 'cover song', 'all languages'];
const GOOD_PHRASES = ['full video', 'full song', 'video song', 'official audio', 'lyrical', 'audio song', 'official video', 'official music video'];

// Official labels / auto-generated official-audio channels (normalized substrings)
const OFFICIAL_CHANNELS = [
  'aditya music', 't series', 'tseries', 'lahari music', 'sony music', 'saregama', 'zee music',
  'tips official', 'tips music', 'mango music', 'think music', 'sun tv', 'sun pictures',
  'junglee music', 'yrf', 'speed records', 'muzik247', 'divo', 'sithara entertainments',
  'geetha arts', 'mythri movie makers', 'eros now music', 'times music', 'shemaroo',
  'saregama telugu', 'saregama tamil', 'vevo', 'topic', 'lyca productions', 'hombale films',
  'puneeth rajkumar', 'anand audio', 'madhura audio', 'universal music', 'warner music',
  'atlantic records', 'columbia records', 'interscope', 'republic records', 'emi music',
];
const UNOFFICIAL_CHANNEL_WORDS = ['short', 'shorts', 'status', 'cover', 'covers', 'karaoke', 'fan', 'fans', 'edits'];

const words = (s: string) => s.split(' ').filter(Boolean);

/** Lowercase, strip brackets/"feat." credits/punctuation — used for both songs and video titles */
export const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/feat\..*$|ft\..*$/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Same as normalize but keeps bracket contents (video titles put useful words there) */
export const normalizeLoose = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function rankCandidates(
  candidates: RankCandidate[],
  cleanTitle: string,
  cleanArtist: string,
  targetDuration: number
): string[] {
  const titleWords = words(cleanTitle).filter(w => w.length > 1);
  const titleSet = new Set(words(cleanTitle));
  const artistWords = words(cleanArtist).filter(w => w.length > 2);

  const scored = candidates.map((c, index) => {
    let score = 10 - index * 1.5; // YouTube relevance order
    const titleTokens = new Set(words(c.title));
    const hayTokens = new Set([...titleTokens, ...words(c.channel)]);

    // Song title coverage (word-level, not substring, so "live" never matches "olive")
    const titleHits = titleWords.filter(w => hayTokens.has(w)).length;
    score += titleWords.length ? (titleHits / titleWords.length) * 30 : 0;
    if (titleWords.length && titleHits === 0) score -= 40;

    // Artist coverage (title or channel)
    const artistHits = artistWords.filter(w => hayTokens.has(w) || c.channel.includes(w)).length;
    score += artistWords.length ? (artistHits / artistWords.length) * 12 : 0;

    // Junk markers that are not part of the real title
    if (JUNK_WORDS.some(j => titleTokens.has(j) && !titleSet.has(j))) score -= 30;
    if (JUNK_PHRASES.some(j => c.title.includes(j) && !cleanTitle.includes(j))) score -= 30;

    // Good markers count once (stacking them let fan uploads with spammy titles win)
    if (GOOD_PHRASES.some(g => c.title.includes(g))) score += 6;

    // Channel trust
    const channelTokens = new Set(words(c.channel));
    if (c.channel && OFFICIAL_CHANNELS.some(o => c.channel.includes(o))) score += 22;
    else if (artistWords.length && artistWords.every(w => c.channel.includes(w))) score += 18; // artist's own channel
    if (UNOFFICIAL_CHANNEL_WORDS.some(w => channelTokens.has(w))) score -= 25;

    const dur = c.duration || 0;
    if (dur) {
      if (dur < 60) score -= 50; // shorts / snippets
      if (dur > 15 * 60) score -= 50; // jukebox / full album / episode
      if (targetDuration > 0) {
        const diff = Math.abs(dur - targetDuration);
        // Same length as the released audio = same timing as the synced lyrics. A video version with
        // a few extra seconds of intro makes every lyric line pop up early, so near-exact wins.
        if (diff <= 2) score += 12;
        else if (diff <= 4) score += 4;
        if (diff <= 10) score += 25;
        else if (diff <= 30) score += 15;
        else if (diff <= 90) score += 3;
        else score -= 15;
      }
    }
    return { id: c.id, score };
  });

  return scored
    .filter(s => s.score > -20)
    .sort((a, b) => b.score - a.score)
    .map(s => s.id);
}
