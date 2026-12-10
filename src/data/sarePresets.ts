import {
  CalibrationReport,
  ChannelEQBand,
  ComputedSpeakerAcoustics,
  HallConfig,
  ListeningModeId,
  ListeningModeProfile,
  SAREState,
  SeatCoord,
  SpeakerCalibrationItem,
  SpeakerGroup,
  SpeakerId,
  SPEED_OF_SOUND_MPS,
  Vec3,
  VirtualSpeaker,
  WallMaterialId,
} from '../types/sare';

export const DEFAULT_CHANNEL_EQ_BANDS: readonly ChannelEQBand[] = [
  { freqHz: 90, gainDb: 0, q: 0.9 },
  { freqHz: 320, gainDb: 0, q: 1.1 },
  { freqHz: 2400, gainDb: 0, q: 1.1 },
  { freqHz: 9500, gainDb: 0, q: 0.85 },
];

export function createDefaultChannelEqBands(): [
  ChannelEQBand,
  ChannelEQBand,
  ChannelEQBand,
  ChannelEQBand,
] {
  return DEFAULT_CHANNEL_EQ_BANDS.map((b) => ({ ...b })) as [
    ChannelEQBand,
    ChannelEQBand,
    ChannelEQBand,
    ChannelEQBand,
  ];
}

export function hasChannelPrecisionFx(spk: VirtualSpeaker): boolean {
  return Boolean(
    spk.hpfEnabled ||
      spk.lpfEnabled ||
      spk.eqEnabled ||
      spk.compEnabled ||
      spk.satEnabled
  );
}

export interface WallMaterialSpec {
  id: WallMaterialId;
  name: string;
  alphaLow: number; // 125 Hz absorption
  alphaMid: number; // 1 kHz absorption
  alphaHigh: number; // 8 kHz absorption
  dampingCutoffHz: number;
  wallColorHex: number;
  panelColorHex: number;
  roughness: number;
  metalness: number;
  description: string;
}

export const WALL_MATERIALS: Record<WallMaterialId, WallMaterialSpec> = {
  'velvet-acoustic': {
    id: 'velvet-acoustic',
    name: 'Acoustic Velvet & Dark Slats',
    alphaLow: 0.24,
    alphaMid: 0.58,
    alphaHigh: 0.82,
    dampingCutoffHz: 3400,
    wallColorHex: 0x101118,
    panelColorHex: 0x1a171c,
    roughness: 0.88,
    metalness: 0.06,
    description: 'Plush cinema wall drapery with tight high-frequency control.',
  },
  'perforated-wood': {
    id: 'perforated-wood',
    name: 'Perforated Walnut Timber',
    alphaLow: 0.28,
    alphaMid: 0.46,
    alphaHigh: 0.56,
    dampingCutoffHz: 5400,
    wallColorHex: 0x161210,
    panelColorHex: 0x35251a,
    roughness: 0.58,
    metalness: 0.12,
    description: 'Warm concert-hall wood ribs with balanced mid-band diffusion.',
  },
  'fabric-absorber': {
    id: 'fabric-absorber',
    name: 'Studio Broadband Absorber',
    alphaLow: 0.45,
    alphaMid: 0.82,
    alphaHigh: 0.92,
    dampingCutoffHz: 2400,
    wallColorHex: 0x0f1114,
    panelColorHex: 0x1d2128,
    roughness: 0.94,
    metalness: 0.02,
    description: 'Heavy mineral-wool studio panels minimizing early reflections.',
  },
  'micro-plaster': {
    id: 'micro-plaster',
    name: 'Acoustic Micro-Plaster',
    alphaLow: 0.14,
    alphaMid: 0.32,
    alphaHigh: 0.48,
    dampingCutoffHz: 6800,
    wallColorHex: 0x17181f,
    panelColorHex: 0x262832,
    roughness: 0.72,
    metalness: 0.08,
    description: 'Smooth architectural theatre finish with lively hall air.',
  },
  'concrete-hall': {
    id: 'concrete-hall',
    name: 'Architectural Concrete Arena',
    alphaLow: 0.06,
    alphaMid: 0.12,
    alphaHigh: 0.18,
    dampingCutoffHz: 10500,
    wallColorHex: 0x15171c,
    panelColorHex: 0x2a2e36,
    roughness: 0.8,
    metalness: 0.15,
    description: 'Hard reflective surfaces producing pronounced stadium reflections.',
  },
  'open-air': {
    id: 'open-air',
    name: 'Open-Air Pavilion (Minimal Walls)',
    alphaLow: 0.88,
    alphaMid: 0.94,
    alphaHigh: 0.98,
    dampingCutoffHz: 4200,
    wallColorHex: 0x07090e,
    panelColorHex: 0x111520,
    roughness: 0.9,
    metalness: 0.05,
    description: 'Outdoor acoustic dispersion with virtually no side-wall slap.',
  },
};

export const ROW_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'] as const;
export const SEATS_PER_ROW = 9; // 7 rows × 9 seats = exactly 63 seats

/**
 * Generates exact 3D coordinates for all 63 seats (7 rows A–G, 9 seats 1–9)
 * based on the current hall geometry and seating layout.
 */
