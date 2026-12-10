import { DSPParams } from '../types/audio';
import { ComputedSpeakerAcoustics, SAREState, SpeakerGroup, SpeakerId, VirtualSpeaker } from '../types/sare';
import {
  ConflictNotice,
  createDefaultRoutingMatrix,
  LocalAdaptiveFeatures,
  PhaseAlignmentSuggestion,
  RoutingMatrixState,
  SAIDirectorRawResponse,
  SAIDirectorSpeakerPatch,
  SAIDirectorSynthPatch,
  SAIState,
  SoundDNAProfile,
  ValidatedSAIProposal,
} from '../types/sai';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

/**
 * Defensive unit normalizer for 0..100% fields (e.g. synth intensity/dryWet, upmixWidth).
 * Gemini occasionally emits normalized decimals like 0.35 instead of 35.
 */
export function normalizePercentParam(v: number | undefined): { value: number | undefined; scaled: boolean } {
  if (v === undefined || !Number.isFinite(v)) return { value: undefined, scaled: false };
  if (v > 0 && v <= 1) return { value: v * 100, scaled: true };
  return { value: v, scaled: false };
}

/**
 * Defensive unit normalizer for signed -100..+100% fields (e.g. vocalEnhance).
 */
export function normalizeSignedPercentParam(v: number | undefined): { value: number | undefined; scaled: boolean } {
  if (v === undefined || !Number.isFinite(v)) return { value: undefined, scaled: false };
  if (Math.abs(v) > 0 && Math.abs(v) <= 1) return { value: v * 100, scaled: true };
  return { value: v, scaled: false };
}

/**
 * Defensive unit normalizer for 0..1 ratio fields (e.g. reverbMix, reflectionStrength).
 * Converts accidental 0..100% integers (e.g. 28 -> 0.28).
 */
export function normalizeUnitRatioParam(v: number | undefined): { value: number | undefined; scaled: boolean } {
  if (v === undefined || !Number.isFinite(v)) return { value: undefined, scaled: false };
  if (v > 1) return { value: v / 100, scaled: true };
  return { value: v, scaled: false };
}

export interface DeterministicReferencePreset {
  id: 'powerful-cinema' | 'bollywood-concert' | 'studio-reference';
  label: string;
  tagline: string;
  raw: SAIDirectorRawResponse;
}

/**
 * 3 loudness-matched, measurably distinct deterministic reference configurations.
 * Work 100% offline without calling Gemini.
 */
