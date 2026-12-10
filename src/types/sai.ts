import { SpeakerGroup, SpeakerId } from './sare';

/**
 * Three-tier AI permission model required for every speaker and processor.
 * - manual: Only the user controls the parameter.
 * - ai-assisted: AI recommends adjustments; user previews and approves.
 * - ai-auto: Local deterministic adaptive layer may smoothly adapt within validated limits.
 */
export type ControlMode = 'manual' | 'ai-assisted' | 'ai-auto';

/**
 * The 9 shared signal buses in the Intelligent Audio Routing Matrix.
 * NOTE: All derived buses are estimated stereo upmix signals, not isolated original stems.
 */
export type SignalBusId =
  | 'left'
  | 'right'
  | 'center'
  | 'ambience'
  | 'lfe'
  | 'surround'
  | 'height'
  | 'harmonics'
  | 'reflections';

export interface SignalBusMeta {
  id: SignalBusId;
  shortLabel: string;
  label: string;
  description: string;
  isDerivedUpmix: boolean;
}

export const SIGNAL_BUS_LIST: readonly SignalBusMeta[] = [
  {
    id: 'left',
    shortLabel: 'L',
    label: 'Left Music',
    description: 'Primary left stereo channel (direct)',
    isDerivedUpmix: false,
  },
  {
    id: 'right',
    shortLabel: 'R',
    label: 'Right Music',
    description: 'Primary right stereo channel (direct)',
    isDerivedUpmix: false,
  },
  {
    id: 'center',
    shortLabel: 'CTR',
    label: 'Center-Focused',
    description: 'Estimated Mid (L+R) vocal-anchored content (stereo upmix)',
    isDerivedUpmix: true,
  },
  {
    id: 'ambience',
    shortLabel: 'AMB',
    label: 'Stereo Ambience',
    description: 'Estimated diffuse Side (L-R) stereo field (stereo upmix)',
    isDerivedUpmix: true,
  },
  {
    id: 'lfe',
    shortLabel: 'LFE',
    label: 'Low-Frequency',
    description: '3-band adaptive bass sum (20–150 Hz)',
    isDerivedUpmix: true,
  },
  {
    id: 'surround',
    shortLabel: 'SUR',
    label: 'Surround Info',
    description: 'Phase-rotated, vocal-notched surround difference (stereo upmix)',
    isDerivedUpmix: true,
  },
  {
    id: 'height',
    shortLabel: 'HGT',
    label: 'Height Ambience',
    description: 'Upper-band canopy ambience >= 440 Hz (stereo upmix)',
    isDerivedUpmix: true,
  },
  {
    id: 'harmonics',
    shortLabel: 'HRM',
    label: 'Synth Harmonics',
    description: 'Shared synthesis rack output (subharmonic, exciter, psycho-bass)',
    isDerivedUpmix: true,
  },
  {
    id: 'reflections',
    shortLabel: 'RFL',
    label: 'Acoustic Reflections',
    description: 'Calculated early room reflection & diffuse hall send',
    isDerivedUpmix: true,
  },
] as const;

export type RoutingMatrixState = Record<SpeakerId, Partial<Record<SignalBusId, number>>>;

export type SynthModuleId =
  | 'subharmonic'
  | 'harmonicExciter'
  | 'transient'
  | 'psychoBass'
  | 'spatialAmbience'
  | 'stereoDecorrelation'
  | 'fmCreative'
  | 'additiveCreative'
  | 'granularCreative';

export interface SynthModuleConfig {
  id: SynthModuleId;
  name: string;
  shortName: string;
  category: 'enhancement' | 'creative';
  description: string;
  enabled: boolean;
  intensity: number; // 0..100 %
  freqMinHz: number;
  freqMaxHz: number;
  dryWet: number; // 0..100 %
  outputGainDb: number; // -12..+6 dB
  routeGroups: SpeakerGroup[];
  controlMode: ControlMode;
  locked: boolean;
  // Optional creative synth pitch (only used when creative synth is explicitly enabled)
  baseFreqHz?: number;
}

export type OscillatorWaveType =
  | 'sine'
  | 'triangle'
  | 'square'
  | 'sawtooth'
  | 'pink'
  | 'white'
  | 'sweep';