export function generate63Seats(hall: HallConfig): SeatCoord[] {
  const seats: SeatCoord[] = [];
  const startZ = Math.max(3.2, hall.lengthM * 0.27);
  const endZ = Math.min(hall.lengthM - 2.0, hall.lengthM * 0.86);
  const rowStepZ = (endZ - startZ) / (ROW_LETTERS.length - 1);

  const riserStepY =
    hall.seatingLayout === 'stadium-steep'
      ? Math.min(0.46, (hall.heightM * 0.34) / ROW_LETTERS.length)
      : hall.seatingLayout === 'intimate-vip'
        ? Math.min(0.24, (hall.heightM * 0.18) / ROW_LETTERS.length)
        : Math.min(0.32, (hall.heightM * 0.25) / ROW_LETTERS.length);

  const usableWidth =
    hall.seatingLayout === 'intimate-vip'
      ? Math.min(hall.widthM - 2.4, hall.widthM * 0.72)
      : Math.min(hall.widthM - 2.2, hall.widthM * 0.78);

  const aisleGap =
    hall.seatingLayout === 'wide-aisle'
      ? Math.min(0.85, usableWidth * 0.09)
      : hall.seatingLayout === 'intimate-vip'
        ? Math.min(0.65, usableWidth * 0.07)
        : 0;

  const baseSpan = usableWidth - aisleGap * 2;
  const colStepX = baseSpan / (SEATS_PER_ROW - 1);

  for (let r = 0; r < ROW_LETTERS.length; r++) {
    const rowLetter = ROW_LETTERS[r];
    const z = startZ + r * rowStepZ;
    const floorY = r * riserStepY;
    // Slight subtle amphitheatre arc across each row
    const arcDepth = hall.seatingLayout === 'intimate-vip' ? 0.32 : 0.18;

    for (let c = 0; c < SEATS_PER_ROW; c++) {
      let x = -baseSpan / 2 + c * colStepX;
      if (aisleGap > 0) {
        if (c < 2) x -= aisleGap;
        else if (c > 6) x += aisleGap;
      }
      const normX = (c - 4) / 4; // -1..+1
      const seatZ = z - (1 - normX * normX) * arcDepth;

      seats.push({
        id: `${rowLetter}${c + 1}`,
        row: rowLetter,
        rowIndex: r,
        col: c + 1,
        colIndex: c,
        floorY,
        seatPos: { x, y: floorY, z: seatZ },
        earPos: { x, y: floorY + 1.12, z: seatZ + 0.05 },
      });
    }
  }
  return seats;
}

/**
 * Creates the exact 16 independent virtual speakers positioned proportionally
 * inside any hall geometry:
 * - 3 Front: FL, FC, FR
 * - 6 Side Surround: SL1, SR1, SL2, SR2, SL3, SR3
 * - 2 Rear: RL, RR
 * - 4 Overhead: OH_FL, OH_FR, OH_RL, OH_RR
 * - 1 Subwoofer: LFE
 */
