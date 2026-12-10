import { DSPParams } from '../types/audio';
import {
  createDefaultChannelEqBands,
  createDefault16Speakers,
  createInitialSAREState,
  getListeningMode,
  SPEAKER_ORDER,
} from './sarePresets';
import { DEFAULT_DSP_PARAMS, FLAT_DSP_PARAMS, makeFlatEq32, sanitizeDSPParams } from './presets';
import { interpolateAnchorsToEq32 } from '../audio/autoEq';
import { ListeningModeId, SAREState, SpeakerId } from '../types/sare';
import {
  createDefaultRoutingMatrix,
  createDefaultSynthModules,
  RoutingMatrixState,
  SAIState,
  SpeakerPermission,
  SynthModuleConfig,
} from '../types/sai';
import { computeAIAutoRouting } from '../audio/saiOptimizer';

export type QuantumPerformanceMode = 'lite' | 'reference' | 'ultra';

export interface QuantumSceneSnapshot {
  id: string;
  name: string;
  tagline: string;
  category: 'factory' | 'user';
  dspParams: DSPParams;
  sareState: SAREState;
  synthModules: SynthModuleConfig[];
  routingMatrix: RoutingMatrixState;
  speakerPermissions: Record<SpeakerId, SpeakerPermission>;
  globalLocks: SAIState['globalLocks'];
  createdAt: string;
}

export const QUANTUM_SCENES_STORAGE_KEY = 'sonora_quantum_scenes_v1';

function buildDefaultPermissions(): Record<SpeakerId, SpeakerPermission> {
  const perms = {} as Record<SpeakerId, SpeakerPermission>;
  for (const id of SPEAKER_ORDER) {
    perms[id] = {
      controlMode: 'ai-assisted',
      locked: false,
      maxGainDb: id === 'LFE' ? 6 : 4.5,
    };
  }
  return perms;
}

function buildSareFromMode(
  modeId: ListeningModeId,
  overrides: Partial<SAREState> & {
    speakerOverrides?: Partial<Record<SpeakerId, Partial<SAREState['speakers'][number]>>>;
  } = {}
): SAREState {
  const base = createInitialSAREState();
  const profile = getListeningMode(modeId);
  const { speakerOverrides, ...sareRest } = overrides;
  const speakers = createDefault16Speakers(profile.hall, profile.groupGainsDb).map((spk) => {
    const patch = speakerOverrides?.[spk.id];
    const baseCrossover =
      spk.id === 'LFE' ? profile.subwooferCrossoverHz : spk.crossoverHz;
    return {
      ...spk,
      crossoverHz: baseCrossover,
      eqBands: createDefaultChannelEqBands(),
      ...(patch ?? {}),
    };
  });

  return {
    ...base,
    activeMode: profile.id,
    hall: { ...profile.hall },
    upmixWidth: profile.upmixWidth,
    subwooferCrossoverHz: profile.subwooferCrossoverHz,
    lfeGainDb: profile.lfeGainDb,
    masterTrimDb: profile.masterTrimDb,
    ...sareRest,
    speakers,
  };
}

function buildSynthPreset(
  overrides: Partial<Record<SynthModuleConfig['id'], Partial<SynthModuleConfig>>>
): SynthModuleConfig[] {
  return createDefaultSynthModules().map((mod) => {
    if (mod.category === 'creative') {
      return { ...mod, enabled: false }; // creative synths NEVER enabled automatically
    }
    const patch = overrides[mod.id];
    return patch ? { ...mod, ...patch } : mod;
  });
}

function makeScene(config: {
  id: string;
  name: string;
  tagline: string;
  modeId: ListeningModeId;
  dspOverrides: Partial<DSPParams>;
  sareOverrides?: Parameters<typeof buildSareFromMode>[1];
  synthOverrides?: Partial<Record<SynthModuleConfig['id'], Partial<SynthModuleConfig>>>;
  autoRoute?: boolean;
}): QuantumSceneSnapshot {
  const sareState = buildSareFromMode(config.modeId, config.sareOverrides);
  const dspParams = sanitizeDSPParams({
    ...DEFAULT_DSP_PARAMS,
    ...config.dspOverrides,
  });
  const synthModules = buildSynthPreset(config.synthOverrides ?? {});
  const routingMatrix = config.autoRoute
    ? computeAIAutoRouting(sareState.speakers)
    : createDefaultRoutingMatrix();

  return {
    id: config.id,
    name: config.name,
    tagline: config.tagline,
    category: 'factory',
    dspParams,
    sareState,
    synthModules,
    routingMatrix,
    speakerPermissions: buildDefaultPermissions(),
    globalLocks: {
      masterHeadroom: false,
      bass: false,
      vocals: false,
      reverb: false,
      routing: false,
    },
    createdAt: '2026-12-01T00:00:00.000Z',
  };
}

