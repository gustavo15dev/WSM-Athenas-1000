import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, 
  Repeat, Plus, Trash2, Disc, Volume1, RefreshCw, ChevronRight, LogOut
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export interface Track {
  id: string;
  title: string;
  artist?: string;
  youtubeId: string;
  url: string;
}

export function extractYoutubeId(url: string): string | null {
  if (!url) return null;
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
  const match = url.match(regExp);
  return (match && match[2].length === 11) ? match[2] : null;
}

const DEFAULT_TRACKS: Track[] = [
  {
    id: 'track-default-1',
    title: 'Ruído Marrom',
    youtubeId: 'P618lZBDDac',
    url: 'https://youtu.be/P618lZBDDac?si=sbKfpc2GGxDTjrsh'
  },
  {
    id: 'track-default-2',
    title: 'Foco e Estudo',
    youtubeId: 'YEkfvd1AnJ8',
    url: 'https://youtu.be/YEkfvd1AnJ8?si=MxBmAKg3af2Cu34P'
  },
  {
    id: 'track-default-3',
    title: 'Relaxar',
    youtubeId: 'mIQKHDabxOU',
    url: 'https://youtu.be/mIQKHDabxOU?si=2FxpnKo6Q4Lnb39e'
  },
  {
    id: 'track-default-4',
    title: 'Chopin',
    youtubeId: 'BkJVuHj3qJQ',
    url: 'https://youtu.be/BkJVuHj3qJQ?si=hYfn_Rjo1ZCZyOgs'
  },
  {
    id: 'track-default-5',
    title: 'Mozart',
    youtubeId: 'URQUrkEhluM',
    url: 'https://youtu.be/URQUrkEhluM?si=dHFg_yG2U0T46U7v'
  }
];

