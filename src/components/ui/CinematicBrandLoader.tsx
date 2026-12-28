import React, { useEffect, useState, useCallback } from 'react';
import ogLogo from '../../assets/brand/og-music-logo-transparent.png';
import { titleCardAudio } from './TitleCardAudio';
import { Volume2, VolumeX } from 'lucide-react';
import './cinematic-loader.css';

export interface CinematicBrandLoaderProps {
  isReady?: boolean;
  onFinish?: () => void;
  minDisplayTimeMs?: number;
  maxTimeoutMs?: number;
  /** @deprecated The intro no longer offers a skip control; kept so existing callers still compile. */
  showSkipButton?: boolean;
  /** Holds the intro on a still frame; 'exit' and 'done' show those states. */
  forcePhase?: 'settled' | 'exit' | 'done';
  replayKey?: number | string;
}

/** Must match the overlay's opacity transition in cinematic-loader.css */
const EXIT_MS = 400;

export const CinematicBrandLoader: React.FC<CinematicBrandLoaderProps> = ({
  isReady = true,
  onFinish,
  minDisplayTimeMs = 1600,
  maxTimeoutMs = 5200,
  forcePhase,
  replayKey,
}) => {
  // The entrance starts once the logo file has arrived, so it never pops in halfway
  const [logoLoaded, setLogoLoaded] = useState(false);
  const [minElapsed, setMinElapsed] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [done, setDone] = useState(false);

  const [isMuted, setIsMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const isExiting = forcePhase ? forcePhase === 'exit' : timedOut || (minElapsed && isReady);

  const toggleSound = useCallback(() => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    titleCardAudio.setMuted(nextMuted);
    if (!nextMuted && audioBlocked) {
      titleCardAudio.play().then(res => {
        if (res) setAudioBlocked(false);
      });
    }
  }, [isMuted, audioBlocked]);

  // Keyboard shortcut: M toggles the title-card sound
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'm' || e.key === 'M') toggleSound();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSound]);

  // Title-card sound, and a failsafe so the user can never be trapped on the intro
  useEffect(() => {
    if (forcePhase) return;
    setMinElapsed(false);
    setTimedOut(false);
    setDone(false);

    const tSafety = setTimeout(() => setTimedOut(true), maxTimeoutMs);

    // Reduced motion: a quiet still frame, no sound
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return () => clearTimeout(tSafety);
    }

    const startSound = () => {
      titleCardAudio.play().then(started => setAudioBlocked(!started));
    };
    startSound();
    window.addEventListener('pointerdown', startSound, { once: true });
    window.addEventListener('keydown', startSound, { once: true });

    return () => {
      clearTimeout(tSafety);
      window.removeEventListener('pointerdown', startSound);
      window.removeEventListener('keydown', startSound);
      titleCardAudio.stop();
    };
  }, [maxTimeoutMs, forcePhase, replayKey]);

  useEffect(() => {
    if (forcePhase || !logoLoaded) return;
    const timer = setTimeout(() => setMinElapsed(true), minDisplayTimeMs);
    return () => clearTimeout(timer);
  }, [logoLoaded, minDisplayTimeMs, forcePhase, replayKey]);

  useEffect(() => {
    if (forcePhase || !isExiting) return;
    titleCardAudio.stop(EXIT_MS / 1000);
    const timer = setTimeout(() => {
      setDone(true);
      onFinish?.();
    }, EXIT_MS);
    return () => clearTimeout(timer);
  }, [isExiting, onFinish, forcePhase]);

  if (done || forcePhase === 'done') return null;

  const soundOff = isMuted || audioBlocked;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading MARUDHAM OG MUSIC — Audio Experience"
      className={`cinematic-loader-root ${logoLoaded ? 'is-shown' : ''} ${isExiting ? 'is-exiting' : ''}`}
    >
      <div className="cinematic-glow" />

      <img
        src={ogLogo}
        alt="MARUDHAM OG MUSIC — Official Brand"
        className="cinematic-logo"
        onLoad={() => setLogoLoaded(true)}
        onError={() => setLogoLoaded(true)}
      />

      {/* Footer: one centered line of brand type over a hairline progress meter */}
      <div className="cinematic-status-panel" aria-hidden="true">
        <div className="cinematic-tagline">
          <span>Marudham OG Music</span>
          <span className="cinematic-tagline-dot" />
          <span>Cinematic Audio</span>
        </div>
        <div className="cinematic-meter-track">
          <div className="cinematic-meter-fill" style={{ animationDuration: `${minDisplayTimeMs}ms` }} />
        </div>
      </div>

      {/* Sound toggle: a quiet icon button in the top corner, clear of the brand footer */}
      <button
        type="button"
        onClick={toggleSound}
        className="cinematic-sound-btn"
        aria-label={soundOff ? 'Turn intro sound on' : 'Turn intro sound off'}
        aria-pressed={!soundOff}
        title={soundOff ? 'Sound off (M)' : 'Sound on (M)'}
      >
        {soundOff ? <VolumeX size={18} strokeWidth={1.8} /> : <Volume2 size={18} strokeWidth={1.8} />}
      </button>
    </div>
  );
};
