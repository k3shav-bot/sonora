import { EQ32_FREQUENCIES } from '../types/audio';

export interface AutoEQAnalysis {
  detectedGenre: string;
  vibeNote: string;
  confidence: number;
  targetEq32: number[];
  bandBalance: {
    sub: number;
    bass: number;
    lowMid: number;
    vocal: number;
    presence: number;
    air: number;
  };
}

/**
 * Smoothly interpolates a set of [frequencyHz, gainDb] anchor points onto
 * all 32 ISO 1/3-octave center frequencies in log-frequency space.
 */
export function interpolateAnchorsToEq32(anchors: Array<[number, number]>): number[] {
  const sorted = [...anchors].sort((a, b) => a[0] - b[0]);
  return EQ32_FREQUENCIES.map((freq) => {
    if (freq <= sorted[0][0]) return Number(sorted[0][1].toFixed(2));
    if (freq >= sorted[sorted.length - 1][0]) return Number(sorted[sorted.length - 1][1].toFixed(2));
    const logF = Math.log10(freq);
    for (let i = 0; i < sorted.length - 1; i++) {
      const [f0, g0] = sorted[i];
      const [f1, g1] = sorted[i + 1];
      if (freq >= f0 && freq <= f1) {
        const t = (logF - Math.log10(f0)) / (Math.log10(f1) - Math.log10(f0));
        // Smooth cosine interpolation for organic mastering curves
        const mu = (1 - Math.cos(t * Math.PI)) * 0.5;
        return Number((g0 + (g1 - g0) * mu).toFixed(2));
      }
    }
    return 0;
  });
}

const GENRE_CURVES: Record<string, { note: string; anchors: Array<[number, number]> }> = {
  'Electronic / Deep Bass': {
    note: 'Tightening sub-bass foundation, scooping muddy low-mids, adding crisp hi-hat air.',
    anchors: [
      [20, 1.5], [40, 3.6], [80, 2.4], [160, -0.5], [315, -1.8],
      [800, -0.4], [2000, 0.8], [4000, 1.8], [8000, 2.6], [14000, 3.4], [20000, 2.2],
    ],
  },
  'Acoustic / Vocal': {
    note: 'Carving room boominess while lifting vocal articulation and natural string shimmer.',
    anchors: [
      [20, -2.2], [50, -0.4], [125, 0.6], [280, -1.6], [630, 0.2],
      [1600, 1.4], [3150, 2.8], [6300, 1.8], [12500, 2.6], [20000, 1.8],
    ],
  },
  'Lo-Fi / Vintage': {
    note: 'Restoring upper-band clarity and gentle presence while preserving warm analog body.',
    anchors: [
      [20, -1.2], [63, 1.6], [200, -1.4], [500, -0.5], [1250, 0.8],
      [3150, 2.6], [6300, 3.8], [10000, 4.4], [16000, 3.6], [20000, 2.0],
    ],
  },
  'Rock / Live Concert': {
    note: 'Enhancing kick punch, guitar bite, snare snap, and wide stadium top-end.',
    anchors: [
      [20, 0.4], [63, 2.8], [160, 1.2], [400, -2.0], [1000, 0.4],
      [2500, 2.2], [5000, 2.6], [10000, 2.4], [16000, 2.8], [20000, 1.6],
    ],
  },
  'Jazz / Warm Groove': {
    note: 'Balanced upright bass warmth, silky Rhodes midrange, and brushed cymbal sparkle.',
    anchors: [
      [20, -0.8], [63, 1.8], [160, 1.0], [315, -0.9], [1000, 0.4],
      [2500, 1.2], [5000, 1.6], [10000, 2.5], [16000, 2.2], [20000, 1.2],
    ],
  },
  'Bright Pop / Dance': {
    note: 'Taming upper-mid harshness while boosting low-end weight and glossy stereo air.',
    anchors: [
      [20, 0.8], [50, 3.2], [125, 1.6], [315, -1.2], [1000, 0.0],
      [3150, -0.8], [6300, -0.4], [12500, 2.2], [18000, 2.4], [20000, 1.4],
    ],
  },
};

/**
 * Classifies live audio FFT energy into a musical genre/vibe and computes a
 * hybrid 32-band EQ target combining genre curve + real-time inverse tilt correction.
 */
