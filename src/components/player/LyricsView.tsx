import { useEffect, useRef, useState } from 'react';
import { Loader2, Music2 } from 'lucide-react';
import type { Lyrics, LyricsStatus } from '../../services/lyrics/lyricsService';
import { activeLineIndex } from '../../services/lyrics/lyricsService';

interface LyricsViewProps {
  status: LyricsStatus;
  lyrics: Lyrics | null;
  currentTime: number;
  /** While playing, the line is advanced by a smooth clock between player time updates */
  isPlaying?: boolean;
  /** Tap a line to jump there (omitted when the user may not control playback). */
  onSeek?: (time: number) => void;
}

/** Big, easy-to-read lyrics that follow the song: the line being sung is bright, the rest are dim. */
export const LyricsView = ({ status, lyrics, currentTime, isPlaying = false, onSeek }: LyricsViewProps) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const synced = lyrics?.synced || null;

  // The player reports its time a few times a second. In between, keep counting from the last
  // report so each line lights up exactly when it is sung (not up to a quarter second late).
  const anchorRef = useRef({ t: currentTime, at: performance.now() });
  useEffect(() => { anchorRef.current = { t: currentTime, at: performance.now() }; }, [currentTime]);
  const [active, setActive] = useState(() => (synced ? activeLineIndex(synced, currentTime) : -1));
  useEffect(() => {
    if (!synced) { setActive(-1); return; }
    let raf = 0;
    const tick = () => {
      const a = anchorRef.current;
      // Never run more than 1s past the last report (e.g. while the song is buffering)
      const t = isPlaying ? a.t + Math.min(1, (performance.now() - a.at) / 1000) : a.t;
      const idx = activeLineIndex(synced, t);
      setActive(prev => (prev === idx ? prev : idx));
      if (isPlaying) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [synced, isPlaying, currentTime]);

  // Keep the current line in the middle of the box
  useEffect(() => {
    const box = scrollRef.current;
    const line = lineRefs.current[Math.max(0, active)];
    if (!box || !line) return;
    const target = line.offsetTop - box.clientHeight / 2 + line.clientHeight / 2;
    box.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  }, [active]);

  // Pinned to the lyrics area (absolute) so it really scrolls: with a plain height: 100% the box
  // grew to the full lyrics length and the current line slid out of view instead of scrolling
  const boxStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    overflowY: 'auto',
    padding: '30% 8px',
    boxSizing: 'border-box',
    textAlign: 'center',
    maskImage: 'linear-gradient(to bottom, transparent 0%, #000 18%, #000 82%, transparent 100%)',
    WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, #000 18%, #000 82%, transparent 100%)',
  };

  if (status === 'loading' || status === 'idle') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }} aria-label="Loading lyrics">
        <Loader2 size={40} className="animate-spin" color="var(--brand-red)" />
      </div>
    );
  }

  if (status === 'none' || !lyrics) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px', height: '100%', color: 'rgba(255,255,255,0.6)' }}>
        <Music2 size={56} />
        <span style={{ fontSize: '16px', fontWeight: 600 }}>No lyrics for this song</span>
      </div>
    );
  }

  if (!synced) {
    return (
      <div ref={scrollRef} className="no-scrollbar" style={{ ...boxStyle, padding: '16px 8px' }}>
        <p style={{ whiteSpace: 'pre-line', fontSize: '20px', lineHeight: 1.7, fontWeight: 600, color: 'rgba(255,255,255,0.85)', margin: 0 }}>
          {lyrics.plain}
        </p>
      </div>
    );
  }

  return (
    <div ref={scrollRef} className="no-scrollbar" style={boxStyle} aria-live="off">
      {synced.map((line, i) => {
        const isActive = i === active;
        const isPast = i < active;
        return (
          <div
            key={`${line.time}-${i}`}
            ref={el => { lineRefs.current[i] = el; }}
            onClick={onSeek ? () => onSeek(line.time) : undefined}
            style={{
              // Scales down on narrow phones so long Telugu lines don't crowd the screen
              fontSize: isActive ? 'clamp(19px, 5.4vw, 26px)' : 'clamp(16px, 4.4vw, 21px)',
              lineHeight: 1.35,
              fontWeight: 800,
              padding: 'clamp(5px, 1.6vw, 9px) 4px',
              color: isActive ? '#fff' : isPast ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.5)',
              textShadow: isActive ? '0 0 18px rgba(255,22,22,0.55)' : 'none',
              transition: 'color 0.3s ease, font-size 0.3s ease',
              cursor: onSeek ? 'pointer' : 'default',
              minHeight: '1em',
            }}
          >
            {line.text || '♪'}
          </div>
        );
      })}
    </div>
  );
};
