import {
  ComputedSpeakerAcoustics,
  HallConfig,
  QualityMode,
  SAREState,
  SpeakerId,
  SPEED_OF_SOUND_MPS,
  Vec3,
  VirtualSpeaker,
} from '../types/sare';
import {
  computeSpeakerAcoustics,
  createDefaultChannelEqBands,
  createInitialSAREState,
  generate63Seats,
  hasChannelPrecisionFx,
  SPEAKER_ORDER,
  WALL_MATERIALS,
} from '../data/sarePresets';
import {
  RoutingMatrixState,
  SignalBusId,
  SpeakerDetailedTelemetry,
} from '../types/sai';
import {
  computeOscillatorPeriod,
  computeSingleBinPhaseDeg,
  computeTimeDomainCorrelation,
  estimateSpectrumHarmonics,
  wrapPhaseDeg,
} from './saiOptimizer';

export interface SpeakerLiveMeter {
  id: SpeakerId;
  rms: number; // 0..1 normalized visual energy
  db: number; // -80..0 dBFS
  bass: number; // 0..1 low-band energy (cone excursion)
  mid: number; // 0..1 mid-band energy
  high: number; // 0..1 high-band energy
  dominantBand: 'bass' | 'mid' | 'high';
  isAudible: boolean;
}

interface ChannelFXNodes {
  hpf: BiquadFilterNode;
  lpf: BiquadFilterNode;
  eq: [BiquadFilterNode, BiquadFilterNode, BiquadFilterNode, BiquadFilterNode];
  comp: DynamicsCompressorNode;
  satPreGain: GainNode;
  satShaper: WaveShaperNode;
  satMakeup: GainNode;
  connected: boolean;
  lastSatDrive: number;
}

interface SpeakerChannelNodes {
  id: SpeakerId;
  feedGain: GainNode;
  inputTrimGain: GainNode;
  // Cascaded 2nd-order Butterworth pair -> 4th-order Linkwitz-Riley (24 dB/oct) complementary crossover
  crossover1: BiquadFilterNode;
  crossover2: BiquadFilterNode;
  fx: ChannelFXNodes | null;
  channelGain: GainNode;
  delay: DelayNode;
  absorption: BiquadFilterNode;
  analyser: AnalyserNode | null; // null in OfflineAudioContext to avoid wasted overhead
  panner: PannerNode | null; // null for omnidirectional LFE subwoofer
  lfeOut: GainNode | null;
  reverbSend: GainNode;
}

function dbToLin(db: number): number {
  return Math.pow(10, db / 20);
}

const CHANNEL_SAT_CURVE_CACHE = new Map<number, Float32Array<ArrayBuffer>>();
const WARM_BASS_CURVE_CACHE = new Map<number, Float32Array<ArrayBuffer>>();

/**
 * Soft asymmetric console-style saturation curve for optional per-channel drive (cached by integer %).
 */
function makeChannelSaturationCurve(drivePct: number): Float32Array<ArrayBuffer> {
  const key = Math.max(1, Math.min(100, Math.round(drivePct)));
  const cached = CHANNEL_SAT_CURVE_CACHE.get(key);
  if (cached) return cached;
  const n = 512;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  const d = key / 100;
  const k = 1 + d * 4.5;
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * k) / norm + d * 0.03 * (x * x - 0.25) * Math.exp(-x * x * 1.5);
  }
  CHANNEL_SAT_CURVE_CACHE.set(key, curve);
  return curve;
}

/**
 * Generates a gentle asymmetric warm even/odd harmonic curve for low-frequency bass excitation (cached).
 * Applied strictly inside a 35–165 Hz band-limited path so vocal clarity (300 Hz–4 kHz) is never muddied.
 */
function makeWarmBassCurve(driveNorm: number): Float32Array<ArrayBuffer> {
  const key = Math.max(0, Math.min(100, Math.round(driveNorm * 100)));
  const cached = WARM_BASS_CURVE_CACHE.get(key);
  if (cached) return cached;
  const d = key / 100;
  const n = 512;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  const k = 0.8 + d * 3.8;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    // Soft tanh warmth + tiny 2nd-harmonic bias centered at 0
    curve[i] = Math.tanh(x * k) / Math.tanh(k) + d * 0.045 * (x * x - 0.33) * Math.exp(-x * x);
  }
  WARM_BASS_CURVE_CACHE.set(key, curve);
  return curve;
}

/**
 * Generates a synthetic stereo room impulse response matching the auditorium's
 * approximate RT60, wall material frequency damping, and absorption coefficient.
 * Tighter early-energy decay preserves cinema immediacy and prevents washed-out sound.
 */
export function buildCinemaImpulseResponse(
  ctx: BaseAudioContext,
  hall: HallConfig,
  quality: QualityMode
): AudioBuffer {
  const sr = ctx.sampleRate;
  const maxDur = quality === 'performance' ? 1.5 : quality === 'studio' ? 2.8 : 4.2;
  const duration = Math.max(0.2, Math.min(maxDur, hall.reverbTimeSec * 0.98));
  const length = Math.max(512, Math.floor(sr * duration));
  const buf = ctx.createBuffer(2, length, sr);
  const mat = WALL_MATERIALS[hall.wallMaterial] || WALL_MATERIALS['velvet-acoustic'];

  const decayLow = Math.max(0.14, hall.reverbTimeSec * (1.02 - mat.alphaLow * 0.32));
  const decayHigh = Math.max(0.08, hall.reverbTimeSec * (0.76 - mat.alphaHigh * 0.48));
  const tauLow = decayLow / 6.9;
  const tauHigh = decayHigh / 6.9;
  const lpAlpha = Math.max(0.06, Math.min(0.88, (mat.dampingCutoffHz / (sr * 0.5)) * 1.45));

  let seed = 2026 + Math.round(hall.widthM * 17 + hall.lengthM * 31 + hall.heightM * 13);
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    let lpState = 0;
    // Physical pre-delay gap lets direct screen transients punch clearly before hall tail blooms
    const preDelaySamp = Math.floor(
      Math.max(0.014, Math.min(0.062, ((hall.widthM + hall.lengthM) * 0.22) / SPEED_OF_SOUND_MPS)) * sr
    );

    // Sparse early diffusion cluster
    const spikeCount = hall.wallMaterial === 'open-air' ? 4 : 12;
    for (let s = 0; s < spikeCount; s++) {
      const tSec = 0.012 + (s / spikeCount) * Math.min(0.072, duration * 0.2);
      const idx = Math.floor(tSec * sr) + (ch === 1 ? (s % 3) * 23 : 0);
      if (idx < length) {
        const amp = (1 - hall.absorption * 0.68) * Math.pow(0.8, s) * (s % 2 === 0 ? 1 : -1) * 0.38;
        out[idx] += amp;
      }
    }

    for (let i = preDelaySamp; i < length; i++) {
      const t = (i - preDelaySamp) / sr;
      const white = rand();
      lpState += (white - lpState) * lpAlpha;
      const envLow = Math.exp(-t / tauLow);
      const envHigh = Math.exp(-t / tauHigh);
      const densityRamp = Math.min(1, t / 0.038);
      const sample = (lpState * envLow * 0.76 + (white - lpState) * envHigh * 0.24) * densityRamp;
      out[i] += sample * 0.19;
    }
  }

  let peak = 0.001;
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i += 4) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
  }
  const scale = Math.min(1.0, 0.38 / peak);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i++) data[i] *= scale;
  }

  return buf;
}

/**
 * Computes 4 meaningful first-order image-source early reflection paths
 * from the front-stage acoustic centroid -> (Left, Right, Rear, Ceiling) -> listenerEar at 343 m/s.
 */
export function computeImageSourceReflections(
  ear: Vec3,
  hall: HallConfig
): Array<{ delaySec: number; gain: number; pan: number }> {
  const src: Vec3 = { x: 0, y: Math.min(hall.heightM * 0.45, 3.2), z: 0.9 };
  const directDist = Math.max(1.0, Math.hypot(src.x - ear.x, src.y - ear.y, src.z - ear.z));
  const hw = hall.widthM * 0.5;

  const images: Array<{ pos: Vec3; panBias: number; weight: number }> = [
    // Left wall image
    { pos: { x: -hall.widthM - src.x, y: src.y, z: src.z }, panBias: -0.82, weight: 0.95 },
    // Right wall image
    { pos: { x: hall.widthM - src.x, y: src.y, z: src.z }, panBias: 0.82, weight: 0.95 },
    // Rear wall image
    { pos: { x: src.x, y: src.y, z: 2 * hall.lengthM - src.z }, panBias: -0.18, weight: 0.62 },
    // Ceiling image
    { pos: { x: src.x, y: 2 * hall.heightM - src.y, z: src.z }, panBias: 0.18, weight: 0.72 },
  ];

  return images.map((img) => {
    const imgDist = Math.hypot(img.pos.x - ear.x, img.pos.y - ear.y, img.pos.z - ear.z);
    // Relative extra propagation time beyond the direct wavefront
    const deltaDist = Math.max(1.4, imgDist - directDist);
    const delaySec = Math.max(0.004, Math.min(0.24, deltaDist / SPEED_OF_SOUND_MPS));
    const distAtten = Math.min(1, directDist / Math.max(directDist, imgDist));
    const dx = img.pos.x - ear.x;
    const dz = Math.max(0.5, Math.abs(img.pos.z - ear.z));
    const azPan = Math.max(-0.92, Math.min(0.92, (dx / Math.hypot(dx, dz)) * 0.9 + img.panBias * 0.15));
    // Subtle proximity weighting when listener sits near left/right wall
    const wallProx = img.panBias < -0.5 ? (hw - ear.x) / hall.widthM : img.panBias > 0.5 ? (hw + ear.x) / hall.widthM : 0.5;
    return {
      delaySec,
      gain: distAtten * img.weight * (0.72 + (1 - wallProx) * 0.28),
      pan: azPan,
    };
  });
}

