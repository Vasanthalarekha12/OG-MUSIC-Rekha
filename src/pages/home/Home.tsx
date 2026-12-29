import { useEffect, useState } from 'react';
import { usePlayer } from '../../contexts/PlayerContext';
import { InstallApp } from '../../components/ui/InstallApp';
import { SectionHeader } from '../../components/ui/SectionHeader';
import { HorizontalScroller } from '../../components/music/HorizontalScroller';
import { TrackRow } from '../../components/music/TrackRow';
import { AlbumCard } from '../../components/music/AlbumCard';
import { ArtistCard } from '../../components/music/ArtistCard';
import { HomeHero } from '../../components/music/HomeHero';
import { useNavigate } from 'react-router-dom';

import { musicDiscoveryService } from '../../services/musicDiscoveryService';
import { recommendationService } from '../../services/recommendationService';
import type { Song, Artist } from '../../types';

import { useLibrary } from '../../contexts/LibraryContext';

export const Home = () => {
  const { play, playList } = usePlayer();
  const { history, loading } = useLibrary();
  const navigate = useNavigate();
  
  const [trendingTracks, setTrendingTracks] = useState<Song[]>([]);
  const [popularArtists, setPopularArtists] = useState<Artist[]>([]);
  const [recommendationHeadline, setRecommendationHeadline] = useState<string>('Trending & Discovery');

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [tracks, artists] = await Promise.all([
          musicDiscoveryService.getAllTracks(),
          musicDiscoveryService.getArtists(),
        ]);
        const recResult = recommendationService.getPersonalizedRecommendations(tracks, 10);
        setTrendingTracks(recResult.tracks.slice(0, 8));
        setRecommendationHeadline(recResult.headline);
        setPopularArtists(artists.slice(0, 10));
        if (recResult.tracks.length > 0) setHeroTrackFallback(recResult.tracks[0]);
      } catch (e) {
        console.error(e);
      }
    };
    fetchData();
    // Ranked once per visit (and when the library arrives). Re-ranking on every like or
    // play moved the rows while the user was tapping them.
  }, [loading]);

  const [heroTrackFallback, setHeroTrackFallback] = useState<Song | null>(null);

  // Deduplicate history for the scroller
  const uniqueHistory = history.reduce((acc, item) => {
    if (!acc.find(s => s.id === item.song.id)) {
      acc.push(item.song);
    }
    return acc;
  }, [] as Song[]);
  
  const recentlyPlayed = uniqueHistory.slice(0, 15);
  



  const handleStartListening = () => {
    if (recentlyPlayed.length > 0) {
      playList(recentlyPlayed, 0, {
        type: 'history',
        id: 'home-history',
        label: 'Home History'
      });
    } else if (heroTrackFallback) {
      playList([heroTrackFallback], 0, {
        type: 'history',
        id: 'home-history',
        label: 'Home History'
      });
    }
  };



  return (
    <div style={{ paddingBottom: '32px' }}>
      {/* Hero: greeting, one question, search, one play card, taste chips */}
      <HomeHero
        lastPlayed={recentlyPlayed[0] || null}
        topPicks={trendingTracks}
        onContinue={handleStartListening}
        onPlayTopPicks={() => {
          if (trendingTracks.length > 0) {
            playList(trendingTracks, 0, { type: 'playlist', id: 'home-top-picks', label: 'Top picks' });
          }
        }}
      />

      {/* Install as an app (hidden once installed, or after "Not now") */}
      <InstallApp variant="banner" />

      {/* Recently Played */}
      {recentlyPlayed.length > 0 && (
        <section style={{ marginBottom: '48px' }}>
          <SectionHeader title="Play again" />
          <HorizontalScroller>
            {recentlyPlayed.map((song) => (
              <div key={song.id} style={{ minWidth: '160px', width: '160px', flex: '0 0 auto' }} className="card-scale">
                <AlbumCard 
                  album={{ id: song.albumId || song.id, title: song.albumName || song.title, artistId: song.artistId, artistName: song.artistName, coverUrl: song.coverUrl, releaseYear: song.year }}
                  onClick={() => play(song)}
                />
              </div>
            ))}
          </HorizontalScroller>
        </section>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '48px', marginBottom: '48px' }}>
        <section>
          <SectionHeader 
            title={recommendationHeadline} 
            subtitle={recommendationHeadline === 'Made For You' ? 'Ranked from your listening activity' : 'Popular on OG MUSIC'} 
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {trendingTracks.map((song, index) => (
              <TrackRow 
                key={song.id} 
                song={song} 
                index={index} 
                showAlbum={false} 
                onPlayOverride={() => playList(trendingTracks, index, { type: 'playlist', id: 'home-trending', label: 'Trending Tracks' })}
              />
            ))}
          </div>
        </section>
      </div>

      <section style={{ marginBottom: '48px' }}>
        <SectionHeader title="Artists" />
        <HorizontalScroller>
          {popularArtists.map((artist) => (
            <div 
              key={artist.id} 
              style={{ minWidth: '160px', width: '160px', flex: '0 0 auto', cursor: 'pointer' }} 
              className="card-scale"
              onClick={() => navigate(`/artist/${artist.id}`)}
            >
              <ArtistCard artist={artist} />
            </div>
          ))}
        </HorizontalScroller>
      </section>

    </div>
  );
};
