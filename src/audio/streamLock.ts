export type StreamLockProfile = 'low-latency' | 'balanced' | 'ultra-smooth' | 'automatic';

export interface StreamLockProfileSpec {
  id: StreamLockProfile;
  label: string;
  shortLabel: string;
  minMs: number;
  targetMs: number;
  maxMs: number;
  description: string;
  avSyncNote: string;
}

export const STREAMLOCK_PROFILES: Record<StreamLockProfile, StreamLockProfileSpec> = {
  'low-latency': {
    id: 'low-latency',
    label: 'Low Latency',
    shortLabel: 'Low (20–40 ms)',
    minMs: 20,
    targetMs: 30,
    maxMs: 40,
    description: 'Tight 20–40 ms jitter window for interactive playback and crisp lip-sync.',
    avSyncNote: 'Minimal A/V offset (~30 ms); best when system audio scheduling is steady.',
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    shortLabel: 'Balanced (40–80 ms)',
    minMs: 40,
    targetMs: 60,
    maxMs: 80,
    description: '40–80 ms adaptive stabilization window for YouTube, streams, and multitasking.',
    avSyncNote: 'Slight ~60 ms audio cushion; prevents browser decode stutter without noticeable lag.',
  },
  'ultra-smooth': {
    id: 'ultra-smooth',
    label: 'Ultra Smooth',
    shortLabel: 'Smooth (80–150 ms)',
    minMs: 80,
    targetMs: 115,
    maxMs: 150,
    description: 'Maximum 80–150 ms anti-stutter cushion for heavy GPU load or unstable streams.',
    avSyncNote: 'Adds ~115 ms buffer delay to absorb bursty video decoding and background CPU spikes.',
  },
  automatic: {
    id: 'automatic',
    label: 'Automatic',
    shortLabel: 'Auto (Adaptive)',
    minMs: 0,
    targetMs: 30,
    maxMs: 150,
    description: 'Zero-overhead pass-through when stable; engages adaptive 30–150 ms jitter buffer on instability.',
    avSyncNote: 'Lowest latency by default; dynamically expands buffer only when jitter or underruns occur.',
  },
};

export type PerformanceTier = 0 | 1 | 2 | 3 | 4;

export interface PerformanceTierState {
  tier: PerformanceTier;
  label: string;
  meterRefreshHz: number;
  visualizerScale: number;
  visualizerFrameSkip: number;
  suspend3DAuditorium: boolean;
  trimHeavyDsp: boolean;
  userNotice: string | null;
  avgFrameDeltaMs: number;
  longFrameCount: number;
}

export type MetricConfidence = 'Measured' | 'Estimated' | 'Unavailable';

export interface DiagnosticDatum<T> {
  value: T;
  confidence: MetricConfidence;
  detail?: string;
}

export interface StreamDiagnosticsSnapshot {
  timestamp: number;
  audioContextState: DiagnosticDatum<AudioContextState | 'uninitialized'>;
  captureStatus: DiagnosticDatum<string>;
  sourceType: DiagnosticDatum<string>;
  contextSampleRate: DiagnosticDatum<number>;
  captureTrackSampleRate: DiagnosticDatum<number | null>;
  sampleRateMismatch: DiagnosticDatum<boolean>;
  streamLockProfile: StreamLockProfile;
  streamLockMode: DiagnosticDatum<'pass-through' | 'buffered'>;
  ringBufferOccupancySamples: DiagnosticDatum<number>;
  ringBufferCapacitySamples: DiagnosticDatum<number>;
  ringBufferOccupancyMs: DiagnosticDatum<number>;
  ringBufferFillPct: DiagnosticDatum<number>;
  underrunCount: DiagnosticDatum<number>;
  overflowCount: DiagnosticDatum<number>;
  workletAvgProcessMs: DiagnosticDatum<number>;
  workletMaxProcessMs: DiagnosticDatum<number>;
  workletBudgetMs: DiagnosticDatum<number>;
  workletHeadroomPct: DiagnosticDatum<number>;
  quantumSizeSamples: DiagnosticDatum<number>;
  estimatedLatencyMs: DiagnosticDatum<number>;
  activeDspModules: DiagnosticDatum<string[]>;
  streamInterruptions: DiagnosticDatum<number>;
  aiLastUpdateStatus: DiagnosticDatum<string>;
  performanceTier: PerformanceTierState;
}