interface StudyMusicPlayerProps {
  isOpen: boolean;
  onClose: () => void;
}

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export default function StudyMusicPlayer({ isOpen, onClose }: StudyMusicPlayerProps) {
  const [hasActivated, setHasActivated] = useState<boolean>(false);
  const [tracks, setTracks] = useState<Track[]>(() => {
    const saved = localStorage.getItem('athenas_study_music_tracks');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        // Force replace if the first track is from the old list
        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].youtubeId === 'XTBtwgHq9fw') {
           return DEFAULT_TRACKS;
        }
        if (Array.isArray(parsed) && parsed.length >= 4) {
          return parsed;
        }
      } catch (e) {
        console.warn('Error parsing saved music tracks:', e);
      }
    }
    return DEFAULT_TRACKS;
  });

  const [currentTrackIndex, setCurrentTrackIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [volume, setVolume] = useState<number>(80);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [loopCurrent, setLoopCurrent] = useState<boolean>(true);

  // Activate player only when opened
  useEffect(() => {
    if (isOpen) {
      setHasActivated(true);
    }
  }, [isOpen]);

  // New track form state
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState<string>('');
  const [newUrl, setNewUrl] = useState<string>('');
  const [addError, setAddError] = useState<string>('');

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const playerRef = useRef<any>(null);
  const [playerReady, setPlayerReady] = useState<boolean>(false);

  const activeTrack = tracks[currentTrackIndex] || tracks[0] || DEFAULT_TRACKS[0];

  // Reset/sync tracks if localStorage has old single track format or old list
  useEffect(() => {
    if (tracks.length < 4 || tracks.some(t => t.youtubeId === 'XTBtwgHq9fw' || t.youtubeId === 'D0KMxRMfwxE')) {
      setTracks(DEFAULT_TRACKS);
    }
  }, []);

  // Persist tracks
  useEffect(() => {
    localStorage.setItem('athenas_study_music_tracks', JSON.stringify(tracks));
  }, [tracks]);

  // Broadcast mini-player active state for responsive layout adjustment (e.g. chat input spacing)
  useEffect(() => {
    const isMiniPlayerActive = !isOpen && isPlaying;
    if (typeof window !== 'undefined') {
      (window as any).__athenas_music_mini_player_active = isMiniPlayerActive;
      window.dispatchEvent(new CustomEvent('study-music-mini-player-active', { 
        detail: { active: isMiniPlayerActive } 
      }));
      document.body.classList.toggle('study-music-mini-player-active', isMiniPlayerActive);
    }
  }, [isOpen, isPlaying]);

  // Track sidebar music slot for embedding the mini-player in sidebar
  const [sidebarSlot, setSidebarSlot] = useState<HTMLElement | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);

  useEffect(() => {
    const updateSlot = () => {
      const el = document.getElementById('sidebar-music-slot');
      setSidebarSlot(el);
      if (el) {
        const aside = el.closest('aside#dashboard-sidebar');
        const isCollapsed = el.getAttribute('data-collapsed') === 'true' || (aside && aside.getAttribute('data-collapsed') === 'true');
        setIsSidebarCollapsed(Boolean(isCollapsed));
      }
    };

    updateSlot();
    const interval = setInterval(updateSlot, 600);
    return () => clearInterval(interval);
  }, []);

  // Load YouTube IFrame API script ONLY when activated
  useEffect(() => {
    if (!hasActivated) return;
    if (!window.YT) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      const firstScriptTag = document.getElementsByTagName('script')[0];
      firstScriptTag.parentNode?.insertBefore(tag, firstScriptTag);
    }
  }, [hasActivated]);

  // Provide a latest state ref to avoid stale closures in YouTube callbacks
  const handleNextTrackRef = useRef(() => {});

  useEffect(() => {
    handleNextTrackRef.current = () => {
      setCurrentTrackIndex((prev) => (prev + 1) % tracks.length);
    };
  }, [tracks.length]);

  const latestState = useRef({ loopCurrent, handleNextTrack: () => handleNextTrackRef.current() });
  useEffect(() => {
    latestState.current = { loopCurrent, handleNextTrack: () => handleNextTrackRef.current() };
  }, [loopCurrent]);

  // Initialize or re-init YT player
  useEffect(() => {
    if (!hasActivated || !activeTrack) return;

    let isMounted = true;

    const initPlayer = () => {
      if (window.YT && window.YT.Player && iframeRef.current && !playerRef.current) {
        try {
          playerRef.current = new window.YT.Player(iframeRef.current, {
            width: '0',
            height: '0',
            videoId: activeTrack.youtubeId,
            playerVars: {
              autoplay: 0,
              controls: 0,
              disablekb: 1,
              fs: 0,
              rel: 0,
              modestbranding: 1,
              iv_load_policy: 3,
              playsinline: 1
            },
            events: {
              onReady: (event: any) => {
                if (!isMounted) return;
                setPlayerReady(true);
                event.target.setVolume(isMuted ? 0 : volume);
              },
              onStateChange: (event: any) => {
                if (!isMounted) return;
                // YT.PlayerState.ENDED === 0
                if (event.data === 0) {
                  if (latestState.current.loopCurrent) {
                    // Loop same song automatically
                    event.target.seekTo(0);
                    event.target.playVideo();
                  } else {
                    // Play next track
                    latestState.current.handleNextTrack();
                  }
                } else if (event.data === 1) { // PLAYING
                  setIsPlaying(true);
                } else if (event.data === 2) { // PAUSED
                  setIsPlaying(false);
                }
              }
            }
          });
        } catch (err) {
          console.warn('Error setting up YT player:', err);
        }
      }
    };

    if (window.YT && window.YT.Player) {
      initPlayer();
    } else {
      window.onYouTubeIframeAPIReady = () => {
        initPlayer();
      };
      // Fallback polling
      const interval = setInterval(() => {
        if (window.YT && window.YT.Player) {
          clearInterval(interval);
          initPlayer();
        }
      }, 500);
      return () => clearInterval(interval);
    }

    return () => {
      isMounted = false;
      if (playerRef.current && typeof playerRef.current.destroy === 'function') {
        playerRef.current.destroy();
        playerRef.current = null;
        setPlayerReady(false);
      }
    };
  }, [hasActivated]);

  // Watch for track change and load new video without recreating player
  useEffect(() => {
    if (playerReady && playerRef.current) {
      if (isPlaying && typeof playerRef.current.loadVideoById === 'function') {
        playerRef.current.loadVideoById(activeTrack.youtubeId);
        playerRef.current.playVideo();
      } else if (typeof playerRef.current.cueVideoById === 'function') {
        playerRef.current.cueVideoById(activeTrack.youtubeId);
      }
    }
  }, [activeTrack.youtubeId, playerReady]);

  // Stop completely and cleanup
  const handleStopAndClose = () => {
    if (playerRef.current && typeof playerRef.current.stopVideo === 'function') {
      try {
        playerRef.current.stopVideo();
      } catch (e) {
        console.warn('Error stopping video:', e);
      }
    }
    setIsPlaying(false);
    setHasActivated(false);
    onClose();
  };

  // If the user closed the modal and music is not playing, cleanup completely
  useEffect(() => {
    if (!isOpen && !isPlaying && hasActivated) {
      setHasActivated(false);
    }
  }, [isOpen, isPlaying, hasActivated]);

  if (!hasActivated && !isOpen) {
    return null;
  }

  // Handle Play/Pause
  const togglePlay = () => {
    if (playerRef.current && typeof playerRef.current.playVideo === 'function') {
      if (isPlaying) {
        playerRef.current.pauseVideo();
        setIsPlaying(false);
      } else {
        playerRef.current.playVideo();
        setIsPlaying(true);
      }
    } else {
      setIsPlaying(!isPlaying);
    }
  };

  // Handle Volume Change
  const handleVolumeChange = (newVol: number) => {
    setVolume(newVol);
    if (newVol > 0 && isMuted) setIsMuted(false);
    if (playerRef.current && typeof playerRef.current.setVolume === 'function') {
      playerRef.current.setVolume(isMuted ? 0 : newVol);
    }
  };

  const toggleMute = () => {
    const nextMute = !isMuted;
    setIsMuted(nextMute);
    if (playerRef.current && typeof playerRef.current.setVolume === 'function') {
      playerRef.current.setVolume(nextMute ? 0 : volume);
    }
  };

  const handleNextTrack = () => {
    setCurrentTrackIndex((prev) => (prev + 1) % tracks.length);
  };

  const handlePrevTrack = () => {
    setCurrentTrackIndex((prev) => (prev - 1 + tracks.length) % tracks.length);
  };

  const handleAddTrack = (e: React.FormEvent) => {
    e.preventDefault();
    setAddError('');

    if (!newUrl.trim()) {
      setAddError('Por favor insira o link do vídeo do YouTube.');
      return;
    }

    const ytId = extractYoutubeId(newUrl.trim());
    if (!ytId) {
      setAddError('Link do YouTube inválido. Exemplo: https://youtu.be/XTBtwgHq9fw');
      return;
    }

    const title = newTitle.trim() || `Música do YouTube (${ytId})`;
    const newTrackObj: Track = {
      id: `track-${Date.now()}`,
      title,
      artist: 'YouTube Audio',
      youtubeId: ytId,
      url: newUrl.trim()
    };

    setTracks(prev => [...prev, newTrackObj]);
    setCurrentTrackIndex(tracks.length); // Switch to added track
    setNewTitle('');
    setNewUrl('');
    setShowAddModal(false);
  };

  const handleDeleteTrack = (idToDelete: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (tracks.length <= 1) {
      alert('Você precisa manter pelo menos uma música na playlist.');
      return;
    }

    const newTracks = tracks.filter(t => t.id !== idToDelete);
    setTracks(newTracks);
    if (currentTrackIndex >= newTracks.length) {
      setCurrentTrackIndex(0);
    }
  };

  // Instead of returning null and destroying the player, we just hide the UI
  // The iframe must ALWAYS stay in the DOM to keep the music playing in the background.

  return (
    <>
      {/* HIDDEN YOUTUBE IFRAME - AUDIO ONLY (MOUNTED ONLY WHEN ACTIVATED) */}
      <div 
        id="athenas-youtube-audio-container"
        style={{
          position: 'fixed',
          top: '-9999px',
          left: '-9999px',
          width: '0px',
          height: '0px',
          maxWidth: '0px',
          maxHeight: '0px',
          padding: 0,
          margin: 0,
          border: 'none',
          opacity: 0,
          pointerEvents: 'none',
          visibility: 'hidden',
          zIndex: -9999,
          overflow: 'hidden',
          clip: 'rect(0 0 0 0)',
          clipPath: 'inset(100%)'
        }}
        aria-hidden="true"
        tabIndex={-1}
      >
        <iframe
          ref={iframeRef}
          id="athenas-youtube-audio-player"
          width="0"
          height="0"
          style={{
            width: '0px',
            height: '0px',
            position: 'absolute',
            top: '-9999px',
            left: '-9999px',
            opacity: 0,
            pointerEvents: 'none',
            border: 'none'
          }}
          src={`https://www.youtube.com/embed/${activeTrack.youtubeId}?enablejsapi=1&autoplay=0&controls=0&disablekb=1&fs=0&rel=0&modestbranding=1&iv_load_policy=3&playsinline=1&loop=1&playlist=${activeTrack.youtubeId}&origin=${encodeURIComponent(typeof window !== 'undefined' ? window.location.origin : '')}`}
          title="Athenas YouTube Audio Player"
          allow="autoplay; encrypted-media"
          tabIndex={-1}
          aria-hidden="true"
        />
      </div>

      {/* SIDEBAR EMBEDDED MINI-PLAYER OR MOBILE PILL */}
      {!isOpen && isPlaying && (
        sidebarSlot ? (
          createPortal(
            !isSidebarCollapsed ? (
              <div 
                id="study-music-mini-player"
                className="w-full bg-[#1c1c1e]/95 border border-white/[0.1] hover:border-[rgba(52,211,153,0.35)] rounded-2xl p-2.5 shadow-lg backdrop-blur-md flex items-center justify-between gap-2 text-white animate-fadeIn transition-all group"
              >
                <div 
                  onClick={() => window.dispatchEvent(new CustomEvent('open-study-music-player'))}
                  className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer"
                  title="Clique para abrir reprodutor completo de música"
                >
                  <div 
                    className="w-8 h-8 rounded-[10px] bg-[rgba(52,211,153,0.14)] border border-[rgba(52,211,153,0.28)] text-[#34d399] flex items-center justify-center shrink-0 animate-spin group-hover:scale-105 transition-transform" 
                    style={{ animationDuration: '6s' }}
                  >
                    <Disc className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11.5px] font-semibold text-white truncate group-hover:text-[#34d399] transition-colors leading-tight">
                      {activeTrack.title}
                    </p>
                    <p className="text-[10px] text-[#34d399] flex items-center gap-1 mt-0.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#34d399] animate-pulse inline-block shrink-0" />
                      <span className="truncate">Em 2º plano</span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button 
                    type="button"
                    onClick={togglePlay} 
                    className="p-1.5 bg-white/[0.07] hover:bg-white/[0.14] text-white rounded-lg cursor-pointer transition-colors"
                    title={isPlaying ? "Pausar áudio" : "Continuar áudio"}
                  >
                    {isPlaying ? <Pause className="w-3 h-3 text-[#34d399]" /> : <Play className="w-3 h-3 text-[#34d399]" />}
                  </button>
                  <button 
                    type="button"
                    onClick={handleStopAndClose} 
                    className="p-1.5 hover:bg-white/[0.09] text-[rgba(235,235,245,0.55)] hover:text-[#ff453a] rounded-lg cursor-pointer transition-colors" 
                    title="Desligar e fechar música"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ) : (
              <div 
                id="study-music-mini-player"
                className="w-full max-w-[44px] mx-auto bg-[#1c1c1e]/95 border border-white/[0.1] rounded-xl p-1.5 shadow-md flex flex-col items-center gap-1 text-white"
              >
                <button 
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent('open-study-music-player'))}
                  className="w-7 h-7 rounded-lg bg-[rgba(52,211,153,0.14)] border border-[rgba(52,211,153,0.28)] text-[#34d399] flex items-center justify-center shrink-0 cursor-pointer animate-spin" 
                  style={{ animationDuration: '6s' }}
                  title={`Música: ${activeTrack.title}`}
                >
                  <Disc className="w-3.5 h-3.5" />
                </button>
                <div className="flex items-center justify-center gap-0.5">
                  <button 
                    type="button"
                    onClick={togglePlay} 
                    className="p-1 bg-white/[0.08] hover:bg-white/[0.14] text-white rounded-md cursor-pointer"
                    title={isPlaying ? "Pausar áudio" : "Tocar áudio"}
                  >
                    {isPlaying ? <Pause className="w-2.5 h-2.5 text-[#34d399]" /> : <Play className="w-2.5 h-2.5 text-[#34d399]" />}
                  </button>
                  <button 
                    type="button"
                    onClick={handleStopAndClose} 
                    className="p-1 hover:bg-white/[0.08] text-[rgba(235,235,245,0.55)] hover:text-[#ff453a] rounded-md cursor-pointer" 
                    title="Fechar música"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ),
            sidebarSlot
          )
        ) : (
          /* Fallback for mobile view when sidebar is hidden */
          <div 
            id="study-music-mini-player"
            className="fixed bottom-16 right-3 md:hidden z-40 bg-[#1c1c1e]/95 border border-white/[0.1] rounded-2xl p-2.5 shadow-2xl backdrop-blur-md flex items-center gap-2.5 text-white animate-fadeIn pointer-events-auto"
          >
            <div 
              onClick={() => window.dispatchEvent(new CustomEvent('open-study-music-player'))}
              className="w-7 h-7 rounded-[10px] bg-[rgba(52,211,153,0.16)] text-[#34d399] flex items-center justify-center animate-spin cursor-pointer" 
              style={{ animationDuration: '6s' }}
            >
              <Disc className="w-3.5 h-3.5" />
            </div>
            <div 
              className="max-w-[120px] truncate cursor-pointer"
              onClick={() => window.dispatchEvent(new CustomEvent('open-study-music-player'))}
            >
              <p className="text-[11px] font-semibold text-white truncate">{activeTrack.title}</p>
              <p className="text-[9.5px] text-[#34d399]">2º plano</p>
            </div>
            <div className="flex items-center gap-1">
              <button 
                type="button"
                onClick={togglePlay} 
                className="p-1 bg-white/[0.08] hover:bg-white/[0.14] text-white rounded-lg cursor-pointer"
                title="Pausar áudio"
              >
                {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              </button>
              <button 
                type="button"
                onClick={handleStopAndClose} 
                className="p-1 hover:bg-white/[0.08] text-[rgba(235,235,245,0.55)] hover:text-[#ff453a] rounded-lg cursor-pointer" 
                title="Fechar"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        )
      )}

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.985 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 bg-black text-white font-sans overflow-y-auto"
          >
            <div className="max-w-[720px] mx-auto w-full px-5 sm:px-7 py-8 sm:py-10 pb-16">
              {/* Page Head */}
              <header className="mb-[22px] px-0.5 flex items-start justify-between gap-4">
                <div>
                  <h1 className="text-[28px] font-bold tracking-[-0.025em] leading-[1.15] text-white">
                    Música Ambiente
                  </h1>
                  <p className="text-[14px] text-[rgba(235,235,245,0.6)] mt-1">
                    Trilha Sonora para Estudos — Apenas Áudio
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar player"
                  className="w-9 h-9 rounded-full bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] flex items-center justify-center text-[rgba(235,235,245,0.75)] hover:text-white transition-colors shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </header>

              {/* Floating Glass Player Card (Apple Music style) */}
              <section
                aria-label="Player"
                className="rounded-[26px] bg-[rgba(30,32,31,0.72)] backdrop-blur-[28px] border border-white/[0.1] p-5 sm:p-[22px] shadow-[0_18px_44px_rgba(0,0,0,0.5)]"
              >
                <div className="flex items-center gap-[18px]">
                  <div
                    aria-hidden="true"
                    className="w-[84px] h-[84px] sm:w-[104px] sm:h-[104px] rounded-[15px] sm:rounded-[18px] shrink-0 bg-gradient-to-br from-[#173d2e] via-[#0e2a20] to-[#0a1f17] border border-[rgba(52,211,153,0.22)] flex items-center justify-center gap-[4px]"
                  >
                    {[
                      { h: 'h-[18px]', o: 'opacity-45', delay: '0ms' },
                      { h: 'h-[34px]', o: 'opacity-70', delay: '120ms' },
                      { h: 'h-[52px]', o: 'opacity-95', delay: '240ms' },
                      { h: 'h-[38px]', o: 'opacity-75', delay: '160ms' },
                      { h: 'h-[22px]', o: 'opacity-50', delay: '80ms' },
                    ].map((bar, i) => (
                      <span
                        key={i}
                        style={{ animationDelay: bar.delay }}
                        className={`w-[4px] rounded-full bg-[#34d399] ${bar.h} ${bar.o} transition-all ${
                          isPlaying ? 'animate-pulse' : ''
                        }`}
                      />
                    ))}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="text-[11.5px] font-semibold text-[#34d399] tracking-[0.04em] uppercase">
                      Faixa atual
                    </div>
                    <h2 className="text-[18px] sm:text-[20px] font-semibold tracking-[-0.015em] text-white truncate mt-0.5">
                      {activeTrack.title}
                    </h2>
                    <div className="text-[14px] text-[rgba(235,235,245,0.6)] truncate">
                      {activeTrack.artist || 'Trilha Sonora para Estudos'}
                    </div>
                    <span className="inline-flex items-center gap-1.5 mt-2.5 text-[12.5px] font-medium text-[rgba(235,235,245,0.6)] bg-white/[0.06] border border-white/[0.08] px-2.5 py-1 rounded-full">
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isPlaying
                            ? 'bg-[#34d399] animate-pulse'
                            : 'bg-[rgba(235,235,245,0.32)]'
                        }`}
                      />
                      <b className="text-white font-semibold">
                        {isPlaying ? 'Tocando' : 'Pausado'}
                      </b>
                      <span>· {loopCurrent ? 'Loop ativo' : 'Sequência'}</span>
                    </span>
                  </div>
                </div>

                {/* Controls */}
                <div className="flex items-center justify-center gap-3.5 mt-[22px]">
                  <button
                    type="button"
                    onClick={() => setLoopCurrent(!loopCurrent)}
                    aria-label={loopCurrent ? 'Loop ativo' : 'Loop desligado'}
                    aria-pressed={loopCurrent}
                    className={`w-[40px] h-[40px] rounded-full flex items-center justify-center border transition-all cursor-pointer active:scale-95 ${
                      loopCurrent
                        ? 'text-[#34d399] bg-[rgba(52,211,153,0.14)] border-[rgba(52,211,153,0.3)]'
                        : 'text-[rgba(235,235,245,0.6)] bg-white/[0.07] border-white/[0.1] hover:bg-white/[0.12]'
                    }`}
                  >
                    <Repeat className="w-[17px] h-[17px]" />
                  </button>

                  <button
                    type="button"
                    onClick={handlePrevTrack}
                    aria-label="Faixa anterior"
                    className="w-[46px] h-[46px] rounded-full flex items-center justify-center bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-white transition-all cursor-pointer active:scale-95"
                  >
                    <SkipBack className="w-[19px] h-[19px] fill-current" />
                  </button>

                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={isPlaying ? 'Pausar' : 'Tocar'}
                    className="w-[60px] h-[60px] rounded-full flex items-center justify-center bg-[#34d399] hover:brightness-105 text-[#04150d] shadow-[0_8px_24px_rgba(52,211,153,0.32)] transition-all cursor-pointer active:scale-95"
                  >
                    {isPlaying ? (
                      <Pause className="w-[24px] h-[24px] fill-current" />
                    ) : (
                      <Play className="w-[24px] h-[24px] fill-current ml-0.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleNextTrack}
                    aria-label="Próxima faixa"
                    className="w-[46px] h-[46px] rounded-full flex items-center justify-center bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-white transition-all cursor-pointer active:scale-95"
                  >
                    <SkipForward className="w-[19px] h-[19px] fill-current" />
                  </button>

                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={isMuted ? 'Ativar som' : 'Silenciar'}
                    className={`w-[40px] h-[40px] rounded-full flex items-center justify-center border transition-all cursor-pointer active:scale-95 ${
                      isMuted || volume === 0
                        ? 'text-[#ff453a] bg-[rgba(255,69,58,0.14)] border-[rgba(255,69,58,0.3)]'
                        : 'text-[rgba(235,235,245,0.6)] bg-white/[0.07] border-white/[0.1] hover:bg-white/[0.12]'
                    }`}
                  >
                    {isMuted || volume === 0 ? (
                      <VolumeX className="w-[17px] h-[17px]" />
                    ) : (
                      <Volume2 className="w-[17px] h-[17px]" />
                    )}
                  </button>
                </div>

                {/* Volume Slider */}
                <div className="flex items-center gap-3 mt-[22px] px-0.5">
                  <Volume1 className="w-[17px] h-[17px] text-[rgba(235,235,245,0.38)] shrink-0" />
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={isMuted ? 0 : volume}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    aria-label="Volume"
                    style={{
                      background: `linear-gradient(to right, rgba(255,255,255,0.85) ${
                        isMuted ? 0 : volume
                      }%, rgba(255,255,255,0.18) ${isMuted ? 0 : volume}%)`,
                    }}
                    className="flex-1 h-[5px] rounded-full appearance-none cursor-pointer accent-white"
                  />
                  <Volume2 className="w-[17px] h-[17px] text-[rgba(235,235,245,0.38)] shrink-0" />
                </div>
              </section>

              {/* Tracks List (iOS grouped list) */}
              <h2 className="mt-[30px] mb-2.5 px-0.5 text-[13px] font-semibold text-[rgba(235,235,245,0.6)] uppercase tracking-[0.05em]">
                Trilhas
              </h2>
              <div className="bg-[#1c1c1e] rounded-[20px] overflow-hidden" role="list">
                {tracks.map((track, idx) => {
                  const isSelected = idx === currentTrackIndex;
                  const stateLabel = isSelected
                    ? isPlaying
                      ? loopCurrent
                        ? 'Tocando agora · Loop ativo'
                        : 'Tocando agora'
                      : loopCurrent
                        ? 'Pausado · Loop ativo'
                        : 'Pausado'
                    : track.artist || 'Áudio ambiente';

                  return (
                    <div
                      key={track.id}
                      role="listitem"
                      onClick={() => {
                        if (isSelected) {
                          togglePlay();
                        } else {
                          setCurrentTrackIndex(idx);
                          setIsPlaying(true);
                        }
                      }}
                      className="w-full relative flex items-center gap-3.5 px-4 py-3 cursor-pointer hover:bg-white/[0.035] active:bg-white/[0.06] transition-colors before:content-[''] before:absolute before:top-0 before:left-[70px] before:right-0 before:h-px before:bg-white/[0.08] first:before:hidden"
                    >
                      <span
                        aria-hidden="true"
                        className={`w-[42px] h-[42px] rounded-[11px] shrink-0 flex items-center justify-center gap-[2.5px] border ${
                          isSelected
                            ? 'bg-[rgba(52,211,153,0.14)] border-[rgba(52,211,153,0.3)]'
                            : 'bg-[#242426] border-white/[0.08]'
                        }`}
                      >
                        <i
                          className={`w-[3px] h-[9px] rounded-full ${
                            isSelected ? 'bg-[#34d399]' : 'bg-[rgba(235,235,245,0.32)]'
                          } ${isSelected && isPlaying ? 'animate-pulse' : ''}`}
                        />
                        <i
                          className={`w-[3px] h-[16px] rounded-full ${
                            isSelected ? 'bg-[#34d399]' : 'bg-[rgba(235,235,245,0.32)]'
                          } ${isSelected && isPlaying ? 'animate-pulse' : ''}`}
                        />
                        <i
                          className={`w-[3px] h-[11px] rounded-full ${
                            isSelected ? 'bg-[#34d399]' : 'bg-[rgba(235,235,245,0.32)]'
                          } ${isSelected && isPlaying ? 'animate-pulse' : ''}`}
                        />
                      </span>

                      <div className="flex-1 min-w-0">
                        <div
                          className={`text-[15.5px] font-medium truncate ${
                            isSelected ? 'text-[#34d399]' : 'text-white'
                          }`}
                        >
                          {track.title}
                        </div>
                        <div className="text-[13px] text-[rgba(235,235,245,0.6)] truncate mt-0.5">
                          {stateLabel}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isSelected) {
                              togglePlay();
                            } else {
                              setCurrentTrackIndex(idx);
                              setIsPlaying(true);
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 text-[13px] font-semibold px-3 sm:px-3.5 py-[7px] rounded-full transition-colors cursor-pointer ${
                            isSelected && isPlaying
                              ? 'bg-[#34d399] text-[#04150d]'
                              : 'bg-[rgba(52,211,153,0.14)] text-[#34d399] hover:bg-[rgba(52,211,153,0.22)]'
                          }`}
                        >
                          {isSelected && isPlaying ? (
                            <>
                              <Pause className="w-[11px] h-[11px] fill-current" />
                              <span>Pausar</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-[11px] h-[11px] fill-current" />
                              <span className="hidden sm:inline">Ouvir Áudio</span>
                              <span className="sm:hidden">Ouvir</span>
                            </>
                          )}
                        </button>

                        {tracks.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => handleDeleteTrack(track.id, e)}
                            title="Remover música"
                            className="p-2 text-[rgba(235,235,245,0.3)] hover:text-[#ff453a] hover:bg-[rgba(255,69,58,0.12)] rounded-full transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Actions List (iOS grouped list) */}
              <h2 className="mt-[30px] mb-2.5 px-0.5 text-[13px] font-semibold text-[rgba(235,235,245,0.6)] uppercase tracking-[0.05em]">
                Rádio
              </h2>
              <div className="bg-[#1c1c1e] rounded-[20px] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowAddModal(true)}
                  className="w-full relative flex items-center gap-[13px] px-4 py-[13px] text-[15.5px] text-white text-left hover:bg-white/[0.035] active:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <span className="w-[28px] h-[28px] rounded-[8px] bg-[rgba(52,211,153,0.14)] text-[#34d399] flex items-center justify-center shrink-0">
                    <Plus className="w-4 h-4 stroke-[2.2]" />
                  </span>
                  <span>Adicionar Música por Link</span>
                  <ChevronRight className="w-4 h-4 text-[rgba(235,235,245,0.32)] ml-auto shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTracks(DEFAULT_TRACKS);
                    setCurrentTrackIndex(0);
                    setIsPlaying(true);
                  }}
                  className="w-full relative flex items-center gap-[13px] px-4 py-[13px] text-[15.5px] text-white text-left hover:bg-white/[0.035] active:bg-white/[0.06] transition-colors cursor-pointer before:content-[''] before:absolute before:top-0 before:left-[57px] before:right-0 before:h-px before:bg-white/[0.08]"
                >
                  <span className="w-[28px] h-[28px] rounded-[8px] bg-white/[0.08] text-[rgba(235,235,245,0.7)] flex items-center justify-center shrink-0">
                    <RefreshCw className="w-4 h-4 stroke-[2]" />
                  </span>
                  <span>Restaurar Lista Padrão</span>
                  <ChevronRight className="w-4 h-4 text-[rgba(235,235,245,0.32)] ml-auto shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="w-full relative flex items-center gap-[13px] px-4 py-[13px] text-[15.5px] text-[#ff453a] text-left hover:bg-white/[0.035] active:bg-white/[0.06] transition-colors cursor-pointer before:content-[''] before:absolute before:top-0 before:left-[57px] before:right-0 before:h-px before:bg-white/[0.08]"
                >
                  <span className="w-[28px] h-[28px] rounded-[8px] bg-[rgba(255,69,58,0.13)] text-[#ff453a] flex items-center justify-center shrink-0">
                    <LogOut className="w-4 h-4 stroke-[2]" />
                  </span>
                  <span>Sair da Rádio</span>
                </button>
              </div>

              <p className="mt-[18px] text-[13px] text-[rgba(235,235,245,0.35)] text-center">
                Apenas áudio · Loop ativo enquanto você estuda
              </p>
            </div>

            {/* ADD MUSIC MODAL */}
            {showAddModal && (
              <div className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
                <motion.div
                  initial={{ scale: 0.96, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  className="bg-[#1c1c1e] border border-white/[0.1] rounded-[24px] p-6 max-w-md w-full space-y-4 text-left shadow-2xl"
                >
                  <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
                    <h3 className="text-[16px] font-semibold text-white flex items-center gap-2">
                      <span className="w-7 h-7 rounded-[8px] bg-[rgba(52,211,153,0.14)] text-[#34d399] flex items-center justify-center">
                        <Plus className="w-4 h-4" />
                      </span>
                      Adicionar Trilha do YouTube
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowAddModal(false)}
                      className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-[rgba(235,235,245,0.65)] hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <form onSubmit={handleAddTrack} className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-[13px] text-[rgba(235,235,245,0.8)] font-medium block">
                        Link do Vídeo do YouTube <span className="text-[#34d399]">*</span>
                      </label>
                      <input
                        type="text"
                        placeholder="Ex: https://youtu.be/MX-iaTDEyGI"
                        value={newUrl}
                        onChange={(e) => setNewUrl(e.target.value)}
                        className="w-full bg-[#242426] border border-white/[0.08] focus:border-[#34d399]/60 text-[14px] text-white placeholder:text-[rgba(235,235,245,0.35)] px-3.5 py-2.5 rounded-[14px] outline-none"
                        required
                      />
                      <p className="text-[12px] text-[rgba(235,235,245,0.45)]">
                        O áudio será tocado em segundo plano com repetição automática.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[13px] text-[rgba(235,235,245,0.8)] font-medium block">
                        Título da Música (Opcional)
                      </label>
                      <input
                        type="text"
                        placeholder="Ex: Lofi Instrumental - Estudo de Biologia"
                        value={newTitle}
                        onChange={(e) => setNewTitle(e.target.value)}
                        className="w-full bg-[#242426] border border-white/[0.08] focus:border-[#34d399]/60 text-[14px] text-white placeholder:text-[rgba(235,235,245,0.35)] px-3.5 py-2.5 rounded-[14px] outline-none"
                      />
                    </div>

                    {addError && (
                      <p className="text-[12.5px] text-[#ff6961] bg-[rgba(255,69,58,0.12)] border border-[rgba(255,69,58,0.25)] px-3 py-2.5 rounded-[12px]">
                        {addError}
                      </p>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowAddModal(false)}
                        className="h-[38px] px-4 bg-white/[0.07] hover:bg-white/[0.12] text-[rgba(235,235,245,0.85)] rounded-full text-[13.5px] font-medium transition-colors cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="h-[38px] px-5 bg-[#34d399] hover:brightness-105 text-[#04150d] rounded-full text-[13.5px] font-semibold transition-all cursor-pointer"
                      >
                        Salvar na Playlist
                      </button>
                    </div>
                  </form>
                </motion.div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
