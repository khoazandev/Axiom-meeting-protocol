'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Sparkles,
  Upload,
  Copy,
  Check,
  Volume2,
  ArrowRight,
  RotateCcw,
  Layers,
  Ban,
  FileText,
  User as UserIcon,
  Trash2,
  Loader2,
} from 'lucide-react';
import { LocalVideoTrack } from 'livekit-client';
import Logo from '@/components/Logo';
import { User } from '@/lib/api';
import {
  PRESET_BACKGROUNDS,
  applyBackgroundEffect,
  isBackgroundEffectSupported,
  readBackgroundImageFile,
  type BackgroundEffectStatus,
  type BackgroundOption,
} from '@/lib/backgroundEffects';

export type { BackgroundOption } from '@/lib/backgroundEffects';

interface MeetingPreJoinLobbyProps {
  meetingTitle: string;
  meetingId: string;
  meetingAgenda?: string | null;
  user: User | null;
  participantName: string;
  onParticipantNameChange?: (name: string) => void;
  selectedLanguage?: string;
  onLanguageChange?: (lang: string) => void;
  isJoining: boolean;
  onJoin: (settings: {
    micEnabled: boolean;
    camEnabled: boolean;
    language: string;
    background: BackgroundOption;
  }) => void;
  onExit: () => void;
}

