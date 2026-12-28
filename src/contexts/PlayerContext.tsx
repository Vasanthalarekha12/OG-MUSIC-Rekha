import { createContext, useContext, useState, useRef, useEffect, useCallback } from 'react';
import type { ReactNode } from 'react';
import YouTube from 'react-youtube';
import type { YouTubePlayer } from 'react-youtube';
import type { Song, QueueItem, DiscoveryContext } from '../types';

import { useLibrary } from './LibraryContext';
import { recommendationService } from '../services/recommendationService';
import { useSettings } from './SettingsContext';
import { audioEngine } from '../audio/AudioEngine';
import { musicDiscoveryService } from '../services/musicDiscoveryService';
import { fullTrackResolver } from '../services/audio/fullTrackResolver';
import { prefetchLyrics } from '../services/lyrics/lyricsService';
import { showToast } from '../components/ui/Toast';

export interface PlaybackBroadcastEvent {
  type: 'PLAY' | 'PAUSE' | 'SEEK' | 'TRACK_CHANGE' | 'QUEUE_CHANGE';
  track: Song | null;
  position: number;
  queue: QueueItem[];
  queueIndex: number;
  shuffle?: boolean;
  repeat?: 'off' | 'all' | 'one';
}

export type PlaybackVerifiedStatus =
  | 'TRACK_SELECTED'
  | 'SOURCE_RESOLVING'
  | 'SOURCE_READY'
  | 'BUFFERING'
  | 'PLAYING'
  | 'PAUSED'
  | 'FAILED'
  | 'RECONNECTING';

export type RemoteControlRequest =
  | { action: 'PLAY_SONG'; song: Song }
  | { action: 'PLAY_LIST'; songs: Song[]; index: number }
  | { action: 'PAUSE' | 'RESUME' | 'NEXT' | 'PREVIOUS' }
  | { action: 'SEEK'; position: number }
  | { action: 'ADD_TO_QUEUE' | 'PLAY_NEXT'; song: Song }
  | { action: 'JUMP'; index: number; itemId?: string };
export type RemoteControlSender = (request: RemoteControlRequest) => void;

interface PlayerContextType {
  currentTrack: Song | null;
  currentContext: DiscoveryContext | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  queue: QueueItem[];
  queueIndex: number;
  isShuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  loading: boolean;
  buffering: boolean;
  error: string | null;
  playbackVerifiedState: PlaybackVerifiedStatus;
  isAudioUnlocked: boolean;
  unlockAudio: () => Promise<boolean>;
  
  play: (song?: Song, context?: DiscoveryContext) => void;
  playList: (songs: Song[], startIndex?: number, context?: DiscoveryContext) => void;
  pause: () => void;
  togglePlay: () => void;
  next: () => void;
  previous: () => void;
  seek: (time: number, isInternalSync?: boolean) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  playbackRate: number;
  setPlaybackRate: (rate: number) => void;
  eqGains: number[];
  setEqGains: (gains: number[]) => void;
  eqEnabled: boolean;
  setEqEnabled: (enabled: boolean) => void;
  preAmp: number;
  setPreAmp: (gain: number) => void;
  loudnessEnabled: boolean;
  setLoudnessEnabled: (enabled: boolean) => void;
  webAudioSupported: boolean;
  isListenerMode: boolean;
  setIsListenerMode: (enabled: boolean) => void;
  /** True when playback buttons should be disabled (listening in a room without control permission). */
  isControlLocked: boolean;
  /** Listen-together: when set, a listener's actions are forwarded to the room host instead of being blocked. */
  setRemoteControlSender: (sender: RemoteControlSender | null) => void;
  setOnPlaybackBroadcast: (callback: ((event: PlaybackBroadcastEvent) => void) | null) => void;
  /** Exact playback position read straight from the active engine (not the 500ms-polled state). */
  getExactTime: () => Promise<number>;
  /** Listen-together: host-driven commands applied on a listener device (bypass listener-mode locks). */
  remotePlayTrack: (song: Song, startAt: number, shouldPlay: boolean, queue?: QueueItem[], queueIndex?: number) => void;
  remoteResume: (position?: number) => void;
  remotePause: (position?: number) => void;
  remoteSeek: (position: number) => void;
  /** Listener: take the room's queue without reloading the song that is already loaded */
  remoteSyncQueue: (queue: QueueItem[], queueIndex: number) => void;
  addToQueue: (song: Song) => void;
  playNext: (song: Song) => void;
  removeFromQueue: (id: string) => void;
  clearQueue: () => void;
  reorderQueue: (startIndex: number, endIndex: number) => void;
  /** `song` = the same queue song with its video already found (skips the lookup) */
  jumpToQueue: (index: number, song?: Song) => void;
  toggleShuffle: () => void;
  toggleRepeat: () => void;
}

const PlayerContext = createContext<PlayerContextType | undefined>(undefined);