export const DETERMINISTIC_REFERENCE_CONFIGS: DeterministicReferencePreset[] = [
  {
    id: 'powerful-cinema',
    label: 'Powerful Cinema',
    tagline: 'Deep LFE sub-bass, anchored dialogue, controlled theater hall',
    raw: {
      title: 'Powerful Cinema (Deterministic Reference)',
      summary: 'Deep 20–80 Hz sub-bass & impact with upper-bass unmasking, center vocal stability, and controlled theater reflections.',
      explanation: [
        'Boosts 20–45 Hz sub (+5.0 dB), 45–80 Hz impact (+3.8 dB), 80–150 Hz punch (+2.0 dB), and LFE (+4.0 dB) with 85 Hz crossover.',
        'Carves 200–315 Hz by -2.2 dB and anchors center dialogue (86% vocal stability, +26% vocal enhance) to prevent bass masking.',
        'Engages Subharmonic (40% / 30% wet) and PsychoBass (36% / 26% wet) enhancement modules within -1.5 dB headroom trim.',
      ],
      spatial: {
        upmixWidth: 70,
        externalization: 74,
        vocalStability: 86,
        reverbMix: 0.16,
        reverbTimeSec: 1.15,
        reflectionStrength: 0.42,
        subwooferCrossoverHz: 85,
        lfeGainDb: 4.0,
        masterTrimDb: -1.5,
      },
      bass: {
        subGainDb: 5.0,
        impactGainDb: 3.8,
        punchGainDb: 2.0,
        harmonicDrive: 28,
      },
      dsp: {
        vocalEnhance: 26,
        clarityAmount: 32,
        airBoostDb: 1.4,
        exciterDrive: 18,
        subHarmonic: 24,
        eqWarmthCutDb: -2.2,
        outputGainDb: -0.4,
        limiterCeilingDb: -0.9,
      },
      speakerPatches: [
        { id: 'FC', gainDb: 1.5 },
        { id: 'FL', gainDb: 0.5 },
        { id: 'FR', gainDb: 0.5 },
        { id: 'LFE', gainDb: 3.5, crossoverHz: 85 },
        { id: 'SL1', gainDb: -0.5 },
        { id: 'SR1', gainDb: -0.5 },
        { id: 'OH_FL', gainDb: -1.0 },
        { id: 'OH_FR', gainDb: -1.0 },
      ],
      synthPatches: [
        { id: 'subharmonic', enabled: true, intensity: 40, dryWet: 30, outputGainDb: 0 },
        { id: 'psychoBass', enabled: true, intensity: 36, dryWet: 26, outputGainDb: 0 },
        { id: 'transient', enabled: true, intensity: 28, dryWet: 20, outputGainDb: 0 },
        { id: 'harmonicExciter', enabled: false, intensity: 0, dryWet: 0, outputGainDb: 0 },
        { id: 'spatialAmbience', enabled: false, intensity: 0, dryWet: 0, outputGainDb: 0 },
      ],
      useAutoRouting: true,
    },
  },
  {
    id: 'bollywood-concert',
    label: 'Live Bollywood Concert',
    tagline: 'Wide enveloping stage, crisp vocals, dhol punch, live air',
    raw: {
      title: 'Live Bollywood Concert (Deterministic Reference)',
      summary: 'Expansive surround immersion with forward lead vocals, dhol/percussion punch, shimmering air, and 1.55 s live hall bloom.',
      explanation: [
        'Widens surround extraction (86% width, 82% externalization) with 28% live hall reverb (1.55 s decay) and 54% early reflections.',
        'Elevates lead vocal presence (+30% vocal enhance, 44% clarity, +2.4 dB air) while keeping FC anchored.',
        'Activates Spatial Ambience (38% / 28% wet), Transient Punch (38% / 26% wet), and Harmonic Exciter (34% / 24% wet) with -1.6 dB trim.',
      ],
      spatial: {
        upmixWidth: 86,
        externalization: 82,
        vocalStability: 78,
        reverbMix: 0.28,
        reverbTimeSec: 1.55,
        reflectionStrength: 0.54,
        subwooferCrossoverHz: 90,
        lfeGainDb: 2.5,
        masterTrimDb: -1.6,
      },
      bass: {
        subGainDb: 3.0,
        impactGainDb: 3.5,
        punchGainDb: 2.8,
        harmonicDrive: 32,
      },
      dsp: {
        vocalEnhance: 30,
        clarityAmount: 44,
        airBoostDb: 2.4,
        exciterDrive: 28,
        subHarmonic: 18,
        eqWarmthCutDb: -1.6,
        outputGainDb: -0.5,
        limiterCeilingDb: -0.9,
      },
      speakerPatches: [
        { id: 'FC', gainDb: 1.8 },
        { id: 'SL1', gainDb: 1.4 },
        { id: 'SR1', gainDb: 1.4 },
        { id: 'SL2', gainDb: 1.2 },
        { id: 'SR2', gainDb: 1.2 },
        { id: 'OH_FL', gainDb: 1.5 },
        { id: 'OH_FR', gainDb: 1.5 },
        { id: 'OH_RL', gainDb: 1.0 },
        { id: 'OH_RR', gainDb: 1.0 },
        { id: 'LFE', gainDb: 2.2, crossoverHz: 90 },
      ],
      synthPatches: [
        { id: 'spatialAmbience', enabled: true, intensity: 38, dryWet: 28, outputGainDb: 0 },
        { id: 'transient', enabled: true, intensity: 38, dryWet: 26, outputGainDb: 0 },
        { id: 'harmonicExciter', enabled: true, intensity: 34, dryWet: 24, outputGainDb: 0 },
        { id: 'subharmonic', enabled: false, intensity: 0, dryWet: 0, outputGainDb: 0 },
        { id: 'psychoBass', enabled: true, intensity: 24, dryWet: 18, outputGainDb: 0 },
      ],
      useAutoRouting: true,
    },
  },
  {
    id: 'studio-reference',
    label: 'Studio Reference',
    tagline: 'Flat neutral response, minimal ambience, zero artificial synth',
    raw: {
      title: 'Studio Reference (Deterministic Reference)',
      summary: 'Neutral flat spectral balance, minimal room reflections, focused front imaging, and all enhancement synthesizers bypassed.',
      explanation: [
        'Sets 3-band bass, LFE, vocal boost, and air shelf to 0.0 dB neutral reference with minimal clarity (8%).',
        'Tightens spatial width (22%) and hall reverb (4%, 0.45 s) for accurate uncolored monitoring.',
        'Disables all enhancement synthesis modules and sets master headroom trim to 0.0 dB.',
      ],
      spatial: {
        upmixWidth: 22,
        externalization: 28,
        vocalStability: 90,
        reverbMix: 0.04,
        reverbTimeSec: 0.45,
        reflectionStrength: 0.12,
        subwooferCrossoverHz: 80,
        lfeGainDb: 0.0,
        masterTrimDb: 0.0,
      },
      bass: {
        subGainDb: 0.0,
        impactGainDb: 0.0,
        punchGainDb: 0.0,
        harmonicDrive: 0,
      },
      dsp: {
        vocalEnhance: 0,
        clarityAmount: 8,
        airBoostDb: 0.0,
        exciterDrive: 0,
        subHarmonic: 0,
        outputGainDb: 0.0,
        limiterCeilingDb: -1.0,
      },
      speakerPatches: [
        { id: 'FL', gainDb: 0 },
        { id: 'FR', gainDb: 0 },
        { id: 'FC', gainDb: 0 },
        { id: 'LFE', gainDb: 0, crossoverHz: 80 },
        { id: 'SL1', gainDb: -6 },
        { id: 'SR1', gainDb: -6 },
        { id: 'SL2', gainDb: -7 },
        { id: 'SR2', gainDb: -7 },
        { id: 'SL3', gainDb: -8 },
        { id: 'SR3', gainDb: -8 },
        { id: 'RL', gainDb: -8 },
        { id: 'RR', gainDb: -8 },
        { id: 'OH_FL', gainDb: -9 },
        { id: 'OH_FR', gainDb: -9 },
        { id: 'OH_RL', gainDb: -9 },
        { id: 'OH_RR', gainDb: -9 },
      ],
      synthPatches: [
        { id: 'subharmonic', enabled: false, intensity: 0, dryWet: 0, outputGainDb: 0 },
        { id: 'psychoBass', enabled: false, intensity: 0, dryWet: 0, outputGainDb: 0 },
        { id: 'transient', enabled: false, intensity: 0, dryWet: 0, outputGainDb: 0 },
        { id: 'harmonicExciter', enabled: false, intensity: 0, dryWet: 0, outputGainDb: 0 },
        { id: 'spatialAmbience', enabled: false, intensity: 0, dryWet: 0, outputGainDb: 0 },
        { id: 'stereoDecorrelation', enabled: false, intensity: 0, dryWet: 0, outputGainDb: 0 },
      ],
      useAutoRouting: false,
    },
  },
];

/**
 * Deterministic local rule-based fallback for when Gemini API fails or is unreachable.
 * Must ONLY be invoked explicitly by the user (never silently masquerading as Gemini).
 */