export interface RingBufferPullResult {
  samplesPulled: number;
  underrun: boolean;
}

/**
 * Lock-free-style preallocated stereo circular ring buffer with bounded drift resampling.
 * Zero heap allocations occur inside push(), pull(), or pullResampled().
 */
export class PreallocatedStereoRingBuffer {
  public readonly capacity: number;
  private readonly mask: number;
  private readonly left: Float32Array;
  private readonly right: Float32Array;

  private writeIndex = 0;
  private readIndex = 0;
  private count = 0;

  // Fractional read accumulator for micro drift compensation (+/- 0.5%)
  private fracPhase = 0;

  public underrunCount = 0;
  public overflowCount = 0;
  private lastOutL = 0;
  private lastOutR = 0;
  private primed = false;
  private targetSamples: number;

  constructor(capacityPowerOfTwo = 16384, targetSamples = 1440) {
    // Enforce power-of-2 capacity
    let cap = 1024;
    while (cap < capacityPowerOfTwo) cap <<= 1;
    this.capacity = cap;
    this.mask = cap - 1;
    this.left = new Float32Array(cap);
    this.right = new Float32Array(cap);
    this.targetSamples = Math.max(0, Math.min(cap - 256, targetSamples));
  }

  public setTargetSamples(samples: number): void {
    const clamped = Math.max(0, Math.min(this.capacity - 256, Math.round(samples)));
    this.targetSamples = clamped;
  }

  public getTargetSamples(): number {
    return this.targetSamples;
  }

  public getOccupancySamples(): number {
    return this.count;
  }

  public getOccupancyMs(sampleRate: number): number {
    return sampleRate > 0 ? (this.count / sampleRate) * 1000 : 0;
  }

  public reset(keepStats = false): void {
    this.writeIndex = 0;
    this.readIndex = 0;
    this.count = 0;
    this.fracPhase = 0;
    this.lastOutL = 0;
    this.lastOutR = 0;
    this.primed = false;
    if (!keepStats) {
      this.underrunCount = 0;
      this.overflowCount = 0;
    }
  }

  public push(inL: Float32Array, inR?: Float32Array, length = inL.length): number {
    const len = Math.min(length, inL.length);
    const mask = this.mask;
    const cap = this.capacity;
    let w = this.writeIndex;
    let c = this.count;
    const srcR = inR ?? inL;

    if (c + len > cap) {
      // Advance read pointer cleanly to discard oldest samples rather than overwriting active read cursor
      const drop = c + len - cap;
      this.readIndex = (this.readIndex + drop) & mask;
      c -= drop;
      this.overflowCount += 1;
    }

    for (let i = 0; i < len; i++) {
      this.left[w] = inL[i];
      this.right[w] = srcR[i];
      w = (w + 1) & mask;
    }

    this.writeIndex = w;
    this.count = c + len;
    return len;
  }

