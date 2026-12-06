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
  createInitialSAREState,
  generate63Seats,
  SPEAKER_ORDER,
  WALL_MATERIALS,
} from '../data/sarePresets';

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

interface SpeakerChannelNodes {
  id: SpeakerId;
  feedGain: GainNode;
  crossover: BiquadFilterNode;
  channelGain: GainNode;
  delay: DelayNode;
  absorption: BiquadFilterNode;
  analyser: AnalyserNode;
  panner: PannerNode | null; // null for omnidirectional LFE subwoofer
  lfeOut: GainNode | null;
  reverbSend: GainNode;
}

/**
 * Generates a synthetic stereo room impulse response matching the auditorium's
 * approximate RT60, wall material frequency damping, and absorption coefficient.
 */
function buildCinemaImpulseResponse(
  ctx: BaseAudioContext,
  hall: HallConfig,
  quality: QualityMode
): AudioBuffer {
  const sr = ctx.sampleRate;
  const maxDur = quality === 'performance' ? 1.8 : quality === 'studio' ? 3.2 : 4.6;
  const duration = Math.max(0.22, Math.min(maxDur, hall.reverbTimeSec * 1.08));
  const length = Math.max(512, Math.floor(sr * duration));
  const buf = ctx.createBuffer(2, length, sr);
  const mat = WALL_MATERIALS[hall.wallMaterial] || WALL_MATERIALS['velvet-acoustic'];

  const decayLow = Math.max(0.16, hall.reverbTimeSec * (1.12 - mat.alphaLow * 0.28));
  const decayHigh = Math.max(0.10, hall.reverbTimeSec * (0.85 - mat.alphaHigh * 0.45));
  const tauLow = decayLow / 6.9;
  const tauHigh = decayHigh / 6.9;
  const lpAlpha = Math.max(0.08, Math.min(0.92, (mat.dampingCutoffHz / (sr * 0.5)) * 1.6));

  // Deterministic pseudo-random seed for repeatable crisp noise tail
  let seed = 1337 + Math.round(hall.widthM * 17 + hall.lengthM * 31 + hall.heightM * 13);
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    let lpState = 0;
    const preDelaySamp = Math.floor(
      Math.min(0.055, ((hall.widthM + hall.lengthM) * 0.25) / SPEED_OF_SOUND_MPS) * sr
    );

    // Sparse early diffusion spikes matching room geometry
    const spikeCount = hall.wallMaterial === 'open-air' ? 6 : 18;
    for (let s = 0; s < spikeCount; s++) {
      const tSec = 0.008 + (s / spikeCount) * Math.min(0.085, duration * 0.22);
      const idx = Math.floor(tSec * sr) + (ch === 1 ? (s % 3) * 19 : 0);
      if (idx < length) {
        const amp = (1 - hall.absorption * 0.65) * Math.pow(0.84, s) * (s % 2 === 0 ? 1 : -1) * 0.52;
        out[idx] += amp;
      }
    }

    for (let i = preDelaySamp; i < length; i++) {
      const t = (i - preDelaySamp) / sr;
      const white = rand();
      lpState += (white - lpState) * lpAlpha;
      const envLow = Math.exp(-t / tauLow);
      const envHigh = Math.exp(-t / tauHigh);
      const densityRamp = Math.min(1, t / 0.032);
      const sample = (lpState * envLow * 0.72 + (white - lpState) * envHigh * 0.28) * densityRamp;
      out[i] += sample * 0.22;
    }
  }

  // Normalize gentle energy ceiling so convolution never clips
  let peak = 0.001;
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i += 4) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
  }
  const scale = Math.min(1.0, 0.42 / peak);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i++) data[i] *= scale;
  }

  return buf;
}

/**
 * SONORA Acoustic Reality Engine (SARE 1.0)
 * Real 16-channel independent physically inspired Web Audio DSP processor.
 */
export class SAREAcousticEngine {
  private ctx: AudioContext;
  public readonly input: GainNode;
  public readonly output: GainNode;

