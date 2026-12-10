export const SPEED_OF_SOUND_MPS = 343;

export type SpeakerGroup = 'front' | 'side' | 'rear' | 'overhead' | 'lfe';

export type SpeakerId =
  | 'FL'
  | 'FC'
  | 'FR'
  | 'SL1'
  | 'SR1'
  | 'SL2'
  | 'SR2'
  | 'SL3'
  | 'SR3'
  | 'RL'
  | 'RR'
  | 'OH_FL'
  | 'OH_FR'
  | 'OH_RL'
  | 'OH_RR'
  | 'LFE';

export interface Vec3 {
  x: number; // metres (-width/2 left .. +width/2 right)
  y: number; // metres (0 floor .. height ceiling)
  z: number; // metres (0 screen front .. length rear wall)
}

export interface ChannelEQBand {
  freqHz: number;
  gainDb: number; // -12 .. +12 dB
  q: number; // 0.4 .. 6.0
}

export interface VirtualSpeaker {
  id: SpeakerId;
  code: string;
  name: string;
  group: SpeakerGroup;
  position: Vec3;
  aimYawDeg: number; // horizontal direction in deg (0 = +Z toward back wall, +90 = +X right, -90 = -X left, 180 = -Z screen)
  aimPitchDeg: number; // vertical tilt in deg (-90 = straight down, 0 = level, +90 = up)
  power: boolean;
  mute: boolean;
  solo: boolean;
  gainDb: number; // -24 to +12 dB
  delayMs: number; // 0 to 60 ms extra alignment delay
  phaseInvert: boolean; // 180 deg polarity flip
  crossoverHz: number; // 40 to 200 Hz (LP for LFE, HP for satellites)
  directivity: number; // 0 (omni) to 1 (tight cinema horn)
  // SONORA Quantum Precision Channel Processing (lazy-instantiated in DSP only when active)
  inputTrimDb?: number; // -12 .. +12 dB
  hpfEnabled?: boolean;
  hpfHz?: number; // 20 .. 260 Hz
  lpfEnabled?: boolean;
  lpfHz?: number; // 1500 .. 20000 Hz
  eqEnabled?: boolean;
  eqBands?: [ChannelEQBand, ChannelEQBand, ChannelEQBand, ChannelEQBand];
  compEnabled?: boolean;
  compThresholdDb?: number; // -36 .. 0 dB
  compRatio?: number; // 1 .. 10
  satEnabled?: boolean;
  satDrive?: number; // 0 .. 100 %
}

export interface SeatCoord {
  id: string; // e.g. 'D5'
  row: string; // 'A' .. 'G' (7 rows)
  rowIndex: number; // 0 .. 6
  col: number; // 1 .. 9 (9 seats per row -> 63 seats total)
  colIndex: number; // 0 .. 8
  floorY: number; // riser platform height (metres)
  seatPos: Vec3; // base center on riser
  earPos: Vec3; // listener head/ear coordinate (metres)
}

export type WallMaterialId =
  | 'velvet-acoustic'
  | 'perforated-wood'
  | 'micro-plaster'
  | 'fabric-absorber'
  | 'concrete-hall'
  | 'open-air';

export type SeatingLayoutId =
  | 'standard'
  | 'wide-aisle'
  | 'stadium-steep'
  | 'intimate-vip';

export interface HallConfig {
  widthM: number; // 8 .. 32 m
  lengthM: number; // 10 .. 42 m
  heightM: number; // 3.5 .. 16 m
  wallMaterial: WallMaterialId;
  absorption: number; // 0.05 .. 0.98
  reflectionStrength: number; // 0 .. 1
  reverbTimeSec: number; // 0.15 .. 4.8 s (approximate RT60)
  reverbMix: number; // 0 .. 0.85
  roomResonance: number; // 0 .. 1 (approximate axial modal coloration)
  seatingLayout: SeatingLayoutId;
}

export type CameraMode = 'cutaway' | 'top' | 'isometric' | 'first-person';

export type QualityMode = 'performance' | 'studio' | 'ultra';

export type ListeningModeId =
  | 'reference-cinema'
  | 'grand-theatre'
  | 'bollywood-concert'
  | 'symphony-orchestra'
  | 'luxury-private'
  | 'open-air-concert'
  | 'recording-studio'
  | 'stadium-arena'
  | 'audiophile-room';