export function analyzeLiveSpectralAutoEQ(
  rawFreqDb: Float32Array,
  sampleRate: number,
  strengthPct: number
): AutoEQAnalysis {
  const nyquist = sampleRate / 2;
  const binHz = nyquist / rawFreqDb.length;

  const avgBand = (lo: number, hi: number): number => {
    const start = Math.max(1, Math.floor(lo / binHz));
    const end = Math.min(rawFreqDb.length - 1, Math.ceil(hi / binHz));
    let sum = 0;
    let cnt = 0;
    for (let i = start; i <= end; i++) {
      const v = Number.isFinite(rawFreqDb[i]) ? rawFreqDb[i] : -96;
      sum += v;
      cnt++;
    }
    return cnt > 0 ? sum / cnt : -96;
  };

  const subDb = avgBand(24, 65);
  const bassDb = avgBand(65, 180);
  const lowMidDb = avgBand(180, 500);
  const vocalDb = avgBand(500, 2200);
  const presDb = avgBand(2200, 6000);
  const airDb = avgBand(6000, 16000);

  const norm = (db: number) => Math.max(0, Math.min(100, Math.round(((db + 84) / 62) * 100)));
  const bandBalance = {
    sub: norm(subDb),
    bass: norm(bassDb),
    lowMid: norm(lowMidDb),
    vocal: norm(vocalDb),
    presence: norm(presDb),
    air: norm(airDb),
  };

  const avgAll = (subDb + bassDb + lowMidDb + vocalDb + presDb + airDb) / 6;

  // If silence / very low signal, hold neutral gentle target
  if (avgAll < -76) {
    return {
      detectedGenre: 'Listening for audio...',
      vibeNote: 'Play music or route a live stream for continuous adaptive EQ.',
      confidence: 0,
      targetEq32: new Array(32).fill(0),
      bandBalance,
    };
  }

  const bassWeight = (subDb + bassDb) * 0.5 - avgAll;
  const vocalWeight = vocalDb - avgAll;
  const highWeight = (presDb + airDb) * 0.5 - avgAll;
  const mudWeight = lowMidDb - vocalDb;

  let genre = 'Jazz / Warm Groove';
  let confidence = 74;

  if (airDb < vocalDb - 24 && presDb < vocalDb - 14) {
    genre = 'Lo-Fi / Vintage';
    confidence = Math.min(96, Math.round(78 + (vocalDb - airDb - 20) * 0.8));
  } else if (bassWeight > 8.5 && subDb > lowMidDb + 2) {
    genre = 'Electronic / Deep Bass';
    confidence = Math.min(95, Math.round(76 + (bassWeight - 7) * 2.1));
  } else if (highWeight > 2.5 && presDb > lowMidDb) {
    genre = 'Bright Pop / Dance';
    confidence = Math.min(93, Math.round(74 + highWeight * 2.5));
  } else if (vocalWeight > 4.5 && bassWeight < 6) {
    genre = 'Acoustic / Vocal';
    confidence = Math.min(94, Math.round(75 + vocalWeight * 2.2));
  } else if (bassWeight > 4 && presDb > airDb + 4) {
    genre = 'Rock / Live Concert';
    confidence = Math.min(91, Math.round(72 + bassWeight * 1.6));
  } else {
    genre = 'Jazz / Warm Groove';
    confidence = Math.min(89, Math.round(72 + Math.max(0, 6 - Math.abs(mudWeight)) * 2.2));
  }

  const profile = GENRE_CURVES[genre];
  const baseCurve = interpolateAnchorsToEq32(profile.anchors);

  // Add subtle inverse spectral error correction against a musical pink-noise tilt (-3dB/octave)
  const scale = Math.max(0.1, Math.min(1, strengthPct / 100));
  const targetEq32 = EQ32_FREQUENCIES.map((freq, idx) => {
    const measured = avgBand(freq * 0.88, freq * 1.12);
    const octavesFrom1k = Math.log2(freq / 1000);
    // Ideal warm concert reference slope: -2.4 dB per octave relative to mid vocal level
    const refDb = vocalDb - octavesFrom1k * 2.4;
    const errorDb = Math.max(-5, Math.min(5, (refDb - measured) * 0.16));
    const combined = (baseCurve[idx] * 0.72 + errorDb * 0.45) * scale;
    return Number(Math.max(-10, Math.min(10, combined)).toFixed(2));
  });

  return {
    detectedGenre: genre,
    vibeNote: profile.note,
    confidence,
    targetEq32,
    bandBalance,
  };
}
