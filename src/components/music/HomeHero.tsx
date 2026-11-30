import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Play, Pause } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { usePlayer } from '../../contexts/PlayerContext';
import { Artwork } from '../ui/Artwork';
import type { Song } from '../../types';

interface HomeHeroProps {
  /** Last thing the person listened to (drives "Continue listening") */
  lastPlayed: Song | null;
  /** Fallback list for first-time visitors */
  topPicks: Song[];
  onContinue: () => void;
  onPlayTopPicks: () => void;
}

// One row of the most common ways people browse music here
const QUICK_PICKS: { label: string; to: string }[] = [
  { label: 'Telugu', to: '/explore?language=Telugu' },
  { label: 'Hindi', to: '/explore?language=Hindi' },
  { label: 'Tamil', to: '/explore?language=Tamil' },
  { label: 'Melody', to: '/explore?mood=Melody' },
  { label: 'Mass', to: '/explore?mood=Mass' },
  { label: 'Romantic', to: '/explore?mood=Romantic' },
  { label: 'Devotional', to: '/explore?mood=Devotional' },
];

const greeting = () => {
  const h = new Date().getHours();
  if (h < 5) return 'Good night';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
};

/**
 * Home hero, designed for the first 3 seconds after opening the app:
 *   1. "Where am I / is this for me?"  -> a personal greeting
 *   2. "What can I do?"                -> one question + one big search box
 *   3. "Just play something"           -> one card: continue where you left off, or top picks
 *   4. "Browse by taste"               -> a single row of language / mood chips
 * Everything fits one phone screen; nothing competes with the search box.
 */
export const HomeHero = ({ lastPlayed, topPicks, onContinue, onPlayTopPicks }: HomeHeroProps) => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { currentTrack, isPlaying, togglePlay } = usePlayer();
  const [query, setQuery] = useState('');

  const firstName = (user?.displayName || '').trim().split(/\s+/)[0];
  const isResuming = Boolean(lastPlayed);
  const featured = lastPlayed || topPicks[0] || null;
  const isThisPlaying = Boolean(featured && currentTrack?.id === featured.id && isPlaying);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    navigate(q ? `/search?q=${encodeURIComponent(q)}` : '/search');
  };

  const onPrimary = () => {
    if (featured && currentTrack?.id === featured.id) {
      togglePlay();
      return;
    }
    if (isResuming) onContinue();
    else onPlayTopPicks();
  };

  return (
    <section className="og-home-hero" aria-label="Start listening">
      <p className="og-home-hero__greeting">
        {greeting()}{firstName ? `, ${firstName}` : ''}
      </p>
      <h1 className="og-home-hero__title">What do you want to listen to?</h1>

      <form className="og-home-hero__search" onSubmit={submit} role="search">
        <Search size={20} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Songs, artists or movies"
          aria-label="Search songs, artists or movies"
          enterKeyHint="search"
          autoComplete="off"
        />
        {query.trim() && (
          <button type="submit" className="og-home-hero__search-go">Search</button>
        )}
      </form>

      {featured && (
        <button type="button" className="og-home-hero__card" onClick={onPrimary}>
          <Artwork src={featured.coverUrl} alt={featured.title} size={56} radius="md" />
          <span className="og-home-hero__card-text">
            <span className="og-home-hero__card-label">
              {isResuming ? 'Continue listening' : 'Start with top picks'}
            </span>
            <span className="og-home-hero__card-title">{featured.title}</span>
            <span className="og-home-hero__card-sub">{featured.artistName}</span>
          </span>
          <span className="og-home-hero__card-play" aria-hidden="true">
            {isThisPlaying ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" style={{ marginLeft: 2 }} />}
          </span>
        </button>
      )}

      <nav className="og-home-hero__chips" aria-label="Browse by language or mood">
        {QUICK_PICKS.map((c) => (
          <button key={c.label} type="button" className="og-home-hero__chip" onClick={() => navigate(c.to)}>
            {c.label}
          </button>
        ))}
      </nav>
    </section>
  );
};
