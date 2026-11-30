import { YOUTUBE_API_BASE, YOUTUBE_API_KEY } from './youtubeApi';
import type { YouTubeSearchResponse, YouTubeSearchResult } from './youtubeTypes';
import { youtubeCache } from './youtubeCache';
import type { Song } from '../../types';

// YouTube Data API returns HTML-escaped titles ("&#39;", "&amp;") — decode for display
const decodeEntities = (text: string): string =>
  (text || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

export const normalizeYouTubeVideo = (item: YouTubeSearchResult): Song => {
  return {
    id: item.id.videoId || item.id.playlistId || item.id.channelId || item.id.kind,
    sourceType: 'youtube',
    title: decodeEntities(item.snippet.title),
    artistId: item.snippet.channelId,
    artistName: decodeEntities(item.snippet.channelTitle),
    coverUrl: item.snippet.thumbnails?.high?.url || item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url,
    embedUrl: item.id.videoId ? `https://www.youtube.com/embed/${item.id.videoId}` : undefined,
    videoUrl: item.id.videoId ? `https://www.youtube.com/watch?v=${item.id.videoId}` : undefined,
    releaseDate: item.snippet.publishedAt,
  };
};

interface KeylessVideo {
  id: string;
  title: string;
  channel: string;
  duration: number;
}

const keylessToSong = (v: KeylessVideo): Song => ({
  id: v.id,
  sourceType: 'youtube',
  title: decodeEntities(v.title),
  artistId: `yt-${v.channel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  artistName: decodeEntities(v.channel) || 'YouTube',
  coverUrl: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
  embedUrl: `https://www.youtube.com/embed/${v.id}`,
  videoUrl: `https://www.youtube.com/watch?v=${v.id}`,
  ...(v.duration ? { duration: v.duration, originalDuration: v.duration } : {}),
});

/**
 * Key-free fallback (served by /api/yt-search — a Vercel function in production and a
 * Vite middleware in development). Used whenever the Data API key is missing, disabled
 * or out of quota, so search, trending and full-song playback keep working.
 */
async function keylessSearch(query: string, maxResults: number): Promise<Song[]> {
  const cacheKey = `keyless_${query}_${maxResults}`;
  const items = await youtubeCache.getOrFetch<KeylessVideo[]>(cacheKey, async () => {
    const res = await fetch(`/api/yt-search?q=${encodeURIComponent(query)}&limit=${Math.min(maxResults, 20)}`);
    if (!res.ok) throw new Error(`Keyless YouTube search failed: ${res.status}`);
    const data = await res.json();
    return (data.items || []) as KeylessVideo[];
  }, { ttlSeconds: 86400 });
  return items.map(keylessToSong);
}

// Once the API key fails (disabled / quota), skip it for this session instead of paying a failed request every time
let apiKeyUnavailable = !YOUTUBE_API_KEY;
const markApiFailure = (err: unknown) => {
  if (err instanceof Error && /403|401|quota|missing/i.test(err.message)) apiKeyUnavailable = true;
};

class YouTubeService {
  async search(query: string, maxResults: number = 24, pageToken?: string): Promise<{ items: Song[], nextPageToken?: string }> {
    if (apiKeyUnavailable) {
      // Keyless search has no pagination: first page only
      return { items: pageToken ? [] : await keylessSearch(query, maxResults) };
    }
    try {
      return await this.searchWithApi(query, maxResults, pageToken);
    } catch (err) {
      markApiFailure(err);
      console.warn('[YouTube] Data API unavailable, using key-free search:', err instanceof Error ? err.message : err);
      return { items: pageToken ? [] : await keylessSearch(query, maxResults) };
    }
  }

  private async searchWithApi(query: string, maxResults: number, pageToken?: string): Promise<{ items: Song[], nextPageToken?: string }> {
    if (!YOUTUBE_API_KEY) throw new Error('YouTube API Key is missing.');
    
    const cacheKey = `search_${query}_${maxResults}_${pageToken || ''}`;
    
    const response = await youtubeCache.getOrFetch<YouTubeSearchResponse>(cacheKey, async () => {
      let url = `${YOUTUBE_API_BASE}/search?part=snippet&type=video&videoEmbeddable=true&maxResults=${maxResults}&q=${encodeURIComponent(query)}&key=${YOUTUBE_API_KEY}`;
      if (pageToken) url += `&pageToken=${pageToken}`;

      const res = await fetch(url);
      if (!res.ok) {
        if (res.status === 403) throw new Error('YouTube API quota exceeded or forbidden (403).');
        if (res.status === 401) throw new Error('YouTube API Key is invalid (401).');
        throw new Error(`YouTube search failed with status: ${res.status}`);
      }
      return await res.json();
    }, { ttlSeconds: 900 }); // 15 minutes

    return {
      items: response.items.map(normalizeYouTubeVideo),
      nextPageToken: response.nextPageToken
    };
  }

  async getTrendingMusic(regionCode: string = 'IN', maxResults: number = 12): Promise<Song[]> {
    if (apiKeyUnavailable) return keylessSearch(`trending songs ${regionCode === 'IN' ? 'india' : regionCode} this week official video`, maxResults);
    try {
      return await this.getTrendingWithApi(regionCode, maxResults);
    } catch (err) {
      markApiFailure(err);
      return keylessSearch(`trending songs ${regionCode === 'IN' ? 'india' : regionCode} this week official video`, maxResults);
    }
  }

  private async getTrendingWithApi(regionCode: string, maxResults: number): Promise<Song[]> {
    if (!YOUTUBE_API_KEY) throw new Error('YouTube API Key is missing.');
    
    const cacheKey = `trending_${regionCode}_${maxResults}`;
    
    const response = await youtubeCache.getOrFetch<YouTubeSearchResponse>(cacheKey, async () => {
      const url = `${YOUTUBE_API_BASE}/search?part=snippet&type=video&videoCategoryId=10&order=viewCount&regionCode=${regionCode}&maxResults=${maxResults}&key=${YOUTUBE_API_KEY}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Trending search failed: ${res.status}`);
      return await res.json();
    }, { ttlSeconds: 1800 }); // 30 minutes
    
    return response.items.map(normalizeYouTubeVideo);
  }

  async getCategoryMusic(category: string, maxResults: number = 12): Promise<Song[]> {
    try {
      if (apiKeyUnavailable) throw new Error('YouTube API Key is missing.');
      return await this.getCategoryWithApi(category, maxResults);
    } catch (err) {
      markApiFailure(err);
      const queryMap: Record<string, string> = {
        'Telugu': 'Telugu hit songs official music video',
        'Workout': 'Workout motivation music',
        'Devotional': 'Devotional songs bhakti',
        'Chill': 'Chill relaxing lo-fi music'
      };
      return keylessSearch(queryMap[category] || `${category} popular songs music video`, maxResults);
    }
  }

  private async getCategoryWithApi(category: string, maxResults: number): Promise<Song[]> {
    if (!YOUTUBE_API_KEY) throw new Error('YouTube API Key is missing.');
    
    // Convert generic category to a targeted YouTube query
    const queryMap: Record<string, string> = {
      'Telugu': 'Telugu hit songs official music video',
      'Workout': 'Workout motivation music',
      'Devotional': 'Devotional songs bhakti',
      'Chill': 'Chill relaxing lo-fi music'
    };
    
    const query = queryMap[category] || `${category} popular songs music video`;
    const cacheKey = `category_${category}_${maxResults}`;
    
    const response = await youtubeCache.getOrFetch<YouTubeSearchResponse>(cacheKey, async () => {
      const url = `${YOUTUBE_API_BASE}/search?part=snippet&type=video&maxResults=${maxResults}&q=${encodeURIComponent(query)}&key=${YOUTUBE_API_KEY}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Category search failed: ${res.status}`);
      return await res.json();
    }, { ttlSeconds: 3600 }); // 1 hour
    
    return response.items.map(normalizeYouTubeVideo);
  }

  async getVideoDetails(videoId: string): Promise<Song | null> {
    if (!videoId) return null;
    const cacheKey = `video_meta_${videoId}`;
    try {
      const song = await youtubeCache.getOrFetch<Song | null>(cacheKey, async () => {
        if (YOUTUBE_API_KEY && !apiKeyUnavailable) {
          try {
            const url = `${YOUTUBE_API_BASE}/videos?part=snippet&id=${encodeURIComponent(videoId)}&key=${YOUTUBE_API_KEY}`;
            const res = await fetch(url);
            if (res.ok) {
              const data = await res.json();
              if (data.items && data.items.length > 0) {
                const item = data.items[0];
                return {
                  id: videoId,
                  sourceType: 'youtube' as const,
                  title: decodeEntities(item.snippet.title),
                  artistId: item.snippet.channelId,
                  artistName: item.snippet.channelTitle,
                  coverUrl: item.snippet.thumbnails?.high?.url || item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url,
                  embedUrl: `https://www.youtube.com/embed/${videoId}`,
                  videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
                  releaseDate: item.snippet.publishedAt,
                };
              }
            }
          } catch {
            // fallback to oembed
          }
        }

        try {
          const oembedUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&format=json`;
          const res = await fetch(oembedUrl);
          if (res.ok) {
            const data = await res.json();
            return {
              id: videoId,
              sourceType: 'youtube' as const,
              title: data.title || 'Official Music Video',
              artistId: 'yt-channel',
              artistName: data.author_name || 'Official Channel',
              coverUrl: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
              embedUrl: `https://www.youtube.com/embed/${videoId}`,
              videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
            };
          }
        } catch {}

        return {
          id: videoId,
          sourceType: 'youtube' as const,
          title: 'Official HD Music Video',
          artistId: 'yt-channel',
          artistName: 'Official Channel',
          coverUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          embedUrl: `https://www.youtube.com/embed/${videoId}`,
          videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
        };
      }, { ttlSeconds: 86400 });

      return song;
    } catch {
      return null;
    }
  }
}

export const youtubeService = new YouTubeService();

