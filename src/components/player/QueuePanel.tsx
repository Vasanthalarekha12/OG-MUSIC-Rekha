import React, { useState } from 'react';
import { usePlayer } from '../../contexts/PlayerContext';
import { Artwork } from '../ui/Artwork';
import { X, GripVertical, Trash2, Play, ChevronUp, ChevronDown } from 'lucide-react';
import { showToast } from '../ui/Toast';

interface QueuePanelProps {
  onClose: () => void;
}

export const QueuePanel: React.FC<QueuePanelProps> = ({ onClose }) => {
  const { queue, queueIndex, jumpToQueue, clearQueue, removeFromQueue, reorderQueue, isListenerMode, isControlLocked } = usePlayer();
  const hostToast = () => showToast('The room host controls playback', 'info');
  const lockedStyle: React.CSSProperties = isListenerMode ? { opacity: 0.4, cursor: 'not-allowed' } : {};
  const iconBtn: React.CSSProperties = { minWidth: '44px', minHeight: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)', background: 'transparent', border: 'none', cursor: 'pointer' };

  const handleClear = () => {
    if (isListenerMode) return hostToast();
    if (queue.length === 0) return;
    if (window.confirm('Clear the whole queue?')) clearQueue();
  };

  const move = (from: number, to: number) => {
    if (isListenerMode) return hostToast();
    if (to < 0 || to >= queue.length) return;
    reorderQueue(from, to);
  };
  
  // Basic drag and drop state
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/html', e.currentTarget.parentNode as any);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    if (draggedIndex !== null && draggedIndex !== targetIndex) {
      reorderQueue(draggedIndex, targetIndex);
    }
    setDraggedIndex(null);
  };

  return (
    <div 
      style={{
        position: 'absolute',
        inset: 0,
        backgroundColor: '#0a0a0a',
        zIndex: 50,
        display: 'flex',
        flexDirection: 'column',
        animation: 'slideUpFade 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
      data-no-swipe=""
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 16px 16px 24px' }}>
        <div>
          <h2 style={{ fontSize: '20px', fontWeight: 700, color: '#fff' }}>Playing Next</h2>
          <p style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>{queue.length} {queue.length === 1 ? 'track' : 'tracks'}</p>
          {isListenerMode && (
            <span style={{ display: 'inline-block', marginTop: '6px', fontSize: '10px', fontWeight: 700, letterSpacing: '0.5px', color: 'var(--brand-red, #ff1616)', backgroundColor: 'rgba(255,22,22,0.12)', border: '1px solid rgba(255,22,22,0.35)', padding: '3px 8px', borderRadius: '999px' }}>
              Host controls playback
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          <button
            type="button"
            onClick={handleClear}
            aria-disabled={isListenerMode || undefined}
            style={{ ...iconBtn, padding: '0 12px', fontSize: '14px', fontWeight: 600, ...lockedStyle }}
          >
            Clear
          </button>
          <button type="button" onClick={onClose} aria-label="Close queue" style={{ ...iconBtn, color: '#fff' }}><X size={24} /></button>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '0 24px 24px', scrollbarWidth: 'none' }}>
        {queue.map((item, index) => {
          const isPlaying = index === queueIndex;
          
          return (
            <div 
              key={item.id}
              draggable={!isListenerMode}
              onDragStart={(e) => handleDragStart(e, index)}
              onDragOver={(e) => handleDragOver(e)}
              onDrop={(e) => handleDrop(e, index)}
              onDragEnd={() => setDraggedIndex(null)}
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '12px',
                margin: '0 -12px',
                borderRadius: '8px',
                backgroundColor: isPlaying ? 'rgba(255, 255, 255, 0.1)' : 'transparent',
                opacity: draggedIndex === index ? 0.5 : 1,
                transition: 'background-color 0.2s',
                cursor: 'pointer',
                position: 'relative',
                overflow: 'hidden' // for swipe actions
              }}
              onClick={() => (isControlLocked ? hostToast() : jumpToQueue(index))}
            >
              <div 
                className="queue-grip"
                style={{ cursor: 'grab', paddingRight: '12px', color: 'var(--text-secondary)', ...lockedStyle }}
                onClick={(e) => e.stopPropagation()} // don't play when clicking drag handle
              >
                <GripVertical size={20} />
              </div>
              
              <div style={{ width: '48px', height: '48px', marginRight: '16px', position: 'relative' }}>
                <Artwork src={item.song.coverUrl} alt={item.song.title} size="100%" radius="md" />
                {isPlaying && (
                  <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '8px' }}>
                    <Play size={20} fill="#fff" color="#fff" />
                  </div>
                )}
              </div>
              
              <div style={{ flex: 1, minWidth: 0, paddingRight: '8px' }}>
                <p className="line-clamp-1" style={{ fontSize: '16px', fontWeight: 600, color: isPlaying ? 'var(--brand-red)' : '#fff' }}>
                  {item.song.title}
                </p>
                <p className="line-clamp-1" style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                  {item.song.artistName}
                </p>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <button
                  type="button"
                  aria-label="Move up"
                  aria-disabled={isListenerMode || index === 0 || undefined}
                  onClick={(e) => { e.stopPropagation(); move(index, index - 1); }}
                  style={{ ...iconBtn, minHeight: '32px', opacity: isListenerMode || index === 0 ? 0.4 : 1 }}
                >
                  <ChevronUp size={18} />
                </button>
                <button
                  type="button"
                  aria-label="Move down"
                  aria-disabled={isListenerMode || index === queue.length - 1 || undefined}
                  onClick={(e) => { e.stopPropagation(); move(index, index + 1); }}
                  style={{ ...iconBtn, minHeight: '32px', opacity: isListenerMode || index === queue.length - 1 ? 0.4 : 1 }}
                >
                  <ChevronDown size={18} />
                </button>
              </div>
              <button 
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (isListenerMode) return hostToast();
                  removeFromQueue(item.id);
                }}
                aria-disabled={isListenerMode || undefined}
                style={{ ...iconBtn, ...lockedStyle }}
                aria-label="Remove from queue"
              >
                <Trash2 size={20} />
              </button>
            </div>
          );
        })}
        {queue.length === 0 && (
          <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '40px' }}>
            The queue is empty.
          </div>
        )}
      </div>
    </div>
  );
};