export function createDefault16Speakers(
  hall: HallConfig,
  groupGainsDb?: Partial<Record<SpeakerGroup, number>>
): VirtualSpeaker[] {
  const hw = hall.widthM / 2;
  const L = hall.lengthM;
  const H = hall.heightM;
  const wallInset = 0.28;
  const frontZ = 0.85;
  const frontY = Math.min(H * 0.44, 3.1);
  const sideY = Math.min(H * 0.56, 3.85);
  const rearY = Math.min(H * 0.58, 4.0);
  const ceilY = Math.max(2.6, H - 0.32);

  const gFront = groupGainsDb?.front ?? 0;
  const gSide = groupGainsDb?.side ?? -1.5;
  const gRear = groupGainsDb?.rear ?? -2.0;
  const gOver = groupGainsDb?.overhead ?? -3.5;
  const gLfe = groupGainsDb?.lfe ?? 1.5;

  const sideZ1 = L * 0.34;
  const sideZ2 = L * 0.56;
  const sideZ3 = L * 0.78;
  const rearZ = L - 0.32;
  const ohX = Math.min(hw * 0.48, hw - 1.2);
  const ohFrontZ = L * 0.42;
  const ohRearZ = L * 0.72;
  const frontX = Math.min(hw * 0.62, hw - 1.1);

  return [
    // 3 Front
    {
      id: 'FL',
      code: 'L',
      name: 'Front Left',
      group: 'front',
      position: { x: -frontX, y: frontY, z: frontZ },
      aimYawDeg: 18,
      aimPitchDeg: -8,
      power: true,
      mute: false,
      solo: false,
      gainDb: gFront,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 80,
      directivity: 0.55,
    },
    {
      id: 'FC',
      code: 'C',
      name: 'Front Center',
      group: 'front',
      position: { x: 0, y: frontY + 0.15, z: frontZ - 0.15 },
      aimYawDeg: 0,
      aimPitchDeg: -8,
      power: true,
      mute: false,
      solo: false,
      gainDb: gFront + 0.5,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 80,
      directivity: 0.62,
    },
    {
      id: 'FR',
      code: 'R',
      name: 'Front Right',
      group: 'front',
      position: { x: frontX, y: frontY, z: frontZ },
      aimYawDeg: -18,
      aimPitchDeg: -8,
      power: true,
      mute: false,
      solo: false,
      gainDb: gFront,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 80,
      directivity: 0.55,
    },

    // 6 Side Surrounds (3 Left, 3 Right)
    {
      id: 'SL1',
      code: 'SL1',
      name: 'Side Left Front',
      group: 'side',
      position: { x: -hw + wallInset, y: sideY - 0.25, z: sideZ1 },
      aimYawDeg: 78,
      aimPitchDeg: -18,
      power: true,
      mute: false,
      solo: false,
      gainDb: gSide,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 90,
      directivity: 0.45,
    },
    {
      id: 'SR1',
      code: 'SR1',
      name: 'Side Right Front',
      group: 'side',
      position: { x: hw - wallInset, y: sideY - 0.25, z: sideZ1 },
      aimYawDeg: -78,
      aimPitchDeg: -18,
      power: true,
      mute: false,
      solo: false,
      gainDb: gSide,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 90,
      directivity: 0.45,
    },
    {
      id: 'SL2',
      code: 'SL2',
      name: 'Side Left Mid',
      group: 'side',
      position: { x: -hw + wallInset, y: sideY, z: sideZ2 },
      aimYawDeg: 90,
      aimPitchDeg: -18,
      power: true,
      mute: false,
      solo: false,
      gainDb: gSide,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 90,
      directivity: 0.45,
    },
    {
      id: 'SR2',
      code: 'SR2',
      name: 'Side Right Mid',
      group: 'side',
      position: { x: hw - wallInset, y: sideY, z: sideZ2 },
      aimYawDeg: -90,
      aimPitchDeg: -18,
      power: true,
      mute: false,
      solo: false,
      gainDb: gSide,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 90,
      directivity: 0.45,
    },
    {
      id: 'SL3',
      code: 'SL3',
      name: 'Side Left Rear',
      group: 'side',
      position: { x: -hw + wallInset, y: sideY + 0.25, z: sideZ3 },
      aimYawDeg: 102,
      aimPitchDeg: -18,
      power: true,
      mute: false,
      solo: false,
      gainDb: gSide,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 90,
      directivity: 0.45,
    },
    {
      id: 'SR3',
      code: 'SR3',
      name: 'Side Right Rear',
      group: 'side',
      position: { x: hw - wallInset, y: sideY + 0.25, z: sideZ3 },
      aimYawDeg: -102,
      aimPitchDeg: -18,
      power: true,
      mute: false,
      solo: false,
      gainDb: gSide,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 90,
      directivity: 0.45,
    },

    // 2 Rear Surrounds
    {
      id: 'RL',
      code: 'RL',
      name: 'Rear Left',
      group: 'rear',
      position: { x: -hw * 0.42, y: rearY, z: rearZ },
      aimYawDeg: 162,
      aimPitchDeg: -16,
      power: true,
      mute: false,
      solo: false,
      gainDb: gRear,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 90,
      directivity: 0.48,
    },
    {
      id: 'RR',
      code: 'RR',
      name: 'Rear Right',
      group: 'rear',
      position: { x: hw * 0.42, y: rearY, z: rearZ },
      aimYawDeg: -162,
      aimPitchDeg: -16,
      power: true,
      mute: false,
      solo: false,
      gainDb: gRear,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 90,
      directivity: 0.48,
    },

    // 4 Overhead Height Channels
    {
      id: 'OH_FL',
      code: 'TL1',
      name: 'Overhead Front Left',
      group: 'overhead',
      position: { x: -ohX, y: ceilY, z: ohFrontZ },
      aimYawDeg: 14,
      aimPitchDeg: -72,
      power: true,
      mute: false,
      solo: false,
      gainDb: gOver,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 110,
      directivity: 0.42,
    },
    {
      id: 'OH_FR',
      code: 'TR1',
      name: 'Overhead Front Right',
      group: 'overhead',
      position: { x: ohX, y: ceilY, z: ohFrontZ },
      aimYawDeg: -14,
      aimPitchDeg: -72,
      power: true,
      mute: false,
      solo: false,
      gainDb: gOver,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 110,
      directivity: 0.42,
    },
    {
      id: 'OH_RL',
      code: 'TL2',
      name: 'Overhead Rear Left',
      group: 'overhead',
      position: { x: -ohX, y: ceilY, z: ohRearZ },
      aimYawDeg: 166,
      aimPitchDeg: -72,
      power: true,
      mute: false,
      solo: false,
      gainDb: gOver,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 110,
      directivity: 0.42,
    },
    {
      id: 'OH_RR',
      code: 'TR2',
      name: 'Overhead Rear Right',
      group: 'overhead',
      position: { x: ohX, y: ceilY, z: ohRearZ },
      aimYawDeg: -166,
      aimPitchDeg: -72,
      power: true,
      mute: false,
      solo: false,
      gainDb: gOver,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 110,
      directivity: 0.42,
    },

    // 1 Subwoofer (LFE)
    {
      id: 'LFE',
      code: 'SUB',
      name: 'LFE Subwoofer',
      group: 'lfe',
      position: { x: 0, y: 0.52, z: frontZ + 0.25 },
      aimYawDeg: 0,
      aimPitchDeg: 0,
      power: true,
      mute: false,
      solo: false,
      gainDb: gLfe,
      delayMs: 0,
      phaseInvert: false,
      crossoverHz: 85,
      directivity: 0.08,
    },
  ];
}

