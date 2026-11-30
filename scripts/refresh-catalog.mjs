// Fetches real artwork, durations and official YouTube IDs for the built-in starter catalog.
// Usage: node scripts/refresh-catalog.mjs   (prints JSON; review before applying to mockData.ts)
import { searchYouTubeKeyless } from '../server/ytSearchCore.js';
import { rankCandidates, normalize, normalizeLoose } from '../src/services/audio/rankCandidates.ts';

const SONGS = {
  'devara-fear-song': 'fear song devara part 1 anirudh',
  'devara-chuttamalle': 'chuttamalle devara part 1',
  'pushpa2-pushpa-pushpa': 'pushpa pushpa telugu pushpa 2 the rule',
  'pushpa2-angaaron': 'angaaron the couple song pushpa 2',
  'rrr-naatu-naatu': 'naatu naatu rrr',
  'kalki-bhairava-anthem': 'bhairava anthem kalki 2898',
  'leo-naa-ready': 'naa ready leo anirudh',
  'animal-arjan-vailly': 'arjan vailly animal',
};
const ALBUMS = {
  'album-devara': 'devara part 1 telugu',
  'album-pushpa-2': 'pushpa 2 the rule telugu',
  'album-rrr': 'rrr telugu',
  'album-kalki': 'kalki 2898 ad',
  'album-leo': 'leo telugu',
  'album-animal': 'animal',
};
const ARTISTS = {
  'anirudh-ravichander': 'Anirudh Ravichander',
  'devi-sri-prasad': 'Devi Sri Prasad',
  'mm-keeravaani': 'M. M. Keeravani',
  'santhosh-narayanan': 'Santhosh Narayanan',
  'ar-rahman': 'A. R. Rahman',
  'thaman-s': 'Thaman S',
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const art = (u) => (u || '').replace(/\/\d+x\d+bb\./, '/600x600bb.');
const out = { songs: {}, albums: {}, artists: {} };

for (const [id, term] of Object.entries(SONGS)) {
  await sleep(2500);
  const it = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=1&country=IN`).then(r => r.json());
  const t = it.results?.[0];
  if (!t) { out.songs[id] = { error: 'no itunes' }; continue; }
  const cleanTitle = normalize(t.trackName), cleanArtist = normalize(t.artistName);
  const duration = Math.round(t.trackTimeMillis / 1000);
  const q = `${cleanTitle} ${cleanArtist} ${normalize(t.collectionName || '')} full video song`.replace(/\s+/g, ' ');
  const items = await searchYouTubeKeyless(q, 6);
  const ranked = rankCandidates(items.map(i => ({ id: i.id, title: normalizeLoose(i.title), channel: normalizeLoose(i.channel), duration: i.duration })), cleanTitle, cleanArtist, duration);
  const win = items.find(i => i.id === ranked[0]);
  out.songs[id] = { itunes: `${t.trackName} — ${t.artistName} — ${t.collectionName}`, duration, coverUrl: art(t.artworkUrl100), youtubeId: win?.id, yt: win ? `${win.channel} | ${win.title}` : null };
}

for (const [id, term] of Object.entries(ALBUMS)) {
  await sleep(2500);
  const it = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=album&limit=1&country=IN`).then(r => r.json());
  const a = it.results?.[0];
  out.albums[id] = a ? { itunes: `${a.collectionName} — ${a.artistName}`, coverUrl: art(a.artworkUrl100), year: new Date(a.releaseDate).getFullYear() } : { error: 'no itunes' };
}

for (const [id, name] of Object.entries(ARTISTS)) {
  const d = await fetch(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=1`).then(r => r.json());
  const a = d.data?.[0];
  out.artists[id] = a ? { deezer: a.name, imageUrl: a.picture_xl } : { error: 'no deezer' };
}

console.log(JSON.stringify(out, null, 2));
