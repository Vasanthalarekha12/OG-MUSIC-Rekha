import { useParams, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { musicDiscoveryService } from '../../services/musicDiscoveryService';
import { useLibrary } from '../../contexts/LibraryContext';
import { usePlayer } from '../../contexts/PlayerContext';
import { useAuth } from '../../contexts/AuthContext';
import { Play, Shuffle, ArrowLeft, Trash2, ListMusic } from 'lucide-react';
import { TrackRow } from '../../components/music/TrackRow';
import { Artwork } from '../../components/ui/Artwork';

export const PlaylistDetails = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { playlists, deletePlaylist, removeTrackFromPlaylist, loading: libraryLoading } = useLibrary();
  const { playList, toggleShuffle, isShuffle } = usePlayer();
  const { user } = useAuth();
  const goBack = () => {
    if (window.history.length > 1) navigate(-1);
    else navigate('/playlists');
  };

  const [featuredPlaylist, setFeaturedPlaylist] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setFeaturedPlaylist(null);
    setLoading(true);
    musicDiscoveryService.getFeaturedPlaylists()
      .then(fps => {
        if (cancelled) return;
        const fp = fps.find(p => p.id === id);
        setFeaturedPlaylist(fp || null);
      })
      .catch(() => { /* fall through to library lookup */ })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [id]);

  const libraryPlaylist = playlists.find(p => p.id === id);
  const playlist = libraryPlaylist || featuredPlaylist;

  if (!libraryPlaylist && (loading || libraryLoading)) {
    return (
      <div style={{ textAlign: 'center', padding: '64px', color: 'var(--text-secondary)' }}>
        <p>Loading playlist...</p>
      </div>
    );
  }

  if (!playlist) {
    return (
      <div style={{ textAlign: 'center', padding: '64px', color: 'var(--text-secondary)' }}>
        <h2 style={{ color: 'var(--text-primary)', marginBottom: '16px' }}>Playlist Not Found</h2>
        <button onClick={goBack} style={{ color: 'var(--brand-red)' }}>Go Back</button>
      </div>
    );
  }

  const playlistTitle: string = playlist.name || playlist.title || 'Playlist';
  const playContext = { type: 'playlist' as const, id: playlist.id || id || 'playlist', label: playlistTitle };
  const createdBy = (playlist.userId === 'local' || (user?.id && playlist.userId === user.id)) ? 'You' : 'OG MUSIC';

  const handleDelete = () => {
    if (confirm('Are you sure you want to delete this playlist?')) {
      deletePlaylist(playlist.id);
      navigate('/playlists');
    }
  };

  const handlePlayAll = () => {
    if (playlist.songs && playlist.songs.length > 0) {
      if (isShuffle) toggleShuffle();
      playList(playlist.songs, 0, playContext);
    }
  };

  const handleShufflePlay = () => {
    if (playlist.songs && playlist.songs.length > 0) {
      if (!isShuffle) toggleShuffle();
      const start = Math.floor(Math.random() * playlist.songs.length);
      playList(playlist.songs, start, playContext);
    }
  };

  return (
    <div style={{ paddingBottom: '32px' }}>
      <button 
        onClick={goBack}
        className="hover-lift"
        style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-secondary)', marginBottom: '32px', backgroundColor: 'transparent' }}
      >
        <ArrowLeft size={20} /> Back
      </button>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '16px 32px', marginBottom: '48px' }}>
        <div style={{ width: 'min(232px, 60vw)', aspectRatio: '1 / 1', flexShrink: 0, boxShadow: 'var(--shadow-xl)', backgroundColor: 'var(--surface-elevated)', borderRadius: 'var(--radius-lg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {playlist.coverUrl ? (
            <Artwork src={playlist.coverUrl} alt={playlist.name || playlist.title} size="100%" radius="lg" />
          ) : (
            <ListMusic size={64} color="var(--text-muted)" />
          )}
        </div>
        <div style={{ flex: '1 1 240px', minWidth: 0, wordBreak: 'break-word' }}>
          <div style={{ fontSize: 'var(--text-sm)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--text-secondary)', marginBottom: '8px' }}>
            Playlist
          </div>
          <h1 style={{ fontSize: 'clamp(1.75rem, 7vw, 3.5rem)', fontWeight: 900, color: 'var(--text-primary)', marginBottom: '16px', letterSpacing: '-1px' }}>
            {playlistTitle}
          </h1>
          <p style={{ fontSize: 'var(--text-lg)', color: 'var(--text-secondary)', marginBottom: '16px', maxWidth: '600px' }}>
            {playlist.description || 'No description provided.'}
          </p>
          <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--text-muted)' }}>
            Created by {createdBy} • {playlist.songs?.length || 0} {playlist.songs?.length === 1 ? 'song' : 'songs'}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '40px' }}>
        <button 
          className="hover-lift"
          onClick={handlePlayAll}
          disabled={!playlist.songs?.length}
          style={{ 
            width: '56px', height: '56px', borderRadius: '50%', backgroundColor: 'var(--brand-red)', color: 'white', 
            display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: 'var(--shadow-brand)',
            opacity: playlist.songs?.length ? 1 : 0.5
          }}
        >
          <Play size={28} fill="currentColor" style={{ marginLeft: '4px' }} />
        </button>
        <button 
          className="hover-lift"
          onClick={handleShufflePlay}
          disabled={!playlist.songs?.length}
          style={{ padding: '16px', borderRadius: '50%', color: 'var(--text-primary)', backgroundColor: 'transparent', opacity: playlist.songs?.length ? 1 : 0.5 }}
        >
          <Shuffle size={24} />
        </button>
        <button 
          className="hover-lift"
          onClick={handleDelete}
          style={{ padding: '16px', borderRadius: '50%', color: 'var(--error)', backgroundColor: 'transparent', marginLeft: 'auto', visibility: libraryPlaylist ? 'visible' : 'hidden' }}
        >
          <Trash2 size={24} />
        </button>
      </div>

      <div>
        <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', paddingBottom: '8px', marginBottom: '16px', color: 'var(--text-muted)', fontSize: 'var(--text-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          <div style={{ width: '32px', textAlign: 'center' }}>#</div>
          <div style={{ flex: 1, paddingLeft: '16px' }}>Title</div>
          <div style={{ width: '44px', textAlign: 'right' }}>Time</div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          {playlist.songs && playlist.songs.length > 0 ? (
            playlist.songs.map((song: any, idx: number) => (
              <TrackRow 
                key={`${song.id}-${idx}`}
                song={song}
                index={idx}
                onPlayOverride={() => playList(playlist.songs, idx, playContext)}
                onRemove={libraryPlaylist ? () => removeTrackFromPlaylist(playlist.id, song.id) : undefined}
              />
            ))
          ) : (
            <div style={{ padding: '48px', textAlign: 'center', color: 'var(--text-secondary)' }}>
              No songs in this playlist yet. Add songs from anywhere in the app!
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