export const LISTENING_MODES: ListeningModeProfile[] = [
  {
    id: 'reference-cinema',
    name: 'Reference Cinema',
    shortName: 'Ref Cinema',
    tagline: 'Balanced 16-channel screening room',
    description:
      'Calibrated velvet auditorium with tight RT60, clear center image, enveloping side arrays, and controlled LFE extension.',
    hall: {
      widthM: 14.5,
      lengthM: 18.5,
      heightM: 7.4,
      wallMaterial: 'velvet-acoustic',
      absorption: 0.62,
      reflectionStrength: 0.34,
      reverbTimeSec: 0.72,
      reverbMix: 0.20,
      roomResonance: 0.22,
      seatingLayout: 'standard',
    },
    upmixWidth: 62,
    subwooferCrossoverHz: 80,
    lfeGainDb: 1.5,
    masterTrimDb: 0,
    groupGainsDb: { front: 0, side: -1.5, rear: -2.0, overhead: -3.5, lfe: 1.5 },
  },
  {
    id: 'grand-theatre',
    name: 'Grand Theatre',
    shortName: 'Grand Theatre',
    tagline: 'Expansive flagship premiere auditorium',
    description:
      'Deep, tall premiere hall with longer propagation delays, rich early wall bloom, and sweeping overhead envelopment.',
    hall: {
      widthM: 21.0,
      lengthM: 28.0,
      heightM: 11.2,
      wallMaterial: 'micro-plaster',
      absorption: 0.42,
      reflectionStrength: 0.52,
      reverbTimeSec: 1.48,
      reverbMix: 0.34,
      roomResonance: 0.36,
      seatingLayout: 'stadium-steep',
    },
    upmixWidth: 78,
    subwooferCrossoverHz: 85,
    lfeGainDb: 2.5,
    masterTrimDb: -0.5,
    groupGainsDb: { front: 0, side: -0.5, rear: -1.0, overhead: -1.8, lfe: 2.5 },
  },
  {
    id: 'bollywood-concert',
    name: 'Live Bollywood Concert',
    shortName: 'Bollywood Live',
    tagline: 'High-energy vocal punch & warm bass',
    description:
      'Tuned for lush Hindi film vocals up front, energetic surround crowd wrap, vibrant percussive slap, and chesty dhol/sub impact.',
    hall: {
      widthM: 24.0,
      lengthM: 31.0,
      heightM: 12.0,
      wallMaterial: 'perforated-wood',
      absorption: 0.36,
      reflectionStrength: 0.58,
      reverbTimeSec: 1.75,
      reverbMix: 0.38,
      roomResonance: 0.44,
      seatingLayout: 'wide-aisle',
    },
    upmixWidth: 84,
    subwooferCrossoverHz: 95,
    lfeGainDb: 4.0,
    masterTrimDb: -1.0,
    groupGainsDb: { front: 1.0, side: 0.2, rear: -0.5, overhead: -1.2, lfe: 4.0 },
  },
  {
    id: 'symphony-orchestra',
    name: 'Symphony Orchestra',
    shortName: 'Symphony',
    tagline: 'Walnut concert hall & natural reverberation',
    description:
      'Warm shoebox wood acoustics with refined 2.1s hall decay, spacious lateral reflections, and uncolored acoustic bass.',
    hall: {
      widthM: 19.5,
      lengthM: 27.5,
      heightM: 12.8,
      wallMaterial: 'perforated-wood',
      absorption: 0.30,
      reflectionStrength: 0.64,
      reverbTimeSec: 2.15,
      reverbMix: 0.44,
      roomResonance: 0.28,
      seatingLayout: 'standard',
    },
    upmixWidth: 74,
    subwooferCrossoverHz: 70,
    lfeGainDb: 0.0,
    masterTrimDb: -0.5,
    groupGainsDb: { front: 0, side: -0.8, rear: -1.2, overhead: -1.5, lfe: 0.0 },
  },
  {
    id: 'luxury-private',
    name: 'Luxury Private Cinema',
    shortName: 'Private VIP',
    tagline: 'Intimate velvet screening suite',
    description:
      'Close-range seating inside a heavily treated private screening room with pinpoint localization and deep tactile sub-bass.',
    hall: {
      widthM: 10.5,
      lengthM: 13.0,
      heightM: 4.8,
      wallMaterial: 'velvet-acoustic',
      absorption: 0.74,
      reflectionStrength: 0.24,
      reverbTimeSec: 0.45,
      reverbMix: 0.14,
      roomResonance: 0.20,
      seatingLayout: 'intimate-vip',
    },
    upmixWidth: 56,
    subwooferCrossoverHz: 85,
    lfeGainDb: 2.8,
    masterTrimDb: 0,
    groupGainsDb: { front: 0, side: -2.0, rear: -2.5, overhead: -3.2, lfe: 2.8 },
  },
  {
    id: 'open-air-concert',
    name: 'Open-Air Concert',
    shortName: 'Open-Air',
    tagline: 'Free-field outdoor dispersion, zero slap',
    description:
      'Minimal side-wall reflections with airy atmospheric tail, wide outdoor stereo throw, and deep sub-bass floor coupling.',
    hall: {
      widthM: 28.0,
      lengthM: 34.0,
      heightM: 15.0,
      wallMaterial: 'open-air',
      absorption: 0.92,
      reflectionStrength: 0.10,
      reverbTimeSec: 1.05,
      reverbMix: 0.18,
      roomResonance: 0.06,
      seatingLayout: 'wide-aisle',
    },
    upmixWidth: 68,
    subwooferCrossoverHz: 90,
    lfeGainDb: 3.2,
    masterTrimDb: 0,
    groupGainsDb: { front: 0.8, side: -2.4, rear: -3.8, overhead: -5.5, lfe: 3.2 },
  },
  {
    id: 'recording-studio',
    name: 'Recording Studio',
    shortName: 'Studio',
    tagline: 'Dry nearfield control-room precision',
    description:
      'Heavily damped broadband absorbers with ultra-low RT60, front-focused imaging, and honest unhyped low end.',
    hall: {
      widthM: 9.0,
      lengthM: 11.2,
      heightM: 4.0,
      wallMaterial: 'fabric-absorber',
      absorption: 0.88,
      reflectionStrength: 0.12,
      reverbTimeSec: 0.24,
      reverbMix: 0.06,
      roomResonance: 0.05,
      seatingLayout: 'intimate-vip',
    },
    upmixWidth: 26,
    subwooferCrossoverHz: 75,
    lfeGainDb: -1.0,
    masterTrimDb: 0.5,
    groupGainsDb: { front: 0.5, side: -6.5, rear: -8.0, overhead: -9.5, lfe: -1.0 },
  },
  {
    id: 'stadium-arena',
    name: 'Stadium Arena',
    shortName: 'Stadium',
    tagline: 'Massive concrete bowl & long reflections',
    description:
      'Large reflective venue with dramatic 3.1s decay, bold early wall echoes, elevated surround arrays, and huge LFE slam.',
    hall: {
      widthM: 30.0,
      lengthM: 40.0,
      heightM: 15.5,
      wallMaterial: 'concrete-hall',
      absorption: 0.18,
      reflectionStrength: 0.78,
      reverbTimeSec: 3.10,
      reverbMix: 0.48,
      roomResonance: 0.52,
      seatingLayout: 'stadium-steep',
    },
    upmixWidth: 92,
    subwooferCrossoverHz: 100,
    lfeGainDb: 4.5,
    masterTrimDb: -1.5,
    groupGainsDb: { front: 0, side: 0.5, rear: 0.5, overhead: -0.5, lfe: 4.5 },
  },
  {
    id: 'audiophile-room',
    name: 'Audiophile Listening Room',
    shortName: 'Audiophile',
    tagline: 'Refined 2.1-led stage with subtle halo',
    description:
      'Warm walnut listening sanctuary keeping focus on pristine Front L/R imaging with whisper-soft natural spatial depth.',
    hall: {
      widthM: 11.5,
      lengthM: 14.5,
      heightM: 5.2,
      wallMaterial: 'perforated-wood',
      absorption: 0.64,
      reflectionStrength: 0.28,
      reverbTimeSec: 0.54,
      reverbMix: 0.12,
      roomResonance: 0.14,
      seatingLayout: 'intimate-vip',
    },
    upmixWidth: 34,
    subwooferCrossoverHz: 65,
    lfeGainDb: 0.5,
    masterTrimDb: 0.2,
    groupGainsDb: { front: 0.8, side: -5.5, rear: -7.0, overhead: -8.0, lfe: 0.5 },
  },
];