export interface OscillatorLabConfig {
  enabled: boolean; // MUST remain false (muted) by default
  waveType: OscillatorWaveType;
  frequencyHz: number; // 20..20000 Hz
  gainDb: number; // -48..-6 dBFS (conservative ceiling)
  sweepStartHz: number;
  sweepEndHz: number;
  sweepDurationSec: number;
  targetSpeaker: 'all' | SpeakerId;
  mixWithMusic: boolean; // false = mute/duck music notice or independent bus
}

export interface SpeakerPermission {
  controlMode: ControlMode;
  locked: boolean;
  maxGainDb: number; // safety ceiling (-12..+9 dB)
}

export interface SpeakerDetailedTelemetry {
  id: SpeakerId;
  index: number; // 1..16
  rmsDb: number; // -80..0
  peakDb: number; // -80..0
  rmsNorm: number; // 0..1
  dominantFreqHz: number; // 0 when silent
  phaseAngleDeg: number; // -180..+180 relative to reference speaker at analysis freq
  phaseCorrelation: number; // -1..+1 relative to reference speaker
  polarity: '+' | '-';
  cycleDurationMs: number; // T = 1000 / f for selected analysis freq (or dominant freq)
  harmonics: [number, number, number]; // normalized H1, H2, H3 ratios (0..1)
  isAudible: boolean;
  waveform: Float32Array; // output time-domain samples
  spectrum: Uint8Array; // output frequency bins (0..255)
}

export interface LocalAdaptiveFeatures {
  bassEnergy: number; // 0..1 (20-140 Hz)
  lowMidEnergy: number; // 0..1 (140-400 Hz)
  vocalEnergy: number; // 0..1 (400-3500 Hz)
  highEnergy: number; // 0..1 (3500-16000 Hz)
  spectralBalance: number; // -1 (dark/bassy) .. +1 (bright)
  stereoCorrelation: number; // -1..+1
  transientActivity: number; // 0..1
  dynamicRangeDb: number; // approximate crest factor
  peakDb: number; // -80..0
  maskingIndex: number; // 0..1 (upper-bass masking risk over vocals)
  sampleRate: number;
}

export interface SoundDNAProfile {
  bassDepth: number; // -10..+10
  bassPunch: number; // -10..+10
  vocalPresence: number; // -10..+10
  instrumentSeparation: number; // -10..+10
  spatialWidth: number; // -10..+10
  spatialDepth: number; // -10..+10
  surroundIntensity: number; // -10..+10
  acousticRealism: number; // -10..+10
  warmth: number; // -10..+10
  dynamicImpact: number; // -10..+10
  comparisonsCompleted: number;
  updatedAt: string;
}

export interface RatedSAIConfig {
  id: string;
  objective: string;
  title: string;
  rating: 'up' | 'down';
  timestamp: string;
}

export interface ConflictNotice {
  code: string;
  severity: 'info' | 'resolved' | 'guard';
  message: string;
}

export interface SAIDirectorSpeakerPatch {
  id: SpeakerId;
  gainDb?: number;
  delayMs?: number;
  crossoverHz?: number;
  phaseInvert?: boolean;
  mute?: boolean;
}

export interface SAIDirectorSynthPatch {
  id: SynthModuleId;
  enabled?: boolean;
  intensity?: number;
  dryWet?: number;
  outputGainDb?: number;
}

export interface SAIDirectorRawResponse {
  title: string;
  summary: string;
  explanation: string[];
  listeningMode?: string;
  spatial?: {
    upmixWidth?: number;
    externalization?: number;
    vocalStability?: number;
    reverbMix?: number;
    reverbTimeSec?: number;
    reflectionStrength?: number;
    subwooferCrossoverHz?: number;
    lfeGainDb?: number;
    masterTrimDb?: number;
  };
  bass?: {
    subGainDb?: number;
    impactGainDb?: number;
    punchGainDb?: number;
    harmonicDrive?: number;
  };
  dsp?: {
    vocalEnhance?: number;
    clarityAmount?: number;
    airBoostDb?: number;
    exciterDrive?: number;
    subHarmonic?: number;
    outputGainDb?: number;
    limiterCeilingDb?: number;
    calibrationDevice?: 'none' | 'over-ear' | 'iem' | 'laptop' | 'club-pa';
    eqWarmthCutDb?: number; // optional low-mid unmasking adjustment
  };
  speakerFocusGroups?: SpeakerGroup[];
  speakerPatches?: SAIDirectorSpeakerPatch[];
  synthPatches?: SAIDirectorSynthPatch[];
  useAutoRouting?: boolean;
}

