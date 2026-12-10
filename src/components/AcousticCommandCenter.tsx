import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Dna,
  Eye,
  EyeOff,
  Grid,
  Loader2,
  Lock,
  Power,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import { SonoraDSPEngine } from '../audio/dspEngine';
import { PerformanceTierState, StreamLockProfile } from '../audio/streamLock';
import { DSPParams, EQ32_FREQUENCIES, LiveMeters } from '../types/audio';
import {
  CameraMode,
  ComputedSpeakerAcoustics,
  SAREState,
  SAREVizOptions,
  SpeakerId,
  Vec3,
  VirtualSpeaker,
} from '../types/sare';
import {
  ControlMode,
  createDefaultRoutingMatrix,
  OscillatorLabConfig,
  PhaseAlignmentSuggestion,
  RatedSAIConfig,
  RoutingMatrixState,
  SAIDirectorRawResponse,
  SAIState,
  SignalBusId,
  SoundDNAProfile,
  SpeakerDetailedTelemetry,
  SynthModuleConfig,
  SynthModuleId,
  ValidatedSAIProposal,
} from '../types/sai';
import {
  buildRuleBasedSAIProposal,
  computeAIAutoRouting,
  computeLocalAdaptiveStep,
  DETERMINISTIC_REFERENCE_CONFIGS,
  validateAndOptimizeSAIProposal,
} from '../audio/saiOptimizer';
import { CinemaAuditorium3D } from './CinemaAuditorium3D';
import { SAIOscillationLab } from './sai/SAIOscillationLab';
import { SAIRoutingMatrix, SAISynthRack } from './sai/SAISynthAndRouting';
import { SAISoundDNAPanel } from './sai/SAISoundDNAPanel';
import { DSPDiagnosticPanel } from './sai/DSPDiagnosticPanel';

const EXAMPLE_PROMPTS = [
  'Make it sound like a premium cinema.',
  'Give me deep bass with crystal-clear vocals.',
  'Make the singer sound like they are standing in front of me.',
  'Make it sound like a live Bollywood concert.',
  'Surround me with instruments but keep vocals centered.',
  'Make the bass powerful without muddying the music.',
  'Use only the front and overhead speakers.',
  'Create a massive soundstage without artificial echo.',
];

interface AcousticCommandCenterProps {
  engine: SonoraDSPEngine;
  sareState: SAREState;
  acoustics: ComputedSpeakerAcoustics[];
  dspParams: DSPParams;
  saiState: SAIState;
  meters: LiveMeters;
  limiterStats: { reductionDb: number; clipped: number; isLookahead: boolean };
  isPlaying: boolean;
  isEnhanced: boolean;
  enginePowered: boolean;
  pureAudioMode: boolean;
  streamLockProfile?: StreamLockProfile;
  onChangeStreamLockProfile?: (profile: StreamLockProfile) => void;
  perfTier?: PerformanceTierState;
  forceShow3D?: boolean;
  onForceResume3D?: () => void;
  onToggleEnginePowered: () => void;
  onTogglePureAudioMode: () => void;
  onChangeSareState: (next: SAREState) => void;
  onChangeDspParams: (next: DSPParams) => void;
  onChangeSaiState: (next: SAIState) => void;
  onSelectSeat: (seatId: string) => void;
  onMoveSpeaker: (speakerId: SpeakerId, nextPos: Vec3) => void;
  onChangeCameraMode: (mode: CameraMode) => void;
  onToggleViz: (key: keyof SAREVizOptions) => void;
}

interface SnapshotBundle {
  sare: SAREState;
  dsp: DSPParams;
  synthModules: SynthModuleConfig[];
  routingMatrix: RoutingMatrixState;
  objective: string;
}

type SectionKey =
  | 'director'
  | 'diag'
  | 'stage'
  | 'matrix16'
  | 'oscLab'
  | 'synthRack'
  | 'routing'
  | 'soundDna';

