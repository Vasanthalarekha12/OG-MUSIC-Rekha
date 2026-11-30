// Live ranking check: for real iTunes songs, run the same search + ranking the app uses
// and print which YouTube video would play. Usage: node scripts/test-ranking.mjs ["song query" ...]
import { searchYouTubeKeyless } from '../server/ytSearchCore.js';
import { rankCandidates, normalize, normalizeLoose } from '../src/services/audio/rankCandidates.ts';

const DEFAULT_QUERIES = [
  'oo antava', 'srivalli', 'samajavaragamana', 'butta bomma', 'naatu naatu', 'kurchi madathapetti',
  'chuttamalle', 'fear song devara', 'kesariya', 'tum hi ho', 'apna bana le', 'kaavaalaa',
  'vaathi coming', 'rowdy baby', 'inkem inkem', 'ramuloo ramulaa', 'pushpa pushpa', 'peelings',
  'shape of you', 'blinding lights',
];

const queries = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_QUERIES;

for (const q of queries) {
  await new Promise(r => setTimeout(r, 2500));
  try {
  const it = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=1&country=IN`).then(r => r.json());
  const t = it.results?.[0];
  if (!t) { console.log(`?? ${q}: no iTunes result`); continue; }
  const cleanTitle = normalize(t.trackName);
  const cleanArtist = normalize(t.artistName);
  const album = normalize(t.collectionName || '');
  const target = Math.round((t.trackTimeMillis || 0) / 1000);
  const query = `${cleanTitle} ${cleanArtist} ${album} full video song`.replace(/\s+/g, ' ').trim();
  const items = await searchYouTubeKeyless(query, 6);
  const ranked = rankCandidates(
    items.map(i => ({ id: i.id, title: normalizeLoose(i.title), channel: normalizeLoose(i.channel), duration: i.duration })),
    cleanTitle, cleanArtist, target
  );
  const win = items.find(i => i.id === ranked[0]);
  console.log(`${t.trackName} — ${t.artistName} (${target}s)`);
  console.log(`   => ${win ? `${win.id} ${win.duration}s | ${win.channel} | ${win.title.slice(0, 95)}` : 'NO MATCH'}`);
  } catch (err) {
    console.log(`!! ${q}: ${err.message}`);
  }
}