export function getListeningMode(id: ListeningModeId): ListeningModeProfile {
  return LISTENING_MODES.find((m) => m.id === id) || LISTENING_MODES[0];
}

export function createInitialSAREState(): SAREState {
  const mode = LISTENING_MODES[0];
  return {
    enabled: true,
    activeMode: mode.id,
    quality: 'studio',
    cameraMode: 'cutaway',
    selectedSeatId: 'D5', // Center row D, seat 5 (exact center of 7×9 = 63 seats)
    selectedSpeakerId: 'FC',
    hall: { ...mode.hall },
    speakers: createDefault16Speakers(mode.hall, mode.groupGainsDb),
    viz: {
      showWaves: true,
      showRays: true,
      showReflections: false,
      showIntensityMap: true,
      showConeMotion: true,
      showLabels: true,
    },
    autoHeadroom: true,
    masterTrimDb: mode.masterTrimDb,
    subwooferCrossoverHz: mode.subwooferCrossoverHz,
    lfeGainDb: mode.lfeGainDb,
    upmixWidth: mode.upmixWidth,
    headYawDeg: 0,
    headPitchDeg: 0,
    externalization: 72,
    vocalStability: 78,
    bassSubGainDb: 1.5,
    bassImpactGainDb: 2.0,
    bassPunchGainDb: 1.0,
    bassHarmonicDrive: 22,
    allowCreativeEcho: false,
    customBrirName: null,
  };
}