/**
 * SONORA HyperAcoustic 2.0 — Authoritative 16-Speaker Virtual Acoustic Engine
 * Supports both real-time AudioContext and OfflineAudioContext for faithful WAV export.
 *
 * NOTE: Stereo sources are decomposed via phase- & frequency-aware mid-side steering
 * (approximate stereo upmixing, not native discrete multichannel audio).
 */
export class SAREAcousticEngine {
  private ctx: BaseAudioContext;
  private isOffline: boolean;
  public readonly input: GainNode;
  public readonly output: GainNode;
  public readonly harmonicsInput: GainNode;
  public readonly ambienceInput: GainNode;
  public readonly oscInput: GainNode;
  private inputGate: GainNode;
  private inputAnalyser: AnalyserNode | null = null;
  private inputWaveBuf = new Float32Array(256);

  // Mid-Side core decomposition
  private splitter: ChannelSplitterNode;
  private busMid: GainNode;
  private busSide: GainNode;

  // Distinct frequency- & phase-steered speaker buses (no naive identical duplication across surrounds!)
  private busFL: GainNode;
  private busFR: GainNode;
  private busFC: GainNode;
  private flCenterSub: GainNode;
  private frCenterSub: GainNode;
  private fcPresence: BiquadFilterNode;

  // Front-Side (SL1/SR1): upper-mid stereo spread & transient lead
  private busSL1: GainNode;
  private busSR1: GainNode;
  // Mid-Side (SL2/SR2): pure ambient side with gentle allpass phase shift
  private busSL2: GainNode;
  private busSR2: GainNode;
  // Rear-Side (SL3/SR3): warmer diffused surround
  private busSL3: GainNode;
  private busSR3: GainNode;
  // Rear (RL/RR): diffuse hall envelope with vocal-band notch so dialogue stays on screen
  private busRL: GainNode;
  private busRR: GainNode;
  // Overhead Front (OH_FL/OH_FR) & Rear (OH_RL/OH_RR): distinct height bands
  private busOhFL: GainNode;
  private busOhFR: GainNode;
  private busOhRL: GainNode;
  private busOhRR: GainNode;

  // Dedicated 3-Band Adaptive Cinema Bass Processor (20-45 / 45-80 / 80-150 Hz + warm harmonic drive)
  private busLfe: GainNode;
  private bassSubGain: GainNode; // 20–45 Hz
  private bassImpactGain: GainNode; // 45–80 Hz
  private bassPunchGain: GainNode; // 80–150 Hz
  private bassPunchPeakFL: BiquadFilterNode; // 80–150 Hz punch above LFE crossover on FL
  private bassPunchPeakFR: BiquadFilterNode; // 80–150 Hz punch above LFE crossover on FR
  private bassHarmonicShaper: WaveShaperNode;
  private bassHarmonicGain: GainNode;
  private lastHarmonicDrive = -1;
  private customBrirConnected = false;

  // 16 independent speaker DSP chains
  private channels = new Map<SpeakerId, SpeakerChannelNodes>();

  // Post-speaker sum, image-source early reflections, axial resonance, shared convolution reverb
  private directSum: GainNode;
  private wetSendBus: GainNode;
  private erDelays: DelayNode[] = [];
  private erTapGains: GainNode[] = [];
  private erPans: StereoPannerNode[] = [];
  private erFilters: BiquadFilterNode[] = [];
  private erMasterGain: GainNode;

  private modalW: BiquadFilterNode;
  private modalL: BiquadFilterNode;
  private modalH: BiquadFilterNode;

  private convolver: ConvolverNode;
  private reverbWetGain: GainNode;
  private convolverConnected = true;
  private irCache = new Map<string, AudioBuffer>();
  private activeIrKey = '';

  // Optional user-loaded measured BRIR / HRTF stereo convolution slot
  private customBrirConvolver: ConvolverNode;
  private customBrirDry: GainNode;
  private customBrirWet: GainNode;
  private hasCustomBrir = false;

  // Reusable zero-GC buffers for reading 16 speaker analysers
  private timeBuf = new Float32Array(256);
  private freqBuf = new Uint8Array(128);
  private detailedWaveBufs = new Map<SpeakerId, Float32Array<ArrayBuffer>>();
  private detailedSpecBufs = new Map<SpeakerId, Uint8Array<ArrayBuffer>>();

  // Dynamic 9x16 audio routing matrix (lazy-connected when user/AI edits matrix)
  private matrixNodes = new Map<SpeakerId, Partial<Record<SignalBusId, GainNode>>>();
  private matrixInitialized = false;
  private matrixDirectMode = true; // true = default steered buses; false = custom 9x16 matrix gains
  private oscGates = new Map<SpeakerId, GainNode>();
  private busLeftDirect!: GainNode;
  private busRightDirect!: GainNode;
  private busReflectionsTap!: GainNode;

  private state: SAREState = createInitialSAREState();
  private latestAcoustics: ComputedSpeakerAcoustics[] = [];
  private listenerEar: Vec3 = { x: 0, y: 2.08, z: 10.5 };
  private active = true;
  private lowOverheadMode = false;
  private reverbDisconnectTimer: number | null = null;

