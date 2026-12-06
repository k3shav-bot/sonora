import {
  CalibrationDevice,
  DelayDivision,
  DSPParams,
  EQ32_FREQUENCIES,
  OrbitPattern,
  Preset,
  ReverbEnvironment,
  SpeakerLayout,
} from '../types/audio';
import { interpolateAnchorsToEq32 } from '../audio/autoEq';

export function makeFlatEq32(): number[] {
  return new Array(EQ32_FREQUENCIES.length).fill(0);
}

export const CALIBRATION_PROFILES: Record<
  CalibrationDevice,
  { name: string; subtitle: string; lowDb: number; midDb: number; highDb: number }
> = {
  none: {
    name: 'Studio Reference (Flat)',
    subtitle: 'No speaker compensation applied.',
    lowDb: 0,
    midDb: 0,
    highDb: 0,
  },
  'over-ear': {
    name: 'Over-Ear Headphones',
    subtitle: 'Harman sub-bass lift & relaxed 3.2 kHz pinna sheen.',
    lowDb: 2.2,
    midDb: -0.9,
    highDb: 1.4,
  },
  iem: {
    name: 'In-Ear Monitors (IEM)',
    subtitle: 'Controls ear-canal resonance & opens airy top octave.',
    lowDb: 1.2,
    midDb: -1.6,
    highDb: 2.0,
  },
  laptop: {
    name: 'Laptop Speakers',
    subtitle: 'Cuts thin boxy mids & boosts upper-bass warmth.',
    lowDb: 4.0,
    midDb: -2.4,
    highDb: 2.6,
  },
  'club-pa': {
    name: 'Club PA System',
    subtitle: 'Tight chest punch with controlled high-SPL ear fatigue.',
    lowDb: 3.2,
    midDb: 0.4,
    highDb: -1.8,
  },
};

export const EQ32_QUICK_CURVES: Array<{ id: string; label: string; values: number[] }> = [
  {
    id: 'imax-thump',
    label: 'IMAX Thump',
    values: interpolateAnchorsToEq32([
      [20, 6.2], [35, 6.8], [63, 4.8], [140, 1.4], [315, -1.8], [1000, 0.2], [3150, 2.0], [8000, 2.4], [16000, 3.0], [20000, 1.8],
    ]),
  },
  {
    id: 'grand-cinema',
    label: 'Grand Cinema',
    values: interpolateAnchorsToEq32([
      [20, 3.6], [50, 4.2], [125, 2.0], [315, -1.4], [1000, 0.4], [2500, 2.2], [6300, 2.8], [12500, 3.4], [20000, 2.2],
    ]),
  },
  {
    id: 'theatrical-speech',
    label: 'Theatrical Speech',
    values: interpolateAnchorsToEq32([
      [20, -4.5], [63, -2.0], [180, -1.6], [500, 0.8], [1250, 2.6], [2800, 4.6], [5000, 3.2], [10000, 1.6], [20000, 0.2],
    ]),
  },
  {
    id: 'dolby-space',
    label: 'Dolby Space',
    values: interpolateAnchorsToEq32([
      [20, 3.0], [60, 3.4], [200, -0.6], [630, -1.0], [2000, 1.2], [5000, 2.6], [10000, 4.2], [16000, 5.0], [20000, 3.8],
    ]),
  },
  {
    id: 'broadway-hall',
    label: 'Broadway Hall',
    values: interpolateAnchorsToEq32([
      [20, 1.4], [80, 2.4], [220, 1.6], [630, 0.2], [1600, 1.8], [3600, 3.0], [8000, 2.6], [16000, 3.2], [20000, 2.0],
    ]),
  },
  {
    id: 'vintage-film',
    label: 'Vintage Film',
    values: interpolateAnchorsToEq32([
      [20, -2.5], [63, 1.8], [180, 3.0], [500, 1.6], [1250, 0.8], [3150, -0.8], [8000, -2.6], [14000, -4.5], [20000, -6.0],
    ]),
  },
  { id: 'flat', label: 'Flat', values: makeFlatEq32() },
  {
    id: 'v-shape',
    label: 'V-Shape',
    values: interpolateAnchorsToEq32([
      [20, 4.5], [63, 4.0], [200, 0.5], [630, -2.5], [1600, -2.0], [4000, 1.5], [10000, 4.2], [20000, 3.8],
    ]),
  },
  {
    id: 'concert',
    label: 'Concert',
    values: interpolateAnchorsToEq32([
      [20, 2.4], [50, 4.2], [125, 2.0], [315, -2.2], [1000, 0.4], [3150, 2.6], [8000, 3.2], [16000, 3.8], [20000, 2.4],
    ]),
  },
  {
    id: 'vocal',
    label: 'Vocal Focus',
    values: interpolateAnchorsToEq32([
      [20, -3.5], [80, -1.2], [250, -2.0], [1000, 1.8], [3150, 4.0], [6300, 2.2], [12500, 1.5], [20000, 0.5],
    ]),
  },
  {
    id: 'bass',
    label: 'Deep Bass',
    values: interpolateAnchorsToEq32([
      [20, 5.2], [45, 6.2], [90, 4.4], [200, 0.8], [500, -1.0], [2000, 0.0], [8000, 1.4], [20000, 1.2],
    ]),
  },
  {
    id: 'warm',
    label: 'Warm Analog',
    values: interpolateAnchorsToEq32([
      [20, 1.0], [80, 2.6], [250, 1.8], [1000, 0.2], [4000, -1.0], [10000, -0.6], [20000, -1.6],
    ]),
  },
  {
    id: 'air',
    label: 'Hi-Res Air',
    values: interpolateAnchorsToEq32([
      [20, 0], [250, -0.8], [1000, 0.2], [4000, 2.0], [10000, 4.5], [16000, 5.4], [20000, 4.2],
    ]),
  },
];