export const PlayerProvider = ({ children }: { children: ReactNode }) => {
  const { addToHistory } = useLibrary();
  const { audioEnhancement, setAudioEnhancement } = useSettings();
  
  const [currentTrack, setCurrentTrack] = useState<Song | null>(null);
  const [currentContext, setCurrentContext] = useState<DiscoveryContext | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [queueIndex, setQueueIndex] = useState(-1);
  
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  
  const [loading, setLoading] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playbackVerifiedState, setPlaybackVerifiedState] = useState<PlaybackVerifiedStatus>('TRACK_SELECTED');
  const [isAudioUnlocked, setIsAudioUnlocked] = useState<boolean>(true);

  const [playbackRate, setPlaybackRateState] = useState(1);
  const isPlayingRef = useRef(false);
  const [eqGains, setEqGainsState] = useState<number[]>(() => {
    try {
      const saved = localStorage.getItem('og_music_eq_gains');
      return saved ? JSON.parse(saved) : [0, 0, 0, 0, 0];
    } catch {
      return [0, 0, 0, 0, 0];
    }
  });
  const [eqEnabled, setEqEnabledState] = useState<boolean>(() => {
    return localStorage.getItem('og_music_eq_enabled') !== 'false';
  });
  const [preAmp, setPreAmpState] = useState<number>(() => {
    try {
      return parseFloat(localStorage.getItem('og_music_preamp') || '0');
    } catch {
      return 0;
    }
  });
  const [loudnessEnabled, setLoudnessEnabledState] = useState<boolean>(() => {
    return localStorage.getItem('og_music_audio_enhancement') === 'true' || audioEnhancement;
  });
  const [webAudioSupported, setWebAudioSupported] = useState(true);
  const [isListenerMode, setIsListenerMode] = useState(false);
  const remoteSenderRef = useRef<RemoteControlSender | null>(null);
  const [hasRemoteSender, setHasRemoteSender] = useState(false);
  const setRemoteControlSender = useCallback((sender: RemoteControlSender | null) => {
    remoteSenderRef.current = sender;
    setHasRemoteSender(Boolean(sender));
  }, []);
  /** Forward an action to the room host. Returns false when this listener has no control permission. */
  const sendRemote = (request: RemoteControlRequest): boolean => {
    const sender = remoteSenderRef.current;
    if (!sender) return false;
    sender(request);
    return true;
  };
  const isControlLocked = isListenerMode && !hasRemoteSender;

  const ytPlayerRef = useRef<YouTubePlayer | null>(null);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);

  /**
   * A listener with control applies pause / play / seek on their own device at once
   * (no waiting for the round trip through the host), while the command goes to the host.
   * The host then lines the whole room up with this device's position.
   */
  const applyLocally = (action: 'PAUSE' | 'RESUME' | 'SEEK', time?: number) => {
    const isYt = currentTrackRef.current?.sourceType === 'youtube';
    if (action === 'SEEK' && typeof time === 'number') {
      const t = Math.max(0, time);
      if (isYt) ytPlayerRef.current?.seekTo(t, true);
      else { try { audioEngine.audio.currentTime = t; } catch {} }
      setCurrentTime(t);
    } else if (action === 'PAUSE') {
      if (isYt) ytPlayerRef.current?.pauseVideo();
      else audioEngine.audio.pause();
      setIsPlaying(false);
    } else if (action === 'RESUME') {
      if (isYt) ytPlayerRef.current?.playVideo();
      else audioEngine.audio.play().catch(() => {});
    }
  };
  // Listeners keep normal speed so they stay in sync with the room
  const setPlaybackRate = useCallback((rate: number) => {
    if (isListenerMode) return;
    setPlaybackRateState(rate);
  }, [isListenerMode]);
  useEffect(() => { if (isListenerMode) setPlaybackRateState(1); }, [isListenerMode]);
  const recordedTrackIdRef = useRef<string | null>(null);
  const broadcastCallbackRef = useRef<((event: PlaybackBroadcastEvent) => void) | null>(null);
  // Incremented on every track load so a slow, older resolution can never override a newer click
  const loadRequestIdRef = useRef(0);
  // Position (seconds) the next loaded direct-audio source should start from
  const pendingStartRef = useRef(0);
  // Whether the track being loaded should auto-play (listeners joining a paused room => false)
  const pendingAutoPlayRef = useRef(true);
  const autoplayCheckTimerRef = useRef<number | null>(null);
  // A video requested before the hidden YouTube player finished initialising (e.g. rejoining a room on page load)
  const pendingYtLoadRef = useRef<{ videoId: string; startAt: number } | null>(null);
  const currentTrackRef = useRef<Song | null>(null);
  useEffect(() => { currentTrackRef.current = currentTrack; }, [currentTrack]);

  const setOnPlaybackBroadcast = useCallback((callback: ((event: PlaybackBroadcastEvent) => void) | null) => {
    broadcastCallbackRef.current = callback;
  }, []);

  // Initialize Audio Engine
  useEffect(() => {
    const audio = audioEngine.audio;

    const onLoadedMetadata = () => {
      if (pendingStartRef.current > 0) {
        try { audio.currentTime = pendingStartRef.current; } catch {}
        pendingStartRef.current = 0;
      }
      const canonicalDur = currentTrack?.originalDuration || currentTrack?.duration;
      if (canonicalDur && canonicalDur > 30) {
        setDuration(canonicalDur);
      } else if (audio.duration && !isNaN(audio.duration)) {
        setDuration(audio.duration);
      }
      setLoading(false);
      setPlaybackVerifiedState('SOURCE_READY');
    };
    
    const onTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
    };
    
    const onPlay = () => {
      setIsPlaying(true);
    };

    const onPlaying = () => {
      setIsPlaying(true);
      setLoading(false);
      setBuffering(false);
      setPlaybackVerifiedState('PLAYING');
      setIsAudioUnlocked(true);
    };

    const onPause = () => {
      setIsPlaying(false);
      setPlaybackVerifiedState('PAUSED');
    };
    
    const onWaiting = () => {
      setBuffering(true);
      setPlaybackVerifiedState('BUFFERING');
    };

    const onCanPlay = () => {
      setBuffering(false);
      setLoading(false);
      if (playbackVerifiedState !== 'PLAYING') {
        setPlaybackVerifiedState('SOURCE_READY');
      }
    };

    const onError = () => {
      // If audio has no src or was cleared, ignore
      if (!audio.src || audio.src === window.location.href) return;
      if (audio.error && (audio.error.code === 20 || audio.error.code === 1)) return; // Aborted
      if (currentTrack?.sourceType === 'youtube') return;

      // If failed with CORS restriction, retry cleanly without crossOrigin
      if (audio.crossOrigin) {
        audio.removeAttribute('crossOrigin');
        setWebAudioSupported(false);
        audio.load();
        audio.play().catch(() => {});
        return;
      }

      setError('Playback failed — Audio source unavailable');
      setLoading(false);
      setBuffering(false);
      setIsPlaying(false);
      setPlaybackVerifiedState('FAILED');
    };

    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('error', onError);
    };
  }, [currentTrack, playbackVerifiedState]);

  // Sync volume and mute
  useEffect(() => {
    audioEngine.audio.volume = volume;
    audioEngine.audio.muted = isMuted;
    if (ytPlayerRef.current) {
      if (isMuted) {
        ytPlayerRef.current.mute();
      } else {
        ytPlayerRef.current.unMute();
        ytPlayerRef.current.setVolume(volume * 100);
      }
    }
  }, [volume, isMuted]);

  // Sync playback rate
  useEffect(() => {
    audioEngine.audio.playbackRate = playbackRate;
    if (ytPlayerRef.current) {
      ytPlayerRef.current.setPlaybackRate(playbackRate);
    }
  }, [playbackRate]);

  // Setters for EQ, PreAmp and Audio Enhancement
  const setEqGains = useCallback((gains: number[]) => {
    setEqGainsState(gains);
    try {
      localStorage.setItem('og_music_eq_gains', JSON.stringify(gains));
    } catch {}
    audioEngine.setEqBands(gains);
  }, []);

  const setEqEnabled = useCallback((enabled: boolean) => {
    setEqEnabledState(enabled);
    localStorage.setItem('og_music_eq_enabled', enabled ? 'true' : 'false');
    audioEngine.setEqEnabled(enabled);
  }, []);

  const setPreAmp = useCallback((gain: number) => {
    setPreAmpState(gain);
    localStorage.setItem('og_music_preamp', gain.toString());
    audioEngine.setPreAmp(gain);
  }, []);

  const setLoudnessEnabled = useCallback((enabled: boolean) => {
    setLoudnessEnabledState(enabled);
    setAudioEnhancement(enabled);
    localStorage.setItem('og_music_audio_enhancement', enabled ? 'true' : 'false');
    audioEngine.setAudioEnhancement(enabled);
  }, [setAudioEnhancement]);

  // Sync initial AudioEngine state
  useEffect(() => {
    audioEngine.setEqBands(eqGains);
    audioEngine.setEqEnabled(eqEnabled);
    audioEngine.setPreAmp(preAmp);
    audioEngine.setAudioEnhancement(loudnessEnabled);
  }, []);

  // Get the next song's lyrics ready while this one plays
  const upNextSong = queue[queueIndex + 1]?.song;
  useEffect(() => {
    if (!upNextSong) return;
    const t = window.setTimeout(() => prefetchLyrics(upNextSong), 300);
    return () => window.clearTimeout(t);
  }, [upNextSong?.id]);

  // Polling for YouTube time updates (since iframe API doesn't have timeupdate event)
  useEffect(() => {
    let interval: number;
    if (isPlaying && currentTrack?.sourceType === 'youtube') {
      interval = window.setInterval(async () => {
        if (ytPlayerRef.current) {
          try {
            const time = await ytPlayerRef.current.getCurrentTime();
            setCurrentTime(time);
            const dur = await ytPlayerRef.current.getDuration();
            if (dur && duration !== dur) setDuration(dur);
          } catch(e) {}
        }
      }, 250);
    }
    return () => clearInterval(interval);
  }, [isPlaying, currentTrack, duration]);

  // History Recording: Record after 10 seconds OR 20% of track duration
  useEffect(() => {
    if (!currentTrack) {
      recordedTrackIdRef.current = null;
      return;
    }
    
    if (isPlaying && currentTrack.id !== recordedTrackIdRef.current) {
      const threshold = duration > 0 ? Math.min(10, duration * 0.2) : 10;
      if (currentTime >= threshold) {
        recordedTrackIdRef.current = currentTrack.id;
        addToHistory(currentTrack);
        recommendationService.recordPlay(currentTrack);
      }
    }
  }, [isPlaying, currentTrack, currentTime, duration, addToHistory]);

  const playDirectAudio = useCallback((song: Song) => {
    if (ytPlayerRef.current) ytPlayerRef.current.pauseVideo();
    
    if (!song.audioUrl) {
      console.error('Audio unavailable for this track');
      setError('Audio unavailable for this track');
      setIsPlaying(false);
      setLoading(false);
      return;
    }
    
    // Attempt Web Audio initialization upon user playback
    audioEngine.initWebAudio().then(ok => {
      setWebAudioSupported(ok);
    });

    // Handle CORS
    const isCorsSupported = song.audioUrl.includes('itunes.apple.com') ||
                            song.audioUrl.includes('cloudinary') ||
                            song.audioUrl.includes('firebasestorage') ||
                            song.audioUrl.startsWith('/');
    if (isCorsSupported) {
      audioEngine.audio.crossOrigin = 'anonymous';
    } else {
      audioEngine.audio.removeAttribute('crossOrigin');
      setWebAudioSupported(false);
    }

    audioEngine.audio.src = song.audioUrl;
    audioEngine.audio.load();
    if (!pendingAutoPlayRef.current) {
      setLoading(false);
      return;
    }
    audioEngine.audio.play().catch(e => {
      if (e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError') {
        setIsAudioUnlocked(false);
        setPlaybackVerifiedState('FAILED');
        setError('Autoplay restricted: Tap "Enable Room Audio" to start listening');
      } else {
        console.error('Playback failed', e);
        setError('Playback failed — Audio source unavailable');
        setPlaybackVerifiedState('FAILED');
      }
      setIsPlaying(false);
    });
  }, []);

  // Loads a YouTube video into the hidden engine at an exact start position
  const loadYouTubeVideo = useCallback((videoId: string, startAt: number = 0) => {
    const yt = ytPlayerRef.current;
    // No player yet, or it was already torn down: keep the request for the next onReady
    if (!yt || !(yt as unknown as { getIframe?: () => HTMLIFrameElement | null }).getIframe?.()?.isConnected) {
      pendingYtLoadRef.current = { videoId, startAt };
      return;
    }
    pendingYtLoadRef.current = null;
    const autoPlay = pendingAutoPlayRef.current;
    if (autoPlay) {
      yt.loadVideoById({ videoId, startSeconds: Math.max(0, startAt) });
      setIsPlaying(true);
    } else {
      yt.cueVideoById({ videoId, startSeconds: Math.max(0, startAt) });
      setIsPlaying(false);
      setLoading(false);
      setPlaybackVerifiedState('PAUSED');
    }

    // Autoplay-block detection: browsers (esp. mobile) refuse to start audio without a user
    // gesture. If the video is still unstarted/cued after a few seconds, surface the
    // "Enable Room Audio" button instead of silently showing a playing state.
    if (autoplayCheckTimerRef.current) window.clearTimeout(autoplayCheckTimerRef.current);
    if (autoPlay) {
      autoplayCheckTimerRef.current = window.setTimeout(async () => {
        try {
          const state = await ytPlayerRef.current?.getPlayerState();
          if (state === -1 || state === 5) {
            setIsAudioUnlocked(false);
            setIsPlaying(false);
            setLoading(false);
          }
        } catch {}
      }, 4000);
    }
  }, []);

  const loadAndPlayTrack = useCallback(async (song: Song, startAt: number = 0, autoPlay: boolean = true, trustVideoId: boolean = false) => {
    const requestId = ++loadRequestIdRef.current;
    pendingAutoPlayRef.current = autoPlay;
    // Lyrics are looked up at the same time as the song, so both are ready together
    prefetchLyrics(song);
    setCurrentTrack(song);
    setError(null);
    setLoading(true);
    setCurrentTime(0);
    setDuration(song.duration || 0);
    setPlaybackVerifiedState('SOURCE_RESOLVING');

    const broadcastTrack = (t: Song) => {
      if (!isListenerMode && broadcastCallbackRef.current) {
        broadcastCallbackRef.current({
          type: 'TRACK_CHANGE',
          track: t,
          position: 0,
          queue,
          queueIndex,
          shuffle: isShuffle,
          repeat: repeatMode
        });
      }
    };
    
    // 1. If song is already a YouTube track or has an associated full YouTube ID.
    // A video id saved on a song (history, likes, queues) may be an older, worse pick (e.g. a
    // video version with an extra intro that puts lyrics out of time), so outside room sync the
    // resolver decides (instant when cached). Room sync trusts the host's id so all play the same.
    const nativeYtId = /^[a-zA-Z0-9_-]{11}$/.test(song.id) ? song.id : null;
    const storedYtId = song.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(song.youtubeId) ? song.youtubeId : null;
    const directYtId = trustVideoId
      ? (storedYtId || nativeYtId)
      : (nativeYtId || (fullTrackResolver.isPreviewAudio(song) ? null : storedYtId));

    if (directYtId) {
      const fullSong: Song = { ...song, youtubeId: directYtId, sourceType: 'youtube' };
      setCurrentTrack(fullSong);
      setPlaybackVerifiedState('SOURCE_READY');
      audioEngine.audio.pause();
      audioEngine.audio.removeAttribute('src');
      audioEngine.audio.load();
      loadYouTubeVideo(directYtId, startAt);
      broadcastTrack(fullSong);
      return;
    }

    // 2. If track is an iTunes preview (30s) or has no full audio stream:
    // Automatically resolve to the full-length official song stream so it never cuts off!
    if (fullTrackResolver.isPreviewAudio(song)) {
      try {
        const resolvedYtId = (await fullTrackResolver.resolveFullTrack({ ...song, youtubeId: undefined })) || storedYtId;
        // A newer track was requested while we were resolving — drop this result
        if (requestId !== loadRequestIdRef.current) return;
        if (resolvedYtId) {
          const resolvedSong: Song = { ...song, youtubeId: resolvedYtId, sourceType: 'youtube' };
          setCurrentTrack(resolvedSong);
          setPlaybackVerifiedState('SOURCE_READY');
          audioEngine.audio.pause();
          audioEngine.audio.removeAttribute('src');
          audioEngine.audio.load();
          loadYouTubeVideo(resolvedYtId, startAt);
          broadcastTrack(resolvedSong);
          return;
        }
      } catch (err) {
        console.warn('Full track resolution fallback:', err);
      }
    }

    if (requestId !== loadRequestIdRef.current) return;

    // 3. Fallback to direct audio (30s preview only if no full source could be resolved)
    if (fullTrackResolver.isPreviewAudio(song) && song.audioUrl) {
      console.warn('[Player] Full song unavailable (YouTube search failed or quota exhausted) - playing preview for:', song.title);
    }
    pendingStartRef.current = startAt;
    setPlaybackVerifiedState('SOURCE_READY');
    playDirectAudio(song);
    broadcastTrack(song);
  }, [playDirectAudio, loadYouTubeVideo, isListenerMode, queue, queueIndex, isShuffle, repeatMode]);

  const play = useCallback((song?: Song, context?: DiscoveryContext) => {
    if (song && isListenerMode) {
      // In a listen-together room the host decides what plays (unless the host gave us control)
      if (sendRemote({ action: 'PLAY_SONG', song })) return;
      if (song.id !== currentTrack?.id) showToast('You are listening with friends — leave the room to play your own songs', 'info');
      return;
    }
    if (song) {
      if (context) setCurrentContext(context);
      // Play a specific song
      const existingIndex = queue.findIndex(q => q.song.id === song.id);
      if (existingIndex >= 0) {
        setQueueIndex(existingIndex);
        loadAndPlayTrack(song);
      } else {
        const initialQueue = [
          { id: Date.now().toString(), song }
        ];
        setQueue(initialQueue);
        setQueueIndex(0);
        loadAndPlayTrack(song);

        // Pre-populate meaningful continuation queue (related album, artist, or recommendations)
        musicDiscoveryService.getContinuationTracks(song, new Set([song.id])).then(continuation => {
          if (continuation.length > 0) {
            setQueue(prev => {
              const currentIds = new Set(prev.map(item => item.song.id));
              const additions = continuation
                .filter(t => !currentIds.has(t.id))
                .map(t => ({ id: `${Date.now()}_${Math.random()}`, song: t }));
              return [...prev, ...additions];
            });
          }
        }).catch(() => {});
      }
    } else {
      // Resume
      if (currentTrack?.sourceType === 'youtube') {
        if (ytPlayerRef.current) ytPlayerRef.current.playVideo();
      } else {
        audioEngine.audio.play().catch(() => setError('Playback failed'));
      }
    }
  }, [queue, currentTrack, loadAndPlayTrack, isListenerMode]);

  const playList = useCallback((songs: Song[], startIndex: number = 0, context?: DiscoveryContext) => {
    if (songs.length === 0) return;
    if (isListenerMode) {
      if (sendRemote({ action: 'PLAY_LIST', songs, index: startIndex })) return;
      showToast('You are listening with friends — leave the room to play your own songs', 'info');
      return;
    }
    const newQueue = songs.map(song => ({ id: Date.now().toString() + Math.random(), song }));
    setQueue(newQueue);
    setQueueIndex(startIndex);
    if (context) setCurrentContext(context);
    loadAndPlayTrack(newQueue[startIndex].song);

    // If playlist has only 1 track, asynchronously fetch continuation tracks
    if (songs.length === 1) {
      const singleSong = songs[0];
      musicDiscoveryService.getContinuationTracks(singleSong, new Set([singleSong.id])).then(continuation => {
        if (continuation.length > 0) {
          setQueue(prev => {
            const currentIds = new Set(prev.map(item => item.song.id));
            const additions = continuation
              .filter(t => !currentIds.has(t.id))
              .map(t => ({ id: `${Date.now()}_${Math.random()}`, song: t }));
            return [...prev, ...additions];
          });
        }
      }).catch(() => {});
    }
  }, [loadAndPlayTrack, isListenerMode]);

  const pause = useCallback(() => {
    if (isListenerMode) { if (sendRemote({ action: 'PAUSE' })) applyLocally('PAUSE'); return; }
    if (currentTrack?.sourceType === 'youtube') {
      if (ytPlayerRef.current) ytPlayerRef.current.pauseVideo();
    } else {
      audioEngine.audio.pause();
    }
    setIsPlaying(false);
    if (!isListenerMode && broadcastCallbackRef.current) {
      broadcastCallbackRef.current({
        type: 'PAUSE',
        track: currentTrack,
        position: currentTime,
        queue,
        queueIndex,
        shuffle: isShuffle,
        repeat: repeatMode
      });
    }
  }, [currentTrack, isListenerMode, currentTime, queue, queueIndex, isShuffle, repeatMode]);

  const togglePlay = useCallback(() => {
    if (isListenerMode) {
      const action = isPlaying ? 'PAUSE' : 'RESUME';
      if (sendRemote({ action })) applyLocally(action);
      return;
    }
    if (isPlaying) {
      pause();
    } else {
      if (currentTrack?.sourceType === 'youtube') {
        if (ytPlayerRef.current) ytPlayerRef.current.playVideo();
      } else {
        audioEngine.audio.play().catch(() => setError('Playback failed'));
      }
      setIsPlaying(true);
      if (!isListenerMode && broadcastCallbackRef.current) {
        broadcastCallbackRef.current({
          type: 'PLAY',
          track: currentTrack,
          position: currentTime,
          queue,
          queueIndex,
          shuffle: isShuffle,
          repeat: repeatMode
        });
      }
    }
  }, [isPlaying, pause, currentTrack, isListenerMode, currentTime, queue, queueIndex, isShuffle, repeatMode]);

  const next = useCallback(() => {
    if (isListenerMode) {
      sendRemote({ action: 'NEXT' });
      return;
    }
    if (queue.length === 0) return;

    if (currentTrack && currentTime < 20 && duration > 30) {
      recommendationService.recordSkip(currentTrack);
    }
    
    if (isShuffle) {
      if (queue.length > 1) {
        let nextIdx = queueIndex;
        let attempts = 0;
        while (nextIdx === queueIndex && attempts < 10) {
          nextIdx = Math.floor(Math.random() * queue.length);
          attempts++;
        }
        setQueueIndex(nextIdx);
        loadAndPlayTrack(queue[nextIdx].song);
        return;
      }
    }

    if (queueIndex < queue.length - 1) {
      const nextIdx = queueIndex + 1;
      setQueueIndex(nextIdx);
      loadAndPlayTrack(queue[nextIdx].song);
    } else if (repeatMode === 'all' && queue.length > 0) {
      setQueueIndex(0);
      loadAndPlayTrack(queue[0].song);
    } else {
      // Queue exhausted — resolve continuation tracks dynamically instead of repeating
      if (currentTrack) {
        const existingIds = new Set(queue.map(q => q.song.id));
        musicDiscoveryService.getContinuationTracks(currentTrack, existingIds).then(continuation => {
          if (continuation.length > 0) {
            const additions = continuation.map(t => ({ id: `${Date.now()}_${Math.random()}`, song: t }));
            setQueue(prev => [...prev, ...additions]);
            setQueueIndex(queue.length);
            loadAndPlayTrack(additions[0].song);
          } else {
            pause();
            setCurrentTime(0);
          }
        }).catch(() => {
          pause();
          setCurrentTime(0);
        });
      } else {
        pause();
        setCurrentTime(0);
      }
    }
  }, [isListenerMode, queue, queueIndex, isShuffle, repeatMode, pause, currentTrack, currentTime, duration, loadAndPlayTrack]);

  const seek = useCallback((time: number, isInternalSync: boolean = false) => {
    if (isListenerMode && !isInternalSync) {
      if (sendRemote({ action: 'SEEK', position: time })) applyLocally('SEEK', time);
      return;
    }
    if (currentTrack?.sourceType === 'youtube') {
      if (ytPlayerRef.current) ytPlayerRef.current.seekTo(time, true);
      setCurrentTime(time);
    } else {
      audioEngine.audio.currentTime = time;
      setCurrentTime(time);
    }
    if (!isListenerMode && broadcastCallbackRef.current) {
      broadcastCallbackRef.current({
        type: 'SEEK',
        track: currentTrack,
        position: time,
        queue,
        queueIndex,
        shuffle: isShuffle,
        repeat: repeatMode
      });
    }
  }, [currentTrack, isListenerMode, queue, queueIndex, isShuffle, repeatMode]);

  const previous = useCallback(() => {
    if (isListenerMode) {
      sendRemote({ action: 'PREVIOUS' });
      return;
    }
    if (currentTime > 3) {
      seek(0);
      return;
    }
    
    if (queueIndex > 0) {
      const prevIdx = queueIndex - 1;
      setQueueIndex(prevIdx);
      loadAndPlayTrack(queue[prevIdx].song);
    } else if (repeatMode === 'all' && queue.length > 0) {
      const lastIdx = queue.length - 1;
      setQueueIndex(lastIdx);
      loadAndPlayTrack(queue[lastIdx].song);
    } else {
      seek(0);
    }
  }, [isListenerMode, currentTime, queue, queueIndex, repeatMode, loadAndPlayTrack, seek]);

  // Handle Audio 'ended' event needing fresh closure state
  useEffect(() => {
    const audio = audioEngine.audio;
    
    const onEnded = () => {
      if (currentTrack) {
        recommendationService.recordCompletion(currentTrack, duration || 30, duration || 30);
      }
      if (repeatMode === 'one') {
        audio.currentTime = 0;
        audio.play().catch(console.error);
      } else if (!isListenerMode) {
        next();
      }
    };
    
    audio.addEventListener('ended', onEnded);
    return () => audio.removeEventListener('ended', onEnded);
  }, [next, repeatMode, currentTrack, duration, isListenerMode]);

  const setVolume = useCallback((val: number) => setVolumeState(Math.max(0, Math.min(1, val))), []);
  const toggleMute = useCallback(() => setIsMuted(prev => !prev), []);
  
  const toggleShuffle = useCallback(() => {
    if (isListenerMode) return;
    setIsShuffle(prev => {
      const nextVal = !prev;
      if (broadcastCallbackRef.current) {
        broadcastCallbackRef.current({
          type: 'QUEUE_CHANGE',
          track: currentTrack,
          position: currentTime,
          queue,
          queueIndex,
          shuffle: nextVal,
          repeat: repeatMode
        });
      }
      return nextVal;
    });
  }, [isListenerMode, currentTrack, currentTime, queue, queueIndex, repeatMode]);
  
  const toggleRepeat = useCallback(() => {
    if (isListenerMode) return;
    setRepeatMode(prev => {
      const nextVal = prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off';
      if (broadcastCallbackRef.current) {
        broadcastCallbackRef.current({
          type: 'QUEUE_CHANGE',
          track: currentTrack,
          position: currentTime,
          queue,
          queueIndex,
          shuffle: isShuffle,
          repeat: nextVal
        });
      }
      return nextVal;
    });
  }, [isListenerMode, currentTrack, currentTime, queue, queueIndex, isShuffle]);

  const addToQueue = useCallback((song: Song) => {
    if (isListenerMode) { sendRemote({ action: 'ADD_TO_QUEUE', song }); return; }
    setQueue(prev => {
      const nextQueue = [...prev, { id: Date.now().toString() + Math.random(), song }];
      if (broadcastCallbackRef.current) {
        broadcastCallbackRef.current({
          type: 'QUEUE_CHANGE',
          track: currentTrack,
          position: currentTime,
          queue: nextQueue,
          queueIndex,
          shuffle: isShuffle,
          repeat: repeatMode
        });
      }
      return nextQueue;
    });
  }, [isListenerMode, currentTrack, currentTime, queueIndex, isShuffle, repeatMode]);

  const playNext = useCallback((song: Song) => {
    if (isListenerMode) { sendRemote({ action: 'PLAY_NEXT', song }); return; }
    setQueue(prev => {
      const newQueue = [...prev];
      newQueue.splice(queueIndex + 1, 0, { id: Date.now().toString() + Math.random(), song });
      if (broadcastCallbackRef.current) {
        broadcastCallbackRef.current({
          type: 'QUEUE_CHANGE',
          track: currentTrack,
          position: currentTime,
          queue: newQueue,
          queueIndex,
          shuffle: isShuffle,
          repeat: repeatMode
        });
      }
      return newQueue;
    });
  }, [isListenerMode, currentTrack, currentTime, queueIndex, isShuffle, repeatMode]);

  const removeFromQueue = useCallback((id: string) => {
    if (isListenerMode) return;
    setQueue(prev => {
      const newQueue = prev.filter(item => item.id !== id);
      if (broadcastCallbackRef.current) {
        broadcastCallbackRef.current({
          type: 'QUEUE_CHANGE',
          track: currentTrack,
          position: currentTime,
          queue: newQueue,
          queueIndex,
          shuffle: isShuffle,
          repeat: repeatMode
        });
      }
      return newQueue;
    });
  }, [isListenerMode, currentTrack, currentTime, queueIndex, isShuffle, repeatMode]);

  const clearQueue = useCallback(() => {
    if (isListenerMode) return;
    if (currentTrack && queue[queueIndex]) {
      const newQueue = [queue[queueIndex]];
      setQueue(newQueue);
      setQueueIndex(0);
      if (broadcastCallbackRef.current) {
        broadcastCallbackRef.current({
          type: 'QUEUE_CHANGE',
          track: currentTrack,
          position: currentTime,
          queue: newQueue,
          queueIndex: 0,
          shuffle: isShuffle,
          repeat: repeatMode
        });
      }
    } else {
      setQueue([]);
      setQueueIndex(-1);
      if (broadcastCallbackRef.current) {
        broadcastCallbackRef.current({
          type: 'QUEUE_CHANGE',
          track: null,
          position: 0,
          queue: [],
          queueIndex: -1,
          shuffle: isShuffle,
          repeat: repeatMode
        });
      }
    }
  }, [isListenerMode, currentTrack, queue, queueIndex, currentTime, isShuffle, repeatMode]);

  const jumpToQueue = useCallback((index: number, song?: Song) => {
    if (isListenerMode) { sendRemote({ action: 'JUMP', index, itemId: queue[index]?.id }); return; }
    if (queue[index]) {
      setQueueIndex(index);
      const item = queue[index].song;
      loadAndPlayTrack(song && song.id === item.id ? { ...item, ...song } : item);
    }
  }, [isListenerMode, queue, loadAndPlayTrack]);

  const reorderQueue = useCallback((startIndex: number, endIndex: number) => {
    if (isListenerMode) return;
    setQueue(prev => {
      const result = Array.from(prev);
      const [removed] = result.splice(startIndex, 1);
      result.splice(endIndex, 0, removed);
      if (broadcastCallbackRef.current) {
        broadcastCallbackRef.current({
          type: 'QUEUE_CHANGE',
          track: currentTrack,
          position: currentTime,
          queue: result,
          queueIndex,
          shuffle: isShuffle,
          repeat: repeatMode
        });
      }
      return result;
    });
  }, [isListenerMode, currentTrack, currentTime, queueIndex, isShuffle, repeatMode]);

  // Sync MediaSession API
  useEffect(() => {
    if ('mediaSession' in navigator && currentTrack) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artistName,
        album: currentTrack.albumName || 'OG MUSIC',
        artwork: [
          { src: currentTrack.coverUrl || '', sizes: '512x512', type: 'image/jpeg' }
        ]
      });
      // Explicit play/pause (toggling broke after the OS paused audio, e.g. during a call)
      const ms = navigator.mediaSession;
      const safe = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        try { ms.setActionHandler(action, handler); } catch { /* unsupported action */ }
      };
      if (isListenerMode) {
        // In a listen-together room, earbuds / lock-screen buttons only affect this phone's own sound,
        // never the whole room (a Bluetooth disconnect must not pause everyone)
        const local = (playIt: boolean) => {
          if (currentTrackRef.current?.sourceType === 'youtube') {
            if (playIt) ytPlayerRef.current?.playVideo(); else ytPlayerRef.current?.pauseVideo();
          } else if (playIt) {
            audioEngine.audio.play().catch(() => {});
          } else {
            audioEngine.audio.pause();
          }
        };
        safe('play', () => local(true));
        safe('pause', () => local(false));
        safe('previoustrack', null);
        safe('nexttrack', null);
        safe('seekto', null);
      } else {
        safe('play', () => { if (!isPlayingRef.current) togglePlay(); });
        safe('pause', () => { if (isPlayingRef.current) togglePlay(); });
        safe('previoustrack', () => previous());
        safe('nexttrack', () => next());
        safe('seekto', (d) => { if (typeof d.seekTime === 'number') seek(d.seekTime); });
      }
      return () => {
        (['play', 'pause', 'previoustrack', 'nexttrack', 'seekto'] as MediaSessionAction[]).forEach(a => safe(a, null));
      };
    }
  }, [currentTrack, togglePlay, previous, next, seek, isListenerMode]);

  useEffect(() => {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : (currentTrack ? 'paused' : 'none');
    }
  }, [isPlaying, currentTrack]);

  const getExactTime = useCallback(async (): Promise<number> => {
    const track = currentTrackRef.current;
    if (track?.sourceType === 'youtube' && ytPlayerRef.current) {
      try {
        const t = await ytPlayerRef.current.getCurrentTime();
        if (typeof t === 'number' && !isNaN(t)) return t;
      } catch {}
    }
    return audioEngine.audio.currentTime || 0;
  }, []);

  const remotePlayTrack = useCallback((
    song: Song,
    startAt: number,
    shouldPlay: boolean,
    remoteQueue?: QueueItem[],
    remoteQueueIndex?: number
  ) => {
    if (remoteQueue && remoteQueue.length > 0) {
      setQueue(remoteQueue);
      setQueueIndex(typeof remoteQueueIndex === 'number' ? remoteQueueIndex : 0);
    } else {
      setQueue([{ id: `${Date.now()}`, song }]);
      setQueueIndex(0);
    }
    loadAndPlayTrack(song, startAt, shouldPlay, true);
  }, [loadAndPlayTrack]);

  const remoteSyncQueue = useCallback((remoteQueue: QueueItem[], remoteQueueIndex: number) => {
    if (remoteQueue && remoteQueue.length > 0) {
      setQueue(remoteQueue);
      setQueueIndex(remoteQueueIndex >= 0 ? remoteQueueIndex : 0);
    }
  }, []);

  const remoteSeek = useCallback((position: number) => {
    const t = Math.max(0, position);
    if (currentTrackRef.current?.sourceType === 'youtube') {
      ytPlayerRef.current?.seekTo(t, true);
    } else {
      try { audioEngine.audio.currentTime = t; } catch {}
    }
    setCurrentTime(t);
  }, []);

  const remoteResume = useCallback((position?: number) => {
    if (typeof position === 'number') remoteSeek(position);
    if (currentTrackRef.current?.sourceType === 'youtube') {
      ytPlayerRef.current?.playVideo();
    } else {
      audioEngine.audio.play().catch((e) => {
        if (e?.name === 'NotAllowedError') setIsAudioUnlocked(false);
      });
    }
  }, [remoteSeek]);

  const remotePause = useCallback((position?: number) => {
    // Seek first, then pause: pausing before a seek leaves YouTube reporting "buffering"
    if (typeof position === 'number') remoteSeek(position);
    if (currentTrackRef.current?.sourceType === 'youtube') {
      ytPlayerRef.current?.pauseVideo();
    } else {
      audioEngine.audio.pause();
    }
    setIsPlaying(false);
  }, [remoteSeek]);

  const unlockAudio = useCallback(async (): Promise<boolean> => {
    try {
      const ok = await audioEngine.initWebAudio();
      setWebAudioSupported(ok);

      const audio = audioEngine.audio;
      audio.muted = false;
      setIsAudioUnlocked(true);
      setError(null);

      if (currentTrack) {
        if (currentTrack.sourceType === 'youtube' && ytPlayerRef.current) {
          ytPlayerRef.current.playVideo();
        } else if (audio.src) {
          await audio.play();
        } else {
          loadAndPlayTrack(currentTrack);
        }
      }
      return true;
    } catch (e: any) {
      console.warn('Unlock audio fallback:', e);
      setIsAudioUnlocked(true);
      return false;
    }
  }, [currentTrack, loadAndPlayTrack]);

  return (
    <PlayerContext.Provider
      value={{
        currentTrack,
        currentContext,
        isPlaying,
        currentTime,
        duration,
        volume,
        isMuted,
        queue,
        queueIndex,
        isShuffle,
        repeatMode,
        loading,
        buffering,
        error,
        playbackVerifiedState,
        isAudioUnlocked,
        unlockAudio,
        play,
        playList,
        pause,
        togglePlay,
        next,
        previous,
        seek,
        setVolume,
        toggleMute,
        playbackRate,
        setPlaybackRate,
        eqGains,
        setEqGains,
        eqEnabled,
        setEqEnabled,
        preAmp,
        setPreAmp,
        loudnessEnabled,
        setLoudnessEnabled,
        webAudioSupported,
        isListenerMode,
        setIsListenerMode,
        isControlLocked,
        setRemoteControlSender,
        setOnPlaybackBroadcast,
        getExactTime,
        remotePlayTrack,
        remoteResume,
        remotePause,
        remoteSeek,
        remoteSyncQueue,
        addToQueue,
        playNext,
        removeFromQueue,
        clearQueue,
        reorderQueue,
        jumpToQueue,
        toggleShuffle,
        toggleRepeat,
      }}
    >
      {/* Background YouTube Audio Stream Engine */}
      <div style={{ position: 'fixed', bottom: 0, right: 0, width: '200px', height: '150px', opacity: 0.001, pointerEvents: 'none', zIndex: -1 }}>
        {/* videoId stays constant on purpose: react-youtube destroys and re-creates the whole
            player whenever it changes, and any call to the old player crashes the app
            ("Something went wrong"). Songs are loaded into this one player by loadYouTubeVideo. */}
        <YouTube
          videoId=""
          opts={{
            height: '200',
            width: '200',
            playerVars: {
              autoplay: 1,
              controls: 0,
              disablekb: 1,
              fs: 0,
              modestbranding: 1,
              playsinline: 1,
            },
          }}
          onReady={(e) => {
            ytPlayerRef.current = e.target;
            if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__ogYt = e.target;
            const pending = pendingYtLoadRef.current;
            if (pending) {
              window.setTimeout(() => loadYouTubeVideo(pending.videoId, pending.startAt), 0);
            }
            e.target.setVolume(volume * 100);
            if (isMuted) e.target.mute();
          }}
          onStateChange={(e) => {
            // 1=playing, 2=paused, 0=ended, 3=buffering
            if (e.data === 1) {
              if (autoplayCheckTimerRef.current) {
                window.clearTimeout(autoplayCheckTimerRef.current);
                autoplayCheckTimerRef.current = null;
              }
              setIsPlaying(true);
              setLoading(false);
              setBuffering(false);
              setPlaybackVerifiedState('PLAYING');
              setIsAudioUnlocked(true);
            } else if (e.data === 2) {
              setIsPlaying(false);
              setPlaybackVerifiedState('PAUSED');
            } else if (e.data === 0) {
              if (repeatMode === 'one') {
                e.target.seekTo(0);
                e.target.playVideo();
              } else if (!isListenerMode) {
                next();
              }
            } else if (e.data === 3) {
              setBuffering(true);
              setPlaybackVerifiedState('BUFFERING');
            }
          }}
          onError={async (e) => {
            // Ignore error 2 (invalid parameters) if we just loaded an empty ID on startup
            if (e.data === 2) return;
            const track = currentTrackRef.current;
            // 100 = removed/private, 101/150 = owner disabled embedding, 5 = HTML5 player error.
            // Try the next best full-length candidate instead of falling back to a 30s preview.
            if (track && track.youtubeId && [5, 100, 101, 150].includes(Number(e.data))) {
              const failedId = track.youtubeId;
              const requestId = loadRequestIdRef.current;
              try {
                const nextId = await fullTrackResolver.resolveNextCandidate(track, failedId);
                if (requestId === loadRequestIdRef.current && nextId && nextId !== failedId) {
                  const fixed: Song = { ...track, youtubeId: nextId, sourceType: 'youtube' };
                  setCurrentTrack(fixed);
                  loadYouTubeVideo(nextId, 0);
                  if (!isListenerMode && broadcastCallbackRef.current) {
                    broadcastCallbackRef.current({
                      type: 'TRACK_CHANGE', track: fixed, position: 0, queue, queueIndex,
                      shuffle: isShuffle, repeat: repeatMode,
                    });
                  }
                  return;
                }
              } catch {}
            }
            if (currentTrack?.audioUrl) {
              console.warn('YouTube stream fallback to direct audio for track:', currentTrack.title);
              playDirectAudio(currentTrack);
            } else {
              setError('Playback unavailable');
              setPlaybackVerifiedState('FAILED');
            }
          }}
        />
      </div>
      {children}
    </PlayerContext.Provider>
  );
};

export const usePlayer = () => {
  const context = useContext(PlayerContext);
  if (context === undefined) {
    throw new Error('usePlayer must be used within a PlayerProvider');
  }
  return context;
};