  // Phase-aware stereo upmixer matrix buses
  private splitter: ChannelSplitterNode;
  private busL: GainNode;
  private busR: GainNode;
  private busCenter: GainNode;
  private busSideL: GainNode;
  private busSideR: GainNode;
  private busRearL: GainNode;
  private busRearR: GainNode;
  private busOverheadL: GainNode;
  private busOverheadR: GainNode;
  private busLfe: GainNode;

  private sideFilterL: BiquadFilterNode;
  private sideFilterR: BiquadFilterNode;
  private sideDecorrelateR: DelayNode;
  private rearDecorrelateL: DelayNode;
  private rearDecorrelateR: DelayNode;
  private overheadHpL: BiquadFilterNode;
  private overheadHpR: BiquadFilterNode;

  // 16 independent speaker DSP paths
  private channels = new Map<SpeakerId, SpeakerChannelNodes>();

  // Post-speaker sum, early reflections, room resonance, reverb, safety limiter
  private directSum: GainNode;
  private wetSendBus: GainNode;
  private erDelays: DelayNode[] = [];
  private erPans: StereoPannerNode[] = [];
  private erFilters: BiquadFilterNode[] = [];
  private erGain: GainNode;

  private modalW: BiquadFilterNode;
  private modalL: BiquadFilterNode;
  private modalH: BiquadFilterNode;

  private convolver: ConvolverNode;
  private reverbWetGain: GainNode;
  private irCache = new Map<string, AudioBuffer>();
  private activeIrKey = '';
  private safetyLimiter: DynamicsCompressorNode;

  // Reusable zero-GC buffers for reading 16 speaker analysers
  private timeBuf = new Float32Array(128);
  private freqBuf = new Uint8Array(64);

  private state: SAREState = createInitialSAREState();
  private latestAcoustics: ComputedSpeakerAcoustics[] = [];
  private listenerEar: Vec3 = { x: 0, y: 2.08, z: 10.5 };

  constructor(ctx: AudioContext, initialState?: SAREState) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();

    // Configure Web Audio listener at origin facing -Z (we position speakers relative to listenerEar)
    const listener = ctx.listener;
    const now = ctx.currentTime;
    if (listener.positionX) {
      listener.positionX.setValueAtTime(0, now);
      listener.positionY.setValueAtTime(0, now);
      listener.positionZ.setValueAtTime(0, now);
      listener.forwardX.setValueAtTime(0, now);
      listener.forwardY.setValueAtTime(0, now);
      listener.forwardZ.setValueAtTime(-1, now);
      listener.upX.setValueAtTime(0, now);
      listener.upY.setValueAtTime(1, now);
      listener.upZ.setValueAtTime(0, now);
    }

    // 1. Phase-aware Stereo -> 16-Channel Upmixer Matrix
    this.splitter = ctx.createChannelSplitter(2);
    this.input.connect(this.splitter);

    this.busL = ctx.createGain();
    this.busR = ctx.createGain();
    this.splitter.connect(this.busL, 0);
    this.splitter.connect(this.busR, 1);

    // Center = in-phase mono anchor (L + R) * 0.62
    this.busCenter = ctx.createGain();
    const cFromL = ctx.createGain();
    const cFromR = ctx.createGain();
    cFromL.gain.value = 0.62;
    cFromR.gain.value = 0.62;
    this.splitter.connect(cFromL, 0);
    this.splitter.connect(cFromR, 1);
    cFromL.connect(this.busCenter);
    cFromR.connect(this.busCenter);

    // Side Surround Left = L - 0.52*R (phase-aware ambient/stereo difference)
    this.busSideL = ctx.createGain();
    const sLL = ctx.createGain();
    const sLR = ctx.createGain();
    sLL.gain.value = 0.88;
    sLR.gain.value = -0.52;
    this.sideFilterL = ctx.createBiquadFilter();
    this.sideFilterL.type = 'lowpass';
    this.sideFilterL.frequency.value = 9800;
    this.splitter.connect(sLL, 0);
    this.splitter.connect(sLR, 1);
    sLL.connect(this.sideFilterL);
    sLR.connect(this.sideFilterL);
    this.sideFilterL.connect(this.busSideL);

