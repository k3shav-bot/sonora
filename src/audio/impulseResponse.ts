import { ReverbEnvironment } from '../types/audio';

interface IRConfig {
  duration: number;
  preDelaySec: number;
  decayRate: number;
  highDamp: number; // 0 (bright) to 0.92 (dark/warm)
  lowCutAlpha: number;
  earlyTaps: Array<{ timeSec: number; gainL: number; gainR: number }>;
  stereoSpread: number;
}

const IR_CONFIGS: Record<Exclude<ReverbEnvironment, 'dry'>, IRConfig> = {
  stadium: {
    duration: 3.4,
    preDelaySec: 0.042,
    decayRate: 2.35,
    highDamp: 0.48,
    lowCutAlpha: 0.96,
    stereoSpread: 0.95,
    earlyTaps: [
      { timeSec: 0.028, gainL: 0.42, gainR: 0.25 },
      { timeSec: 0.049, gainL: 0.22, gainR: 0.45 },
      { timeSec: 0.078, gainL: 0.34, gainR: 0.31 },
      { timeSec: 0.118, gainL: 0.27, gainR: 0.19 },
      { timeSec: 0.165, gainL: 0.18, gainR: 0.29 },
      { timeSec: 0.225, gainL: 0.16, gainR: 0.15 },
    ],
  },
  club: {
    duration: 1.65,
    preDelaySec: 0.018,
    decayRate: 3.9,
    highDamp: 0.36,
    lowCutAlpha: 0.92,
    stereoSpread: 0.85,
    earlyTaps: [
      { timeSec: 0.011, gainL: 0.48, gainR: 0.34 },
      { timeSec: 0.023, gainL: 0.31, gainR: 0.46 },
      { timeSec: 0.039, gainL: 0.28, gainR: 0.26 },
      { timeSec: 0.062, gainL: 0.21, gainR: 0.24 },
      { timeSec: 0.091, gainL: 0.15, gainR: 0.13 },
    ],
  },
  cathedral: {
    duration: 4.8,
    preDelaySec: 0.034,
    decayRate: 1.65,
    highDamp: 0.32,
    lowCutAlpha: 0.97,
    stereoSpread: 0.98,
    earlyTaps: [
      { timeSec: 0.024, gainL: 0.36, gainR: 0.29 },
      { timeSec: 0.056, gainL: 0.28, gainR: 0.38 },
      { timeSec: 0.094, gainL: 0.31, gainR: 0.27 },
      { timeSec: 0.145, gainL: 0.24, gainR: 0.29 },
      { timeSec: 0.21, gainL: 0.21, gainR: 0.18 },
      { timeSec: 0.29, gainL: 0.17, gainR: 0.2 },
    ],
  },
  jazz: {
    duration: 0.95,
    preDelaySec: 0.009,
    decayRate: 5.4,
    highDamp: 0.68,
    lowCutAlpha: 0.94,
    stereoSpread: 0.72,
    earlyTaps: [
      { timeSec: 0.007, gainL: 0.52, gainR: 0.38 },
      { timeSec: 0.015, gainL: 0.35, gainR: 0.49 },
      { timeSec: 0.026, gainL: 0.27, gainR: 0.22 },
      { timeSec: 0.041, gainL: 0.19, gainR: 0.23 },
    ],
  },
};

export const REVERB_ENVIRONMENTS: Array<{
  id: ReverbEnvironment;
  name: string;
  decay: string;
  note: string;
}> = [
  { id: 'dry', name: 'Dry Studio', decay: '0.0s', note: 'Direct signal with zero synthetic room ambience.' },
  { id: 'stadium', name: 'Live Stadium Concert', decay: '3.4s', note: 'Expansive open-air arena reflections and wide tail.' },
  { id: 'club', name: 'Arena Club', decay: '1.7s', note: 'Tight, energetic room reflections built for dance & punch.' },
  { id: 'cathedral', name: 'Cathedral', decay: '4.8s', note: 'Soaring stone vault shimmer for vocals & acoustics.' },
  { id: 'jazz', name: 'Jazz Lounge', decay: '1.0s', note: 'Warm, intimate wood-paneled club acoustics.' },
];

