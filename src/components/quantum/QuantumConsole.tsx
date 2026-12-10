import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookmarkPlus,
  Cpu,
  Power,
  RotateCcw,
  ShieldAlert,
  Sliders,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ABCompareMode, SonoraDSPEngine } from '../../audio/dspEngine';
import {
  PerformanceTierState,
  STREAMLOCK_PROFILES,
  StreamLockProfile,
} from '../../audio/streamLock';
import {
  CalibrationDevice,
  DSPParams,
  LiveMeters,
} from '../../types/audio';
import {
  ComputedSpeakerAcoustics,
  SAREState,
  SpeakerId,
  VirtualSpeaker,
} from '../../types/sare';
import {
  createDefaultRoutingMatrix,
  OscillatorLabConfig,
  PhaseAlignmentSuggestion,
  RoutingMatrixState,
  SAIDirectorRawResponse,
  SAIState,
  SignalBusId,
  SpeakerDetailedTelemetry,
  SpeakerPermission,
  SynthModuleConfig,
  SynthModuleId,
  ValidatedSAIProposal,
} from '../../types/sai';
import {
  buildRuleBasedSAIProposal,
  computeAIAutoRouting,
  computeLocalAdaptiveStep,
  DETERMINISTIC_REFERENCE_CONFIGS,
  validateAndOptimizeSAIProposal,
} from '../../audio/saiOptimizer';
import {
  createDefaultChannelEqBands,
  generate63Seats,
  SPEAKER_ORDER,
} from '../../data/sarePresets';
import {
  FACTORY_QUANTUM_SCENES,
  loadUserQuantumScenes,
  QuantumPerformanceMode,
  QuantumSceneSnapshot,
  saveUserQuantumScenes,
} from '../../data/quantumScenes';
import { QuantumChannelStrip } from './QuantumChannelStrip';
import {
  QuantumDisplays,
  SignalDisplaySubMode,
  StageDisplaySubMode,
} from './QuantumDisplays';
import { SAIRoutingMatrix, SAISynthRack } from '../sai/SAISynthAndRouting';
import { SAIOscillationLab } from '../sai/SAIOscillationLab';
import { DSPDiagnosticPanel } from '../sai/DSPDiagnosticPanel';

type DrawerTabId = 'precision' | 'routing' | 'synth' | 'dynamics' | 'diag';

interface SnapshotBundle {
  sare: SAREState;
  dsp: DSPParams;
  synthModules: SynthModuleConfig[];
  routingMatrix: RoutingMatrixState;
  objective: string;
}

