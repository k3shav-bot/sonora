import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Mic,
  MicOff,
  Upload,
  Repeat,
  Volume2,
  VolumeX,
  Circle,
  Square,
  RotateCcw,
  Radio,
  FileAudio,
  Music,
  MonitorSpeaker,
  ArrowUpRight,
  SkipBack,
  SkipForward,
  Activity,
  X,
  SlidersHorizontal,
  BarChart3,
  Headphones,
  Disc3,
  Library,
  Globe,
  Power,
  Brain,
  Cpu,
  ShieldCheck,
} from 'lucide-react';
import { ABCompareMode, SonoraDSPEngine } from './audio/dspEngine';
import {
  PerformanceTierState,
  STREAMLOCK_PROFILES,
  StreamLockProfile,
} from './audio/streamLock';
import { analyzeLiveSpectralAutoEQ } from './audio/autoEq';
import {
  AIAnalysisResult,
  AutoEQSpeed,
  AutoEQState,
  BitDepth,
  DeHumMode,
  DemoDegradation,
  DirectMusicTrack,
  DSPParams,
  EQ32_FREQUENCIES,
  InputMode,
  LiveMeters,
  Preset,
  TargetSampleRate,
  VisualizerMode,
  WorkspaceTab,
} from './types/audio';
import {
  DEFAULT_DSP_PARAMS,
  FACTORY_PRESETS,
  FLAT_DSP_PARAMS,
  loadCustomPresets,
  makeFlatEq32,
  sanitizeDSPParams,
  saveCustomPresets,
} from './data/presets';
import { AnalyzerCanvas } from './components/AnalyzerCanvas';
import { MeterBridge } from './components/MeterBridge';
import { StudioFader } from './components/StudioFader';
import { WaveformScrubber } from './components/WaveformScrubber';
import { AIEngineerPanel } from './components/AIEngineerPanel';
import { GraphicEQ32Panel } from './components/GraphicEQ32Panel';
import { Spatial3DPanel } from './components/Spatial3DPanel';
import { ConcertFXPanel } from './components/ConcertFXPanel';
import { ExportModal } from './components/ExportModal';
import { CinemaAuditorium3D } from './components/CinemaAuditorium3D';
import { SAREControlSuite } from './components/SAREControlSuite';
import { StageAtmosphereRack } from './components/StageAtmosphereRack';
import { DirectStreamPanel } from './components/DirectStreamPanel';
import {
  CameraMode,
  ListeningModeId,
  SAREState,
  SAREVizOptions,
  SpeakerId,
  Vec3,
} from './types/sare';
import {
  computeSpeakerAcoustics,
  createDefault16Speakers,
  createInitialSAREState,
  generate63Seats,
  getListeningMode,
  LISTENING_MODES,
  SPEAKER_ORDER,
} from './data/sarePresets';
import { SpeakerLiveMeter } from './audio/sareEngine';
import { AcousticCommandCenter } from './components/AcousticCommandCenter';
import { QuantumConsole } from './components/quantum/QuantumConsole';
import { QuantumPerformanceMode, QuantumSceneSnapshot } from './data/quantumScenes';
import {
  createInitialSAIState,
  SAIState,
  saveRatedConfigs,
  saveSoundDNA,
} from './types/sai';
import {
  MilkdropStyleId,
  MilkdropThemeId,
  MilkdropVisualizer,
  MILKDROP_STYLES,
  MILKDROP_THEMES,
} from './components/MilkdropVisualizer';
import { PresetVaultPanel } from './components/PresetVaultPanel';
import {
  getPresetVault,
  loadFavoritePresetIds,
  loadSongSyncBindings,
  normalizeTrackKey,
  saveFavoritePresetIds,
  saveSongSyncBindings,
  SongSyncBinding,
  VaultPreset,
} from './data/presetDatabase';

const INITIAL_METERS: LiveMeters = {
  inputPeakL: -80,
  inputPeakR: -80,
  inputRmsDb: -80,
  outputPeakL: -80,
  outputPeakR: -80,
  outputRmsDb: -80,
  noiseReductionDb: 0,
  compReductionDb: 0,
  learnedFloorDb: -52,
  rawBandwidthHz: 0,
  enhancedBandwidthHz: 0,
  crestFactorDb: 0,
  correlation: 1,
  orbitAzimuthDeg: 0,
};