export function buildRuleBasedSAIProposal(objective: string): SAIDirectorRawResponse {
  const q = objective.toLowerCase();
  const wantsBass = /\b(bass|sub|lfe|boom|rumble|punch|heavy|thump|deep|dhol)\b/.test(q);
  const wantsCleanBass = /\b(without mud|tight|no mud|not muddy|clean bass|punchy)\b/.test(q);
  const wantsVocals = /\b(vocal|singer|voice|dialogue|dialog|lyrics|speech|clear|crystal|front of me|intimate)\b/.test(q);
  const wantsConcert = /\b(concert|bollywood|live|stadium|arena|festival|stage)\b/.test(q);
  const wantsCinema = /\b(cinema|theater|theatre|movie|imax|dolby|atmos|film|epic)\b/.test(q);
  const wantsDry = /\b(no echo|without echo|without artificial echo|dry|dead|no reverb|studio|flat|reference|neutral)\b/.test(q);
  const wantsWide = /\b(wide|massive|huge|surround|immers|envelop|360|3d|spacious)\b/.test(q);
  const wantsBright = /\b(bright|air|sparkle|crisp|treble|shimmer|detail)\b/.test(q);

  // Speaker group focusing ("only front and overhead", etc.)
  const mentionsOnly = /\b(only|just)\b/.test(q);
  const focusGroups: SpeakerGroup[] = [];
  if (mentionsOnly) {
    if (/\b(front|stage|screen)\b/.test(q)) focusGroups.push('front');
    if (/\b(overhead|ceiling|height|top|above)\b/.test(q)) focusGroups.push('overhead');
    if (/\b(side|surround)\b/.test(q)) focusGroups.push('side');
    if (/\b(rear|back)\b/.test(q)) focusGroups.push('rear');
    if (/\b(sub|lfe|bass)\b/.test(q)) focusGroups.push('lfe');
  }

  let base = wantsConcert
    ? structuredClone(DETERMINISTIC_REFERENCE_CONFIGS[1].raw)
    : wantsCinema
      ? structuredClone(DETERMINISTIC_REFERENCE_CONFIGS[0].raw)
      : wantsDry && !wantsWide && !wantsBass
        ? structuredClone(DETERMINISTIC_REFERENCE_CONFIGS[2].raw)
        : structuredClone(DETERMINISTIC_REFERENCE_CONFIGS[0].raw);

  const notes: string[] = ['Generated by local rule-based acoustic engine (offline fallback — NOT Gemini).'];

  if (wantsBass) {
    base.bass = {
      subGainDb: 5.5,
      impactGainDb: 4.4,
      punchGainDb: wantsCleanBass ? 1.8 : 2.8,
      harmonicDrive: 34,
    };
    base.spatial = { ...base.spatial, lfeGainDb: 4.5, subwooferCrossoverHz: wantsCleanBass ? 80 : 90 };
    base.dsp = { ...base.dsp, subHarmonic: 30, eqWarmthCutDb: wantsCleanBass ? -2.8 : -2.0 };
    base.synthPatches = [
      ...(base.synthPatches ?? []).filter((s) => s.id !== 'subharmonic' && s.id !== 'psychoBass'),
      { id: 'subharmonic', enabled: true, intensity: 44, dryWet: 32, outputGainDb: 0 },
      { id: 'psychoBass', enabled: true, intensity: 38, dryWet: 28, outputGainDb: 0 },
    ];
    notes.push('Boosted 3-band bass (Sub +5.5 dB, Impact +4.4 dB, LFE +4.5 dB) and enabled Subharmonic/PsychoBass modules.');
  }

  if (wantsVocals) {
    base.spatial = { ...base.spatial, vocalStability: 90 };
    base.dsp = {
      ...base.dsp,
      vocalEnhance: 36,
      clarityAmount: Math.max(base.dsp?.clarityAmount ?? 0, 44),
      eqWarmthCutDb: -2.4,
    };
    base.speakerPatches = [
      ...(base.speakerPatches ?? []).filter((s) => s.id !== 'FC'),
      { id: 'FC', gainDb: 2.4 },
    ];
    notes.push('Elevated center vocal focus (FC +2.4 dB, 90% vocal stability, +36% vocal enhance, -2.4 dB @ 250 Hz unmasking).');
  }

  if (wantsWide) {
    base.spatial = {
      ...base.spatial,
      upmixWidth: 88,
      externalization: 86,
    };
    notes.push('Expanded spatial upmix width to 88% and externalization to 86%.');
  }

  if (wantsDry) {
    base.spatial = {
      ...base.spatial,
      reverbMix: 0.04,
      reverbTimeSec: 0.42,
      reflectionStrength: 0.14,
    };
    base.synthPatches = (base.synthPatches ?? []).map((s) =>
      s.id === 'spatialAmbience' ? { ...s, enabled: false, intensity: 0, dryWet: 0 } : s
    );
    notes.push('Suppressed room reverb (4%, 0.42 s) and early reflections (14%) for an echo-free soundstage.');
  }

  if (wantsBright) {
    base.dsp = {
      ...base.dsp,
      airBoostDb: 3.0,
      exciterDrive: 32,
      clarityAmount: Math.max(base.dsp?.clarityAmount ?? 0, 48),
    };
    notes.push('Added +3.0 dB high-frequency air shelf and 32% harmonic exciter drive.');
  }

  if (focusGroups.length > 0) {
    base.speakerFocusGroups = focusGroups;
    base.useAutoRouting = true;
    notes.push(`Focused speaker output on group(s): ${focusGroups.join(', ')}.`);
  }

  base.title = `Local Rule-Based Profile: ${objective.slice(0, 46)}${objective.length > 46 ? '…' : ''}`;
  base.summary = `Deterministic offline keyword-mapped DSP configuration for "${objective}".`;
  base.explanation = notes;
  return base;
}

/**
 * Exact cycle duration T = 1 / f for a frequency component or generated oscillator.
 */
export function computeOscillatorPeriod(freqHz: number): { periodSec: number; periodMs: number } {
  const safeF = Math.max(1, Math.min(48000, Number.isFinite(freqHz) ? freqHz : 440));
  const periodSec = 1 / safeF;
  return { periodSec, periodMs: periodSec * 1000 };
}

/**
 * Computes exact single-frequency DFT complex coefficient for phase estimation
 * of one specific frequency component (never pretending complex music has a single phase).
 */
export function computeSingleBinPhaseDeg(
  samples: Float32Array,
  sampleRate: number,
  targetFreqHz: number
): { magnitude: number; phaseDeg: number } {
  const n = samples.length;
  if (n === 0 || sampleRate <= 0 || targetFreqHz <= 0) return { magnitude: 0, phaseDeg: 0 };
  const omega = (2 * Math.PI * targetFreqHz) / sampleRate;
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    // Hann window reduces spectral leakage across arbitrary analysis frequencies
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1 || 1)));
    const s = samples[i] * w;
    const angle = omega * i;
    re += s * Math.cos(angle);
    im -= s * Math.sin(angle);
  }
  const mag = (2 * Math.hypot(re, im)) / n;
  const phaseDeg = (Math.atan2(im, re) * 180) / Math.PI;
  return { magnitude: mag, phaseDeg };
}

/**
 * Wraps phase difference to [-180, +180] degrees.
 */