interface QuantumConsoleProps {
  engine: SonoraDSPEngine;
  sareState: SAREState;
  acoustics: ComputedSpeakerAcoustics[];
  dspParams: DSPParams;
  saiState: SAIState;
  meters: LiveMeters;
  limiterStats: {
    reductionDb: number;
    clippedSamples: number;
    isLookaheadWorklet: boolean;
  };
  isPlaying: boolean;
  enginePowered: boolean;
  isBypassed: boolean;
  abCompareMode: ABCompareMode;
  loudnessMatchTrimDb: number;
  isMonitorMuted: boolean;
  monoCheck: boolean;
  pureAudioMode: boolean;
  performanceMode: QuantumPerformanceMode;
  streamLockProfile?: StreamLockProfile;
  onChangeStreamLockProfile?: (profile: StreamLockProfile) => void;
  perfTier?: PerformanceTierState;
  onChangePerformanceMode: (mode: QuantumPerformanceMode) => void;
  onToggleEnginePowered: () => void;
  onChangeABCompareMode: (mode: ABCompareMode) => void;
  onToggleBypass: () => void;
  onToggleMonitorMute: () => void;
  onToggleMonoCheck: () => void;
  onTogglePureAudioMode: () => void;
  onChangeSareState: (next: SAREState) => void;
  onChangeDspParams: (next: DSPParams) => void;
  onChangeSaiState: (next: SAIState) => void;
  onLoadQuantumScene: (scene: QuantumSceneSnapshot) => void;
  onSelectSeat: (seatId: string) => void;
  onOpenFull3D: () => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function dbToMeterPct(db: number): number {
  // -60 dBFS -> 0%, 0 dBFS -> 100%
  return clamp(((db + 60) / 60) * 100, 0, 100);
}

function computePrecisionSvgPath(spk: VirtualSpeaker): string {
  const eqBands = spk.eqBands ?? createDefaultChannelEqBands();
  const isLfe = spk.id === 'LFE';
  const pts: string[] = [];
  const steps = 64;
  const fMin = 20;
  const fMax = 20000;
  const ratio = fMax / fMin;

  for (let i = 0; i <= steps; i++) {
    const f = fMin * Math.pow(ratio, i / steps);
    let db = 0;
    const xo = clamp(spk.crossoverHz, 40, 200);
    if (isLfe) {
      if (f > xo) db -= Math.min(22, Math.log2(f / xo) * 14);
    } else if (f < xo) {
      db -= Math.min(22, Math.log2(xo / f) * 14);
    }
    if (spk.hpfEnabled && spk.hpfHz && f < spk.hpfHz) {
      db -= Math.min(22, Math.log2(spk.hpfHz / f) * 12);
    }
    if (spk.lpfEnabled && spk.lpfHz && f > spk.lpfHz) {
      db -= Math.min(22, Math.log2(f / spk.lpfHz) * 12);
    }
    if (spk.eqEnabled) {
      for (const b of eqBands) {
        if (Math.abs(b.gainDb) < 0.05) continue;
        const oct = Math.log2(f / Math.max(20, b.freqHz));
        const bw = 0.72 / Math.max(0.4, b.q);
        db += b.gainDb * Math.exp(-(oct * oct) / (2 * bw * bw));
      }
    }
    const x = (i / steps) * 400;
    const clampedDb = clamp(db, -14, 14);
    const y = 55 - (clampedDb / 14) * 44;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

export const QuantumConsole: React.FC<QuantumConsoleProps> = ({
  engine,
  sareState,
  acoustics,
  dspParams,
  saiState,
  meters,
  limiterStats,
  isPlaying,
  enginePowered,
  isBypassed,
  abCompareMode,
  loudnessMatchTrimDb,
  isMonitorMuted,
  monoCheck,
  pureAudioMode,
  performanceMode,
  streamLockProfile = 'automatic',
  onChangeStreamLockProfile,
  perfTier,
  onChangePerformanceMode,
  onToggleEnginePowered,
  onChangeABCompareMode,
  onToggleBypass,
  onToggleMonitorMute,
  onToggleMonoCheck,
  onTogglePureAudioMode,
  onChangeSareState,
  onChangeDspParams,
  onChangeSaiState,
  onLoadQuantumScene,
  onSelectSeat,
  onOpenFull3D,
}) => {
  // Display & Drawer State
  const [signalSubMode, setSignalSubMode] = useState<SignalDisplaySubMode>('combo');
  const [stageSubMode, setStageSubMode] = useState<StageDisplaySubMode>('top');
  const [activeDrawer, setActiveDrawer] = useState<DrawerTabId>('precision');
  const [activeSceneId, setActiveSceneId] = useState<string>('scene-grand-cinema');
  const [userScenes, setUserScenes] = useState<QuantumSceneSnapshot[]>(() => loadUserQuantumScenes());
  const [savingSceneOpen, setSavingSceneOpen] = useState(false);
  const [newSceneName, setNewSceneName] = useState('');

  // AI Acoustic Director State
  const [promptInput, setPromptInput] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [directorError, setDirectorError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [autoApply, setAutoApply] = useState(true);
  const [proposal, setProposal] = useState<ValidatedSAIProposal | null>(null);
  const [proposalSource, setProposalSource] = useState<'gemini' | 'local-fallback' | 'reference' | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewBaseline, setPreviewBaseline] = useState<SnapshotBundle | null>(null);
  const [undoStack, setUndoStack] = useState<SnapshotBundle[]>([]);

  // Slow-rate hardware telemetry & Osc Lab state
  const [perfTelemetry, setPerfTelemetry] = useState(() => engine.getHardwarePerfTelemetry());
  const [textTelemetry, setTextTelemetry] = useState<SpeakerDetailedTelemetry[]>([]);

  // Master Fader Dragging State
  const masterTrackRef = useRef<HTMLDivElement | null>(null);
  const [draggingMaster, setDraggingMaster] = useState(false);

  // Imperative DOM / Canvas refs for zero-GC single-rAF metering
  const spkMeterRefs = useRef<Partial<Record<SpeakerId, HTMLDivElement | null>>>({});
  const spkPeakRefs = useRef<Partial<Record<SpeakerId, HTMLDivElement | null>>>({});
  const spkPeakHoldVals = useRef<Partial<Record<SpeakerId, { pct: number; ts: number }>>>({});
  const masterMeterLRef = useRef<HTMLDivElement | null>(null);
  const masterMeterRRef = useRef<HTMLDivElement | null>(null);
  const masterPeakLRef = useRef<HTMLDivElement | null>(null);
  const masterPeakRRef = useRef<HTMLDivElement | null>(null);
  const masterPeakHold = useRef<{ l: number; r: number; tsL: number; tsR: number }>({
    l: 0,
    r: 0,
    tsL: 0,
    tsR: 0,
  });

  const signalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scopeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const spectrumCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const synthMeterRefs = useRef<Partial<Record<SynthModuleId, HTMLDivElement | null>>>({});

  const registerMeterRef = useCallback((id: SpeakerId, el: HTMLDivElement | null) => {
    spkMeterRefs.current[id] = el;
  }, []);

  const registerPeakRef = useCallback((id: SpeakerId, el: HTMLDivElement | null) => {
    spkPeakRefs.current[id] = el;
  }, []);

  const seats = useMemo(() => generate63Seats(sareState.hall), [sareState.hall]);
  const acousticsMap = useMemo(() => {
    const m = new Map<SpeakerId, ComputedSpeakerAcoustics>();
    for (const a of acoustics) m.set(a.id, a);
    return m;
  }, [acoustics]);

  const hasAnySolo = useMemo(
    () => sareState.speakers.some((s) => s.solo),
    [sareState.speakers]
  );

  const selectedSpeaker = useMemo(
    () =>
      sareState.speakers.find((s) => s.id === sareState.selectedSpeakerId) ??
      sareState.speakers[0],
    [sareState.speakers, sareState.selectedSpeakerId]
  );

  const selectedTelemetry = useMemo(
    () => textTelemetry.find((t) => t.id === sareState.selectedSpeakerId) ?? null,
    [textTelemetry, sareState.selectedSpeakerId]
  );

  const correlationsSnapshot = useMemo(() => {
    const out: Partial<Record<SpeakerId, number>> = {};
    for (const t of textTelemetry) out[t.id] = t.phaseCorrelation;
    return out;
  }, [textTelemetry]);

  // Latest ref bundle so single rAF loop never tears down
  const latestRef = useRef({
    engineActive: enginePowered && !isBypassed,
    sareState,
    saiState,
    dspParams,
    meters,
    pureAudioMode,
    performanceMode,
    perfTier,
    signalSubMode,
    activeDrawer,
  });
  latestRef.current = {
    engineActive: enginePowered && !isBypassed,
    sareState,
    saiState,
    dspParams,
    meters,
    pureAudioMode,
    performanceMode,
    perfTier,
    signalSubMode,
    activeDrawer,
  };

  // --- SINGLE CENTRALIZED rAF LOOP (Imperative LEDs + Display A + optional Synth/Osc Lab) ---
  useEffect(() => {
    let rafId = 0;
    let lastDrawMs = 0;
    let lastTextMs = 0;
    let lastPerfMs = 0;

    const drawSignalIntelligence = (
      canvas: HTMLCanvasElement,
      mode: SignalDisplaySubMode,
      rawFreq: Float32Array | null,
      enhFreq: Float32Array | null,
      stereo: { left: Float32Array; right: Float32Array },
      sampleRate: number,
      engineActive: boolean
    ) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#07080B';
      ctx.fillRect(0, 0, w, h);

      // Subtle dB grid
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (const f of [0.25, 0.5, 0.75]) {
        ctx.beginPath();
        ctx.moveTo(0, h * f);
        ctx.lineTo(w, h * f);
        ctx.stroke();
      }

      const drawFftRegion = (rx: number, ry: number, rw: number, rh: number) => {
        const minDb = -90;
        const maxDb = -6;
        const nyq = Math.max(8000, sampleRate / 2);

        const drawTrace = (buf: Float32Array, stroke: string, fill?: string) => {
          const steps = 64;
          ctx.beginPath();
          for (let i = 0; i <= steps; i++) {
            const hz = 24 * Math.pow(nyq / 24, i / steps);
            const bin = Math.min(buf.length - 1, Math.max(1, Math.round((hz / nyq) * buf.length)));
            const db = Number.isFinite(buf[bin]) ? buf[bin] : minDb;
            const norm = clamp((db - minDb) / (maxDb - minDb), 0, 1);
            const x = rx + (i / steps) * rw;
            const y = ry + rh - norm * (rh - 6) - 2;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          if (fill) {
            ctx.lineTo(rx + rw, ry + rh);
            ctx.lineTo(rx, ry + rh);
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.fill();
          }
        };

        if (rawFreq) {
          drawTrace(rawFreq, 'rgba(130, 155, 185, 0.55)');
        }
        if (engineActive && enhFreq) {
          drawTrace(enhFreq, '#E5BC6E', 'rgba(217, 179, 108, 0.14)');
        }
      };

      const drawVectorscope = (cx: number, cy: number, rad: number) => {
        ctx.strokeStyle = 'rgba(255,255,255,0.10)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - rad, cy);
        ctx.lineTo(cx + rad, cy);
        ctx.moveTo(cx, cy - rad);
        ctx.lineTo(cx, cy + rad);
        ctx.stroke();

        const { left, right } = stereo;
        const step = Math.max(1, Math.floor(left.length / 96));
        ctx.beginPath();
        for (let i = 0; i < left.length; i += step) {
          const l = left[i] ?? 0;
          const r = right[i] ?? 0;
          // 45° rotated M/S phase goniometer
          const px = cx + (l - r) * 0.707 * rad * 1.4;
          const py = cy - (l + r) * 0.707 * rad * 1.4;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = engineActive ? '#63C4CF' : '#9AA3B2';
        ctx.lineWidth = 1.25;
        ctx.stroke();
      };

      const drawWaveform = (rx: number, ry: number, rw: number, rh: number) => {
        const mid = ry + rh * 0.5;
        ctx.strokeStyle = '#D9B36C';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        const { left, right } = stereo;
        const step = Math.max(1, Math.floor(left.length / rw));
        for (let x = 0; x < rw; x++) {
          const idx = Math.min(left.length - 1, x * step);
          const s = 0.5 * ((left[idx] ?? 0) + (right[idx] ?? 0));
          const y = mid - clamp(s * 1.4, -1, 1) * (rh * 0.45);
          if (x === 0) ctx.moveTo(rx + x, y);
          else ctx.lineTo(rx + x, y);
        }
        ctx.stroke();
      };

      if (mode === 'fft') {
        drawFftRegion(4, 4, w - 8, h - 8);
      } else if (mode === 'vector') {
        drawVectorscope(w * 0.27, h * 0.5, Math.min(w * 0.22, h * 0.42));
        drawWaveform(w * 0.52, 8, w * 0.46, h - 16);
      } else {
        // Combo: Spectrum (left 66%) + Phase Vectorscope (right 34%)
        drawFftRegion(4, 4, w * 0.65, h - 54);
        drawWaveform(4, h - 46, w * 0.65, 42);
        drawVectorscope(w * 0.83, h * 0.5, Math.min(w * 0.14, h * 0.38));
      }
    };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const cur = latestRef.current;
      if (document.hidden || cur.pureAudioMode) return;

      const baseMs =
        cur.performanceMode === 'lite' ? 62 : cur.performanceMode === 'ultra' ? 33 : 42;
      const tier = cur.perfTier?.tier ?? 0;
      const intervalMs =
        tier >= 3
          ? Math.max(baseMs, 110)
          : tier === 2
            ? Math.max(baseMs, 82)
            : tier === 1
              ? Math.max(baseMs, 60)
              : baseMs;
      if (now - lastDrawMs < intervalMs) return;
      lastDrawMs = now;

      // 1. Live Engine Meters -> Imperative Master L/R LED Bars
      const liveM = engine.readMeters();
      const pctL = dbToMeterPct(liveM.outputPeakL);
      const pctR = dbToMeterPct(liveM.outputPeakR);
      if (masterMeterLRef.current) masterMeterLRef.current.style.height = `${pctL.toFixed(1)}%`;
      if (masterMeterRRef.current) masterMeterRRef.current.style.height = `${pctR.toFixed(1)}%`;

      const mp = masterPeakHold.current;
      if (pctL >= mp.l || now - mp.tsL > 1400) {
        mp.l = pctL;
        mp.tsL = now;
      } else {
        mp.l = Math.max(0, mp.l - 0.6);
      }
      if (pctR >= mp.r || now - mp.tsR > 1400) {
        mp.r = pctR;
        mp.tsR = now;
      } else {
        mp.r = Math.max(0, mp.r - 0.6);
      }
      if (masterPeakLRef.current) {
        masterPeakLRef.current.style.bottom = `${clamp(mp.l, 0, 99).toFixed(1)}%`;
        masterPeakLRef.current.style.opacity = mp.l > 2 ? '1' : '0';
      }
      if (masterPeakRRef.current) {
        masterPeakRRef.current.style.bottom = `${clamp(mp.r, 0, 99).toFixed(1)}%`;
        masterPeakRRef.current.style.opacity = mp.r > 2 ? '1' : '0';
      }

      // 2. Imperative 16-Channel Speaker LED Meters (Zero React re-render)
      const spkMeters = engine.readSARESpeakerMeters();
      for (const sm of spkMeters) {
        const el = spkMeterRefs.current[sm.id];
        const pct = sm.isAudible && cur.engineActive ? clamp(sm.rms * 118, 0, 100) : 0;
        if (el) {
          el.style.height = `${pct.toFixed(1)}%`;
        }
        const ph = spkPeakHoldVals.current[sm.id] ?? { pct: 0, ts: 0 };
        if (pct >= ph.pct || now - ph.ts > 1400) {
          ph.pct = pct;
          ph.ts = now;
        } else {
          ph.pct = Math.max(0, ph.pct - 0.7);
        }
        spkPeakHoldVals.current[sm.id] = ph;
        const pkEl = spkPeakRefs.current[sm.id];
        if (pkEl) {
          pkEl.style.bottom = `${clamp(ph.pct, 0, 99).toFixed(1)}%`;
          pkEl.style.opacity = ph.pct > 2 ? '1' : '0';
        }
      }

      // 3. Display A: Signal Intelligence Canvas
      if (signalCanvasRef.current) {
        drawSignalIntelligence(
          signalCanvasRef.current,
          cur.signalSubMode,
          engine.readRawFrequencyData(),
          engine.readEnhancedFrequencyData(),
          engine.getStereoTimeData(),
          engine.getSampleRate(),
          cur.engineActive
        );
      }

      // 4. Lower Drawer Synth & Osc Lab (only when open!)
      if (cur.activeDrawer === 'synth') {
        const sMeters = engine.readSAISynthMeters();
        (Object.keys(sMeters) as SynthModuleId[]).forEach((id) => {
          const bar = synthMeterRefs.current[id];
          if (bar) bar.style.width = `${Math.round((sMeters[id] ?? 0) * 100)}%`;
        });

        const telem = engine.readSAISpeakerTelemetry(
          cur.saiState.selectedAnalysisFreqHz,
          cur.saiState.referenceSpeakerId
        );
        const inWave = engine.readSAIInputWaveform();
        if (telem.length > 0) {
          const sel = telem.find((t) => t.id === cur.sareState.selectedSpeakerId) ?? telem[0];
          if (scopeCanvasRef.current) {
            const sc = scopeCanvasRef.current;
            const c = sc.getContext('2d');
            if (c) {
              const w = sc.width;
              const h = sc.height;
              const mid = h * 0.5;
              c.clearRect(0, 0, w, h);
              if (inWave && sel.isAudible) {
                c.strokeStyle = 'rgba(148,163,184,0.3)';
                c.lineWidth = 1;
                c.beginPath();
                const st = Math.max(1, Math.floor(inWave.length / w));
                for (let x = 0; x < w; x++) {
                  const y = mid - (inWave[Math.min(inWave.length - 1, x * st)] ?? 0) * mid * 0.9;
                  if (x === 0) c.moveTo(x, y);
                  else c.lineTo(x, y);
                }
                c.stroke();
              }
              c.strokeStyle = sel.isAudible ? '#D9B36C' : 'rgba(159,154,144,0.28)';
              c.lineWidth = 1.4;
              c.beginPath();
              const st = Math.max(1, Math.floor(sel.waveform.length / w));
              for (let x = 0; x < w; x++) {
                const s = sel.isAudible ? sel.waveform[Math.min(sel.waveform.length - 1, x * st)] ?? 0 : 0;
                const y = mid - clamp(s * 1.45, -1, 1) * mid * 0.9;
                if (x === 0) c.moveTo(x, y);
                else c.lineTo(x, y);
              }
              c.stroke();
            }
          }
          if (spectrumCanvasRef.current) {
            const sc = spectrumCanvasRef.current;
            const c = sc.getContext('2d');
            if (c) {
              const w = sc.width;
              const h = sc.height;
              c.clearRect(0, 0, w, h);
              const bins = Math.min(96, sel.spectrum.length);
              const bw = w / bins;
              for (let i = 0; i < bins; i++) {
                const v = sel.isAudible ? sel.spectrum[i] / 255 : 0;
                const bh = Math.max(1, v * (h - 10));
                c.fillStyle = i < 8 ? '#F1C26B' : i < 36 ? '#D9B36C' : '#7BC4CF';
                c.fillRect(i * bw, h - bh, Math.max(1, bw - 0.6), bh);
              }
            }
          }
          if (now - lastTextMs >= 260) {
            lastTextMs = now;
            setTextTelemetry(telem);
          }
        }
      }

      if (now - lastPerfMs >= 1000) {
        lastPerfMs = now;
        setPerfTelemetry(engine.getHardwarePerfTelemetry());
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [engine]);

  // Local Deterministic Adaptive Loop when enabled inside Quantum Console
  useEffect(() => {
    if (!saiState.localAdaptiveEnabled || !enginePowered || isBypassed) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const cur = latestRef.current;
      const pk = Math.max(cur.meters.outputPeakL, cur.meters.outputPeakR);
      const features = engine.readSAILocalAdaptiveFeatures(
        cur.meters.outputRmsDb,
        pk,
        cur.meters.correlation
      );
      if (!features) return;
      const step = computeLocalAdaptiveStep(features, cur.sareState, cur.saiState);
      if (step.speakerGainUpdates.length > 0 || step.bassPunchDeltaDb !== 0) {
        const gainMap = new Map(step.speakerGainUpdates.map((u) => [u.id, u.gainDb]));
        onChangeSareState({
          ...cur.sareState,
          bassPunchGainDb: clamp(
            Number((cur.sareState.bassPunchGainDb + step.bassPunchDeltaDb).toFixed(2)),
            -6,
            5.5
          ),
          speakers: cur.sareState.speakers.map((s) =>
            gainMap.has(s.id) ? { ...s, gainDb: gainMap.get(s.id)! } : s
          ),
        });
      }
    }, 900);
    return () => window.clearInterval(id);
  }, [saiState.localAdaptiveEnabled, enginePowered, isBypassed, engine, onChangeSareState]);

  // Handlers
  const handleSelectSpeaker = useCallback(
    (id: SpeakerId) => {
      onChangeSareState({ ...sareState, selectedSpeakerId: id });
    },
    [sareState, onChangeSareState]
  );

  const handleUpdateSpeaker = useCallback(
    (id: SpeakerId, patch: Partial<VirtualSpeaker>) => {
      onChangeSareState({
        ...sareState,
        speakers: sareState.speakers.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      });
    },
    [sareState, onChangeSareState]
  );

  const handleUpdatePermission = useCallback(
    (id: SpeakerId, patch: Partial<SpeakerPermission>) => {
      onChangeSaiState({
        ...saiState,
        speakerPermissions: {
          ...saiState.speakerPermissions,
          [id]: { ...saiState.speakerPermissions[id], ...patch },
        },
      });
    },
    [saiState, onChangeSaiState]
  );

  const handleUpdateSynthModule = useCallback(
    (id: SynthModuleId, patch: Partial<SynthModuleConfig>) => {
      const nextModules = saiState.synthModules.map((m) => (m.id === id ? { ...m, ...patch } : m));
      onChangeSaiState({ ...saiState, synthModules: nextModules });
      engine.setSAISynthModules(nextModules);
    },
    [saiState, onChangeSaiState, engine]
  );

  const handleChangeRoutingCell = useCallback(
    (speakerId: SpeakerId, busId: SignalBusId, nextVal: number) => {
      const nextMatrix: RoutingMatrixState = {
        ...saiState.routingMatrix,
        [speakerId]: {
          ...(saiState.routingMatrix[speakerId] ?? {}),
          [busId]: nextVal,
        },
      };
      onChangeSaiState({ ...saiState, routingMatrix: nextMatrix });
      engine.setSAIRoutingMatrix(nextMatrix);
    },
    [saiState, onChangeSaiState, engine]
  );

  const handleAutoRoute = useCallback(() => {
    const nextMatrix = computeAIAutoRouting(sareState.speakers);
    onChangeSaiState({ ...saiState, routingMatrix: nextMatrix });
    engine.setSAIRoutingMatrix(nextMatrix);
  }, [sareState.speakers, saiState, onChangeSaiState, engine]);

  const handleResetMatrix = useCallback(() => {
    const nextMatrix = createDefaultRoutingMatrix();
    onChangeSaiState({ ...saiState, routingMatrix: nextMatrix });
    engine.setSAIRoutingMatrix(nextMatrix);
  }, [saiState, onChangeSaiState, engine]);

  const handleChangeOscillator = useCallback(
    (nextOsc: OscillatorLabConfig) => {
      onChangeSaiState({ ...saiState, oscillator: nextOsc });
      void engine.setSAIOscillator(nextOsc);
    },
    [saiState, onChangeSaiState, engine]
  );

  const handleApplyPhaseAlignment = useCallback(
    (suggestions: PhaseAlignmentSuggestion[]) => {
      const map = new Map(suggestions.map((s) => [s.id, s]));
      onChangeSareState({
        ...sareState,
        speakers: sareState.speakers.map((spk) => {
          const perm = saiState.speakerPermissions[spk.id];
          const sug = map.get(spk.id);
          if (!sug || !spk.power || perm?.locked) return spk;
          return {
            ...spk,
            delayMs: sug.recommendedDelayMs,
            phaseInvert: sug.recommendedPhaseInvert,
          };
        }),
      });
    },
    [sareState, saiState.speakerPermissions, onChangeSareState]
  );

  const handleResetPeaks = () => {
    spkPeakHoldVals.current = {};
    masterPeakHold.current = { l: 0, r: 0, tsL: 0, tsR: 0 };
    Object.values(spkPeakRefs.current).forEach((el) => {
      if (el) el.style.opacity = '0';
    });
    if (masterPeakLRef.current) masterPeakLRef.current.style.opacity = '0';
    if (masterPeakRRef.current) masterPeakRRef.current.style.opacity = '0';
  };

  // Apply AI Proposal Bundle
  const applyProposalBundle = useCallback(
    (prop: ValidatedSAIProposal, base: SnapshotBundle) => {
      const spkPatchMap = new Map(prop.sarePatch.speakers.map((p) => [p.id, p]));
      const nextSare: SAREState = {
        ...base.sare,
        enabled: true,
        upmixWidth: prop.sarePatch.upmixWidth,
        externalization: prop.sarePatch.externalization,
        vocalStability: prop.sarePatch.vocalStability,
        subwooferCrossoverHz: prop.sarePatch.subwooferCrossoverHz,
        lfeGainDb: prop.sarePatch.lfeGainDb,
        masterTrimDb: prop.sarePatch.masterTrimDb,
        bassSubGainDb: prop.sarePatch.bassSubGainDb,
        bassImpactGainDb: prop.sarePatch.bassImpactGainDb,
        bassPunchGainDb: prop.sarePatch.bassPunchGainDb,
        bassHarmonicDrive: prop.sarePatch.bassHarmonicDrive,
        hall: {
          ...base.sare.hall,
          reverbMix: prop.sarePatch.reverbMix,
          reverbTimeSec: prop.sarePatch.reverbTimeSec,
          reflectionStrength: prop.sarePatch.reflectionStrength,
        },
        speakers: base.sare.speakers.map((spk) => {
          const p = spkPatchMap.get(spk.id);
          if (!spk.power) return spk;
          const syncedLfeXo =
            spk.id === 'LFE' && p?.crossoverHz === undefined
              ? { crossoverHz: prop.sarePatch.subwooferCrossoverHz }
              : {};
          if (!p) return spk.id === 'LFE' ? { ...spk, ...syncedLfeXo } : spk;
          return {
            ...spk,
            ...syncedLfeXo,
            ...(p.gainDb !== undefined ? { gainDb: p.gainDb } : {}),
            ...(p.delayMs !== undefined ? { delayMs: p.delayMs } : {}),
            ...(p.crossoverHz !== undefined ? { crossoverHz: p.crossoverHz } : {}),
            ...(p.phaseInvert !== undefined ? { phaseInvert: p.phaseInvert } : {}),
            ...(p.mute !== undefined ? { mute: p.mute } : {}),
          };
        }),
      };

      const nextEq32 = [...base.dsp.eq32];
      for (const d of prop.dspPatch.eq32Deltas ?? []) {
        if (d.index >= 0 && d.index < nextEq32.length) {
          nextEq32[d.index] = clamp(d.gainDb, -12, 12);
        }
      }

      const nextDsp: DSPParams = {
        ...base.dsp,
        vocalEnhance: prop.dspPatch.vocalEnhance,
        clarityAmount: prop.dspPatch.clarityAmount,
        airBoostDb: prop.dspPatch.airBoostDb,
        exciterDrive: prop.dspPatch.exciterDrive,
        subHarmonic: prop.dspPatch.subHarmonic,
        outputGainDb: prop.dspPatch.outputGainDb,
        limiterCeilingDb: prop.dspPatch.limiterCeilingDb,
        eq32: nextEq32,
      };

      const synthPatchMap = new Map(prop.synthPatches.map((p) => [p.id, p]));
      const nextSynths = base.synthModules.map((mod) => {
        const p = synthPatchMap.get(mod.id);
        if (!p || mod.category === 'creative' || mod.locked || mod.controlMode === 'manual') {
          return mod;
        }
        return {
          ...mod,
          ...(p.enabled !== undefined ? { enabled: p.enabled } : {}),
          ...(p.intensity !== undefined ? { intensity: p.intensity } : {}),
          ...(p.dryWet !== undefined ? { dryWet: p.dryWet } : {}),
          ...(p.outputGainDb !== undefined ? { outputGainDb: p.outputGainDb } : {}),
        };
      });

      const nextMatrix = prop.routingMatrix ?? base.routingMatrix;
      onChangeSareState(nextSare);
      onChangeDspParams(nextDsp);
      onChangeSaiState({
        ...saiState,
        currentObjective: prop.objective,
        synthModules: nextSynths,
        routingMatrix: nextMatrix,
        activeConflicts: prop.conflicts,
      });
      engine.setSAISynthModules(nextSynths);
      if (prop.routingMatrix) engine.setSAIRoutingMatrix(nextMatrix);
    },
    [onChangeSareState, onChangeDspParams, onChangeSaiState, saiState, engine]
  );

  const handleAskDirector = async (customPrompt?: string) => {
    const goal = (customPrompt ?? promptInput).trim();
    if (!goal || isGenerating) return;
    setPromptInput(goal);
    setDirectorError(null);
    setIsGenerating(true);

    if (isPreviewing && previewBaseline) {
      onChangeSareState(previewBaseline.sare);
      onChangeDspParams(previewBaseline.dsp);
      engine.setSAISynthModules(previewBaseline.synthModules);
      engine.setSAIRoutingMatrix(previewBaseline.routingMatrix);
      setIsPreviewing(false);
      setPreviewBaseline(null);
    }

    try {
      const enabledSpeakerIds = sareState.speakers.filter((s) => s.power).map((s) => s.id);
      const disabledSpeakerIds = sareState.speakers.filter((s) => !s.power).map((s) => s.id);
      const lockedSpeakerIds = sareState.speakers
        .filter((s) => {
          const p = saiState.speakerPermissions[s.id];
          return p?.locked || p?.controlMode === 'manual';
        })
        .map((s) => s.id);

      const spectralMetrics = saiState.allowSpectralMetricsToGemini
        ? engine.readSAILocalAdaptiveFeatures(
            meters.outputRmsDb,
            Math.max(meters.outputPeakL, meters.outputPeakR),
            meters.correlation
          )
        : null;

      const resp = await fetch('/api/sai/director', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          objective: goal,
          enabledSpeakerIds,
          disabledSpeakerIds,
          lockedSpeakerIds,
          globalLocks: saiState.globalLocks,
          currentSummary: {
            seatId: sareState.selectedSeatId,
            activeMode: sareState.activeMode,
            upmixWidth: sareState.upmixWidth,
            externalization: sareState.externalization,
            vocalStability: sareState.vocalStability,
            reverbMix: sareState.hall.reverbMix,
            lfeGainDb: sareState.lfeGainDb,
            bassSubGainDb: sareState.bassSubGainDb,
            bassImpactGainDb: sareState.bassImpactGainDb,
          },
          soundDna: saiState.soundDna,
          ratedHistory: saiState.ratedConfigs.slice(0, 8).map((r) => ({
            objective: r.objective,
            rating: r.rating,
          })),
          spectralMetrics,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || `Director request failed (${resp.status})`);
      }

      const validated = validateAndOptimizeSAIProposal(
        goal,
        data as SAIDirectorRawResponse,
        sareState,
        dspParams,
        saiState,
        saiState.soundDna
      );
      setProposal(validated);
      setProposalSource('gemini');
      setLastFailedPrompt(null);
      if (autoApply) {
        const snap: SnapshotBundle = {
          sare: sareState,
          dsp: dspParams,
          synthModules: saiState.synthModules,
          routingMatrix: saiState.routingMatrix,
          objective: saiState.currentObjective,
        };
        setUndoStack((prev) => [snap, ...prev].slice(0, 10));
        applyProposalBundle(validated, snap);
        engine.setAiUpdateStatus(`Gemini applied: ${validated.title}`);
      } else {
        onChangeSaiState({ ...saiState, activeConflicts: validated.conflicts });
        engine.setAiUpdateStatus(`Gemini proposal ready: ${validated.title}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to reach AI Acoustic Director.';
      setDirectorError(msg);
      setLastFailedPrompt(goal);
      engine.setAiUpdateStatus(`Gemini error: ${msg}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleApplyReferenceConfig = (
    presetId: (typeof DETERMINISTIC_REFERENCE_CONFIGS)[number]['id']
  ) => {
    const preset = DETERMINISTIC_REFERENCE_CONFIGS.find((p) => p.id === presetId);
    if (!preset) return;
    setDirectorError(null);
    setLastFailedPrompt(null);
    const snap: SnapshotBundle = {
      sare: sareState,
      dsp: dspParams,
      synthModules: saiState.synthModules,
      routingMatrix: saiState.routingMatrix,
      objective: saiState.currentObjective,
    };
    const validated = validateAndOptimizeSAIProposal(
      preset.label,
      preset.raw,
      sareState,
      dspParams,
      saiState,
      saiState.soundDna
    );
    setUndoStack((prev) => [snap, ...prev].slice(0, 10));
    setProposal(validated);
    setProposalSource('reference');
    setIsPreviewing(false);
    setPreviewBaseline(null);
    applyProposalBundle(validated, snap);
    engine.setAiUpdateStatus(`Reference applied: ${validated.title}`);
  };

  const handleUseLocalFallback = () => {
    const goal = (lastFailedPrompt ?? promptInput).trim();
    if (!goal) return;
    const raw = buildRuleBasedSAIProposal(goal);
    const snap: SnapshotBundle = {
      sare: sareState,
      dsp: dspParams,
      synthModules: saiState.synthModules,
      routingMatrix: saiState.routingMatrix,
      objective: saiState.currentObjective,
    };
    const validated = validateAndOptimizeSAIProposal(
      goal,
      raw,
      sareState,
      dspParams,
      saiState,
      saiState.soundDna
    );
    setUndoStack((prev) => [snap, ...prev].slice(0, 10));
    setProposal(validated);
    setProposalSource('local-fallback');
    setDirectorError(null);
    setIsPreviewing(false);
    setPreviewBaseline(null);
    applyProposalBundle(validated, snap);
    engine.setAiUpdateStatus(`Offline fallback applied: ${validated.title}`);
  };

  const handleTogglePreview = () => {
    if (!proposal) return;
    if (!isPreviewing) {
      const snap: SnapshotBundle = {
        sare: sareState,
        dsp: dspParams,
        synthModules: saiState.synthModules,
        routingMatrix: saiState.routingMatrix,
        objective: saiState.currentObjective,
      };
      setPreviewBaseline(snap);
      setIsPreviewing(true);
      applyProposalBundle(proposal, snap);
    } else if (previewBaseline) {
      onChangeSareState(previewBaseline.sare);
      onChangeDspParams(previewBaseline.dsp);
      onChangeSaiState({
        ...saiState,
        synthModules: previewBaseline.synthModules,
        routingMatrix: previewBaseline.routingMatrix,
        currentObjective: previewBaseline.objective,
      });
      engine.setSAISynthModules(previewBaseline.synthModules);
      engine.setSAIRoutingMatrix(previewBaseline.routingMatrix);
      setIsPreviewing(false);
      setPreviewBaseline(null);
    }
  };

  const handleApplyProposal = () => {
    if (!proposal) return;
    const base: SnapshotBundle = previewBaseline ?? {
      sare: sareState,
      dsp: dspParams,
      synthModules: saiState.synthModules,
      routingMatrix: saiState.routingMatrix,
      objective: saiState.currentObjective,
    };
    setUndoStack((prev) => [base, ...prev].slice(0, 10));
    applyProposalBundle(proposal, base);
    setIsPreviewing(false);
    setPreviewBaseline(null);
  };

  const handleUndoDirector = () => {
    if (undoStack.length === 0) return;
    const [last, ...rest] = undoStack;
    setUndoStack(rest);
    onChangeSareState(last.sare);
    onChangeDspParams(last.dsp);
    onChangeSaiState({
      ...saiState,
      synthModules: last.synthModules,
      routingMatrix: last.routingMatrix,
      currentObjective: last.objective,
    });
    engine.setSAISynthModules(last.synthModules);
    engine.setSAIRoutingMatrix(last.routingMatrix);
  };

  // Scene Snapshot Recall & Save
  const allScenes = useMemo(
    () => [...FACTORY_QUANTUM_SCENES, ...userScenes],
    [userScenes]
  );

  const handleSelectScene = (sceneId: string) => {
    const found = allScenes.find((s) => s.id === sceneId);
    if (!found) return;
    setActiveSceneId(found.id);
    onLoadQuantumScene(found);
  };

  const handleSaveUserScene = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newSceneName.trim();
    if (!label) return;
    const snap: QuantumSceneSnapshot = {
      id: `user-scene-${Date.now()}`,
      name: label,
      tagline: `Saved console state · Seat ${sareState.selectedSeatId}`,
      category: 'user',
      dspParams: { ...dspParams, eq32: [...dspParams.eq32] },
      sareState: {
        ...sareState,
        hall: { ...sareState.hall },
        speakers: sareState.speakers.map((sp) => ({
          ...sp,
          position: { ...sp.position },
          eqBands: sp.eqBands ? ([...sp.eqBands.map((b) => ({ ...b }))] as VirtualSpeaker['eqBands']) : undefined,
        })),
      },
      synthModules: saiState.synthModules.map((m) => ({ ...m, routeGroups: [...m.routeGroups] })),
      routingMatrix: { ...saiState.routingMatrix },
      speakerPermissions: { ...saiState.speakerPermissions },
      globalLocks: { ...saiState.globalLocks },
      createdAt: new Date().toISOString(),
    };
    const next = [snap, ...userScenes].slice(0, 16);
    setUserScenes(next);
    saveUserQuantumScenes(next);
    setActiveSceneId(snap.id);
    setNewSceneName('');
    setSavingSceneOpen(false);
  };

  const handleDeleteUserScene = (id: string) => {
    const next = userScenes.filter((s) => s.id !== id);
    setUserScenes(next);
    saveUserQuantumScenes(next);
    if (activeSceneId === id) setActiveSceneId('scene-grand-cinema');
  };

  // Master Fader Dragging (-6 .. +6 dB)
  const updateMasterFromPointer = useCallback(
    (clientY: number, fine: boolean) => {
      const track = masterTrackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      const relY = clamp((rect.bottom - clientY) / Math.max(1, rect.height), 0, 1);
      const raw = -6 + relY * 12;
      const step = fine ? 0.05 : 0.1;
      const snapped = clamp(Number((Math.round(raw / step) * step).toFixed(2)), -6, 6);
      onChangeDspParams({ ...dspParams, outputGainDb: snapped });
    },
    [dspParams, onChangeDspParams]
  );

  const masterPct = clamp(((dspParams.outputGainDb + 6) / 12) * 100, 0, 100);
  const outPeakMax = Math.max(meters.outputPeakL, meters.outputPeakR);
  const headroomDb = Math.max(0, Number((dspParams.limiterCeilingDb - outPeakMax).toFixed(1)));
  const engineActive = enginePowered && !isBypassed;
  const activeScene = allScenes.find((s) => s.id === activeSceneId);

  const selectedAcoustic = acousticsMap.get(selectedSpeaker.id);
  const eqBands = selectedSpeaker.eqBands ?? createDefaultChannelEqBands();
  const precisionCurvePts = useMemo(
    () => computePrecisionSvgPath(selectedSpeaker),
    [selectedSpeaker]
  );

  return (
    <div className="rounded-2xl bg-gradient-to-b from-[#16181E] via-[#111217] to-[#0B0C10] border border-[#2C2F39] shadow-[0_24px_60px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.06)] p-3 sm:p-4 flex flex-col gap-3">
      {/* TOP CONSOLE CHASSIS HEADER */}
      <div className="rounded-xl bg-[#0D0E12] border border-[#272A33] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        {/* Brand & Hardware Telemetry */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-xs font-bold tracking-[0.22em] text-[#F1D28E] uppercase">
              SONORA QUANTUM
            </span>
            <span className="text-[10px] font-mono text-[#7C7870] uppercase tracking-wider hidden sm:inline">
              16-CH AI Mixing Desk
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[#9E998E] tabular-nums">
            <span className="px-1.5 py-0.5 rounded bg-[#14161D] border border-[#262934] text-[#D8D3C8]">
              {perfTelemetry.sampleRate > 0 ? `${(perfTelemetry.sampleRate / 1000).toFixed(1)}kHz` : '—'}
            </span>
            {perfTelemetry.baseLatencyMs !== null && (
              <span className="px-1.5 py-0.5 rounded bg-[#14161D] border border-[#262934]">
                Lat {perfTelemetry.baseLatencyMs}ms
              </span>
            )}
            <span className="px-1.5 py-0.5 rounded bg-[#14161D] border border-[#262934]">
              FX {perfTelemetry.sareChannelFxCount}/16
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#14161D] border border-[#262934]">
              {perfTelemetry.workletActive ? 'LookAhead' : 'SafeLim'}
            </span>
            {perfTelemetry.jsHeapUsedMb !== null && (
              <span className="hidden lg:inline px-1.5 py-0.5 rounded bg-[#14161D] border border-[#262934]">
                Heap {perfTelemetry.jsHeapUsedMb}MB
              </span>
            )}
          </div>
        </div>

        {/* Scene Snapshots & Performance Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Scene Selector */}
          <div className="flex items-center gap-1 bg-[#14161D] border border-[#2A2D37] rounded-lg px-2 py-1">
            <span className="text-[9.5px] font-mono uppercase text-[#D9B36C]">Scene</span>
            <select
              value={activeSceneId}
              onChange={(e) => handleSelectScene(e.target.value)}
              aria-label="Quantum scene snapshot"
              className="bg-transparent text-[11px] font-mono text-[#F4F1EA] focus:outline-none max-w-[190px]"
            >
              <optgroup label="Factory Scenes (8)" className="bg-[#121318] text-[#D9B36C]">
                {FACTORY_QUANTUM_SCENES.map((sc) => (
                  <option key={sc.id} value={sc.id} className="bg-[#121318] text-[#F4F1EA]">
                    {sc.name}
                  </option>
                ))}
              </optgroup>
              {userScenes.length > 0 && (
                <optgroup label="User Scenes" className="bg-[#121318] text-[#9ED0D9]">
                  {userScenes.map((sc) => (
                    <option key={sc.id} value={sc.id} className="bg-[#121318] text-[#F4F1EA]">
                      {sc.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {activeScene?.category === 'user' && (
              <button
                type="button"
                onClick={() => handleDeleteUserScene(activeScene.id)}
                title="Delete user scene"
                className="text-rose-300/80 hover:text-rose-200 p-0.5"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setSavingSceneOpen((v) => !v)}
              title="Save current console state as scene snapshot"
              className="p-0.5 text-[#D9B36C] hover:text-[#FFF2CC]"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* StreamLock Buffer Profile */}
          <div
            className="flex items-center gap-1 bg-[#14161D] border border-[#2A2D37] rounded-lg px-2 py-1"
            title={STREAMLOCK_PROFILES[streamLockProfile].avSyncNote}
          >
            <span className="text-[9.5px] font-mono uppercase text-[#9ED0D9]">Lock</span>
            <select
              aria-label="StreamLock buffer profile"
              value={streamLockProfile}
              onChange={(e) => {
                const next = e.target.value as StreamLockProfile;
                if (onChangeStreamLockProfile) onChangeStreamLockProfile(next);
                else engine.setStreamLockProfile(next);
              }}
              className="bg-transparent text-[10.5px] font-mono text-[#F4F1EA] focus:outline-none"
            >
              {(
                ['automatic', 'low-latency', 'balanced', 'ultra-smooth'] as StreamLockProfile[]
              ).map((id) => (
                <option key={id} value={id} className="bg-[#121318] text-[#F4F1EA]">
                  {STREAMLOCK_PROFILES[id].shortLabel}
                </option>
              ))}
            </select>
          </div>

          {/* Performance Mode */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#14161D] border border-[#2A2D37] text-[10px] font-mono">
            {(
              [
                ['lite', 'Lite'],
                ['reference', 'Ref'],
                ['ultra', 'Ultra'],
              ] as Array<[QuantumPerformanceMode, string]>
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangePerformanceMode(m)}
                title={`Graphics & SARE precision mode: ${m}`}
                className={`px-2 py-0.5 rounded transition-colors ${
                  performanceMode === m
                    ? 'bg-[#D9B36C]/25 text-[#F7E3B5]'
                    : 'text-[#8B867D] hover:text-[#ECE8DF]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleResetPeaks}
            className="px-2 py-1 rounded-lg bg-[#14161D] border border-[#2A2D37] text-[10px] font-mono text-[#C8C3B8] hover:text-[#F4F1EA] inline-flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" /> Clr Pk
          </button>

          <button
            type="button"
            onClick={onTogglePureAudioMode}
            className={`px-2 py-1 rounded-lg border text-[10px] font-mono inline-flex items-center gap-1 ${
              pureAudioMode
                ? 'border-[#D9B36C]/60 bg-[#D9B36C]/20 text-[#F7E3B5]'
                : 'bg-[#14161D] border-[#2A2D37] text-[#C8C3B8]'
            }`}
          >
            <Cpu className="w-3 h-3" /> {pureAudioMode ? 'Pure Audio' : 'Pure'}
          </button>
        </div>
      </div>

      {/* Save Scene Inline Strip */}
      {savingSceneOpen && (
        <form
          onSubmit={handleSaveUserScene}
          className="rounded-xl bg-[#0D0E12] border border-[#D9B36C]/35 px-3 py-2 flex flex-wrap items-center gap-2 text-xs"
        >
          <span className="font-mono text-[10.5px] text-[#D9B36C] uppercase">Save Snapshot:</span>
          <input
            type="text"
            value={newSceneName}
            onChange={(e) => setNewSceneName(e.target.value)}
            placeholder="e.g. Midnight Vocal Screening"
            className="flex-1 min-w-[200px] px-2.5 py-1 rounded bg-[#07080B] border border-[#282B34] text-[#F4F1EA] text-xs"
          />
          <button type="submit" className="gold-btn px-3 py-1 rounded text-xs font-semibold">
            Save Scene
          </button>
          <button
            type="button"
            onClick={() => setSavingSceneOpen(false)}
            className="px-2.5 py-1 rounded border border-[#282B34] text-[#9E998E] text-xs"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Scene Tagline Strip */}
      {activeScene && (
        <div className="px-1 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-[#9E998E]">
          <span>
            <strong className="text-[#E6C785]">{activeScene.name}</strong> — {activeScene.tagline}
          </span>
          <span>{isPlaying ? 'Signal Live' : 'Transport Standby'}</span>
        </div>
      )}

      {/* UPPER 3 HARDWARE DISPLAYS */}
      <QuantumDisplays
        signalCanvasRef={signalCanvasRef}
        signalSubMode={signalSubMode}
        onChangeSignalSubMode={setSignalSubMode}
        meters={meters}
        engineActive={engineActive}
        pureAudioMode={pureAudioMode}
        hall={sareState.hall}
        seats={seats}
        selectedSeatId={sareState.selectedSeatId}
        speakers={sareState.speakers}
        acoustics={acoustics}
        selectedSpeakerId={sareState.selectedSpeakerId}
        stageSubMode={stageSubMode}
        onChangeStageSubMode={setStageSubMode}
        onSelectSeat={onSelectSeat}
        onSelectSpeaker={handleSelectSpeaker}
        onOpenFull3D={onOpenFull3D}
        saiState={saiState}
        limiterCeilingDb={dspParams.limiterCeilingDb}
        masterTrimDb={sareState.masterTrimDb}
        promptInput={promptInput}
        onChangePromptInput={setPromptInput}
        isGenerating={isGenerating}
        directorError={directorError}
        lastFailedPrompt={lastFailedPrompt}
        autoApply={autoApply}
        onToggleAutoApply={setAutoApply}
        proposal={proposal}
        proposalSource={proposalSource}
        isPreviewing={isPreviewing}
        undoCount={undoStack.length}
        onAskDirector={(p) => void handleAskDirector(p)}
        onApplyReferenceConfig={handleApplyReferenceConfig}
        onUseLocalFallback={handleUseLocalFallback}
        onTogglePreview={handleTogglePreview}
        onApplyProposal={handleApplyProposal}
        onUndo={handleUndoDirector}
      />

      {/* MIDDLE MIXING DECK: 16 SIMULTANEOUS CHANNEL STRIPS + MASTER CONTROL SECTION */}
      <div className="flex flex-col lg:flex-row gap-3 items-stretch">
        {/* Left/Center: 16 Channel Strips Bay */}
        <div className="flex-1 min-w-0 rounded-xl bg-[#090A0D] border border-[#262932] p-2 overflow-x-auto">
          <div className="flex items-stretch gap-1.5 min-w-max">
            {sareState.speakers.map((spk, idx) => (
              <QuantumChannelStrip
                key={spk.id}
                index={idx + 1}
                speaker={spk}
                acoustic={acousticsMap.get(spk.id)}
                permission={
                  saiState.speakerPermissions[spk.id] ?? {
                    controlMode: 'ai-assisted',
                    locked: false,
                    maxGainDb: 4.5,
                  }
                }
                routingRow={saiState.routingMatrix[spk.id] ?? {}}
                selected={spk.id === sareState.selectedSpeakerId}
                hasAnySolo={hasAnySolo}
                registerMeterRef={registerMeterRef}
                registerPeakRef={registerPeakRef}
                onSelect={handleSelectSpeaker}
                onUpdateSpeaker={handleUpdateSpeaker}
                onUpdatePermission={handleUpdatePermission}
              />
            ))}
          </div>
        </div>

        {/* Right: Master Control Section */}
        <aside className="w-full lg:w-[278px] shrink-0 rounded-xl bg-gradient-to-b from-[#171920] via-[#101217] to-[#0A0B0F] border border-[#30333E] p-3 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-1.5">
            <span className="font-mono text-[10px] font-bold tracking-[0.16em] text-[#D9B36C] uppercase">
              Master Section
            </span>
            <span className="font-mono text-[9.5px] tabular-nums text-[#9ED0D9]">
              HDM {headroomDb.toFixed(1)} dB
            </span>
          </div>

          {/* Stereo Output Meters + Large Master Output Fader */}
          <div className="flex items-stretch justify-between gap-2.5 bg-[#0A0B0E] border border-[#22252E] rounded-lg p-2">
            {/* Stereo L/R Vertical Output Meters */}
            <div className="flex items-stretch gap-1.5">
              {[
                { label: 'L', fillRef: masterMeterLRef, pkRef: masterPeakLRef },
                { label: 'R', fillRef: masterMeterRRef, pkRef: masterPeakRRef },
              ].map((ch) => (
                <div key={ch.label} className="flex flex-col items-center gap-1">
                  <div className="w-3.5 h-[142px] rounded-[3px] bg-[#050608] border border-[#22252E] p-[1px] relative overflow-hidden flex flex-col justify-end">
                    <div
                      ref={ch.pkRef}
                      style={{ bottom: '0%', opacity: 0 }}
                      className="absolute inset-x-[1px] h-[2px] bg-[#FFF4D2] z-10 pointer-events-none"
                    />
                    <div
                      ref={ch.fillRef}
                      style={{
                        height: '0%',
                        backgroundImage:
                          'linear-gradient(to top, #22C55E 0%, #34D399 58%, #EAB308 80%, #EF4444 96%)',
                      }}
                      className="w-full relative"
                    />
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 pointer-events-none"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(to top, transparent 0px, transparent 4px, #050608 4px, #050608 6px)',
                      }}
                    />
                  </div>
                  <span className="font-mono text-[9px] text-[#9E998E]">{ch.label}</span>
                </div>
              ))}
            </div>

            {/* Large Master Fader (-6 .. +6 dB) */}
            <div className="flex flex-col items-center gap-1">
              <div
                ref={masterTrackRef}
                role="slider"
                tabIndex={0}
                aria-label="Master Output Trim Fader"
                aria-valuemin={-6}
                aria-valuemax={6}
                aria-valuenow={dspParams.outputGainDb}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDraggingMaster(true);
                  updateMasterFromPointer(e.clientY, e.shiftKey);
                }}
                onPointerMove={(e) => {
                  if (draggingMaster) updateMasterFromPointer(e.clientY, e.shiftKey);
                }}
                onPointerUp={(e) => {
                  if (!draggingMaster) return;
                  setDraggingMaster(false);
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                }}
                onDoubleClick={() => onChangeDspParams({ ...dspParams, outputGainDb: 0 })}
                title="Master Output Trim (-6..+6 dB, double-click 0 dB)"
                className="relative w-12 h-[142px] cursor-ns-resize touch-none flex items-center justify-center"
              >
                <div className="absolute inset-x-1 top-1/2 h-px bg-[#D9B36C]/45 pointer-events-none" />
                <div className="w-1.5 h-[128px] rounded-full bg-[#040507] border border-[#272A34] pointer-events-none" />
                <div
                  style={{ bottom: `calc(${masterPct}% * 0.82 + 2%)` }}
                  className={`absolute left-1/2 -translate-x-1/2 w-10 h-6 rounded-[4px] border border-[#E7C683] bg-gradient-to-b from-[#4C4F5C] via-[#2D303A] to-[#1A1C23] shadow-[0_3px_10px_rgba(0,0,0,0.9)] flex items-center justify-center pointer-events-none ${
                    draggingMaster ? '' : 'transition-[bottom] duration-150'
                  }`}
                >
                  <div className="w-7 h-[2px] rounded-full bg-[#F7E3B5]" />
                </div>
              </div>
              <span className="font-mono text-[9.5px] font-semibold tabular-nums text-[#F5D692]">
                {dspParams.outputGainDb >= 0 ? '+' : ''}
                {dspParams.outputGainDb.toFixed(1)}dB
              </span>
            </div>

            {/* Look-Ahead Limiter GR & Ceiling */}
            <div className="flex-1 flex flex-col justify-between gap-1.5 text-[9.5px] font-mono">
              <div className="rounded bg-[#07080B] border border-[#20232C] px-2 py-1">
                <div className="text-[8px] text-[#7C7870] uppercase">Limiter GR</div>
                <div className={limiterStats.reductionDb > 0.5 ? 'text-amber-300' : 'text-emerald-300'}>
                  -{limiterStats.reductionDb.toFixed(1)} dB
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-[#13151B] overflow-hidden">
                  <div
                    style={{ width: `${clamp((limiterStats.reductionDb / 12) * 100, 0, 100)}%` }}
                    className="h-full bg-amber-400"
                  />
                </div>
              </div>

              <label className="rounded bg-[#07080B] border border-[#20232C] px-2 py-1 flex flex-col gap-0.5">
                <div className="flex justify-between text-[8px] text-[#7C7870] uppercase">
                  <span>Ceiling</span>
                  <span className="text-[#ECE8DF]">{dspParams.limiterCeilingDb.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={-0.3}
                  step={0.1}
                  value={dspParams.limiterCeilingDb}
                  onChange={(e) =>
                    onChangeDspParams({ ...dspParams, limiterCeilingDb: Number(e.target.value) })
                  }
                  className="w-full accent-[#D9B36C]"
                />
              </label>

              <div className="rounded bg-[#07080B] border border-[#20232C] px-2 py-1 flex justify-between items-center text-[8.5px]">
                <span className="text-[#7C7870]">SARE TRIM</span>
                <span className="text-[#F5D692]">
                  {sareState.masterTrimDb >= 0 ? '+' : ''}
                  {sareState.masterTrimDb.toFixed(1)}dB
                </span>
              </div>
            </div>
          </div>

          {/* Hardware Console Switches */}
          <div className="grid grid-cols-3 gap-1.5 font-mono text-[9.5px]">
            <button
              type="button"
              onClick={onToggleMonoCheck}
              title="True (L+R)*0.5 Mono Compatibility Check"
              className={`py-1.5 px-1.5 rounded border font-semibold transition-colors ${
                monoCheck
                  ? 'bg-amber-500/25 border-amber-400/70 text-amber-200'
                  : 'bg-[#0C0D12] border-[#282B35] text-[#9E998E] hover:text-[#F4F1EA]'
              }`}
            >
              MONO {monoCheck ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={onToggleMonitorMute}
              title="Mute Speaker Output"
              className={`py-1.5 px-1.5 rounded border font-semibold inline-flex items-center justify-center gap-1 ${
                isMonitorMuted
                  ? 'bg-rose-500/30 border-rose-400/70 text-rose-100'
                  : 'bg-[#0C0D12] border-[#282B35] text-[#9E998E] hover:text-[#F4F1EA]'
              }`}
            >
              {isMonitorMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
              MUTE
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeSaiState({
                  ...saiState,
                  localAdaptiveEnabled: !saiState.localAdaptiveEnabled,
                })
              }
              title="Enable Local Deterministic AI Adaptive Engine"
              className={`py-1.5 px-1.5 rounded border font-semibold ${
                saiState.localAdaptiveEnabled
                  ? 'bg-[#D9B36C]/25 border-[#D9B36C]/70 text-[#F7E3B5]'
                  : 'bg-[#0C0D12] border-[#282B35] text-[#9E998E] hover:text-[#F4F1EA]'
              }`}
            >
              AI {saiState.localAdaptiveEnabled ? 'ADAPT' : 'MAN'}
            </button>

            <button
              type="button"
              onClick={() => onChangeSareState({ ...sareState, enabled: !sareState.enabled })}
              title="Toggle 16-Speaker Cinema Engine (SARE)"
              className={`py-1.5 px-1.5 rounded border font-semibold ${
                sareState.enabled
                  ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                  : 'bg-[#0C0D12] border-[#282B35] text-[#9E998E]'
              }`}
            >
              SARE {sareState.enabled ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={onToggleBypass}
              title="Emergency Hard Bypass"
              className={`py-1.5 px-1.5 rounded border font-semibold col-span-2 inline-flex items-center justify-center gap-1 ${
                isBypassed
                  ? 'bg-rose-500/35 border-rose-400 text-rose-100'
                  : 'bg-[#0C0D12] border-[#282B35] text-[#9E998E] hover:text-[#F4F1EA]'
              }`}
            >
              <ShieldAlert className="w-3 h-3" />
              {isBypassed ? 'EMERGENCY BYPASSED' : 'EMERGENCY BYPASS'}
            </button>
          </div>

          {/* SONORA ENGINE ON/OFF Circular True A/B Switch */}
          <div className="rounded-lg bg-[#090A0D] border border-[#262932] p-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onToggleEnginePowered}
              className="flex items-center gap-2.5 text-left group"
            >
              <span
                className={`w-10 h-10 rounded-full flex items-center justify-center border transition-all shrink-0 ${
                  engineActive
                    ? 'border-[#E7C683] bg-gradient-to-b from-[#E7C683]/35 to-[#B2873B]/25 text-[#FFF2CC] shadow-[0_0_16px_rgba(217,179,108,0.45)]'
                    : 'border-white/20 bg-white/[0.05] text-[#8E897F]'
                }`}
              >
                <Power className="w-4 h-4" />
              </span>
              <div className="leading-tight">
                <div
                  className={`font-mono text-[9px] uppercase tracking-widest font-bold ${
                    engineActive ? 'text-[#E7C683]' : 'text-[#8E897F]'
                  }`}
                >
                  SONORA ENGINE
                </div>
                <div className="text-[11px] font-semibold text-[#F4F1EA]">
                  {engineActive ? 'ON · Enhanced' : 'OFF · Original'}
                </div>
              </div>
            </button>

            <div className="flex flex-col gap-0.5 font-mono text-[9px]">
              <button
                type="button"
                onClick={() => onChangeABCompareMode('loudness-matched')}
                className={`px-2 py-0.5 rounded border ${
                  abCompareMode === 'loudness-matched'
                    ? 'border-[#D9B36C]/50 bg-[#D9B36C]/20 text-[#F7E3B5]'
                    : 'border-[#252832] text-[#7D7970]'
                }`}
              >
                Match {Math.abs(loudnessMatchTrimDb) >= 0.1 ? `${loudnessMatchTrimDb.toFixed(1)}` : ''}
              </button>
              <button
                type="button"
                onClick={() => onChangeABCompareMode('actual-output')}
                className={`px-2 py-0.5 rounded border ${
                  abCompareMode === 'actual-output'
                    ? 'border-white/30 bg-white/10 text-[#F4F1EA]'
                    : 'border-[#252832] text-[#7D7970]'
                }`}
              >
                Actual
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* LOWER HARDWARE DRAWER (Mounts only active panel for maximum efficiency) */}
      <section className="rounded-xl bg-[#0B0C10] border border-[#282B34] overflow-hidden">
        <div className="px-3 py-1.5 border-b border-[#20232C] bg-[#13151B] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 font-mono text-[10.5px]">
            {(
              [
                ['precision', `Ch ${selectedSpeaker.code} Precision DSP`],
                ['routing', 'Nodal Routing Matrix'],
                ['synth', 'Synthesis & Osc Lab'],
                ['dynamics', 'Dynamics & Bass Rack'],
                ['diag', 'DSP Diagnostics & 16 Tests'],
              ] as Array<[DrawerTabId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveDrawer(id)}
                className={`px-2.5 py-1 rounded-md border transition-colors ${
                  activeDrawer === id
                    ? 'border-[#D9B36C]/60 bg-[#D9B36C]/18 text-[#F7E3B5] font-semibold'
                    : 'border-transparent text-[#969188] hover:text-[#ECE8DF]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="font-mono text-[10px] text-[#7C7870] hidden sm:inline">
            {selectedSpeaker.name} · {selectedAcoustic ? `${selectedAcoustic.distanceM.toFixed(2)}m` : ''}
          </span>
        </div>

        <div className="p-3">
          {/* DRAWER TAB 1: CHANNEL PRECISION DSP */}
          {activeDrawer === 'precision' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 text-xs">
              {/* Left 5 cols: SVG Response Curve + Filters + Comp + Saturation */}
              <div className="xl:col-span-5 rounded-lg bg-[#08090C] border border-[#20232C] p-3 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sliders className="w-3.5 h-3.5 text-[#D9B36C]" />
                    <span className="font-semibold text-[#F4F1EA]">
                      #{SPEAKER_ORDER.indexOf(selectedSpeaker.id) + 1} {selectedSpeaker.code} — {selectedSpeaker.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateSpeaker(selectedSpeaker.id, {
                        inputTrimDb: 0,
                        hpfEnabled: false,
                        hpfHz: 80,
                        lpfEnabled: false,
                        lpfHz: 16000,
                        eqEnabled: false,
                        eqBands: createDefaultChannelEqBands(),
                        compEnabled: false,
                        compThresholdDb: -18,
                        compRatio: 2.5,
                        satEnabled: false,
                        satDrive: 0,
                      })
                    }
                    className="px-2 py-0.5 rounded border border-[#2A2D37] text-[10px] font-mono text-[#B0ABA0] hover:text-[#F4F1EA]"
                  >
                    Reset Ch FX
                  </button>
                </div>

                {/* Live Channel Frequency Curve */}
                <div className="h-[110px] rounded bg-[#050608] border border-[#1E2028] p-1">
                  <svg viewBox="0 0 400 110" preserveAspectRatio="none" className="w-full h-full block">
                    <line x1="0" y1="55" x2="400" y2="55" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
                    <line x1="0" y1="27" x2="400" y2="27" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
                    <line x1="0" y1="83" x2="400" y2="83" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
                    <polyline points={precisionCurvePts} fill="none" stroke="#E7C278" strokeWidth="2" />
                  </svg>
                </div>

                {/* HPF / LPF / Comp / Saturation Controls */}
                <div className="grid grid-cols-2 gap-2.5 font-mono text-[10.5px]">
                  <div className="rounded bg-[#0C0D11] border border-[#1F222A] p-2 flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateSpeaker(selectedSpeaker.id, { hpfEnabled: !selectedSpeaker.hpfEnabled })
                        }
                        className={`px-1.5 py-0.5 rounded text-[9.5px] border ${
                          selectedSpeaker.hpfEnabled
                            ? 'border-[#D9B36C]/60 bg-[#D9B36C]/20 text-[#F7E3B5]'
                            : 'border-[#2A2D37] text-[#8E897F]'
                        }`}
                      >
                        HPF {selectedSpeaker.hpfEnabled ? 'ON' : 'OFF'}
                      </button>
                      <span className="text-[#ECE8DF]">{selectedSpeaker.hpfHz ?? 80} Hz</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={260}
                      step={2}
                      value={selectedSpeaker.hpfHz ?? 80}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, {
                          hpfEnabled: true,
                          hpfHz: Number(e.target.value),
                        })
                      }
                      className="accent-[#D9B36C]"
                    />
                  </div>

                  <div className="rounded bg-[#0C0D11] border border-[#1F222A] p-2 flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateSpeaker(selectedSpeaker.id, { lpfEnabled: !selectedSpeaker.lpfEnabled })
                        }
                        className={`px-1.5 py-0.5 rounded text-[9.5px] border ${
                          selectedSpeaker.lpfEnabled
                            ? 'border-[#D9B36C]/60 bg-[#D9B36C]/20 text-[#F7E3B5]'
                            : 'border-[#2A2D37] text-[#8E897F]'
                        }`}
                      >
                        LPF {selectedSpeaker.lpfEnabled ? 'ON' : 'OFF'}
                      </button>
                      <span className="text-[#ECE8DF]">
                        {((selectedSpeaker.lpfHz ?? 16000) / 1000).toFixed(1)} kHz
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1500}
                      max={20000}
                      step={250}
                      value={selectedSpeaker.lpfHz ?? 16000}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, {
                          lpfEnabled: true,
                          lpfHz: Number(e.target.value),
                        })
                      }
                      className="accent-[#D9B36C]"
                    />
                  </div>

                  <div className="rounded bg-[#0C0D11] border border-[#1F222A] p-2 flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateSpeaker(selectedSpeaker.id, { compEnabled: !selectedSpeaker.compEnabled })
                        }
                        className={`px-1.5 py-0.5 rounded text-[9.5px] border ${
                          selectedSpeaker.compEnabled
                            ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                            : 'border-[#2A2D37] text-[#8E897F]'
                        }`}
                      >
                        COMP {selectedSpeaker.compEnabled ? 'ON' : 'OFF'}
                      </button>
                      <span className="text-[#ECE8DF]">
                        {selectedSpeaker.compThresholdDb ?? -18}dB · {selectedSpeaker.compRatio ?? 2.5}:1
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-36}
                      max={0}
                      step={1}
                      value={selectedSpeaker.compThresholdDb ?? -18}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, {
                          compEnabled: true,
                          compThresholdDb: Number(e.target.value),
                        })
                      }
                      className="accent-sky-400"
                    />
                  </div>

                  <div className="rounded bg-[#0C0D11] border border-[#1F222A] p-2 flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateSpeaker(selectedSpeaker.id, { satEnabled: !selectedSpeaker.satEnabled })
                        }
                        className={`px-1.5 py-0.5 rounded text-[9.5px] border ${
                          selectedSpeaker.satEnabled
                            ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                            : 'border-[#2A2D37] text-[#8E897F]'
                        }`}
                      >
                        SAT {selectedSpeaker.satEnabled ? 'ON' : 'OFF'}
                      </button>
                      <span className="text-[#ECE8DF]">{selectedSpeaker.satDrive ?? 0}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={2}
                      value={selectedSpeaker.satDrive ?? 0}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, {
                          satEnabled: Number(e.target.value) > 0,
                          satDrive: Number(e.target.value),
                        })
                      }
                      className="accent-amber-400"
                    />
                  </div>
                </div>
              </div>

              {/* Right 7 cols: 4-Band Parametric EQ + Spatial Alignment */}
              <div className="xl:col-span-7 flex flex-col gap-3">
                <div className="rounded-lg bg-[#08090C] border border-[#20232C] p-3 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#D9B36C]">
                      4-Band Channel Parametric EQ ({selectedSpeaker.code})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateSpeaker(selectedSpeaker.id, { eqEnabled: !selectedSpeaker.eqEnabled })
                      }
                      className={`px-2.5 py-0.5 rounded text-[10px] font-mono border ${
                        selectedSpeaker.eqEnabled
                          ? 'border-[#D9B36C]/60 bg-[#D9B36C]/20 text-[#F7E3B5]'
                          : 'border-[#2A2D37] text-[#8E897F]'
                      }`}
                    >
                      EQ {selectedSpeaker.eqEnabled ? 'ACTIVE' : 'BYPASSED'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[10px]">
                    {eqBands.map((band, bIdx) => {
                      const updateBand = (patch: Partial<typeof band>) => {
                        const nextBands = eqBands.map((b, i) => (i === bIdx ? { ...b, ...patch } : b)) as NonNullable<
                          VirtualSpeaker['eqBands']
                        >;
                        handleUpdateSpeaker(selectedSpeaker.id, { eqEnabled: true, eqBands: nextBands });
                      };
                      return (
                        <div
                          key={bIdx}
                          className="rounded bg-[#0D0F14] border border-[#20232C] p-2 flex flex-col gap-1.5"
                        >
                          <div className="flex justify-between text-[#D9B36C]">
                            <span>Band {bIdx + 1}</span>
                            <span className="text-[#F4F1EA]">
                              {band.gainDb >= 0 ? '+' : ''}
                              {band.gainDb.toFixed(1)}dB
                            </span>
                          </div>
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[8.5px] text-[#7D7970]">
                              Gain ({band.freqHz >= 1000 ? `${(band.freqHz / 1000).toFixed(1)}k` : band.freqHz}Hz)
                            </span>
                            <input
                              type="range"
                              min={-12}
                              max={12}
                              step={0.5}
                              value={band.gainDb}
                              onChange={(e) => updateBand({ gainDb: Number(e.target.value) })}
                              className="accent-[#D9B36C]"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[8.5px] text-[#7D7970]">Freq Hz</span>
                            <input
                              type="range"
                              min={30}
                              max={16000}
                              step={10}
                              value={band.freqHz}
                              onChange={(e) => updateBand({ freqHz: Number(e.target.value) })}
                              className="accent-[#65A4B0]"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[8.5px] text-[#7D7970]">Q: {band.q.toFixed(2)}</span>
                            <input
                              type="range"
                              min={0.4}
                              max={6}
                              step={0.1}
                              value={band.q}
                              onChange={(e) => updateBand({ q: Number(e.target.value) })}
                              className="accent-[#8E897F]"
                            />
                          </label>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Spatial Alignment & Crossover Row */}
                <div className="rounded-lg bg-[#08090C] border border-[#20232C] p-3 grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-[10px]">
                  <label className="flex flex-col gap-1">
                    <span className="text-[#9E998E] flex justify-between">
                      <span>Delay Align</span>
                      <span className="text-[#F4F1EA]">{selectedSpeaker.delayMs.toFixed(1)} ms</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={60}
                      step={0.5}
                      value={selectedSpeaker.delayMs}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, { delayMs: Number(e.target.value) })
                      }
                      className="accent-[#D9B36C]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#9E998E] flex justify-between">
                      <span>Crossover</span>
                      <span className="text-[#F4F1EA]">{selectedSpeaker.crossoverHz} Hz</span>
                    </span>
                    <input
                      type="range"
                      min={40}
                      max={200}
                      step={5}
                      value={selectedSpeaker.crossoverHz}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, { crossoverHz: Number(e.target.value) })
                      }
                      className="accent-[#D9B36C]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#9E998E] flex justify-between">
                      <span>Directivity</span>
                      <span className="text-[#F4F1EA]">{Math.round(selectedSpeaker.directivity * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selectedSpeaker.directivity}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, { directivity: Number(e.target.value) })
                      }
                      className="accent-[#D9B36C]"
                    />
                  </label>
                  <div className="flex flex-col justify-between">
                    <span className="text-[#9E998E]">Az / Elev / Dist</span>
                    <span className="text-[#9ED0D9]">
                      {selectedAcoustic
                        ? `${Math.round(selectedAcoustic.azimuthDeg)}° / ${Math.round(
                            selectedAcoustic.elevationDeg
                          )}° / ${selectedAcoustic.distanceM.toFixed(1)}m`
                        : '—'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* DRAWER TAB 2: NODAL ROUTING MATRIX */}
          {activeDrawer === 'routing' && (
            <SAIRoutingMatrix
              speakers={sareState.speakers}
              matrix={saiState.routingMatrix}
              locked={saiState.globalLocks.routing}
              onToggleLock={() =>
                onChangeSaiState({
                  ...saiState,
                  globalLocks: { ...saiState.globalLocks, routing: !saiState.globalLocks.routing },
                })
              }
              onChangeCell={handleChangeRoutingCell}
              onAutoRoute={handleAutoRoute}
              onResetMatrix={handleResetMatrix}
            />
          )}

          {/* DRAWER TAB 3: SYNTHESIS & OSCILLATION LAB */}
          {activeDrawer === 'synth' && (
            <div className="flex flex-col gap-4">
              <SAISynthRack
                modules={saiState.synthModules}
                onUpdateModule={handleUpdateSynthModule}
                meterBarRefs={synthMeterRefs}
              />
              <div className="pt-3 border-t border-white/10">
                <SAIOscillationLab
                  speakers={sareState.speakers}
                  acoustics={acoustics}
                  selectedSpeakerId={sareState.selectedSpeakerId}
                  onSelectSpeaker={handleSelectSpeaker}
                  referenceSpeakerId={saiState.referenceSpeakerId}
                  onChangeReferenceSpeaker={(id) =>
                    onChangeSaiState({ ...saiState, referenceSpeakerId: id })
                  }
                  analysisFreqHz={saiState.selectedAnalysisFreqHz}
                  onChangeAnalysisFreqHz={(hz) =>
                    onChangeSaiState({ ...saiState, selectedAnalysisFreqHz: hz })
                  }
                  oscillator={saiState.oscillator}
                  onChangeOscillator={handleChangeOscillator}
                  onUpdateSpeaker={handleUpdateSpeaker}
                  onApplyPhaseAlignment={handleApplyPhaseAlignment}
                  scopeCanvasRef={scopeCanvasRef}
                  spectrumCanvasRef={spectrumCanvasRef}
                  selectedTelemetry={selectedTelemetry}
                  correlationsSnapshot={correlationsSnapshot}
                  pureAudioMode={pureAudioMode}
                />
              </div>
            </div>
          )}

          {/* DRAWER TAB 4: SHARED DYNAMICS, 3-BAND BASS & ROOM RACK */}
          {activeDrawer === 'dynamics' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 font-mono text-[10.5px]">
              {/* Col 1: 3-Band Cinema Bass + Sub */}
              <div className="rounded-lg bg-[#08090C] border border-[#20232C] p-3 flex flex-col gap-2">
                <div className="text-[#D9B36C] font-semibold uppercase tracking-wider flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5" /> 3-Band Cinema Bass
                </div>
                {(
                  [
                    ['Sub (20–45 Hz)', sareState.bassSubGainDb, 'bassSubGainDb', -6, 9],
                    ['Impact (45–80 Hz)', sareState.bassImpactGainDb, 'bassImpactGainDb', -6, 9],
                    ['Punch (80–150 Hz)', sareState.bassPunchGainDb, 'bassPunchGainDb', -6, 9],
                    ['LFE Master dB', sareState.lfeGainDb, 'lfeGainDb', -12, 9],
                  ] as const
                ).map(([lbl, val, key, min, max]) => (
                  <label key={key} className="flex flex-col gap-0.5">
                    <span className="flex justify-between text-[#9E998E]">
                      <span>{lbl}</span>
                      <span className="text-[#F4F1EA]">
                        {val >= 0 ? '+' : ''}
                        {val.toFixed(1)} dB
                      </span>
                    </span>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={0.5}
                      value={val}
                      onChange={(e) =>
                        onChangeSareState({ ...sareState, [key]: Number(e.target.value) })
                      }
                      className="accent-[#DF6A56]"
                    />
                  </label>
                ))}
                <label className="flex flex-col gap-0.5">
                  <span className="flex justify-between text-[#9E998E]">
                    <span>Warm Bass Harmonics</span>
                    <span className="text-[#F4F1EA]">{sareState.bassHarmonicDrive}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sareState.bassHarmonicDrive}
                    onChange={(e) =>
                      onChangeSareState({
                        ...sareState,
                        bassHarmonicDrive: Number(e.target.value),
                      })
                    }
                    className="accent-[#DF6A56]"
                  />
                </label>
              </div>

              {/* Col 2: Glue Comp, Clarity, Vocals & Exciter */}
              <div className="rounded-lg bg-[#08090C] border border-[#20232C] p-3 flex flex-col gap-2">
                <div className="text-[#D9B36C] font-semibold uppercase tracking-wider">
                  Master Dynamics & Clarity
                </div>
                <label className="flex flex-col gap-0.5">
                  <span className="flex justify-between text-[#9E998E]">
                    <span>Glue Comp Threshold</span>
                    <span className="text-[#F4F1EA]">{dspParams.compThreshold} dB</span>
                  </span>
                  <input
                    type="range"
                    min={-36}
                    max={0}
                    value={dspParams.compThreshold}
                    onChange={(e) =>
                      onChangeDspParams({ ...dspParams, compThreshold: Number(e.target.value) })
                    }
                    className="accent-[#D9B36C]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="flex justify-between text-[#9E998E]">
                    <span>Glue Ratio</span>
                    <span className="text-[#F4F1EA]">{dspParams.compRatio.toFixed(1)}:1</span>
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={8}
                    step={0.2}
                    value={dspParams.compRatio}
                    onChange={(e) =>
                      onChangeDspParams({ ...dspParams, compRatio: Number(e.target.value) })
                    }
                    className="accent-[#D9B36C]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="flex justify-between text-[#9E998E]">
                    <span>Vocal Presence</span>
                    <span className="text-[#F4F1EA]">{dspParams.vocalEnhance}%</span>
                  </span>
                  <input
                    type="range"
                    min={-50}
                    max={100}
                    value={dspParams.vocalEnhance}
                    onChange={(e) =>
                      onChangeDspParams({ ...dspParams, vocalEnhance: Number(e.target.value) })
                    }
                    className="accent-[#D9B36C]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="flex justify-between text-[#9E998E]">
                    <span>Transient Clarity</span>
                    <span className="text-[#F4F1EA]">{dspParams.clarityAmount}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={dspParams.clarityAmount}
                    onChange={(e) =>
                      onChangeDspParams({ ...dspParams, clarityAmount: Number(e.target.value) })
                    }
                    className="accent-[#D9B36C]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="flex justify-between text-[#9E998E]">
                    <span>Air Shelf (11.2k)</span>
                    <span className="text-[#F4F1EA]">+{dspParams.airBoostDb.toFixed(1)} dB</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={0.2}
                    value={dspParams.airBoostDb}
                    onChange={(e) =>
                      onChangeDspParams({ ...dspParams, airBoostDb: Number(e.target.value) })
                    }
                    className="accent-[#D9B36C]"
                  />
                </label>
              </div>

              {/* Col 3: Spatial Upmix, Hall Reverb & Calibration */}
              <div className="rounded-lg bg-[#08090C] border border-[#20232C] p-3 flex flex-col gap-2">
                <div className="text-[#D9B36C] font-semibold uppercase tracking-wider">
                  Room Acoustics & Calibration
                </div>
                <label className="flex flex-col gap-0.5">
                  <span className="flex justify-between text-[#9E998E]">
                    <span>Stereo Upmix Width</span>
                    <span className="text-[#F4F1EA]">{sareState.upmixWidth}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sareState.upmixWidth}
                    onChange={(e) =>
                      onChangeSareState({ ...sareState, upmixWidth: Number(e.target.value) })
                    }
                    className="accent-[#5EB8C4]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="flex justify-between text-[#9E998E]">
                    <span>Binaural Externalization</span>
                    <span className="text-[#F4F1EA]">{sareState.externalization}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sareState.externalization}
                    onChange={(e) =>
                      onChangeSareState({ ...sareState, externalization: Number(e.target.value) })
                    }
                    className="accent-[#5EB8C4]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="flex justify-between text-[#9E998E]">
                    <span>Hall Reverb Mix</span>
                    <span className="text-[#F4F1EA]">{Math.round(sareState.hall.reverbMix * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={0.6}
                    step={0.01}
                    value={sareState.hall.reverbMix}
                    onChange={(e) =>
                      onChangeSareState({
                        ...sareState,
                        hall: { ...sareState.hall, reverbMix: Number(e.target.value) },
                      })
                    }
                    className="accent-[#5EB8C4]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="flex justify-between text-[#9E998E]">
                    <span>Early Reflections</span>
                    <span className="text-[#F4F1EA]">
                      {Math.round(sareState.hall.reflectionStrength * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={sareState.hall.reflectionStrength}
                    onChange={(e) =>
                      onChangeSareState({
                        ...sareState,
                        hall: { ...sareState.hall, reflectionStrength: Number(e.target.value) },
                      })
                    }
                    className="accent-[#5EB8C4]"
                  />
                </label>
                <label className="flex flex-col gap-1 pt-0.5">
                  <span className="text-[#9E998E]">Output Target / Calibration</span>
                  <select
                    value={dspParams.calibrationDevice}
                    onChange={(e) =>
                      onChangeDspParams({
                        ...dspParams,
                        calibrationDevice: e.target.value as CalibrationDevice,
                      })
                    }
                    className="px-2 py-1 rounded bg-[#14161D] border border-[#2A2D37] text-[#F4F1EA]"
                  >
                    <option value="none">Flat Studio Reference</option>
                    <option value="over-ear">Open/Closed Over-Ear Headphones</option>
                    <option value="iem">In-Ear Monitors (IEM)</option>
                    <option value="laptop">Laptop / Compact Speakers</option>
                    <option value="club-pa">Large Concert / Cinema PA</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          {/* DRAWER TAB 5: DIAGNOSTICS */}
          {activeDrawer === 'diag' && (
            <DSPDiagnosticPanel
              engine={engine}
              streamLockProfile={streamLockProfile}
              onChangeStreamLockProfile={onChangeStreamLockProfile}
            />
          )}
        </div>
      </section>
    </div>
  );
};