  constructor(ctx: BaseAudioContext, initialState?: SAREState, options?: { offline?: boolean }) {
    this.ctx = ctx;
    this.isOffline = Boolean(options?.offline);
    this.input = ctx.createGain();
    this.inputGate = ctx.createGain();
    this.inputGate.gain.value = 1;
    this.output = ctx.createGain();
    this.harmonicsInput = ctx.createGain();
    this.harmonicsInput.gain.value = 1;
    this.ambienceInput = ctx.createGain();
    this.ambienceInput.gain.value = 1;
    this.oscInput = ctx.createGain();
    this.oscInput.gain.value = 1;

    this.input.connect(this.inputGate);
    if (!this.isOffline) {
      this.inputAnalyser = ctx.createAnalyser();
      this.inputAnalyser.fftSize = 256;
      this.inputAnalyser.smoothingTimeConstant = 0.72;
      this.inputGate.connect(this.inputAnalyser);
    }

    // 1. Mid-Side Phase-Aware Core
    this.splitter = ctx.createChannelSplitter(2);
    this.inputGate.connect(this.splitter);

    // Direct L/R taps & reflections tap for the 9-bus Intelligent Audio Routing Matrix
    this.busLeftDirect = ctx.createGain();
    this.busRightDirect = ctx.createGain();
    this.busReflectionsTap = ctx.createGain();
    this.busReflectionsTap.gain.value = 0.55;
    this.splitter.connect(this.busLeftDirect, 0);
    this.splitter.connect(this.busRightDirect, 1);

    this.busMid = ctx.createGain();
    const mL = ctx.createGain();
    const mR = ctx.createGain();
    mL.gain.value = 0.5;
    mR.gain.value = 0.5;
    this.splitter.connect(mL, 0);
    this.splitter.connect(mR, 1);
    mL.connect(this.busMid);
    mR.connect(this.busMid);

    this.busSide = ctx.createGain();
    const sL = ctx.createGain();
    const sR = ctx.createGain();
    sL.gain.value = 0.5;
    sR.gain.value = -0.5;
    this.splitter.connect(sL, 0);
    this.splitter.connect(sR, 1);
    sL.connect(this.busSide);
    sR.connect(this.busSide);

    // 2. Stable Front Screen Array (FL, FC, FR) — vocals stay anchored & un-smeared
    // Includes 112 Hz musical punch peaking filter so 80–150 Hz punch is NOT stripped by LFE's 80 Hz LR4 lowpass!
    this.busFL = ctx.createGain();
    this.busFR = ctx.createGain();
    const flPre = ctx.createGain();
    const frPre = ctx.createGain();
    this.bassPunchPeakFL = ctx.createBiquadFilter();
    this.bassPunchPeakFL.type = 'peaking';
    this.bassPunchPeakFL.frequency.value = 112;
    this.bassPunchPeakFL.Q.value = 0.85;
    this.bassPunchPeakFL.gain.value = 0;
    this.bassPunchPeakFR = ctx.createBiquadFilter();
    this.bassPunchPeakFR.type = 'peaking';
    this.bassPunchPeakFR.frequency.value = 112;
    this.bassPunchPeakFR.Q.value = 0.85;
    this.bassPunchPeakFR.gain.value = 0;

    this.flCenterSub = ctx.createGain();
    this.frCenterSub = ctx.createGain();
    this.flCenterSub.gain.value = -0.22; // gentle center subtraction keeps FL/FR wide without doubling FC
    this.frCenterSub.gain.value = -0.22;
    this.splitter.connect(flPre, 0);
    this.splitter.connect(frPre, 1);
    this.busMid.connect(this.flCenterSub);
    this.busMid.connect(this.frCenterSub);
    this.flCenterSub.connect(flPre);
    this.frCenterSub.connect(frPre);
    flPre.connect(this.bassPunchPeakFL);
    frPre.connect(this.bassPunchPeakFR);
    this.bassPunchPeakFL.connect(this.busFL);
    this.bassPunchPeakFR.connect(this.busFR);

    this.busFC = ctx.createGain();
    this.fcPresence = ctx.createBiquadFilter();
    this.fcPresence.type = 'peaking';
    this.fcPresence.frequency.value = 2650;
    this.fcPresence.Q.value = 1.05;
    this.fcPresence.gain.value = 1.4;
    const fcHp = ctx.createBiquadFilter();
    fcHp.type = 'highpass';
    fcHp.frequency.value = 110;
    fcHp.Q.value = 0.65;
    this.busMid.connect(fcHp);
    fcHp.connect(this.fcPresence);
    this.fcPresence.connect(this.busFC);

    // Helper for inverted side signal (-S = 0.5*(R-L))
    const sideInv = ctx.createGain();
    sideInv.gain.value = -1;
    this.busSide.connect(sideInv);

    // 3. Distinct Frequency- & Phase-Steered Surround Decomposition
    // SL1 / SR1 (Front-Side): stereo difference biased slightly toward L/R transient edge (220Hz - 10.5kHz)
    this.busSL1 = ctx.createGain();
    this.busSR1 = ctx.createGain();
    const sl1Hp = ctx.createBiquadFilter();
    sl1Hp.type = 'highpass';
    sl1Hp.frequency.value = 220;
    const sl1Lp = ctx.createBiquadFilter();
    sl1Lp.type = 'lowpass';
    sl1Lp.frequency.value = 10500;
    const sl1L = ctx.createGain();
    sl1L.gain.value = 0.72;
    const sl1R = ctx.createGain();
    sl1R.gain.value = -0.56;
    this.splitter.connect(sl1L, 0);
    this.splitter.connect(sl1R, 1);
    sl1L.connect(sl1Hp);
    sl1R.connect(sl1Hp);
    sl1Hp.connect(sl1Lp);
    sl1Lp.connect(this.busSL1);

    const sr1Hp = ctx.createBiquadFilter();
    sr1Hp.type = 'highpass';
    sr1Hp.frequency.value = 220;
    const sr1Lp = ctx.createBiquadFilter();
    sr1Lp.type = 'lowpass';
    sr1Lp.frequency.value = 10500;
    const sr1Delay = ctx.createDelay(0.03);
    sr1Delay.delayTime.value = 0.0022; // gentle non-hollow decorrelation
    const sr1R = ctx.createGain();
    sr1R.gain.value = 0.72;
    const sr1L = ctx.createGain();
    sr1L.gain.value = -0.56;
    this.splitter.connect(sr1R, 1);
    this.splitter.connect(sr1L, 0);
    sr1R.connect(sr1Hp);
    sr1L.connect(sr1Hp);
    sr1Hp.connect(sr1Lp);
    sr1Lp.connect(sr1Delay);
    sr1Delay.connect(this.busSR1);

    // SL2 / SR2 (Mid-Side): pure ambient side (180Hz - 8.2kHz) with opposite allpass phase rotation
    this.busSL2 = ctx.createGain();
    this.busSR2 = ctx.createGain();
    const sl2Bp = ctx.createBiquadFilter();
    sl2Bp.type = 'bandpass';
    sl2Bp.frequency.value = 1400;
    sl2Bp.Q.value = 0.36;
    const sl2Ap = ctx.createBiquadFilter();
    sl2Ap.type = 'allpass';
    sl2Ap.frequency.value = 920;
    sl2Ap.Q.value = 0.8;
    const sl2Del = ctx.createDelay(0.03);
    sl2Del.delayTime.value = 0.0036;
    this.busSide.connect(sl2Bp);
    sl2Bp.connect(sl2Ap);
    sl2Ap.connect(sl2Del);
    sl2Del.connect(this.busSL2);

    const sr2Bp = ctx.createBiquadFilter();
    sr2Bp.type = 'bandpass';
    sr2Bp.frequency.value = 1480;
    sr2Bp.Q.value = 0.36;
    const sr2Ap = ctx.createBiquadFilter();
    sr2Ap.type = 'allpass';
    sr2Ap.frequency.value = 1320;
    sr2Ap.Q.value = 0.8;
    const sr2Del = ctx.createDelay(0.03);
    sr2Del.delayTime.value = 0.0049;
    sideInv.connect(sr2Bp);
    sr2Bp.connect(sr2Ap);
    sr2Ap.connect(sr2Del);
    sr2Del.connect(this.busSR2);

    // SL3 / SR3 (Rear-Side): warmer diffused surround (240Hz - 6.2kHz)
    this.busSL3 = ctx.createGain();
    this.busSR3 = ctx.createGain();
    const sl3Lp = ctx.createBiquadFilter();
    sl3Lp.type = 'lowpass';
    sl3Lp.frequency.value = 6200;
    const sl3Del = ctx.createDelay(0.04);
    sl3Del.delayTime.value = 0.0058;
    const sl3Ap = ctx.createBiquadFilter();
    sl3Ap.type = 'allpass';
    sl3Ap.frequency.value = 640;
    this.busSide.connect(sl3Lp);
    sl3Lp.connect(sl3Ap);
    sl3Ap.connect(sl3Del);
    sl3Del.connect(this.busSL3);

    const sr3Lp = ctx.createBiquadFilter();
    sr3Lp.type = 'lowpass';
    sr3Lp.frequency.value = 6200;
    const sr3Del = ctx.createDelay(0.04);
    sr3Del.delayTime.value = 0.0074;
    const sr3Ap = ctx.createBiquadFilter();
    sr3Ap.type = 'allpass';
    sr3Ap.frequency.value = 820;
    sideInv.connect(sr3Lp);
    sr3Lp.connect(sr3Ap);
    sr3Ap.connect(sr3Del);
    sr3Del.connect(this.busSR3);

    // RL / RR (Rear): diffuse rear ambient with vocal-band dip (-2.8 dB @ 1.9 kHz)
    this.busRL = ctx.createGain();
    this.busRR = ctx.createGain();
    const buildRearBranch = (src: AudioNode, delaySec: number, apFreq: number, dest: GainNode) => {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 5000;
      const vDip = ctx.createBiquadFilter();
      vDip.type = 'peaking';
      vDip.frequency.value = 1900;
      vDip.Q.value = 0.9;
      vDip.gain.value = -2.8;
      const ap = ctx.createBiquadFilter();
      ap.type = 'allpass';
      ap.frequency.value = apFreq;
      const del = ctx.createDelay(0.04);
      del.delayTime.value = delaySec;
      src.connect(lp);
      lp.connect(vDip);
      vDip.connect(ap);
      ap.connect(del);
      del.connect(dest);
    };
    buildRearBranch(this.busSide, 0.0085, 510, this.busRL);
    buildRearBranch(sideInv, 0.0108, 730, this.busRR);

    // Overhead Front (OH_FL / OH_FR: upper harmonic air >= 440 Hz)
    // Overhead Rear  (OH_RL / OH_RR: canopy ambience >= 620 Hz, gently rotated)
    this.busOhFL = ctx.createGain();
    this.busOhFR = ctx.createGain();
    this.busOhRL = ctx.createGain();
    this.busOhRR = ctx.createGain();
    const buildOhBranch = (src: AudioNode, hpHz: number, lpHz: number, delaySec: number, dest: GainNode) => {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = hpHz;
      hp.Q.value = 0.65;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = lpHz;
      const del = ctx.createDelay(0.03);
      del.delayTime.value = delaySec;
      src.connect(hp);
      hp.connect(lp);
      lp.connect(del);
      del.connect(dest);
    };
    buildOhBranch(this.busSide, 440, 14500, 0.0031, this.busOhFL);
    buildOhBranch(sideInv, 440, 14500, 0.0044, this.busOhFR);
    buildOhBranch(this.busSide, 620, 10800, 0.0066, this.busOhRL);
    buildOhBranch(sideInv, 620, 10800, 0.0082, this.busOhRR);

    // 4. Dedicated 3-Band Adaptive Cinema Bass Processor (20–45 / 45–80 / 80–150 Hz + Harmonic Drive)
    this.busLfe = ctx.createGain();
    const lfeSum = ctx.createGain();
    const lfeInL = ctx.createGain();
    const lfeInR = ctx.createGain();
    lfeInL.gain.value = 0.5;
    lfeInR.gain.value = 0.5;
    this.splitter.connect(lfeInL, 0);
    this.splitter.connect(lfeInR, 1);
    lfeInL.connect(lfeSum);
    lfeInR.connect(lfeSum);

    // Infrasonic rumble protection at 20 Hz so speakers & headphones stay clean
    const subGuard = ctx.createBiquadFilter();
    subGuard.type = 'highpass';
    subGuard.frequency.value = 20;
    subGuard.Q.value = 0.707;
    lfeSum.connect(subGuard);

    // Band 1: 20–45 Hz Deep Sub-Bass
    const subLp = ctx.createBiquadFilter();
    subLp.type = 'lowpass';
    subLp.frequency.value = 45;
    subLp.Q.value = 0.707;
    this.bassSubGain = ctx.createGain();
    subGuard.connect(subLp);
    subLp.connect(this.bassSubGain);
    this.bassSubGain.connect(this.busLfe);

    // Band 2: 45–80 Hz Cinema Impact
    const impHp = ctx.createBiquadFilter();
    impHp.type = 'highpass';
    impHp.frequency.value = 45;
    impHp.Q.value = 0.707;
    const impLp = ctx.createBiquadFilter();
    impLp.type = 'lowpass';
    impLp.frequency.value = 80;
    impLp.Q.value = 0.707;
    this.bassImpactGain = ctx.createGain();
    subGuard.connect(impHp);
    impHp.connect(impLp);
    impLp.connect(this.bassImpactGain);
    this.bassImpactGain.connect(this.busLfe);

    // Band 3: 80–150 Hz Musical Punch
    const punHp = ctx.createBiquadFilter();
    punHp.type = 'highpass';
    punHp.frequency.value = 80;
    punHp.Q.value = 0.707;
    const punLp = ctx.createBiquadFilter();
    punLp.type = 'lowpass';
    punLp.frequency.value = 150;
    punLp.Q.value = 0.707;
    this.bassPunchGain = ctx.createGain();
    subGuard.connect(punHp);
    punHp.connect(punLp);
    punLp.connect(this.bassPunchGain);
    this.bassPunchGain.connect(this.busLfe);

    // Controlled Warm Harmonic Enhancer (strictly band-limited 35–165 Hz -> zero vocal mud!)
    const harmPreLp = ctx.createBiquadFilter();
    harmPreLp.type = 'lowpass';
    harmPreLp.frequency.value = 95;
    this.bassHarmonicShaper = ctx.createWaveShaper();
    this.bassHarmonicShaper.oversample = this.isOffline ? '4x' : '2x';
    this.bassHarmonicShaper.curve = makeWarmBassCurve(0.22);
    const harmPostBp = ctx.createBiquadFilter();
    harmPostBp.type = 'bandpass';
    harmPostBp.frequency.value = 92;
    harmPostBp.Q.value = 0.75;
    this.bassHarmonicGain = ctx.createGain();
    this.bassHarmonicGain.gain.value = 0.08;
    subGuard.connect(harmPreLp);
    harmPreLp.connect(this.bassHarmonicShaper);
    this.bassHarmonicShaper.connect(harmPostBp);
    harmPostBp.connect(this.bassHarmonicGain);
    this.bassHarmonicGain.connect(this.busLfe);

    // 5. Post-Speaker Summing, Image-Source Early Reflections & Shared Convolution Reverb
    this.directSum = ctx.createGain();
    this.wetSendBus = ctx.createGain();
    this.wetSendBus.gain.value = 0.44; // improved direct-to-reverberant immediacy

    this.erMasterGain = ctx.createGain();
    this.erMasterGain.gain.value = 0.14;
    for (let i = 0; i < 4; i++) {
      const d = ctx.createDelay(0.26);
      d.delayTime.value = 0.014 + i * 0.008;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 3400;
      const tg = ctx.createGain();
      tg.gain.value = 0.5;
      const p = ctx.createStereoPanner();
      p.pan.value = i === 0 ? -0.78 : i === 1 ? 0.78 : i === 2 ? -0.18 : 0.18;
      this.wetSendBus.connect(d);
      d.connect(f);
      f.connect(tg);
      tg.connect(p);
      p.connect(this.erMasterGain);
      this.erDelays.push(d);
      this.erFilters.push(f);
      this.erTapGains.push(tg);
      this.erPans.push(p);
    }

    this.convolver = ctx.createConvolver();
    this.convolver.normalize = false;
    this.reverbWetGain = ctx.createGain();
    this.reverbWetGain.gain.value = 0.14;
    this.wetSendBus.connect(this.convolver);
    this.convolver.connect(this.reverbWetGain);
    this.convolverConnected = true;

    // Gentle Axial Room Resonance (capped tightly so bass stays crisp & musical)
    this.modalW = ctx.createBiquadFilter();
    this.modalW.type = 'peaking';
    this.modalW.Q.value = 3.6;
    this.modalL = ctx.createBiquadFilter();
    this.modalL.type = 'peaking';
    this.modalL.Q.value = 3.8;
    this.modalH = ctx.createBiquadFilter();
    this.modalH.type = 'peaking';
    this.modalH.Q.value = 3.2;

    // Optional measured BRIR / HRTF WAV convolution slot (bypassed by default unless user loads a WAV)
    this.customBrirConvolver = ctx.createConvolver();
    this.customBrirConvolver.normalize = true;
    this.customBrirDry = ctx.createGain();
    this.customBrirDry.gain.value = 1;
    this.customBrirWet = ctx.createGain();
    this.customBrirWet.gain.value = 0;

    // Inject shared SAI Ambience synthesizer into diffuse room send and reflection tap
    this.ambienceInput.connect(this.wetSendBus);
    this.erMasterGain.connect(this.busReflectionsTap);

    // NOTE: No internal DynamicsCompressorNode here — unified master look-ahead limiter runs AFTER SARE!
    const preModalSum = ctx.createGain();
    this.directSum.connect(preModalSum);
    this.erMasterGain.connect(preModalSum);
    this.reverbWetGain.connect(preModalSum);

    preModalSum.connect(this.modalW);
    this.modalW.connect(this.modalL);
    this.modalL.connect(this.modalH);

    this.modalH.connect(this.customBrirDry);
    this.customBrirDry.connect(this.output);
    // customBrirConvolver stays disconnected until user actually loads a measured BRIR WAV
    this.customBrirConnected = false;

    // 6. Build exactly 16 independent speaker DSP chains with complementary 4th-order LR4 crossover
    for (const id of SPEAKER_ORDER) {
      const feedGain = ctx.createGain();
      const sourceBus = this.getSourceBusForSpeaker(id);
      sourceBus.connect(feedGain);

      const inputTrimGain = ctx.createGain();
      inputTrimGain.gain.value = 1;

      const cxType: BiquadFilterType = id === 'LFE' ? 'lowpass' : 'highpass';
      const crossover1 = ctx.createBiquadFilter();
      crossover1.type = cxType;
      crossover1.Q.value = 0.7071;
      crossover1.frequency.value = 80;

      const crossover2 = ctx.createBiquadFilter();
      crossover2.type = cxType;
      crossover2.Q.value = 0.7071;
      crossover2.frequency.value = 80;

      const channelGain = ctx.createGain();
      channelGain.gain.value = 0;

      const delay = ctx.createDelay(0.35);
      delay.delayTime.value = 0.015;

      const absorption = ctx.createBiquadFilter();
      absorption.type = 'lowpass';
      absorption.Q.value = 0.55;
      absorption.frequency.value = id === 'LFE' ? 155 : 16500;

      // Shared synthesis harmonics default gentle feed into FL/FR/OH/LFE (overridden when custom matrix is active)
      if (id === 'FL' || id === 'FR' || id === 'LFE' || id === 'OH_FL' || id === 'OH_FR') {
        const harmTap = ctx.createGain();
        harmTap.gain.value = id === 'LFE' ? 0.35 : id.startsWith('OH_') ? 0.18 : 0.28;
        this.harmonicsInput.connect(harmTap);
        harmTap.connect(feedGain);
      }

      // Independent test-signal oscillator routing gate per virtual speaker
      const oscGate = ctx.createGain();
      oscGate.gain.value = 1; // default 'all' (oscInput itself is muted at 0 unless user enables test tone)
      this.oscInput.connect(oscGate);
      oscGate.connect(crossover1);
      this.oscGates.set(id, oscGate);

      const analyser = this.isOffline ? null : ctx.createAnalyser();
      if (analyser) {
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        this.detailedWaveBufs.set(id, new Float32Array(256));
        this.detailedSpecBufs.set(id, new Uint8Array(128));
      }

      const reverbSend = ctx.createGain();
      reverbSend.gain.value = id === 'LFE' ? 0.02 : 0.26;

      feedGain.connect(inputTrimGain);
      inputTrimGain.connect(crossover1);
      crossover1.connect(crossover2);
      crossover2.connect(channelGain);
      channelGain.connect(delay);
      delay.connect(absorption);
      if (analyser) absorption.connect(analyser);

      // Post-gain send to early reflections & reverb -> exact digital silence if all speakers are off/muted!
      absorption.connect(reverbSend);
      reverbSend.connect(this.wetSendBus);

      let panner: PannerNode | null = null;
      let lfeOut: GainNode | null = null;

      if (id === 'LFE') {
        lfeOut = ctx.createGain();
        lfeOut.gain.value = 1.0;
        absorption.connect(lfeOut);
        lfeOut.connect(this.directSum);
      } else {
        panner = ctx.createPanner();
        panner.panningModel = 'HRTF';
        panner.distanceModel = 'linear';
        panner.refDistance = 1;
        panner.maxDistance = 100;
        panner.rolloffFactor = 0; // Attenuation computed physically by computeSpeakerAcoustics
        panner.coneInnerAngle = 360;
        panner.coneOuterAngle = 360;
        absorption.connect(panner);
        panner.connect(this.directSum);
      }

      this.channels.set(id, {
        id,
        feedGain,
        inputTrimGain,
        crossover1,
        crossover2,
        fx: null,
        channelGain,
        delay,
        absorption,
        analyser,
        panner,
        lfeOut,
        reverbSend,
      });
    }

    this.applyListenerOrientation(0, 0, true);
    this.applyState(initialState || createInitialSAREState(), true);
  }