const INITIAL_AUTO_EQ: AutoEQState = {
  enabled: false,
  strength: 70,
  speed: 'balanced',
  detectedGenre: 'Listening for audio...',
  vibeNote: 'Play music or capture a tab stream for continuous adaptive EQ.',
  confidence: 0,
  bandBalance: { sub: 0, bass: 0, lowMid: 0, vocal: 0, presence: 0, air: 0 },
};

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export default function App() {
  const engineRef = useRef<SonoraDSPEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new SonoraDSPEngine();
  }
  const engine = engineRef.current;

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Navigation & UI state
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('quantum');
  const [heroView, setHeroView] = useState<'soundstage' | VisualizerMode>('soundstage');
  const [showRawOverlay, setShowRawOverlay] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);

  // Audio source & transport state
  const [inputMode, setInputMode] = useState<InputMode>('demo');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(true);
  const [isBypassed, setIsBypassed] = useState(false);
  const [isMonitorMuted, setIsMonitorMuted] = useState(false);
  const [inputTrimDb, setInputTrimDb] = useState(0);
  const [playbackPos, setPlaybackPos] = useState({ current: 0, duration: 0 });

  // Demo waveform & degradation lab
  const [demoPeaks, setDemoPeaks] = useState<number[]>([]);
  const [degradation, setDegradation] = useState<DemoDegradation>({
    enabled: true,
    tapeHiss: 42,
    mainsHum60: 38,
    lowBitrateCutoff: 5800,
  });

  // File track metadata & multi-track lossless queue
  const [fileInfo, setFileInfo] = useState<{
    name: string;
    duration: number;
    sampleRate: number;
    channels: number;
    peaks: number[];
  } | null>(null);
  const [trackQueue, setTrackQueue] = useState<File[]>([]);
  const [queueIndex, setQueueIndex] = useState<number>(-1);
  const [trackReplayGainDb, setTrackReplayGainDb] = useState<number>(0);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Live microphone & stream capture state
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [rawStudioMic, setRawStudioMic] = useState(true);
  const [streamLabel, setStreamLabel] = useState<string | null>(null);
  const [directTrack, setDirectTrack] = useState<DirectMusicTrack | null>(null);
  const [directQueue, setDirectQueue] = useState<DirectMusicTrack[]>([]);
  const [isLoadingDirect, setIsLoadingDirect] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  // Live WAV recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [lastRecordingUrl, setLastRecordingUrl] = useState<string | null>(null);
  const [lastRecordingName, setLastRecordingName] = useState<string | null>(null);

  // SONORA True A/B — Master Engine Power + Loudness Matched Comparison + Pure Audio Mode
  const [enginePowered, setEnginePowered] = useState(true);
  const [abCompareMode, setAbCompareMode] = useState<ABCompareMode>('loudness-matched');
  const [loudnessMatchTrimDb, setLoudnessMatchTrimDb] = useState(0);
  const [dspSuspended, setDspSuspended] = useState(false);
  const [pureAudioMode, setPureAudioMode] = useState(false);
  const [monoCheck, setMonoCheck] = useState(false);
  const [quantumPerfMode, setQuantumPerfMode] = useState<QuantumPerformanceMode>('reference');
  const [streamLockProfile, setStreamLockProfile] = useState<StreamLockProfile>(() =>
    engine.getStreamLockProfile()
  );
  const [perfState, setPerfState] = useState<PerformanceTierState>(() =>
    engine.getPerformanceTierState()
  );
  const [forceShow3D, setForceShow3D] = useState(false);
  const [dismissedTierNoticeTier, setDismissedTierNoticeTier] = useState<number | null>(null);
  const perfStateRef = useRef(perfState);
  perfStateRef.current = perfState;

  const handleChangeStreamLockProfile = useCallback(
    (profile: StreamLockProfile) => {
      setStreamLockProfile(profile);
      engine.setStreamLockProfile(profile);
    },
    [engine]
  );

  const [sareState, setSareState] = useState<SAREState>(() => createInitialSAREState());
  const [sareSpeakerMeters, setSareSpeakerMeters] = useState<SpeakerLiveMeter[]>([]);
  const [limiterStats, setLimiterStats] = useState<{
    reductionDb: number;
    clippedSamples: number;
    isLookaheadWorklet: boolean;
  }>({ reductionDb: 0, clippedSamples: 0, isLookaheadWorklet: false });

  const handleToggleEnginePower = useCallback(() => {
    setEnginePowered((prev) => {
      const next = !prev;
      if (next) setIsBypassed(false);
      engine.setEnginePowered(next);
      return next;
    });
  }, [engine]);

  const handleChangeABCompareMode = useCallback(
    (mode: ABCompareMode) => {
      setAbCompareMode(mode);
      engine.setABCompareMode(mode);
    },
    [engine]
  );

  const handleToggleMonoCheck = useCallback(() => {
    setMonoCheck((prev) => {
      const next = !prev;
      engine.setMonoCheck(next);
      return next;
    });
  }, [engine]);

  const handleChangeQuantumPerfMode = useCallback((mode: QuantumPerformanceMode) => {
    setQuantumPerfMode(mode);
    const quality = mode === 'lite' ? 'performance' : mode === 'ultra' ? 'ultra' : 'studio';
    setSareState((prev) => (prev.quality === quality ? prev : { ...prev, quality }));
  }, []);

  const handleLoadCustomBrir = useCallback(
    async (file: File | null) => {
      try {
        const loadedName = await engine.loadCustomBrirFile(file);
        setSareState((p) => ({ ...p, customBrirName: loadedName }));
      } catch {
        setSareState((p) => ({ ...p, customBrirName: null }));
      }
    },
    [engine]
  );

  // SONORA Acoustic Intelligence (SAI) Command Center state
  const [saiState, setSaiState] = useState<SAIState>(() => createInitialSAIState(SPEAKER_ORDER));

  const handleChangeSaiState = useCallback((next: SAIState) => {
    setSaiState((prev) => {
      if (next.soundDna !== prev.soundDna) saveSoundDNA(next.soundDna);
      if (next.ratedConfigs !== prev.ratedConfigs) saveRatedConfigs(next.ratedConfigs);
      return next;
    });
  }, []);

  const sareSeats = useMemo(() => generate63Seats(sareState.hall), [sareState.hall]);
  const sareAcoustics = useMemo(() => {
    const seat = sareSeats.find((s) => s.id === sareState.selectedSeatId) || sareSeats[31];
    return computeSpeakerAcoustics(
      sareState.speakers,
      seat.earPos,
      sareState.hall,
      sareState.autoHeadroom,
      sareState.masterTrimDb,
      sareState.lfeGainDb
    );
  }, [
    sareSeats,
    sareState.selectedSeatId,
    sareState.speakers,
    sareState.hall,
    sareState.autoHeadroom,
    sareState.masterTrimDb,
    sareState.lfeGainDb,
  ]);

  const readSAREMeters = useCallback(() => engine.readSARESpeakerMeters(), [engine]);

  const handleApplyListeningMode = useCallback((modeId: ListeningModeId) => {
    const profile = getListeningMode(modeId);
    setSareState((prev) => ({
      ...prev,
      activeMode: profile.id,
      hall: { ...profile.hall },
      upmixWidth: profile.upmixWidth,
      subwooferCrossoverHz: profile.subwooferCrossoverHz,
      lfeGainDb: profile.lfeGainDb,
      masterTrimDb: profile.masterTrimDb,
      speakers: createDefault16Speakers(profile.hall, profile.groupGainsDb).map((s) => ({
        ...s,
        crossoverHz: profile.subwooferCrossoverHz,
      })),
    }));
  }, []);

  const handleMoveSARESpeaker = useCallback((speakerId: SpeakerId, nextPos: Vec3) => {
    setSareState((prev) => ({
      ...prev,
      speakers: prev.speakers.map((s) =>
        s.id === speakerId ? { ...s, position: nextPos } : s
      ),
    }));
  }, []);

  const handleChangeSARECamera = useCallback((cameraMode: CameraMode) => {
    setSareState((prev) => ({ ...prev, cameraMode }));
  }, []);

  const handleToggleSAREViz = useCallback((key: keyof SAREVizOptions) => {
    setSareState((prev) => ({
      ...prev,
      viz: { ...prev.viz, [key]: !prev.viz[key] },
    }));
  }, []);

  const handleSelectSARESeat = useCallback((selectedSeatId: string) => {
    setSareState((prev) => ({ ...prev, selectedSeatId }));
  }, []);

  const handleSelectSARESpeaker = useCallback((selectedSpeakerId: SpeakerId) => {
    setSareState((prev) => ({ ...prev, selectedSpeakerId }));
  }, []);

  // DSP parameters, Preset Vault & per-song sync
  const [params, setParams] = useState<DSPParams>({
    ...DEFAULT_DSP_PARAMS,
    eq32: [...DEFAULT_DSP_PARAMS.eq32],
  });
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const [activePresetName, setActivePresetName] = useState('Studio Master');
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [customPresets, setCustomPresets] = useState<Preset[]>(() => loadCustomPresets());
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => loadFavoritePresetIds());
  const [songBindings, setSongBindings] = useState<Record<string, SongSyncBinding>>(() =>
    loadSongSyncBindings()
  );

  // Poweramp Milkdrop animated visualizer state
  const [vizStyle, setVizStyle] = useState<MilkdropStyleId>('aurora');
  const [vizTheme, setVizTheme] = useState<MilkdropThemeId>('preset');

  // Refs for fresh state inside engine callbacks
  const queueRef = useRef(trackQueue);
  queueRef.current = trackQueue;
  const queueIndexRef = useRef(queueIndex);
  queueIndexRef.current = queueIndex;
  const inputModeRef = useRef(inputMode);
  inputModeRef.current = inputMode;
  const isLoopingRef = useRef(isLooping);
  isLoopingRef.current = isLooping;
  const songBindingsRef = useRef(songBindings);
  songBindingsRef.current = songBindings;
  const customPresetsRef = useRef(customPresets);
  customPresetsRef.current = customPresets;
  const loadQueueTrackRef = useRef<(idx: number, queueOverride?: File[]) => Promise<void>>(
    async () => {}
  );
  const directQueueRef = useRef(directQueue);
  directQueueRef.current = directQueue;
  const directTrackRef = useRef(directTrack);
  directTrackRef.current = directTrack;
  const playDirectTrackRef = useRef<(track: DirectMusicTrack, queue?: DirectMusicTrack[]) => Promise<void>>(
    async () => {}
  );

  // Snapshot before Master Concert Mode so disabling cleanly restores user settings
  const preConcertRef = useRef<Partial<DSPParams> | null>(null);

  // Continuous AI Auto-EQ state
  const [autoEq, setAutoEq] = useState<AutoEQState>(INITIAL_AUTO_EQ);
  const autoEqRef = useRef(autoEq);
  autoEqRef.current = autoEq;

  // Noise profile learning
  const [isLearningNoise, setIsLearningNoise] = useState(false);
  const [learnedFloorDb, setLearnedFloorDb] = useState<number | null>(null);

  // Export settings
  const [targetSampleRate, setTargetSampleRate] = useState<TargetSampleRate>(96000);
  const [bitDepth, setBitDepth] = useState<BitDepth>(24);

  // AI Mastering Engineer state (Gemini server-side)
  const [capturePhase, setCapturePhase] = useState<'idle' | 'capturing' | 'analyzing'>('idle');
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<AIAnalysisResult | null>(null);
  const [autoApplyAI, setAutoApplyAI] = useState(true);
  const [paramsBeforeAI, setParamsBeforeAI] = useState<DSPParams | null>(null);

  // Live telemetry meters
  const [meters, setMeters] = useState<LiveMeters>(INITIAL_METERS);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    setTimeout(() => {
      setStatusNotice((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  // Wire engine callbacks & cleanup
  useEffect(() => {
    engine.setOnLearnedFloor((db) => {
      setLearnedFloorDb(db);
      setParams((prev) => {
        const next = {
          ...prev,
          noiseGateThreshold: Math.round(Math.max(-78, Math.min(-22, db + 4))),
        };
        engine.updateParams(next);
        return next;
      });
      showNotice(`Noise profile learned at ${db.toFixed(1)} dBFS`);
    });
    engine.setOnPlaybackEnded(() => {
      if (
        inputModeRef.current === 'file' &&
        !isLoopingRef.current &&
        queueRef.current.length > 1
      ) {
        const nextIdx = (queueIndexRef.current + 1) % queueRef.current.length;
        void loadQueueTrackRef.current(nextIdx);
        return;
      }
      if (
        inputModeRef.current === 'direct' &&
        !isLoopingRef.current &&
        directQueueRef.current.length > 1 &&
        directTrackRef.current
      ) {
        const curIdx = directQueueRef.current.findIndex((t) => t.id === directTrackRef.current?.id);
        if (curIdx >= 0) {
          const nextTrack = directQueueRef.current[(curIdx + 1) % directQueueRef.current.length];
          void playDirectTrackRef.current(nextTrack);
          return;
        }
      }
      setIsPlaying(false);
    });
    engine.setOnStreamEnded(() => {
      setIsPlaying(false);
      setStreamLabel(null);
      showNotice('Tab / system audio capture stopped');
    });
    return () => {
      engine.dispose();
    };
  }, [engine, showNotice]);

  useEffect(() => {
    return () => {
      if (lastRecordingUrl) URL.revokeObjectURL(lastRecordingUrl);
    };
  }, [lastRecordingUrl]);

  // Push SARE 1.0 acoustic configuration to the independent Web Audio engine
  useEffect(() => {
    engine.setSAREState(sareState);
  }, [engine, sareState]);

  // Adaptive metering & playback progress loop (scales refresh rate via StreamLock Performance Tier)
  const targetMeterHz =
    pureAudioMode || !enginePowered || isBypassed
      ? 4.5
      : activeTab === 'quantum'
        ? Math.min(5, perfState.meterRefreshHz)
        : perfState.meterRefreshHz;
  const meterIntervalMs = Math.max(50, Math.round(1000 / Math.max(4, targetMeterHz)));

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.hidden) return;
      if (!pureAudioMode) {
        const m = engine.readMeters();
        setMeters(m);
      }
      const abStatus = engine.getTrueABStatus();
      setLoudnessMatchTrimDb(abStatus.loudnessMatchTrimDb);
      setDspSuspended(abStatus.dspSuspended);
      if ((activeTab === 'spatial' || activeTab === 'quantum') && abStatus.isWetActive) {
        if (activeTab === 'spatial') {
          const spkMeters = engine.readSARESpeakerMeters();
          if (spkMeters.length > 0) setSareSpeakerMeters(spkMeters);
        }
        setLimiterStats(engine.getLimiterStats());
      }
      if (inputMode === 'demo' || inputMode === 'file' || inputMode === 'direct') {
        setPlaybackPos(engine.getPlaybackPosition());
      }
    }, meterIntervalMs);
    return () => window.clearInterval(id);
  }, [engine, inputMode, activeTab, pureAudioMode, meterIntervalMs]);

  // Lightweight main-thread frame-delta monitor driving StreamLock Audio-First Tiers 0..4
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();
    let lastPushTs = lastTs;
    const monitor = (now: number) => {
      rafId = requestAnimationFrame(monitor);
      if (document.hidden) {
        lastTs = now;
        return;
      }
      const dt = now - lastTs;
      lastTs = now;
      const next = engine.recordMainThreadFrameDelta(dt);
      const prev = perfStateRef.current;
      if (
        next.tier !== prev.tier ||
        (now - lastPushTs >= 1200 &&
          (Math.abs(next.avgFrameDeltaMs - prev.avgFrameDeltaMs) >= 1.5 ||
            next.longFrameCount !== prev.longFrameCount))
      ) {
        lastPushTs = now;
        setPerfState(next);
        if (next.tier < 3) {
          setForceShow3D(false);
        }
      }
    };
    rafId = requestAnimationFrame(monitor);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, engine]);

  // Continuous AI Auto-EQ real-time FFT spectral classification & smooth 32-band morphing
  // Paused automatically when Master Engine is OFF / bypassed to save CPU
  useEffect(() => {
    if (!enginePowered || isBypassed) return;
    if (!autoEq.enabled && activeTab !== 'eq32') return;
    const id = window.setInterval(() => {
      const rawFreq = engine.readRawFrequencyData();
      if (!rawFreq) return;
      const curAuto = autoEqRef.current;
      const analysis = analyzeLiveSpectralAutoEQ(rawFreq, engine.getSampleRate(), curAuto.strength);

      setAutoEq((prev) => ({
        ...prev,
        detectedGenre: analysis.detectedGenre,
        vibeNote: analysis.vibeNote,
        confidence: analysis.confidence,
        bandBalance: analysis.bandBalance,
      }));

      if (curAuto.enabled && analysis.confidence > 0) {
        const alpha =
          curAuto.speed === 'gentle' ? 0.08 : curAuto.speed === 'fast' ? 0.28 : 0.16;
        const current = paramsRef.current;
        const morphed = current.eq32.map((val, i) => {
          const target = analysis.targetEq32[i] ?? 0;
          return Number((val + (target - val) * alpha).toFixed(2));
        });
        // Theater Auto-EQ also smoothly adapts LFE sub-bass punch and spatial air
        const targetPunch = Math.round(
          Math.max(12, Math.min(68, (65 - analysis.bandBalance.sub) * 0.75 + 22))
        );
        const targetAir = Number(
          Math.max(1.2, Math.min(6.0, (68 - analysis.bandBalance.air) * 0.065 + 2.2)).toFixed(1)
        );
        const next: DSPParams = {
          ...current,
          eq32: morphed,
          subBassPunch: Math.round(current.subBassPunch + (targetPunch - current.subBassPunch) * alpha * 0.6),
          airBoostDb: Number((current.airBoostDb + (targetAir - current.airBoostDb) * alpha * 0.6).toFixed(1)),
        };
        setParams(next);
        engine.updateParams(next);
      }
    }, 180);
    return () => window.clearInterval(id);
  }, [engine, autoEq.enabled, activeTab, enginePowered, isBypassed]);

  // Recording elapsed timer
  useEffect(() => {
    if (!isRecording) {
      setRecordSeconds(0);
      return;
    }
    const id = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // Keyboard shortcuts: Space play/pause, B instant True A/B Master Engine ON/OFF
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (e.code === 'Space' && (inputMode === 'demo' || inputMode === 'file' || inputMode === 'direct')) {
        e.preventDefault();
        void handleTogglePlay();
      } else if (e.key.toLowerCase() === 'b' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        handleToggleEnginePower();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const updateParam = useCallback(
    <K extends keyof DSPParams>(key: K, value: DSPParams[K]) => {
      setParams((prev) => {
        const next = { ...prev, [key]: value };
        engine.updateParams(next);
        return next;
      });
      setActivePresetName('Custom');
      setActivePresetId(null);
    },
    [engine]
  );

  const batchUpdateParams = useCallback(
    (patch: Partial<DSPParams>) => {
      setParams((prev) => {
        const next = sanitizeDSPParams({ ...prev, ...patch });
        engine.updateParams(next);
        return next;
      });
      setActivePresetName('Custom');
      setActivePresetId(null);
    },
    [engine]
  );

  const handleChangeEq32 = useCallback(
    (nextEq: number[], label?: string) => {
      setParams((prev) => {
        const next = { ...prev, eq32: [...nextEq] };
        engine.updateParams(next);
        return next;
      });
      setActivePresetName(label || 'Custom');
      setActivePresetId(null);
    },
    [engine]
  );

  const applyParamSet = useCallback(
    (nextRaw: DSPParams, label = 'Custom', presetId: string | null = null) => {
      const clean = sanitizeDSPParams(nextRaw);
      setParams(clean);
      engine.updateParams(clean);
      setActivePresetName(label);
      setActivePresetId(presetId);
    },
    [engine]
  );

  const handleLoadQuantumScene = useCallback(
    (scene: QuantumSceneSnapshot) => {
      const cleanDsp = sanitizeDSPParams(scene.dspParams);
      setAutoEq((prev) => ({ ...prev, enabled: false }));
      setParams(cleanDsp);
      engine.updateParams(cleanDsp);
      setSareState({
        ...scene.sareState,
        selectedSeatId: sareState.selectedSeatId,
        selectedSpeakerId: sareState.selectedSpeakerId,
        quality:
          quantumPerfMode === 'lite'
            ? 'performance'
            : quantumPerfMode === 'ultra'
              ? 'ultra'
              : 'studio',
      });
      setSaiState((prev) => ({
        ...prev,
        synthModules: scene.synthModules.map((m) => ({ ...m })),
        routingMatrix: { ...scene.routingMatrix },
        speakerPermissions: { ...scene.speakerPermissions },
        globalLocks: { ...scene.globalLocks },
        currentObjective: `${scene.name} — ${scene.tagline}`,
      }));
      engine.setSAISynthModules(scene.synthModules);
      engine.setSAIRoutingMatrix(scene.routingMatrix);
      setActivePresetName(scene.name);
      setActivePresetId(scene.id);
      if (isBypassed || !enginePowered) {
        setEnginePowered(true);
        setIsBypassed(false);
        engine.setEnginePowered(true);
      }
      showNotice(`Loaded Quantum Scene: ${scene.name}`);
    },
    [
      engine,
      sareState.selectedSeatId,
      sareState.selectedSpeakerId,
      quantumPerfMode,
      isBypassed,
      enginePowered,
      showNotice,
    ]
  );

  const applyVaultPresetInternal = useCallback(
    (preset: VaultPreset, silent = false) => {
      setAutoEq((prev) => ({ ...prev, enabled: false }));
      setParams((prev) => {
        const next = sanitizeDSPParams({
          ...prev,
          eq32: [...preset.eq32],
          ...(preset.spatialHint !== undefined ? { spatialEnabled: preset.spatialHint } : {}),
          ...(preset.reverbHint !== undefined ? { reverbEnv: preset.reverbHint } : {}),
          ...(preset.reverbMixHint !== undefined ? { reverbMix: preset.reverbMixHint } : {}),
          ...(preset.bassPunchHint !== undefined ? { subBassPunch: preset.bassPunchHint } : {}),
        });
        engine.updateParams(next);
        return next;
      });
      setActivePresetName(preset.name);
      setActivePresetId(preset.id);
      if (
        preset.vizStyleHint &&
        MILKDROP_STYLES.some((s) => s.id === preset.vizStyleHint)
      ) {
        setVizStyle(preset.vizStyleHint as MilkdropStyleId);
      }
      if (isBypassed) {
        setIsBypassed(false);
        engine.setBypass(false);
      }
      if (!silent) {
        showNotice(`Loaded "${preset.name}"`);
      }
    },
    [engine, isBypassed, showNotice]
  );

  const applySyncedBindingForTrack = useCallback(
    (trackLabel: string): boolean => {
      const key = normalizeTrackKey(trackLabel);
      const binding = songBindingsRef.current[key];
      if (!binding) return false;

      let appliedName: string | null = null;
      const custom = customPresetsRef.current.find((p) => p.id === binding.presetId);
      if (custom) {
        setAutoEq((prev) => ({ ...prev, enabled: false }));
        applyParamSet(custom.params, custom.name, custom.id);
        appliedName = custom.name;
      } else {
        const vaultMatch = getPresetVault().find((p) => p.id === binding.presetId);
        if (vaultMatch) {
          applyVaultPresetInternal(vaultMatch, true);
          appliedName = vaultMatch.name;
        }
      }

      if (binding.vizStyle && MILKDROP_STYLES.some((s) => s.id === binding.vizStyle)) {
        setVizStyle(binding.vizStyle as MilkdropStyleId);
      }
      if (binding.vizTheme && MILKDROP_THEMES.some((t) => t.id === binding.vizTheme)) {
        setVizTheme(binding.vizTheme as MilkdropThemeId);
      }

      if (appliedName || binding.vizStyle) {
        showNotice(
          `Synced: ${appliedName || binding.presetName}${binding.vizStyle ? ` · ${binding.vizStyle}` : ''}`
        );
        return true;
      }
      return false;
    },
    [applyParamSet, applyVaultPresetInternal, showNotice]
  );

  const handleToggleFavorite = useCallback((id: string) => {
    setFavoriteIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev];
      saveFavoritePresetIds(next);
      return next;
    });
  }, []);

  const handleRemoveSongBinding = useCallback(
    (trackKey: string) => {
      setSongBindings((prev) => {
        const next = { ...prev };
        delete next[trackKey];
        saveSongSyncBindings(next);
        return next;
      });
      showNotice('Removed song sync link');
    },
    [showNotice]
  );

  const handleToggleConcertMode = useCallback(
    (enabled: boolean) => {
      setParams((prev) => {
        let next: DSPParams;
        if (enabled) {
          preConcertRef.current = {
            spatialEnabled: prev.spatialEnabled,
            spatialMix: prev.spatialMix,
            speakerLayout: prev.speakerLayout,
            spatialDepth: prev.spatialDepth,
            stereoWidth: prev.stereoWidth,
            reverbEnv: prev.reverbEnv,
            reverbMix: prev.reverbMix,
            subBassPunch: prev.subBassPunch,
            exciterDrive: prev.exciterDrive,
          };
          next = {
            ...prev,
            concertMode: true,
            spatialEnabled: true,
            spatialMix: Math.max(prev.spatialMix, 76),
            speakerLayout: 'immersion-71',
            spatialDepth: Math.max(prev.spatialDepth, 2.5),
            stereoWidth: Math.max(prev.stereoWidth, 144),
            reverbEnv: prev.reverbEnv === 'dry' ? 'stadium' : prev.reverbEnv,
            reverbMix: prev.reverbEnv === 'dry' ? 32 : Math.max(prev.reverbMix, 28),
            subBassPunch: Math.max(prev.subBassPunch, 46),
            exciterDrive: Math.max(prev.exciterDrive, 56),
          };
          showNotice('Concert Mode engaged — 7.1 HRTF + Stadium IR + Punch');
        } else {
          const restore = preConcertRef.current;
          preConcertRef.current = null;
          next = {
            ...prev,
            ...(restore || {}),
            concertMode: false,
          };
          showNotice('Concert Mode disengaged');
        }
        engine.updateParams(next);
        return next;
      });
    },
    [engine, showNotice]
  );

  const handleToggleBypass = useCallback(() => {
    setIsBypassed((prev) => {
      const next = !prev;
      engine.setBypass(next);
      return next;
    });
  }, [engine]);

  const handleToggleMonitorMute = useCallback(() => {
    setIsMonitorMuted((prev) => {
      const next = !prev;
      engine.setMonitorMuted(next);
      return next;
    });
  }, [engine]);

  const handleSwitchMode = async (mode: InputMode) => {
    if (isRecording) handleStopRecording();
    setSourceError(null);
    if (mode !== 'stream') setStreamLabel(null);
    engine.setMode(mode);
    setInputMode(mode);
    setIsPlaying(false);
    setPlaybackPos({ current: 0, duration: mode === 'file' ? fileInfo?.duration ?? 0 : 0 });
    if (mode === 'demo' && demoPeaks.length === 0) {
      const peaks = await engine.getDemoWaveformPeaks();
      setDemoPeaks(peaks);
      setPlaybackPos(engine.getPlaybackPosition());
    }
    if (mode === 'demo') {
      setTrackReplayGainDb(0);
      applySyncedBindingForTrack('Rhodes Groove — Built-In Demo Loop');
    } else if (mode === 'live') {
      setTrackReplayGainDb(0);
      applySyncedBindingForTrack('Live Audio Input');
    } else if (mode === 'file' && fileInfo) {
      applySyncedBindingForTrack(fileInfo.name);
    } else if (mode === 'direct' && directTrack) {
      applySyncedBindingForTrack(`${directTrack.title} — ${directTrack.artist}`);
    }
  };

  const handlePlayDirectTrack = useCallback(
    async (track: DirectMusicTrack, queueOverride?: DirectMusicTrack[]) => {
      setSourceError(null);
      setIsLoadingDirect(true);
      setDirectTrack(track);
      if (queueOverride) {
        setDirectQueue(queueOverride);
      }
      setInputMode('direct');
      setStreamLabel(null);
      setPlaybackPos({ current: 0, duration: track.duration || 0 });
      try {
        await engine.playDirectStream(track.streamUrl, Boolean(track.isLive));
        setIsPlaying(true);
        const label = `${track.title} — ${track.artist}`;
        if (!applySyncedBindingForTrack(label)) {
          showNotice(`Streaming: ${track.title}`);
        }
      } catch (err: unknown) {
        setIsPlaying(false);
        const msg =
          track.sourceKind === 'custom-url'
            ? 'Could not stream that URL. Ensure it points directly to an audio file/stream and allows CORS headers.'
            : err instanceof Error
              ? err.message
              : 'Could not start audio stream.';
        setSourceError(msg);
      } finally {
        setIsLoadingDirect(false);
      }
    },
    [engine, applySyncedBindingForTrack, showNotice]
  );
  playDirectTrackRef.current = handlePlayDirectTrack;

  const handleTogglePlay = async () => {
    setSourceError(null);

    if (inputMode === 'live') {
      if (isPlaying) {
        engine.stopLiveInput();
        setIsPlaying(false);
        if (isRecording) handleStopRecording();
      } else {
        try {
          const devices = await engine.startLiveInput(selectedDeviceId || undefined, rawStudioMic);
          setAudioDevices(devices);
          if (!selectedDeviceId && devices.length > 0) {
            setSelectedDeviceId(devices[0].deviceId);
          }
          setIsPlaying(true);
        } catch (err: unknown) {
          setSourceError(
            err instanceof Error
              ? err.message
              : 'Microphone permission was denied or no audio input device was found.'
          );
          setIsPlaying(false);
        }
      }
      return;
    }

    if (inputMode === 'stream') {
      if (isPlaying) {
        engine.stopStreamCapture();
        setStreamLabel(null);
        setIsPlaying(false);
        if (isRecording) handleStopRecording();
      } else {
        try {
          const { label } = await engine.startStreamCapture();
          setStreamLabel(label);
          setIsPlaying(true);
          if (!applySyncedBindingForTrack(label)) {
            showNotice(`Capturing audio: ${label}`);
          }
        } catch (err: unknown) {
          setSourceError(
            err instanceof Error ? err.message : 'Unable to capture tab or system audio stream.'
          );
          setIsPlaying(false);
        }
      }
      return;
    }

    if (inputMode === 'direct') {
      if (!directTrack) {
        showNotice('Pick a song, radio station, or paste a stream URL below.');
        return;
      }
      if (isPlaying) {
        engine.pauseMediaElement();
        setIsPlaying(false);
      } else {
        try {
          setIsLoadingDirect(true);
          await engine.resumeMediaElement();
          setIsPlaying(true);
        } catch {
          await handlePlayDirectTrack(directTrack);
        } finally {
          setIsLoadingDirect(false);
        }
      }
      return;
    }

    if (inputMode === 'file' && !fileInfo) {
      fileInputRef.current?.click();
      return;
    }

    if (isPlaying) {
      engine.pauseBuffer();
      setIsPlaying(false);
    } else {
      await engine.ensureInitialized();
      if (inputMode === 'demo' && demoPeaks.length === 0) {
        const peaks = await engine.getDemoWaveformPeaks();
        setDemoPeaks(peaks);
      }
      await engine.playBuffer();
      setIsPlaying(true);
    }
  };

  const loadQueueTrack = useCallback(
    async (idx: number, queueOverride?: File[]) => {
      const list = queueOverride ?? queueRef.current;
      const file = list[idx];
      if (!file) return;
      setSourceError(null);
      try {
        const info = await engine.loadAudioFile(file);
        setFileInfo({
          name: file.name,
          duration: info.duration,
          sampleRate: info.sampleRate,
          channels: info.channels,
          peaks: info.peaks,
        });
        setTrackReplayGainDb(info.replayGainDb ?? engine.getTrackReplayGainDb());
        setQueueIndex(idx);
        setInputMode('file');
        setStreamLabel(null);
        setPlaybackPos({ current: 0, duration: info.duration });
        await engine.playBuffer(0);
        setIsPlaying(true);
        const synced = applySyncedBindingForTrack(file.name);
        if (!synced) {
          showNotice(`Loaded ${file.name}`);
        }
      } catch {
        setSourceError(`Could not decode "${file.name}". Try WAV, MP3, OGG, FLAC, or M4A.`);
      }
    },
    [engine, applySyncedBindingForTrack, showNotice]
  );
  loadQueueTrackRef.current = loadQueueTrack;

  const handleFilesAdded = async (files: FileList | File[]) => {
    const valid = Array.from(files).filter((f) => f.size > 0);
    if (valid.length === 0) return;
    const startIdx = trackQueue.length;
    const nextQueue = [...trackQueue, ...valid];
    setTrackQueue(nextQueue);
    if (nextQueue.length > 1 && isLooping) {
      setIsLooping(false);
      engine.setLooping(false);
    }
    await loadQueueTrack(startIdx, nextQueue);
  };

  const handlePrevTrack = useCallback(() => {
    if (inputMode === 'direct' && directQueue.length > 1 && directTrack) {
      const idx = directQueue.findIndex((t) => t.id === directTrack.id);
      const prevIdx = (idx - 1 + directQueue.length) % directQueue.length;
      void handlePlayDirectTrack(directQueue[prevIdx]);
      return;
    }
    if (inputMode !== 'file' || trackQueue.length < 2) return;
    const prevIdx = (queueIndex - 1 + trackQueue.length) % trackQueue.length;
    void loadQueueTrack(prevIdx);
  }, [inputMode, directQueue, directTrack, handlePlayDirectTrack, trackQueue.length, queueIndex, loadQueueTrack]);

  const handleNextTrack = useCallback(() => {
    if (inputMode === 'direct' && directQueue.length > 1 && directTrack) {
      const idx = directQueue.findIndex((t) => t.id === directTrack.id);
      const nextIdx = (idx + 1) % directQueue.length;
      void handlePlayDirectTrack(directQueue[nextIdx]);
      return;
    }
    if (inputMode !== 'file' || trackQueue.length < 2) return;
    const nextIdx = (queueIndex + 1) % trackQueue.length;
    void loadQueueTrack(nextIdx);
  }, [inputMode, directQueue, directTrack, handlePlayDirectTrack, trackQueue.length, queueIndex, loadQueueTrack]);

  const handleRemoveFromQueue = (idx: number) => {
    const nextQueue = trackQueue.filter((_, i) => i !== idx);
    setTrackQueue(nextQueue);
    if (nextQueue.length === 0) {
      engine.pauseBuffer();
      setIsPlaying(false);
      setFileInfo(null);
      setQueueIndex(-1);
      setTrackReplayGainDb(0);
      setPlaybackPos({ current: 0, duration: 0 });
    } else if (idx === queueIndex) {
      const target = Math.min(idx, nextQueue.length - 1);
      void loadQueueTrack(target, nextQueue);
    } else if (idx < queueIndex) {
      setQueueIndex(queueIndex - 1);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFilesAdded(e.dataTransfer.files);
    }
  };

  const handleDeviceChange = async (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    if (inputMode === 'live' && isPlaying) {
      try {
        await engine.startLiveInput(deviceId, rawStudioMic);
      } catch (err: unknown) {
        setSourceError(err instanceof Error ? err.message : 'Unable to switch audio input device.');
      }
    }
  };

  const handleToggleRawMic = async (raw: boolean) => {
    setRawStudioMic(raw);
    if (inputMode === 'live' && isPlaying) {
      try {
        await engine.startLiveInput(selectedDeviceId || undefined, raw);
      } catch (err: unknown) {
        setSourceError(err instanceof Error ? err.message : 'Unable to update mic processing mode.');
      }
    }
  };

  const handleDegradationChange = <K extends keyof DemoDegradation>(
    key: K,
    value: DemoDegradation[K]
  ) => {
    setDegradation((prev) => {
      const next = { ...prev, [key]: value };
      engine.setDemoDegradation(next);
      return next;
    });
  };

  const handleLearnNoiseProfile = async () => {
    await engine.ensureInitialized();
    if (isLearningNoise) {
      engine.stopLearnNoiseProfile();
      setIsLearningNoise(false);
      return;
    }
    setIsLearningNoise(true);
    engine.startLearnNoiseProfile();
    window.setTimeout(() => {
      engine.stopLearnNoiseProfile();
      setIsLearningNoise(false);
    }, 1800);
  };

  const handleStartRecording = async () => {
    await engine.ensureInitialized();
    const ok = engine.startRecording();
    if (!ok) {
      showNotice('AudioWorklet recorder is unavailable in this browser.');
      return;
    }
    setIsRecording(true);
  };

  const handleStopRecording = () => {
    const blob = engine.stopRecording(bitDepth);
    setIsRecording(false);
    if (!blob) return;
    if (lastRecordingUrl) URL.revokeObjectURL(lastRecordingUrl);
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '-');
    const name = `sonora-live-${stamp}.wav`;
    setLastRecordingUrl(url);
    setLastRecordingName(name);
    triggerBlobDownload(blob, name);
    showNotice(`Saved live recording (${name})`);
  };

  const handleRunAIAnalysis = async (userGoal: string) => {
    setAiError(null);
    await engine.ensureInitialized();

    const sourceLabel =
      inputMode === 'live'
        ? 'Live Microphone / Line Input'
        : inputMode === 'stream'
          ? `Captured Browser Tab / System Stream (${streamLabel || 'Live Stream'})`
          : inputMode === 'direct' && directTrack
            ? `Direct Music Stream: ${directTrack.title} — ${directTrack.artist}`
            : inputMode === 'file' && fileInfo
            ? `Audio File: ${fileInfo.name}`
            : degradation.enabled
              ? 'Demo Track (with simulated hiss, hum & bandwidth roll-off)'
              : 'Demo Track (clean studio synth loop)';

    setCapturePhase('capturing');
    let audioBase64: string | null = null;
    try {
      audioBase64 = await engine.captureRawSnippetBase64(2800);
    } catch {
      audioBase64 = null;
    }

    const snapshot = engine.captureSpectralSnapshot(sourceLabel);
    setCapturePhase('analyzing');

    try {
      const res = await fetch('/api/analyze-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: audioBase64 || undefined,
          mimeType: audioBase64 ? 'audio/wav' : undefined,
          snapshot,
          userGoal,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `Analysis request failed (${res.status})`);
      }

      // Preserve active spatial/FX selections while smoothly interpolating AI's EQ anchors onto 32 bands
      const cleanParams = sanitizeDSPParams(data.params || {}, paramsRef.current);
      const analysis: AIAnalysisResult = {
        presetName: data.presetName || 'AI Custom Master',
        sourceProfile: data.sourceProfile || sourceLabel,
        summary: data.summary || '',
        detectedIssues: Array.isArray(data.detectedIssues) ? data.detectedIssues : [],
        chainNotes: Array.isArray(data.chainNotes) ? data.chainNotes : [],
        params: cleanParams,
        analyzedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        includedAudioClip: Boolean(audioBase64),
      };

      setAiResult(analysis);
      engine.setAiUpdateStatus(
        autoApplyAI
          ? `AI Mastering applied: ${analysis.presetName}`
          : `AI Mastering ready: ${analysis.presetName}`
      );
      if (autoApplyAI) {
        setAutoEq((prev) => ({ ...prev, enabled: false }));
        setParamsBeforeAI({ ...paramsRef.current, eq32: [...paramsRef.current.eq32] });
        applyParamSet(cleanParams, analysis.presetName);
        if (isBypassed) {
          setIsBypassed(false);
          engine.setBypass(false);
        }
        showNotice(`Applied AI Master: ${analysis.presetName}`);
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Unable to complete AI analysis.';
      setAiError(errMsg);
      engine.setAiUpdateStatus(`AI Mastering error: ${errMsg}`);
    } finally {
      setCapturePhase('idle');
    }
  };

  const handleSaveCustomPreset = (name: string, presetParams: DSPParams, description: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const entry: Preset = {
      id: `custom-${Date.now()}`,
      name: trimmed,
      category: 'Custom',
      description: description.trim() || 'User-saved DSP mastering chain.',
      params: sanitizeDSPParams(presetParams),
    };
    const updated = [entry, ...customPresets];
    setCustomPresets(updated);
    saveCustomPresets(updated);
    setActivePresetName(entry.name);
    showNotice(`Saved preset "${entry.name}"`);
  };

  const handleDeleteCustomPreset = (id: string) => {
    const updated = customPresets.filter((p) => p.id !== id);
    setCustomPresets(updated);
    saveCustomPresets(updated);
  };

  const handleRenderOffline = async (applyEnhancement: boolean) => {
    const { blob, actualSampleRate } = await engine.renderOfflineWav(
      targetSampleRate,
      bitDepth,
      applyEnhancement
    );
    const baseName =
      inputMode === 'file' && fileInfo
        ? fileInfo.name.replace(/\.[^.]+$/, '')
        : 'sonora-demo-session';
    const suffix = applyEnhancement
      ? `enhanced-${Math.round(actualSampleRate / 1000)}k-${bitDepth}bit`
      : 'raw-reference';
    const filename = `${baseName}-${suffix}.wav`;
    triggerBlobDownload(blob, filename);
    showNotice(`Exported ${filename}`);
  };

  const allPresets = useMemo(
    () => [...customPresets, ...FACTORY_PRESETS],
    [customPresets]
  );

  const activeTrackName =
    inputMode === 'file' && fileInfo
      ? fileInfo.name
      : inputMode === 'live'
        ? 'Live Audio Input'
        : inputMode === 'stream'
          ? streamLabel || 'Browser Tab / System Audio Stream'
          : inputMode === 'direct'
            ? directTrack
              ? `${directTrack.title} — ${directTrack.artist}`
              : 'Direct Music — Pick a track or radio station'
            : 'Rhodes Groove — Built-In Demo Loop';

  const currentTrackKey = normalizeTrackKey(activeTrackName);
  const currentSongBinding = songBindings[currentTrackKey];

  const handleBindPresetToCurrentSong = useCallback(
    (presetId: string, presetName: string, vizHint?: string) => {
      const key = normalizeTrackKey(activeTrackName);
      setSongBindings((prev) => {
        const existing = prev[key];
        const next: Record<string, SongSyncBinding> = {
          ...prev,
          [key]: {
            trackKey: key,
            trackLabel: activeTrackName,
            presetId,
            presetName,
            vizStyle: vizHint || existing?.vizStyle || vizStyle,
            vizTheme: existing?.vizTheme || vizTheme,
            updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        };
        saveSongSyncBindings(next);
        return next;
      });
      showNotice(`Synced "${presetName}" to ${activeTrackName}`);
    },
    [activeTrackName, vizStyle, vizTheme, showNotice]
  );

  const handleSyncVisualToSong = useCallback(() => {
    const key = normalizeTrackKey(activeTrackName);
    const styleMeta = MILKDROP_STYLES.find((s) => s.id === vizStyle);
    setSongBindings((prev) => {
      const existing = prev[key];
      const next: Record<string, SongSyncBinding> = {
        ...prev,
        [key]: {
          trackKey: key,
          trackLabel: activeTrackName,
          presetId: existing?.presetId || activePresetId || '',
          presetName: existing?.presetName || activePresetName,
          vizStyle,
          vizTheme,
          updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      };
      saveSongSyncBindings(next);
      return next;
    });
    showNotice(`Synced "${styleMeta?.name || vizStyle}" visualizer to track`);
  }, [activeTrackName, activePresetId, activePresetName, vizStyle, vizTheme, showNotice]);

  const activePeaks = inputMode === 'file' ? fileInfo?.peaks ?? [] : demoPeaks;
  const isBufferMode = inputMode === 'demo' || inputMode === 'file';

  // Mini 32-band EQ SVG points for the Console tab preview
  const miniEqPoints = params.eq32
    .map((db, idx) => {
      const x = ((idx + 0.5) / EQ32_FREQUENCIES.length) * 320;
      const y = ((12 - db) / 24) * 68;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div
      className="relative min-h-screen flex flex-col text-[#F4F1EA]"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={handleDrop}
    >
      {/* Lightweight GPU-composited fluid aurora backdrop */}
      <div className="fluid-ambient" aria-hidden="true">
        <div className="fluid-orb fluid-orb-gold" />
        <div className="fluid-orb fluid-orb-sapphire" />
        <div className="fluid-orb fluid-orb-amber" />
      </div>

      <div className="relative z-10 min-h-screen flex flex-col">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aac"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleFilesAdded(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {isDraggingFile && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0C0D0F]/88 border-2 border-dashed border-[#E5A93B] m-4 rounded-lg pointer-events-none">
          <div className="text-center">
            <Upload className="w-8 h-8 text-[#E5A93B] mx-auto mb-2" />
            <p className="text-base font-semibold text-[#ECEEF2]">Drop audio files to queue in Sonora</p>
            <p className="text-xs text-[#9299A6] mt-1">FLAC, WAV, MP3, OGG, or M4A · Multiple files supported</p>
          </div>
        </div>
      )}

      {/* Top Studio Header: Liquid Smoked Glass + Champagne Gold 3-Zone Bar */}
      <header className="sticky top-0 z-30 glass-bar border-b">
        <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 h-15 flex items-center justify-between gap-3 sm:gap-8">
          <a
            href="#console"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('console');
            }}
            className="text-[#F4F1EA] whitespace-nowrap shrink-0 inline-flex items-baseline gap-2.5 group"
          >
            <span className="font-display text-[24px] font-semibold tracking-[0.16em] leading-none text-[#F7F3EA] group-hover:text-[#F1D79E] transition-colors">
              SONORA
            </span>
            <span className="hidden lg:inline text-[10px] font-mono font-normal tracking-[0.2em] text-[#D9B36C]/80 uppercase">
              HyperAcoustic 2.0
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-1 p-1 rounded-xl glass-well text-[12.5px] font-medium overflow-x-auto no-scrollbar">
            {(
              [
                ['quantum', 'Quantum Console'],
                ['console', 'Console'],
                ['sai', 'Acoustic Intelligence'],
                ['visuals', 'Visuals'],
                ['eq32', '32-Band EQ'],
                ['spatial', 'SARE 3D Cinema'],
                ['fx', 'Concert FX'],
                ['presets', 'Presets'],
              ] as Array<[WorkspaceTab, string]>
            ).map(([id, label]) => {
              const isCurrent = activeTab === id || (id === 'presets' && activeTab === 'noise');
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`px-3.5 py-1.5 rounded-lg transition-all whitespace-nowrap shrink-0 ${
                    isCurrent
                      ? 'bg-[#F4F1EA]/[0.10] text-[#F4F1EA] shadow-[inset_0_1px_0_rgba(255,249,236,0.18)] border border-[#D9B36C]/30'
                      : 'text-[#9F9A90] border border-transparent hover:text-[#F4F1EA] hover:bg-white/[0.04]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* SONORA True A/B — Hear the Difference (Global Master Power Switch) */}
            <div
              className="flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-2xl glass-well border border-white/10"
              title="SONORA True A/B — Hear the Difference (Shortcut: B)"
            >
              <button
                type="button"
                aria-pressed={enginePowered && !isBypassed}
                aria-label={
                  enginePowered && !isBypassed
                    ? 'Master Audio Engine ON — With Sonora. Press to bypass.'
                    : 'Master Audio Engine OFF — Without Sonora. Press to enable.'
                }
                onClick={handleToggleEnginePower}
                className="flex items-center gap-2 group focus:outline-none"
              >
                <span
                  className={`w-8 h-8 rounded-full flex items-center justify-center border transition-all duration-200 shrink-0 ${
                    enginePowered && !isBypassed
                      ? 'border-[#E6C580] bg-gradient-to-b from-[#E6C580]/35 to-[#B48A3E]/25 text-[#FFF3D1] shadow-[0_0_16px_rgba(217,179,108,0.48),inset_0_1px_0_rgba(255,248,225,0.45)]'
                      : 'border-white/20 bg-white/[0.06] text-[#9A958B] shadow-none'
                  }`}
                >
                  <Power className="w-4 h-4" />
                </span>
                <span className="hidden sm:flex flex-col items-start leading-tight text-left">
                  <span
                    className={`text-[8.5px] font-mono font-semibold tracking-[0.14em] uppercase ${
                      enginePowered && !isBypassed ? 'text-[#E6C580]' : 'text-[#8F8A80]'
                    }`}
                  >
                    {enginePowered && !isBypassed ? 'ENGINE ACTIVE' : 'ENGINE BYPASSED'}
                  </span>
                  <span className="text-[11px] font-medium text-[#F4F1EA] inline-flex items-center gap-1">
                    {enginePowered && !isBypassed ? 'With Sonora' : 'Without Sonora'}
                    <kbd className="hidden xl:inline px-1 py-px text-[9px] font-mono rounded bg-white/10 text-[#C8C3B8] border border-white/10">
                      B
                    </kbd>
                  </span>
                </span>
              </button>

              {/* Loudness Matched vs Actual Output (Fair A/B Comparison) */}
              <div className="hidden lg:flex items-center p-0.5 rounded-lg bg-black/40 border border-white/10 text-[9.5px] font-mono">
                <button
                  type="button"
                  onClick={() => handleChangeABCompareMode('loudness-matched')}
                  title={`Match perceived loudness between original and Sonora audio (current trim: ${loudnessMatchTrimDb >= 0 ? '+' : ''}${loudnessMatchTrimDb.toFixed(1)} dB)`}
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    abCompareMode === 'loudness-matched'
                      ? 'bg-[#D9B36C]/25 text-[#F7E3B5] border border-[#D9B36C]/40'
                      : 'text-[#8F8A80] hover:text-[#E4DFD4] border border-transparent'
                  }`}
                >
                  Matched
                  {abCompareMode === 'loudness-matched' && Math.abs(loudnessMatchTrimDb) >= 0.1 && (
                    <span className="ml-1 opacity-80">
                      {loudnessMatchTrimDb >= 0 ? '+' : ''}
                      {loudnessMatchTrimDb.toFixed(1)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeABCompareMode('actual-output')}
                  title="Compare original and Sonora at their configured actual output levels"
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    abCompareMode === 'actual-output'
                      ? 'bg-white/15 text-[#F4F1EA] border border-white/25'
                      : 'text-[#8F8A80] hover:text-[#E4DFD4] border border-transparent'
                  }`}
                >
                  Actual
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleTogglePlay()}
              aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
              className="md:hidden p-2 rounded-lg glass-chip text-[#F4F1EA]"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="gold-btn px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-[11px] sm:text-[12px] font-semibold tracking-wide whitespace-nowrap shrink-0"
            >
              <span className="sm:hidden">Export</span>
              <span className="hidden sm:inline">Export WAV</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Studio Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 flex flex-col gap-4 sm:gap-5">
        {/* Source & Transport Toolbar */}
        <section className="flex flex-col gap-3 rounded-2xl theater-panel px-3.5 sm:px-5 py-3.5 sm:py-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
            {/* Theatrical Source Tabs */}
            <div className="grid grid-cols-5 sm:flex sm:items-center gap-1 p-1 rounded-xl glass-well w-full sm:w-auto overflow-x-auto no-scrollbar">
              {(
                [
                  ['direct', 'Direct Music', 'Music', Globe],
                  ['demo', 'Cinematic Demo', 'Demo', Music],
                  ['live', 'Stage Input', 'Stage', Radio],
                  ['stream', 'Captures', 'Capture', MonitorSpeaker],
                  ['file', 'Audio Files', 'Files', FileAudio],
                ] as const
              ).map(([mode, fullLabel, shortLabel, Icon]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => void handleSwitchMode(mode)}
                  className={`px-2 sm:px-3 py-1.5 rounded-lg text-[10.5px] sm:text-[12px] font-medium transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
                    inputMode === mode
                      ? 'bg-[#D9B36C]/[0.16] text-[#F3DAA0] border border-[#D9B36C]/40 shadow-[inset_0_1px_0_rgba(255,248,228,0.18)]'
                      : 'text-[#9A958B] border border-transparent hover:text-[#F4F1EA] hover:bg-white/[0.04]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">{shortLabel}</span>
                  <span className="hidden sm:inline">{fullLabel}</span>
                </button>
              ))}
            </div>

            {/* Transport Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {((inputMode === 'file' && trackQueue.length > 1) ||
                (inputMode === 'direct' && directQueue.length > 1)) && (
                <button
                  type="button"
                  onClick={handlePrevTrack}
                  title="Previous track in queue"
                  aria-label="Previous track"
                  className="p-2 rounded-xl glass-chip text-[#C4BFB5] hover:text-[#F4F1EA] shrink-0"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleTogglePlay()}
                className={`px-4 py-2 rounded-xl text-[12px] font-semibold transition-all inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                  isPlaying
                    ? 'glass-chip text-[#F4F1EA]'
                    : 'bg-[#F4F1EA] hover:bg-white text-[#08090C] shadow-[0_4px_16px_rgba(244,241,234,0.18)]'
                }`}
              >
                {inputMode === 'live' ? (
                  isPlaying ? (
                    <>
                      <MicOff className="w-3.5 h-3.5" />
                      Stop Input
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5" />
                      Start Live Input
                    </>
                  )
                ) : inputMode === 'stream' ? (
                  isPlaying ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      Stop Capture
                    </>
                  ) : (
                    <>
                      <MonitorSpeaker className="w-3.5 h-3.5" />
                      Capture Tab Audio
                    </>
                  )
                ) : isPlaying ? (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    Play
                  </>
                )}
              </button>

              {((inputMode === 'file' && trackQueue.length > 1) ||
                (inputMode === 'direct' && directQueue.length > 1)) && (
                <button
                  type="button"
                  onClick={handleNextTrack}
                  title="Next track in queue"
                  aria-label="Next track"
                  className="p-2 rounded-xl glass-chip text-[#C4BFB5] hover:text-[#F4F1EA] shrink-0"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              )}

              {isBufferMode && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !isLooping;
                    setIsLooping(next);
                    engine.setLooping(next);
                  }}
                  title="Loop playback"
                  aria-pressed={isLooping}
                  className={`px-2.5 py-2 rounded-xl text-[12px] transition-all inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    isLooping
                      ? 'bg-white/[0.10] border border-white/[0.18] text-[#F4F1EA]'
                      : 'glass-chip text-[#9A958B] hover:text-[#F4F1EA]'
                  }`}
                >
                  <Repeat className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Loop</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => (isRecording ? handleStopRecording() : void handleStartRecording())}
                title="Record real-time processed output to WAV"
                className={`px-3 py-2 rounded-xl text-[12px] font-medium transition-all inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  isRecording
                    ? 'bg-[#E05A4F]/20 border border-[#E05A4F]/60 text-[#F4B4AE]'
                    : 'glass-chip text-[#C4BFB5] hover:text-[#F4F1EA]'
                }`}
              >
                {isRecording ? (
                  <>
                    <Square className="w-3 h-3 fill-current" />
                    <span className="font-mono tabular-nums">
                      Stop ({Math.floor(recordSeconds / 60)}:{(recordSeconds % 60).toString().padStart(2, '0')})
                    </span>
                  </>
                ) : (
                  <>
                    <Circle className="w-3 h-3 fill-[#E05A4F] text-[#E05A4F]" />
                    <span>Record</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleToggleMonitorMute}
                title={isMonitorMuted ? 'Unmute speaker monitor' : 'Mute speaker monitor'}
                aria-pressed={isMonitorMuted}
                className={`p-2 rounded-xl transition-all shrink-0 ${
                  isMonitorMuted
                    ? 'bg-[#D9B36C]/18 border border-[#D9B36C]/50 text-[#F1D79E]'
                    : 'glass-chip text-[#A49F95] hover:text-[#F4F1EA]'
                }`}
              >
                {isMonitorMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>

            {/* SONORA True A/B — Hear the Difference (Synced Transport Bar Strip) */}
            <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
              <div className="flex items-center gap-1 p-1 rounded-xl glass-well flex-1 sm:flex-none">
                <button
                  type="button"
                  onClick={() => {
                    setEnginePowered(false);
                    setIsBypassed(true);
                    engine.setEnginePowered(false);
                  }}
                  className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-[11px] sm:text-[12px] font-medium transition-all whitespace-nowrap shrink-0 ${
                    isBypassed || !enginePowered
                      ? 'bg-white/[0.14] border border-white/25 text-[#F4F1EA]'
                      : 'text-[#9A958B] border border-transparent hover:text-[#F4F1EA]'
                  }`}
                >
                  Without Sonora
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEnginePowered(true);
                    setIsBypassed(false);
                    engine.setEnginePowered(true);
                  }}
                  className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-[11px] sm:text-[12px] font-semibold transition-all whitespace-nowrap shrink-0 ${
                    !isBypassed && enginePowered
                      ? 'gold-btn'
                      : 'text-[#9A958B] border border-transparent hover:text-[#F4F1EA]'
                  }`}
                >
                  With Sonora
                </button>
              </div>

              <button
                type="button"
                onClick={() =>
                  handleChangeABCompareMode(
                    abCompareMode === 'loudness-matched' ? 'actual-output' : 'loudness-matched'
                  )
                }
                title="SONORA True A/B comparison mode: toggle between Loudness Matched (fair evaluation) and Actual Output"
                className="lg:hidden px-2.5 py-1.5 rounded-xl text-[10.5px] font-mono glass-chip border border-white/15 text-[#E4DFD4] whitespace-nowrap shrink-0"
              >
                {abCompareMode === 'loudness-matched' ? 'Loudness Matched' : 'Actual Output'}
              </button>

              {dspSuspended && (
                <span
                  title="Sonora DSP chain disconnected while bypassed to reduce CPU usage"
                  className="px-2 py-1 rounded-lg text-[10px] font-mono border border-white/10 bg-black/35 text-[#9F9A90] whitespace-nowrap"
                >
                  DSP Idle
                </span>
              )}

              <button
                type="button"
                aria-pressed={pureAudioMode}
                onClick={() => setPureAudioMode((v) => !v)}
                title="Disable nonessential 3D & canvas visual rendering while preserving full audio quality"
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-medium border transition-all whitespace-nowrap shrink-0 ${
                  pureAudioMode
                    ? 'border-[#eed091]/65 bg-[#d4af65]/20 text-[#fae7b5]'
                    : 'glass-chip text-[#b5aa95] hover:text-[#f4e8cd]'
                }`}
              >
                {pureAudioMode ? 'Pure Audio: ON' : 'Pure Audio'}
              </button>
            </div>
          </div>

          {/* Contextual Source Bar */}
          <div className="pt-3 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-4 text-[12px]">
            {inputMode === 'direct' && (
              <div className="flex flex-col gap-2.5 w-full">
                <DirectStreamPanel
                  activeTrack={directTrack}
                  isPlaying={isPlaying}
                  isLoadingTrack={isLoadingDirect}
                  onPlayTrack={(track, queue) => void handlePlayDirectTrack(track, queue)}
                  onTogglePlayPause={() => void handleTogglePlay()}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-[#D9B36C]">
                      <ShieldCheck className="w-3.5 h-3.5" /> StreamLock Buffer
                    </span>
                    <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-[#0E1014] border border-white/10 font-mono text-[10px]">
                      {(
                        ['automatic', 'low-latency', 'balanced', 'ultra-smooth'] as StreamLockProfile[]
                      ).map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => handleChangeStreamLockProfile(id)}
                          title={STREAMLOCK_PROFILES[id].description}
                          className={`px-2 py-0.5 rounded transition-colors whitespace-nowrap ${
                            streamLockProfile === id
                              ? 'bg-[#D9B36C]/25 text-[#F7E3B5] border border-[#D9B36C]/45'
                              : 'text-[#8F8A80] border border-transparent hover:text-[#F4F1EA]'
                          }`}
                        >
                          {STREAMLOCK_PROFILES[id].shortLabel}
                        </button>
                      ))}
                    </div>
                  </div>
                  <span className="text-[10.5px] font-mono text-[#9F9A90]">
                    {STREAMLOCK_PROFILES[streamLockProfile].avSyncNote}
                  </span>
                </div>
              </div>
            )}

            {inputMode === 'demo' && (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 w-full">
                <label className="inline-flex items-center gap-2 text-[#D2D6DF] font-medium shrink-0 select-none cursor-pointer">
                  <input
                    type="checkbox"
                    checked={degradation.enabled}
                    onChange={(e) => handleDegradationChange('enabled', e.target.checked)}
                    className="accent-[#6C849E] w-3.5 h-3.5"
                  />
                  <span>Simulate noisy source</span>
                </label>

                <div className={`flex flex-wrap items-center gap-x-6 gap-y-2 flex-1 min-w-[260px] ${!degradation.enabled ? 'opacity-40 pointer-events-none' : ''}`}>
                  <div className="flex items-center gap-2.5 min-w-[155px] flex-1 max-w-[220px]">
                    <span className="text-[#88909E] shrink-0">Hiss</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={degradation.tapeHiss}
                      onChange={(e) => handleDegradationChange('tapeHiss', Number(e.target.value))}
                      className="studio-fader"
                      style={{ '--fader-pct': `${degradation.tapeHiss}%`, '--fader-color': '#6C849E' } as React.CSSProperties}
                    />
                    <span className="font-mono tabular-nums text-[#C5CBD6] w-8 text-right">{degradation.tapeHiss}%</span>
                  </div>

                  <div className="flex items-center gap-2.5 min-w-[165px] flex-1 max-w-[220px]">
                    <span className="text-[#88909E] shrink-0">60Hz hum</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={degradation.mainsHum60}
                      onChange={(e) => handleDegradationChange('mainsHum60', Number(e.target.value))}
                      className="studio-fader"
                      style={{ '--fader-pct': `${degradation.mainsHum60}%`, '--fader-color': '#6C849E' } as React.CSSProperties}
                    />
                    <span className="font-mono tabular-nums text-[#C5CBD6] w-8 text-right">{degradation.mainsHum60}%</span>
                  </div>

                  <div className="flex items-center gap-2.5 min-w-[185px] flex-1 max-w-[240px]">
                    <span className="text-[#88909E] shrink-0">Cutoff</span>
                    <input
                      type="range"
                      min={3200}
                      max={18000}
                      step={200}
                      value={degradation.lowBitrateCutoff}
                      onChange={(e) => handleDegradationChange('lowBitrateCutoff', Number(e.target.value))}
                      className="studio-fader"
                      style={
                        {
                          '--fader-pct': `${((degradation.lowBitrateCutoff - 3200) / (18000 - 3200)) * 100}%`,
                          '--fader-color': '#6C849E',
                        } as React.CSSProperties
                      }
                    />
                    <span className="font-mono tabular-nums text-[#C5CBD6] w-11 text-right">
                      {(degradation.lowBitrateCutoff / 1000).toFixed(1)}k
                    </span>
                  </div>
                </div>

                <span className="text-[11px] text-[#7A8291] shrink-0">
                  Press <span className="font-mono text-[#B0B7C3]">B</span> for A/B
                </span>
              </div>
            )}

            {inputMode === 'live' && (
              <div className="flex flex-wrap items-center justify-between gap-4 w-full">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <label htmlFor="mic-select" className="text-[#88909E]">
                      Device
                    </label>
                    <select
                      id="mic-select"
                      value={selectedDeviceId}
                      onChange={(e) => void handleDeviceChange(e.target.value)}
                      className="rounded bg-[#0E1014] border border-[#262A33] px-2.5 py-1.5 text-[12px] text-[#ECEEF2] max-w-[240px] focus:outline-none focus:border-[#E5A93B]"
                    >
                      {audioDevices.length === 0 ? (
                        <option value="">Default system input</option>
                      ) : (
                        audioDevices.map((d, idx) => (
                          <option key={d.deviceId || idx} value={d.deviceId}>
                            {d.label || `Audio Input ${idx + 1}`}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <label className="inline-flex items-center gap-2 text-[#C5CBD6] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rawStudioMic}
                      onChange={(e) => void handleToggleRawMic(e.target.checked)}
                      className="accent-[#E5A93B] w-3.5 h-3.5"
                    />
                    <span>Bypass browser AGC / NS</span>
                  </label>
                </div>

                <div className="flex items-center gap-2.5 min-w-[180px]">
                  <span className="text-[#88909E] shrink-0">Input trim</span>
                  <input
                    type="range"
                    min={-18}
                    max={18}
                    step={0.5}
                    value={inputTrimDb}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      setInputTrimDb(v);
                      engine.setInputTrimDb(v);
                    }}
                    className="studio-fader"
                    style={{ '--fader-pct': `${((inputTrimDb + 18) / 36) * 100}%`, '--fader-color': '#E5A93B' } as React.CSSProperties}
                  />
                  <span className="font-mono tabular-nums text-[#ECEEF2] w-12 text-right">
                    {inputTrimDb > 0 ? `+${inputTrimDb.toFixed(1)}` : inputTrimDb.toFixed(1)} dB
                  </span>
                </div>

                <span className="text-[11px] text-[#7A8291]">
                  Use headphones or mute monitor to avoid acoustic feedback.
                </span>
              </div>
            )}

            {inputMode === 'stream' && (
              <div className="flex flex-col gap-2.5 w-full">
                <div className="flex flex-wrap items-center justify-between gap-4 w-full">
                  <div className="flex flex-wrap items-center gap-2 text-[#A49F95] min-w-0">
                    {streamLabel ? (
                      <>
                        <span className="text-[#F4F1EA] font-medium truncate max-w-[340px]">
                          {streamLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#48B884]">Live audio routed into DSP (video muted)</span>
                      </>
                    ) : (
                      <span>
                        Pick a Chrome/Edge tab (YouTube Music, JioSaavn, Spotify) and toggle{' '}
                        <span className="text-[#F4F1EA] font-medium">Also share tab audio</span> ON.
                      </span>
                    )}
                    {typeof window !== 'undefined' && window.self !== window.top && (
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 rounded-lg glass-chip border-[#D9B36C]/35 text-[#F1D79E] text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <span>Open in Full Tab</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 min-w-[180px]">
                    <span className="text-[#88909E] shrink-0">Input trim</span>
                    <input
                      type="range"
                      min={-18}
                      max={18}
                      step={0.5}
                      value={inputTrimDb}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        setInputTrimDb(v);
                        engine.setInputTrimDb(v);
                      }}
                      className="studio-fader"
                      style={{ '--fader-pct': `${((inputTrimDb + 18) / 36) * 100}%`, '--fader-color': '#E5A93B' } as React.CSSProperties}
                    />
                    <span className="font-mono tabular-nums text-[#ECEEF2] w-12 text-right">
                      {inputTrimDb > 0 ? `+${inputTrimDb.toFixed(1)}` : inputTrimDb.toFixed(1)} dB
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-[#D9B36C]">
                      <ShieldCheck className="w-3.5 h-3.5" /> StreamLock Buffer
                    </span>
                    <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-[#0E1014] border border-white/10 font-mono text-[10px]">
                      {(
                        ['automatic', 'low-latency', 'balanced', 'ultra-smooth'] as StreamLockProfile[]
                      ).map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => handleChangeStreamLockProfile(id)}
                          title={STREAMLOCK_PROFILES[id].description}
                          className={`px-2 py-0.5 rounded transition-colors whitespace-nowrap ${
                            streamLockProfile === id
                              ? 'bg-[#D9B36C]/25 text-[#F7E3B5] border border-[#D9B36C]/45'
                              : 'text-[#8F8A80] border border-transparent hover:text-[#F4F1EA]'
                          }`}
                        >
                          {STREAMLOCK_PROFILES[id].shortLabel}
                        </button>
                      ))}
                    </div>
                  </div>
                  <span className="text-[10.5px] font-mono text-[#9F9A90]">
                    {STREAMLOCK_PROFILES[streamLockProfile].avSyncNote}
                  </span>
                </div>
              </div>
            )}

            {inputMode === 'file' && (
              <div className="flex flex-col gap-2.5 w-full">
                <div className="flex flex-wrap items-center justify-between gap-3 w-full">
                  {fileInfo ? (
                    <div className="flex flex-wrap items-center gap-2 text-[#9299A6] min-w-0">
                      <span className="text-[#ECEEF2] font-medium truncate max-w-[320px]">
                        {fileInfo.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {(fileInfo.sampleRate / 1000).toFixed(1)} kHz
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{fileInfo.channels === 1 ? 'Mono' : `${fileInfo.channels} ch stereo`}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {Math.floor(fileInfo.duration / 60)}:
                        {Math.floor(fileInfo.duration % 60)
                          .toString()
                          .padStart(2, '0')}
                      </span>
                      {trackQueue.length > 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-[#E5A93B]">
                            Track {queueIndex + 1}/{trackQueue.length}
                          </span>
                        </>
                      )}
                      {params.replayGainEnabled && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-[#48B884]">
                            RG {trackReplayGainDb >= 0 ? `+${trackReplayGainDb.toFixed(1)}` : trackReplayGainDb.toFixed(1)} dB
                          </span>
                        </>
                      )}
                    </div>
                  ) : (
                    <span className="text-[#88909E]">
                      Drop FLAC, WAV, MP3, OGG, or M4A files anywhere to build a lossless queue with automatic per-song preset sync.
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded bg-[#1F232C] hover:bg-[#282D38] border border-[#323846] text-[#ECEEF2] text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{fileInfo ? 'Add tracks' : 'Choose audio files'}</span>
                  </button>
                </div>

                {trackQueue.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {trackQueue.map((file, idx) => {
                      const isCurrent = idx === queueIndex;
                      const isSynced = Boolean(songBindings[normalizeTrackKey(file.name)]);
                      return (
                        <div
                          key={`${file.name}-${idx}`}
                          className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] shrink-0 transition-colors ${
                            isCurrent
                              ? 'bg-[#222631] border-[#E5A93B]/60 text-[#ECEEF2]'
                              : 'bg-[#0E1014] border-[#222630] text-[#88909E] hover:text-[#ECEEF2]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void loadQueueTrack(idx)}
                            className="inline-flex items-center gap-1.5 max-w-[180px]"
                          >
                            <span className="font-mono tabular-nums text-[10px] opacity-70">
                              {idx + 1}.
                            </span>
                            <span className="truncate">{file.name.replace(/\.[^.]+$/, '')}</span>
                            {isSynced && (
                              <span
                                className="text-[10px] text-[#48B884]"
                                title="Preset synced to this track"
                              >
                                · Sync
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveFromQueue(idx)}
                            aria-label={`Remove ${file.name} from queue`}
                            className="text-[#636A78] hover:text-[#E05A4F] transition-colors"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {sourceError && (
            <p className="text-[12px] text-[#E05A4F]" role="alert">
              {sourceError}
            </p>
          )}
        </section>

        {perfState.userNotice && dismissedTierNoticeTier !== perfState.tier && (
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2 flex items-center justify-between gap-3 text-[11.5px] text-amber-100">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0" />
              <span className="font-mono text-[10px] uppercase tracking-wider text-amber-300 shrink-0">
                Tier {perfState.tier}
              </span>
              <span className="truncate">{perfState.userNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setDismissedTierNoticeTier(perfState.tier)}
              aria-label="Dismiss adaptive performance notice"
              className="p-1 text-amber-200/80 hover:text-amber-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Primary Focal Anchor: Interactive 3D Cinema Soundstage & Real-Time Acoustic Analyzer */}
        <section
          className={`rounded-2xl theater-panel p-3.5 sm:p-5 flex-col gap-3 ${
            activeTab === 'visuals' ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#9D988E] min-w-0">
              <span className="font-semibold text-[#F2EFE9] truncate">{activeTrackName}</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#EED091]">{activePresetName}</span>
              {currentSongBinding && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#48B884]">Song Synced</span>
                </>
              )}
              {autoEq.enabled && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#D9B36C]">Theater Auto-EQ: {autoEq.detectedGenre}</span>
                </>
              )}
              {sareState.enabled && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#EED091]">
                    SARE 1.0 · Seat {sareState.selectedSeatId}
                  </span>
                </>
              )}
              {params.spatialEnabled && params.orbit8DEnabled && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#EED091]">8D Orbit</span>
                </>
              )}
              {params.concertMode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#EED091]">Concert Hall</span>
                </>
              )}
              {statusNotice && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#F2EFE9]">{statusNotice}</span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 max-w-full">
              {(heroView === 'spectrum' || heroView === 'waveform') && (
                <div className="flex items-center gap-3 text-[11px] text-[#9D988E]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showRawOverlay}
                      onChange={(e) => setShowRawOverlay(e.target.checked)}
                      className="accent-[#6C849E] w-3 h-3"
                    />
                    <span className="inline-block w-2.5 h-[2px] bg-[#6C849E]" />
                    <span>Bypass</span>
                  </label>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-2.5 h-[2px] bg-[#D9B36C]" />
                    <span>SARE 3D</span>
                  </span>
                </div>
              )}

              <div className="flex items-center gap-0.5 p-1 rounded-xl glass-well overflow-x-auto no-scrollbar max-w-full">
                {(
                  [
                    ['soundstage', '3D Cinema'],
                    ['spectrum', 'Spectrum'],
                    ['waveform', 'Waveform'],
                    ['spectrogram', 'Spectrogram'],
                    ['vectorscope', 'Phase'],
                  ] as Array<['soundstage' | VisualizerMode, string]>
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setHeroView(m)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all whitespace-nowrap shrink-0 ${
                      heroView === m
                        ? 'bg-[#D9B36C]/[0.16] text-[#F3DAA0] border border-[#D9B36C]/35'
                        : 'text-[#9A958B] border border-transparent hover:text-[#F4F1EA]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setActiveTab('visuals')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                    activeTab === 'visuals'
                      ? 'gold-btn font-semibold'
                      : 'text-[#E5C580] hover:bg-white/[0.06]'
                  }`}
                >
                  <Activity className="w-3 h-3" />
                  <span>640+ Visuals</span>
                </button>
              </div>
            </div>
          </div>

          {heroView === 'soundstage' ? (
            <div className="flex flex-col gap-2.5">
              <CinemaAuditorium3D
                state={sareState}
                acoustics={sareAcoustics}
                readMeters={readSAREMeters}
                isPlaying={isPlaying}
                isEnhanced={enginePowered && !isBypassed}
                compact
                pureAudioMode={pureAudioMode}
                perfTier={perfState}
                forceShow3D={forceShow3D}
                onForceResume3D={() => setForceShow3D(true)}
                onTogglePureAudioMode={() => setPureAudioMode((v) => !v)}
                onSelectSeat={handleSelectSARESeat}
                onSelectSpeaker={handleSelectSARESpeaker}
                onMoveSpeaker={handleMoveSARESpeaker}
                onChangeCameraMode={handleChangeSARECamera}
                onToggleViz={handleToggleSAREViz}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSareState((p) => ({ ...p, enabled: !p.enabled }))}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[10px] font-semibold transition-all ${
                      sareState.enabled
                        ? 'border-[#eed091]/65 bg-[#d4af65]/20 text-[#fae7b5]'
                        : 'border-white/15 bg-white/5 text-[#a99d88]'
                    }`}
                  >
                    SARE 2.0: {sareState.enabled ? 'ON' : 'OFF'}
                  </button>
                  <select
                    aria-label="Listening mode"
                    value={sareState.activeMode}
                    onChange={(e) => handleApplyListeningMode(e.target.value as ListeningModeId)}
                    className="rounded-lg border border-white/15 bg-[#121118] px-2.5 py-1 text-[11px] text-[#f2e5c9] outline-none focus:border-[#eed091]/60"
                  >
                    {LISTENING_MODES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <span className="hidden font-mono text-[10px] text-[#a59983] sm:inline">
                    63 Seats · 16 Virtual Speakers · 343 m/s
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('spatial')}
                  className="rounded-lg border border-[#e6c88a]/35 bg-[#e6c88a]/10 px-2.5 py-1 text-[11px] font-medium text-[#f5dfb0] hover:bg-[#e6c88a]/20"
                >
                  Open Full Cinema Controls →
                </button>
              </div>
            </div>
          ) : (
            <AnalyzerCanvas
              engine={engine}
              mode={heroView}
              params={params}
              isBypassed={isBypassed}
              isActive={isPlaying}
              showRawOverlay={showRawOverlay}
              perfTier={perfState}
            />
          )}

          {isBufferMode && (
            <WaveformScrubber
              peaks={activePeaks}
              currentTime={playbackPos.current}
              duration={playbackPos.duration}
              onSeek={(t) => {
                engine.seekBuffer(t);
                setPlaybackPos((p) => ({ ...p, current: t }));
              }}
              isBypassed={isBypassed}
            />
          )}

          {inputMode === 'direct' && directTrack && !directTrack.isLive && playbackPos.duration > 0 && (
            <div className="flex items-center gap-3 px-1">
              <span className="font-mono text-[11px] tabular-nums text-[#A49F95] w-10 shrink-0">
                {Math.floor(playbackPos.current / 60)}:
                {Math.floor(playbackPos.current % 60).toString().padStart(2, '0')}
              </span>
              <input
                type="range"
                aria-label="Seek direct stream track"
                min={0}
                max={playbackPos.duration}
                step={0.5}
                value={Math.min(playbackPos.current, playbackPos.duration)}
                onChange={(e) => {
                  const t = parseFloat(e.target.value);
                  engine.seekMediaElement(t);
                  setPlaybackPos((p) => ({ ...p, current: t }));
                }}
                className="studio-fader"
                style={
                  {
                    '--fader-pct': `${(Math.min(playbackPos.current, playbackPos.duration) / Math.max(1, playbackPos.duration)) * 100}%`,
                    '--fader-color': isBypassed ? '#7B95B2' : '#D9B36C',
                  } as React.CSSProperties
                }
              />
              <span className="font-mono text-[11px] tabular-nums text-[#8E897F] w-10 text-right shrink-0">
                {Math.floor(playbackPos.duration / 60)}:
                {Math.floor(playbackPos.duration % 60).toString().padStart(2, '0')}
              </span>
            </div>
          )}

          <MeterBridge meters={meters} isBypassed={isBypassed} />
        </section>

        {/* Active Workspace Section */}
        {activeTab === 'console' && (
          <div className="grid grid-cols-1 xl:grid-cols-[1fr_340px] gap-4 sm:gap-5 items-stretch">
            <section className="rounded-2xl theater-panel flex flex-col overflow-hidden">
              <div className="px-4 sm:px-5 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <h1 className="text-[15px] font-semibold text-[#F4F1EA] tracking-wide">Cinema Mastering Chain</h1>
                  <span className="text-[12px] text-[#9A958B] hidden sm:inline">
                    Denoise → Upscale → 32-Band EQ → Stage FX → SARE 1.0 3D
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={autoEq.enabled}
                    onClick={() => {
                      const next = !autoEq.enabled;
                      setAutoEq((prev) => ({ ...prev, enabled: next }));
                      if (next) showNotice('Theater Auto-EQ adapting sub-bass, warmth & air');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold transition-all whitespace-nowrap shrink-0 ${
                      autoEq.enabled
                        ? 'gold-btn'
                        : 'glass-chip text-[#F1D79E] border-[#D9B36C]/30'
                    }`}
                  >
                    {autoEq.enabled ? 'Theater Auto-EQ: On' : 'Enable Theater Auto-EQ'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={params.concertMode}
                    onClick={() => handleToggleConcertMode(!params.concertMode)}
                    className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold transition-all whitespace-nowrap shrink-0 ${
                      params.concertMode
                        ? 'gold-btn'
                        : 'glass-chip text-[#D4CFC5] hover:text-[#F4F1EA]'
                    }`}
                  >
                    {params.concertMode ? 'Concert Hall: On' : 'Concert Hall'}
                  </button>
                  <select
                    aria-label="Quick load preset"
                    value={allPresets.find((p) => p.name === activePresetName)?.id || ''}
                    onChange={(e) => {
                      const found = allPresets.find((p) => p.id === e.target.value);
                      if (found) {
                        setAutoEq((prev) => ({ ...prev, enabled: false }));
                        applyParamSet(found.params, found.name);
                      }
                    }}
                    className="rounded-xl glass-well px-2.5 py-1.5 text-[12px] text-[#F4F1EA] focus:outline-none focus:border-[#D9B36C]/60"
                  >
                    <option value="" disabled className="bg-[#0E1016]">
                      Custom chain
                    </option>
                    {allPresets.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#0E1016]">
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setAutoEq((prev) => ({ ...prev, enabled: false }));
                      applyParamSet({ ...FLAT_DSP_PARAMS, eq32: makeFlatEq32() }, 'Flat Reference');
                    }}
                    title="Reset all controls to flat"
                    className="px-2.5 py-1.5 rounded-xl glass-chip text-[12px] text-[#A49F95] hover:text-[#F4F1EA] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset
                  </button>
                </div>
              </div>

              {/* Quick Theatrical Acoustic Presets Bar */}
              <div className="px-4 sm:px-5 py-2.5 border-b glass-strip flex items-center gap-2 overflow-x-auto no-scrollbar">
                <span className="text-[11px] font-mono text-[#9A958B] whitespace-nowrap shrink-0 mr-1">
                  Stage Presets
                </span>
                {FACTORY_PRESETS.slice(0, 6).map((preset) => {
                  const isSelected = activePresetName === preset.name;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setAutoEq((prev) => ({ ...prev, enabled: false }));
                        applyParamSet(preset.params, preset.name, preset.id);
                        if (isBypassed) {
                          setIsBypassed(false);
                          engine.setBypass(false);
                        }
                        showNotice(`Loaded ${preset.name}`);
                      }}
                      className={`px-3 py-1 rounded-lg text-[11px] font-medium transition-all whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'bg-[#D9B36C]/[0.20] border border-[#D9B36C]/65 text-[#F8E2AF] shadow-[inset_0_1px_0_rgba(255,248,225,0.22)]'
                          : 'glass-chip text-[#D0CBBF] hover:text-[#F4F1EA]'
                      }`}
                    >
                      {preset.name}
                    </button>
                  );
                })}
              </div>

              {/* Luxury 4-Knob Rotary Stage & Atmosphere FX Rack */}
              <StageAtmosphereRack
                params={params}
                onUpdateParam={updateParam}
                onBatchUpdate={batchUpdateParams}
              />

              {/* Poweramp Lossless Engine Quick Strip: DVC Preamp, Tone Bass/Treble, Balance L/R & ReplayGain */}
              <div className="px-5 py-3.5 border-b glass-strip flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2 text-[#9299A6]">
                    <span className="font-semibold text-[#ECEEF2]">Lossless Audio Engine</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Float32 Internal · {(engine.getSampleRate() / 1000).toFixed(1)} kHz
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-[#C5CBD6] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={params.replayGainEnabled}
                      onChange={(e) => updateParam('replayGainEnabled', e.target.checked)}
                      className="accent-[#48B884] w-3.5 h-3.5"
                    />
                    <span>ReplayGain (-14 dBFS)</span>
                    {params.replayGainEnabled && inputMode === 'file' && fileInfo && (
                      <span className="font-mono tabular-nums text-[#48B884]">
                        {trackReplayGainDb >= 0
                          ? `+${trackReplayGainDb.toFixed(1)}`
                          : trackReplayGainDb.toFixed(1)}{' '}
                        dB
                      </span>
                    )}
                  </label>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-2.5">
                  <StudioFader
                    label="DVC Preamp"
                    value={params.preampDb}
                    min={-12}
                    max={12}
                    step={0.5}
                    defaultValue={0}
                    formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                    onChange={(v) => updateParam('preampDb', v)}
                  />
                  <StudioFader
                    label="Tone Bass (90Hz)"
                    value={params.toneBassDb}
                    min={-10}
                    max={10}
                    step={0.5}
                    defaultValue={0}
                    formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                    onChange={(v) => updateParam('toneBassDb', v)}
                  />
                  <StudioFader
                    label="Tone Treble (8.5k)"
                    value={params.toneTrebleDb}
                    min={-10}
                    max={10}
                    step={0.5}
                    defaultValue={0}
                    formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                    onChange={(v) => updateParam('toneTrebleDb', v)}
                  />
                  <StudioFader
                    label="Balance L / R"
                    value={params.balance}
                    min={-1}
                    max={1}
                    step={0.02}
                    defaultValue={0}
                    accentColor="#48B884"
                    formatValue={(v) =>
                      Math.abs(v) < 0.02
                        ? 'Center'
                        : v < 0
                          ? `L ${Math.round(Math.abs(v) * 100)}%`
                          : `R ${Math.round(v * 100)}%`
                    }
                    onChange={(v) => updateParam('balance', v)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/[0.07] flex-1">
                {/* Column 1: Noise Reduction */}
                <div className="p-5 flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[13px] font-semibold text-[#ECEEF2]">01. Noise Reduction</h2>
                    <button
                      type="button"
                      onClick={() => void handleLearnNoiseProfile()}
                      className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        isLearningNoise
                          ? 'bg-[#6C849E]/25 border-[#6C849E] text-[#ECEEF2]'
                          : 'bg-[#1A1D23] border-[#2C313D] text-[#B0B7C3] hover:text-[#ECEEF2]'
                      }`}
                    >
                      {isLearningNoise ? 'Learning...' : 'Learn floor'}
                    </button>
                  </div>

                  <StudioFader
                    label="Adaptive denoise"
                    value={params.noiseReduction}
                    min={0}
                    max={100}
                    unit="%"
                    defaultValue={0}
                    accentColor="#6C849E"
                    onChange={(v) => updateParam('noiseReduction', v)}
                  />
                  <StudioFader
                    label="Gate threshold"
                    value={params.noiseGateThreshold}
                    min={-80}
                    max={-20}
                    unit=" dB"
                    defaultValue={-48}
                    accentColor="#6C849E"
                    onChange={(v) => updateParam('noiseGateThreshold', v)}
                  />
                  <StudioFader
                    label="Dynamic hiss smooth"
                    value={params.hissSmooth}
                    min={0}
                    max={100}
                    unit="%"
                    defaultValue={0}
                    accentColor="#6C849E"
                    onChange={(v) => updateParam('hissSmooth', v)}
                  />
                  <StudioFader
                    label="Rumble high-pass"
                    value={params.highPassHz}
                    min={20}
                    max={160}
                    unit=" Hz"
                    defaultValue={20}
                    accentColor="#6C849E"
                    onChange={(v) => updateParam('highPassHz', v)}
                  />

                  <div className="flex flex-col gap-2 pt-1">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="font-medium text-[#D2D6DF]">Mains de-hum</span>
                      <div className="flex items-center gap-0.5 p-0.5 rounded bg-[#0E1014] border border-[#222630]">
                        {(['off', '50hz', '60hz'] as DeHumMode[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => updateParam('deHumMode', m)}
                            className={`px-2 py-0.5 rounded text-[11px] font-mono transition-colors ${
                              params.deHumMode === m
                                ? 'bg-[#253040] text-[#ECEEF2]'
                                : 'text-[#7A8291] hover:text-[#ECEEF2]'
                            }`}
                          >
                            {m === 'off' ? 'Off' : m.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    </div>
                    <StudioFader
                      label="Notch depth"
                      value={params.deHumAmount}
                      min={0}
                      max={100}
                      unit="%"
                      defaultValue={0}
                      accentColor="#6C849E"
                      disabled={params.deHumMode === 'off'}
                      onChange={(v) => updateParam('deHumAmount', v)}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('noise')}
                    className="mt-auto pt-2 text-[11px] text-[#8FA5BE] hover:text-[#ECEEF2] inline-flex items-center gap-1 self-start transition-colors"
                  >
                    <span>Open Noise Lab</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>

                {/* Column 2: Audio Quality Upscaling */}
                <div className="p-5 flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[13px] font-semibold text-[#ECEEF2]">02. Audio Upscaling</h2>
                    <span className="font-mono text-[11px] text-[#E5A93B] tabular-nums">
                      {(targetSampleRate / 1000).toFixed(0)}k / {bitDepth}b
                    </span>
                  </div>

                  <StudioFader
                    label="Harmonic exciter"
                    value={params.exciterDrive}
                    min={0}
                    max={100}
                    unit="%"
                    defaultValue={0}
                    hint="Synthesizes 2nd & 3rd upper harmonics"
                    onChange={(v) => updateParam('exciterDrive', v)}
                  />
                  <StudioFader
                    label="Exciter crossover"
                    value={params.exciterFreq}
                    min={2000}
                    max={8000}
                    step={100}
                    defaultValue={4000}
                    formatValue={(v) => `${(v / 1000).toFixed(1)} kHz`}
                    onChange={(v) => updateParam('exciterFreq', v)}
                  />
                  <StudioFader
                    label="Air & brilliance"
                    value={params.airBoostDb}
                    min={0}
                    max={10}
                    step={0.1}
                    defaultValue={0}
                    formatValue={(v) => `+${v.toFixed(1)} dB`}
                    onChange={(v) => updateParam('airBoostDb', v)}
                  />
                  <StudioFader
                    label="Sub-bass reconstruct"
                    value={params.subHarmonic}
                    min={0}
                    max={100}
                    unit="%"
                    defaultValue={0}
                    onChange={(v) => updateParam('subHarmonic', v)}
                  />
                  <StudioFader
                    label="Transient clarity"
                    value={params.clarityAmount}
                    min={0}
                    max={100}
                    unit="%"
                    defaultValue={0}
                    onChange={(v) => updateParam('clarityAmount', v)}
                  />

                  <div className="pt-2 border-t border-[#1D2027] flex flex-col gap-2 mt-auto">
                    <span className="text-[12px] text-[#9299A6]">Export resample rate</span>
                    <div className="grid grid-cols-3 gap-1 p-0.5 rounded bg-[#0E1014] border border-[#222630]">
                      {([44100, 48000, 96000] as TargetSampleRate[]).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setTargetSampleRate(r)}
                          className={`py-1 rounded text-[11px] font-mono tabular-nums transition-colors ${
                            targetSampleRate === r
                              ? 'bg-[#222631] text-[#E5A93B]'
                              : 'text-[#7A8291] hover:text-[#ECEEF2]'
                          }`}
                        >
                          {(r / 1000).toFixed(1)}k
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Column 3: 32-Band EQ Preview, Spatial 3D/8D, Dynamics & Stereo */}
                <div className="p-5 flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[13px] font-semibold text-[#ECEEF2]">03. EQ, 3D & Master</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('eq32')}
                      className="text-[11px] text-[#E5A93B] hover:text-[#F2C872] inline-flex items-center gap-0.5 whitespace-nowrap"
                    >
                      <span>32-Band EQ</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Interactive Mini 32-Band Curve Preview */}
                  <button
                    type="button"
                    onClick={() => setActiveTab('eq32')}
                    title="Click to open full 32-band graphic equalizer"
                    className="group relative w-full h-[74px] rounded bg-[#0E1014] border border-[#222630] hover:border-[#E5A93B]/60 overflow-hidden transition-colors text-left"
                  >
                    <div className="absolute left-0 right-0 top-1/2 h-px bg-white/10" />
                    <svg viewBox="0 0 320 68" preserveAspectRatio="none" className="w-full h-full">
                      <polygon
                        points={`0,34 ${miniEqPoints} 320,34`}
                        fill={autoEq.enabled ? '#48B884' : '#E5A93B'}
                        fillOpacity={0.16}
                      />
                      <polyline
                        points={miniEqPoints}
                        fill="none"
                        stroke={autoEq.enabled ? '#48B884' : '#E5A93B'}
                        strokeWidth={1.8}
                      />
                    </svg>
                    <span className="absolute bottom-1 left-2 font-mono text-[9px] text-[#7A8291]">
                      20 Hz — 20 kHz {autoEq.enabled ? '· Auto-EQ' : ''}
                    </span>
                    <span className="absolute top-1 right-2 text-[9px] text-[#88909E] group-hover:text-[#ECEEF2]">
                      Edit curve
                    </span>
                  </button>

                  {/* Quick Spatial & FX switches */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      aria-pressed={params.spatialEnabled}
                      onClick={() => updateParam('spatialEnabled', !params.spatialEnabled)}
                      className={`py-1.5 px-2.5 rounded text-[11px] font-medium border transition-colors whitespace-nowrap ${
                        params.spatialEnabled
                          ? 'bg-[#E5A93B]/18 border-[#E5A93B]/60 text-[#F2C872]'
                          : 'bg-[#0E1014] border-[#222630] text-[#9299A6] hover:text-[#ECEEF2]'
                      }`}
                    >
                      3D HRTF: {params.spatialEnabled ? 'On' : 'Off'}
                    </button>
                    <button
                      type="button"
                      aria-pressed={params.orbit8DEnabled}
                      onClick={() => {
                        const next = !params.orbit8DEnabled;
                        setParams((prev) => {
                          const updated = {
                            ...prev,
                            spatialEnabled: next ? true : prev.spatialEnabled,
                            orbit8DEnabled: next,
                          };
                          engine.updateParams(updated);
                          return updated;
                        });
                      }}
                      className={`py-1.5 px-2.5 rounded text-[11px] font-medium border transition-colors whitespace-nowrap ${
                        params.orbit8DEnabled
                          ? 'bg-[#E5A93B]/18 border-[#E5A93B]/60 text-[#F2C872]'
                          : 'bg-[#0E1014] border-[#222630] text-[#9299A6] hover:text-[#ECEEF2]'
                      }`}
                    >
                      8D Orbit: {params.orbit8DEnabled ? 'On' : 'Off'}
                    </button>
                  </div>

                  <StudioFader
                    label="Sub-bass punch"
                    value={params.subBassPunch}
                    min={0}
                    max={100}
                    unit="%"
                    defaultValue={0}
                    onChange={(v) => updateParam('subBassPunch', v)}
                  />
                  <StudioFader
                    label="Concert ambience"
                    value={params.reverbMix}
                    min={0}
                    max={100}
                    unit="%"
                    defaultValue={0}
                    onChange={(v) => {
                      setParams((prev) => {
                        const updated = {
                          ...prev,
                          reverbEnv: v > 0 && prev.reverbEnv === 'dry' ? 'stadium' : prev.reverbEnv,
                          reverbMix: v,
                        };
                        engine.updateParams(updated);
                        return updated;
                      });
                    }}
                  />

                  <div className="pt-2 border-t border-[#1D2027] flex flex-col gap-3">
                    <StudioFader
                      label="Glue comp threshold"
                      value={params.compThreshold}
                      min={-36}
                      max={0}
                      unit=" dB"
                      defaultValue={-18}
                      accentColor="#48B884"
                      onChange={(v) => updateParam('compThreshold', v)}
                    />
                    <StudioFader
                      label="Stereo width (M/S)"
                      value={params.stereoWidth}
                      min={50}
                      max={170}
                      unit="%"
                      defaultValue={100}
                      accentColor="#48B884"
                      onChange={(v) => updateParam('stereoWidth', v)}
                    />
                    <StudioFader
                      label="Output trim"
                      value={params.outputGainDb}
                      min={-6}
                      max={6}
                      step={0.1}
                      defaultValue={0}
                      accentColor="#48B884"
                      formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                      onChange={(v) => updateParam('outputGainDb', v)}
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* Right Sidebar: AI Mastering Engineer + Continuous AI Auto-EQ */}
            <AIEngineerPanel
              isAnalyzing={capturePhase !== 'idle'}
              capturePhase={capturePhase}
              error={aiError}
              result={aiResult}
              autoApply={autoApplyAI}
              onToggleAutoApply={setAutoApplyAI}
              onRunAnalysis={(g) => void handleRunAIAnalysis(g)}
              onApplyParams={(p, label) => {
                setAutoEq((prev) => ({ ...prev, enabled: false }));
                setParamsBeforeAI({ ...params, eq32: [...params.eq32] });
                applyParamSet(p, label || 'AI Master');
                if (isBypassed) {
                  setIsBypassed(false);
                  engine.setBypass(false);
                }
                showNotice(`Applied ${label || 'AI Master'}`);
              }}
              onSaveAsPreset={handleSaveCustomPreset}
              onRevertBeforeAI={() => {
                if (paramsBeforeAI) {
                  applyParamSet(paramsBeforeAI, 'Previous');
                  setParamsBeforeAI(null);
                  showNotice('Reverted to previous DSP chain');
                }
              }}
              canRevert={paramsBeforeAI !== null}
              hasActiveSignal={isPlaying}
              autoEq={autoEq}
              onToggleAutoEq={(enabled) => {
                setAutoEq((prev) => ({ ...prev, enabled }));
                if (enabled) showNotice('AI Auto-EQ morphing enabled');
              }}
              onOpenEqTab={() => setActiveTab('eq32')}
            />
          </div>
        )}

        {activeTab === 'visuals' && (
          <MilkdropVisualizer
            engine={engine}
            styleId={vizStyle}
            onChangeStyle={setVizStyle}
            themeId={vizTheme}
            onChangeTheme={setVizTheme}
            isActive={isPlaying}
            isBypassed={isBypassed}
            trackName={activeTrackName}
            presetName={activePresetName}
            tempoRate={params.tempoRate}
            onTogglePlay={() => void handleTogglePlay()}
            onPrevTrack={
              (inputMode === 'file' && trackQueue.length > 1) ||
              (inputMode === 'direct' && directQueue.length > 1)
                ? handlePrevTrack
                : undefined
            }
            onNextTrack={
              (inputMode === 'file' && trackQueue.length > 1) ||
              (inputMode === 'direct' && directQueue.length > 1)
                ? handleNextTrack
                : undefined
            }
            onSyncVisualToSong={handleSyncVisualToSong}
            perfTier={perfState}
          />
        )}

        {activeTab === 'eq32' && (
          <GraphicEQ32Panel
            eq32={params.eq32}
            onChangeEq32={handleChangeEq32}
            autoEq={autoEq}
            onToggleAutoEq={(enabled) => {
              setAutoEq((prev) => ({ ...prev, enabled }));
              if (enabled) showNotice('AI Auto-EQ continuously tracking FFT balance');
            }}
            onChangeAutoEqStrength={(strength) =>
              setAutoEq((prev) => ({ ...prev, strength }))
            }
            onChangeAutoEqSpeed={(speed: AutoEQSpeed) =>
              setAutoEq((prev) => ({ ...prev, speed }))
            }
            isBypassed={isBypassed}
          />
        )}

        {activeTab === 'quantum' && (
          <QuantumConsole
            engine={engine}
            sareState={sareState}
            acoustics={sareAcoustics}
            dspParams={params}
            saiState={saiState}
            meters={meters}
            limiterStats={limiterStats}
            isPlaying={isPlaying}
            enginePowered={enginePowered}
            isBypassed={isBypassed}
            abCompareMode={abCompareMode}
            loudnessMatchTrimDb={loudnessMatchTrimDb}
            isMonitorMuted={isMonitorMuted}
            monoCheck={monoCheck}
            pureAudioMode={pureAudioMode}
            performanceMode={quantumPerfMode}
            streamLockProfile={streamLockProfile}
            onChangeStreamLockProfile={handleChangeStreamLockProfile}
            perfTier={perfState}
            onChangePerformanceMode={handleChangeQuantumPerfMode}
            onToggleEnginePowered={handleToggleEnginePower}
            onChangeABCompareMode={handleChangeABCompareMode}
            onToggleBypass={handleToggleBypass}
            onToggleMonitorMute={handleToggleMonitorMute}
            onToggleMonoCheck={handleToggleMonoCheck}
            onTogglePureAudioMode={() => setPureAudioMode((v) => !v)}
            onChangeSareState={setSareState}
            onChangeDspParams={(next) => {
              const clean = sanitizeDSPParams(next);
              setParams(clean);
              engine.updateParams(clean);
            }}
            onChangeSaiState={handleChangeSaiState}
            onLoadQuantumScene={handleLoadQuantumScene}
            onSelectSeat={handleSelectSARESeat}
            onOpenFull3D={() => setActiveTab('spatial')}
          />
        )}

        {activeTab === 'sai' && (
          <AcousticCommandCenter
            engine={engine}
            sareState={sareState}
            acoustics={sareAcoustics}
            dspParams={params}
            saiState={saiState}
            meters={meters}
            limiterStats={{
              reductionDb: limiterStats.reductionDb,
              clipped: limiterStats.clippedSamples,
              isLookahead: limiterStats.isLookaheadWorklet,
            }}
            isPlaying={isPlaying}
            isEnhanced={enginePowered && !isBypassed}
            enginePowered={enginePowered}
            pureAudioMode={pureAudioMode}
            streamLockProfile={streamLockProfile}
            onChangeStreamLockProfile={handleChangeStreamLockProfile}
            perfTier={perfState}
            forceShow3D={forceShow3D}
            onForceResume3D={() => setForceShow3D(true)}
            onToggleEnginePowered={handleToggleEnginePower}
            onTogglePureAudioMode={() => setPureAudioMode((v) => !v)}
            onChangeSareState={setSareState}
            onChangeDspParams={(next) => {
              const clean = sanitizeDSPParams(next);
              setParams(clean);
              engine.updateParams(clean);
            }}
            onChangeSaiState={handleChangeSaiState}
            onSelectSeat={handleSelectSARESeat}
            onMoveSpeaker={handleMoveSARESpeaker}
            onChangeCameraMode={handleChangeSARECamera}
            onToggleViz={handleToggleSAREViz}
          />
        )}

        {activeTab === 'spatial' && (
          <div className="flex flex-col gap-4 sm:gap-5">
            <CinemaAuditorium3D
              state={sareState}
              acoustics={sareAcoustics}
              readMeters={readSAREMeters}
              isPlaying={isPlaying}
              isEnhanced={enginePowered && !isBypassed}
              pureAudioMode={pureAudioMode}
              perfTier={perfState}
              forceShow3D={forceShow3D}
              onForceResume3D={() => setForceShow3D(true)}
              onTogglePureAudioMode={() => setPureAudioMode((v) => !v)}
              onSelectSeat={handleSelectSARESeat}
              onSelectSpeaker={handleSelectSARESpeaker}
              onMoveSpeaker={handleMoveSARESpeaker}
              onChangeCameraMode={handleChangeSARECamera}
              onToggleViz={handleToggleSAREViz}
            />
            <SAREControlSuite
              state={sareState}
              acoustics={sareAcoustics}
              speakerMeters={sareSpeakerMeters}
              isPlaying={isPlaying}
              limiterStats={limiterStats}
              onLoadCustomBrir={handleLoadCustomBrir}
              onChangeState={setSareState}
              onApplyListeningMode={handleApplyListeningMode}
            />
            <details className="rounded-2xl theater-panel p-4">
              <summary className="cursor-pointer select-none text-xs font-semibold tracking-wide text-[#e5cfa0]">
                Legacy Stereo 8D Orbit &amp; Spatial Width Controls
              </summary>
              <div className="mt-4">
                <Spatial3DPanel
                  params={params}
                  liveOrbitAzimuthDeg={meters.orbitAzimuthDeg}
                  onUpdateParam={updateParam}
                />
              </div>
            </details>
          </div>
        )}

        {activeTab === 'fx' && (
          <ConcertFXPanel
            params={params}
            inputMode={inputMode}
            onUpdateParam={updateParam}
            onBatchUpdate={batchUpdateParams}
            onToggleConcertMode={handleToggleConcertMode}
          />
        )}

        {activeTab === 'noise' && (
          <section className="rounded-2xl theater-panel p-5 sm:p-6 flex flex-col gap-6">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
              <div>
                <h1 className="text-[18px] font-semibold text-[#ECEEF2]">Adaptive Noise Lab</h1>
                <p className="text-[13px] text-[#9299A6] mt-0.5">
                  AudioWorklet broadband Wiener suppression, ambient noise-floor profiling, and 3-harmonic mains de-hum bank.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('presets')}
                className="px-3 py-1.5 rounded bg-[#1A1D23] hover:bg-[#242934] border border-[#2C313D] text-[12px] text-[#C5CBD6] whitespace-nowrap shrink-0"
              >
                Switch to Presets
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              <div className="flex flex-col gap-5">
                <div className="flex flex-wrap items-center gap-3 py-3 border-b border-[#1D2027]">
                  <button
                    type="button"
                    onClick={() => void handleLearnNoiseProfile()}
                    className={`px-4 py-2 rounded text-[13px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      isLearningNoise
                        ? 'bg-[#6C849E] text-[#0C0D0F]'
                        : 'bg-[#ECEEF2] hover:bg-white text-[#0C0D0F]'
                    }`}
                  >
                    {isLearningNoise ? 'Sampling ambient floor (1.8s)...' : 'Learn Noise Profile'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      engine.resetNoiseProfile();
                      setLearnedFloorDb(null);
                      showNotice('Noise profile cleared');
                    }}
                    className="px-3.5 py-2 rounded border border-[#2C313D] hover:bg-[#1E222A] text-[12px] text-[#C5CBD6] transition-colors whitespace-nowrap shrink-0"
                  >
                    Clear profile
                  </button>
                  <div className="ml-auto text-right">
                    <div className="text-[11px] text-[#7A8291]">Active noise floor</div>
                    <div className="font-mono text-[14px] tabular-nums text-[#ECEEF2]">
                      {(learnedFloorDb ?? meters.learnedFloorDb).toFixed(1)} dBFS
                    </div>
                  </div>
                </div>

                <StudioFader
                  label="Broadband noise reduction"
                  value={params.noiseReduction}
                  min={0}
                  max={100}
                  unit="%"
                  defaultValue={0}
                  accentColor="#6C849E"
                  hint="Soft-knee SNR suppression up to -26 dB during quiet passages"
                  onChange={(v) => updateParam('noiseReduction', v)}
                />
                <StudioFader
                  label="Noise gate threshold"
                  value={params.noiseGateThreshold}
                  min={-80}
                  max={-20}
                  unit=" dB"
                  defaultValue={-48}
                  accentColor="#6C849E"
                  onChange={(v) => updateParam('noiseGateThreshold', v)}
                />
                <StudioFader
                  label="Dynamic hiss smoother"
                  value={params.hissSmooth}
                  min={0}
                  max={100}
                  unit="%"
                  defaultValue={0}
                  accentColor="#6C849E"
                  onChange={(v) => updateParam('hissSmooth', v)}
                />
              </div>

              <div className="flex flex-col gap-5 lg:border-l lg:border-[#1D2027] lg:pl-8">
                <StudioFader
                  label="24 dB/oct high-pass rumble cut"
                  value={params.highPassHz}
                  min={20}
                  max={160}
                  unit=" Hz"
                  defaultValue={20}
                  accentColor="#6C849E"
                  hint="Eliminates HVAC rumble, mic stand thumps, and turntable warp"
                  onChange={(v) => updateParam('highPassHz', v)}
                />

                <div className="flex flex-col gap-2">
                  <span className="text-[13px] font-medium text-[#D2D6DF]">Power grid standard</span>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded bg-[#0E1014] border border-[#222630]">
                    {(
                      [
                        ['off', 'Bypassed'],
                        ['50hz', '50 Hz (EU/UK)'],
                        ['60hz', '60 Hz (US/JP)'],
                      ] as Array<[DeHumMode, string]>
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateParam('deHumMode', m)}
                        className={`py-2 px-2 rounded text-[12px] font-medium transition-colors whitespace-nowrap ${
                          params.deHumMode === m
                            ? 'bg-[#253040] text-[#ECEEF2]'
                            : 'text-[#88909E] hover:text-[#ECEEF2]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <StudioFader
                  label="Harmonic notch depth"
                  value={params.deHumAmount}
                  min={0}
                  max={100}
                  unit="%"
                  defaultValue={0}
                  accentColor="#6C849E"
                  disabled={params.deHumMode === 'off'}
                  onChange={(v) => updateParam('deHumAmount', v)}
                />

                <div className="pt-4 border-t border-[#1D2027] grid grid-cols-3 gap-4 font-mono tabular-nums text-[12px]">
                  {[1, 2, 3].map((harmonic) => {
                    const base = params.deHumMode === '50hz' ? 50 : 60;
                    const scale = harmonic === 1 ? 1 : harmonic === 2 ? 0.65 : 0.4;
                    const cut =
                      params.deHumMode === 'off' ? 0 : -(params.deHumAmount / 100) * 28 * scale;
                    return (
                      <div key={harmonic} className="flex flex-col gap-1">
                        <span className="text-[11px] text-[#7A8291] font-sans">
                          Harmonic {harmonic}
                        </span>
                        <span className="text-[#ECEEF2]">
                          {params.deHumMode === 'off' ? '—' : `${base * harmonic} Hz`}
                        </span>
                        <span className="text-[#8FA5BE] text-[11px]">{cut.toFixed(1)} dB</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
        )}

        {activeTab === 'presets' && (
          <PresetVaultPanel
            currentTrackKey={currentTrackKey}
            currentTrackLabel={activeTrackName}
            activePresetName={activePresetName}
            activePresetId={activePresetId}
            params={params}
            customPresets={customPresets}
            favoriteIds={favoriteIds}
            songBindings={songBindings}
            onApplyVaultPreset={(preset) => applyVaultPresetInternal(preset)}
            onApplyCustomPreset={(preset) => {
              setAutoEq((prev) => ({ ...prev, enabled: false }));
              applyParamSet(preset.params, preset.name, preset.id);
              if (isBypassed) {
                setIsBypassed(false);
                engine.setBypass(false);
              }
              showNotice(`Loaded preset "${preset.name}"`);
            }}
            onToggleFavorite={handleToggleFavorite}
            onBindPresetToCurrentSong={handleBindPresetToCurrentSong}
            onRemoveSongBinding={handleRemoveSongBinding}
            onSaveCustomPreset={handleSaveCustomPreset}
            onDeleteCustomPreset={handleDeleteCustomPreset}
            onOpenNoiseLab={() => setActiveTab('noise')}
          />
        )}
      </main>

      <footer className="border-t border-white/[0.07] mt-auto pb-16 md:pb-0">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7D786F]">
          <span className="tracking-wide">Sonora · Audio Mastering & Spatial Studio</span>
          <span className="hidden sm:inline">
            Space: Play / Pause · B: Raw / Enhanced A/B · Double-click any fader to reset
          </span>
        </div>
      </footer>

      {/* Mobile Bottom Tab Bar (Liquid Glass thumb navigation on phones & small tablets) */}
      <nav
        aria-label="Primary mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 glass-bar border-t pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-8 h-14">
          {(
            [
              ['quantum', 'Quantum', Cpu],
              ['console', 'Console', SlidersHorizontal],
              ['sai', 'AI Lab', Brain],
              ['visuals', 'Visuals', Activity],
              ['eq32', 'EQ', BarChart3],
              ['spatial', '3D', Headphones],
              ['fx', 'FX', Disc3],
              ['presets', 'Presets', Library],
            ] as const
          ).map(([id, label, Icon]) => {
            const isCurrent = activeTab === id || (id === 'presets' && activeTab === 'noise');
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                  isCurrent ? 'text-[#E5A93B]' : 'text-[#88909E] hover:text-[#ECEEF2]'
                }`}
              >
                {isCurrent && (
                  <span className="absolute top-0 left-2 right-2 h-[2px] bg-[#E5A93B] rounded-b" />
                )}
                <Icon className="w-4 h-4" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        inputMode={inputMode}
        trackName={activeTrackName}
        targetRate={targetSampleRate}
        onChangeTargetRate={setTargetSampleRate}
        bitDepth={bitDepth}
        onChangeBitDepth={setBitDepth}
        onRenderOffline={handleRenderOffline}
        lastRecordingUrl={lastRecordingUrl}
        lastRecordingName={lastRecordingName}
      />
      </div>
    </div>
  );
}