export const DEFAULT_DSP_PARAMS: DSPParams = {
  noiseReduction: 42,
  noiseGateThreshold: -48,
  highPassHz: 32,
  deHumMode: '60hz',
  deHumAmount: 55,
  hissSmooth: 38,

  exciterDrive: 46,
  exciterFreq: 3800,
  airBoostDb: 3.5,
  subHarmonic: 28,
  clarityAmount: 36,

  eq32: interpolateAnchorsToEq32([
    [20, 0.8], [60, 1.4], [250, -0.8], [1000, 0.2], [4000, 1.6], [12000, 2.4], [20000, 1.8],
  ]),

  compThreshold: -18,
  compRatio: 2.4,
  stereoWidth: 118,
  outputGainDb: 0.8,
  limiterCeilingDb: -0.5,

  spatialEnabled: false,
  spatialMix: 65,
  spatialAzimuth: 0,
  spatialElevation: 8,
  spatialDepth: 1.8,
  speakerLayout: 'surround-51',
  orbit8DEnabled: false,
  orbit8DSpeed: 0.14,
  orbit8DPattern: 'cw',
  calibrationDevice: 'none',

  reverbEnv: 'dry',
  reverbMix: 0,
  subBassPunch: 0,
  vocalEnhance: 0,
  tempoRate: 1.0,
  echoEnabled: false,
  echoBpm: 110,
  echoDivision: '1/4',
  echoFeedback: 36,
  echoMix: 22,
  concertMode: false,

  preampDb: 0,
  toneBassDb: 0,
  toneTrebleDb: 0,
  balance: 0,
  replayGainEnabled: true,
};

export const FLAT_DSP_PARAMS: DSPParams = {
  noiseReduction: 0,
  noiseGateThreshold: -78,
  highPassHz: 20,
  deHumMode: 'off',
  deHumAmount: 0,
  hissSmooth: 0,

  exciterDrive: 0,
  exciterFreq: 4200,
  airBoostDb: 0,
  subHarmonic: 0,
  clarityAmount: 0,

  eq32: makeFlatEq32(),

  compThreshold: 0,
  compRatio: 1,
  stereoWidth: 100,
  outputGainDb: 0,
  limiterCeilingDb: -0.1,

  spatialEnabled: false,
  spatialMix: 0,
  spatialAzimuth: 0,
  spatialElevation: 0,
  spatialDepth: 1.5,
  speakerLayout: 'stereo',
  orbit8DEnabled: false,
  orbit8DSpeed: 0.14,
  orbit8DPattern: 'cw',
  calibrationDevice: 'none',

  reverbEnv: 'dry',
  reverbMix: 0,
  subBassPunch: 0,
  vocalEnhance: 0,
  tempoRate: 1.0,
  echoEnabled: false,
  echoBpm: 110,
  echoDivision: '1/4',
  echoFeedback: 30,
  echoMix: 0,
  concertMode: false,

  preampDb: 0,
  toneBassDb: 0,
  toneTrebleDb: 0,
  balance: 0,
  replayGainEnabled: false,
};