export function wrapPhaseDeg(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

/**
 * Computes zero-lag normalized Pearson phase correlation (-1..+1) between two time-domain buffers.
 */
export function computeTimeDomainCorrelation(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let dot = 0;
  let sqA = 0;
  let sqB = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    sqA += a[i] * a[i];
    sqB += b[i] * b[i];
  }
  const denom = Math.sqrt(sqA * sqB);
  if (denom < 1e-7) return 0;
  return clamp(dot / denom, -1, 1);
}

/**
 * Estimates dominant frequency bin and normalized harmonic ratios (H1, H2, H3)
 * from an AnalyserNode magnitude spectrum (0..255).
 */
export function estimateSpectrumHarmonics(
  spectrum: Uint8Array,
  sampleRate: number,
  fftSize: number
): { dominantFreqHz: number; harmonics: [number, number, number] } {
  const bins = spectrum.length;
  if (bins < 4 || sampleRate <= 0 || fftSize <= 0) {
    return { dominantFreqHz: 0, harmonics: [0, 0, 0] };
  }
  const binHz = sampleRate / fftSize;
  let peakBin = 1;
  let peakVal = 0;
  for (let i = 1; i < bins - 1; i++) {
    if (spectrum[i] > peakVal) {
      peakVal = spectrum[i];
      peakBin = i;
    }
  }
  if (peakVal < 12) {
    return { dominantFreqHz: 0, harmonics: [0, 0, 0] };
  }
  // Parabolic interpolation around peak bin for smoother frequency estimate
  const alpha = spectrum[peakBin - 1];
  const beta = spectrum[peakBin];
  const gamma = spectrum[peakBin + 1];
  const denom = alpha - 2 * beta + gamma;
  const offset = Math.abs(denom) > 1e-4 ? clamp(0.5 * ((alpha - gamma) / denom), -0.5, 0.5) : 0;
  const dominantFreqHz = (peakBin + offset) * binHz;

  const sampleBin = (mult: number) => {
    const idx = Math.round((peakBin + offset) * mult);
    if (idx >= bins) return 0;
    return spectrum[idx] / Math.max(1, peakVal);
  };
  return {
    dominantFreqHz: Math.round(dominantFreqHz),
    harmonics: [1, clamp(sampleBin(2), 0, 1), clamp(sampleBin(3), 0, 1)],
  };
}

/**
 * Identifies phase cancellation / delay skew across active speakers and computes
 * time-aligned delay and polarity recommendations relative to the farthest active speaker.
 */
export function computePhaseAlignment(
  speakers: VirtualSpeaker[],
  acoustics: ComputedSpeakerAcoustics[],
  correlations: Partial<Record<SpeakerId, number>>
): PhaseAlignmentSuggestion[] {
  const acMap = new Map<SpeakerId, ComputedSpeakerAcoustics>();
  for (const a of acoustics) acMap.set(a.id, a);

  const audible = speakers.filter((s) => acMap.get(s.id)?.isAudible);
  if (audible.length === 0) return [];

  // Reference is the longest natural acoustic propagation time among audible speakers
  let maxPropMs = 0;
  for (const s of audible) {
    const prop = acMap.get(s.id)?.propagationDelayMs ?? 0;
    if (prop > maxPropMs) maxPropMs = prop;
  }

  const suggestions: PhaseAlignmentSuggestion[] = [];
  for (const spk of audible) {
    const ac = acMap.get(spk.id);
    if (!ac) continue;
    const rawAlignMs = clamp(maxPropMs - ac.propagationDelayMs, 0, 45);
    const recommendedDelayMs = Number(rawAlignMs.toFixed(1));
    const deltaDelayMs = Number((recommendedDelayMs - spk.delayMs).toFixed(1));
    const corr = correlations[spk.id] ?? 0.5;
    // Flag polarity flip only for front/LFE when strongly anti-correlated (< -0.35)
    const shouldFlip =
      (spk.group === 'front' || spk.group === 'lfe') && corr < -0.35 ? !spk.phaseInvert : spk.phaseInvert;

    let reason = 'Aligned within tolerance.';
    if (shouldFlip !== spk.phaseInvert) {
      reason = `Strong negative phase correlation (${corr.toFixed(2)}) detected; polarity flip prevents low/mid cancellation.`;
    } else if (Math.abs(deltaDelayMs) >= 0.6) {
      reason = `Adds ${recommendedDelayMs.toFixed(1)} ms to time-align arrival with farthest speaker (${maxPropMs.toFixed(1)} ms).`;
    }

    suggestions.push({
      id: spk.id,
      code: spk.code,
      currentDelayMs: Number(spk.delayMs.toFixed(1)),
      recommendedDelayMs,
      deltaDelayMs,
      currentPhaseInvert: spk.phaseInvert,
      recommendedPhaseInvert: shouldFlip,
      correlation: Number(corr.toFixed(2)),
      reason,
    });
  }
  return suggestions;
}

/**
 * Generates phase-coherent AI Auto Routing matrix across the 9 signal buses,
 * avoiding excessive identical duplication and respecting disabled speakers.
 */
export function computeAIAutoRouting(
  speakers: VirtualSpeaker[],
  focusGroups?: SpeakerGroup[]
): RoutingMatrixState {
  const base = createDefaultRoutingMatrix();
  const hasFocus = Array.isArray(focusGroups) && focusGroups.length > 0;
  const result: RoutingMatrixState = { ...base };

  for (const spk of speakers) {
    if (!spk.power || spk.mute) {
      // Keep matrix clean while leaving user's speaker off
      continue;
    }
    const inFocus = !hasFocus || focusGroups.includes(spk.group);
    const current = { ...(base[spk.id] ?? {}) };
    if (!inFocus) {
      // Attenuate non-focused surround/height buses gently rather than duplicating main L/R
      for (const key of Object.keys(current) as Array<keyof typeof current>) {
        if (typeof current[key] === 'number') {
          current[key] = Number((current[key]! * 0.25).toFixed(2));
        }
      }
    }
    result[spk.id] = current;
  }
  return result;
}

/**
 * Constrained multi-objective parameter optimizer and validator for Gemini Semantic AI proposals.
 * Strictly enforces:
 * - User-disabled speakers remain disabled (never re-enabled automatically).
 * - Locked global parameters & locked/manual speakers are never overwritten.
 * - Creative synthesizers (FM/Additive/Granular) are NEVER auto-enabled by AI.
 * - Multi-objective conflict detection & automatic balancing (e.g., bass masking vocals, excess reverb, clipping risk).
 */