  /**
   * Pull exact `length` samples with gentle micro-rate drift compensation when fill diverges
   * from targetSamples, and smooth exponential fade-to-zero on underruns to avoid hard clicks.
   */
  public pull(outL: Float32Array, outR: Float32Array, length = outL.length): RingBufferPullResult {
    const len = Math.min(length, outL.length, outR.length);
    const mask = this.mask;

    // Wait until primed to at least targetSamples (capped safely) before releasing audio
    const primeThreshold = Math.min(this.targetSamples, this.capacity >> 1);
    if (!this.primed) {
      if (this.count < primeThreshold) {
        outL.fill(0, 0, len);
        outR.fill(0, 0, len);
        return { samplesPulled: 0, underrun: false };
      }
      this.primed = true;
    }

    // Compute subtle micro-drift playback rate around 1.0 (+/- 0.4%) when fill differs from target
    let rate = 1.0;
    if (this.targetSamples > 0) {
      const error = this.count - this.targetSamples;
      // Deadband of +/- 128 samples prevents unnecessary resampling on nominal blocks
      if (error > 192) {
        rate = Math.min(1.004, 1.0 + (error - 192) * 0.0000025);
      } else if (error < -192) {
        rate = Math.max(0.996, 1.0 + (error + 192) * 0.0000025);
      }
    }

    // Fast exact 1:1 copy if rate === 1.0 and sufficient buffered samples exist
    if (rate === 1.0 && this.fracPhase === 0 && this.count >= len) {
      let r = this.readIndex;
      for (let i = 0; i < len; i++) {
        const sL = this.left[r];
        const sR = this.right[r];
        outL[i] = sL;
        outR[i] = sR;
        this.lastOutL = sL;
        this.lastOutR = sR;
        r = (r + 1) & mask;
      }
      this.readIndex = r;
      this.count -= len;
      return { samplesPulled: len, underrun: false };
    }

    let pulled = 0;
    let underrun = false;
    let r = this.readIndex;
    let c = this.count;
    let phase = this.fracPhase;

    for (let i = 0; i < len; i++) {
      if (c >= 2) {
        const idx0 = r;
        const idx1 = (r + 1) & mask;
        const f = phase;
        const sL = this.left[idx0] + (this.left[idx1] - this.left[idx0]) * f;
        const sR = this.right[idx0] + (this.right[idx1] - this.right[idx0]) * f;
        outL[i] = sL;
        outR[i] = sR;
        this.lastOutL = sL;
        this.lastOutR = sR;

        phase += rate;
        const advance = phase | 0;
        if (advance > 0) {
          const step = Math.min(advance, c);
          r = (r + step) & mask;
          c -= step;
          phase -= advance;
        }
        pulled += 1;
      } else if (c === 1) {
        const sL = this.left[r];
        const sR = this.right[r];
        outL[i] = sL;
        outR[i] = sR;
        this.lastOutL = sL;
        this.lastOutR = sR;
        r = (r + 1) & mask;
        c = 0;
        phase = 0;
        pulled += 1;
      } else {
        // Soft exponential tail decay to zero prevents harsh click on buffer underrun
        underrun = true;
        this.lastOutL *= 0.94;
        this.lastOutR *= 0.94;
        outL[i] = this.lastOutL;
        outR[i] = this.lastOutR;
      }
    }

    this.readIndex = r;
    this.count = c;
    this.fracPhase = phase;

    if (underrun) {
      this.underrunCount += 1;
      // Re-prime cleanly if buffer completely drained
      if (this.count === 0 && this.targetSamples > 256) {
        this.primed = false;
      }
    }

    return { samplesPulled: pulled, underrun };
  }
}

export interface StreamLockAdaptationInput {
  sampleRate: number;
  sourceKind: 'none' | 'file' | 'stream' | 'capture' | 'demo';
  sampleRateMismatch: boolean;
  recentUnderruns: number;
  recentOverflows: number;
  workletLoadRatio: number; // processMs / budgetMs
  mainThreadJitterMs: number;
}

export interface StreamLockPlan {
  profile: StreamLockProfile;
  targetMs: number;
  targetSamples: number;
  bypassPassThrough: boolean;
  activeMode: 'pass-through' | 'buffered';
}

/**
 * Computes the effective buffer window for the configured StreamLock profile.
 * In `automatic` mode, stays at zero-overhead pass-through when the native audio
 * path is clean and smoothly expands up to 150 ms when jitter, sample-rate mismatch,
 * or underruns occur.
 */
export class StreamLockController {
  private profile: StreamLockProfile = 'automatic';
  private autoTargetMs = 0;
  private cleanTicks = 0;
  private lastUnderruns = 0;
  private lastOverflows = 0;

  public setProfile(profile: StreamLockProfile): void {
    if (this.profile !== profile) {
      this.profile = profile;
      if (profile === 'automatic') {
        this.autoTargetMs = 0;
        this.cleanTicks = 0;
      }
    }
  }

  public getProfile(): StreamLockProfile {
    return this.profile;
  }

  public resetStats(underruns = 0, overflows = 0): void {
    this.lastUnderruns = underruns;
    this.lastOverflows = overflows;
    this.cleanTicks = 0;
    if (this.profile === 'automatic') {
      this.autoTargetMs = 0;
    }
  }

