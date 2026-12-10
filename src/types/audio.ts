export type DeHumMode = 'off' | '50hz' | '60hz';

export type InputMode = 'demo' | 'live' | 'stream' | 'file' | 'direct';

export interface DirectMusicTrack {
  id: string;
  title: string;
  artist: string;
  genre: string;
  mood?: string;
  duration: number;
  playCount?: number;
  artwork: string | null;
  streamUrl: string;
  isLive?: boolean;
  sourceKind: 'audius' | 'radio' | 'custom-url';
}

export interface RadioStationInfo {
  id: string;
  name: string;
  genre: string;
  bitrate: string;
  description: string;
  category?: 'hindi' | 'global';
  streamUrl: string;
}

export type VisualizerMode = 'spectrum' | 'waveform' | 'spectrogram' | 'vectorscope';

export type WorkspaceTab = 'quantum' | 'console' | 'sai' | 'visuals' | 'eq32' | 'spatial' | 'fx' | 'noise' | 'presets';

export type TargetSampleRate = 44100 | 48000 | 96000;

export type BitDepth = 16 | 24;

export type CalibrationDevice = 'none' | 'over-ear' | 'iem' | 'laptop' | 'club-pa';

export type SpeakerLayout = 'stereo' | 'front-stage' | 'surround-51' | 'immersion-71' | 'nearfield';

export type OrbitPattern = 'cw' | 'ccw' | 'figure8';

export type ReverbEnvironment = 'dry' | 'stadium' | 'club' | 'cathedral' | 'jazz';

export type DelayDivision = '1/8' | '1/4' | '3/8' | '1/2';

export type AutoEQSpeed = 'gentle' | 'balanced' | 'fast';

/**
 * 32 ISO 1/3-octave graphic equalizer center frequencies (20 Hz – 20 kHz).
 */
export const EQ32_FREQUENCIES: readonly number[] = [
  20, 25, 31.5, 40, 50, 63, 80, 100,
  125, 160, 200, 250, 315, 400, 500, 630,
  800, 1000, 1250, 1600, 2000, 2500, 3150, 4000,
  5000, 6300, 8000, 10000, 12500, 16000, 18000, 20000,
] as const;

export function formatEqFreq(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return Number.isInteger(hz) ? `${hz}` : `${hz}`;
}

export interface DSPParams {
  // Stage 1: Noise Reduction & Cleanup
  noiseReduction: number; // 0 - 100 %
  noiseGateThreshold: number; // -80 to -20 dBFS
  highPassHz: number; // 20 to 160 Hz
  deHumMode: DeHumMode;
  deHumAmount: number; // 0 - 100 %
  hissSmooth: number; // 0 - 100 %

  // Stage 2: Audio Upscaling & Harmonic Restoration
  exciterDrive: number; // 0 - 100 %
  exciterFreq: number; // 2000 - 8000 Hz
  airBoostDb: number; // 0 - 10 dB
  subHarmonic: number; // 0 - 100 %
  clarityAmount: number; // 0 - 100 %

  // Stage 3: DeskFX 32-Band Graphic Equalizer (-12 to +12 dB each)
  eq32: number[];

  // Stage 4: Dynamics, Stereo & Output
  compThreshold: number; // -36 to 0 dB
  compRatio: number; // 1 to 12
  stereoWidth: number; // 50 to 170 %
  outputGainDb: number; // -6 to +6 dB
  limiterCeilingDb: number; // -3 to -0.1 dB

  // Stage 5: Boom 3D Spatial & 8D Audio Engine
  spatialEnabled: boolean;
  spatialMix: number; // 0 - 100 %
  spatialAzimuth: number; // -180 to +180 deg
  spatialElevation: number; // -60 to +60 deg
  spatialDepth: number; // 0.5 to 8.0 meters
  speakerLayout: SpeakerLayout;
  orbit8DEnabled: boolean;
  orbit8DSpeed: number; // 0.04 to 0.60 Hz (rev/s)
  orbit8DPattern: OrbitPattern;
  calibrationDevice: CalibrationDevice;

  // Stage 6: VirtualDJ Concert & Club FX Rack
  reverbEnv: ReverbEnvironment;
  reverbMix: number; // 0 - 100 %
  subBassPunch: number; // 0 - 100 %
  vocalEnhance: number; // -100 to +100 % (- = dip, + = isolate/boost)
  tempoRate: number; // 0.5 to 1.5x playback speed/pitch
  echoEnabled: boolean;
  echoBpm: number; // 60 to 180 BPM
  echoDivision: DelayDivision;
  echoFeedback: number; // 0 to 78 %
  echoMix: number; // 0 to 80 %
  concertMode: boolean;

  // Stage 7: Poweramp Lossless Engine (Preamp / Tone / L-R Balance / ReplayGain)
  preampDb: number; // -12 to +12 dB (DVC high-headroom stage)
  toneBassDb: number; // -10 to +10 dB quick rotary bass shelf (90 Hz)
  toneTrebleDb: number; // -10 to +10 dB quick rotary treble shelf (8.5 kHz)
  balance: number; // -1 (Left) to +1 (Right)
  replayGainEnabled: boolean; // automatic track loudness normalization
}

export interface Preset {
  id: string;
  name: string;
  category: 'Mastering' | 'Restoration' | 'Live Input' | 'Spatial & Club' | 'Custom';
  description: string;
  params: DSPParams;
}

export interface DemoDegradation {
  enabled: boolean;
  tapeHiss: number; // 0 - 100
  mainsHum60: number; // 0 - 100
  lowBitrateCutoff: number; // 3200 - 18000 Hz
}

export interface LiveMeters {
  inputPeakL: number;
  inputPeakR: number;
  inputRmsDb: number;
  outputPeakL: number;
  outputPeakR: number;
  outputRmsDb: number;
  noiseReductionDb: number;
  compReductionDb: number;
  learnedFloorDb: number;
  rawBandwidthHz: number;
  enhancedBandwidthHz: number;
  crestFactorDb: number;
  correlation: number;
  orbitAzimuthDeg: number;
}

export interface SpectralSnapshot {
  sampleRate: number;
  rmsDb: number;
  peakDb: number;
  noiseFloorDb: number;
  crestFactorDb: number;
  rolloffHz: number;
  centroidHz: number;
  hum50Db: number;
  hum60Db: number;
  hissRatio: number;
  bandEnergiesDb: {
    sub: number;
    low: number;
    lowMid: number;
    mid: number;
    presence: number;
    brilliance: number;
    air: number;
  };
  sourceLabel?: string;
}

export interface AutoEQState {
  enabled: boolean;
  strength: number; // 10 - 100 %
  speed: AutoEQSpeed;
  detectedGenre: string;
  vibeNote: string;
  confidence: number; // 0 - 100
  bandBalance: {
    sub: number; // 0 - 100 normalized
    bass: number;
    lowMid: number;
    vocal: number;
    presence: number;
    air: number;
  };
}

export interface DetectedIssue {
  label: string;
  severity: 'low' | 'moderate' | 'high';
  detail: string;
}

export interface AIAnalysisResult {
  presetName: string;
  sourceProfile: string;
  summary: string;
  detectedIssues: DetectedIssue[];
  chainNotes: string[];
  params: DSPParams;
  analyzedAt: string;
  includedAudioClip: boolean;
}