    // Side Surround Right = R - 0.52*L with gentle 4.5ms decorrelation
    this.busSideR = ctx.createGain();
    const sRR = ctx.createGain();
    const sRL = ctx.createGain();
    sRR.gain.value = 0.88;
    sRL.gain.value = -0.52;
    this.sideFilterR = ctx.createBiquadFilter();
    this.sideFilterR.type = 'lowpass';
    this.sideFilterR.frequency.value = 9800;
    this.sideDecorrelateR = ctx.createDelay(0.05);
    this.sideDecorrelateR.delayTime.value = 0.0045;
    this.splitter.connect(sRR, 1);
    this.splitter.connect(sRL, 0);
    sRR.connect(this.sideFilterR);
    sRL.connect(this.sideFilterR);
    this.sideFilterR.connect(this.sideDecorrelateR);
    this.sideDecorrelateR.connect(this.busSideR);

    // Rear L/R: decorrelated ambient surround taps
    this.busRearL = ctx.createGain();
    this.busRearR = ctx.createGain();
    this.rearDecorrelateL = ctx.createDelay(0.06);
    this.rearDecorrelateR = ctx.createDelay(0.06);
    this.rearDecorrelateL.delayTime.value = 0.011;
    this.rearDecorrelateR.delayTime.value = 0.0155;
    this.busSideL.connect(this.rearDecorrelateL);
    this.busSideR.connect(this.rearDecorrelateR);
    this.rearDecorrelateL.connect(this.busRearL);
    this.rearDecorrelateR.connect(this.busRearR);

    // Overhead height extraction (air + upper harmonics band)
    this.busOverheadL = ctx.createGain();
    this.busOverheadR = ctx.createGain();
    this.overheadHpL = ctx.createBiquadFilter();
    this.overheadHpL.type = 'highpass';
    this.overheadHpL.frequency.value = 320;
    this.overheadHpL.Q.value = 0.65;
    this.overheadHpR = ctx.createBiquadFilter();
    this.overheadHpR.type = 'highpass';
    this.overheadHpR.frequency.value = 320;
    this.overheadHpR.Q.value = 0.65;
    this.busSideL.connect(this.overheadHpL);
    this.busSideR.connect(this.overheadHpR);
    this.overheadHpL.connect(this.busOverheadL);
    this.overheadHpR.connect(this.busOverheadR);

    // LFE mono summed bass (L + R) * 0.55
    this.busLfe = ctx.createGain();
    const lfeL = ctx.createGain();
    const lfeR = ctx.createGain();
    lfeL.gain.value = 0.55;
    lfeR.gain.value = 0.55;
    this.splitter.connect(lfeL, 0);
    this.splitter.connect(lfeR, 1);
    lfeL.connect(this.busLfe);
    lfeR.connect(this.busLfe);

    // Summing & Acoustic Environment Buses
    this.directSum = ctx.createGain();
    this.wetSendBus = ctx.createGain();
    this.wetSendBus.gain.value = 0.55;

    // 4-Tap Early Wall Reflections (Left Wall, Right Wall, Rear Wall, Ceiling)
    this.erGain = ctx.createGain();
    this.erGain.gain.value = 0.16;
    const erPanVals = [-0.78, 0.78, -0.25, 0.25];
    for (let i = 0; i < 4; i++) {
      const d = ctx.createDelay(0.25);
      d.delayTime.value = 0.012 + i * 0.007;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 3600;
      const p = ctx.createStereoPanner();
      p.pan.value = erPanVals[i];
      this.wetSendBus.connect(d);
      d.connect(f);
      f.connect(p);
      p.connect(this.erGain);
      this.erDelays.push(d);
      this.erFilters.push(f);
      this.erPans.push(p);
    }

    // Convolution Reverb Bus (fed strictly from post-speaker wetSendBus!)
    this.convolver = ctx.createConvolver();
    this.convolver.normalize = false;
    this.reverbWetGain = ctx.createGain();
    this.reverbWetGain.gain.value = 0.18;
    this.wetSendBus.connect(this.convolver);
    this.convolver.connect(this.reverbWetGain);