function dbToLin(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Pure physically inspired acoustics calculation for every one of the 16 speakers
 * relative to the selected listener ear position and auditorium geometry.
 */
export function computeSpeakerAcoustics(
  speakers: VirtualSpeaker[],
  listenerEar: Vec3,
  hall: HallConfig,
  autoHeadroom: boolean,
  masterTrimDb: number,
  lfeGainDb: number
): ComputedSpeakerAcoustics[] {
  const anySolo = speakers.some((s) => s.power && s.solo);
  const mat = WALL_MATERIALS[hall.wallMaterial] || WALL_MATERIALS['velvet-acoustic'];

  // Reference nominal cinema throw distance (used to normalize inverse-distance curve)
  const refDist = Math.max(3.5, Math.hypot(hall.widthM * 0.32, hall.lengthM * 0.42));

  const audibleSpeakers = speakers.filter(
    (s) => s.power && !s.mute && (!anySolo || s.solo)
  );

  // Energy-weighted headroom compensation: front L/C/R carry correlated direct energy,
  // while side/rear/overhead carry attenuated decorrelated Side (L-R) ambience.
  // Prevents the previous -9.7 dB loudness drop vs Raw Bypass while keeping safe headroom
  // ahead of the post-SARE 5 ms look-ahead peak limiter.
  let weightedSum = 0;
  for (const s of audibleSpeakers) {
    if (s.group === 'front') weightedSum += 0.42;
    else if (s.group === 'lfe') weightedSum += 0.22;
    else weightedSum += 0.08;
  }
  const headroomLin =
    autoHeadroom && audibleSpeakers.length > 0
      ? Math.min(1.0, 1 / Math.sqrt(Math.max(1.0, weightedSum)))
      : 0.92;
  const masterLin = dbToLin(masterTrimDb);

  const hw = hall.widthM / 2;

  return speakers.map((spk) => {
    const isAudible = spk.power && !spk.mute && (!anySolo || spk.solo);

    const dx = spk.position.x - listenerEar.x;
    const dy = spk.position.y - listenerEar.y;
    const dz = spk.position.z - listenerEar.z;
    const dist = Math.max(0.45, Math.hypot(dx, dy, dz));

    // Listener faces the screen (-Z). Right is +X, Left is -X, Back is +Z.
    const azRad = Math.atan2(dx, -dz);
    const azimuthDeg = (azRad * 180) / Math.PI;
    const horizDist = Math.max(0.001, Math.hypot(dx, dz));
    const elevationDeg = (Math.atan2(dy, horizDist) * 180) / Math.PI;

    // Speed of sound ~ 343 m/s
    const propagationDelayMs = (dist / SPEED_OF_SOUND_MPS) * 1000;
    const totalDelayMs = propagationDelayMs + Math.max(0, spk.delayMs);

    // Distance attenuation (gentle indoor semi-reverberant 1/r^0.78 law, clamped cleanly)
    const distAttenDb =
      spk.group === 'lfe'
        ? Math.max(-10, Math.min(5, -10 * Math.log10(dist / refDist)))
        : Math.max(-18, Math.min(6, -15.6 * Math.log10(dist / refDist)));

    // Speaker aim unit vector
    const yawRad = (spk.aimYawDeg * Math.PI) / 180;
    const pitchRad = (spk.aimPitchDeg * Math.PI) / 180;
    const aimX = Math.cos(pitchRad) * Math.sin(yawRad);
    const aimY = Math.sin(pitchRad);
    const aimZ = Math.cos(pitchRad) * Math.cos(yawRad);

    // Unit vector from speaker to listener
    const toLX = -dx / dist;
    const toLY = -dy / dist;
    const toLZ = -dz / dist;
    const dot = Math.max(-1, Math.min(1, aimX * toLX + aimY * toLY + aimZ * toLZ));
    const offAxisDeg = (Math.acos(dot) * 180) / Math.PI;

    // Horn directivity attenuation (off-axis listeners lose energy & crisp highs)
    const offNorm = (1 - dot) * 0.5; // 0 on-axis .. 1 behind speaker
    const directivityAttenDb =
      spk.group === 'lfe' ? -offNorm * 1.2 : -offNorm * (11.5 * spk.directivity);

    // Frequency-dependent air + off-axis absorption low-pass cutoff
    const airFactor = Math.max(0.28, 1 - dist * (0.011 + mat.alphaHigh * 0.006));
    const offAxisFactor = Math.max(0.24, 1 - offNorm * spk.directivity * 0.68);
    const airAbsorptionHz =
      spk.group === 'lfe'
        ? spk.crossoverHz
        : Math.round(Math.max(2400, Math.min(19800, 19800 * airFactor * offAxisFactor)));

    // Nearest 1st-order image-source wall bounce delay (approximate)
    const dLeft = Math.hypot(spk.position.x + listenerEar.x + 2 * hw, dy, dz);
    const dRight = Math.hypot(2 * hw - spk.position.x - listenerEar.x, dy, dz);
    const dCeil = Math.hypot(dx, 2 * hall.heightM - spk.position.y - listenerEar.y, dz);
    const minBounceM = Math.min(dLeft, dRight, dCeil);
    const earlyReflectionMs = Math.max(1.5, ((minBounceM - dist) / SPEED_OF_SOUND_MPS) * 1000);

    // Approximate Woodworth spherical-head ITD (head radius ~0.0875m) & ILD
    const headR = 0.0875;
    const sinAz = Math.sin(azRad);
    const itdMs =
      spk.group === 'lfe'
        ? 0
        : ((headR * (azRad * 0.5 + sinAz * 0.5)) / SPEED_OF_SOUND_MPS) * 1000 * Math.cos((elevationDeg * Math.PI) / 180);
    const ildDb =
      spk.group === 'lfe' ? 0 : sinAz * 7.5 * Math.cos((elevationDeg * Math.PI) / 180);

    const groupTrimDb = spk.group === 'lfe' ? lfeGainDb : 0;
    const totalDb = spk.gainDb + groupTrimDb + distAttenDb + directivityAttenDb;
    const polarity = spk.phaseInvert ? -1 : 1;
    const effectiveGainLinear = isAudible
      ? Math.min(2.2, dbToLin(totalDb) * headroomLin * masterLin) * polarity
      : 0;

    return {
      id: spk.id,
      distanceM: Number(dist.toFixed(2)),
      azimuthDeg: Number(azimuthDeg.toFixed(1)),
      elevationDeg: Number(elevationDeg.toFixed(1)),
      propagationDelayMs: Number(propagationDelayMs.toFixed(2)),
      totalDelayMs: Number(totalDelayMs.toFixed(2)),
      distanceAttenDb: Number(distAttenDb.toFixed(1)),
      offAxisDeg: Number(offAxisDeg.toFixed(1)),
      directivityAttenDb: Number(directivityAttenDb.toFixed(1)),
      airAbsorptionHz,
      effectiveGainLinear,
      isAudible,
      earlyReflectionMs: Number(earlyReflectionMs.toFixed(1)),
      itdMs: Number(itdMs.toFixed(2)),
      ildDb: Number(ildDb.toFixed(1)),
    };
  });
}

/**
 * Evaluates all 63 seats to find the approximate geometric acoustic Sweet Spot
 * (minimizing L/R asymmetry, front-to-surround distance variance, and off-axis loss).
 */
export function findSweetSpotSeat(
  seats: SeatCoord[],
  speakers: VirtualSpeaker[],
  hall: HallConfig
): { seatId: string; score: number } {
  const active = speakers.filter((s) => s.power && !s.mute && s.group !== 'lfe');
  if (active.length === 0 || seats.length === 0) {
    return { seatId: 'D5', score: 100 };
  }

  let bestId = 'D5';
  let bestPenalty = Infinity;

  const fl = active.find((s) => s.id === 'FL');
  const fr = active.find((s) => s.id === 'FR');
  const idealZ = hall.lengthM * 0.58;

  for (const seat of seats) {
    const ear = seat.earPos;
    const dists = active.map((s) =>
      Math.hypot(s.position.x - ear.x, s.position.y - ear.y, s.position.z - ear.z)
    );
    const mean = dists.reduce((a, b) => a + b, 0) / dists.length;
    const variance =
      dists.reduce((a, d) => a + (d - mean) * (d - mean), 0) / Math.max(1, dists.length);
    const stdDev = Math.sqrt(variance);

    // L/R symmetry penalty
    let lrAsym = Math.abs(ear.x) * 1.4;
    if (fl && fr) {
      const dL = Math.hypot(fl.position.x - ear.x, fl.position.y - ear.y, fl.position.z - ear.z);
      const dR = Math.hypot(fr.position.x - ear.x, fr.position.y - ear.y, fr.position.z - ear.z);
      lrAsym += Math.abs(dL - dR) * 2.2;
    }

    // Distance from ideal 58% auditorium mixing-console line
    const depthPen = Math.abs(ear.z - idealZ) * 0.28;

    const penalty = stdDev * 1.15 + lrAsym + depthPen;
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestId = seat.id;
    }
  }

  const score = Math.round(Math.max(45, Math.min(99, 100 - bestPenalty * 6.5)));
  return { seatId: bestId, score };
}

