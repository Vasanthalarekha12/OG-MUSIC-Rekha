/**
 * Key-free YouTube search (server-side only).
 *
 * The YouTube Data API key can be exhausted (10k units/day ≈ 100 searches) or disabled.
 * This fallback reads the public results page and extracts video IDs, titles, channels and
 * durations, so full songs keep resolving even when the API is unavailable.
 * Runs on the server (Vercel function / Vite dev middleware) because browsers block
 * cross-origin requests to youtube.com.
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const DURATION_RE = /^(\d+:)?\d{1,2}:\d{2}$/;

function parseDuration(text) {
  if (!text || !DURATION_RE.test(text)) return 0;
  return text.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}

function textOf(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.simpleText) return node.simpleText;
  if (node.content) return node.content;
  if (Array.isArray(node.runs)) return node.runs.map((r) => r.text).join('');
  return '';
}

function findBadgeDuration(obj) {
  let found = 0;
  (function walk(o) {
    if (found || !o || typeof o !== 'object') return;
    if (o.thumbnailBadgeViewModel && typeof o.thumbnailBadgeViewModel.text === 'string') {
      const d = parseDuration(o.thumbnailBadgeViewModel.text);
      if (d) { found = d; return; }
    }
    for (const k in o) walk(o[k]);
  })(obj);
  return found;
}

function findChannelName(obj) {
  let found = '';
  (function walk(o) {
    if (found || !o || typeof o !== 'object') return;
    if (typeof o.a11yLabel === 'string') {
      const m = o.a11yLabel.match(/^Go to channel (.+)$/);
      if (m) { found = m[1].trim(); return; }
    }
    for (const k in o) walk(o[k]);
  })(obj);
  return found;
}

function fromLockup(l) {
  const id = l.contentId;
  if (!ID_RE.test(id || '') || (l.contentType && l.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO')) return null;
  const meta = l.metadata?.lockupMetadataViewModel;
  const title = textOf(meta?.title);
  const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
  const firstText = (rows[0]?.metadataParts || []).map((p) => textOf(p.text)).find(Boolean) || '';
  const channel = findChannelName(meta) || firstText;
  return { id, title, channel, duration: findBadgeDuration(l.contentImage) };
}

function fromVideoRenderer(v) {
  if (!ID_RE.test(v.videoId || '')) return null;
  return {
    id: v.videoId,
    title: textOf(v.title),
    channel: textOf(v.ownerText) || textOf(v.longBylineText),
    duration: parseDuration(textOf(v.lengthText)),
  };
}

export async function searchYouTubeKeyless(query, limit = 8) {
  const q = String(query || '').trim().slice(0, 200);
  if (!q) return [];
  // sp=EgIQAQ%3D%3D => "Videos" filter
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAQ%253D%253D&hl=en`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      'Accept-Language': 'en-US,en;q=0.9',
      // Pre-accepted consent: avoids the consent.youtube.com redirect loop (EU servers / many requests)
      Cookie: 'SOCS=CAI; CONSENT=YES+cb',
    },
  });
  if (!res.ok) throw new Error(`YouTube results page returned ${res.status}`);
  const html = await res.text();
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!m) return [];
  const data = JSON.parse(m[1]);

  const out = [];
  const seen = new Set();
  (function walk(o) {
    if (out.length >= limit || !o || typeof o !== 'object') return;
    let item = null;
    if (o.videoRenderer) item = fromVideoRenderer(o.videoRenderer);
    else if (o.lockupViewModel) item = fromLockup(o.lockupViewModel);
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
      return;
    }
    for (const k in o) walk(o[k]);
  })(data);
  return out;
}

/** Shared request handler: GET ?q=...&limit=... -> { items: [{id,title,channel,duration}] } */
export async function handleYtSearch(rawQuery, rawLimit) {
  const limit = Math.min(Math.max(Number(rawLimit) || 8, 1), 20);
  const q = String(rawQuery || '');
  if (!q.trim()) return { status: 400, body: { error: 'Missing q' } };
  try {
    const items = await searchYouTubeKeyless(q, limit);
    return { status: 200, body: { items } };
  } catch (err) {
    return { status: 502, body: { error: err instanceof Error ? err.message : 'search failed' } };
  }
}