export const FACTORY_PRESETS: Preset[] = [
  {
    id: 'imax-thump-preset',
    name: 'IMAX Thump',
    category: 'Spatial & Club',
    description: 'Seismic 20–63 Hz LFE sub-bass weight, crisp orchestral transients, and 7.1 cinema immersion.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      exciterDrive: 52,
      airBoostDb: 3.4,
      subHarmonic: 68,
      clarityAmount: 48,
      eq32: interpolateAnchorsToEq32([
        [20, 6.2], [35, 6.8], [63, 4.8], [140, 1.4], [315, -1.8], [1000, 0.2], [3150, 2.0], [8000, 2.4], [16000, 3.0], [20000, 1.8],
      ]),
      compThreshold: -21,
      compRatio: 3.2,
      stereoWidth: 138,
      spatialEnabled: true,
      spatialMix: 74,
      speakerLayout: 'immersion-71',
      spatialDepth: 2.8,
      reverbEnv: 'stadium',
      reverbMix: 22,
      subBassPunch: 72,
    },
  },
  {
    id: 'grand-cinema-preset',
    name: 'Grand Cinema',
    category: 'Mastering',
    description: 'Flagship dubbing-stage balance with lush hall reflections, warm brass low-mids, and airy strings.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      exciterDrive: 48,
      airBoostDb: 3.8,
      subHarmonic: 42,
      clarityAmount: 42,
      eq32: interpolateAnchorsToEq32([
        [20, 3.6], [50, 4.2], [125, 2.0], [315, -1.4], [1000, 0.4], [2500, 2.2], [6300, 2.8], [12500, 3.4], [20000, 2.2],
      ]),
      stereoWidth: 136,
      spatialEnabled: true,
      spatialMix: 70,
      speakerLayout: 'surround-51',
      spatialDepth: 2.4,
      reverbEnv: 'cathedral',
      reverbMix: 26,
      subBassPunch: 38,
    },
  },
  {
    id: 'theatrical-speech-preset',
    name: 'Theatrical Speech',
    category: 'Live Input',
    description: 'Crystal-clear center-channel dialogue focus with rumble cut and controlled room ambience.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      highPassHz: 75,
      noiseReduction: 54,
      clarityAmount: 58,
      vocalEnhance: 62,
      eq32: interpolateAnchorsToEq32([
        [20, -4.5], [63, -2.0], [180, -1.6], [500, 0.8], [1250, 2.6], [2800, 4.6], [5000, 3.2], [10000, 1.6], [20000, 0.2],
      ]),
      stereoWidth: 96,
      spatialEnabled: false,
      reverbEnv: 'dry',
      reverbMix: 0,
      subBassPunch: 0,
    },
  },
  {
    id: 'dolby-space-preset',
    name: 'Dolby Space',
    category: 'Spatial & Club',
    description: 'Expansive 7.1.4 overhead virtualization with elevated spatial air and enveloping binaural depth.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      exciterDrive: 56,
      airBoostDb: 4.8,
      subHarmonic: 38,
      clarityAmount: 44,
      eq32: interpolateAnchorsToEq32([
        [20, 3.0], [60, 3.4], [200, -0.6], [630, -1.0], [2000, 1.2], [5000, 2.6], [10000, 4.2], [16000, 5.0], [20000, 3.8],
      ]),
      stereoWidth: 152,
      spatialEnabled: true,
      spatialMix: 86,
      spatialElevation: 24,
      spatialDepth: 3.2,
      speakerLayout: 'immersion-71',
      reverbEnv: 'cathedral',
      reverbMix: 24,
      subBassPunch: 34,
    },
  },
  {
    id: 'broadway-hall-preset',
    name: 'Broadway Hall',
    category: 'Spatial & Club',
    description: 'Live symphonic pit warmth, present stage vocals, and intimate velvet auditorium reflections.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      vocalEnhance: 28,
      airBoostDb: 3.0,
      clarityAmount: 38,
      eq32: interpolateAnchorsToEq32([
        [20, 1.4], [80, 2.4], [220, 1.6], [630, 0.2], [1600, 1.8], [3600, 3.0], [8000, 2.6], [16000, 3.2], [20000, 2.0],
      ]),
      stereoWidth: 132,
      spatialEnabled: true,
      spatialMix: 62,
      speakerLayout: 'front-stage',
      spatialDepth: 2.0,
      reverbEnv: 'jazz',
      reverbMix: 28,
      subBassPunch: 20,
    },
  },
  {
    id: 'vintage-film-preset',
    name: 'Vintage Film',
    category: 'Restoration',
    description: 'Warm 35mm optical projector tone with lush low-mids and softly rolled-off top end.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      noiseReduction: 48,
      hissSmooth: 62,
      exciterDrive: 24,
      airBoostDb: 0.4,
      eq32: interpolateAnchorsToEq32([
        [20, -2.5], [63, 1.8], [180, 3.0], [500, 1.6], [1250, 0.8], [3150, -0.8], [8000, -2.6], [14000, -4.5], [20000, -6.0],
      ]),
      stereoWidth: 102,
      spatialEnabled: true,
      spatialMix: 34,
      speakerLayout: 'nearfield',
      reverbEnv: 'jazz',
      reverbMix: 14,
      subBassPunch: 12,
    },
  },
  {
    id: 'studio-master',
    name: 'Studio Master',
    category: 'Mastering',
    description: 'Balanced noise cleanup, gentle upper-harmonic extension, and cohesive glue compression.',
    params: { ...DEFAULT_DSP_PARAMS, eq32: [...DEFAULT_DSP_PARAMS.eq32] },
  },
  {
    id: 'boom-3d-stadium',
    name: 'Live Stadium Concert 3D',
    category: 'Spatial & Club',
    description: 'Wide 7.1 HRTF surround, lush stadium reverb ambience, sub-bass punch, and concert presence EQ.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      exciterDrive: 58,
      airBoostDb: 4.2,
      subHarmonic: 48,
      clarityAmount: 46,
      eq32: interpolateAnchorsToEq32([
        [20, 2.2], [50, 4.0], [125, 1.8], [315, -2.0], [1000, 0.5], [3150, 2.6], [8000, 3.0], [16000, 3.6], [20000, 2.2],
      ]),
      compThreshold: -21,
      compRatio: 3.0,
      stereoWidth: 146,
      spatialEnabled: true,
      spatialMix: 78,
      speakerLayout: 'immersion-71',
      spatialDepth: 2.6,
      reverbEnv: 'stadium',
      reverbMix: 34,
      subBassPunch: 48,
      concertMode: true,
    },
  },
  {
    id: '8d-headphone-orbit',
    name: '8D Immersion Orbit',
    category: 'Spatial & Club',
    description: 'Hypnotic 360-degree HRTF auto-orbit with soft cathedral ambience calibrated for headphones.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      stereoWidth: 132,
      spatialEnabled: true,
      spatialMix: 92,
      spatialDepth: 2.4,
      spatialElevation: 12,
      speakerLayout: 'immersion-71',
      orbit8DEnabled: true,
      orbit8DSpeed: 0.12,
      orbit8DPattern: 'cw',
      calibrationDevice: 'over-ear',
      reverbEnv: 'cathedral',
      reverbMix: 26,
      subBassPunch: 28,
    },
  },
  {
    id: 'lofi-upscale',
    name: 'Compressed Stream Upscale',
    category: 'Mastering',
    description: 'Reconstructs missing brilliance above 10 kHz and adds sub-harmonic weight for Spotify/YouTube streams.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      noiseReduction: 35,
      noiseGateThreshold: -52,
      highPassHz: 28,
      deHumMode: 'off',
      deHumAmount: 0,
      hissSmooth: 25,
      exciterDrive: 68,
      exciterFreq: 3200,
      airBoostDb: 6.2,
      subHarmonic: 44,
      clarityAmount: 54,
      eq32: interpolateAnchorsToEq32([
        [20, 1.2], [60, 2.0], [250, -1.2], [1000, 0.4], [4000, 2.5], [12000, 4.0], [20000, 3.2],
      ]),
      compThreshold: -20,
      compRatio: 2.8,
      stereoWidth: 128,
      outputGainDb: 1.0,
      limiterCeilingDb: -0.4,
    },
  },
  {
    id: 'tape-vinyl-restore',
    name: 'Tape & Vinyl Restore',
    category: 'Restoration',
    description: 'Targets broadband hiss, 60 Hz mains hum, and turntable rumble while preserving analog warmth.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      noiseReduction: 72,
      noiseGateThreshold: -42,
      highPassHz: 48,
      deHumMode: '60hz',
      deHumAmount: 85,
      hissSmooth: 68,
      exciterDrive: 52,
      exciterFreq: 4000,
      airBoostDb: 4.0,
      subHarmonic: 24,
      clarityAmount: 42,
      eq32: interpolateAnchorsToEq32([
        [20, -1.5], [60, 0.8], [250, -1.6], [1000, 0.6], [4000, 1.8], [12000, 1.5], [20000, 0.8],
      ]),
      compThreshold: -16,
      compRatio: 2.1,
      stereoWidth: 112,
      outputGainDb: 1.2,
      limiterCeilingDb: -0.6,
    },
  },
  {
    id: 'live-room-clean',
    name: 'Live Mic & Room Clean',
    category: 'Live Input',
    description: 'Tight rumble cut, adaptive ambient floor gate, and forward vocal presence for live instruments.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      noiseReduction: 64,
      noiseGateThreshold: -38,
      highPassHz: 75,
      deHumMode: '60hz',
      deHumAmount: 70,
      hissSmooth: 48,
      exciterDrive: 32,
      exciterFreq: 4600,
      airBoostDb: 2.5,
      subHarmonic: 0,
      clarityAmount: 52,
      vocalEnhance: 35,
      eq32: interpolateAnchorsToEq32([
        [20, -3.5], [60, -1.5], [250, -2.0], [1000, 0.8], [4000, 2.8], [12000, 1.6], [20000, 1.0],
      ]),
      compThreshold: -22,
      compRatio: 3.6,
      stereoWidth: 100,
      outputGainDb: 1.5,
      limiterCeilingDb: -0.8,
    },
  },
  {
    id: 'club-weight',
    name: 'Arena Club & Bass Punch',
    category: 'Spatial & Club',
    description: 'Heavy sub-bass punch synthesizer, tight club reverb, and expansive Mid-Side stereo width.',
    params: {
      ...DEFAULT_DSP_PARAMS,
      noiseReduction: 18,
      noiseGateThreshold: -62,
      highPassHz: 26,
      deHumMode: 'off',
      deHumAmount: 0,
      hissSmooth: 12,
      exciterDrive: 52,
      exciterFreq: 5200,
      airBoostDb: 3.6,
      subHarmonic: 68,
      clarityAmount: 38,
      subBassPunch: 65,
      reverbEnv: 'club',
      reverbMix: 20,
      eq32: interpolateAnchorsToEq32([
        [20, 3.2], [50, 4.5], [125, 2.2], [315, -1.4], [1000, -0.5], [4000, 1.6], [12000, 2.8], [20000, 1.8],
      ]),
      compThreshold: -21,
      compRatio: 3.2,
      stereoWidth: 142,
      outputGainDb: 0.6,
      limiterCeilingDb: -0.3,
    },
  },
  {
    id: 'flat-ref',
    name: 'Flat Reference',
    category: 'Mastering',
    description: 'All enhancement stages zeroed out for transparent auditioning and building a custom chain.',
    params: { ...FLAT_DSP_PARAMS, eq32: makeFlatEq32() },
  },
];

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