export const AcousticCommandCenter: React.FC<AcousticCommandCenterProps> = ({
  engine,
  sareState,
  acoustics,
  dspParams,
  saiState,
  meters,
  limiterStats,
  isPlaying,
  isEnhanced,
  enginePowered,
  pureAudioMode,
  streamLockProfile,
  onChangeStreamLockProfile,
  perfTier,
  forceShow3D,
  onForceResume3D,
  onToggleEnginePowered,
  onTogglePureAudioMode,
  onChangeSareState,
  onChangeDspParams,
  onChangeSaiState,
  onSelectSeat,
  onMoveSpeaker,
  onChangeCameraMode,
  onToggleViz,
}) => {
  // Collapsible sections — all accessible on ONE desktop screen without tab switching
  const [open, setOpen] = useState<Record<SectionKey, boolean>>({
    director: true,
    diag: false,
    stage: true,
    matrix16: true,
    oscLab: true,
    synthRack: true,
    routing: false,
    soundDna: false,
  });

  const toggleSection = (key: SectionKey) =>
    setOpen((prev) => ({ ...prev, [key]: !prev[key] }));

  // Semantic AI Director state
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
  const initialBaselineRef = useRef<SnapshotBundle | null>(null);
  if (!initialBaselineRef.current) {
    initialBaselineRef.current = {
      sare: sareState,
      dsp: dspParams,
      synthModules: saiState.synthModules,
      routingMatrix: saiState.routingMatrix,
      objective: saiState.currentObjective,
    };
  }

  // Slow-rate text telemetry snapshot (~4 Hz) so React does not thrash at 60 FPS
  const [textTelemetry, setTextTelemetry] = useState<SpeakerDetailedTelemetry[]>([]);
  const [selectedSpeakerDetailOpen, setSelectedSpeakerDetailOpen] = useState(true);

  // Refs for direct canvas/DOM mutation inside the SINGLE animation scheduler (~20 FPS)
  const spkWaveCanvasRefs = useRef<Partial<Record<SpeakerId, HTMLCanvasElement | null>>>({});
  const spkSpecCanvasRefs = useRef<Partial<Record<SpeakerId, HTMLCanvasElement | null>>>({});
  const scopeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const spectrumCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const freqRespCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const synthMeterRefs = useRef<Partial<Record<SynthModuleId, HTMLDivElement | null>>>({});

  // Latest-state refs for rAF & adaptive loop without tearing down scheduler
  const latestRef = useRef({
    sareState,
    saiState,
    dspParams,
    meters,
    open,
    pureAudioMode,
    enginePowered,
    perfTier,
  });
  latestRef.current = {
    sareState,
    saiState,
    dspParams,
    meters,
    open,
    pureAudioMode,
    enginePowered,
    perfTier,
  };

  const acousticsMap = useMemo(() => {
    const m = new Map<SpeakerId, ComputedSpeakerAcoustics>();
    for (const a of acoustics) m.set(a.id, a);
    return m;
  }, [acoustics]);

  const telemetryMap = useMemo(() => {
    const m = new Map<SpeakerId, SpeakerDetailedTelemetry>();
    for (const t of textTelemetry) m.set(t.id, t);
    return m;
  }, [textTelemetry]);

  const correlationsSnapshot = useMemo(() => {
    const out: Partial<Record<SpeakerId, number>> = {};
    for (const t of textTelemetry) out[t.id] = t.phaseCorrelation;
    return out;
  }, [textTelemetry]);

  const selectedSpeaker = useMemo(
    () =>
      sareState.speakers.find((s) => s.id === sareState.selectedSpeakerId) ??
      sareState.speakers[0],
    [sareState.speakers, sareState.selectedSpeakerId]
  );

  // Helper: assigned signal bus summary string for a speaker
  const getAssignedBusSummary = useCallback(
    (id: SpeakerId): string => {
      const row = saiState.routingMatrix[id] ?? {};
      const active = (Object.entries(row) as Array<[SignalBusId, number]>)
        .filter(([, v]) => v > 0.01)
        .sort((a, b) => b[1] - a[1])
        .map(([k]) => k.slice(0, 3).toUpperCase());
      return active.length > 0 ? active.join('+') : 'NONE';
    },
    [saiState.routingMatrix]
  );

  // Helper: update a single virtual speaker
  const handleUpdateSpeaker = useCallback(
    (id: SpeakerId, patch: Partial<VirtualSpeaker>) => {
      onChangeSareState({
        ...sareState,
        speakers: sareState.speakers.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      });
    },
    [sareState, onChangeSareState]
  );

  const handleSelectSpeaker = useCallback(
    (id: SpeakerId) => {
      onChangeSareState({ ...sareState, selectedSpeakerId: id });
      setSelectedSpeakerDetailOpen(true);
    },
    [sareState, onChangeSareState]
  );

  const handleUpdateSpeakerPermission = useCallback(
    (id: SpeakerId, patch: Partial<SAIState['speakerPermissions'][SpeakerId]>) => {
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
      const nextSpeakers = sareState.speakers.map((spk) => {
        const perm = saiState.speakerPermissions[spk.id];
        const sug = map.get(spk.id);
        if (!sug || !spk.power || perm?.locked) return spk;
        return {
          ...spk,
          delayMs: sug.recommendedDelayMs,
          phaseInvert: sug.recommendedPhaseInvert,
        };
      });
      onChangeSareState({ ...sareState, speakers: nextSpeakers });
    },
    [sareState, saiState.speakerPermissions, onChangeSareState]
  );

  // Apply a validated AI proposal onto live state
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
          if (!spk.power) return spk; // NEVER enable user-disabled speakers
          const syncedLfeXo =
            spk.id === 'LFE' && p?.crossoverHz === undefined
              ? { crossoverHz: prop.sarePatch.subwooferCrossoverHz }
              : {};
          if (!p) {
            return spk.id === 'LFE' ? { ...spk, ...syncedLfeXo } : spk;
          }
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
          nextEq32[d.index] = Math.max(-12, Math.min(12, d.gainDb));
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

  // Semantic AI Layer: ONLY called when user explicitly submits a request!
  const handleAskDirector = async (customPrompt?: string) => {
    const goal = (customPrompt ?? promptInput).trim();
    if (!goal || isGenerating) return;
    setPromptInput(goal);
    setDirectorError(null);
    setIsGenerating(true);

    // Exit active preview cleanly before generating a new proposal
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
        onChangeSaiState({
          ...saiState,
          activeConflicts: validated.conflicts,
        });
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

  // Explicit deterministic reference config apply (no Gemini call)
  const handleApplyReferenceConfig = (presetId: (typeof DETERMINISTIC_REFERENCE_CONFIGS)[number]['id']) => {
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

  // Explicit offline rule-based fallback — ONLY called when user clicks fallback after seeing a real Gemini error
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
    setIsPreviewing(false);
    setPreviewBaseline(null);
    applyProposalBundle(validated, snap);
    engine.setAiUpdateStatus(`Offline fallback applied: ${validated.title}`);
  };

  const handleTogglePreviewProposal = () => {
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

  const handleUndo = () => {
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

  const handleRestoreInitial = () => {
    const base = initialBaselineRef.current;
    if (!base) return;
    setIsPreviewing(false);
    setPreviewBaseline(null);
    onChangeSareState(base.sare);
    onChangeDspParams(base.dsp);
    onChangeSaiState({
      ...saiState,
      synthModules: base.synthModules,
      routingMatrix: base.routingMatrix,
      currentObjective: base.objective,
      activeConflicts: [],
    });
    engine.setSAISynthModules(base.synthModules);
    engine.setSAIRoutingMatrix(base.routingMatrix);
  };

  const handleRateProposal = (rating: 'up' | 'down') => {
    if (!proposal) return;
    const entry: RatedSAIConfig = {
      id: proposal.id,
      objective: proposal.objective,
      title: proposal.title,
      rating,
      timestamp: new Date().toISOString(),
    };
    const nextList = [entry, ...saiState.ratedConfigs.filter((r) => r.id !== proposal.id)].slice(0, 24);
    onChangeSaiState({ ...saiState, ratedConfigs: nextList });
  };

  // --- SINGLE UNIFIED WORKSPACE ANIMATION SCHEDULER (~20 FPS, zero GC, pauses when hidden or Pure Audio) ---
  useEffect(() => {
    let rafId = 0;
    let lastDrawMs = 0;
    let lastTextMs = 0;

    const drawMiniWave = (
      canvas: HTMLCanvasElement,
      outWave: Float32Array,
      inWave: Float32Array | null,
      audible: boolean
    ) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      const mid = h * 0.5;
      ctx.clearRect(0, 0, w, h);

      // Center zero line
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(w, mid);
      ctx.stroke();

      // Subtle input waveform overlay
      if (inWave && audible) {
        ctx.strokeStyle = 'rgba(148,163,184,0.32)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        const step = Math.max(1, Math.floor(inWave.length / w));
        for (let x = 0; x < w; x++) {
          const s = inWave[Math.min(inWave.length - 1, x * step)] ?? 0;
          const y = mid - s * mid * 0.9;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // Live processed speaker output waveform
      ctx.strokeStyle = audible ? '#D9B36C' : 'rgba(159,154,144,0.28)';
      ctx.lineWidth = audible ? 1.4 : 1;
      ctx.beginPath();
      const step = Math.max(1, Math.floor(outWave.length / w));
      for (let x = 0; x < w; x++) {
        const s = audible ? outWave[Math.min(outWave.length - 1, x * step)] ?? 0 : 0;
        const y = mid - Math.max(-1, Math.min(1, s * 1.45)) * mid * 0.9;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };

    const drawMiniSpectrum = (canvas: HTMLCanvasElement, spec: Uint8Array, audible: boolean) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      const bars = 20;
      const bw = w / bars;
      for (let i = 0; i < bars; i++) {
        const idx = Math.min(spec.length - 1, Math.floor(Math.pow(i / bars, 1.45) * (spec.length * 0.8)));
        const v = audible ? spec[idx] / 255 : 0;
        const bh = Math.max(1, v * h);
        ctx.fillStyle = i < 4 ? '#E7B963' : i < 12 ? '#D9B36C' : '#9ED0D9';
        ctx.globalAlpha = audible ? 0.85 : 0.15;
        ctx.fillRect(i * bw + 0.5, h - bh, Math.max(1, bw - 1), bh);
      }
      ctx.globalAlpha = 1;
    };

    const drawFreqResponse = (canvas: HTMLCanvasElement, eq32: number[]) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      const mid = h * 0.5;
      ctx.clearRect(0, 0, w, h);

      // Grid lines (-6, 0, +6 dB)
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      for (const frac of [0.25, 0.5, 0.75]) {
        ctx.beginPath();
        ctx.moveTo(0, h * frac);
        ctx.lineTo(w, h * frac);
        ctx.stroke();
      }

      // Live EQ32 curve
      ctx.strokeStyle = '#D9B36C';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let i = 0; i < eq32.length; i++) {
        const x = (i / (eq32.length - 1)) * w;
        const g = Math.max(-12, Math.min(12, eq32[i] ?? 0));
        const y = mid - (g / 12) * (mid - 6);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Subtle fill under curve
      ctx.lineTo(w, mid);
      ctx.lineTo(0, mid);
      ctx.closePath();
      ctx.fillStyle = 'rgba(217,179,108,0.12)';
      ctx.fill();
    };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const cur = latestRef.current;
      if (document.hidden || cur.pureAudioMode) return;
      const tier = cur.perfTier?.tier ?? 0;
      const drawIntervalMs = tier >= 3 ? 115 : tier === 2 ? 88 : tier === 1 ? 68 : 50;
      if (now - lastDrawMs < drawIntervalMs) return;
      lastDrawMs = now;

      const telem = engine.readSAISpeakerTelemetry(
        cur.saiState.selectedAnalysisFreqHz,
        cur.saiState.referenceSpeakerId
      );
      const inWave = engine.readSAIInputWaveform();

      // 1. 16-Channel Speaker Matrix mini waveforms & spectra
      if (cur.open.matrix16 && telem.length > 0) {
        for (const t of telem) {
          const wc = spkWaveCanvasRefs.current[t.id];
          if (wc) drawMiniWave(wc, t.waveform, inWave, t.isAudible);
          const sc = spkSpecCanvasRefs.current[t.id];
          if (sc) drawMiniSpectrum(sc, t.spectrum, t.isAudible);
        }
      }

      // 2. Oscillation & Phase Laboratory large oscilloscope + FFT spectrum
      if (cur.open.oscLab && telem.length > 0) {
        const sel = telem.find((t) => t.id === cur.sareState.selectedSpeakerId) ?? telem[0];
        if (scopeCanvasRef.current) {
          drawMiniWave(scopeCanvasRef.current, sel.waveform, inWave, sel.isAudible);
        }
        if (spectrumCanvasRef.current) {
          const sc = spectrumCanvasRef.current;
          const ctx = sc.getContext('2d');
          if (ctx) {
            const w = sc.width;
            const h = sc.height;
            ctx.clearRect(0, 0, w, h);
            const bins = Math.min(96, sel.spectrum.length);
            const bw = w / bins;
            for (let i = 0; i < bins; i++) {
              const v = sel.isAudible ? sel.spectrum[i] / 255 : 0;
              const bh = Math.max(1, v * (h - 10));
              ctx.fillStyle = i < 8 ? '#F1C26B' : i < 36 ? '#D9B36C' : '#7BC4CF';
              ctx.fillRect(i * bw, h - bh, Math.max(1, bw - 0.6), bh);
            }
          }
        }
      }

      // 3. Synthesis rack live meter bars (direct DOM width update, zero React re-render!)
      if (cur.open.synthRack) {
        const sMeters = engine.readSAISynthMeters();
        (Object.keys(sMeters) as SynthModuleId[]).forEach((id) => {
          const el = synthMeterRefs.current[id];
          if (el) el.style.width = `${Math.round((sMeters[id] ?? 0) * 100)}%`;
        });
      }

      // 4. Master Frequency Response curve
      if (cur.open.stage && freqRespCanvasRef.current) {
        drawFreqResponse(freqRespCanvasRef.current, cur.dspParams.eq32);
      }

      // 5. Slow-rate numeric readout snapshot (~4 Hz)
      if (now - lastTextMs >= 260) {
        lastTextMs = now;
        if (telem.length > 0) {
          setTextTelemetry(telem);
        }
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [engine]);

  // --- LOCAL DETERMINISTIC ADAPTIVE DSP LAYER (~1.2 Hz when enabled, 100% offline, never calls Gemini) ---
  useEffect(() => {
    if (!saiState.localAdaptiveEnabled || !enginePowered) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const cur = latestRef.current;
      const peakDb = Math.max(cur.meters.outputPeakL, cur.meters.outputPeakR);
      const features = engine.readSAILocalAdaptiveFeatures(
        cur.meters.outputRmsDb,
        peakDb,
        cur.meters.correlation
      );
      if (!features) return;
      const step = computeLocalAdaptiveStep(features, cur.sareState, cur.saiState);

      if (step.speakerGainUpdates.length > 0 || step.bassPunchDeltaDb !== 0) {
        const gainMap = new Map(step.speakerGainUpdates.map((u) => [u.id, u.gainDb]));
        onChangeSareState({
          ...cur.sareState,
          bassPunchGainDb: Math.max(
            -6,
            Math.min(5.5, Number((cur.sareState.bassPunchGainDb + step.bassPunchDeltaDb).toFixed(2)))
          ),
          speakers: cur.sareState.speakers.map((s) =>
            gainMap.has(s.id) ? { ...s, gainDb: gainMap.get(s.id)! } : s
          ),
        });
      }

      let nextSynths = cur.saiState.synthModules;
      if (step.synthIntensityUpdates.length > 0) {
        const intMap = new Map(step.synthIntensityUpdates.map((u) => [u.id, u.intensity]));
        nextSynths = cur.saiState.synthModules.map((m) =>
          intMap.has(m.id) ? { ...m, intensity: intMap.get(m.id)! } : m
        );
        engine.setSAISynthModules(nextSynths);
      }

      if (
        step.note !== cur.saiState.lastAdaptiveNote ||
        step.synthIntensityUpdates.length > 0 ||
        step.conflicts.length !== cur.saiState.activeConflicts.length
      ) {
        onChangeSaiState({
          ...cur.saiState,
          synthModules: nextSynths,
          lastAdaptiveNote: step.note,
          activeConflicts: step.conflicts,
        });
      }
    }, 850);
    return () => window.clearInterval(timer);
  }, [saiState.localAdaptiveEnabled, enginePowered, engine, onChangeSareState, onChangeSaiState]);

  // Derived real-engine counts for the Live AI Decision Monitor (ZERO fabricated scores!)
  const enabledSpeakersCount = useMemo(
    () => sareState.speakers.filter((s) => s.power && !s.mute).length,
    [sareState.speakers]
  );
  const disabledSpeakersCount = useMemo(
    () => sareState.speakers.filter((s) => !s.power).length,
    [sareState.speakers]
  );
  const enabledSynths = useMemo(
    () => saiState.synthModules.filter((m) => m.enabled),
    [saiState.synthModules]
  );
  const aiControlledCount = useMemo(() => {
    const spkCount = Object.values(saiState.speakerPermissions).filter(
      (p) => !p.locked && p.controlMode !== 'manual'
    ).length;
    const modCount = saiState.synthModules.filter(
      (m) => m.category === 'enhancement' && !m.locked && m.controlMode !== 'manual'
    ).length;
    return spkCount + modCount;
  }, [saiState.speakerPermissions, saiState.synthModules]);

  const lockedItems = useMemo(() => {
    const list: string[] = [];
    if (saiState.globalLocks.bass) list.push('Bass');
    if (saiState.globalLocks.vocals) list.push('Vocals');
    if (saiState.globalLocks.reverb) list.push('Reverb');
    if (saiState.globalLocks.routing) list.push('Routing');
    if (saiState.globalLocks.masterHeadroom) list.push('Headroom');
    for (const s of sareState.speakers) {
      if (saiState.speakerPermissions[s.id]?.locked) list.push(s.code);
    }
    return list;
  }, [saiState.globalLocks, saiState.speakerPermissions, sareState.speakers]);

  const peakOutDb = Math.max(meters.outputPeakL, meters.outputPeakR);
  const headroomDb = Math.max(0, dspParams.limiterCeilingDb - peakOutDb);

  const selectedTelem = telemetryMap.get(selectedSpeaker.id) ?? null;
  const selectedPerm = saiState.speakerPermissions[selectedSpeaker.id];
  const selectedAc = acousticsMap.get(selectedSpeaker.id);

  const renderSectionHeader = (
    key: SectionKey,
    icon: React.ReactNode,
    title: string,
    subtitle: string,
    badge?: string
  ) => (
    <button
      type="button"
      onClick={() => toggleSection(key)}
      className="w-full flex items-center justify-between gap-3 text-left px-4 py-3 border-b border-white/[0.06] hover:bg-white/[0.02] transition-colors rounded-t-2xl"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="text-[#D9B36C] shrink-0">{icon}</span>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-[13px] font-semibold text-[#F4F1EA] tracking-wide truncate">
              {title}
            </h2>
            {badge && (
              <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-[#D9B36C]/15 text-[#F1D79E] border border-[#D9B36C]/25 shrink-0">
                {badge}
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#9F9A90] truncate">{subtitle}</p>
        </div>
      </div>
      {open[key] ? (
        <ChevronUp className="w-4 h-4 text-[#9F9A90] shrink-0" />
      ) : (
        <ChevronDown className="w-4 h-4 text-[#9F9A90] shrink-0" />
      )}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      {/* 1. UNIFIED COMMAND CENTER HEADER STRIP */}
      <section className="rounded-2xl theater-panel px-4 py-3.5 border border-[#D9B36C]/25 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <Brain className="w-4.5 h-4.5 text-[#D9B36C] shrink-0" />
            <h1 className="font-display text-lg sm:text-xl font-semibold tracking-[0.08em] text-[#F7F3EA]">
              SONORA AI Acoustic Command Center
            </h1>
            <span className="hidden sm:inline px-2 py-0.5 rounded-md text-[10px] font-mono uppercase tracking-widest bg-[#D9B36C]/15 text-[#F1D79E] border border-[#D9B36C]/30">
              SAI 1.0
            </span>
          </div>
          <p className="text-[11px] text-[#9F9A90] mt-0.5">
            Imagine the sound. Engineer the experience. Single authoritative spatial engine (SARE 2.0 stereo upmixing · zero double spatialization).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleEnginePowered}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-mono font-semibold inline-flex items-center gap-1.5 border transition-all ${
              enginePowered
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                : 'bg-rose-500/15 border-rose-400/40 text-rose-200'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            Engine {enginePowered ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={() =>
              onChangeSaiState({
                ...saiState,
                localAdaptiveEnabled: !saiState.localAdaptiveEnabled,
              })
            }
            className={`px-3 py-1.5 rounded-xl text-[11px] font-mono inline-flex items-center gap-1.5 border transition-all ${
              saiState.localAdaptiveEnabled
                ? 'bg-[#D9B36C]/20 border-[#D9B36C]/50 text-[#F7E3B5]'
                : 'glass-chip border-white/10 text-[#9F9A90] hover:text-[#F4F1EA]'
            }`}
            title="Deterministic local adaptive DSP (runs offline, never calls Gemini)"
          >
            <Cpu className="w-3.5 h-3.5" />
            Adaptive AI: {saiState.localAdaptiveEnabled ? 'AUTO' : 'STANDBY'}
          </button>

          <button
            type="button"
            onClick={onTogglePureAudioMode}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-mono inline-flex items-center gap-1.5 border transition-all ${
              pureAudioMode
                ? 'bg-sky-500/15 border-sky-400/40 text-sky-200'
                : 'glass-chip border-white/10 text-[#9F9A90] hover:text-[#F4F1EA]'
            }`}
            title="Suspends all 3D WebGL & waveform canvas rendering"
          >
            {pureAudioMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            Pure Audio
          </button>

          <div className="px-2.5 py-1.5 rounded-xl bg-black/35 border border-white/10 text-[10.5px] font-mono text-[#D4CFC5]">
            Headroom:{' '}
            <span className={headroomDb < 1.5 ? 'text-amber-300' : 'text-emerald-300'}>
              {peakOutDb <= -75 ? '∞' : `${headroomDb.toFixed(1)} dB`}
            </span>
            <span className="text-[#6F6A62] mx-1.5">|</span>
            GR: <span className="text-[#F1D79E]">{limiterStats.reductionDb.toFixed(1)} dB</span>
          </div>

          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            className="glass-chip px-2.5 py-1.5 rounded-xl text-[11px] text-[#D4CFC5] border border-white/10 hover:text-[#F4F1EA] inline-flex items-center gap-1 disabled:opacity-35"
          >
            <Undo2 className="w-3.5 h-3.5" /> Undo
          </button>
          <button
            type="button"
            onClick={handleRestoreInitial}
            className="glass-chip px-2.5 py-1.5 rounded-xl text-[11px] text-[#9F9A90] border border-white/10 hover:text-[#F4F1EA] inline-flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Restore
          </button>
        </div>
      </section>

      {/* 2. AI ACOUSTIC DIRECTOR + LIVE AI DECISION MONITOR */}
      <section className="rounded-2xl theater-panel border border-white/10">
        {renderSectionHeader(
          'director',
          <Sparkles className="w-4 h-4" />,
          'AI Acoustic Director & Live Decision Monitor',
          'Hybrid architecture: Gemini semantic orchestration on demand + deterministic offline local adaptive DSP',
          proposal ? (isPreviewing ? 'PREVIEWING' : 'PROPOSAL READY') : 'ON DEMAND'
        )}
        {open.director && (
          <div className="p-4 grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Left 7 cols: Natural-language Director */}
            <div className="xl:col-span-7 flex flex-col gap-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAskDirector();
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  value={promptInput}
                  onChange={(e) => setPromptInput(e.target.value)}
                  maxLength={600}
                  placeholder="Describe your imagined sound (e.g. 'Deep bass with crystal-clear vocals, massive stage without echo')..."
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-black/45 border border-white/15 focus:border-[#D9B36C]/60 focus:outline-none text-xs text-[#F4F1EA] placeholder:text-[#7D786F]"
                />
                <button
                  type="submit"
                  disabled={isGenerating || !promptInput.trim()}
                  className="gold-btn px-4 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-45"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Orchestrating…
                    </>
                  ) : (
                    <>
                      <Brain className="w-3.5 h-3.5" />
                      Direct Sound
                    </>
                  )}
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-1.5">
                {EXAMPLE_PROMPTS.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => void handleAskDirector(ex)}
                    disabled={isGenerating}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] glass-chip border border-white/10 text-[#C8C3B8] hover:text-[#F1D79E] hover:border-[#D9B36C]/35 transition-colors disabled:opacity-40"
                  >
                    {ex}
                  </button>
                ))}
              </div>

              {/* 3 Deterministic Reference Configurations (100% offline, loudness-matched) */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#9F9A90] mr-1">
                  Reference Configs:
                </span>
                {DETERMINISTIC_REFERENCE_CONFIGS.map((ref) => (
                  <button
                    key={ref.id}
                    type="button"
                    onClick={() => handleApplyReferenceConfig(ref.id)}
                    title={ref.tagline}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] font-medium border border-[#D9B36C]/35 bg-[#D9B36C]/10 text-[#F7E3B5] hover:bg-[#D9B36C]/20 transition-colors"
                  >
                    {ref.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-[10.5px] text-[#C8C3B8] cursor-pointer w-fit">
                  <input
                    type="checkbox"
                    checked={autoApply}
                    onChange={(e) => setAutoApply(e.target.checked)}
                    className="accent-[#D9B36C]"
                  />
                  Auto-apply to live DSP (with 1-click Undo)
                </label>

                <label className="inline-flex items-center gap-2 text-[10.5px] text-[#9F9A90] cursor-pointer w-fit">
                  <input
                    type="checkbox"
                    checked={saiState.allowSpectralMetricsToGemini}
                    onChange={(e) =>
                      onChangeSaiState({
                        ...saiState,
                        allowSpectralMetricsToGemini: e.target.checked,
                      })
                    }
                    className="accent-[#D9B36C]"
                  />
                  Include lightweight numeric band ratios (no raw audio uploaded)
                </label>
              </div>

              {directorError && (
                <div className="rounded-xl p-3 border border-rose-400/40 bg-rose-500/10 text-xs text-rose-200 flex flex-col gap-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">Gemini API Error (not masked):</div>
                      <span className="font-mono text-[11px]">{directorError}</span>
                    </div>
                  </div>
                  {(lastFailedPrompt || promptInput.trim()) && (
                    <button
                      type="button"
                      onClick={handleUseLocalFallback}
                      className="self-start px-3 py-1.5 rounded-lg text-[11px] font-medium border border-amber-300/40 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25 transition-colors"
                    >
                      Use Local Rule-Based Fallback (Offline)
                    </button>
                  )}
                </div>
              )}

              {/* Validated Proposal Card */}
              {proposal && (
                <div className="rounded-xl p-3.5 border border-[#D9B36C]/35 bg-[#D9B36C]/[0.06] flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#F7E3B5]">{proposal.title}</span>
                        {proposalSource && (
                          <span className="px-1.5 py-0.5 rounded text-[9.5px] font-mono uppercase border border-white/15 bg-black/40 text-[#C8C3B8]">
                            {proposalSource === 'gemini'
                              ? 'Gemini API'
                              : proposalSource === 'local-fallback'
                                ? 'Local Rule Fallback'
                                : 'Deterministic Ref'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#E4DFD4] mt-0.5">{proposal.summary}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleRateProposal('up')}
                        title="Save positive rating to local Sound DNA"
                        className="p-1.5 rounded-lg border border-white/10 glass-chip text-[#D4CFC5] hover:text-emerald-300"
                      >
                        <ThumbsUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRateProposal('down')}
                        title="Save negative rating to local Sound DNA"
                        className="p-1.5 rounded-lg border border-white/10 glass-chip text-[#D4CFC5] hover:text-rose-300"
                      >
                        <ThumbsDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <ul className="text-[11px] text-[#D4CFC5] space-y-1 list-disc list-inside">
                    {proposal.explanation.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>

                  <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-[#D9B36C]">
                    {proposal.appliedChangesSummary.map((line, i) => (
                      <span key={i} className="px-2 py-0.5 rounded bg-black/35 border border-white/10">
                        {line}
                      </span>
                    ))}
                  </div>

                  {proposal.skippedLockedOrDisabled.length > 0 && (
                    <div className="text-[10.5px] text-amber-200/90 bg-amber-500/10 border border-amber-400/25 rounded-lg px-2.5 py-1.5">
                      <strong>Respected locks / disabled items:</strong>{' '}
                      {proposal.skippedLockedOrDisabled.join(' · ')}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleTogglePreviewProposal}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                        isPreviewing
                          ? 'bg-amber-500/20 border-amber-400/50 text-amber-100'
                          : 'glass-chip border-[#D9B36C]/40 text-[#F1D79E]'
                      }`}
                    >
                      {isPreviewing ? 'Stop Preview (Revert)' : 'Preview Live'}
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyProposal}
                      className="gold-btn px-3.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Apply Configuration
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right 5 cols: Live AI Decision Monitor (REAL engine data only — NO fake scores) */}
            <div className="xl:col-span-5 rounded-xl glass-well p-3.5 border border-white/10 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-[#F4F1EA] inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#D9B36C]" />
                  Live AI Decision Monitor
                </div>
                <span className="text-[9.5px] font-mono text-[#9F9A90]">Live Engine Data</span>
              </div>

              <div className="rounded-lg bg-black/35 px-3 py-2 border border-white/5 text-[11px]">
                <div className="text-[9.5px] font-mono uppercase text-[#9F9A90]">Current Sound Objective</div>
                <div className="text-[#F4F1EA] mt-0.5">{saiState.currentObjective}</div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5">
                  <div className="text-[9px] text-[#9F9A90] uppercase">Active Speakers</div>
                  <div className="text-[#F4F1EA]">
                    {enabledSpeakersCount} / 16{' '}
                    {disabledSpeakersCount > 0 && (
                      <span className="text-rose-300 text-[10px]">({disabledSpeakersCount} off)</span>
                    )}
                  </div>
                </div>
                <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5">
                  <div className="text-[9px] text-[#9F9A90] uppercase">Synth Modules ON</div>
                  <div className="text-[#F4F1EA]">{enabledSynths.length} / 9</div>
                </div>
                <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5">
                  <div className="text-[9px] text-[#9F9A90] uppercase">AI-Permitted Nodes</div>
                  <div className="text-[#F1D79E]">{aiControlledCount}</div>
                </div>
                <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5">
                  <div className="text-[9px] text-[#9F9A90] uppercase">Output Ceiling</div>
                  <div className="text-emerald-300">{dspParams.limiterCeilingDb.toFixed(1)} dBFS</div>
                </div>
              </div>

              <div className="text-[10.5px] text-[#9F9A90]">
                <span className="font-mono uppercase text-[9.5px] text-[#D4CFC5]">Locked: </span>
                {lockedItems.length > 0 ? lockedItems.join(', ') : 'None'}
              </div>

              <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5 text-[10.5px] text-[#D4CFC5]">
                <span className="text-[#D9B36C] font-mono text-[9.5px] uppercase block">
                  Local Adaptive Layer
                </span>
                {saiState.lastAdaptiveNote}
              </div>

              <div className="flex flex-col gap-1">
                <div className="text-[9.5px] font-mono uppercase text-[#9F9A90]">
                  Detected / Resolved Conflicts ({saiState.activeConflicts.length})
                </div>
                {saiState.activeConflicts.length === 0 ? (
                  <div className="text-[10.5px] text-emerald-300/80">
                    No active masking, overload, or spatial duplication conflicts detected.
                  </div>
                ) : (
                  saiState.activeConflicts.map((c, i) => (
                    <div
                      key={`${c.code}-${i}`}
                      className={`text-[10.5px] px-2.5 py-1 rounded-lg border ${
                        c.severity === 'guard'
                          ? 'bg-amber-500/10 border-amber-400/30 text-amber-200'
                          : c.severity === 'resolved'
                            ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200'
                            : 'bg-white/[0.03] border-white/10 text-[#C8C3B8]'
                      }`}
                    >
                      {c.message}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 3. INTERACTIVE 3D CINEMA AUDITORIUM + MASTER CONTROLS & FREQUENCY RESPONSE */}
      <section className="rounded-2xl theater-panel border border-white/10">
        {renderSectionHeader(
          'stage',
          <Sliders className="w-4 h-4" />,
          'Interactive 3D Cinema Auditorium & Master Acoustic Controls',
          `Seat ${sareState.selectedSeatId} · ${sareState.hall.widthM}×${sareState.hall.lengthM}×${sareState.hall.heightM} m · Shared SARE 2.0 scene & frequency response`,
          sareState.enabled ? 'SARE ACTIVE' : 'LEGACY STEREO'
        )}
        {open.stage && (
          <div className="p-4 grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-7">
              <CinemaAuditorium3D
                state={sareState}
                acoustics={acoustics}
                readMeters={() => engine.readSARESpeakerMeters()}
                isPlaying={isPlaying}
                isEnhanced={isEnhanced}
                compact
                pureAudioMode={pureAudioMode}
                perfTier={perfTier}
                forceShow3D={forceShow3D}
                onForceResume3D={onForceResume3D}
                onTogglePureAudioMode={onTogglePureAudioMode}
                onSelectSeat={onSelectSeat}
                onSelectSpeaker={handleSelectSpeaker}
                onMoveSpeaker={onMoveSpeaker}
                onChangeCameraMode={onChangeCameraMode}
                onToggleViz={onToggleViz}
              />
            </div>

            <div className="xl:col-span-5 flex flex-col gap-3">
              {/* Frequency Response Canvas */}
              <div className="rounded-xl glass-well p-3 border border-white/10">
                <div className="flex items-center justify-between text-[10px] font-mono text-[#9F9A90] mb-1">
                  <span className="text-[#F4F1EA]">32-Band EQ Frequency Response (±12 dB)</span>
                  <span>
                    {EQ32_FREQUENCIES[0]} Hz – {EQ32_FREQUENCIES[EQ32_FREQUENCIES.length - 1] / 1000} kHz
                  </span>
                </div>
                {pureAudioMode ? (
                  <div className="h-[74px] flex items-center justify-center text-[10.5px] text-[#9F9A90]">
                    Suspended in Pure Audio Mode
                  </div>
                ) : (
                  <canvas
                    ref={freqRespCanvasRef}
                    width={360}
                    height={74}
                    className="w-full h-[74px] rounded-lg bg-[#09090B]"
                  />
                )}
              </div>

              {/* Global Domain Controls with Individual Lock Switches */}
              <div className="rounded-xl glass-well p-3 border border-white/10 flex flex-col gap-2.5 text-[11px] font-mono">
                <div className="flex items-center justify-between">
                  <span className="text-[#F4F1EA] font-sans text-xs font-semibold">
                    Master Architecture Controls &amp; Global Locks
                  </span>
                  <button
                    type="button"
                    onClick={() => onChangeSareState({ ...sareState, enabled: !sareState.enabled })}
                    className={`px-2 py-0.5 rounded text-[10px] border ${
                      sareState.enabled
                        ? 'bg-[#D9B36C]/20 border-[#D9B36C]/45 text-[#F1D79E]'
                        : 'border-white/15 text-[#9F9A90]'
                    }`}
                  >
                    SARE {sareState.enabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                {/* Bass Domain */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSaiState({
                        ...saiState,
                        globalLocks: { ...saiState.globalLocks, bass: !saiState.globalLocks.bass },
                      })
                    }
                    className={`p-1 rounded border ${
                      saiState.globalLocks.bass
                        ? 'border-amber-400/40 text-amber-200 bg-amber-500/15'
                        : 'border-white/10 text-[#9F9A90]'
                    }`}
                    title="Lock Bass & LFE from AI changes"
                  >
                    {saiState.globalLocks.bass ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  </button>
                  <span className="w-24 text-[#9F9A90]">Sub / Impact</span>
                  <input
                    type="range"
                    min={-6}
                    max={9}
                    step={0.5}
                    value={sareState.bassSubGainDb}
                    disabled={saiState.globalLocks.bass}
                    onChange={(e) =>
                      onChangeSareState({ ...sareState, bassSubGainDb: Number(e.target.value) })
                    }
                    className="flex-1 accent-[#D9B36C] disabled:opacity-40"
                  />
                  <span className="w-12 text-right text-[#F4F1EA]">
                    {sareState.bassSubGainDb >= 0 ? '+' : ''}
                    {sareState.bassSubGainDb.toFixed(1)}
                  </span>
                </div>

                <div className="flex items-center gap-2 pl-7">
                  <span className="w-24 text-[#9F9A90]">LFE Gain</span>
                  <input
                    type="range"
                    min={-12}
                    max={9}
                    step={0.5}
                    value={sareState.lfeGainDb}
                    disabled={saiState.globalLocks.bass}
                    onChange={(e) =>
                      onChangeSareState({ ...sareState, lfeGainDb: Number(e.target.value) })
                    }
                    className="flex-1 accent-[#D9B36C] disabled:opacity-40"
                  />
                  <span className="w-12 text-right text-[#F4F1EA]">
                    {sareState.lfeGainDb >= 0 ? '+' : ''}
                    {sareState.lfeGainDb.toFixed(1)}
                  </span>
                </div>

                {/* Vocals Domain */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSaiState({
                        ...saiState,
                        globalLocks: { ...saiState.globalLocks, vocals: !saiState.globalLocks.vocals },
                      })
                    }
                    className={`p-1 rounded border ${
                      saiState.globalLocks.vocals
                        ? 'border-amber-400/40 text-amber-200 bg-amber-500/15'
                        : 'border-white/10 text-[#9F9A90]'
                    }`}
                    title="Lock Vocals from AI changes"
                  >
                    {saiState.globalLocks.vocals ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  </button>
                  <span className="w-24 text-[#9F9A90]">Vocal Anchor</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sareState.vocalStability}
                    disabled={saiState.globalLocks.vocals}
                    onChange={(e) =>
                      onChangeSareState({ ...sareState, vocalStability: Number(e.target.value) })
                    }
                    className="flex-1 accent-[#D9B36C] disabled:opacity-40"
                  />
                  <span className="w-12 text-right text-[#F4F1EA]">{sareState.vocalStability}%</span>
                </div>

                {/* Spatial Width & Externalization */}
                <div className="flex items-center gap-2 pl-7">
                  <span className="w-24 text-[#9F9A90]">Upmix Width</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sareState.upmixWidth}
                    onChange={(e) =>
                      onChangeSareState({ ...sareState, upmixWidth: Number(e.target.value) })
                    }
                    className="flex-1 accent-[#D9B36C]"
                  />
                  <span className="w-12 text-right text-[#F4F1EA]">{sareState.upmixWidth}%</span>
                </div>

                <div className="flex items-center gap-2 pl-7">
                  <span className="w-24 text-[#9F9A90]">Externalize</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sareState.externalization}
                    onChange={(e) =>
                      onChangeSareState({ ...sareState, externalization: Number(e.target.value) })
                    }
                    className="flex-1 accent-[#D9B36C]"
                  />
                  <span className="w-12 text-right text-[#F4F1EA]">{sareState.externalization}%</span>
                </div>

                {/* Reverb Domain */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSaiState({
                        ...saiState,
                        globalLocks: { ...saiState.globalLocks, reverb: !saiState.globalLocks.reverb },
                      })
                    }
                    className={`p-1 rounded border ${
                      saiState.globalLocks.reverb
                        ? 'border-amber-400/40 text-amber-200 bg-amber-500/15'
                        : 'border-white/10 text-[#9F9A90]'
                    }`}
                    title="Lock Room Reverb & Reflections from AI changes"
                  >
                    {saiState.globalLocks.reverb ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  </button>
                  <span className="w-24 text-[#9F9A90]">Room Reverb</span>
                  <input
                    type="range"
                    min={0}
                    max={0.65}
                    step={0.01}
                    value={sareState.hall.reverbMix}
                    disabled={saiState.globalLocks.reverb}
                    onChange={(e) =>
                      onChangeSareState({
                        ...sareState,
                        hall: { ...sareState.hall, reverbMix: Number(e.target.value) },
                      })
                    }
                    className="flex-1 accent-[#D9B36C] disabled:opacity-40"
                  />
                  <span className="w-12 text-right text-[#F4F1EA]">
                    {Math.round(sareState.hall.reverbMix * 100)}%
                  </span>
                </div>

                {/* Headroom Domain */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSaiState({
                        ...saiState,
                        globalLocks: {
                          ...saiState.globalLocks,
                          masterHeadroom: !saiState.globalLocks.masterHeadroom,
                        },
                      })
                    }
                    className={`p-1 rounded border ${
                      saiState.globalLocks.masterHeadroom
                        ? 'border-amber-400/40 text-amber-200 bg-amber-500/15'
                        : 'border-white/10 text-[#9F9A90]'
                    }`}
                    title="Lock Master Headroom Trim & Ceiling from AI changes"
                  >
                    {saiState.globalLocks.masterHeadroom ? (
                      <Lock className="w-3 h-3" />
                    ) : (
                      <Unlock className="w-3 h-3" />
                    )}
                  </button>
                  <span className="w-24 text-[#9F9A90]">Master Trim</span>
                  <input
                    type="range"
                    min={-12}
                    max={6}
                    step={0.5}
                    value={sareState.masterTrimDb}
                    disabled={saiState.globalLocks.masterHeadroom}
                    onChange={(e) =>
                      onChangeSareState({ ...sareState, masterTrimDb: Number(e.target.value) })
                    }
                    className="flex-1 accent-[#D9B36C] disabled:opacity-40"
                  />
                  <span className="w-12 text-right text-[#F4F1EA]">
                    {sareState.masterTrimDb >= 0 ? '+' : ''}
                    {sareState.masterTrimDb.toFixed(1)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 4. SIXTEEN-CHANNEL INTELLIGENT SPEAKER MATRIX (ALL 16 SIMULTANEOUSLY) */}
      <section className="rounded-2xl theater-panel border border-white/10">
        {renderSectionHeader(
          'matrix16',
          <Volume2 className="w-4 h-4" />,
          'Sixteen-Channel Intelligent Speaker Matrix',
          'All 16 independent virtual speakers with live waveforms, spectrum, phase, propagation delay, routing, and AI permission controls',
          `${enabledSpeakersCount}/16 ACTIVE`
        )}
        {open.matrix16 && (
          <div className="p-4 flex flex-col gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {sareState.speakers.map((spk, idx) => {
                const ac = acousticsMap.get(spk.id);
                const telem = telemetryMap.get(spk.id);
                const perm = saiState.speakerPermissions[spk.id];
                const isSelected = spk.id === sareState.selectedSpeakerId;
                const audible = Boolean(ac?.isAudible);

                return (
                  <div
                    key={spk.id}
                    onClick={() => handleSelectSpeaker(spk.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectSpeaker(spk.id);
                      }
                    }}
                    className={`rounded-xl p-2.5 border transition-all cursor-pointer flex flex-col gap-1.5 ${
                      isSelected
                        ? 'border-[#D9B36C]/70 bg-[#D9B36C]/[0.09] shadow-[0_0_0_1px_rgba(217,179,108,0.22)]'
                        : spk.power
                          ? 'glass-well border-white/10 hover:border-white/25'
                          : 'bg-black/35 border-white/5 opacity-55'
                    }`}
                  >
                    {/* Header: #num, code, Power/Mute/Solo/Lock */}
                    <div className="flex items-center justify-between gap-1">
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span className="text-[9.5px] font-mono text-[#9F9A90]">
                          #{String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="text-xs font-mono font-bold text-[#F4F1EA]">{spk.code}</span>
                        <span className="text-[10px] text-[#9F9A90] truncate">{spk.name}</span>
                      </div>
                      <div
                        className="flex items-center gap-0.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          title={spk.power ? 'Power OFF speaker' : 'Power ON speaker'}
                          onClick={() => handleUpdateSpeaker(spk.id, { power: !spk.power })}
                          className={`px-1 py-0.5 rounded text-[9px] font-mono border ${
                            spk.power
                              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                              : 'border-rose-400/35 bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {spk.power ? 'ON' : 'OFF'}
                        </button>
                        <button
                          type="button"
                          title="Mute"
                          onClick={() => handleUpdateSpeaker(spk.id, { mute: !spk.mute })}
                          className={`px-1 py-0.5 rounded text-[9px] font-mono border ${
                            spk.mute
                              ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                              : 'border-white/10 text-[#9F9A90] hover:text-[#F4F1EA]'
                          }`}
                        >
                          M
                        </button>
                        <button
                          type="button"
                          title="Solo"
                          onClick={() => handleUpdateSpeaker(spk.id, { solo: !spk.solo })}
                          className={`px-1 py-0.5 rounded text-[9px] font-mono border ${
                            spk.solo
                              ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                              : 'border-white/10 text-[#9F9A90] hover:text-[#F4F1EA]'
                          }`}
                        >
                          S
                        </button>
                        <button
                          type="button"
                          title={perm?.locked ? 'Unlock' : 'Lock'}
                          onClick={() =>
                            handleUpdateSpeakerPermission(spk.id, { locked: !perm?.locked })
                          }
                          className={`p-0.5 rounded border ${
                            perm?.locked
                              ? 'border-amber-400/40 text-amber-200 bg-amber-500/15'
                              : 'border-white/10 text-[#7F7A70] hover:text-[#F4F1EA]'
                          }`}
                        >
                          {perm?.locked ? (
                            <Lock className="w-2.5 h-2.5" />
                          ) : (
                            <Unlock className="w-2.5 h-2.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Live Input/Output Waveform + Mini Spectrum */}
                    {!pureAudioMode ? (
                      <div className="grid grid-cols-12 gap-1">
                        <canvas
                          ref={(el) => {
                            spkWaveCanvasRefs.current[spk.id] = el;
                          }}
                          width={160}
                          height={34}
                          className="col-span-8 w-full h-[34px] rounded bg-[#09090B]"
                        />
                        <canvas
                          ref={(el) => {
                            spkSpecCanvasRefs.current[spk.id] = el;
                          }}
                          width={80}
                          height={34}
                          className="col-span-4 w-full h-[34px] rounded bg-[#09090B]"
                        />
                      </div>
                    ) : (
                      <div className="h-[22px] rounded bg-black/40 px-2 flex items-center justify-between text-[9.5px] font-mono text-[#9F9A90]">
                        <span>{audible ? 'AUDIBLE' : 'SILENT'}</span>
                        <span>{telem ? `${telem.rmsDb.toFixed(1)} dB` : '—'}</span>
                      </div>
                    )}

                    {/* Compact Engineering Readout */}
                    <div className="grid grid-cols-3 gap-x-1 gap-y-0.5 text-[9.5px] font-mono text-[#B9B3A8]">
                      <span>
                        RMS <b className="text-[#F4F1EA]">{telem ? telem.rmsDb.toFixed(0) : '-80'}</b>
                      </span>
                      <span>
                        PK <b className="text-[#F4F1EA]">{telem ? telem.peakDb.toFixed(0) : '-80'}</b>
                      </span>
                      <span className="text-right">
                        {telem?.dominantFreqHz ? `${telem.dominantFreqHz}Hz` : '—'}
                      </span>

                      <span>
                        Gain{' '}
                        <b className="text-[#F1D79E]">
                          {spk.gainDb >= 0 ? '+' : ''}
                          {spk.gainDb.toFixed(1)}
                        </b>
                      </span>
                      <span>
                        Dly <b>{ac ? ac.totalDelayMs.toFixed(1) : '0.0'}ms</b>
                      </span>
                      <span className="text-right">
                        φ{' '}
                        <b className={spk.phaseInvert ? 'text-amber-300' : 'text-[#F4F1EA]'}>
                          {telem ? `${telem.phaseAngleDeg}°` : '0°'}
                        </b>
                      </span>

                      <span>
                        {ac ? `${Math.round(ac.azimuthDeg)}°/${Math.round(ac.elevationDeg)}°` : '0°/0°'}
                      </span>
                      <span>{ac ? `${ac.distanceM.toFixed(1)}m` : '—'}</span>
                      <span className="text-right">XO {spk.crossoverHz}Hz</span>
                    </div>

                    {/* Assigned Bus + AI Control State */}
                    <div
                      className="flex items-center justify-between gap-1 pt-1 border-t border-white/5 text-[9px] font-mono"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="text-[#9F9A90] truncate" title="Assigned signal bus(es)">
                        {getAssignedBusSummary(spk.id)}
                      </span>
                      <select
                        value={perm?.controlMode ?? 'ai-assisted'}
                        onChange={(e) =>
                          handleUpdateSpeakerPermission(spk.id, {
                            controlMode: e.target.value as ControlMode,
                          })
                        }
                        className="bg-black/45 border border-white/10 rounded px-1 py-0.5 text-[9px] text-[#F1D79E]"
                      >
                        <option value="manual">Manual</option>
                        <option value="ai-assisted">AI Assist</option>
                        <option value="ai-auto">AI Auto</option>
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Inline Selected Speaker Detailed Inspector (stays inside same workspace!) */}
            {selectedSpeakerDetailOpen && selectedSpeaker && (
              <div className="rounded-xl p-4 border border-[#D9B36C]/35 bg-[#D9B36C]/[0.05] flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-[#D9B36C]/20 text-[#F7E3B5] font-mono text-xs font-bold">
                      {selectedSpeaker.code}
                    </span>
                    <span className="text-sm font-semibold text-[#F4F1EA]">
                      {selectedSpeaker.name}
                    </span>
                    <span className="text-[11px] font-mono text-[#9F9A90] uppercase">
                      ({selectedSpeaker.group} · {getAssignedBusSummary(selectedSpeaker.id)})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateSpeaker(selectedSpeaker.id, {
                          phaseInvert: !selectedSpeaker.phaseInvert,
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border ${
                        selectedSpeaker.phaseInvert
                          ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                          : 'border-white/15 text-[#D4CFC5]'
                      }`}
                    >
                      Polarity: {selectedSpeaker.phaseInvert ? '−180° INV' : '+0° NORM'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateSpeaker(selectedSpeaker.id, { mute: !selectedSpeaker.mute })
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] font-mono border border-white/15 text-[#D4CFC5] inline-flex items-center gap-1"
                    >
                      {selectedSpeaker.mute ? (
                        <VolumeX className="w-3 h-3 text-amber-300" />
                      ) : (
                        <Volume2 className="w-3 h-3 text-[#D9B36C]" />
                      )}
                      {selectedSpeaker.mute ? 'Unmute' : 'Mute'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedSpeakerDetailOpen(false)}
                      className="text-[11px] text-[#9F9A90] hover:text-[#F4F1EA] px-2 py-1"
                    >
                      Hide
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3 text-[11px] font-mono">
                  <label className="flex flex-col gap-1">
                    <span className="text-[#9F9A90] flex justify-between">
                      <span>Gain</span>
                      <span className="text-[#F1D79E]">
                        {selectedSpeaker.gainDb >= 0 ? '+' : ''}
                        {selectedSpeaker.gainDb.toFixed(1)} dB
                      </span>
                    </span>
                    <input
                      type="range"
                      min={-24}
                      max={12}
                      step={0.5}
                      disabled={selectedPerm?.locked}
                      value={selectedSpeaker.gainDb}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, { gainDb: Number(e.target.value) })
                      }
                      className="accent-[#D9B36C]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#9F9A90] flex justify-between">
                      <span>Align Delay</span>
                      <span className="text-[#F4F1EA]">{selectedSpeaker.delayMs.toFixed(1)} ms</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={60}
                      step={0.2}
                      disabled={selectedPerm?.locked}
                      value={selectedSpeaker.delayMs}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, { delayMs: Number(e.target.value) })
                      }
                      className="accent-[#D9B36C]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#9F9A90] flex justify-between">
                      <span>Crossover</span>
                      <span className="text-[#F4F1EA]">{selectedSpeaker.crossoverHz} Hz</span>
                    </span>
                    <input
                      type="range"
                      min={40}
                      max={200}
                      step={5}
                      disabled={selectedPerm?.locked}
                      value={selectedSpeaker.crossoverHz}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, {
                          crossoverHz: Number(e.target.value),
                        })
                      }
                      className="accent-[#D9B36C]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#9F9A90] flex justify-between">
                      <span>Directivity</span>
                      <span className="text-[#F4F1EA]">
                        {Math.round(selectedSpeaker.directivity * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      disabled={selectedPerm?.locked}
                      value={selectedSpeaker.directivity}
                      onChange={(e) =>
                        handleUpdateSpeaker(selectedSpeaker.id, {
                          directivity: Number(e.target.value),
                        })
                      }
                      className="accent-[#D9B36C]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#9F9A90] flex justify-between">
                      <span>AI Max Gain</span>
                      <span className="text-[#F4F1EA]">+{selectedPerm?.maxGainDb ?? 4.5} dB</span>
                    </span>
                    <input
                      type="range"
                      min={-6}
                      max={9}
                      step={0.5}
                      value={selectedPerm?.maxGainDb ?? 4.5}
                      onChange={(e) =>
                        handleUpdateSpeakerPermission(selectedSpeaker.id, {
                          maxGainDb: Number(e.target.value),
                        })
                      }
                      className="accent-[#D9B36C]"
                    />
                  </label>
                  <div className="flex flex-col justify-center rounded-lg bg-black/30 px-2.5 py-1 border border-white/5 text-[10px]">
                    <div>
                      Dist: <b className="text-[#F4F1EA]">{selectedAc?.distanceM.toFixed(2) ?? '—'} m</b>
                    </div>
                    <div>
                      Air LP:{' '}
                      <b className="text-[#F4F1EA]">
                        {selectedAc ? `${Math.round(selectedAc.airAbsorptionHz)} Hz` : '—'}
                      </b>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 5. OSCILLATION & PHASE LABORATORY */}
      <section className="rounded-2xl theater-panel border border-white/10">
        {renderSectionHeader(
          'oscLab',
          <Activity className="w-4 h-4" />,
          'Oscillation & Phase Laboratory',
          'Real-time waveform oscilloscope, single-bin DFT phase probe (T = 1/f), harmonic distribution, phase alignment & independent test oscillator',
          saiState.oscillator.enabled ? 'TONE LIVE' : 'OSC MUTED'
        )}
        {open.oscLab && (
          <div className="p-4">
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
              selectedTelemetry={selectedTelem}
              correlationsSnapshot={correlationsSnapshot}
              pureAudioMode={pureAudioMode}
            />
          </div>
        )}
      </section>

      {/* 6. INTELLIGENT SYNTHESIS RACK */}
      <section className="rounded-2xl theater-panel border border-white/10">
        {renderSectionHeader(
          'synthRack',
          <Waves className="w-4 h-4" />,
          'Intelligent Synthesis Rack',
          'Shared low-overhead enhancement buses (subharmonic, exciter, transient, psycho-bass, ambience, decorrelation) + optional manual creative synths',
          `${enabledSynths.length} ACTIVE`
        )}
        {open.synthRack && (
          <div className="p-4">
            <SAISynthRack
              modules={saiState.synthModules}
              onUpdateModule={handleUpdateSynthModule}
              meterBarRefs={synthMeterRefs}
            />
          </div>
        )}
      </section>

      {/* 7. INTELLIGENT 9×16 AUDIO ROUTING MATRIX */}
      <section className="rounded-2xl theater-panel border border-white/10">
        {renderSectionHeader(
          'routing',
          <Grid className="w-4 h-4" />,
          'Intelligent Audio Routing Matrix (9 Buses × 16 Speakers)',
          'Live send routing from estimated stereo upmix buses & shared harmonics to all 16 virtual speakers with AI Auto Routing',
          saiState.globalLocks.routing ? 'LOCKED' : 'LIVE MATRIX'
        )}
        {open.routing && (
          <div className="p-4">
            <SAIRoutingMatrix
              speakers={sareState.speakers}
              matrix={saiState.routingMatrix}
              locked={saiState.globalLocks.routing}
              onToggleLock={() =>
                onChangeSaiState({
                  ...saiState,
                  globalLocks: {
                    ...saiState.globalLocks,
                    routing: !saiState.globalLocks.routing,
                  },
                })
              }
              onChangeCell={handleChangeRoutingCell}
              onAutoRoute={handleAutoRoute}
              onResetMatrix={handleResetMatrix}
            />
          </div>
        )}
      </section>

      {/* 8. PERSONAL SOUND DNA */}
      <section className="rounded-2xl theater-panel border border-white/10">
        {renderSectionHeader(
          'soundDna',
          <Dna className="w-4 h-4" />,
          'Personal Sound DNA',
          '10-dimension loudness-matched A/B listening preference profile & rated AI configuration history stored locally in your browser',
          `${saiState.soundDna.comparisonsCompleted} A/B`
        )}
        {open.soundDna && (
          <div className="p-4">
            <SAISoundDNAPanel
              soundDna={saiState.soundDna}
              ratedConfigs={saiState.ratedConfigs}
              sareState={sareState}
              dspParams={dspParams}
              onUpdateSoundDna={(next: SoundDNAProfile) =>
                onChangeSaiState({ ...saiState, soundDna: next })
              }
              onPreviewAudio={(s, d) => {
                onChangeSareState(s);
                onChangeDspParams(d);
              }}
              onRestoreAudio={(s, d) => {
                onChangeSareState(s);
                onChangeDspParams(d);
              }}
            />
          </div>
        )}
      </section>
      {/* 9. DSP DIAGNOSTIC MODE & OFFLINEAUDIOCONTEXT VERIFICATION */}
      <section className="rounded-2xl theater-panel border border-white/10">
        {renderSectionHeader(
          'diag',
          <Activity className="w-4 h-4" />,
          'DSP Diagnostic Mode & Waveform Verification',
          'Live AudioParam inspector read directly from Web Audio nodes + 9-test OfflineAudioContext buffer verification suite',
          'LIVE NODES'
        )}
        {open.diag && (
          <div className="p-4">
            <DSPDiagnosticPanel
              engine={engine}
              streamLockProfile={streamLockProfile}
              onChangeStreamLockProfile={onChangeStreamLockProfile}
            />
          </div>
        )}
      </section>
    </div>
  );
};
