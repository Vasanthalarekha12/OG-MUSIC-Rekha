import React, { useRef, useMemo, useState } from 'react';
import { usePlayer } from '../../contexts/PlayerContext';
import { showToast } from '../ui/Toast';

interface PlayerWaveformProps {
  height?: number;
}

export const PlayerWaveform: React.FC<PlayerWaveformProps> = ({ height = 48 }) => {
  const { currentTrack, currentTime, duration, seek, isControlLocked } = usePlayer();
  const containerRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragPct, setDragPct] = useState<number | null>(null);
  const isDisabled = isControlLocked || !duration;

  // Generate deterministic waveform based on track ID
  const bars = useMemo(() => {
    if (!currentTrack) return [];
    
    const numBars = 70; // Increased for thinner bars
    const hashStr = currentTrack.id.split('').reduce((acc, char) => acc + char.charCodeAt(0).toString(), '');
    
    // Seeded random generator
    let seed = parseInt(hashStr.slice(0, 8)) || 123456789;
    const random = () => {
      const x = Math.sin(seed++) * 10000;
      return x - Math.floor(x);
    };

    const result = [];
    for (let i = 0; i < numBars; i++) {
      // Create a visually pleasing waveform shape (lower at edges, higher in middle, with some randomness)
      const envelope = Math.sin(Math.PI * (i / (numBars - 1)));
      const value = 0.2 + (random() * 0.8 * envelope);
      result.push(value);
    }
    return result;
  }, [currentTrack]);

  const pctFromEvent = (e: React.PointerEvent): number | null => {
    if (!containerRef.current) return null;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width === 0) return null;
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    return x / rect.width;
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (isControlLocked) {
      showToast('The room host controls playback', 'info');
      return;
    }
    if (!duration) return;
    setIsDragging(true);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    setDragPct(pctFromEvent(e));
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging) return;
    const pct = pctFromEvent(e);
    if (pct !== null) setDragPct(pct);
  };

  const finishDrag = (e: React.PointerEvent, commit: boolean) => {
    if (!isDragging) return;
    setIsDragging(false);
    const el = e.currentTarget;
    if (el.hasPointerCapture && el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    const pct = commit ? (pctFromEvent(e) ?? dragPct) : null;
    setDragPct(null);
    if (commit && pct !== null && duration > 0 && !isControlLocked) {
      seek(pct * duration);
    }
  };

  const progressPercent = dragPct !== null ? dragPct : (duration > 0 ? (currentTime / duration) : 0);

  return (
    <div 
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishDrag(e, true)}
      onPointerCancel={(e) => finishDrag(e, false)}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      data-no-swipe=""
      role="slider"
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration || 0)}
      aria-valuenow={Math.round(progressPercent * (duration || 0))}
      aria-disabled={isDisabled}
      style={{
        opacity: isDisabled ? 0.4 : 1,
        height: `${height}px`,
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '4px', // Increased gap to thin out lines
        cursor: isDisabled ? 'not-allowed' : 'pointer',
        touchAction: 'none' // Prevent scrolling while dragging
      }}
    >
      {bars.map((val, i) => {
        const barPercent = i / (bars.length - 1);
        const isActive = barPercent <= progressPercent;
        
        return (
          <div 
            key={i}
            style={{
              flex: 1,
              height: `${val * 100}%`,
              backgroundColor: isActive ? 'rgba(220, 38, 38, 0.8)' : 'rgba(255, 255, 255, 0.1)',
              borderRadius: '1px',
              transition: 'background-color 0.1s, height 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          />
        );
      })}
    </div>
  );
};
