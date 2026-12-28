import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Playlist, Song } from '../types';
import { useAuth } from './AuthContext';
import { userLibraryService } from '../services/firebase/dbService';
import { recommendationService } from '../services/recommendationService';

export interface HistoryItem {
  song: Song;
  playedAt: number;
}

interface LibraryContextType {
  favorites: Song[];
  toggleFavorite: (song: Song) => void;
  isFavorite: (songId: string) => boolean;
  
  playlists: Playlist[];
  createPlaylist: (title: string, description?: string, initialSongs?: Song[]) => Promise<Playlist>;
  deletePlaylist: (playlistId: string) => Promise<void>;
  addTrackToPlaylist: (playlistId: string, song: Song) => Promise<void>;
  removeTrackFromPlaylist: (playlistId: string, songId: string) => Promise<void>;
  addSongToPlaylist: (playlistId: string, song: Song) => Promise<void>;

  history: HistoryItem[];
  addToHistory: (song: Song) => void;
  clearHistory: () => Promise<void>;
  removeFromHistory: (timestamp: number) => Promise<void>;

  playCounts: Record<string, number>;
  getMostPlayed: () => { song: Song, count: number }[];

  loading: boolean;
}

const LibraryContext = createContext<LibraryContextType | undefined>(undefined);

/** Saved guest data; a damaged entry gives the empty value instead of breaking the whole library */
function readStored<T extends object>(key: string, empty: T): T {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value && Array.isArray(value) === Array.isArray(empty) ? value : empty;
  } catch {
    return empty;
  }
}

/** One-time upload of favorites/playlists created while signed out, then clear the local copy */
async function mergeGuestLibrary(userId: string) {
  try {
    const favs = readStored<Song[]>('og_music_favorites', []);
    const plays = readStored<Playlist[]>('og_music_playlists', []);
    if (favs.length === 0 && plays.length === 0) return;
    await Promise.all([
      ...favs.map(song => userLibraryService.addFavorite(userId, song.id, song)),
      ...plays.map(pl => userLibraryService.savePlaylist(userId, { ...pl, userId })),
    ]);
    localStorage.removeItem('og_music_favorites');
    localStorage.removeItem('og_music_playlists');
  } catch (e) {
    console.warn('Guest library merge skipped:', e);
  }
}