    // Approximate Axial Room Resonance (3 modal bands from W, L, H)
    this.modalW = ctx.createBiquadFilter();
    this.modalW.type = 'peaking';
    this.modalW.Q.value = 3.2;
    this.modalL = ctx.createBiquadFilter();
    this.modalL.type = 'peaking';
    this.modalL.Q.value = 3.5;
    this.modalH = ctx.createBiquadFilter();
    this.modalH.type = 'peaking';
    this.modalH.Q.value = 2.8;

    // Conservative Safety Limiter preventing output clipping across 16 summed channels
    this.safetyLimiter = ctx.createDynamicsCompressor();
    this.safetyLimiter.threshold.value = -1.2;
    this.safetyLimiter.knee.value = 3.0;
    this.safetyLimiter.ratio.value = 16;
    this.safetyLimiter.attack.value = 0.002;
    this.safetyLimiter.release.value = 0.09;

    const preModalSum = ctx.createGain();
    this.directSum.connect(preModalSum);
    this.erGain.connect(preModalSum);
    this.reverbWetGain.connect(preModalSum);

    preModalSum.connect(this.modalW);
    this.modalW.connect(this.modalL);
    this.modalL.connect(this.modalH);
    this.modalH.connect(this.safetyLimiter);
    this.safetyLimiter.connect(this.output);