/**
 * Intelligent Cinema Calibration wizard: computes time-alignment delays (at 343 m/s),
 * level-matching gain trims, subwoofer crossover, reverb balance, headroom, and Sweet Spot.
 */
export function runCinemaCalibration(
  state: SAREState,
  seats: SeatCoord[]
): CalibrationReport {
  const targetSeat = seats.find((s) => s.id === state.selectedSeatId) || seats[31];
  const sweet = findSweetSpotSeat(seats, state.speakers, state.hall);
  const acoustics = computeSpeakerAcoustics(
    state.speakers,
    targetSeat.earPos,
    state.hall,
    state.autoHeadroom,
    state.masterTrimDb,
    state.lfeGainDb
  );

  const active = acoustics.filter((a) => a.isAudible);
  const activeDists = active.map((a) => a.distanceM);
  const maxDist = activeDists.length > 0 ? Math.max(...activeDists) : 8;
  const minDist = activeDists.length > 0 ? Math.min(...activeDists) : 4;
  const avgDist =
    activeDists.length > 0
      ? activeDists.reduce((sum, d) => sum + d, 0) / activeDists.length
      : 6;
  const spreadM = Math.max(0, maxDist - minDist);
  const spreadMs = (spreadM / SPEED_OF_SOUND_MPS) * 1000;

  const speakerAdjustments: SpeakerCalibrationItem[] = state.speakers.map((spk, idx) => {
    const ac = acoustics[idx];
    // Time-align closer speakers to match the farthest audible speaker
    const recDelay = ac.isAudible
      ? Number(Math.min(60, Math.max(0, ((maxDist - ac.distanceM) / SPEED_OF_SOUND_MPS) * 1000)).toFixed(1))
      : spk.delayMs;

    // Target nominal level offset relative to group role
    const targetGroupDb =
      spk.group === 'front'
        ? spk.id === 'FC'
          ? 0.5
          : 0
        : spk.group === 'side'
          ? -1.5
          : spk.group === 'rear'
            ? -2.0
            : spk.group === 'overhead'
              ? -3.0
              : 1.5;

    // Compensate ~65% of geometric distance loss so hall still sounds natural
    const geoComp = -ac.distanceAttenDb * 0.65 - ac.directivityAttenDb * 0.35;
    const recGain = ac.isAudible
      ? Number(Math.max(-12, Math.min(8, targetGroupDb + geoComp)).toFixed(1))
      : spk.gainDb;

    return {
      id: spk.id,
      code: spk.code,
      name: spk.name,
      currentGainDb: Number(spk.gainDb.toFixed(1)),
      recommendedGainDb: recGain,
      deltaGainDb: Number((recGain - spk.gainDb).toFixed(1)),
      currentDelayMs: Number(spk.delayMs.toFixed(1)),
      recommendedDelayMs: recDelay,
      distanceM: ac.distanceM,
    };
  });

  const volumeM3 = state.hall.widthM * state.hall.lengthM * state.hall.heightM;
  const recommendedSubCrossoverHz =
    volumeM3 < 700 ? 75 : volumeM3 < 2200 ? 80 : volumeM3 < 6000 ? 90 : 100;
  const recommendedReverbMix = Number(
    Math.max(0.08, Math.min(0.42, 0.14 + (1 - state.hall.absorption) * 0.28)).toFixed(2)
  );
  const recommendedHeadroomDb = Number(
    Math.max(-3.5, Math.min(0.5, -(active.length - 8) * 0.18)).toFixed(1)
  );

  const notes: string[] = [];
  if (active.length === 0) {
    notes.push('All 16 speakers are currently off or muted. Power on at least Front L/R to hear output.');
  } else {
    notes.push(
      `Time-aligns ${active.length} active speakers to farthest throw (${maxDist.toFixed(1)} m) using 343 m/s propagation.`
    );
    if (targetSeat.id !== sweet.seatId) {
      notes.push(
        `Seat ${targetSeat.id} is off-center from the optimal acoustic axis. Seat ${sweet.seatId} offers the highest geometric balance (${sweet.score}/100 approx.).`
      );
    } else {
      notes.push(`Seat ${targetSeat.id} is positioned right at the approximate acoustic Sweet Spot.`);
    }
    notes.push(
      `Room volume ≈ ${Math.round(volumeM3).toLocaleString()} m³: suggested LFE crossover ${recommendedSubCrossoverHz} Hz and reverb mix ${Math.round(recommendedReverbMix * 100)}%.`
    );
  }

  return {
    targetSeatId: targetSeat.id,
    sweetSpotSeatId: sweet.seatId,
    sweetSpotScore: sweet.score,
    avgDistanceM: Number(avgDist.toFixed(2)),
    maxDistanceSpreadM: Number(spreadM.toFixed(2)),
    maxDelaySpreadMs: Number(spreadMs.toFixed(1)),
    recommendedSubCrossoverHz,
    recommendedReverbMix,
    recommendedHeadroomDb,
    activeSpeakerCount: active.length,
    speakerAdjustments,
    notes,
    generatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };
}

/**
 * Helper to look up speaker id order reliably (exactly 16 items).
 */
export const SPEAKER_ORDER: readonly SpeakerId[] = [
  'FL',
  'FC',
  'FR',
  'SL1',
  'SR1',
  'SL2',
  'SR2',
  'SL3',
  'SR3',
  'RL',
  'RR',
  'OH_FL',
  'OH_FR',
  'OH_RL',
  'OH_RR',
  'LFE',
] as const;