export const LibraryProvider = ({ children }: { children: ReactNode }) => {
  const { user } = useAuth();
  
  const [favorites, setFavorites] = useState<Song[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [playCounts, setPlayCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);

  // Always-current mirrors so async actions never act on a stale snapshot
  // (e.g. "create playlist then add song" in the same tick used to drop the new playlist)
  const playlistsRef = useRef<Playlist[]>([]);
  const historyRef = useRef<HistoryItem[]>([]);
  const favoritesRef = useRef<Song[]>([]);
  const countSongsRef = useRef<Record<string, Song>>({});
  useEffect(() => { playlistsRef.current = playlists; }, [playlists]);
  useEffect(() => { historyRef.current = history; }, [history]);
  useEffect(() => { favoritesRef.current = favorites; }, [favorites]);

  const commitPlaylists = useCallback((next: Playlist[]) => {
    playlistsRef.current = next;
    setPlaylists(next);
  }, []);

  // Sync with Firestore or LocalStorage on mount/auth change
  useEffect(() => {
    let isMounted = true;

    const loadData = async () => {
      setLoading(true);
      try {
        if (user) {
          // Load from Firestore
          // Carry over anything saved while signed out (favorites / playlists) into the account
          await mergeGuestLibrary(user.id);
          const [favs, hist, plays, counts, countSongs] = await Promise.all([
            userLibraryService.getFavorites(user.id),
            userLibraryService.getHistory(user.id),
            userLibraryService.getPlaylists(user.id),
            userLibraryService.getPlayCounts(user.id),
            userLibraryService.getPlayCountSongs(user.id).catch(() => ({} as Record<string, Song>)),
          ]);
          if (isMounted) {
            setFavorites(favs);
            setHistory(hist as HistoryItem[]);
            setPlaylists(plays);
            setPlayCounts(counts);
            countSongsRef.current = countSongs;
          }
        } else {
          // Load from LocalStorage
          if (isMounted) {
            setFavorites(readStored<Song[]>('og_music_favorites', []));
            setHistory(readStored<HistoryItem[]>('og_music_history', []));
            setPlaylists(readStored<Playlist[]>('og_music_playlists', []));
            setPlayCounts(readStored<Record<string, number>>('og_music_playCounts', {}));
          }
        }
      } catch (e) {
        console.error('Error loading library data:', e);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    loadData();

    return () => { isMounted = false; };
  }, [user]);

  // Save to LocalStorage whenever state changes (if guest)
  useEffect(() => {
    if (!user && !loading) {
      localStorage.setItem('og_music_favorites', JSON.stringify(favorites));
      localStorage.setItem('og_music_playlists', JSON.stringify(playlists));
      localStorage.setItem('og_music_history', JSON.stringify(history));
      localStorage.setItem('og_music_playCounts', JSON.stringify(playCounts));
    }
  }, [favorites, playlists, history, playCounts, user, loading]);

  const toggleFavorite = useCallback(async (song: Song) => {
    const isFav = favoritesRef.current.some(f => f.id === song.id);
    const next = isFav ? favoritesRef.current.filter(f => f.id !== song.id) : [...favoritesRef.current, song];
    favoritesRef.current = next;
    setFavorites(next);
    recommendationService.recordFavorite(song.id, !isFav, song);

    if (user) {
      try {
        if (isFav) {
          await userLibraryService.removeFavorite(user.id, song.id);
        } else {
          await userLibraryService.addFavorite(user.id, song.id, song);
        }
      } catch (e) {
        console.error('Failed to sync favorite', e);
        const rolledBack = !isFav ? favoritesRef.current.filter(f => f.id !== song.id) : [...favoritesRef.current, song];
        favoritesRef.current = rolledBack;
        setFavorites(rolledBack);
      }
    }
  }, [user]);

  const isFavorite = useCallback((songId: string) => {
    return favorites.some(f => f.id === songId);
  }, [favorites]);

  const createPlaylist = useCallback(async (title: string, description?: string, initialSongs: Song[] = []) => {
    const unique = initialSongs.filter((s, i, arr) => arr.findIndex(x => x.id === s.id) === i);
    const newPlaylist: Playlist = {
      id: `p_${Date.now()}`,
      userId: user?.id || 'local',
      title,
      name: title,
      ...(description ? { description } : {}),
      isPublic: false,
      songs: unique,
      createdAt: new Date().toISOString()
    };

    commitPlaylists([newPlaylist, ...playlistsRef.current]);
    unique.forEach(s => recommendationService.recordPlaylistAdd(s));

    if (user) {
      try {
        await userLibraryService.savePlaylist(user.id, newPlaylist);
      } catch (e) {
        console.error('Failed to create playlist', e);
        commitPlaylists(playlistsRef.current.filter(p => p.id !== newPlaylist.id));
        throw e;
      }
    }
    return newPlaylist;
  }, [user, commitPlaylists]);

  const deletePlaylist = useCallback(async (playlistId: string) => {
    const original = playlistsRef.current;
    commitPlaylists(original.filter(p => p.id !== playlistId));

    if (user) {
      try {
        await userLibraryService.deletePlaylist(user.id, playlistId);
      } catch (e) {
        console.error('Failed to delete playlist', e);
        commitPlaylists(original);
      }
    }
  }, [user, commitPlaylists]);

  const updatePlaylist = useCallback(async (playlistId: string, change: (p: Playlist) => Playlist) => {
    const original = playlistsRef.current;
    let target: Playlist | undefined;
    const next = original.map(p => {
      if (p.id !== playlistId) return p;
      target = change(p);
      return target;
    });
    if (!target) return;
    commitPlaylists(next);
    if (user) {
      try {
        await userLibraryService.savePlaylist(user.id, target);
      } catch (e) {
        console.error('Failed to update playlist', e);
        commitPlaylists(original);
        throw e;
      }
    }
  }, [user, commitPlaylists]);

  const addTrackToPlaylist = useCallback(async (playlistId: string, song: Song) => {
    recommendationService.recordPlaylistAdd(song);
    await updatePlaylist(playlistId, p =>
      p.songs.some(s => s.id === song.id) ? p : { ...p, songs: [...p.songs, song] }
    );
  }, [updatePlaylist]);

  const removeTrackFromPlaylist = useCallback(async (playlistId: string, songId: string) => {
    await updatePlaylist(playlistId, p => ({ ...p, songs: p.songs.filter(s => s.id !== songId) }));
  }, [updatePlaylist]);

  const addSongToPlaylist = addTrackToPlaylist;

  const addToHistory = useCallback(async (song: Song) => {
    const prev = historyRef.current;
    const last = prev[0];
    if (last && last.song.id === song.id && (Date.now() - last.playedAt) < 300000) {
      return; // Same song again within 5 minutes counts once
    }
    const newItem = { song, playedAt: Date.now() };
    const next = [newItem, ...prev].slice(0, 100);
    historyRef.current = next;
    setHistory(next);
    countSongsRef.current = { ...countSongsRef.current, [song.id]: song };
    setPlayCounts(counts => ({ ...counts, [song.id]: (counts[song.id] || 0) + 1 }));

    // Side effects run exactly once (they used to live inside a state updater, which
    // React StrictMode runs twice, so every play was written and counted twice)
    if (user) {
      userLibraryService.addHistory(user.id, newItem).catch(console.error);
      userLibraryService.incrementPlayCount(user.id, song).catch(console.error);
    }
  }, [user]);

  const getMostPlayed = useCallback(() => {
    const songMap = new Map<string, Song>(Object.entries(countSongsRef.current));
    history.forEach(h => {
      if (!songMap.has(h.song.id)) songMap.set(h.song.id, h.song);
    });

    return Object.entries(playCounts)
      .filter(([id]) => songMap.has(id))
      .map(([id, count]) => ({ song: songMap.get(id)!, count }))
      .sort((a, b) => b.count - a.count);
  }, [history, playCounts]);

  const clearHistory = useCallback(async () => {
    const original = historyRef.current;
    historyRef.current = [];
    setHistory([]);
    if (user) {
      try {
        await userLibraryService.clearHistory(user.id);
      } catch {
        historyRef.current = original;
        setHistory(original);
      }
    }
  }, [user]);

  const removeFromHistory = useCallback(async (timestamp: number) => {
    const original = historyRef.current;
    const next = original.filter(h => h.playedAt !== timestamp);
    historyRef.current = next;
    setHistory(next);
    if (user) {
      try {
        await userLibraryService.removeFromHistory(user.id, timestamp.toString());
      } catch {
        historyRef.current = original;
        setHistory(original);
      }
    }
  }, [user]);

  return (
    <LibraryContext.Provider
      value={{
        favorites,
        toggleFavorite,
        isFavorite,
        playlists,
        createPlaylist,
        deletePlaylist,
        addTrackToPlaylist,
        removeTrackFromPlaylist,
        addSongToPlaylist,
        history,
        addToHistory,
        clearHistory,
        removeFromHistory,
        playCounts,
        getMostPlayed,
        loading
      }}
    >
      {children}
    </LibraryContext.Provider>
  );
};

export const useLibrary = () => {
  const context = useContext(LibraryContext);
  if (context === undefined) {
    throw new Error('useLibrary must be used within a LibraryProvider');
  }
  return context;
};