    // 2. Build exactly 16 independent speaker DSP chains
    for (const id of SPEAKER_ORDER) {
      const feedGain = ctx.createGain();
      const sourceBus = this.getSourceBusForSpeaker(id);
      sourceBus.connect(feedGain);

      const crossover = ctx.createBiquadFilter();
      crossover.type = id === 'LFE' ? 'lowpass' : 'highpass';
      crossover.Q.value = 0.707;
      crossover.frequency.value = id === 'LFE' ? 85 : 80;

      const channelGain = ctx.createGain();
      channelGain.gain.value = 0;

      const delay = ctx.createDelay(0.35);
      delay.delayTime.value = 0.015;

      const absorption = ctx.createBiquadFilter();
      absorption.type = 'lowpass';
      absorption.Q.value = 0.55;
      absorption.frequency.value = id === 'LFE' ? 140 : 16000;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;

      const reverbSend = ctx.createGain();
      reverbSend.gain.value = id === 'LFE' ? 0.08 : 0.34;

      feedGain.connect(crossover);
      crossover.connect(channelGain);
      channelGain.connect(delay);
      delay.connect(absorption);
      absorption.connect(analyser);

      // Post-gain send to early reflections & reverb (zero signal if speaker is off/muted!)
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
        crossover,
        channelGain,
        delay,
        absorption,
        analyser,
        panner,
        lfeOut,
        reverbSend,
      });
    }

    this.applyState(initialState || createInitialSAREState(), true);
  }

  private getSourceBusForSpeaker(id: SpeakerId): GainNode {
    switch (id) {
      case 'FL':
        return this.busL;
      case 'FR':
        return this.busR;
      case 'FC':
        return this.busCenter;
      case 'SL1':
      case 'SL2':
      case 'SL3':
        return this.busSideL;
      case 'SR1':
      case 'SR2':
      case 'SR3':
        return this.busSideR;
      case 'RL':
        return this.busRearL;
      case 'RR':
        return this.busRearR;
      case 'OH_FL':
      case 'OH_RL':
        return this.busOverheadL;
      case 'OH_FR':
      case 'OH_RR':
        return this.busOverheadR;
      case 'LFE':
        return this.busLfe;
    }
  }

  private ensureImpulseResponse(hall: HallConfig, quality: QualityMode): void {
    const key = `${hall.wallMaterial}|${hall.reverbTimeSec.toFixed(2)}|${hall.absorption.toFixed(2)}|${Math.round(hall.widthM)}x${Math.round(hall.lengthM)}|${quality}`;
    if (key === this.activeIrKey) return;
    this.activeIrKey = key;

    let buf = this.irCache.get(key);
    if (!buf) {
      buf = buildCinemaImpulseResponse(this.ctx, hall, quality);
      // Cap cache at 16 IR buffers to keep RAM lean
      if (this.irCache.size >= 16) {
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
    const tc = immediate ? 0.001 : 0.042; // silky click-free interpolation across seat moves

    const seats = generate63Seats(next.hall);
    const activeSeat = seats.find((s) => s.id === next.selectedSeatId) || seats[31];
    this.listenerEar = activeSeat.earPos;

    // 1. Update stereo upmix matrix depth
    const widthNorm = Math.max(0, Math.min(1, next.upmixWidth / 100));
    const setParam = (p: AudioParam, val: number) => {
      if (immediate) p.setValueAtTime(val, now);
      else p.setTargetAtTime(val, now, tc);
    };

    setParam(this.busSideL.gain, 0.25 + widthNorm * 0.85);
    setParam(this.busSideR.gain, 0.25 + widthNorm * 0.85);
    setParam(this.busRearL.gain, 0.18 + widthNorm * 0.78);
    setParam(this.busRearR.gain, 0.18 + widthNorm * 0.78);
    setParam(this.busOverheadL.gain, 0.15 + widthNorm * 0.72);
    setParam(this.busOverheadR.gain, 0.15 + widthNorm * 0.72);

    // 2. Calculate real physical acoustics for all 16 speakers relative to selected seat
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

    // 3. Apply per-speaker DSP parameters smoothly
    for (let i = 0; i < next.speakers.length; i++) {
      const spk: VirtualSpeaker = next.speakers[i];
      const ac = acoustics[i];
      const node = this.channels.get(spk.id);
      if (!node) continue;

      const cxHz = Math.max(40, Math.min(220, spk.crossoverHz));
      setParam(node.crossover.frequency, cxHz);

      // Exact 0 linear gain when powered off / muted / non-soloed
      setParam(node.channelGain.gain, ac.isAudible ? ac.effectiveGainLinear : 0);

      // True propagation delay (distance / 343 m/s) + manual alignment delay
      const delaySec = Math.max(0, Math.min(0.34, ac.totalDelayMs / 1000));
      setParam(node.delay.delayTime, delaySec);

      // Frequency-dependent air + off-axis absorption filter
      const cutoff = spk.id === 'LFE' ? Math.max(55, cxHz * 1.35) : ac.airAbsorptionHz;
      setParam(node.absorption.frequency, cutoff);

      // Reverb send proportional to distance (farther speakers sound more diffused in hall)
      const revSend =
        !ac.isAudible
          ? 0
          : spk.id === 'LFE'
            ? 0.04
            : Math.min(0.65, 0.18 + ac.distanceM * 0.014);
      setParam(node.reverbSend.gain, revSend);

      // Update HRTF / equalpower 3D position relative to listener ear
      if (node.panner) {
        const targetModel: PanningModelType = useHrtf ? 'HRTF' : 'equalpower';
        if (node.panner.panningModel !== targetModel) {
          node.panner.panningModel = targetModel;
        }
        // Normalize direction onto unit sphere (radius 2.2m) so HRTF azimuth & elevation are crisp
        const rx = spk.position.x - this.listenerEar.x;
        const ry = spk.position.y - this.listenerEar.y;
        const rz = spk.position.z - this.listenerEar.z;
        const mag = Math.max(0.01, Math.hypot(rx, ry, rz));
        const scale = 2.2 / mag;
        if (node.panner.positionX) {
          setParam(node.panner.positionX, rx * scale);
          setParam(node.panner.positionY, ry * scale);
          setParam(node.panner.positionZ, rz * scale);
        } else {
          node.panner.setPosition(rx * scale, ry * scale, rz * scale);
        }
      }
    }

    // 4. Update Early Wall Reflections from actual seat-to-wall distances (343 m/s)
    const hw = next.hall.widthM / 2;
    const mat = WALL_MATERIALS[next.hall.wallMaterial] || WALL_MATERIALS['velvet-acoustic'];
    const dLeft = Math.max(0.5, this.listenerEar.x + hw) * 2;
    const dRight = Math.max(0.5, hw - this.listenerEar.x) * 2;
    const dRear = Math.max(0.8, next.hall.lengthM - this.listenerEar.z) * 2;
    const dCeil = Math.max(0.8, next.hall.heightM - this.listenerEar.y) * 2;
    const wallDelays = [dLeft, dRight, dRear, dCeil].map((d) =>
      Math.max(0.003, Math.min(0.24, d / SPEED_OF_SOUND_MPS))
    );
    for (let i = 0; i < 4; i++) {
      setParam(this.erDelays[i].delayTime, wallDelays[i]);
      setParam(
        this.erFilters[i].frequency,
        Math.max(900, mat.dampingCutoffHz * (1.15 - next.hall.absorption * 0.55))
      );
    }
    const erLevel =
      !anyAudible || next.hall.wallMaterial === 'open-air'
        ? 0
        : next.hall.reflectionStrength * (1 - next.hall.absorption * 0.62) * 0.34;
    setParam(this.erGain.gain, erLevel);

    // 5. Approximate Axial Room Resonance (first audible harmonic of W, L, H at 343 m/s)
    const modeFreq = (dim: number) => {
      let f = SPEED_OF_SOUND_MPS / Math.max(2, 2 * dim);
      while (f < 38) f *= 2;
      return Math.min(240, f);
    };
    const resDb = next.hall.roomResonance * (1 - next.hall.absorption * 0.55) * 3.2;
    setParam(this.modalW.frequency, modeFreq(next.hall.widthM));
    setParam(this.modalW.gain, resDb);
    setParam(this.modalL.frequency, modeFreq(next.hall.lengthM));
    setParam(this.modalL.gain, resDb * 0.85);
    setParam(this.modalH.frequency, modeFreq(next.hall.heightM));
    setParam(this.modalH.gain, resDb * 0.7);

    // 6. Convolution Reverb IR & Wet Mix (silence cleanly when all 16 speakers are off)
    this.ensureImpulseResponse(next.hall, next.quality);
    const revWet = !anyAudible ? 0 : next.hall.reverbMix * (next.quality === 'performance' ? 0.75 : 1.0);
    setParam(this.reverbWetGain.gain, revWet);

    return acoustics;
  }

  public getLatestAcoustics(): ComputedSpeakerAcoustics[] {
    return this.latestAcoustics;
  }

  public getState(): SAREState {
    return this.state;
  }

  /**
   * Reads real per-speaker RMS & 3-band spectral energy directly from each
   * speaker's independent Web Audio AnalyserNode (zero fake animation!).
   */
  public readSpeakerMeters(): SpeakerLiveMeter[] {
    const out: SpeakerLiveMeter[] = [];
    for (let i = 0; i < SPEAKER_ORDER.length; i++) {
      const id = SPEAKER_ORDER[i];
      const node = this.channels.get(id);
      const ac = this.latestAcoustics[i];
      const isAudible = Boolean(ac?.isAudible);

      if (!node || !isAudible) {
        out.push({
          id,
          rms: 0,
          db: -80,
          bass: 0,
          mid: 0,
          high: 0,
          dominantBand: id === 'LFE' ? 'bass' : 'mid',
          isAudible: false,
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
      // 64 bins over Nyquist (~24kHz -> ~375Hz per bin)
      const bass = ((this.freqBuf[0] + this.freqBuf[1]) / 510) * (id === 'LFE' ? 1.35 : 1.0);
      let midSum = 0;
      for (let b = 2; b < 14; b++) midSum += this.freqBuf[b];
      const mid = midSum / (12 * 255);
      let highSum = 0;
      for (let b = 14; b < 46; b++) highSum += this.freqBuf[b];
      const high = highSum / (32 * 255);

      const dominantBand: 'bass' | 'mid' | 'high' =
        id === 'LFE' || bass >= mid * 1.15 && bass >= high * 1.15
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

  public dispose(): void {
    try {
      this.input.disconnect();
      this.output.disconnect();
      this.channels.forEach((c) => {
        c.feedGain.disconnect();
        c.crossover.disconnect();
        c.channelGain.disconnect();
        c.delay.disconnect();
        c.absorption.disconnect();
        c.analyser.disconnect();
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