export interface SAREVizOptions {
  showWaves: boolean;
  showRays: boolean;
  showReflections: boolean;
  showIntensityMap: boolean;
  showConeMotion: boolean;
  showLabels: boolean;
}

export interface ComputedSpeakerAcoustics {
  id: SpeakerId;
  distanceM: number;
  azimuthDeg: number; // relative to listener facing screen (-Z): -180..+180 (+right, -left)
  elevationDeg: number; // -90..+90 (+above)
  propagationDelayMs: number; // distanceM / 343 * 1000
  totalDelayMs: number; // propagationDelayMs + manual delayMs
  distanceAttenDb: number; // inverse-distance reference curve
  offAxisDeg: number; // angle between speaker aim vector and vector to listener
  directivityAttenDb: number; // high/broadband horn attenuation
  airAbsorptionHz: number; // frequency-dependent air & off-axis lowpass cutoff
  effectiveGainLinear: number; // final linear gain (0 if off/muted/not soloed)
  isAudible: boolean;
  earlyReflectionMs: number; // first nearest-wall bounce delay
  itdMs: number; // approximate interaural time difference (ms, + = right ear earlier)
  ildDb: number; // approximate interaural level difference (dB, + = right ear louder)
}

export interface SAREState {
  enabled: boolean;
  activeMode: ListeningModeId;
  quality: QualityMode;
  cameraMode: CameraMode;
  selectedSeatId: string;
  selectedSpeakerId: SpeakerId;
  hall: HallConfig;
  speakers: VirtualSpeaker[];
  viz: SAREVizOptions;
  autoHeadroom: boolean;
  masterTrimDb: number; // -12 .. +6 dB
  subwooferCrossoverHz: number; // 50 .. 160 Hz global LFE complementary LR4 crossover
  lfeGainDb: number; // -12 .. +9 dB
  upmixWidth: number; // 0 .. 100 % surround/height stereo upmix extraction (not native multichannel)
  // HyperAcoustic 2.0 extensions
  headYawDeg: number; // -90 .. +90 deg manual listener head rotation
  headPitchDeg: number; // -45 .. +45 deg manual listener head tilt
  externalization: number; // 0 .. 100 % out-of-head binaural externalization strength
  vocalStability: number; // 0 .. 100 % front-center vocal anchor stability
  bassSubGainDb: number; // -6 .. +9 dB (20–45 Hz deep sub-bass)
  bassImpactGainDb: number; // -6 .. +9 dB (45–80 Hz cinema impact)
  bassPunchGainDb: number; // -6 .. +9 dB (80–150 Hz musical punch)
  bassHarmonicDrive: number; // 0 .. 100 % band-limited warm harmonic enhancement
  allowCreativeEcho: boolean; // keep optional DJ echo active when SARE is enabled
  customBrirName: string | null; // optional user-loaded measured HRTF/BRIR WAV name
}

export interface SpeakerCalibrationItem {
  id: SpeakerId;
  code: string;
  name: string;
  currentGainDb: number;
  recommendedGainDb: number;
  deltaGainDb: number;
  currentDelayMs: number;
  recommendedDelayMs: number;
  distanceM: number;
}

export interface CalibrationReport {
  targetSeatId: string;
  sweetSpotSeatId: string;
  sweetSpotScore: number; // 0..100 approximate geometric balance index
  avgDistanceM: number;
  maxDistanceSpreadM: number;
  maxDelaySpreadMs: number;
  recommendedSubCrossoverHz: number;
  recommendedReverbMix: number;
  recommendedHeadroomDb: number;
  activeSpeakerCount: number;
  speakerAdjustments: SpeakerCalibrationItem[];
  notes: string[];
  generatedAt: string;
}

export interface ListeningModeProfile {
  id: ListeningModeId;
  name: string;
  shortName: string;
  tagline: string;
  description: string;
  hall: HallConfig;
  upmixWidth: number;
  subwooferCrossoverHz: number;
  lfeGainDb: number;
  masterTrimDb: number;
  groupGainsDb: Record<SpeakerGroup, number>;
}