export function MeetingPreJoinLobby({
  meetingTitle,
  meetingId,
  meetingAgenda,
  user,
  participantName,
  onParticipantNameChange,
  selectedLanguage = 'vi',
  isJoining,
  onJoin,
  onExit,
}: MeetingPreJoinLobbyProps) {
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [hasMediaPermission, setHasMediaPermission] = useState<boolean | null>(null);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  // Background / Visual Effects State
  const [selectedBg, setSelectedBg] = useState<BackgroundOption>(PRESET_BACKGROUNDS[0]);
  const [customBgUrl, setCustomBgUrl] = useState<string | null>(null);
  const [isEffectsOpen, setIsEffectsOpen] = useState(false);
  const [bgSupported, setBgSupported] = useState(true);
  const [bgStatus, setBgStatus] = useState<BackgroundEffectStatus>('idle');
  const [bgError, setBgError] = useState<string | null>(null);
  const revertingFromErrorRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Audio level visualizer state (0 to 100)
  const [audioLevel, setAudioLevel] = useState(0);

  // Live video preview wrapped with LiveKit LocalVideoTrack for real background processing
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lkVideoTrackRef = useRef<LocalVideoTrack | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);

  // Copy link status
  const [copied, setCopied] = useState(false);

  // Check browser support for background processor
  useEffect(() => {
    let mounted = true;
    isBackgroundEffectSupported().then((supported) => {
      if (mounted) setBgSupported(supported);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Initialize media devices
  useEffect(() => {
    let isMounted = true;

    async function initMedia() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
            facingMode: 'user',
          },
          audio: true,
        });

        if (!isMounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const mediaVideoTrack = stream.getVideoTracks()[0];
        if (mediaVideoTrack) {
          lkVideoTrackRef.current = new LocalVideoTrack(mediaVideoTrack, undefined, true);
        }
        setHasMediaPermission(true);

        // Setup AudioContext for live volume meter
        try {
          const AudioContextClass =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioContextClass) {
            const ctx = new AudioContextClass();
            audioContextRef.current = ctx;
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 64;
            analyser.smoothingTimeConstant = 0.5;
            source.connect(analyser);
            analyserRef.current = analyser;

            const dataArray = new Uint8Array(analyser.frequencyBinCount);
            const updateMeter = () => {
              if (!analyserRef.current || !streamRef.current) return;
              analyserRef.current.getByteFrequencyData(dataArray);
              let sum = 0;
              for (let i = 0; i < dataArray.length; i++) {
                sum += dataArray[i];
              }
              const avg = sum / dataArray.length;
              setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
              animFrameRef.current = requestAnimationFrame(updateMeter);
            };
            updateMeter();
          }
        } catch (e) {
          console.warn('AudioContext volume meter init notice:', e);
        }
      } catch (err: unknown) {
        console.warn('getUserMedia error in pre-join preview:', err);
        if (isMounted) {
          setHasMediaPermission(false);
          const errName = err instanceof Error ? err.name : '';
          setPermissionError(
            errName === 'NotAllowedError'
              ? 'Trình duyệt chưa được cấp quyền truy cập Camera/Microphone.'
              : 'Không thể kết nối thiết bị Camera/Microphone trên máy này.'
          );
        }
      }
    }

    initMedia();

    return () => {
      isMounted = false;
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
      }
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
      lkVideoTrackRef.current?.stopProcessor().catch(() => {});
      lkVideoTrackRef.current?.stop();
      lkVideoTrackRef.current = null;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  // Attach/detach processed LiveKit video track whenever camera preview mounts
  useEffect(() => {
    const videoEl = videoRef.current;
    const lkTrack = lkVideoTrackRef.current;
    if (camEnabled && hasMediaPermission && videoEl && lkTrack) {
      lkTrack.attach(videoEl);
      return () => {
        lkTrack.detach(videoEl);
      };
    }
  }, [camEnabled, hasMediaPermission]);

  // Apply real LiveKit BackgroundProcessor on lobby preview track
  useEffect(() => {
    const lkTrack = lkVideoTrackRef.current;
    if (!hasMediaPermission || !lkTrack) return;

    let cancelled = false;

    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;

      if (selectedBg.type === 'none') {
        if (revertingFromErrorRef.current) {
          revertingFromErrorRef.current = false;
          applyBackgroundEffect(lkTrack, null).catch(() => {});
          return;
        }
        setBgError(null);
        applyBackgroundEffect(lkTrack, null)
          .then(() => {
            if (!cancelled) setBgStatus('idle');
          })
          .catch(() => {
            if (!cancelled) setBgStatus('idle');
          });
        return;
      }

      if (!bgSupported) {
        setBgStatus('error');
        setBgError('Trình duyệt không hỗ trợ hiệu ứng phông nền.');
        return;
      }

      setBgStatus('applying');
      setBgError(null);

      applyBackgroundEffect(lkTrack, selectedBg)
        .then(() => {
          if (!cancelled) setBgStatus('active');
        })
        .catch((err) => {
          console.warn('Background effect failed in lobby:', err);
          if (!cancelled) {
            revertingFromErrorRef.current = true;
            setBgStatus('error');
            setBgError('Không thể áp dụng hiệu ứng nền (kiểm tra kết nối mạng).');
            setSelectedBg(PRESET_BACKGROUNDS[0]);
          }
        });
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [selectedBg, hasMediaPermission, bgSupported]);

  // Handle Mic Toggle
  const toggleMic = useCallback(() => {
    const nextState = !micEnabled;
    setMicEnabled(nextState);
    if (streamRef.current) {
      streamRef.current.getAudioTracks().forEach((track) => {
        track.enabled = nextState;
      });
    }
    if (!nextState) {
      setAudioLevel(0);
    }
  }, [micEnabled]);

  const applyBackgroundSelection = useCallback(
    (bg: BackgroundOption) => {
      setBgError(null);
      setSelectedBg(bg);
      if (bg.type !== 'none' && !camEnabled) {
        setCamEnabled(true);
        if (streamRef.current) {
          streamRef.current.getVideoTracks().forEach((track) => {
            track.enabled = true;
          });
        }
      }
    },
    [camEnabled]
  );

  // Handle Cam Toggle
  const toggleCam = useCallback(async () => {
    const nextState = !camEnabled;
    setCamEnabled(nextState);

    if (streamRef.current) {
      streamRef.current.getVideoTracks().forEach((track) => {
        track.enabled = nextState;
      });
    }
    if (!nextState) {
      setSelectedBg(PRESET_BACKGROUNDS[0]);
      setIsEffectsOpen(false);
    }
  }, [camEnabled]);

  // Handle Custom Background Upload
  const handleBgFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const option = await readBackgroundImageFile(file);
      setCustomBgUrl(option.url ?? null);
      applyBackgroundSelection(option);
    } catch (err) {
      setBgStatus('error');
      setBgError(err instanceof Error ? err.message : 'Không thể đọc tệp ảnh.');
    }
  };

  // Copy Meeting Link
  const handleCopyLink = () => {
    const fullUrl = window.location.href;
    navigator.clipboard.writeText(fullUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Join Action
  const handleJoinClick = () => {
    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close().catch(() => {});
    }
    lkVideoTrackRef.current?.stopProcessor().catch(() => {});
    lkVideoTrackRef.current?.stop();
    lkVideoTrackRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    onJoin({
      micEnabled,
      camEnabled,
      language: selectedLanguage,
      background: selectedBg,
    });
  };

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 flex flex-col justify-between overflow-x-clip select-none">
      {/* 1. Header Bar with Bright Contrast Logo */}
      <header className="w-full h-12 sm:h-14 border-b border-slate-200 axiom-shell-fluid flex items-center justify-between gap-2 backdrop-blur-xl bg-white/90 z-20 shrink-0 shadow-xs">
        <div className="flex items-center gap-3">
          <Logo size={32} showText={true} subtitle="MEETING" variant="gradient" />
          <span className="hidden sm:inline-block text-slate-300">|</span>
          <span className="hidden sm:flex items-center gap-1.5 text-xs text-emerald-700 font-semibold bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Phòng họp bảo mật WebRTC
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-xs text-slate-700">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-semibold text-slate-800">{participantName || 'Thành viên'}</span>
            {user?.role && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 uppercase">
                {user.role}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* 2. Main Responsive Content Area */}
      <main className="flex-1 flex items-center justify-center axiom-shell-fluid py-4 sm:py-6 min-h-0">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 w-full max-w-6xl items-center">
          {/* LEFT: Video Preview Card (Google Meet Style Green Room) */}
          <div className="lg:col-span-7 flex flex-col items-center justify-center gap-2.5 w-full min-w-0">
            {/* 16:9 Video Box */}
            <div
              data-bg-status={bgStatus}
              className="relative w-full aspect-video max-h-[55dvh] rounded-2xl sm:rounded-3xl overflow-hidden bg-slate-900 border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.6)] flex items-center justify-center group"
            >
              {/* Live Webcam Stream (processed stream attached via LocalVideoTrack) */}
              {camEnabled ? (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover scale-x-[-1] transition-all duration-300 relative z-10"
                />
              ) : (
                /* Camera is OFF Placeholder */
                <div className="relative z-10 flex flex-col items-center justify-center gap-3 text-center p-4">
                  <div className="relative">
                    <div className="w-20 h-20 rounded-full bg-gradient-to-tr from-primary/30 to-blue-500/20 border-2 border-primary/40 flex items-center justify-center text-2xl font-extrabold text-white shadow-2xl">
                      {participantName ? (
                        participantName.charAt(0).toUpperCase()
                      ) : (
                        <UserIcon className="w-8 h-8" />
                      )}
                    </div>
                    <span className="absolute bottom-0 right-0 p-1.5 rounded-full bg-red-500 text-white shadow-md">
                      <VideoOff className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-slate-200">Máy ảnh đang tắt</h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Bật camera để mọi người nhìn thấy bạn
                    </p>
                  </div>
                </div>
              )}

              {/* Permission Alert Overlay if Denied */}
              {hasMediaPermission === false && (
                <div className="absolute inset-0 z-30 bg-black/85 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center">
                  <h3 className="text-sm font-bold text-white mb-1">Cần cấp quyền thiết bị</h3>
                  <p className="text-xs text-slate-300 max-w-sm leading-relaxed mb-4">
                    {permissionError ||
                      'Vui lòng nhấn vào biểu tượng ổ khóa trên thanh địa chỉ để cấp quyền Máy ảnh và Micro.'}
                  </p>
                  <button
                    onClick={() => window.location.reload()}
                    className="px-4 py-2 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-semibold flex items-center gap-1.5 transition-all"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Tải lại trang</span>
                  </button>
                </div>
              )}

              {/* Top Video Indicators: Mic Visualizer + Effect Badge */}
              <div className="absolute top-3.5 left-3.5 right-3.5 z-20 flex items-center justify-between pointer-events-none">
                {/* Audio Pulse Visualizer */}
                <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/10 text-xs font-medium">
                  {micEnabled ? (
                    <>
                      <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <div className="flex items-end gap-1 h-3">
                        <span
                          className="w-1 bg-emerald-400 rounded-full transition-all duration-75"
                          style={{ height: `${Math.max(4, (audioLevel * 12) / 100)}px` }}
                        />
                        <span
                          className="w-1 bg-emerald-400 rounded-full transition-all duration-75"
                          style={{ height: `${Math.max(4, (audioLevel * 16) / 100)}px` }}
                        />
                        <span
                          className="w-1 bg-emerald-400 rounded-full transition-all duration-75"
                          style={{ height: `${Math.max(4, (audioLevel * 10) / 100)}px` }}
                        />
                      </div>
                      <span className="text-[11px] text-slate-300">Micro đang bật</span>
                    </>
                  ) : (
                    <>
                      <MicOff className="w-3.5 h-3.5 text-red-400 shrink-0" />
                      <span className="text-[11px] text-red-300">Đã tắt micro</span>
                    </>
                  )}
                </div>

                {/* Active Background Badge */}
                {selectedBg.type !== 'none' && (
                  <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-500/40 text-[11px] font-semibold text-cyan-300 backdrop-blur-md">
                    <Sparkles className="w-3 h-3" />
                    <span>{selectedBg.name}</span>
                  </div>
                )}
              </div>

              {/* Bottom Video Floating Action Bar (Mic, Cam, Background) */}
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3">
                {/* Mic Toggle Button */}
                <button
                  type="button"
                  onClick={toggleMic}
                  className={`w-11 h-11 rounded-full flex items-center justify-center transition-all duration-200 cursor-pointer shadow-lg active:scale-95 ${
                    micEnabled
                      ? 'bg-slate-800/90 hover:bg-slate-700 text-white border border-white/20 hover:border-white/40'
                      : 'bg-red-600 hover:bg-red-700 text-white shadow-red-600/30'
                  }`}
                  title={micEnabled ? 'Tắt micro (Ctrl+D)' : 'Bật micro (Ctrl+D)'}
                >
                  {micEnabled ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
                </button>

                {/* Cam Toggle Button */}
                <button
                  type="button"
                  onClick={toggleCam}
                  className={`w-11 h-11 rounded-full flex items-center justify-center transition-all duration-200 cursor-pointer shadow-lg active:scale-95 ${
                    camEnabled
                      ? 'bg-slate-800/90 hover:bg-slate-700 text-white border border-white/20 hover:border-white/40'
                      : 'bg-red-600 hover:bg-red-700 text-white shadow-red-600/30'
                  }`}
                  title={camEnabled ? 'Tắt camera (Ctrl+E)' : 'Bật camera (Ctrl+E)'}
                >
                  {camEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
                </button>

                {/* Background & Visual Effects Toggle */}
                <button
                  type="button"
                  onClick={() => setIsEffectsOpen(!isEffectsOpen)}
                  className={`w-11 h-11 rounded-full flex items-center justify-center transition-all duration-200 cursor-pointer shadow-lg active:scale-95 ${
                    isEffectsOpen || selectedBg.type !== 'none'
                      ? 'bg-cyan-600 text-white shadow-cyan-600/30 border border-cyan-400'
                      : 'bg-slate-800/90 hover:bg-slate-700 text-cyan-300 border border-white/20 hover:border-white/40'
                  }`}
                  title="Hiệu ứng hình ảnh & Hình nền cuộc họp"
                >
                  <Sparkles className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Quick Status Line Beneath Preview */}
            <div className="flex items-center justify-between w-full px-2 text-[11px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 text-slate-400" />
                {micEnabled ? 'Micro thu âm tốt' : 'Micro đang tắt'}
              </span>

              <button
                type="button"
                onClick={() => setIsEffectsOpen(!isEffectsOpen)}
                className="text-blue-600 hover:text-blue-700 font-medium transition-colors flex items-center gap-1 text-[11px] cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                <span>{isEffectsOpen ? 'Đóng khay hình nền' : 'Thay đổi hình nền ảo'}</span>
              </button>
            </div>

            {/* Collapsible Background Picker Panel */}
            {isEffectsOpen && (
              <div className="w-full bg-white border border-slate-200 rounded-2xl p-3 shadow-xl animate-in fade-in slide-in-from-top-2 duration-200">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                    Hiệu Ứng & Hình Nền
                  </span>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleBgFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={!bgSupported}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-semibold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Tải ảnh từ máy</span>
                  </button>
                </div>

                {/* Preset Choices Grid */}
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                  {PRESET_BACKGROUNDS.map((bg) => {
                    const isSelected = selectedBg.id === bg.id;
                    const isDisabled = !bgSupported && bg.type !== 'none';
                    return (
                      <button
                        key={bg.id}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => applyBackgroundSelection(bg)}
                        className={`group relative rounded-lg overflow-hidden aspect-video border-2 transition-all duration-150 flex flex-col items-center justify-center cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'border-blue-600 ring-2 ring-blue-100 shadow-sm scale-102'
                            : 'border-slate-200 hover:border-slate-300 bg-slate-50'
                        }`}
                        title={bg.name}
                      >
                        {bg.type === 'none' && (
                          <div className="flex flex-col items-center justify-center p-1 text-slate-500 group-hover:text-slate-800">
                            <Ban className="w-3.5 h-3.5 mb-0.5" />
                            <span className="text-[9px] font-medium leading-tight">Tự nhiên</span>
                          </div>
                        )}

                        {bg.type === 'blur-light' && (
                          <div className="flex flex-col items-center justify-center p-1 text-blue-600">
                            <Layers className="w-3.5 h-3.5 mb-0.5 opacity-80" />
                            <span className="text-[9px] font-medium leading-tight">Mờ nhẹ</span>
                          </div>
                        )}

                        {bg.type === 'blur-heavy' && (
                          <div className="flex flex-col items-center justify-center p-1 text-blue-600">
                            <Layers className="w-3.5 h-3.5 mb-0.5" />
                            <span className="text-[9px] font-medium leading-tight">Mờ sâu</span>
                          </div>
                        )}

                        {bg.type === 'preset' && bg.thumbnail && (
                          <>
                            <img
                              src={bg.thumbnail}
                              alt={bg.name}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            />
                            <div className="absolute inset-x-0 bottom-0 bg-slate-900/70 backdrop-blur-xs py-0.5 px-0.5 text-center">
                              <span className="text-[8.5px] font-semibold text-white block truncate">
                                {bg.name}
                              </span>
                            </div>
                          </>
                        )}
                      </button>
                    );
                  })}

                  {/* Custom Uploaded Background Thumbnail */}
                  {customBgUrl && (
                    <button
                      type="button"
                      disabled={!bgSupported}
                      onClick={() =>
                        applyBackgroundSelection({
                          id: 'custom',
                          name: 'Ảnh tải lên',
                          type: 'custom',
                          url: customBgUrl,
                          thumbnail: customBgUrl,
                        })
                      }
                      className={`group relative rounded-lg overflow-hidden aspect-video border-2 transition-all duration-150 flex flex-col items-center justify-center cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        selectedBg.id === 'custom'
                          ? 'border-blue-600 ring-2 ring-blue-100 shadow-sm scale-102'
                          : 'border-slate-200 hover:border-slate-300 bg-slate-50'
                      }`}
                      title="Ảnh nền của bạn"
                    >
                      <img
                        src={customBgUrl}
                        alt="Ảnh tải lên"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-blue-900/80 py-0.5 px-0.5 text-center">
                        <span className="text-[8.5px] font-bold text-white block truncate">
                          Ảnh của bạn
                        </span>
                      </div>
                    </button>
                  )}
                </div>

                {/* Compact Fixed-Height Status Line */}
                <div className="mt-2 h-4 flex items-center gap-1.5 text-[11px] min-w-0">
                  {!bgSupported ? (
                    <span className="text-amber-600 font-medium truncate">
                      Trình duyệt không hỗ trợ hiệu ứng phông nền
                    </span>
                  ) : bgStatus === 'applying' ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin text-blue-600 shrink-0" />
                      <span className="text-blue-600 font-medium truncate">Đang áp dụng…</span>
                    </>
                  ) : bgStatus === 'error' && bgError ? (
                    <span className="text-rose-600 font-medium truncate" title={bgError}>
                      {bgError}
                    </span>
                  ) : bgStatus === 'active' ? (
                    <span className="text-emerald-600 font-medium truncate">
                      Đã bật: {selectedBg.name}
                    </span>
                  ) : (
                    <span className="text-slate-400 truncate">
                      Chọn làm mờ hoặc phông nền để áp trực tiếp vào camera
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT: Meeting Info & Join Panel (Streamlined, 1 Screen) */}
          <div className="lg:col-span-5 flex flex-col justify-between h-full max-h-[540px] py-1 w-full max-w-md mx-auto lg:max-w-none">
            {/* Top: Title & Meeting Header */}
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[11px] font-bold text-blue-700 tracking-wide uppercase">
                SẴN SÀNG THAM GIA
              </span>
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight leading-tight line-clamp-2">
                {meetingTitle}
              </h1>
              <p className="text-xs text-slate-500 leading-relaxed">
                Kiểm tra micro, máy ảnh và xem trước chương trình họp trước khi bước vào phòng.
              </p>
            </div>

            {/* Middle: User Identity & Hardware Status */}
            <div className="p-3.5 rounded-2xl bg-white border border-slate-200 space-y-2.5 shadow-sm my-1.5">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center text-xs font-bold shadow-sm shrink-0">
                  {participantName ? participantName.charAt(0).toUpperCase() : 'U'}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] text-slate-400 font-medium">
                      Tên hiển thị tham gia cuộc họp
                    </p>
                    {onParticipantNameChange && (
                      <span className="text-[10px] text-blue-600 font-semibold">Tùy chỉnh</span>
                    )}
                  </div>
                  {onParticipantNameChange ? (
                    <input
                      type="text"
                      value={participantName}
                      onChange={(e) => onParticipantNameChange(e.target.value)}
                      placeholder="Nhập họ và tên hiển thị..."
                      className="w-full mt-1 px-3 py-1.5 text-xs font-bold text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:bg-white transition-all shadow-2xs"
                    />
                  ) : (
                    <p className="text-xs font-bold text-slate-800 truncate">
                      {participantName || 'Thành viên'}
                    </p>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                <span className="flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${micEnabled ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`}
                  />
                  Micro:{' '}
                  <strong className={micEnabled ? 'text-emerald-700' : 'text-red-600'}>
                    {micEnabled ? 'Đang bật' : 'Đã tắt'}
                  </strong>
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${camEnabled ? 'bg-emerald-500' : 'bg-red-500'}`}
                  />
                  Camera:{' '}
                  <strong className={camEnabled ? 'text-slate-700' : 'text-red-600'}>
                    {camEnabled ? 'Đang bật' : 'Đã tắt'}
                  </strong>
                </span>
              </div>
            </div>

            {/* Middle 2: Agenda Preview Card (Chuẩn bị trước cuộc họp) */}
            <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-1.5 my-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                <span className="flex items-center gap-1.5 text-blue-700">
                  <FileText className="w-3.5 h-3.5" />
                  Kế Hoạch & Agenda Cuộc Họp
                </span>
                {meetingAgenda ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200">
                    Đã nạp
                  </span>
                ) : (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 font-semibold">
                    Chưa có
                  </span>
                )}
              </div>
              <div className="max-h-24 overflow-y-auto pr-1 text-xs text-slate-600 leading-relaxed scrollbar-thin">
                {meetingAgenda ? (
                  <p className="whitespace-pre-line text-[11.5px] font-normal">{meetingAgenda}</p>
                ) : (
                  <p className="text-[11px] italic text-slate-400">
                    Chưa có nội dung Agenda. Bạn vẫn có thể nhập hoặc import tệp sau khi vào phòng
                    họp.
                  </p>
                )}
              </div>
            </div>

            {/* Bottom: Join CTA Button & Meeting Code Copy */}
            <div className="space-y-2 pt-1">
              {/* Main Join Button */}
              <button
                type="button"
                onClick={handleJoinClick}
                disabled={isJoining}
                className="w-full h-11 px-6 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-500 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs sm:text-sm shadow-md shadow-blue-600/20 hover:shadow-blue-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-98 group disabled:opacity-50"
              >
                {isJoining ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Đang kết nối vào phòng...</span>
                  </>
                ) : (
                  <>
                    <span>Tham Gia Ngay</span>
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                  </>
                )}
              </button>

              {/* Compact Meeting Code & Copy Link Pill */}
              <div className="flex items-center justify-between p-2 rounded-xl bg-slate-100 border border-slate-200 text-xs">
                <div className="flex items-center gap-1.5 text-slate-500 px-1 overflow-hidden">
                  <span className="text-[11px] shrink-0">Mã phòng:</span>
                  <span className="font-mono text-slate-700 truncate">{meetingId}</span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-semibold text-[11px] flex items-center gap-1.5 shrink-0 transition-all cursor-pointer active:scale-95 shadow-2xs"
                  title="Sao chép liên kết phòng họp"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700 font-bold">Đã chép!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Sao chép mã</span>
                    </>
                  )}
                </button>
              </div>

              {/* Exit Action */}
              <div className="flex items-center justify-center pt-1 text-xs">
                <button
                  type="button"
                  onClick={onExit}
                  className="py-1 text-slate-500 hover:text-slate-800 font-medium transition-colors cursor-pointer"
                >
                  Quay lại bàn làm việc
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* 3. Footer */}
      <footer className="w-full h-8 flex items-center justify-center text-center text-slate-400 text-[11px] border-t border-slate-200 bg-white/80 shrink-0">
        Axiom Intelligent Meeting Protocol • Enterprise DX-OS Edition
      </footer>
    </div>
  );
}