  public evaluate(input: StreamLockAdaptationInput): StreamLockPlan {
    const sr = Math.max(8000, input.sampleRate || 48000);
    const deltaUnderruns = Math.max(0, input.recentUnderruns - this.lastUnderruns);
    const deltaOverflows = Math.max(0, input.recentOverflows - this.lastOverflows);
    this.lastUnderruns = input.recentUnderruns;
    this.lastOverflows = input.recentOverflows;

    if (this.profile === 'low-latency') {
      const targetMs =
        deltaUnderruns > 0 || input.mainThreadJitterMs > 28 ? 40 : 30;
      return {
        profile: this.profile,
        targetMs,
        targetSamples: Math.round((targetMs / 1000) * sr),
        bypassPassThrough: false,
        activeMode: 'buffered',
      };
    }

    if (this.profile === 'balanced') {
      const targetMs =
        deltaUnderruns > 0 || input.mainThreadJitterMs > 30 ? 80 : 60;
      return {
        profile: this.profile,
        targetMs,
        targetSamples: Math.round((targetMs / 1000) * sr),
        bypassPassThrough: false,
        activeMode: 'buffered',
      };
    }

    if (this.profile === 'ultra-smooth') {
      const targetMs =
        deltaUnderruns > 0 || input.mainThreadJitterMs > 35 ? 150 : 115;
      return {
        profile: this.profile,
        targetMs,
        targetSamples: Math.round((targetMs / 1000) * sr),
        bypassPassThrough: false,
        activeMode: 'buffered',
      };
    }

    // Automatic profile:
    // Capture / direct streams with mismatch or instability escalate cleanly; smooth local paths remain pass-through.
    const isExternalStream = input.sourceKind === 'capture' || input.sourceKind === 'stream';
    const hasStress =
      deltaUnderruns > 0 ||
      deltaOverflows > 0 ||
      input.workletLoadRatio > 0.72 ||
      input.mainThreadJitterMs > 32 ||
      input.sampleRateMismatch;

    if (hasStress) {
      this.cleanTicks = 0;
      const stepUp = deltaUnderruns > 0 ? 35 : 20;
      const floor = isExternalStream ? 45 : 30;
      this.autoTargetMs = Math.min(150, Math.max(floor, this.autoTargetMs + stepUp));
    } else if (isExternalStream && this.autoTargetMs === 0) {
      // Gentle protective baseline (35ms) when browser/stream capture starts so first decode burst never clicks
      this.autoTargetMs = 35;
    } else {
      this.cleanTicks += 1;
      // Gradually step back down after sustained clean windows (~6s+ of clean intervals)
      if (this.cleanTicks >= 12 && this.autoTargetMs > 0) {
        const floor = isExternalStream ? 30 : 0;
        this.autoTargetMs = Math.max(floor, this.autoTargetMs - 15);
        this.cleanTicks = 6;
      }
    }

    const bypassPassThrough = this.autoTargetMs <= 0;
    return {
      profile: 'automatic',
      targetMs: this.autoTargetMs,
      targetSamples: Math.round((this.autoTargetMs / 1000) * sr),
      bypassPassThrough,
      activeMode: bypassPassThrough ? 'pass-through' : 'buffered',
    };
  }
}