export interface ValidatedSAIProposal {
  id: string;
  objective: string;
  title: string;
  summary: string;
  explanation: string[];
  raw: SAIDirectorRawResponse;
  conflicts: ConflictNotice[];
  skippedLockedOrDisabled: string[];
  appliedChangesSummary: string[];
  createdAt: string;
  // Validated diffs ready for preview/apply
  sarePatch: {
    upmixWidth: number;
    externalization: number;
    vocalStability: number;
    reverbMix: number;
    reverbTimeSec: number;
    reflectionStrength: number;
    subwooferCrossoverHz: number;
    lfeGainDb: number;
    masterTrimDb: number;
    bassSubGainDb: number;
    bassImpactGainDb: number;
    bassPunchGainDb: number;
    bassHarmonicDrive: number;
    speakers: SAIDirectorSpeakerPatch[];
  };
  dspPatch: {
    vocalEnhance: number;
    clarityAmount: number;
    airBoostDb: number;
    exciterDrive: number;
    subHarmonic: number;
    outputGainDb: number;
    limiterCeilingDb: number;
    eq32Deltas?: Array<{ index: number; gainDb: number }>;
  };
  synthPatches: SAIDirectorSynthPatch[];
  routingMatrix?: RoutingMatrixState;
}

export interface PhaseAlignmentSuggestion {
  id: SpeakerId;
  code: string;
  currentDelayMs: number;
  recommendedDelayMs: number;
  deltaDelayMs: number;
  currentPhaseInvert: boolean;
  recommendedPhaseInvert: boolean;
  correlation: number;
  reason: string;
}

export interface SAIState {
  currentObjective: string;
  localAdaptiveEnabled: boolean;
  allowSpectralMetricsToGemini: boolean;
  globalLocks: {
    masterHeadroom: boolean;
    bass: boolean;
    vocals: boolean;
    reverb: boolean;
    routing: boolean;
  };
  speakerPermissions: Record<SpeakerId, SpeakerPermission>;
  synthModules: SynthModuleConfig[];
  routingMatrix: RoutingMatrixState;
  oscillator: OscillatorLabConfig;
  selectedAnalysisFreqHz: number;
  referenceSpeakerId: SpeakerId;
  soundDna: SoundDNAProfile;
  ratedConfigs: RatedSAIConfig[];
  lastAdaptiveNote: string;
  activeConflicts: ConflictNotice[];
}