export function validateAndOptimizeSAIProposal(
  objective: string,
  raw: SAIDirectorRawResponse,
  currentSare: SAREState,
  currentDsp: DSPParams,
  saiState: SAIState,
  soundDna: SoundDNAProfile
): ValidatedSAIProposal {
  const conflicts: ConflictNotice[] = [];
  const skipped: string[] = [];
  const summaryLines: string[] = [];

  // Bias nudges from user's locally stored Personal Sound DNA (subtle, bounded)
  const dnaBassBias = clamp(soundDna.bassDepth * 0.14, -1.4, 1.4);
  const dnaPunchBias = clamp(soundDna.bassPunch * 0.12, -1.2, 1.2);
  const dnaVocalBias = clamp(soundDna.vocalPresence * 1.4, -12, 12);
  const dnaWidthBias = clamp(soundDna.spatialWidth * 1.6, -14, 14);
  const dnaReverbBias = clamp(soundDna.acousticRealism * 0.012, -0.1, 0.1);

  // Spatial parameters (with defensive unit normalization)
  const sp = raw.spatial ?? {};
  const normalizedFields: string[] = [];
  const normP = (v: number | undefined, label: string) => {
    const r = normalizePercentParam(v);
    if (r.scaled) normalizedFields.push(label);
    return r.value;
  };
  const normSP = (v: number | undefined, label: string) => {
    const r = normalizeSignedPercentParam(v);
    if (r.scaled) normalizedFields.push(label);
    return r.value;
  };
  const normU = (v: number | undefined, label: string) => {
    const r = normalizeUnitRatioParam(v);
    if (r.scaled) normalizedFields.push(label);
    return r.value;
  };

  let upmixWidth = clamp(normP(sp.upmixWidth, 'upmixWidth') ?? currentSare.upmixWidth + dnaWidthBias, 0, 100);
  let externalization = clamp(normP(sp.externalization, 'externalization') ?? currentSare.externalization, 0, 100);
  let vocalStability = clamp(normP(sp.vocalStability, 'vocalStability') ?? currentSare.vocalStability, 15, 100);
  let reverbMix = saiState.globalLocks.reverb
    ? currentSare.hall.reverbMix
    : clamp((normU(sp.reverbMix, 'reverbMix') ?? currentSare.hall.reverbMix) + dnaReverbBias, 0, 0.62);
  let reverbTimeSec = saiState.globalLocks.reverb
    ? currentSare.hall.reverbTimeSec
    : clamp(sp.reverbTimeSec ?? currentSare.hall.reverbTimeSec, 0.2, 3.8);
  let reflectionStrength = saiState.globalLocks.reverb
    ? currentSare.hall.reflectionStrength
    : clamp(normU(sp.reflectionStrength, 'reflectionStrength') ?? currentSare.hall.reflectionStrength, 0, 0.88);
  const subwooferCrossoverHz = saiState.globalLocks.bass
    ? currentSare.subwooferCrossoverHz
    : clamp(sp.subwooferCrossoverHz ?? currentSare.subwooferCrossoverHz, 55, 140);
  let lfeGainDb = saiState.globalLocks.bass
    ? currentSare.lfeGainDb
    : clamp((sp.lfeGainDb ?? currentSare.lfeGainDb) + dnaBassBias, -9, 6.5);
  let masterTrimDb = saiState.globalLocks.masterHeadroom
    ? currentSare.masterTrimDb
    : clamp(sp.masterTrimDb ?? currentSare.masterTrimDb, -9, 2.5);

  if (saiState.globalLocks.reverb) skipped.push('Room Reverb & Reflections (global lock)');
  if (saiState.globalLocks.bass) skipped.push('Bass & LFE parameters (global lock)');
  if (saiState.globalLocks.masterHeadroom) skipped.push('Master Headroom Trim (global lock)');

  // 3-band adaptive cinema bass
  const bs = raw.bass ?? {};
  let bassSubGainDb = saiState.globalLocks.bass
    ? currentSare.bassSubGainDb
    : clamp((bs.subGainDb ?? currentSare.bassSubGainDb) + dnaBassBias, -6, 7.5);
  let bassImpactGainDb = saiState.globalLocks.bass
    ? currentSare.bassImpactGainDb
    : clamp((bs.impactGainDb ?? currentSare.bassImpactGainDb) + dnaPunchBias, -6, 7.0);
  let bassPunchGainDb = saiState.globalLocks.bass
    ? currentSare.bassPunchGainDb
    : clamp(bs.punchGainDb ?? currentSare.bassPunchGainDb, -6, 5.5);
  let bassHarmonicDrive = saiState.globalLocks.bass
    ? currentSare.bassHarmonicDrive
    : clamp(normP(bs.harmonicDrive, 'bass.harmonicDrive') ?? currentSare.bassHarmonicDrive, 0, 72);

  // Master DSP parameters
  const dp = raw.dsp ?? {};
  let vocalEnhance = saiState.globalLocks.vocals
    ? currentDsp.vocalEnhance
    : clamp((normSP(dp.vocalEnhance, 'dsp.vocalEnhance') ?? currentDsp.vocalEnhance) + dnaVocalBias, -40, 75);
  let clarityAmount = saiState.globalLocks.vocals
    ? currentDsp.clarityAmount
    : clamp(normP(dp.clarityAmount, 'dsp.clarityAmount') ?? currentDsp.clarityAmount, 0, 78);
  let airBoostDb = clamp(dp.airBoostDb ?? currentDsp.airBoostDb, 0, 6.5);
  let exciterDrive = clamp(normP(dp.exciterDrive, 'dsp.exciterDrive') ?? currentDsp.exciterDrive, 0, 65);
  let subHarmonic = saiState.globalLocks.bass
    ? currentDsp.subHarmonic
    : clamp(normP(dp.subHarmonic, 'dsp.subHarmonic') ?? currentDsp.subHarmonic, 0, 65);
  let outputGainDb = saiState.globalLocks.masterHeadroom
    ? currentDsp.outputGainDb
    : clamp(dp.outputGainDb ?? currentDsp.outputGainDb, -4, 3);
  const limiterCeilingDb = saiState.globalLocks.masterHeadroom
    ? currentDsp.limiterCeilingDb
    : clamp(dp.limiterCeilingDb ?? Math.min(currentDsp.limiterCeilingDb, -0.8), -3, -0.5);

  if (saiState.globalLocks.vocals) skipped.push('Vocal Clarity & Presence (global lock)');

  const eq32Deltas: Array<{ index: number; gainDb: number }> = [];

  // --- CONFLICT RESOLUTION RULES ---

  // Rule 1: Deep Bass + Clear Vocals -> prevent upper-bass masking (200–315 Hz)
  const heavyBass = bassSubGainDb + bassImpactGainDb > 7 || lfeGainDb > 3.5;
  const strongVocals = vocalEnhance > 18 || vocalStability >= 70;
  if (heavyBass && strongVocals) {
    if (!saiState.globalLocks.bass && bassPunchGainDb > 2.2) {
      bassPunchGainDb = Number((bassPunchGainDb - 1.6).toFixed(1));
    }
    const cutDb = clamp(dp.eqWarmthCutDb ?? -1.8, -3.5, -0.8);
    // EQ32 indices: 10=200Hz, 11=250Hz, 12=315Hz
    eq32Deltas.push({ index: 10, gainDb: Number((cutDb * 0.8).toFixed(1)) });
    eq32Deltas.push({ index: 11, gainDb: Number(cutDb.toFixed(1)) });
    eq32Deltas.push({ index: 12, gainDb: Number((cutDb * 0.6).toFixed(1)) });
    conflicts.push({
      code: 'BASS_VOCAL_MASKING',
      severity: 'resolved',
      message: `Reduced upper-bass (200–315 Hz by ${cutDb.toFixed(1)} dB) to prevent deep bass from masking vocal clarity.`,
    });
  }

  // Rule 2: High Surround Width + Vocal Anchor -> protect center focus
  if (upmixWidth > 72 && strongVocals && vocalStability < 72) {
    vocalStability = 78;
    conflicts.push({
      code: 'WIDE_STAGE_VOCAL_DRIFT',
      severity: 'resolved',
      message: 'Raised center vocal stability to 78% so wide surround extraction does not smear vocals.',
    });
  }

  // Rule 3: Excess Reverb + Clarity / Fast Transients -> tighten direct-to-reverberant ratio
  if (!saiState.globalLocks.reverb && reverbMix > 0.36 && (clarityAmount > 40 || heavyBass)) {
    reverbMix = 0.34;
    reflectionStrength = Math.min(reflectionStrength, 0.56);
    conflicts.push({
      code: 'REVERB_CLARITY_BALANCE',
      severity: 'resolved',
      message: 'Capped reverb wet mix at 34% so cinema bass and dialogue stay punchy rather than washed out.',
    });
  }

  // Rule 4: Excess Harmonic Distortion Guard
  if (exciterDrive + bassHarmonicDrive > 110) {
    exciterDrive = Math.min(exciterDrive, 50);
    bassHarmonicDrive = Math.min(bassHarmonicDrive, 55);
    conflicts.push({
      code: 'HARMONIC_DISTORTION_GUARD',
      severity: 'guard',
      message: 'Balanced upper harmonic exciter and bass drive to avoid cumulative saturation.',
    });
  }

  // Rule 5: Automatic Output Headroom Guard (prevent limiter pumping)
  const totalBoostEstimate =
    Math.max(0, bassSubGainDb) * 0.35 +
    Math.max(0, bassImpactGainDb) * 0.3 +
    Math.max(0, lfeGainDb) * 0.25 +
    Math.max(0, airBoostDb) * 0.2;
  if (!saiState.globalLocks.masterHeadroom && totalBoostEstimate > 3.2 && masterTrimDb > -1.5) {
    const trim = Number(clamp(-totalBoostEstimate * 0.48, -4.5, -1.0).toFixed(1));
    masterTrimDb = trim;
    outputGainDb = Math.min(outputGainDb, 0.5);
    conflicts.push({
      code: 'HEADROOM_PROTECTION',
      severity: 'guard',
      message: `Applied ${trim.toFixed(1)} dB pre-limiter headroom trim to preserve dynamic range and avoid clipping.`,
    });
  }

  // Rule 6: Single Authoritative Spatial Engine check
  if (currentSare.enabled && currentDsp.spatialEnabled) {
    conflicts.push({
      code: 'SINGLE_SPATIAL_AUTHORITY',
      severity: 'info',
      message: 'Legacy stereo HRTF/Haas/reverb remains bypassed while SARE 2.0 is the authoritative spatial engine.',
    });
  }

  // Validate per-speaker patches (STRICTLY respect disabled, muted, locked, and manual speakers!)
  const validatedSpeakers: SAIDirectorSpeakerPatch[] = [];
  const rawPatches = new Map<SpeakerId, SAIDirectorSpeakerPatch>();
  for (const p of raw.speakerPatches ?? []) {
    if (p && p.id) rawPatches.set(p.id, p);
  }
  const hasFocus = Array.isArray(raw.speakerFocusGroups) && raw.speakerFocusGroups.length > 0;

  for (const spk of currentSare.speakers) {
    const perm = saiState.speakerPermissions[spk.id];
    const patch = rawPatches.get(spk.id);

    // NEVER enable a user-disabled speaker!
    if (!spk.power) {
      if (patch) skipped.push(`${spk.code} (powered OFF by user)`);
      continue;
    }
    if (perm?.locked || perm?.controlMode === 'manual') {
      if (patch) skipped.push(`${spk.code} (${perm.locked ? 'locked' : 'manual mode'})`);
      continue;
    }

    const maxGain = perm?.maxGainDb ?? 4.5;
    let nextGain = patch?.gainDb !== undefined ? clamp(patch.gainDb, -18, maxGain) : undefined;
    let nextMute = patch?.mute;

    if (hasFocus && !raw.speakerFocusGroups!.includes(spk.group) && spk.group !== 'lfe') {
      if (nextGain === undefined) nextGain = clamp(spk.gainDb - 8, -18, maxGain);
    }

    if (
      nextGain !== undefined ||
      patch?.delayMs !== undefined ||
      patch?.crossoverHz !== undefined ||
      patch?.phaseInvert !== undefined ||
      nextMute !== undefined
    ) {
      validatedSpeakers.push({
        id: spk.id,
        ...(nextGain !== undefined ? { gainDb: Number(nextGain.toFixed(1)) } : {}),
        ...(patch?.delayMs !== undefined ? { delayMs: Number(clamp(patch.delayMs, 0, 45).toFixed(1)) } : {}),
        ...(patch?.crossoverHz !== undefined
          ? { crossoverHz: Math.round(clamp(patch.crossoverHz, 45, 180)) }
          : {}),
        ...(patch?.phaseInvert !== undefined ? { phaseInvert: Boolean(patch.phaseInvert) } : {}),
        ...(nextMute !== undefined ? { mute: Boolean(nextMute) } : {}),
      });
    }
  }

  // Validate synthesis module patches (NEVER auto-enable creative synths or touch locked/manual modules)
  const validatedSynths: SAIDirectorSynthPatch[] = [];
  for (const spatch of raw.synthPatches ?? []) {
    const mod = saiState.synthModules.find((m) => m.id === spatch.id);
    if (!mod) continue;
    if (mod.category === 'creative') {
      if (spatch.enabled) {
        skipped.push(`${mod.shortName} (creative synth never auto-enabled)`);
      }
      continue;
    }
    if (mod.locked || mod.controlMode === 'manual') {
      skipped.push(`${mod.shortName} (${mod.locked ? 'locked' : 'manual mode'})`);
      continue;
    }
    const nInt = normP(spatch.intensity, `${mod.shortName}.intensity`);
    const nWet = normP(spatch.dryWet, `${mod.shortName}.dryWet`);
    validatedSynths.push({
      id: mod.id,
      ...(spatch.enabled !== undefined ? { enabled: Boolean(spatch.enabled) } : {}),
      ...(nInt !== undefined ? { intensity: Math.round(clamp(nInt, 0, 75)) } : {}),
      ...(nWet !== undefined ? { dryWet: Math.round(clamp(nWet, 0, 55)) } : {}),
      ...(spatch.outputGainDb !== undefined
        ? { outputGainDb: Number(clamp(spatch.outputGainDb, -10, 3).toFixed(1)) }
        : {}),
    });
  }

  if (normalizedFields.length > 0) {
    conflicts.push({
      code: 'UNIT_NORMALIZATION',
      severity: 'resolved',
      message: `Normalized 0..1 / 0..100 unit scale on: ${normalizedFields.slice(0, 6).join(', ')}.`,
    });
  }

  // Optional auto routing if unlocked
  let routingMatrix: RoutingMatrixState | undefined;
  if (raw.useAutoRouting && !saiState.globalLocks.routing) {
    routingMatrix = computeAIAutoRouting(currentSare.speakers, raw.speakerFocusGroups);
    summaryLines.push('Updated 9×16 audio routing matrix (phase-coherent upmix distribution).');
  } else if (raw.useAutoRouting && saiState.globalLocks.routing) {
    skipped.push('Audio Routing Matrix (global lock)');
  }

  summaryLines.push(
    `Bass: Sub ${bassSubGainDb >= 0 ? '+' : ''}${bassSubGainDb.toFixed(1)} dB, Impact ${bassImpactGainDb >= 0 ? '+' : ''}${bassImpactGainDb.toFixed(1)} dB, LFE ${lfeGainDb >= 0 ? '+' : ''}${lfeGainDb.toFixed(1)} dB`
  );
  summaryLines.push(
    `Spatial: Width ${Math.round(upmixWidth)}%, Ext ${Math.round(externalization)}%, Vocal Anchor ${Math.round(vocalStability)}%, Reverb ${Math.round(reverbMix * 100)}%`
  );
  if (validatedSpeakers.length > 0) {
    summaryLines.push(`Adjusted ${validatedSpeakers.length} permitted virtual speakers.`);
  }
  if (validatedSynths.length > 0) {
    summaryLines.push(`Coordinated ${validatedSynths.length} synthesis enhancement module(s).`);
  }

  return {
    id: `sai-${Date.now().toString(36)}`,
    objective,
    title: raw.title || 'AI Acoustic Configuration',
    summary: raw.summary || 'Validated acoustic configuration tailored to your objective.',
    explanation:
      Array.isArray(raw.explanation) && raw.explanation.length > 0
        ? raw.explanation.slice(0, 6)
        : [raw.summary || 'Balanced speakers, bass management, and spatial ambience within safe headroom limits.'],
    raw,
    conflicts,
    skippedLockedOrDisabled: skipped,
    appliedChangesSummary: summaryLines,
    createdAt: new Date().toISOString(),
    sarePatch: {
      upmixWidth: Math.round(upmixWidth),
      externalization: Math.round(externalization),
      vocalStability: Math.round(vocalStability),
      reverbMix: Number(reverbMix.toFixed(2)),
      reverbTimeSec: Number(reverbTimeSec.toFixed(2)),
      reflectionStrength: Number(reflectionStrength.toFixed(2)),
      subwooferCrossoverHz: Math.round(subwooferCrossoverHz),
      lfeGainDb: Number(lfeGainDb.toFixed(1)),
      masterTrimDb: Number(masterTrimDb.toFixed(1)),
      bassSubGainDb: Number(bassSubGainDb.toFixed(1)),
      bassImpactGainDb: Number(bassImpactGainDb.toFixed(1)),
      bassPunchGainDb: Number(bassPunchGainDb.toFixed(1)),
      bassHarmonicDrive: Math.round(bassHarmonicDrive),
      speakers: validatedSpeakers,
    },
    dspPatch: {
      vocalEnhance: Math.round(vocalEnhance),
      clarityAmount: Math.round(clarityAmount),
      airBoostDb: Number(airBoostDb.toFixed(1)),
      exciterDrive: Math.round(exciterDrive),
      subHarmonic: Math.round(subHarmonic),
      outputGainDb: Number(outputGainDb.toFixed(1)),
      limiterCeilingDb: Number(limiterCeilingDb.toFixed(1)),
      ...(eq32Deltas.length > 0 ? { eq32Deltas } : {}),
    },
    synthPatches: validatedSynths,
    routingMatrix,
  };
}