const TIER_CONFIGS: Record<PerformanceTier, Omit<PerformanceTierState, 'avgFrameDeltaMs' | 'longFrameCount'>> = {
  0: {
    tier: 0,
    label: 'Full Fidelity',
    meterRefreshHz: 18,
    visualizerScale: 1,
    visualizerFrameSkip: 1,
    suspend3DAuditorium: false,
    trimHeavyDsp: false,
    userNotice: null,
  },
  1: {
    tier: 1,
    label: 'Throttled Meters',
    meterRefreshHz: 10,
    visualizerScale: 1,
    visualizerFrameSkip: 1,
    suspend3DAuditorium: false,
    trimHeavyDsp: false,
    userNotice: 'StreamLock eased UI meter & waveform refresh rate to prioritize uninterrupted audio.',
  },
  2: {
    tier: 2,
    label: 'Reduced Visuals',
    meterRefreshHz: 8,
    visualizerScale: 0.7,
    visualizerFrameSkip: 2,
    suspend3DAuditorium: false,
    trimHeavyDsp: false,
    userNotice: 'StreamLock lowered visualizer resolution & frame rate to protect real-time audio.',
  },
  3: {
    tier: 3,
    label: '3D Suspended',
    meterRefreshHz: 6,
    visualizerScale: 0.6,
    visualizerFrameSkip: 3,
    suspend3DAuditorium: true,
    trimHeavyDsp: false,
    userNotice: 'StreamLock paused 3D cinema auditorium rendering under heavy CPU/GPU load so audio stays smooth.',
  },
  4: {
    tier: 4,
    label: 'Audio-First DSP Trim',
    meterRefreshHz: 5,
    visualizerScale: 0.5,
    visualizerFrameSkip: 3,
    suspend3DAuditorium: true,
    trimHeavyDsp: true,
    userNotice: 'StreamLock trimmed background DSP oversampling & suspended heavy visuals to prevent audio dropouts.',
  },
};

/**
 * Audio-First Performance Scheduler tuned for laptop integrated GPUs (e.g. Ryzen 7 5800HS + Radeon).
 * Escalates through Tiers 0 -> 1 -> 2 -> 3 -> 4 strictly in order when frame stalls or audio headroom drops,
 * and recovers gently after sustained clean operation.
 */
export class AudioFirstPerformanceController {
  private tier: PerformanceTier = 0;
  private avgFrameDeltaMs = 16.67;
  private longFrameCount = 0;
  private stressScore = 0;
  private cleanIntervals = 0;

  public getState(): PerformanceTierState {
    const base = TIER_CONFIGS[this.tier];
    return {
      ...base,
      avgFrameDeltaMs: Number(this.avgFrameDeltaMs.toFixed(2)),
      longFrameCount: this.longFrameCount,
    };
  }

  public getTier(): PerformanceTier {
    return this.tier;
  }

  public reset(): void {
    this.tier = 0;
    this.avgFrameDeltaMs = 16.67;
    this.longFrameCount = 0;
    this.stressScore = 0;
    this.cleanIntervals = 0;
  }

  /**
   * Feed measured frame delta (ms) and audio stress signal (worklet headroom / underruns).
   * Returns updated tier state when changed or polled.
   */
  public recordSample(frameDeltaMs: number, audioWorkletLoadRatio: number, newUnderrunDelta: number): PerformanceTierState {
    // Ignore huge tab-hidden deltas (> 500 ms) as browser backgrounding rather than rendering thrash
    if (frameDeltaMs > 0 && frameDeltaMs < 500) {
      this.avgFrameDeltaMs = this.avgFrameDeltaMs * 0.85 + frameDeltaMs * 0.15;
    }

    const isLongFrame = frameDeltaMs > 42 && frameDeltaMs < 500;
    if (isLongFrame) {
      this.longFrameCount += 1;
    }

    const severeAudioStress = newUnderrunDelta > 0 || audioWorkletLoadRatio > 0.78;
    const mildVisualStress = isLongFrame || this.avgFrameDeltaMs > 30 || audioWorkletLoadRatio > 0.62;

    if (severeAudioStress) {
      this.stressScore = Math.min(20, this.stressScore + 5);
      this.cleanIntervals = 0;
    } else if (mildVisualStress) {
      this.stressScore = Math.min(20, this.stressScore + 2);
      this.cleanIntervals = 0;
    } else {
      this.stressScore = Math.max(0, this.stressScore - 1);
      this.cleanIntervals += 1;
    }

    // Escalate one tier at a time cleanly so audio stays uninterrupted
    if (this.stressScore >= 6 && this.tier < 4) {
      this.tier = (this.tier + 1) as PerformanceTier;
      this.stressScore = 2;
      this.cleanIntervals = 0;
    } else if (this.cleanIntervals >= 28 && this.tier > 0) {
      this.tier = (this.tier - 1) as PerformanceTier;
      this.cleanIntervals = 0;
    }

    return this.getState();
  }
}