/**
 * Generates a realistic stereo synthetic impulse response AudioBuffer
 * with deterministic noise, early reflections, progressive high-frequency air damping,
 * and low-end mud cleanup so ConvolverNode sounds lush and studio-grade.
 */
export function generateImpulseResponse(
  ctx: BaseAudioContext,
  env: Exclude<ReverbEnvironment, 'dry'>
): AudioBuffer {
  const cfg = IR_CONFIGS[env];
  const sr = ctx.sampleRate;
  const length = Math.max(256, Math.floor(cfg.duration * sr));
  const buffer = ctx.createBuffer(2, length, sr);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  // Deterministic PRNG for consistent acoustic response
  let sL = env.charCodeAt(0) * 1931 + 17;
  let sR = env.charCodeAt(1) * 3571 + 91;
  const randL = () => {
    sL = (sL * 16807) % 2147483647;
    return (sL - 1) / 2147483646 * 2 - 1;
  };
  const randR = () => {
    sR = (sR * 16807) % 2147483647;
    return (sR - 1) / 2147483646 * 2 - 1;
  };

  // Early reflections (shaped short bursts so they don't click)
  for (const tap of cfg.earlyTaps) {
    const idx = Math.floor(tap.timeSec * sr);
    if (idx >= 0 && idx < length - 8) {
      for (let k = 0; k < 6; k++) {
        const w = Math.sin(((k + 1) / 7) * Math.PI) * 0.4;
        left[idx + k] += tap.gainL * w * (k % 2 === 0 ? 1 : -0.6);
        right[idx + k] += tap.gainR * w * (k % 2 === 0 ? -0.6 : 1);
      }
    }
  }

  // Late diffuse reverberation tail with progressive HF damping and HP mud filter
  const preDelaySamples = Math.floor(cfg.preDelaySec * sr);
  let lpL = 0;
  let lpR = 0;
  let hpPrevInL = 0;
  let hpPrevOutL = 0;
  let hpPrevInR = 0;
  let hpPrevOutR = 0;

  for (let i = preDelaySamples; i < length; i++) {
    const t = (i - preDelaySamples) / sr;
    const progress = (i - preDelaySamples) / Math.max(1, length - preDelaySamples);

    // Smooth bloom envelope on tail onset
    const bloom = Math.min(1, t / 0.045);
    const decay = Math.exp(-t * cfg.decayRate) * (1 - progress * 0.15);

    const nL = randL();
    const nR = randR();
    // Stereo decorrelation blend
    const rawL = nL * cfg.stereoSpread + nR * (1 - cfg.stereoSpread);
    const rawR = nR * cfg.stereoSpread + nL * (1 - cfg.stereoSpread);

    // Progressive air absorption low-pass (tail gets darker over time)
    const damp = Math.min(0.94, cfg.highDamp * (0.35 + 0.65 * progress));
    const alpha = 1 - damp;
    lpL += alpha * (rawL - lpL);
    lpR += alpha * (rawR - lpR);

    // Gentle high-pass to keep sub-bass out of the reverb tail
    const hpL = cfg.lowCutAlpha * (hpPrevOutL + lpL - hpPrevInL);
    hpPrevInL = lpL;
    hpPrevOutL = hpL;

    const hpR = cfg.lowCutAlpha * (hpPrevOutR + lpR - hpPrevInR);
    hpPrevInR = lpR;
    hpPrevOutR = hpR;

    left[i] += hpL * decay * bloom * 0.38;
    right[i] += hpR * decay * bloom * 0.38;
  }

  // Normalize peak safely for predictable wet/dry scaling
  let maxPeak = 0;
  for (let i = 0; i < length; i++) {
    const a = Math.abs(left[i]);
    const b = Math.abs(right[i]);
    if (a > maxPeak) maxPeak = a;
    if (b > maxPeak) maxPeak = b;
  }
  const norm = maxPeak > 1e-4 ? 0.65 / maxPeak : 1;
  for (let i = 0; i < length; i++) {
    left[i] *= norm;
    right[i] *= norm;
  }

  return buffer;
}