/**
 * Lightweight deterministic Local Adaptive DSP Layer (~2-4 Hz update).
 * Never calls Gemini or uploads audio. Runs 100% offline.
 * Only adapts parameters marked `ai-auto` and unlocked.
 */
export function computeLocalAdaptiveStep(
  features: LocalAdaptiveFeatures,
  currentSare: SAREState,
  saiState: SAIState
): {
  note: string;
  conflicts: ConflictNotice[];
  speakerGainUpdates: Array<{ id: SpeakerId; gainDb: number }>;
  bassPunchDeltaDb: number;
  synthIntensityUpdates: Array<{ id: SAIState['synthModules'][number]['id']; intensity: number }>;
} {
  const conflicts: ConflictNotice[] = [];
  const speakerGainUpdates: Array<{ id: SpeakerId; gainDb: number }> = [];
  const synthIntensityUpdates: Array<{ id: SAIState['synthModules'][number]['id']; intensity: number }> = [];
  let bassPunchDeltaDb = 0;

  if (features.peakDb < -52) {
    return {
      note: 'Signal below threshold (-52 dBFS) — adaptive targets held steady.',
      conflicts,
      speakerGainUpdates,
      bassPunchDeltaDb,
      synthIntensityUpdates,
    };
  }

  const notes: string[] = [];

  // Masking guard when low-mid energy swamps vocal band
  if (features.maskingIndex > 0.62) {
    conflicts.push({
      code: 'LIVE_MASKING_DETECTED',
      severity: 'resolved',
      message: 'Elevated upper-bass energy detected relative to vocal range; tempering punch to keep vocals clear.',
    });
    if (!saiState.globalLocks.bass) {
      bassPunchDeltaDb = -0.3;
    }
    const fcPerm = saiState.speakerPermissions.FC;
    const fcSpk = currentSare.speakers.find((s) => s.id === 'FC');
    if (fcSpk && fcSpk.power && !fcSpk.mute && !fcPerm.locked && fcPerm.controlMode === 'ai-auto') {
      const next = clamp(fcSpk.gainDb + 0.15, -6, Math.min(3.5, fcPerm.maxGainDb));
      if (Math.abs(next - fcSpk.gainDb) > 0.02) {
        speakerGainUpdates.push({ id: 'FC', gainDb: Number(next.toFixed(2)) });
        notes.push('nudged FC vocal anchor up');
      }
    }
  }

  // Stereo correlation check for surrounds
  if (features.stereoCorrelation < 0.1) {
    conflicts.push({
      code: 'LOW_CORRELATION_WARNING',
      severity: 'guard',
      message: `Low stereo phase correlation (${features.stereoCorrelation.toFixed(2)}); restraining surround ambience.`,
    });
  }

  // Dynamic adaptation for AI-Auto enabled enhancement synth modules
  for (const mod of saiState.synthModules) {
    if (!mod.enabled || mod.category === 'creative' || mod.locked || mod.controlMode !== 'ai-auto') continue;
    let target = mod.intensity;
    if (mod.id === 'transient') {
      // Gentle boost when drums are active, pull back on sustained pads
      target = clamp(22 + features.transientActivity * 38, 12, 60);
    } else if (mod.id === 'subharmonic' || mod.id === 'psychoBass') {
      // Reinforce lean bass, back off when sub-bass is already loud
      target = clamp(42 - features.bassEnergy * 28, 10, 52);
    } else if (mod.id === 'harmonicExciter') {
      // Brighten dull material, avoid harshness on already bright tracks
      target = clamp(32 - features.spectralBalance * 18, 8, 48);
    } else if (mod.id === 'spatialAmbience' || mod.id === 'stereoDecorrelation') {
      // Pull back ambience if stereo correlation drops
      target = features.stereoCorrelation < 0.15 ? Math.max(8, mod.intensity - 4) : clamp(28 + features.stereoCorrelation * 14, 10, 48);
    }
    const smoothed = Math.round(mod.intensity + (target - mod.intensity) * 0.25);
    if (smoothed !== mod.intensity) {
      synthIntensityUpdates.push({ id: mod.id, intensity: smoothed });
      notes.push(`${mod.shortName} -> ${smoothed}%`);
    }
  }

  // Headroom peak guard
  if (features.peakDb > -1.5) {
    conflicts.push({
      code: 'PEAK_HEADROOM_TIGHT',
      severity: 'guard',
      message: `Output approaching ceiling (${features.peakDb.toFixed(1)} dBFS); look-ahead limiter active.`,
    });
  }

  return {
    note:
      notes.length > 0
        ? `Adaptive step: ${notes.slice(0, 3).join(', ')}.`
        : 'Signal balanced — adaptive AI holding steady.',
    conflicts,
    speakerGainUpdates,
    bassPunchDeltaDb,
    synthIntensityUpdates,
  };
}