type LegacyEqFields = {
  eqSub?: number;
  eqWarmth?: number;
  eqMid?: number;
  eqPresence?: number;
  eqAir?: number;
};

export function sanitizeDSPParams(
  raw: Partial<DSPParams> & LegacyEqFields,
  fallbackBase: DSPParams = DEFAULT_DSP_PARAMS
): DSPParams {
  const mode = raw.deHumMode === '50hz' || raw.deHumMode === '60hz' ? raw.deHumMode : raw.deHumMode === 'off' ? 'off' : fallbackBase.deHumMode;

  let eq32: number[];
  if (Array.isArray(raw.eq32) && raw.eq32.length === EQ32_FREQUENCIES.length) {
    eq32 = raw.eq32.map((v) => Number(clamp(Number(v) || 0, -12, 12).toFixed(2)));
  } else if (
    raw.eqSub !== undefined ||
    raw.eqWarmth !== undefined ||
    raw.eqMid !== undefined ||
    raw.eqPresence !== undefined ||
    raw.eqAir !== undefined
  ) {
    // Smoothly map 5-band anchors (e.g. from Gemini API response or legacy saved presets) onto 32 ISO bands
    eq32 = interpolateAnchorsToEq32([
      [20, clamp((raw.eqSub ?? 0) * 0.75, -10, 10)],
      [60, clamp(raw.eqSub ?? 0, -10, 10)],
      [250, clamp(raw.eqWarmth ?? 0, -10, 10)],
      [1000, clamp(raw.eqMid ?? 0, -10, 10)],
      [4000, clamp(raw.eqPresence ?? 0, -10, 10)],
      [12000, clamp(raw.eqAir ?? 0, -10, 10)],
      [20000, clamp((raw.eqAir ?? 0) * 0.75, -10, 10)],
    ]);
  } else {
    eq32 = [...fallbackBase.eq32];
  }

  const validLayouts: SpeakerLayout[] = ['stereo', 'front-stage', 'surround-51', 'immersion-71', 'nearfield'];
  const validPatterns: OrbitPattern[] = ['cw', 'ccw', 'figure8'];
  const validDevices: CalibrationDevice[] = ['none', 'over-ear', 'iem', 'laptop', 'club-pa'];
  const validEnvs: ReverbEnvironment[] = ['dry', 'stadium', 'club', 'cathedral', 'jazz'];
  const validDivs: DelayDivision[] = ['1/8', '1/4', '3/8', '1/2'];

  return {
    noiseReduction: Math.round(clamp(raw.noiseReduction ?? fallbackBase.noiseReduction, 0, 100)),
    noiseGateThreshold: Math.round(clamp(raw.noiseGateThreshold ?? fallbackBase.noiseGateThreshold, -80, -20)),
    highPassHz: Math.round(clamp(raw.highPassHz ?? fallbackBase.highPassHz, 20, 160)),
    deHumMode: mode,
    deHumAmount: Math.round(clamp(raw.deHumAmount ?? fallbackBase.deHumAmount, 0, 100)),
    hissSmooth: Math.round(clamp(raw.hissSmooth ?? fallbackBase.hissSmooth, 0, 100)),

    exciterDrive: Math.round(clamp(raw.exciterDrive ?? fallbackBase.exciterDrive, 0, 100)),
    exciterFreq: Math.round(clamp(raw.exciterFreq ?? fallbackBase.exciterFreq, 2000, 8000)),
    airBoostDb: Number(clamp(raw.airBoostDb ?? fallbackBase.airBoostDb, 0, 10).toFixed(1)),
    subHarmonic: Math.round(clamp(raw.subHarmonic ?? fallbackBase.subHarmonic, 0, 100)),
    clarityAmount: Math.round(clamp(raw.clarityAmount ?? fallbackBase.clarityAmount, 0, 100)),

    eq32,

    compThreshold: Math.round(clamp(raw.compThreshold ?? fallbackBase.compThreshold, -36, 0)),
    compRatio: Number(clamp(raw.compRatio ?? fallbackBase.compRatio, 1, 12).toFixed(1)),
    stereoWidth: Math.round(clamp(raw.stereoWidth ?? fallbackBase.stereoWidth, 50, 170)),
    outputGainDb: Number(clamp(raw.outputGainDb ?? fallbackBase.outputGainDb, -6, 6).toFixed(1)),
    limiterCeilingDb: Number(clamp(raw.limiterCeilingDb ?? fallbackBase.limiterCeilingDb, -3, -0.1).toFixed(1)),

    spatialEnabled: Boolean(raw.spatialEnabled ?? fallbackBase.spatialEnabled),
    spatialMix: Math.round(clamp(raw.spatialMix ?? fallbackBase.spatialMix, 0, 100)),
    spatialAzimuth: Math.round(clamp(raw.spatialAzimuth ?? fallbackBase.spatialAzimuth, -180, 180)),
    spatialElevation: Math.round(clamp(raw.spatialElevation ?? fallbackBase.spatialElevation, -60, 60)),
    spatialDepth: Number(clamp(raw.spatialDepth ?? fallbackBase.spatialDepth, 0.5, 8.0).toFixed(1)),
    speakerLayout: validLayouts.includes(raw.speakerLayout as SpeakerLayout)
      ? (raw.speakerLayout as SpeakerLayout)
      : fallbackBase.speakerLayout,
    orbit8DEnabled: Boolean(raw.orbit8DEnabled ?? fallbackBase.orbit8DEnabled),
    orbit8DSpeed: Number(clamp(raw.orbit8DSpeed ?? fallbackBase.orbit8DSpeed, 0.04, 0.6).toFixed(2)),
    orbit8DPattern: validPatterns.includes(raw.orbit8DPattern as OrbitPattern)
      ? (raw.orbit8DPattern as OrbitPattern)
      : fallbackBase.orbit8DPattern,
    calibrationDevice: validDevices.includes(raw.calibrationDevice as CalibrationDevice)
      ? (raw.calibrationDevice as CalibrationDevice)
      : fallbackBase.calibrationDevice,

    reverbEnv: validEnvs.includes(raw.reverbEnv as ReverbEnvironment)
      ? (raw.reverbEnv as ReverbEnvironment)
      : fallbackBase.reverbEnv,
    reverbMix: Math.round(clamp(raw.reverbMix ?? fallbackBase.reverbMix, 0, 100)),
    subBassPunch: Math.round(clamp(raw.subBassPunch ?? fallbackBase.subBassPunch, 0, 100)),
    vocalEnhance: Math.round(clamp(raw.vocalEnhance ?? fallbackBase.vocalEnhance, -100, 100)),
    tempoRate: Number(clamp(raw.tempoRate ?? fallbackBase.tempoRate, 0.5, 1.5).toFixed(2)),
    echoEnabled: Boolean(raw.echoEnabled ?? fallbackBase.echoEnabled),
    echoBpm: Math.round(clamp(raw.echoBpm ?? fallbackBase.echoBpm, 60, 180)),
    echoDivision: validDivs.includes(raw.echoDivision as DelayDivision)
      ? (raw.echoDivision as DelayDivision)
      : fallbackBase.echoDivision,
    echoFeedback: Math.round(clamp(raw.echoFeedback ?? fallbackBase.echoFeedback, 0, 78)),
    echoMix: Math.round(clamp(raw.echoMix ?? fallbackBase.echoMix, 0, 80)),
    concertMode: Boolean(raw.concertMode ?? fallbackBase.concertMode),

    preampDb: Number(clamp(raw.preampDb ?? fallbackBase.preampDb, -12, 12).toFixed(1)),
    toneBassDb: Number(clamp(raw.toneBassDb ?? fallbackBase.toneBassDb, -10, 10).toFixed(1)),
    toneTrebleDb: Number(clamp(raw.toneTrebleDb ?? fallbackBase.toneTrebleDb, -10, 10).toFixed(1)),
    balance: Number(clamp(raw.balance ?? fallbackBase.balance, -1, 1).toFixed(2)),
    replayGainEnabled: Boolean(raw.replayGainEnabled ?? fallbackBase.replayGainEnabled),
  };
}

const CUSTOM_PRESETS_KEY = 'sonora_custom_presets_v2';

export function loadCustomPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((p: Preset) => ({
      ...p,
      category: 'Custom' as const,
      params: sanitizeDSPParams(p.params || {}),
    }));
  } catch {
    return [];
  }
}

export function saveCustomPresets(presets: Preset[]): void {
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // Ignore storage quota errors
  }
}
