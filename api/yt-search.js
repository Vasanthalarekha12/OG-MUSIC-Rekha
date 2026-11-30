// Vercel Serverless Function: GET /api/yt-search?q=...&limit=8
// Key-free YouTube search fallback used when the YouTube Data API key is exhausted or disabled.
import { handleYtSearch } from '../server/ytSearchCore.js';

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const { status, body } = await handleYtSearch(url.searchParams.get('q'), url.searchParams.get('limit'));
  if (status === 200) {
    // Cache identical searches at the edge for a day — keeps load on YouTube minimal
    res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
  }
  res.setHeader('Content-Type', 'application/json');
  res.statusCode = status;
  res.end(JSON.stringify(body));
}