/**
 * Extracts deterministic local adaptive features from stereo input/output FFT & time data.
 */
export function extractLocalAdaptiveFeatures(
  freqBins: Uint8Array,
  sampleRate: number,
  fftSize: number,
  rmsDb: number,
  peakDb: number,
  correlation: number,
  prevEnergyRef: { value: number }
): LocalAdaptiveFeatures {
  const binHz = sampleRate / Math.max(1, fftSize);
  const bandAvg = (loHz: number, hiHz: number) => {
    const i0 = Math.max(1, Math.floor(loHz / binHz));
    const i1 = Math.min(freqBins.length - 1, Math.ceil(hiHz / binHz));
    if (i1 < i0) return 0;
    let sum = 0;
    for (let i = i0; i <= i1; i++) sum += freqBins[i];
    return sum / ((i1 - i0 + 1) * 255);
  };

  const bassEnergy = bandAvg(24, 140);
  const lowMidEnergy = bandAvg(140, 380);
  const vocalEnergy = bandAvg(400, 3500);
  const highEnergy = bandAvg(3500, 15000);

  const spectralBalance = clamp((highEnergy + vocalEnergy * 0.4) - (bassEnergy + lowMidEnergy * 0.5), -1, 1);
  const totalEnergy = bassEnergy * 0.35 + vocalEnergy * 0.4 + highEnergy * 0.25;
  const flux = Math.max(0, totalEnergy - prevEnergyRef.value);
  prevEnergyRef.value = prevEnergyRef.value * 0.72 + totalEnergy * 0.28;
  const transientActivity = clamp(flux * 6.5, 0, 1);

  const dynamicRangeDb = clamp(peakDb - rmsDb, 0, 36);
  const maskingIndex = clamp(lowMidEnergy / Math.max(0.08, vocalEnergy * 1.15), 0, 1);

  return {
    bassEnergy,
    lowMidEnergy,
    vocalEnergy,
    highEnergy,
    spectralBalance,
    stereoCorrelation: clamp(correlation, -1, 1),
    transientActivity,
    dynamicRangeDb,
    peakDb,
    maskingIndex,
    sampleRate,
  };
}