  private getSourceBusForSpeaker(id: SpeakerId): GainNode {
    switch (id) {
      case 'FL':
        return this.busFL;
      case 'FR':
        return this.busFR;
      case 'FC':
        return this.busFC;
      case 'SL1':
        return this.busSL1;
      case 'SR1':
        return this.busSR1;
      case 'SL2':
        return this.busSL2;
      case 'SR2':
        return this.busSR2;
      case 'SL3':
        return this.busSL3;
      case 'SR3':
        return this.busSR3;
      case 'RL':
        return this.busRL;
      case 'RR':
        return this.busRR;
      case 'OH_FL':
        return this.busOhFL;
      case 'OH_FR':
        return this.busOhFR;
      case 'OH_RL':
        return this.busOhRL;
      case 'OH_RR':
        return this.busOhRR;
      case 'LFE':
        return this.busLfe;
    }
  }

  /**
   * Rotates the virtual binaural listener head (yaw/pitch) smoothly in real time.
   */
  private applyListenerOrientation(yawDeg: number, pitchDeg: number, immediate: boolean): void {
    const listener = this.ctx.listener;
    const now = this.ctx.currentTime;
    const tc = immediate ? 0.001 : 0.035;
    const yaw = (yawDeg * Math.PI) / 180;
    const pitch = (pitchDeg * Math.PI) / 180;

    // Facing -Z at yaw=0, pitch=0; +yaw turns head right toward +X; +pitch looks up toward +Y
    const cp = Math.cos(pitch);
    const fx = Math.sin(yaw) * cp;
    const fy = Math.sin(pitch);
    const fz = -Math.cos(yaw) * cp;

    const ux = -Math.sin(yaw) * Math.sin(pitch);
    const uy = cp;
    const uz = Math.cos(yaw) * Math.sin(pitch);

    if (listener.positionX) {
      const setP = (p: AudioParam, v: number) =>
        immediate ? p.setValueAtTime(v, now) : p.setTargetAtTime(v, now, tc);
      setP(listener.positionX, 0);
      setP(listener.positionY, 0);
      setP(listener.positionZ, 0);
      setP(listener.forwardX, fx);
      setP(listener.forwardY, fy);
      setP(listener.forwardZ, fz);
      setP(listener.upX, ux);
      setP(listener.upY, uy);
      setP(listener.upZ, uz);
    } else if (typeof listener.setOrientation === 'function') {
      listener.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  /**
   * Optional measured HRTF/BRIR WAV buffer loader (supplied by the user).
   */
  public setCustomBrirBuffer(buffer: AudioBuffer | null): void {
    const now = this.ctx.currentTime;
    if (buffer) {
      try {
        this.customBrirConvolver.buffer = buffer;
        if (!this.customBrirConnected) {
          this.modalH.connect(this.customBrirConvolver);
          this.customBrirConvolver.connect(this.customBrirWet);
          this.customBrirWet.connect(this.output);
          this.customBrirConnected = true;
        }
        this.hasCustomBrir = true;
        this.customBrirDry.gain.setTargetAtTime(0.62, now, 0.03);
        this.customBrirWet.gain.setTargetAtTime(0.38, now, 0.03);
      } catch {
        this.hasCustomBrir = false;
      }
    } else {
      this.hasCustomBrir = false;
      this.customBrirDry.gain.setTargetAtTime(1, now, 0.03);
      this.customBrirWet.gain.setTargetAtTime(0, now, 0.03);
      if (this.customBrirConnected) {
        try {
          this.modalH.disconnect(this.customBrirConvolver);
          this.customBrirConvolver.disconnect(this.customBrirWet);
          this.customBrirWet.disconnect(this.output);
        } catch {
          // ignore
        }
        this.customBrirConnected = false;
      }
    }
  }

  public setLowOverheadMode(low: boolean): void {
    if (this.lowOverheadMode === low) return;
    this.lowOverheadMode = low;
    const drive = this.state.bassHarmonicDrive ?? 22;
    this.bassHarmonicShaper.oversample =
      !low && drive > 0.5 ? (this.isOffline ? '4x' : '2x') : 'none';
    this.channels.forEach((ch) => {
      if (ch.fx?.satShaper) {
        ch.fx.satShaper.oversample = !low && this.isOffline ? '2x' : 'none';
      }
    });
    if (this.convolverConnected && this.state.hall.reverbMix > 0.005) {
      this.ensureImpulseResponse(this.state.hall, low ? 'performance' : this.state.quality);
    }
  }

  public isLowOverheadMode(): boolean {
    return this.lowOverheadMode;
  }

  /**
   * Safely gates SARE input when bypassed so inactive convolution & HRTF processing receives zeros,
   * while allowing any active reverb tail to decay naturally.
   */
  public setActive(enabled: boolean, immediate = false): void {
    this.active = enabled;
    const now = this.ctx.currentTime;
    if (immediate) {
      this.inputGate.gain.setValueAtTime(enabled ? 1 : 0, now);
    } else {
      this.inputGate.gain.setTargetAtTime(enabled ? 1 : 0, now, 0.025);
    }
  }

  private ensureImpulseResponse(hall: HallConfig, quality: QualityMode): void {
    const key = `${hall.wallMaterial}|${hall.reverbTimeSec.toFixed(2)}|${hall.absorption.toFixed(2)}|${Math.round(hall.widthM)}x${Math.round(hall.lengthM)}|${quality}`;
    if (key === this.activeIrKey) return;
    this.activeIrKey = key;

    let buf = this.irCache.get(key);
    if (!buf) {
      buf = buildCinemaImpulseResponse(this.ctx, hall, quality);
      if (this.irCache.size >= 12) {
        const firstKey = this.irCache.keys().next().value;
        if (firstKey) this.irCache.delete(firstKey);
      }
      this.irCache.set(key, buf);
    }
    try {
      this.convolver.buffer = buf;
    } catch {
      // ignore if context closing
    }
  }

  public applyState(next: SAREState, immediate = false): ComputedSpeakerAcoustics[] {
    this.state = next;
    const now = this.ctx.currentTime;
    const tc = immediate ? 0.001 : 0.038;

    const setParam = (p: AudioParam, val: number, customTc = tc) => {
      if (immediate) p.setValueAtTime(val, now);
      else p.setTargetAtTime(val, now, customTc);
    };

    const seats = generate63Seats(next.hall);
    const activeSeat = seats.find((s) => s.id === next.selectedSeatId) || seats[31];
    this.listenerEar = activeSeat.earPos;

    // 1. Update listener head orientation
    this.applyListenerOrientation(next.headYawDeg ?? 0, next.headPitchDeg ?? 0, immediate);

    // 2. Front Vocal Stability & Stereo Upmix Matrix Depth
    const vocalStab = Math.max(0, Math.min(1, (next.vocalStability ?? 78) / 100));
    const widthNorm = Math.max(0, Math.min(1, next.upmixWidth / 100));
    const extNorm = Math.max(0, Math.min(1, (next.externalization ?? 72) / 100));

    // Anchor dialogue cleanly in FC and reduce L/R center doubling proportionally
    setParam(this.busFC.gain, 0.72 + vocalStab * 0.42);
    setParam(this.fcPresence.gain, 0.4 + vocalStab * 2.0);
    const subAmt = -(0.08 + vocalStab * 0.24);
    setParam(this.flCenterSub.gain, subAmt);
    setParam(this.frCenterSub.gain, subAmt);

    // Taper surround & overhead levels naturally so front stage stays authoritative
    const sFront = (0.18 + widthNorm * 0.72) * (0.7 + extNorm * 0.35);
    const sMid = (0.14 + widthNorm * 0.64) * (0.65 + extNorm * 0.4);
    const sRearSide = (0.12 + widthNorm * 0.56) * (0.65 + extNorm * 0.4);
    const sRear = (0.1 + widthNorm * 0.52) * (0.6 + extNorm * 0.42);
    const sOhF = (0.1 + widthNorm * 0.48) * (0.6 + extNorm * 0.4);
    const sOhR = (0.08 + widthNorm * 0.42) * (0.55 + extNorm * 0.45);

    setParam(this.busSL1.gain, sFront);
    setParam(this.busSR1.gain, sFront);
    setParam(this.busSL2.gain, sMid);
    setParam(this.busSR2.gain, sMid);
    setParam(this.busSL3.gain, sRearSide);
    setParam(this.busSR3.gain, sRearSide);
    setParam(this.busRL.gain, sRear);
    setParam(this.busRR.gain, sRear);
    setParam(this.busOhFL.gain, sOhF);
    setParam(this.busOhFR.gain, sOhF);
    setParam(this.busOhRL.gain, sOhR);
    setParam(this.busOhRR.gain, sOhR);

    // 3. Dedicated 3-Band Adaptive Cinema Bass Processor
    const subDb = Math.max(-12, Math.min(12, next.bassSubGainDb ?? 1.5));
    const impDb = Math.max(-12, Math.min(12, next.bassImpactGainDb ?? 2.0));
    const punDb = Math.max(-12, Math.min(12, next.bassPunchGainDb ?? 1.0));
    setParam(this.bassSubGain.gain, dbToLin(subDb));
    setParam(this.bassImpactGain.gain, dbToLin(impDb));
    setParam(this.bassPunchGain.gain, dbToLin(punDb));
    // Also apply 80–150 Hz musical punch on FL/FR above the LR4 crossover so it is genuinely audible!
    setParam(this.bassPunchPeakFL.gain, punDb * 0.85);
    setParam(this.bassPunchPeakFR.gain, punDb * 0.85);

    const drivePct = Math.max(0, Math.min(100, next.bassHarmonicDrive ?? 22));
    const targetHarmOversample: OverSampleType =
      !this.lowOverheadMode && drivePct > 0.5 ? (this.isOffline ? '4x' : '2x') : 'none';
    if (this.bassHarmonicShaper.oversample !== targetHarmOversample) {
      this.bassHarmonicShaper.oversample = targetHarmOversample;
    }
    if (Math.abs(drivePct - this.lastHarmonicDrive) >= 2) {
      this.lastHarmonicDrive = drivePct;
      this.bassHarmonicShaper.curve = makeWarmBassCurve(drivePct / 100);
    }
    setParam(this.bassHarmonicGain.gain, (drivePct / 100) * 0.36);

    // 4. Physical acoustics for all 16 speakers relative to listener ear
    const acoustics = computeSpeakerAcoustics(
      next.speakers,
      this.listenerEar,
      next.hall,
      next.autoHeadroom,
      next.masterTrimDb,
      next.lfeGainDb
    );
    this.latestAcoustics = acoustics;

    const useHrtf = next.quality !== 'performance';
    const anyAudible = acoustics.some((a) => a.isAudible);

    // Guarantee exact digital silence when all 16 speakers are off/muted even if ambience synth is ON
    setParam(this.ambienceInput.gain, anyAudible ? 1 : 0, 0.015);

    // 5. Apply per-speaker DSP parameters smoothly (complementary LR4 24 dB/oct crossover + lazy precision FX)
    const globalSubCx = Math.max(40, Math.min(200, next.subwooferCrossoverHz ?? 80));
    for (let i = 0; i < next.speakers.length; i++) {
      const spk: VirtualSpeaker = next.speakers[i];
      const ac = acoustics[i];
      const node = this.channels.get(spk.id);
      if (!node) continue;

      const trimDb = Math.max(-12, Math.min(12, spk.inputTrimDb ?? 0));
      setParam(node.inputTrimGain.gain, dbToLin(trimDb));

      this.syncChannelPrecisionFx(node, spk, immediate, setParam);

      const cxHz =
        spk.id === 'LFE'
          ? globalSubCx
          : Math.max(40, Math.min(200, spk.crossoverHz));
      setParam(node.crossover1.frequency, cxHz);
      setParam(node.crossover2.frequency, cxHz);

      // Exact 0 linear gain when powered off / muted / non-soloed
      setParam(node.channelGain.gain, ac.isAudible ? ac.effectiveGainLinear : 0);

      // True propagation delay (distance / 343 m/s) + manual alignment delay
      const delaySec = Math.max(0, Math.min(0.34, ac.totalDelayMs / 1000));
      setParam(node.delay.delayTime, delaySec);

      // Frequency-dependent air + off-axis absorption filter
      const cutoff = spk.id === 'LFE' ? Math.max(85, Math.min(210, cxHz * 1.55)) : ac.airAbsorptionHz;
      setParam(node.absorption.frequency, cutoff);

      // Tighter reverb send so vocals & front punch stay clear and immediate
      const revSend =
        !ac.isAudible
          ? 0
          : spk.id === 'LFE'
            ? 0.015
            : spk.id === 'FC'
              ? Math.min(0.32, 0.09 + ac.distanceM * 0.008)
              : Math.min(0.54, 0.14 + ac.distanceM * 0.012);
      setParam(node.reverbSend.gain, revSend);

      if (node.panner) {
        const targetModel: PanningModelType = useHrtf ? 'HRTF' : 'equalpower';
        if (node.panner.panningModel !== targetModel) {
          node.panner.panningModel = targetModel;
        }
        // Radius subtly modulated by externalization strength (1.6m intimate -> 2.8m wide projection)
        const rx = spk.position.x - this.listenerEar.x;
        const ry = spk.position.y - this.listenerEar.y;
        const rz = spk.position.z - this.listenerEar.z;
        const mag = Math.max(0.01, Math.hypot(rx, ry, rz));
        const sphereR = 1.6 + extNorm * 1.2;
        const scale = sphereR / mag;
        if (node.panner.positionX) {
          setParam(node.panner.positionX, rx * scale);
          setParam(node.panner.positionY, ry * scale);
          setParam(node.panner.positionZ, rz * scale);
        } else {
          node.panner.setPosition(rx * scale, ry * scale, rz * scale);
        }
      }
    }

    // 6. Image-Source Early Wall Reflections (source -> wall -> listenerEar @ 343 m/s)
    const mat = WALL_MATERIALS[next.hall.wallMaterial] || WALL_MATERIALS['velvet-acoustic'];
    const reflections = computeImageSourceReflections(this.listenerEar, next.hall);
    const erCutoff = Math.max(850, mat.dampingCutoffHz * (1.1 - next.hall.absorption * 0.55));

    for (let i = 0; i < 4; i++) {
      const r = reflections[i];
      setParam(this.erDelays[i].delayTime, r.delaySec);
      setParam(this.erTapGains[i].gain, r.gain);
      setParam(this.erPans[i].pan, r.pan);
      setParam(this.erFilters[i].frequency, erCutoff);
    }

    const erLevel =
      !anyAudible || next.hall.wallMaterial === 'open-air'
        ? 0
        : next.hall.reflectionStrength * (1 - next.hall.absorption * 0.64) * (0.14 + extNorm * 0.22);
    setParam(this.erMasterGain.gain, erLevel);

    // 7. Approximate Axial Room Resonance (subtle, capped at 2.4 dB to preserve clarity)
    const modeFreq = (dim: number) => {
      let f = SPEED_OF_SOUND_MPS / Math.max(2, 2 * dim);
      while (f < 40) f *= 2;
      return Math.min(220, f);
    };
    const resDb = next.hall.roomResonance * (1 - next.hall.absorption * 0.58) * 2.4;
    setParam(this.modalW.frequency, modeFreq(next.hall.widthM));
    setParam(this.modalW.gain, resDb);
    setParam(this.modalL.frequency, modeFreq(next.hall.lengthM));
    setParam(this.modalL.gain, resDb * 0.8);
    setParam(this.modalH.frequency, modeFreq(next.hall.heightM));
    setParam(this.modalH.gain, resDb * 0.65);

    // 8. Shared Convolution Reverb (disconnect safely when mix is 0 to save CPU!)
    const wantReverb = anyAudible && next.hall.reverbMix > 0.005;
    if (wantReverb) {
      if (this.reverbDisconnectTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(this.reverbDisconnectTimer);
        this.reverbDisconnectTimer = null;
      }
      const effQuality: QualityMode = this.lowOverheadMode ? 'performance' : next.quality;
      this.ensureImpulseResponse(next.hall, effQuality);
      if (!this.convolverConnected) {
        try {
          this.wetSendBus.connect(this.convolver);
          this.convolverConnected = true;
        } catch {
          // ignore
        }
      }
      const directRevBalance = effQuality === 'performance' ? 0.65 : 0.86;
      setParam(this.reverbWetGain.gain, next.hall.reverbMix * directRevBalance * (0.7 + extNorm * 0.3));
    } else {
      setParam(this.reverbWetGain.gain, 0);
      if (this.convolverConnected) {
        if (immediate) {
          try {
            this.wetSendBus.disconnect(this.convolver);
            this.convolverConnected = false;
          } catch {
            // ignore
          }
        } else if (this.reverbDisconnectTimer === null && typeof window !== 'undefined') {
          this.reverbDisconnectTimer = window.setTimeout(() => {
            this.reverbDisconnectTimer = null;
            if (this.convolverConnected && (!this.state.hall || this.state.hall.reverbMix <= 0.005)) {
              try {
                this.wetSendBus.disconnect(this.convolver);
                this.convolverConnected = false;
              } catch {
                // ignore
              }
            }
          }, 240);
        }
      }
    }

    if (this.hasCustomBrir) {
      const brirWet = 0.2 + extNorm * 0.35;
      setParam(this.customBrirWet.gain, brirWet);
      setParam(this.customBrirDry.gain, 1 - brirWet * 0.72);
    }

    return acoustics;
  }

  /**
   * Lazily allocates and connects HPF, LPF, 4-band Parametric EQ, Compressor, and Saturation
   * on a virtual speaker ONLY when enabled; cleanly bypasses when disabled so idle channels add 0 filter CPU.
   */
  private syncChannelPrecisionFx(
    node: SpeakerChannelNodes,
    spk: VirtualSpeaker,
    immediate: boolean,
    setParam: (p: AudioParam, val: number, customTc?: number) => void
  ): void {
    const wantFx = hasChannelPrecisionFx(spk);
    if (!wantFx) {
      if (node.fx?.connected) {
        try {
          node.crossover2.disconnect(node.fx.hpf);
          node.fx.satMakeup.disconnect(node.channelGain);
          node.crossover2.connect(node.channelGain);
        } catch {
          // ignore
        }
        node.fx.connected = false;
      }
      return;
    }

    if (!node.fx) {
      const c = this.ctx;
      const hpf = c.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.Q.value = 0.707;
      hpf.frequency.value = 20;

      const lpf = c.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.Q.value = 0.707;
      lpf.frequency.value = Math.min(20000, c.sampleRate * 0.46);

      const defaults = createDefaultChannelEqBands();
      const eqTypes: BiquadFilterType[] = ['lowshelf', 'peaking', 'peaking', 'highshelf'];
      const eq = eqTypes.map((type, idx) => {
        const b = c.createBiquadFilter();
        b.type = type;
        b.frequency.value = defaults[idx].freqHz;
        b.Q.value = defaults[idx].q;
        b.gain.value = 0;
        return b;
      }) as [BiquadFilterNode, BiquadFilterNode, BiquadFilterNode, BiquadFilterNode];

      const comp = c.createDynamicsCompressor();
      comp.knee.value = 6;
      comp.attack.value = 0.008;
      comp.release.value = 0.14;
      comp.threshold.value = 0;
      comp.ratio.value = 1;

      const satPreGain = c.createGain();
      satPreGain.gain.value = 1;
      const satShaper = c.createWaveShaper();
      satShaper.oversample = this.isOffline ? '2x' : 'none';
      const satMakeup = c.createGain();
      satMakeup.gain.value = 1;

      hpf.connect(lpf);
      lpf.connect(eq[0]);
      eq[0].connect(eq[1]);
      eq[1].connect(eq[2]);
      eq[2].connect(eq[3]);
      eq[3].connect(comp);
      comp.connect(satPreGain);
      satPreGain.connect(satShaper);
      satShaper.connect(satMakeup);

      node.fx = {
        hpf,
        lpf,
        eq,
        comp,
        satPreGain,
        satShaper,
        satMakeup,
        connected: false,
        lastSatDrive: -1,
      };
    }

    const fx = node.fx;
    if (!fx.connected) {
      try {
        node.crossover2.disconnect(node.channelGain);
      } catch {
        // ignore
      }
      node.crossover2.connect(fx.hpf);
      fx.satMakeup.connect(node.channelGain);
      fx.connected = true;
    }

    const maxNyquistSafe = Math.min(21000, this.ctx.sampleRate * 0.47);
    setParam(fx.hpf.frequency, spk.hpfEnabled ? Math.max(20, Math.min(400, spk.hpfHz ?? 30)) : 10);
    setParam(
      fx.lpf.frequency,
      spk.lpfEnabled ? Math.max(800, Math.min(maxNyquistSafe, spk.lpfHz ?? 18000)) : maxNyquistSafe
    );

    const bands = spk.eqBands ?? createDefaultChannelEqBands();
    for (let b = 0; b < 4; b++) {
      const bandCfg = bands[b];
      const fNode = fx.eq[b];
      setParam(fNode.frequency, Math.max(25, Math.min(maxNyquistSafe, bandCfg.freqHz)));
      setParam(fNode.Q, Math.max(0.3, Math.min(6.0, bandCfg.q)));
      setParam(fNode.gain, spk.eqEnabled ? Math.max(-12, Math.min(12, bandCfg.gainDb)) : 0);
    }

    if (spk.compEnabled) {
      setParam(fx.comp.threshold, Math.max(-36, Math.min(0, spk.compThresholdDb ?? -18)));
      setParam(fx.comp.ratio, Math.max(1, Math.min(10, spk.compRatio ?? 3)));
    } else {
      setParam(fx.comp.threshold, 0);
      setParam(fx.comp.ratio, 1);
    }

    if (spk.satEnabled) {
      const drive = Math.max(0, Math.min(100, spk.satDrive ?? 25));
      if (Math.abs(drive - fx.lastSatDrive) >= 1.5 || !fx.satShaper.curve) {
        fx.lastSatDrive = drive;
        fx.satShaper.curve = makeChannelSaturationCurve(drive);
      }
      const d = drive / 100;
      setParam(fx.satPreGain.gain, 1 + d * 1.85);
      setParam(fx.satMakeup.gain, 1 / (1 + d * 0.72));
    } else {
      if (fx.satShaper.curve) {
        fx.satShaper.curve = null;
        fx.lastSatDrive = -1;
      }
      setParam(fx.satPreGain.gain, 1);
      setParam(fx.satMakeup.gain, 1);
    }
    void immediate;
  }

  public getLatestAcoustics(): ComputedSpeakerAcoustics[] {
    return this.latestAcoustics;
  }

  public getState(): SAREState {
    return this.state;
  }

  public isActive(): boolean {
    return this.active;
  }

  /**
   * Reads real per-speaker RMS & 3-band spectral energy directly from each
   * speaker's independent Web Audio AnalyserNode.
   */
  public readSpeakerMeters(): SpeakerLiveMeter[] {
    const out: SpeakerLiveMeter[] = [];
    for (let i = 0; i < SPEAKER_ORDER.length; i++) {
      const id = SPEAKER_ORDER[i];
      const node = this.channels.get(id);
      const ac = this.latestAcoustics[i];
      const isAudible = Boolean(this.active && ac?.isAudible);

      if (!node || !node.analyser || !isAudible) {
        out.push({
          id,
          rms: 0,
          db: -80,
          bass: 0,
          mid: 0,
          high: 0,
          dominantBand: id === 'LFE' ? 'bass' : 'mid',
          isAudible: Boolean(ac?.isAudible),
        });
        continue;
      }

      node.analyser.getFloatTimeDomainData(this.timeBuf);
      let sumSq = 0;
      for (let j = 0; j < this.timeBuf.length; j++) {
        const s = this.timeBuf[j];
        sumSq += s * s;
      }
      const rmsRaw = Math.sqrt(sumSq / this.timeBuf.length);
      const db = rmsRaw > 1e-5 ? Math.max(-80, Math.min(0, 20 * Math.log10(rmsRaw))) : -80;
      const rmsNorm = Math.max(0, Math.min(1, (db + 62) / 56));

      node.analyser.getByteFrequencyData(this.freqBuf);
      const bass = ((this.freqBuf[0] + this.freqBuf[1]) / 510) * (id === 'LFE' ? 1.35 : 1.0);
      let midSum = 0;
      for (let b = 2; b < 14; b++) midSum += this.freqBuf[b];
      const mid = midSum / (12 * 255);
      let highSum = 0;
      for (let b = 14; b < 46; b++) highSum += this.freqBuf[b];
      const high = highSum / (32 * 255);

      const dominantBand: 'bass' | 'mid' | 'high' =
        id === 'LFE' || (bass >= mid * 1.15 && bass >= high * 1.15)
          ? 'bass'
          : high > mid * 1.08
            ? 'high'
            : 'mid';

      out.push({
        id,
        rms: rmsNorm,
        db: Number(db.toFixed(1)),
        bass: Math.min(1, bass),
        mid: Math.min(1, mid),
        high: Math.min(1, high),
        dominantBand,
        isAudible: true,
      });
    }
    return out;
  }

  /**
   * Routes the independent test-signal oscillator to a single speaker or all 16 speakers.
   */
  public setOscTargetSpeaker(target: 'all' | SpeakerId, immediate = false): void {
    const now = this.ctx.currentTime;
    const tc = immediate ? 0.002 : 0.02;
    this.oscGates.forEach((gate, id) => {
      const val = target === 'all' || target === id ? 1 : 0;
      if (immediate) {
        gate.gain.setValueAtTime(val, now);
      } else {
        gate.gain.setTargetAtTime(val, now, tc);
      }
    });
  }

  private getSignalBusNode(busId: SignalBusId, spkId: SpeakerId): AudioNode {
    const isRight = spkId.endsWith('R') || spkId.includes('R1') || spkId.includes('R2') || spkId.includes('R3');
    switch (busId) {
      case 'left':
        return this.busLeftDirect;
      case 'right':
        return this.busRightDirect;
      case 'center':
        return this.busFC;
      case 'ambience':
        return isRight ? this.busSR2 : this.busSL2;
      case 'lfe':
        return this.busLfe;
      case 'surround':
        return isRight ? this.busRR : this.busRL;
      case 'height':
        return isRight ? this.busOhFR : this.busOhFL;
      case 'harmonics':
        return this.harmonicsInput;
      case 'reflections':
        return this.busReflectionsTap;
    }
  }

  private ensureRoutingMatrixNodes(): void {
    if (this.matrixInitialized) return;
    this.matrixInitialized = true;
    const busIds: SignalBusId[] = [
      'left',
      'right',
      'center',
      'ambience',
      'lfe',
      'surround',
      'height',
      'harmonics',
      'reflections',
    ];
    for (const spkId of SPEAKER_ORDER) {
      const ch = this.channels.get(spkId);
      if (!ch) continue;
      const cellMap: Partial<Record<SignalBusId, GainNode>> = {};
      for (const busId of busIds) {
        const g = this.ctx.createGain();
        g.gain.value = 0;
        const src = this.getSignalBusNode(busId, spkId);
        src.connect(g);
        g.connect(ch.inputTrimGain);
        cellMap[busId] = g;
      }
      this.matrixNodes.set(spkId, cellMap);
    }
  }

  /**
   * Applies the 9x16 Intelligent Audio Routing Matrix directly to live speaker inputs.
   * All gains are interpolated smoothly with zero audio glitches or graph teardown.
   */
  public applyRoutingMatrix(matrix: RoutingMatrixState, immediate = false): void {
    this.ensureRoutingMatrixNodes();
    const now = this.ctx.currentTime;
    const tc = immediate ? 0.002 : 0.025;

    if (this.matrixDirectMode) {
      this.matrixDirectMode = false;
      this.channels.forEach((ch) => {
        if (immediate) ch.feedGain.gain.setValueAtTime(0, now);
        else ch.feedGain.gain.setTargetAtTime(0, now, tc);
      });
    }

    for (const spkId of SPEAKER_ORDER) {
      const row = matrix[spkId] ?? {};
      const cellMap = this.matrixNodes.get(spkId);
      if (!cellMap) continue;

      // Normalize active sum gently so enabling multiple buses avoids uncontrolled level jump
      let sum = 0;
      for (const key of Object.keys(row) as SignalBusId[]) {
        sum += Math.max(0, Math.min(1, row[key] ?? 0));
      }
      const normScale = sum > 1.35 ? 1.35 / sum : 1;

      for (const busId of Object.keys(cellMap) as SignalBusId[]) {
        const node = cellMap[busId];
        if (!node) continue;
        const rawW = Math.max(0, Math.min(1, row[busId] ?? 0));
        const val = rawW * normScale;
        if (immediate) node.gain.setValueAtTime(val, now);
        else node.gain.setTargetAtTime(val, now, tc);
      }
    }
  }

  /**
   * Reads the pre-SARE stereo input waveform using a preallocated buffer.
   */
  public readInputWaveform(): Float32Array {
    if (!this.inputAnalyser) {
      this.inputWaveBuf.fill(0);
      return this.inputWaveBuf;
    }
    this.inputAnalyser.getFloatTimeDomainData(this.inputWaveBuf);
    return this.inputWaveBuf;
  }

  /**
   * Reads real per-speaker waveforms, FFT spectra, dominant frequency estimates,
   * single-bin DFT phase angles relative to the chosen reference speaker, phase correlation,
   * polarity, harmonic ratios (H1/H2/H3), and cycle period T = 1000 / f.
   * Uses preallocated typed arrays for zero per-frame GC.
   */
  public readSpeakerDetailedTelemetry(
    analysisFreqHz = 1000,
    referenceSpeakerId: SpeakerId = 'FC'
  ): SpeakerDetailedTelemetry[] {
    const sr = this.ctx.sampleRate;
    // Read all time-domain buffers first so reference speaker comparison is synchronized
    for (let i = 0; i < SPEAKER_ORDER.length; i++) {
      const id = SPEAKER_ORDER[i];
      const node = this.channels.get(id);
      const ac = this.latestAcoustics[i];
      const wBuf = this.detailedWaveBufs.get(id);
      const sBuf = this.detailedSpecBufs.get(id);
      if (!wBuf || !sBuf) continue;
      if (!node?.analyser || !this.active || !ac?.isAudible) {
        wBuf.fill(0);
        sBuf.fill(0);
      } else {
        node.analyser.getFloatTimeDomainData(wBuf);
        node.analyser.getByteFrequencyData(sBuf);
      }
    }

    const refWave = this.detailedWaveBufs.get(referenceSpeakerId) ?? this.inputWaveBuf;
    const refPhase = computeSingleBinPhaseDeg(refWave, sr, analysisFreqHz);
    const { periodMs: selectedPeriodMs } = computeOscillatorPeriod(analysisFreqHz);

    const out: SpeakerDetailedTelemetry[] = [];
    for (let i = 0; i < SPEAKER_ORDER.length; i++) {
      const id = SPEAKER_ORDER[i];
      const spk = this.state.speakers[i];
      const ac = this.latestAcoustics[i];
      const wBuf = this.detailedWaveBufs.get(id) ?? this.timeBuf;
      const sBuf = this.detailedSpecBufs.get(id) ?? this.freqBuf;
      const isAudible = Boolean(this.active && ac?.isAudible);

      if (!isAudible) {
        out.push({
          id,
          index: i + 1,
          rmsDb: -80,
          peakDb: -80,
          rmsNorm: 0,
          dominantFreqHz: 0,
          phaseAngleDeg: 0,
          phaseCorrelation: 0,
          polarity: spk?.phaseInvert ? '-' : '+',
          cycleDurationMs: Number(selectedPeriodMs.toFixed(3)),
          harmonics: [0, 0, 0],
          isAudible: false,
          waveform: wBuf,
          spectrum: sBuf,
        });
        continue;
      }

      let sumSq = 0;
      let peakAbs = 0;
      for (let j = 0; j < wBuf.length; j++) {
        const s = wBuf[j];
        sumSq += s * s;
        const a = Math.abs(s);
        if (a > peakAbs) peakAbs = a;
      }
      const rmsRaw = Math.sqrt(sumSq / wBuf.length);
      const rmsDb = rmsRaw > 1e-5 ? Math.max(-80, Math.min(0, 20 * Math.log10(rmsRaw))) : -80;
      const peakDb = peakAbs > 1e-5 ? Math.max(-80, Math.min(0, 20 * Math.log10(peakAbs))) : -80;
      const rmsNorm = Math.max(0, Math.min(1, (rmsDb + 62) / 56));

      const { dominantFreqHz, harmonics } = estimateSpectrumHarmonics(sBuf, sr, 256);
      const binPhase = computeSingleBinPhaseDeg(wBuf, sr, analysisFreqHz);
      const phaseAngleDeg =
        id === referenceSpeakerId || (binPhase.magnitude < 1e-4 && refPhase.magnitude < 1e-4)
          ? 0
          : Math.round(wrapPhaseDeg(binPhase.phaseDeg - refPhase.phaseDeg));
      const phaseCorrelation =
        id === referenceSpeakerId ? 1 : Number(computeTimeDomainCorrelation(wBuf, refWave).toFixed(2));

      out.push({
        id,
        index: i + 1,
        rmsDb: Number(rmsDb.toFixed(1)),
        peakDb: Number(peakDb.toFixed(1)),
        rmsNorm,
        dominantFreqHz,
        phaseAngleDeg,
        phaseCorrelation,
        polarity: spk?.phaseInvert ? '-' : '+',
        cycleDurationMs: Number(selectedPeriodMs.toFixed(3)),
        harmonics,
        isAudible: true,
        waveform: wBuf,
        spectrum: sBuf,
      });
    }
    return out;
  }

  /**
   * Returns ACTUAL live Web Audio AudioParam values directly from SARE nodes
   * (never copied from UI state) for DSP Diagnostic Mode.
   */
  public getDiagnosticsSnapshot(): {
    active: boolean;
    inputGateLin: number;
    ambienceGateLin: number;
    convolverConnected: boolean;
    customBrirConnected: boolean;
    matrixMode: 'default-steered' | 'custom-9x16';
    reverbWetLin: number;
    earlyRefMasterLin: number;
    bassSubLin: number;
    bassImpactLin: number;
    bassPunchLin: number;
    bassPunchFrontPeakDb: number;
    bassHarmonicLin: number;
    busFCGainLin: number;
    busSL1GainLin: number;
    lfeCrossoverHz: number;
    audibleSpeakers: number;
    activeChannelFxCount: number;
    speakers: Array<{
      id: SpeakerId;
      actualGainLin: number;
      inputTrimLin: number;
      actualDelayMs: number;
      actualCrossoverHz: number;
      actualAbsorptionHz: number;
      pannerModel: string;
      hasChannelFx: boolean;
      compReductionDb: number;
    }>;
  } {
    const speakers: Array<{
      id: SpeakerId;
      actualGainLin: number;
      inputTrimLin: number;
      actualDelayMs: number;
      actualCrossoverHz: number;
      actualAbsorptionHz: number;
      pannerModel: string;
      hasChannelFx: boolean;
      compReductionDb: number;
    }> = [];
    let audibleSpeakers = 0;
    let activeChannelFxCount = 0;
    for (const id of SPEAKER_ORDER) {
      const ch = this.channels.get(id);
      if (!ch) continue;
      const g = ch.channelGain.gain.value;
      if (Math.abs(g) > 1e-5) audibleSpeakers++;
      const hasFx = Boolean(ch.fx?.connected);
      if (hasFx) activeChannelFxCount++;
      speakers.push({
        id,
        actualGainLin: Number(g.toFixed(4)),
        inputTrimLin: Number(ch.inputTrimGain.gain.value.toFixed(4)),
        actualDelayMs: Number((ch.delay.delayTime.value * 1000).toFixed(2)),
        actualCrossoverHz: Math.round(ch.crossover1.frequency.value),
        actualAbsorptionHz: Math.round(ch.absorption.frequency.value),
        pannerModel: ch.panner ? ch.panner.panningModel : 'omni-lfe',
        hasChannelFx: hasFx,
        compReductionDb: hasFx && ch.fx ? Number(Math.min(0, ch.fx.comp.reduction).toFixed(2)) : 0,
      });
    }
    const lfeCh = this.channels.get('LFE');
    return {
      active: this.active,
      inputGateLin: Number(this.inputGate.gain.value.toFixed(4)),
      ambienceGateLin: Number(this.ambienceInput.gain.value.toFixed(4)),
      convolverConnected: this.convolverConnected,
      customBrirConnected: this.customBrirConnected,
      matrixMode: this.matrixDirectMode ? 'default-steered' : 'custom-9x16',
      reverbWetLin: Number(this.reverbWetGain.gain.value.toFixed(4)),
      earlyRefMasterLin: Number(this.erMasterGain.gain.value.toFixed(4)),
      bassSubLin: Number(this.bassSubGain.gain.value.toFixed(4)),
      bassImpactLin: Number(this.bassImpactGain.gain.value.toFixed(4)),
      bassPunchLin: Number(this.bassPunchGain.gain.value.toFixed(4)),
      bassPunchFrontPeakDb: Number(this.bassPunchPeakFL.gain.value.toFixed(2)),
      bassHarmonicLin: Number(this.bassHarmonicGain.gain.value.toFixed(4)),
      busFCGainLin: Number(this.busFC.gain.value.toFixed(4)),
      busSL1GainLin: Number(this.busSL1.gain.value.toFixed(4)),
      lfeCrossoverHz: lfeCh ? Math.round(lfeCh.crossover1.frequency.value) : 0,
      audibleSpeakers,
      activeChannelFxCount,
      speakers,
    };
  }

  public dispose(): void {
    if (this.reverbDisconnectTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.reverbDisconnectTimer);
      this.reverbDisconnectTimer = null;
    }
    try {
      this.input.disconnect();
      this.inputGate.disconnect();
      this.harmonicsInput.disconnect();
      this.ambienceInput.disconnect();
      this.oscInput.disconnect();
      this.inputAnalyser?.disconnect();
      this.output.disconnect();
      this.oscGates.forEach((g) => g.disconnect());
      this.oscGates.clear();
      this.matrixNodes.forEach((row) => {
        Object.values(row).forEach((g) => g?.disconnect());
      });
      this.matrixNodes.clear();
      this.channels.forEach((c) => {
        c.feedGain.disconnect();
        c.inputTrimGain.disconnect();
        c.crossover1.disconnect();
        c.crossover2.disconnect();
        if (c.fx) {
          c.fx.hpf.disconnect();
          c.fx.lpf.disconnect();
          c.fx.eq.forEach((b) => b.disconnect());
          c.fx.comp.disconnect();
          c.fx.satPreGain.disconnect();
          c.fx.satShaper.disconnect();
          c.fx.satMakeup.disconnect();
        }
        c.channelGain.disconnect();
        c.delay.disconnect();
        c.absorption.disconnect();
        c.analyser?.disconnect();
        c.reverbSend.disconnect();
        c.panner?.disconnect();
        c.lfeOut?.disconnect();
      });
      this.channels.clear();
      this.irCache.clear();
    } catch {
      // ignore
    }
  }
}