export function createDefaultSoundDNA(): SoundDNAProfile {
  return {
    bassDepth: 0,
    bassPunch: 0,
    vocalPresence: 0,
    instrumentSeparation: 0,
    spatialWidth: 0,
    spatialDepth: 0,
    surroundIntensity: 0,
    acousticRealism: 0,
    warmth: 0,
    dynamicImpact: 0,
    comparisonsCompleted: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function createDefaultSynthModules(): SynthModuleConfig[] {
  return [
    {
      id: 'subharmonic',
      name: 'Subharmonic Synthesizer',
      shortName: 'Subharm',
      category: 'enhancement',
      description: 'Generates controlled low-frequency sub-octave reinforcement derived from musical bass.',
      enabled: false,
      intensity: 28,
      freqMinHz: 24,
      freqMaxHz: 75,
      dryWet: 22,
      outputGainDb: 0,
      routeGroups: ['lfe', 'front'],
      controlMode: 'ai-assisted',
      locked: false,
    },
    {
      id: 'harmonicExciter',
      name: 'Harmonic Exciter',
      shortName: 'Exciter',
      category: 'enhancement',
      description: 'Adds subtle upper harmonics to enhance perceived clarity, air, and detail.',
      enabled: false,
      intensity: 25,
      freqMinHz: 2800,
      freqMaxHz: 14000,
      dryWet: 18,
      outputGainDb: 0,
      routeGroups: ['front', 'overhead'],
      controlMode: 'ai-assisted',
      locked: false,
    },
    {
      id: 'transient',
      name: 'Transient Enhancement',
      shortName: 'Transient',
      category: 'enhancement',
      description: 'Sharpens drum and percussion attack dynamically without heavy compression.',
      enabled: false,
      intensity: 30,
      freqMinHz: 1200,
      freqMaxHz: 7500,
      dryWet: 25,
      outputGainDb: 0,
      routeGroups: ['front', 'side'],
      controlMode: 'ai-assisted',
      locked: false,
    },
    {
      id: 'psychoBass',
      name: 'Psychoacoustic Bass',
      shortName: 'PsychoBass',
      category: 'enhancement',
      description: 'Controlled 2nd/3rd bass harmonics for deeper perceived low end on headphones & small speakers.',
      enabled: false,
      intensity: 26,
      freqMinHz: 45,
      freqMaxHz: 165,
      dryWet: 20,
      outputGainDb: 0,
      routeGroups: ['lfe', 'front'],
      controlMode: 'ai-assisted',
      locked: false,
    },
    {
      id: 'spatialAmbience',
      name: 'Spatial Ambience Synth',
      shortName: 'Ambience',
      category: 'enhancement',
      description: 'Derives diffuse stereo ambience from the source and distributes it to surrounds & heights.',
      enabled: false,
      intensity: 32,
      freqMinHz: 320,
      freqMaxHz: 8500,
      dryWet: 24,
      outputGainDb: -1,
      routeGroups: ['side', 'rear', 'overhead'],
      controlMode: 'ai-assisted',
      locked: false,
    },
    {
      id: 'stereoDecorrelation',
      name: 'Stereo Decorrelation',
      shortName: 'Decorr',
      category: 'enhancement',
      description: 'Allpass phase-rotation surround extraction that preserves centered vocals & front imaging.',
      enabled: false,
      intensity: 24,
      freqMinHz: 260,
      freqMaxHz: 9500,
      dryWet: 20,
      outputGainDb: -1.5,
      routeGroups: ['side', 'rear'],
      controlMode: 'ai-assisted',
      locked: false,
    },
    // Creative synthesizers — ALWAYS disabled by default during normal music listening
    {
      id: 'fmCreative',
      name: 'FM Texture Synth (Creative)',
      shortName: 'FM Synth',
      category: 'creative',
      description: 'Optional 2-operator FM drone/sound-design generator. Off by default; manual enable only.',
      enabled: false,
      intensity: 20,
      freqMinHz: 110,
      freqMaxHz: 2400,
      dryWet: 15,
      outputGainDb: -12,
      routeGroups: ['front', 'overhead'],
      controlMode: 'manual',
      locked: true,
      baseFreqHz: 110,
    },
    {
      id: 'additiveCreative',
      name: 'Additive Harmonic Synth (Creative)',
      shortName: 'Additive',
      category: 'creative',
      description: 'Optional 4-partial additive harmonic generator for sound design. Off by default.',
      enabled: false,
      intensity: 20,
      freqMinHz: 130,
      freqMaxHz: 3200,
      dryWet: 15,
      outputGainDb: -12,
      routeGroups: ['front', 'side'],
      controlMode: 'manual',
      locked: true,
      baseFreqHz: 130.81,
    },
    {
      id: 'granularCreative',
      name: 'Granular Shimmer Synth (Creative)',
      shortName: 'Granular',
      category: 'creative',
      description: 'Optional soft windowed noise/atmosphere grain texture. Off by default.',
      enabled: false,
      intensity: 18,
      freqMinHz: 400,
      freqMaxHz: 6000,
      dryWet: 14,
      outputGainDb: -12,
      routeGroups: ['rear', 'overhead'],
      controlMode: 'manual',
      locked: true,
      baseFreqHz: 220,
    },
  ];
}

export function createDefaultRoutingMatrix(): RoutingMatrixState {
  return {
    FL: { left: 1.0, harmonics: 0.25 },
    FC: { center: 1.0 },
    FR: { right: 1.0, harmonics: 0.25 },
    SL1: { left: 0.35, surround: 0.72, ambience: 0.25 },
    SR1: { right: 0.35, surround: 0.72, ambience: 0.25 },
    SL2: { ambience: 0.85, surround: 0.4, reflections: 0.2 },
    SR2: { ambience: 0.85, surround: 0.4, reflections: 0.2 },
    SL3: { surround: 0.75, ambience: 0.5, reflections: 0.3 },
    SR3: { surround: 0.75, ambience: 0.5, reflections: 0.3 },
    RL: { surround: 0.85, reflections: 0.45 },
    RR: { surround: 0.85, reflections: 0.45 },
    OH_FL: { height: 0.9, harmonics: 0.18, reflections: 0.2 },
    OH_FR: { height: 0.9, harmonics: 0.18, reflections: 0.2 },
    OH_RL: { height: 0.85, ambience: 0.35, reflections: 0.35 },
    OH_RR: { height: 0.85, ambience: 0.35, reflections: 0.35 },
    LFE: { lfe: 1.0, harmonics: 0.3 },
  };
}

export function createDefaultOscillatorConfig(): OscillatorLabConfig {
  return {
    enabled: false, // Muted by default
    waveType: 'sine',
    frequencyHz: 440,
    gainDb: -22, // Conservative default level
    sweepStartHz: 30,
    sweepEndHz: 12000,
    sweepDurationSec: 8,
    targetSpeaker: 'all',
    mixWithMusic: false,
  };
}

export const SOUND_DNA_STORAGE_KEY = 'sonora_sai_sound_dna_v1';
export const RATED_CONFIGS_STORAGE_KEY = 'sonora_sai_rated_configs_v1';

export function loadSoundDNA(): SoundDNAProfile {
  try {
    const raw = localStorage.getItem(SOUND_DNA_STORAGE_KEY);
    if (!raw) return createDefaultSoundDNA();
    const parsed = JSON.parse(raw) as Partial<SoundDNAProfile>;
    return { ...createDefaultSoundDNA(), ...parsed };
  } catch {
    return createDefaultSoundDNA();
  }
}

export function saveSoundDNA(dna: SoundDNAProfile): void {
  try {
    localStorage.setItem(SOUND_DNA_STORAGE_KEY, JSON.stringify(dna));
  } catch {
    // ignore storage quota errors
  }
}

export function loadRatedConfigs(): RatedSAIConfig[] {
  try {
    const raw = localStorage.getItem(RATED_CONFIGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 24) : [];
  } catch {
    return [];
  }
}

export function saveRatedConfigs(list: RatedSAIConfig[]): void {
  try {
    localStorage.setItem(RATED_CONFIGS_STORAGE_KEY, JSON.stringify(list.slice(0, 24)));
  } catch {
    // ignore
  }
}

export function createInitialSAIState(speakerIds: readonly SpeakerId[]): SAIState {
  const speakerPermissions = {} as Record<SpeakerId, SpeakerPermission>;
  for (const id of speakerIds) {
    speakerPermissions[id] = {
      controlMode: 'ai-assisted',
      locked: false,
      maxGainDb: id === 'LFE' ? 6 : 4.5,
    };
  }
  return {
    currentObjective: 'Balanced reference cinema with anchored center vocals and controlled low end.',
    localAdaptiveEnabled: false,
    allowSpectralMetricsToGemini: true,
    globalLocks: {
      masterHeadroom: false,
      bass: false,
      vocals: false,
      reverb: false,
      routing: false,
    },
    speakerPermissions,
    synthModules: createDefaultSynthModules(),
    routingMatrix: createDefaultRoutingMatrix(),
    oscillator: createDefaultOscillatorConfig(),
    selectedAnalysisFreqHz: 1000,
    referenceSpeakerId: 'FC',
    soundDna: typeof window !== 'undefined' ? loadSoundDNA() : createDefaultSoundDNA(),
    ratedConfigs: typeof window !== 'undefined' ? loadRatedConfigs() : [],
    lastAdaptiveNote: 'Local adaptive layer on standby. Enable to adapt unlocked AI-Auto parameters smoothly.',
    activeConflicts: [],
  };
}