export const FACTORY_QUANTUM_SCENES: readonly QuantumSceneSnapshot[] = [
  makeScene({
    id: 'scene-grand-cinema',
    name: 'Grand Cinema Reference',
    tagline: 'Calibrated 16-ch screening room · anchored center dialogue · tight LFE',
    modeId: 'reference-cinema',
    dspOverrides: {
      highPassHz: 24,
      clarityAmount: 36,
      airBoostDb: 2.2,
      exciterDrive: 18,
      subHarmonic: 14,
      vocalEnhance: 22,
      compThreshold: -20,
      compRatio: 2.4,
      outputGainDb: 0,
      limiterCeilingDb: -0.8,
      eq32: interpolateAnchorsToEq32([
        [25, 2.2], [55, 2.6], [140, 0.6], [315, -1.2], [1000, 0.2], [2800, 1.8], [8000, 1.6], [16000, 2.0],
      ]),
    },
    sareOverrides: {
      externalization: 74,
      vocalStability: 84,
      bassSubGainDb: 1.5,
      bassImpactGainDb: 2.0,
      bassPunchGainDb: 1.0,
      bassHarmonicDrive: 20,
      speakerOverrides: {
        FC: {
          eqEnabled: true,
          eqBands: [
            { freqHz: 110, gainDb: -1.5, q: 0.9 },
            { freqHz: 340, gainDb: -1.0, q: 1.1 },
            { freqHz: 2650, gainDb: 2.4, q: 1.0 },
            { freqHz: 9500, gainDb: 1.2, q: 0.85 },
          ],
        },
      },
    },
    synthOverrides: {
      transient: { enabled: true, intensity: 26, dryWet: 22 },
      spatialAmbience: { enabled: true, intensity: 28, dryWet: 20 },
    },
  }),

  makeScene({
    id: 'scene-bollywood-concert',
    name: 'Bollywood Live Concert',
    tagline: 'Lush front vocal projection · chesty dhol/sub impact · wide crowd wrap',
    modeId: 'bollywood-concert',
    dspOverrides: {
      highPassHz: 26,
      clarityAmount: 48,
      airBoostDb: 3.4,
      exciterDrive: 28,
      subHarmonic: 26,
      vocalEnhance: 34,
      compThreshold: -21,
      compRatio: 2.8,
      outputGainDb: -0.5,
      limiterCeilingDb: -0.8,
      eq32: interpolateAnchorsToEq32([
        [31.5, 3.8], [63, 4.2], [140, 1.6], [320, -1.8], [1250, 1.2], [3150, 2.8], [8000, 2.6], [14000, 3.2],
      ]),
    },
    sareOverrides: {
      externalization: 82,
      vocalStability: 88,
      bassSubGainDb: 3.2,
      bassImpactGainDb: 4.0,
      bassPunchGainDb: 3.0,
      bassHarmonicDrive: 32,
      speakerOverrides: {
        FC: {
          gainDb: 1.5,
          eqEnabled: true,
          eqBands: [
            { freqHz: 100, gainDb: -1.8, q: 0.9 },
            { freqHz: 320, gainDb: -1.2, q: 1.2 },
            { freqHz: 2800, gainDb: 3.0, q: 1.0 },
            { freqHz: 10000, gainDb: 1.8, q: 0.85 },
          ],
        },
        LFE: { gainDb: 4.2, satEnabled: true, satDrive: 24 },
      },
    },
    synthOverrides: {
      psychoBass: { enabled: true, intensity: 34, dryWet: 26 },
      harmonicExciter: { enabled: true, intensity: 30, dryWet: 22 },
      transient: { enabled: true, intensity: 34, dryWet: 26 },
      spatialAmbience: { enabled: true, intensity: 36, dryWet: 25 },
    },
    autoRoute: true,
  }),

  makeScene({
    id: 'scene-ultra-theatre',
    name: 'Ultra Theatre Impact',
    tagline: 'Deep visceral 20–80 Hz slam · towering canopy overhead · dramatic hall bloom',
    modeId: 'grand-theatre',
    dspOverrides: {
      highPassHz: 20,
      clarityAmount: 42,
      airBoostDb: 2.8,
      exciterDrive: 24,
      subHarmonic: 38,
      vocalEnhance: 24,
      compThreshold: -22,
      compRatio: 3.0,
      outputGainDb: -1.0,
      limiterCeilingDb: -1.0,
      eq32: interpolateAnchorsToEq32([
        [20, 5.2], [40, 5.8], [80, 3.8], [250, -1.6], [1000, 0.4], [3150, 2.4], [8000, 2.2], [16000, 2.6],
      ]),
    },
    sareOverrides: {
      externalization: 86,
      vocalStability: 80,
      bassSubGainDb: 5.0,
      bassImpactGainDb: 5.5,
      bassPunchGainDb: 3.5,
      bassHarmonicDrive: 36,
      speakerOverrides: {
        OH_FL: { gainDb: -0.8 },
        OH_FR: { gainDb: -0.8 },
        OH_RL: { gainDb: -1.2 },
        OH_RR: { gainDb: -1.2 },
        LFE: { gainDb: 4.5, compEnabled: true, compThresholdDb: -16, compRatio: 3.2 },
      },
    },
    synthOverrides: {
      subharmonic: { enabled: true, intensity: 40, dryWet: 28 },
      psychoBass: { enabled: true, intensity: 32, dryWet: 24 },
      transient: { enabled: true, intensity: 32, dryWet: 24 },
      spatialAmbience: { enabled: true, intensity: 38, dryWet: 26 },
    },
  }),

  makeScene({
    id: 'scene-symphony',
    name: 'Symphony Orchestra',
    tagline: 'Natural shoebox walnut concert hall · uncolored acoustic bass · lush 2.1s tail',
    modeId: 'symphony-orchestra',
    dspOverrides: {
      highPassHz: 22,
      clarityAmount: 26,
      airBoostDb: 2.0,
      exciterDrive: 10,
      subHarmonic: 6,
      vocalEnhance: 10,
      compThreshold: -14,
      compRatio: 1.6,
      outputGainDb: -0.5,
      limiterCeilingDb: -0.6,
      eq32: interpolateAnchorsToEq32([
        [25, 0.8], [63, 1.2], [200, 0.4], [500, 0.2], [1600, 1.0], [4000, 1.8], [10000, 2.4], [16000, 2.2],
      ]),
    },
    sareOverrides: {
      externalization: 78,
      vocalStability: 72,
      bassSubGainDb: 0.4,
      bassImpactGainDb: 0.6,
      bassPunchGainDb: 0.4,
      bassHarmonicDrive: 8,
    },
    synthOverrides: {
      spatialAmbience: { enabled: true, intensity: 30, dryWet: 22 },
      stereoDecorrelation: { enabled: true, intensity: 26, dryWet: 22 },
    },
  }),

  makeScene({
    id: 'scene-luxury-private',
    name: 'Luxury Private Cinema',
    tagline: 'Intimate damped VIP suite · pinpoint imaging · tight controlled low end',
    modeId: 'luxury-private',
    dspOverrides: {
      highPassHz: 22,
      clarityAmount: 38,
      airBoostDb: 2.4,
      exciterDrive: 16,
      subHarmonic: 18,
      vocalEnhance: 28,
      compThreshold: -18,
      compRatio: 2.2,
      outputGainDb: 0,
      limiterCeilingDb: -0.6,
      eq32: interpolateAnchorsToEq32([
        [25, 2.6], [55, 3.0], [180, -0.8], [630, -0.4], [2500, 2.0], [8000, 2.2], [14000, 2.6],
      ]),
    },
    sareOverrides: {
      externalization: 68,
      vocalStability: 88,
      bassSubGainDb: 2.2,
      bassImpactGainDb: 2.6,
      bassPunchGainDb: 1.6,
      bassHarmonicDrive: 18,
    },
    synthOverrides: {
      transient: { enabled: true, intensity: 24, dryWet: 20 },
    },
  }),

  makeScene({
    id: 'scene-audiophile-studio',
    name: 'Audiophile Studio',
    tagline: 'Nearfield mastering precision · dry broadband control · neutral reference',
    modeId: 'recording-studio',
    dspOverrides: {
      highPassHz: 20,
      clarityAmount: 14,
      airBoostDb: 0.8,
      exciterDrive: 0,
      subHarmonic: 0,
      vocalEnhance: 8,
      compThreshold: -12,
      compRatio: 1.4,
      outputGainDb: 0,
      limiterCeilingDb: -0.5,
      eq32: makeFlatEq32(),
    },
    sareOverrides: {
      externalization: 42,
      vocalStability: 90,
      bassSubGainDb: 0,
      bassImpactGainDb: 0,
      bassPunchGainDb: 0,
      bassHarmonicDrive: 0,
      speakerOverrides: {
        FL: { gainDb: 0.8 },
        FR: { gainDb: 0.8 },
        FC: { gainDb: -1.5 },
      },
    },
    synthOverrides: {},
  }),

  makeScene({
    id: 'scene-stadium-concert',
    name: 'Stadium Concert',
    tagline: 'Massive concrete arena · long crowd decay · commanding LFE & surround wrap',
    modeId: 'stadium-arena',
    dspOverrides: {
      highPassHz: 28,
      clarityAmount: 50,
      airBoostDb: 3.6,
      exciterDrive: 34,
      subHarmonic: 32,
      vocalEnhance: 30,
      compThreshold: -24,
      compRatio: 3.4,
      outputGainDb: -1.5,
      limiterCeilingDb: -1.0,
      eq32: interpolateAnchorsToEq32([
        [31.5, 4.4], [63, 4.8], [160, 1.2], [400, -2.4], [1600, 1.4], [4000, 3.2], [10000, 3.6], [16000, 3.0],
      ]),
    },
    sareOverrides: {
      externalization: 92,
      vocalStability: 82,
      bassSubGainDb: 4.5,
      bassImpactGainDb: 5.0,
      bassPunchGainDb: 4.0,
      bassHarmonicDrive: 40,
      speakerOverrides: {
        LFE: { gainDb: 4.8 },
      },
    },
    synthOverrides: {
      subharmonic: { enabled: true, intensity: 34, dryWet: 24 },
      harmonicExciter: { enabled: true, intensity: 32, dryWet: 22 },
      transient: { enabled: true, intensity: 38, dryWet: 28 },
      spatialAmbience: { enabled: true, intensity: 44, dryWet: 30 },
    },
    autoRoute: true,
  }),

  makeScene({
    id: 'scene-original-reference',
    name: 'Original Reference',
    tagline: 'Neutral flat calibration · zero artificial color · pure baseline comparison',
    modeId: 'reference-cinema',
    dspOverrides: {
      ...FLAT_DSP_PARAMS,
      eq32: makeFlatEq32(),
      limiterCeilingDb: -0.5,
    },
    sareOverrides: {
      upmixWidth: 32,
      externalization: 36,
      vocalStability: 75,
      bassSubGainDb: 0,
      bassImpactGainDb: 0,
      bassPunchGainDb: 0,
      bassHarmonicDrive: 0,
      lfeGainDb: 0,
      masterTrimDb: 0,
      hall: {
        ...getListeningMode('reference-cinema').hall,
        reverbMix: 0,
        reflectionStrength: 0.08,
        roomResonance: 0,
      },
      speakerOverrides: Object.fromEntries(
        SPEAKER_ORDER.map((id) => [
          id,
          {
            gainDb: id === 'FL' || id === 'FR' ? 0 : id === 'LFE' ? 0 : -6,
            inputTrimDb: 0,
            delayMs: 0,
            phaseInvert: false,
            hpfEnabled: false,
            lpfEnabled: false,
            eqEnabled: false,
            compEnabled: false,
            satEnabled: false,
          },
        ])
      ),
    },
    synthOverrides: {},
  }),
];

export function loadUserQuantumScenes(): QuantumSceneSnapshot[] {
  try {
    const raw = localStorage.getItem(QUANTUM_SCENES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 16) : [];
  } catch {
    return [];
  }
}

export function saveUserQuantumScenes(scenes: QuantumSceneSnapshot[]): void {
  try {
    localStorage.setItem(QUANTUM_SCENES_STORAGE_KEY, JSON.stringify(scenes.slice(0, 16)));
  } catch {
    // ignore quota errors
  }
}
