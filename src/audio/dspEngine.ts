import {
  BitDepth,
  DelayDivision,
  DemoDegradation,
  DSPParams,
  EQ32_FREQUENCIES,
  InputMode,
  LiveMeters,
  ReverbEnvironment,
  SpeakerLayout,
  SpectralSnapshot,
  TargetSampleRate,
} from '../types/audio';
import { CALIBRATION_PROFILES, DEFAULT_DSP_PARAMS } from '../data/presets';
import { getDenoiseWorkletUrl } from './denoiseWorklet';
import { generateDemoMusicBuffer } from './demoSynth';
import { generateImpulseResponse } from './impulseResponse';
import { encodeAudioBufferToWav, encodeCompactMonoWavBase64, encodeStereoToWav } from './wavEncoder';
import { SAREAcousticEngine, SpeakerLiveMeter } from './sareEngine';
import { ComputedSpeakerAcoustics, SAREState } from '../types/sare';
import { createInitialSAREState } from '../data/sarePresets';

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

function gainToDb(gain: number): number {
  return 20 * Math.log10(Math.max(1e-5, gain));
}

function divisionToBeats(div: DelayDivision): number {
  switch (div) {
    case '1/8':
      return 0.5;
    case '1/4':
      return 1.0;
    case '3/8':
      return 0.75; // dotted 1/8 feel
    case '1/2':
      return 2.0;
  }
}

function layoutSurroundSpread(layout: SpeakerLayout): { widthBoost: number; haasMs: number; haasGain: number } {
  switch (layout) {
    case 'stereo':
      return { widthBoost: 1.0, haasMs: 0, haasGain: 0 };
    case 'nearfield':
      return { widthBoost: 0.96, haasMs: 4, haasGain: 0.08 };
    case 'front-stage':
      return { widthBoost: 1.14, haasMs: 9, haasGain: 0.14 };
    case 'surround-51':
      return { widthBoost: 1.28, haasMs: 14, haasGain: 0.22 };
    case 'immersion-71':
      return { widthBoost: 1.44, haasMs: 21, haasGain: 0.30 };
  }
}

function createTubeExciterCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const k = 1 + drive * 14;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    const asym = x + 0.18 * drive * x * x;
    curve[i] = Math.tanh(asym * k) / Math.tanh(k);
  }
  return curve;
}

function createSubHarmonicCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const k = 1 + amount * 6;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh((x + 0.25 * x * Math.abs(x)) * k) / Math.tanh(k);
  }
  return curve;
}

function setPannerSpherical(
  panner: PannerNode,
  azimuthDeg: number,
  elevationDeg: number,
  depthMeters: number,
  now: number,
  immediate = false
): void {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const r = Math.max(0.5, Math.min(8.0, depthMeters));
  // Web Audio right-handed coordinate system: -Z is front, +X is right, +Y is up
  const x = r * Math.cos(el) * Math.sin(az);
  const y = r * Math.sin(el);
  const z = -r * Math.cos(el) * Math.cos(az);

  if (panner.positionX) {
    if (immediate) {
      panner.positionX.setValueAtTime(x, now);
      panner.positionY.setValueAtTime(y, now);
      panner.positionZ.setValueAtTime(z, now);
    } else {
      panner.positionX.setTargetAtTime(x, now, 0.025);
      panner.positionY.setTargetAtTime(y, now, 0.025);
      panner.positionZ.setTargetAtTime(z, now, 0.025);
    }
  } else {
    panner.setPosition(x, y, z);
  }
}

interface DSPChainNodes {
  input: GainNode;
  output: GainNode;
  hp1: BiquadFilterNode;
  hp2: BiquadFilterNode;
  hum1: BiquadFilterNode;
  hum2: BiquadFilterNode;
  hum3: BiquadFilterNode;
  denoiseNode: AudioWorkletNode | GainNode;
  isWorkletDenoiser: boolean;
  hissShelf: BiquadFilterNode;
  exciterHp: BiquadFilterNode;
  exciterShaper: WaveShaperNode;
  exciterCleanHp: BiquadFilterNode;
  exciterGain: GainNode;
  subLp: BiquadFilterNode;
  subShaper: WaveShaperNode;
  subBp: BiquadFilterNode;
  subGain: GainNode;
  clarityPeak: BiquadFilterNode;
  airShelf: BiquadFilterNode;
  // 32-Band ISO Graphic Equalizer
  eq32Nodes: BiquadFilterNode[];
  // DJ FX: Sub-Bass Punch
  punchShelf: BiquadFilterNode;
  punchPeak: BiquadFilterNode;
  // Dynamics
  compressor: DynamicsCompressorNode;
  // M/S Stereo Width & Vocal Enhancer / Isolator
  msMidGain: GainNode;
  msSideGain: GainNode;
  vocalMidLow: BiquadFilterNode;
  vocalMidHigh: BiquadFilterNode;
  // Beat-Synced Echo / Delay
  echoDelay: DelayNode;
  echoFeedback: GainNode;
  echoWet: GainNode;
  // Synthetic IR Convolver Reverb
  convolver: ConvolverNode;
  reverbDry: GainNode;
  reverbWet: GainNode;
  activeReverbEnv: ReverbEnvironment;
  // Boom 3D HRTF Spatializer + Virtual Surround Haas
  panner: PannerNode;
  spatialDry: GainNode;
  spatialWet: GainNode;
  haasDelayL: DelayNode;
  haasDelayR: DelayNode;
  haasGain: GainNode;
  // Output Device Calibration
  calLow: BiquadFilterNode;
  calMid: BiquadFilterNode;
  calHigh: BiquadFilterNode;
  // Poweramp Lossless Tone & Balance
  toneBass: BiquadFilterNode;
  toneTreble: BiquadFilterNode;
  balanceNode: StereoPannerNode | null;
  // Output & Limiter
  outputTrim: GainNode;
  limiter: DynamicsCompressorNode;
}

function buildDSPChain(
  ctx: BaseAudioContext,
  useWorklet: boolean,
  irCache: Map<Exclude<ReverbEnvironment, 'dry'>, AudioBuffer>
): DSPChainNodes {
  const input = ctx.createGain();
  const output = ctx.createGain();

  // 1. 24 dB/oct dual-stage High-Pass Rumble Filter
  const hp1 = ctx.createBiquadFilter();
  hp1.type = 'highpass';
  hp1.Q.value = 0.707;
  const hp2 = ctx.createBiquadFilter();
  hp2.type = 'highpass';
  hp2.Q.value = 0.707;

  // 2. De-Hum 3-harmonic notch bank
  const hum1 = ctx.createBiquadFilter();
  hum1.type = 'peaking';
  hum1.Q.value = 18;
  const hum2 = ctx.createBiquadFilter();
  hum2.type = 'peaking';
  hum2.Q.value = 16;
  const hum3 = ctx.createBiquadFilter();
  hum3.type = 'peaking';
  hum3.Q.value = 14;

  // 3. Adaptive Spectral/Wiener Noise Reduction Worklet
  let denoiseNode: AudioWorkletNode | GainNode;
  let isWorkletDenoiser = false;
  if (useWorklet && typeof AudioWorkletNode !== 'undefined') {
    try {
      denoiseNode = new AudioWorkletNode(ctx, 'sonora-denoise-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      isWorkletDenoiser = true;
    } catch {
      denoiseNode = ctx.createGain();
    }
  } else {
    denoiseNode = ctx.createGain();
  }

  const hissShelf = ctx.createBiquadFilter();
  hissShelf.type = 'highshelf';
  hissShelf.frequency.value = 7800;

  // 4. Parallel Harmonic Exciter (Bandwidth Extension / Upscaling)
  const exciterSum = ctx.createGain();
  const exciterHp = ctx.createBiquadFilter();
  exciterHp.type = 'highpass';
  exciterHp.Q.value = 0.9;
  const exciterShaper = ctx.createWaveShaper();
  exciterShaper.oversample = '4x';
  exciterShaper.curve = createTubeExciterCurve(0.45);
  const exciterCleanHp = ctx.createBiquadFilter();
  exciterCleanHp.type = 'highpass';
  exciterCleanHp.Q.value = 0.7;
  const exciterGain = ctx.createGain();

  // 5. Parallel Sub-Harmonic Bass Reconstructor
  const subLp = ctx.createBiquadFilter();
  subLp.type = 'lowpass';
  subLp.frequency.value = 115;
  subLp.Q.value = 0.7;
  const subShaper = ctx.createWaveShaper();
  subShaper.oversample = '2x';
  subShaper.curve = createSubHarmonicCurve(0.3);
  const subBp = ctx.createBiquadFilter();
  subBp.type = 'bandpass';
  subBp.frequency.value = 72;
  subBp.Q.value = 0.85;
  const subGain = ctx.createGain();

  // 6. Presence Clarity & Air Shelf
  const clarityPeak = ctx.createBiquadFilter();
  clarityPeak.type = 'peaking';
  clarityPeak.frequency.value = 3200;
  clarityPeak.Q.value = 0.9;

  const airShelf = ctx.createBiquadFilter();
  airShelf.type = 'highshelf';
  airShelf.frequency.value = 11200;

  // 7. DeskFX 32-Band ISO 1/3-Octave Graphic Equalizer
  const eq32Nodes: BiquadFilterNode[] = EQ32_FREQUENCIES.map((freq, idx) => {
    const f = ctx.createBiquadFilter();
    f.frequency.value = Math.min(ctx.sampleRate * 0.46, freq);
    if (idx === 0) {
      f.type = 'lowshelf';
    } else if (idx === EQ32_FREQUENCIES.length - 1) {
      f.type = 'highshelf';
    } else {
      f.type = 'peaking';
      f.Q.value = 4.3; // ISO 1/3-octave bandwidth
    }
    f.gain.value = 0;
    return f;
  });

  // 8. Sub-Bass Punch Synthesizer
  const punchShelf = ctx.createBiquadFilter();
  punchShelf.type = 'lowshelf';
  punchShelf.frequency.value = 48;
  const punchPeak = ctx.createBiquadFilter();
  punchPeak.type = 'peaking';
  punchPeak.frequency.value = 64;
  punchPeak.Q.value = 1.3;

  // 9. Glue Dynamics Compressor
  const compressor = ctx.createDynamicsCompressor();
  compressor.knee.value = 12;
  compressor.attack.value = 0.012;
  compressor.release.value = 0.16;

  // 10. True Mid-Side Stereo Matrix + Center-Channel Vocal Enhancer / Isolator
  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);

  const halfLToMid = ctx.createGain();
  halfLToMid.gain.value = 0.5;
  const halfRToMid = ctx.createGain();
  halfRToMid.gain.value = 0.5;
  const halfLToSide = ctx.createGain();
  halfLToSide.gain.value = 0.5;
  const negHalfRToSide = ctx.createGain();
  negHalfRToSide.gain.value = -0.5;

  const msMidGain = ctx.createGain();
  msMidGain.gain.value = 1;
  const vocalMidLow = ctx.createBiquadFilter();
  vocalMidLow.type = 'peaking';
  vocalMidLow.frequency.value = 1150;
  vocalMidLow.Q.value = 0.85;
  const vocalMidHigh = ctx.createBiquadFilter();
  vocalMidHigh.type = 'peaking';
  vocalMidHigh.frequency.value = 3100;
  vocalMidHigh.Q.value = 1.0;

  const msSideGain = ctx.createGain();
  msSideGain.gain.value = 1;
  const negSide = ctx.createGain();
  negSide.gain.value = -1;

  // 11. VirtualDJ Beat-Synced Dub Echo / Delay
  const echoSum = ctx.createGain();
  const echoDelay = ctx.createDelay(2.5);
  echoDelay.delayTime.value = 0.545;
  const echoLp = ctx.createBiquadFilter();
  echoLp.type = 'lowpass';
  echoLp.frequency.value = 3600;
  const echoHp = ctx.createBiquadFilter();
  echoHp.type = 'highpass';
  echoHp.frequency.value = 240;
  const echoFeedback = ctx.createGain();
  echoFeedback.gain.value = 0;
  const echoWet = ctx.createGain();
  echoWet.gain.value = 0;

  // 12. Synthetic Impulse Response ConvolverNode Reverb
  const reverbSum = ctx.createGain();
  const convolver = ctx.createConvolver();
  // Initialize with a tiny silent buffer until an environment is chosen
  convolver.buffer = ctx.createBuffer(2, 64, ctx.sampleRate);
  const reverbDry = ctx.createGain();
  reverbDry.gain.value = 1;
  const reverbWet = ctx.createGain();
  reverbWet.gain.value = 0;

  // Pre-seed cache reference (lazy filled on env change)
  void irCache;

  // 13. Boom 3D HRTF Spatial Panner + Virtual Surround Haas Crossfeed
  const spatialSum = ctx.createGain();
  const spatialDry = ctx.createGain();
  spatialDry.gain.value = 1;
  const spatialWet = ctx.createGain();
  spatialWet.gain.value = 0;

  const panner = ctx.createPanner();
  panner.panningModel = 'HRTF';
  panner.distanceModel = 'inverse';
  panner.refDistance = 1.0;
  panner.maxDistance = 100;
  panner.rolloffFactor = 0.55;
  panner.coneInnerAngle = 360;
  panner.coneOuterAngle = 360;
  panner.coneOuterGain = 1;

  // Subtle virtual surround micro-delay crossfeed
  const haasSplit = ctx.createChannelSplitter(2);
  const haasMerge = ctx.createChannelMerger(2);
  const haasDelayL = ctx.createDelay(0.05);
  const haasDelayR = ctx.createDelay(0.05);
  const haasGain = ctx.createGain();
  haasGain.gain.value = 0;
  const haasLp = ctx.createBiquadFilter();
  haasLp.type = 'lowpass';
  haasLp.frequency.value = 6500;

  // 14. Output Device Calibration EQ
  const calLow = ctx.createBiquadFilter();
  calLow.type = 'lowshelf';
  calLow.frequency.value = 95;
  const calMid = ctx.createBiquadFilter();
  calMid.type = 'peaking';
  calMid.frequency.value = 2800;
  calMid.Q.value = 0.9;
  const calHigh = ctx.createBiquadFilter();
  calHigh.type = 'highshelf';
  calHigh.frequency.value = 11000;

  // 15. Output Gain Trim & Brickwall Limiter
  const outputTrim = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  limiter.ratio.value = 20;
  limiter.knee.value = 1.5;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.06;

  // Wire cleanup serial path
  input.connect(hp1);
  hp1.connect(hp2);
  hp2.connect(hum1);
  hum1.connect(hum2);
  hum2.connect(hum3);
  hum3.connect(denoiseNode);
  denoiseNode.connect(hissShelf);

  // Split dry + parallel exciter + parallel sub-harmonic reconstructor
  hissShelf.connect(exciterSum);

  hissShelf.connect(exciterHp);
  exciterHp.connect(exciterShaper);
  exciterShaper.connect(exciterCleanHp);
  exciterCleanHp.connect(exciterGain);
  exciterGain.connect(exciterSum);

  hissShelf.connect(subLp);
  subLp.connect(subShaper);
  subShaper.connect(subBp);
  subBp.connect(subGain);
  subGain.connect(exciterSum);

  // Clarity, Air -> Cascade 32-Band ISO Graphic EQ -> Sub-Bass Punch -> Compressor
  exciterSum.connect(clarityPeak);
  clarityPeak.connect(airShelf);
  let cursor: AudioNode = airShelf;
  for (const band of eq32Nodes) {
    cursor.connect(band);
    cursor = band;
  }
  cursor.connect(punchShelf);
  punchShelf.connect(punchPeak);
  punchPeak.connect(compressor);

  // M/S Stereo Width & Center Vocal Filter
  compressor.connect(splitter);
  splitter.connect(halfLToMid, 0);
  splitter.connect(halfRToMid, 1);
  halfLToMid.connect(vocalMidLow);
  halfRToMid.connect(vocalMidLow);
  vocalMidLow.connect(vocalMidHigh);
  vocalMidHigh.connect(msMidGain);

  splitter.connect(halfLToSide, 0);
  splitter.connect(negHalfRToSide, 1);
  halfLToSide.connect(msSideGain);
  negHalfRToSide.connect(msSideGain);

  msMidGain.connect(merger, 0, 0);
  msSideGain.connect(merger, 0, 0);

  msMidGain.connect(merger, 0, 1);
  msSideGain.connect(negSide);
  negSide.connect(merger, 0, 1);

  // Beat-Synced Echo / Delay
  merger.connect(echoSum);
  merger.connect(echoDelay);
  echoDelay.connect(echoLp);
  echoLp.connect(echoHp);
  echoHp.connect(echoFeedback);
  echoFeedback.connect(echoDelay);
  echoHp.connect(echoWet);
  echoWet.connect(echoSum);

  // Synthetic IR Reverb
  echoSum.connect(reverbDry);
  reverbDry.connect(reverbSum);
  echoSum.connect(convolver);
  convolver.connect(reverbWet);
  reverbWet.connect(reverbSum);

  // Boom 3D HRTF Spatializer + Virtual Surround Haas
  reverbSum.connect(spatialDry);
  spatialDry.connect(spatialSum);

  reverbSum.connect(panner);
  panner.connect(spatialWet);
  spatialWet.connect(spatialSum);

  // Cross-fed Haas micro-delay adds authentic surround spaciousness
  reverbSum.connect(haasSplit);
  haasSplit.connect(haasDelayL, 1); // cross R -> delayed L
  haasSplit.connect(haasDelayR, 0); // cross L -> delayed R
  haasDelayL.connect(haasMerge, 0, 0);
  haasDelayR.connect(haasMerge, 0, 1);
  haasMerge.connect(haasLp);
  haasLp.connect(haasGain);
  haasGain.connect(spatialSum);

  // Poweramp Lossless Tone Shelves & L/R Balance
  const toneBass = ctx.createBiquadFilter();
  toneBass.type = 'lowshelf';
  toneBass.frequency.value = 90;
  const toneTreble = ctx.createBiquadFilter();
  toneTreble.type = 'highshelf';
  toneTreble.frequency.value = 8500;
  const balanceNode = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

  // Output Device Calibration -> Tone -> Balance -> Trim -> Limiter -> Output
  spatialSum.connect(calLow);
  calLow.connect(calMid);
  calMid.connect(calHigh);
  calHigh.connect(toneBass);
  toneBass.connect(toneTreble);
  if (balanceNode) {
    toneTreble.connect(balanceNode);
    balanceNode.connect(outputTrim);
  } else {
    toneTreble.connect(outputTrim);
  }
  outputTrim.connect(limiter);
  limiter.connect(output);

  return {
    input,
    output,
    hp1,
    hp2,
    hum1,
    hum2,
    hum3,
    denoiseNode,
    isWorkletDenoiser,
    hissShelf,
    exciterHp,
    exciterShaper,
    exciterCleanHp,
    exciterGain,
    subLp,
    subShaper,
    subBp,
    subGain,
    clarityPeak,
    airShelf,
    eq32Nodes,
    punchShelf,
    punchPeak,
    compressor,
    msMidGain,
    msSideGain,
    vocalMidLow,
    vocalMidHigh,
    echoDelay,
    echoFeedback,
    echoWet,
    convolver,
    reverbDry,
    reverbWet,
    activeReverbEnv: 'dry',
    panner,
    spatialDry,
    spatialWet,
    haasDelayL,
    haasDelayR,
    haasGain,
    calLow,
    calMid,
    calHigh,
    toneBass,
    toneTreble,
    balanceNode,
    outputTrim,
    limiter,
  };
}

function applyParamsToChain(
  ctx: BaseAudioContext,
  chain: DSPChainNodes,
  params: DSPParams,
  irCache: Map<Exclude<ReverbEnvironment, 'dry'>, AudioBuffer>,
  now: number,
  immediate = false,
  skipPannerPos = false,
  replayGainDb = 0
): void {
  const setParam = (p: AudioParam, value: number, tc = 0.025) => {
    if (immediate) {
      p.setValueAtTime(value, now);
    } else {
      p.setTargetAtTime(value, now, tc);
    }
  };

  setParam(chain.hp1.frequency, params.highPassHz);
  setParam(chain.hp2.frequency, params.highPassHz);

  // De-Hum harmonic notch bank
  const baseHum = params.deHumMode === '50hz' ? 50 : 60;
  const humActive = params.deHumMode !== 'off' && params.deHumAmount > 0;
  const humCutDb = humActive ? -(params.deHumAmount / 100) * 28 : 0;
  setParam(chain.hum1.frequency, baseHum);
  setParam(chain.hum1.gain, humCutDb);
  setParam(chain.hum2.frequency, baseHum * 2);
  setParam(chain.hum2.gain, humCutDb * 0.65);
  setParam(chain.hum3.frequency, baseHum * 3);
  setParam(chain.hum3.gain, humCutDb * 0.4);

  // Worklet denoiser parameters
  if (chain.isWorkletDenoiser && chain.denoiseNode instanceof AudioWorkletNode) {
    const pRed = chain.denoiseNode.parameters.get('reduction');
    const pThresh = chain.denoiseNode.parameters.get('thresholdDb');
    const pHiss = chain.denoiseNode.parameters.get('hissSmooth');
    const pEn = chain.denoiseNode.parameters.get('enabled');
    if (pRed) setParam(pRed, params.noiseReduction / 100);
    if (pThresh) setParam(pThresh, params.noiseGateThreshold);
    if (pHiss) setParam(pHiss, params.hissSmooth / 100);
    if (pEn) setParam(pEn, 1);
  }

  setParam(chain.hissShelf.gain, -(params.hissSmooth / 100) * 4.5);

  // Harmonic Exciter (Upscaler)
  const driveNorm = params.exciterDrive / 100;
  setParam(chain.exciterHp.frequency, params.exciterFreq);
  setParam(chain.exciterCleanHp.frequency, Math.min(12000, params.exciterFreq * 1.35));
  chain.exciterShaper.curve = createTubeExciterCurve(driveNorm);
  setParam(chain.exciterGain.gain, driveNorm * 0.42);

  // Sub-Harmonic Bass Reconstructor
  const subNorm = params.subHarmonic / 100;
  chain.subShaper.curve = createSubHarmonicCurve(subNorm);
  setParam(chain.subGain.gain, subNorm * 0.34);

  // Clarity & Air Shelf
  setParam(chain.clarityPeak.gain, (params.clarityAmount / 100) * 4.2);
  setParam(chain.airShelf.gain, params.airBoostDb);

  // 32-Band ISO Graphic Equalizer
  for (let i = 0; i < chain.eq32Nodes.length; i++) {
    const g = params.eq32[i] ?? 0;
    setParam(chain.eq32Nodes[i].gain, g, 0.03);
  }

  // Sub-Bass Punch Synthesizer
  const punchNorm = params.subBassPunch / 100;
  setParam(chain.punchShelf.gain, punchNorm * 6.0);
  setParam(chain.punchPeak.gain, punchNorm * 4.5);

  // Glue Compressor (Concert Mode applies slightly tighter loudness glue)
  const compThresh = params.concertMode ? Math.min(params.compThreshold, -22) : params.compThreshold;
  const compRatio = params.concertMode ? Math.max(params.compRatio, 3.2) : params.compRatio;
  setParam(chain.compressor.threshold, compThresh);
  setParam(chain.compressor.ratio, Math.max(1, compRatio));

  // Mid-Side Stereo Width + Vocal Enhancer / Isolator
  const vocalNorm = params.vocalEnhance / 100; // -1 to +1
  const layoutInfo = params.spatialEnabled
    ? layoutSurroundSpread(params.speakerLayout)
    : { widthBoost: 1.0, haasMs: 0, haasGain: 0 };

  let width = (params.stereoWidth / 100) * layoutInfo.widthBoost;
  let midScale = 1 - Math.max(0, width - 1) * 0.14;

  if (vocalNorm > 0) {
    // Isolate / boost center vocals, gently reduce side clutter
    width *= 1 - vocalNorm * 0.42;
    midScale *= 1 + vocalNorm * 0.25;
  } else if (vocalNorm < 0) {
    // Karaoke / dip center vocals
    midScale *= Math.max(0.18, 1 + vocalNorm * 0.78);
  }

  setParam(chain.msSideGain.gain, Math.max(0, Math.min(2.2, width)));
  setParam(chain.msMidGain.gain, Math.max(0.15, Math.min(1.6, midScale)));
  setParam(chain.vocalMidLow.gain, vocalNorm * 4.5);
  setParam(chain.vocalMidHigh.gain, vocalNorm * 5.2);

  // Beat-Synced Echo / Delay
  const secPerBeat = 60 / Math.max(60, Math.min(180, params.echoBpm));
  const delaySec = Math.min(2.4, Math.max(0.06, secPerBeat * divisionToBeats(params.echoDivision)));
  setParam(chain.echoDelay.delayTime, delaySec, 0.045);
  setParam(chain.echoFeedback.gain, params.echoEnabled ? (params.echoFeedback / 100) * 0.85 : 0);
  setParam(chain.echoWet.gain, params.echoEnabled ? (params.echoMix / 100) * 0.78 : 0);

  // Synthetic IR Convolver Reverb
  if (params.reverbEnv !== chain.activeReverbEnv) {
    chain.activeReverbEnv = params.reverbEnv;
    if (params.reverbEnv !== 'dry') {
      let ir = irCache.get(params.reverbEnv);
      if (!ir || ir.sampleRate !== ctx.sampleRate) {
        ir = generateImpulseResponse(ctx, params.reverbEnv);
        irCache.set(params.reverbEnv, ir);
      }
      chain.convolver.buffer = ir;
    }
  }
  const revWet = params.reverbEnv === 'dry' ? 0 : (params.reverbMix / 100) * 0.92;
  setParam(chain.reverbDry.gain, 1 - revWet * 0.35, 0.04);
  setParam(chain.reverbWet.gain, revWet, 0.04);

  // Boom 3D HRTF Spatial Engine
  const spMix = params.spatialEnabled ? params.spatialMix / 100 : 0;
  // Boost wet panner makeup slightly to compensate for HRTF distance attenuation
  const depthMakeup = 1 + Math.max(0, params.spatialDepth - 1) * 0.28;
  setParam(chain.spatialDry.gain, 1 - spMix, 0.035);
  setParam(chain.spatialWet.gain, spMix * depthMakeup, 0.035);

  if (!skipPannerPos) {
    setPannerSpherical(
      chain.panner,
      params.spatialAzimuth,
      params.spatialElevation,
      params.spatialDepth,
      now,
      immediate
    );
  }

  // Virtual Surround Haas crossfeed (disabled during 8D Auto-Orbit so orbit focus stays pinpoint)
  const haasActive = params.spatialEnabled && !params.orbit8DEnabled && layoutInfo.haasGain > 0;
  setParam(chain.haasDelayL.delayTime, layoutInfo.haasMs / 1000, 0.04);
  setParam(chain.haasDelayR.delayTime, (layoutInfo.haasMs * 1.18) / 1000, 0.04);
  setParam(chain.haasGain.gain, haasActive ? layoutInfo.haasGain * spMix : 0, 0.04);

  // Output Device Calibration EQ
  const cal = CALIBRATION_PROFILES[params.calibrationDevice] || CALIBRATION_PROFILES.none;
  setParam(chain.calLow.gain, cal.lowDb);
  setParam(chain.calMid.gain, cal.midDb);
  setParam(chain.calHigh.gain, cal.highDb);

  // Poweramp Lossless Tone Bass/Treble & L/R Balance
  setParam(chain.toneBass.gain, params.toneBassDb);
  setParam(chain.toneTreble.gain, params.toneTrebleDb);
  if (chain.balanceNode) {
    setParam(chain.balanceNode.pan, Math.max(-1, Math.min(1, params.balance)));
  }

  // DVC Preamp + ReplayGain + Output Trim + Concert Mode loudness
  const rgOffset = params.replayGainEnabled ? replayGainDb : 0;
  const outDb = params.preampDb + rgOffset + params.outputGainDb + (params.concertMode ? 1.4 : 0);
  setParam(chain.outputTrim.gain, dbToGain(Math.max(-24, Math.min(18, outDb))));
  setParam(chain.limiter.threshold, params.limiterCeilingDb);
}

export class SonoraDSPEngine {
  private ctx: AudioContext | null = null;
  private workletLoaded = false;
  private irCache = new Map<Exclude<ReverbEnvironment, 'dry'>, AudioBuffer>();

  private sourceBus: GainNode | null = null;
  private demoFilter: BiquadFilterNode | null = null;
  private noiseSource: AudioBufferSourceNode | null = null;
  private noiseGain: GainNode | null = null;
  private humOsc1: OscillatorNode | null = null;
  private humOsc2: OscillatorNode | null = null;
  private humGain: GainNode | null = null;

  private inputGainNode: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private masterOut: GainNode | null = null;
  private monitorGain: GainNode | null = null;

  private chain: DSPChainNodes | null = null;
  private sare: SAREAcousticEngine | null = null;
  private sareDryGain: GainNode | null = null;
  private sareWetGain: GainNode | null = null;
  private sareState: SAREState = createInitialSAREState();

  // Analyzers
  public rawAnalyser: AnalyserNode | null = null;
  public enhancedAnalyser: AnalyserNode | null = null;
  private rawAnalyserL: AnalyserNode | null = null;
  private rawAnalyserR: AnalyserNode | null = null;
  private outAnalyserL: AnalyserNode | null = null;
  private outAnalyserR: AnalyserNode | null = null;

  // Live capture taps
  private rawTapNode: AudioWorkletNode | null = null;
  private outTapNode: AudioWorkletNode | null = null;
  private isRecording = false;
  private recordChunksL: Float32Array[] = [];
  private recordChunksR: Float32Array[] = [];
  private isCapturingSnippet = false;
  private snippetChunksL: Float32Array[] = [];
  private snippetChunksR: Float32Array[] = [];

  // Sources
  private demoBuffer: AudioBuffer | null = null;
  private fileBuffer: AudioBuffer | null = null;
  private activeBufferSource: AudioBufferSourceNode | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private displayStream: MediaStream | null = null;
  private displayVideoTracks: MediaStreamTrack[] = [];
  private displaySource: MediaStreamAudioSourceNode | null = null;
  private mediaEl: HTMLAudioElement | null = null;
  private mediaElSource: MediaElementAudioSourceNode | null = null;
  private mediaIsLive = false;

  // Playback state
  private inputMode: InputMode = 'demo';
  private isPlaying = false;
  private isLooping = true;
  private isBypassed = false;
  private isMonitorMuted = false;
  private inputTrimDb = 0;
  private trackReplayGainDb = 0;
  private playStartCtxTime = 0;
  private playStartOffset = 0;
  private pauseOffset = 0;
  private params: DSPParams = { ...DEFAULT_DSP_PARAMS, eq32: [...DEFAULT_DSP_PARAMS.eq32] };
  private degradation: DemoDegradation = {
    enabled: true,
    tapeHiss: 42,
    mainsHum60: 38,
    lowBitrateCutoff: 5800,
  };

  // 8D Auto-Orbit animation state
  private orbitPhaseRad = 0;
  private orbitLastMs = 0;
  private orbitRafId: number | null = null;
  private currentOrbitAzimuthDeg = 0;

  // Live worklet meter readouts
  private lastNoiseReductionDb = 0;
  private lastLearnedFloorDb = -52;
  private onLearnedFloorCb: ((db: number) => void) | null = null;
  private onPlaybackEndedCb: (() => void) | null = null;
  private onStreamEndedCb: (() => void) | null = null;

  // Reusable typed arrays for zero-GC 60fps metering
  private rawFreqBuf = new Float32Array(1024);
  private enhFreqBuf = new Float32Array(1024);
  private timeBufRawL = new Float32Array(512);
  private timeBufRawR = new Float32Array(512);
  private timeBufOutL = new Float32Array(512);
  private timeBufOutR = new Float32Array(512);

  public getSampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }

  public getIsWorkletActive(): boolean {
    return Boolean(this.chain?.isWorkletDenoiser);
  }

  public setOnLearnedFloor(cb: (db: number) => void): void {
    this.onLearnedFloorCb = cb;
  }

  public setOnPlaybackEnded(cb: () => void): void {
    this.onPlaybackEndedCb = cb;
  }

  public setOnStreamEnded(cb: () => void): void {
    this.onStreamEndedCb = cb;
  }

  public async ensureInitialized(): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx({ latencyHint: 'interactive' });
    this.ctx = ctx;

    // Orient HRTF listener facing -Z (front)
    if (ctx.listener.forwardX) {
      ctx.listener.forwardX.value = 0;
      ctx.listener.forwardY.value = 0;
      ctx.listener.forwardZ.value = -1;
      ctx.listener.upX.value = 0;
      ctx.listener.upY.value = 1;
      ctx.listener.upZ.value = 0;
    }

    if (ctx.audioWorklet) {
      try {
        await ctx.audioWorklet.addModule(getDenoiseWorkletUrl());
        this.workletLoaded = true;
      } catch (err) {
        console.warn('AudioWorklet load fallback:', err);
        this.workletLoaded = false;
      }
    }

    const sourceBus = ctx.createGain();
    const demoFilter = ctx.createBiquadFilter();
    demoFilter.type = 'lowpass';
    demoFilter.Q.value = 0.707;
    demoFilter.frequency.value = 20000;

    const inputGainNode = ctx.createGain();
    sourceBus.connect(demoFilter);
    demoFilter.connect(inputGainNode);

    // Demo Degradation noise/hum generators
    const noiseLen = ctx.sampleRate * 3;
    const noiseBuf = ctx.createBuffer(2, noiseLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = noiseBuf.getChannelData(ch);
      let b0 = 0,
        b1 = 0,
        b2 = 0;
      for (let i = 0; i < noiseLen; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = white * 0.55 + (b0 + b1 + b2) * 0.45;
      }
    }
    const noiseSource = ctx.createBufferSource();
    noiseSource.buffer = noiseBuf;
    noiseSource.loop = true;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0;
    noiseSource.connect(noiseGain);
    noiseGain.connect(inputGainNode);
    noiseSource.start();

    const humOsc1 = ctx.createOscillator();
    humOsc1.type = 'sine';
    humOsc1.frequency.value = 60;
    const humOsc2 = ctx.createOscillator();
    humOsc2.type = 'sine';
    humOsc2.frequency.value = 120;
    const humOsc2Gain = ctx.createGain();
    humOsc2Gain.gain.value = 0.42;
    const humGain = ctx.createGain();
    humGain.gain.value = 0;
    humOsc1.connect(humGain);
    humOsc2.connect(humOsc2Gain);
    humOsc2Gain.connect(humGain);
    humGain.connect(inputGainNode);
    humOsc1.start();
    humOsc2.start();

    // Raw analyzers
    const rawAnalyser = ctx.createAnalyser();
    rawAnalyser.fftSize = 2048;
    rawAnalyser.smoothingTimeConstant = 0.78;

    const rawSplit = ctx.createChannelSplitter(2);
    const rawAnalyserL = ctx.createAnalyser();
    rawAnalyserL.fftSize = 512;
    const rawAnalyserR = ctx.createAnalyser();
    rawAnalyserR.fftSize = 512;

    inputGainNode.connect(rawAnalyser);
    inputGainNode.connect(rawSplit);
    rawSplit.connect(rawAnalyserL, 0);
    rawSplit.connect(rawAnalyserR, 1);

    // Raw tap for AI audio snippet capture
    if (this.workletLoaded) {
      try {
        const rawTap = new AudioWorkletNode(ctx, 'sonora-tap-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        rawTap.port.onmessage = (e) => {
          if (this.isCapturingSnippet && e.data?.l && e.data?.r) {
            this.snippetChunksL.push(e.data.l);
            this.snippetChunksR.push(e.data.r);
          }
        };
        const silentSink = ctx.createGain();
        silentSink.gain.value = 0;
        inputGainNode.connect(rawTap);
        rawTap.connect(silentSink);
        silentSink.connect(ctx.destination);
        this.rawTapNode = rawTap;
      } catch {
        this.rawTapNode = null;
      }
    }

    // Build upgraded DSP Chain
    const chain = buildDSPChain(ctx, this.workletLoaded, this.irCache);
    if (chain.isWorkletDenoiser && chain.denoiseNode instanceof AudioWorkletNode) {
      chain.denoiseNode.port.onmessage = (e) => {
        if (e.data?.type === 'meter') {
          this.lastNoiseReductionDb = e.data.reductionDb;
          this.lastLearnedFloorDb = e.data.floorDb;
        } else if (e.data?.type === 'learned') {
          this.lastLearnedFloorDb = e.data.floorDb;
          this.onLearnedFloorCb?.(e.data.floorDb);
        }
      };
    }

    // SONORA Acoustic Reality Engine (SARE 1.0) parallel crossfade bus post-mastering chain
    const sare = new SAREAcousticEngine(ctx, this.sareState);
    const sareDryGain = ctx.createGain();
    const sareWetGain = ctx.createGain();
    const processedBus = ctx.createGain();
    sareDryGain.gain.value = this.sareState.enabled ? 0 : 1;
    sareWetGain.gain.value = this.sareState.enabled ? 1 : 0;

    chain.output.connect(sareDryGain);
    chain.output.connect(sare.input);
    sareDryGain.connect(processedBus);
    sare.output.connect(sareWetGain);
    sareWetGain.connect(processedBus);

    // Crossfade A/B bypass bus (Original Raw vs Processed + SARE 1.0)
    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();
    dryGain.gain.value = this.isBypassed ? 1 : 0;
    wetGain.gain.value = this.isBypassed ? 0 : 1;

    inputGainNode.connect(dryGain);
    inputGainNode.connect(chain.input);
    processedBus.connect(wetGain);

    const masterOut = ctx.createGain();
    dryGain.connect(masterOut);
    wetGain.connect(masterOut);

    const enhancedAnalyser = ctx.createAnalyser();
    enhancedAnalyser.fftSize = 2048;
    enhancedAnalyser.smoothingTimeConstant = 0.78;
    processedBus.connect(enhancedAnalyser);

    const outSplit = ctx.createChannelSplitter(2);
    const outAnalyserL = ctx.createAnalyser();
    outAnalyserL.fftSize = 512;
    const outAnalyserR = ctx.createAnalyser();
    outAnalyserR.fftSize = 512;
    masterOut.connect(outSplit);
    outSplit.connect(outAnalyserL, 0);
    outSplit.connect(outAnalyserR, 1);

    const monitorGain = ctx.createGain();
    monitorGain.gain.value = this.isMonitorMuted ? 0 : 1;

    if (this.workletLoaded) {
      try {
        const outTap = new AudioWorkletNode(ctx, 'sonora-tap-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        outTap.port.onmessage = (e) => {
          if (this.isRecording && e.data?.l && e.data?.r) {
            this.recordChunksL.push(e.data.l);
            this.recordChunksR.push(e.data.r);
          }
        };
        masterOut.connect(outTap);
        outTap.connect(monitorGain);
        this.outTapNode = outTap;
      } catch {
        masterOut.connect(monitorGain);
      }
    } else {
      masterOut.connect(monitorGain);
    }

    monitorGain.connect(ctx.destination);

    this.sourceBus = sourceBus;
    this.demoFilter = demoFilter;
    this.noiseSource = noiseSource;
    this.noiseGain = noiseGain;
    this.humOsc1 = humOsc1;
    this.humOsc2 = humOsc2;
    this.humGain = humGain;
    this.inputGainNode = inputGainNode;
    this.dryGain = dryGain;
    this.wetGain = wetGain;
    this.masterOut = masterOut;
    this.monitorGain = monitorGain;
    this.chain = chain;
    this.sare = sare;
    this.sareDryGain = sareDryGain;
    this.sareWetGain = sareWetGain;
    this.rawAnalyser = rawAnalyser;
    this.enhancedAnalyser = enhancedAnalyser;
    this.rawAnalyserL = rawAnalyserL;
    this.rawAnalyserR = rawAnalyserR;
    this.outAnalyserL = outAnalyserL;
    this.outAnalyserR = outAnalyserR;

    this.rawFreqBuf = new Float32Array(rawAnalyser.frequencyBinCount);
    this.enhFreqBuf = new Float32Array(enhancedAnalyser.frequencyBinCount);

    applyParamsToChain(ctx, chain, this.params, this.irCache, ctx.currentTime, true);
    this.updateDegradationNodes();
    this.demoBuffer = generateDemoMusicBuffer(ctx);
    this.syncOrbitLoop();
  }

  private syncOrbitLoop(): void {
    const shouldRun = Boolean(
      this.ctx && this.chain && this.params.spatialEnabled && this.params.orbit8DEnabled
    );

    if (shouldRun && this.orbitRafId === null) {
      this.orbitLastMs = performance.now();
      const tick = (nowMs: number) => {
        if (!this.ctx || !this.chain || !this.params.spatialEnabled || !this.params.orbit8DEnabled) {
          this.orbitRafId = null;
          return;
        }
        const dt = Math.min(0.1, (nowMs - this.orbitLastMs) / 1000);
        this.orbitLastMs = nowMs;
        const dir = this.params.orbit8DPattern === 'ccw' ? -1 : 1;
        this.orbitPhaseRad += dt * this.params.orbit8DSpeed * Math.PI * 2 * dir;

        let azDeg = ((this.orbitPhaseRad * 180) / Math.PI) % 360;
        if (azDeg > 180) azDeg -= 360;
        if (azDeg < -180) azDeg += 360;

        let elDeg = this.params.spatialElevation;
        let depth = this.params.spatialDepth;

        if (this.params.orbit8DPattern === 'figure8') {
          azDeg = Math.sin(this.orbitPhaseRad) * 145;
          elDeg = this.params.spatialElevation + Math.sin(this.orbitPhaseRad * 2) * 22;
          depth = Math.max(0.7, this.params.spatialDepth * (0.85 + 0.25 * Math.cos(this.orbitPhaseRad)));
        }

        this.currentOrbitAzimuthDeg = azDeg;
        setPannerSpherical(this.chain.panner, azDeg, elDeg, depth, this.ctx.currentTime, false);
        this.orbitRafId = requestAnimationFrame(tick);
      };
      this.orbitRafId = requestAnimationFrame(tick);
    } else if (!shouldRun && this.orbitRafId !== null) {
      cancelAnimationFrame(this.orbitRafId);
      this.orbitRafId = null;
      this.currentOrbitAzimuthDeg = this.params.spatialAzimuth;
    }
  }

  public getActiveBuffer(): AudioBuffer | null {
    if (this.inputMode === 'file') return this.fileBuffer;
    if (this.inputMode === 'demo') return this.demoBuffer;
    return null;
  }

  public async loadAudioFile(
    file: File
  ): Promise<{ duration: number; sampleRate: number; channels: number; peaks: number[]; replayGainDb: number }> {
    await this.ensureInitialized();
    const arrayBuffer = await file.arrayBuffer();
    const decoded = await this.ctx!.decodeAudioData(arrayBuffer);
    this.fileBuffer = decoded;
    this.pauseOffset = 0;
    this.inputMode = 'file';
    this.stopMicInternal();
    this.stopStreamInternal();
    this.updateDegradationNodes();

    // Fast sampled RMS estimation for Poweramp-style ReplayGain (-14 dBFS reference)
    const chL = decoded.getChannelData(0);
    const chR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : chL;
    const step = Math.max(1, Math.floor(chL.length / 24000));
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < chL.length; i += step) {
      const m = 0.5 * (chL[i] + chR[i]);
      sumSq += m * m;
      count++;
    }
    const rmsDb = gainToDb(Math.sqrt(sumSq / Math.max(1, count)));
    const rg = Number(Math.max(-9, Math.min(9, -14 - rmsDb)).toFixed(1));
    this.trackReplayGainDb = Number.isFinite(rg) ? rg : 0;

    if (this.ctx && this.chain) {
      applyParamsToChain(
        this.ctx,
        this.chain,
        this.params,
        this.irCache,
        this.ctx.currentTime,
        false,
        this.params.spatialEnabled && this.params.orbit8DEnabled,
        this.trackReplayGainDb
      );
    }

    const peaks = this.extractWaveformPeaks(decoded, 160);
    return {
      duration: decoded.duration,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
      peaks,
      replayGainDb: this.trackReplayGainDb,
    };
  }

  public getTrackReplayGainDb(): number {
    return this.inputMode === 'file' ? this.trackReplayGainDb : 0;
  }

  public async getDemoWaveformPeaks(): Promise<number[]> {
    await this.ensureInitialized();
    if (!this.demoBuffer) return [];
    return this.extractWaveformPeaks(this.demoBuffer, 160);
  }

  private extractWaveformPeaks(buffer: AudioBuffer, bars: number): number[] {
    const left = buffer.getChannelData(0);
    const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
    const step = Math.max(1, Math.floor(left.length / bars));
    const peaks: number[] = [];
    for (let i = 0; i < bars; i++) {
      let max = 0;
      const start = i * step;
      const end = Math.min(left.length, start + step);
      for (let j = start; j < end; j += Math.max(1, Math.floor(step / 40))) {
        const v = Math.max(Math.abs(left[j]), Math.abs(right[j]));
        if (v > max) max = v;
      }
      peaks.push(max);
    }
    return peaks;
  }

  public setMode(mode: InputMode): void {
    if (mode === this.inputMode) return;
    this.stopBufferSource();
    if (mode !== 'live') this.stopMicInternal();
    if (mode !== 'stream') this.stopStreamInternal();
    if (mode !== 'direct') this.pauseMediaElement();
    this.inputMode = mode;
    this.isPlaying = false;
    this.pauseOffset = 0;
    this.updateDegradationNodes();
  }

  public async playBuffer(fromOffset?: number): Promise<void> {
    await this.ensureInitialized();
    const buffer = this.getActiveBuffer();
    if (!buffer || !this.ctx || !this.sourceBus) return;

    this.stopBufferSource();
    const offset =
      fromOffset !== undefined
        ? Math.max(0, Math.min(buffer.duration - 0.01, fromOffset))
        : this.pauseOffset % buffer.duration;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = this.isLooping;
    src.playbackRate.value = this.params.tempoRate;
    src.connect(this.sourceBus);

    src.onended = () => {
      if (this.activeBufferSource === src && !this.isLooping) {
        this.isPlaying = false;
        this.pauseOffset = 0;
        this.activeBufferSource = null;
        this.updateDegradationNodes();
        this.onPlaybackEndedCb?.();
      }
    };

    src.start(0, offset);
    this.activeBufferSource = src;
    this.playStartCtxTime = this.ctx.currentTime;
    this.playStartOffset = offset;
    this.pauseOffset = offset;
    this.isPlaying = true;
    this.updateDegradationNodes();
  }

  public pauseBuffer(): void {
    if (!this.isPlaying || !this.ctx) return;
    const pos = this.getPlaybackPosition();
    this.pauseOffset = pos.current;
    this.stopBufferSource();
    this.isPlaying = false;
    this.updateDegradationNodes();
  }

  public seekBuffer(seconds: number): void {
    const buffer = this.getActiveBuffer();
    if (!buffer) return;
    const clamped = Math.max(0, Math.min(buffer.duration, seconds));
    this.pauseOffset = clamped;
    if (this.isPlaying) {
      void this.playBuffer(clamped);
    }
  }

  public setLooping(loop: boolean): void {
    this.isLooping = loop;
    if (this.activeBufferSource) {
      this.activeBufferSource.loop = loop;
    }
    if (this.mediaEl && !this.mediaIsLive) {
      this.mediaEl.loop = loop;
    }
  }

  public getPlaybackPosition(): { current: number; duration: number } {
    if (this.inputMode === 'direct' && this.mediaEl) {
      const dur =
        this.mediaIsLive || !Number.isFinite(this.mediaEl.duration) ? 0 : this.mediaEl.duration;
      const cur = Number.isFinite(this.mediaEl.currentTime) ? this.mediaEl.currentTime : 0;
      return { current: cur, duration: dur };
    }
    const buffer = this.getActiveBuffer();
    if (!buffer) return { current: 0, duration: 0 };
    if (this.isPlaying && this.ctx) {
      const elapsed = (this.ctx.currentTime - this.playStartCtxTime) * this.params.tempoRate;
      const total = this.playStartOffset + elapsed;
      return {
        current: this.isLooping ? total % buffer.duration : Math.min(buffer.duration, total),
        duration: buffer.duration,
      };
    }
    return { current: this.pauseOffset, duration: buffer.duration };
  }

  /**
   * Loads and plays a direct HTTP(S) or same-origin proxied audio stream
   * through HTMLAudioElement -> MediaElementAudioSourceNode -> Sonora DSP chain.
   */
  public async playDirectStream(url: string, isLive = false): Promise<void> {
    await this.ensureInitialized();
    this.stopBufferSource();
    this.stopMicInternal();
    this.stopStreamInternal();

    if (!this.ctx || !this.sourceBus) return;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (!this.mediaEl) {
      const el = document.createElement('audio');
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      el.onended = () => {
        if (this.inputMode === 'direct' && !this.mediaIsLive && !this.isLooping) {
          this.isPlaying = false;
          this.onPlaybackEndedCb?.();
        }
      };
      this.mediaEl = el;
      this.mediaElSource = this.ctx.createMediaElementSource(el);
      this.mediaElSource.connect(this.sourceBus);
    }

    this.mediaIsLive = isLive;
    this.inputMode = 'direct';
    this.mediaEl.loop = !isLive && this.isLooping;
    this.mediaEl.playbackRate = isLive ? 1 : this.params.tempoRate;

    if (this.mediaEl.getAttribute('data-src') !== url) {
      this.mediaEl.pause();
      this.mediaEl.setAttribute('data-src', url);
      this.mediaEl.src = url;
      this.mediaEl.load();
    }

    await this.mediaEl.play();
    this.isPlaying = true;
    this.updateDegradationNodes();
  }

  public async resumeMediaElement(): Promise<void> {
    if (!this.mediaEl) return;
    await this.ensureInitialized();
    if (this.ctx?.state === 'suspended') {
      await this.ctx.resume();
    }
    this.mediaEl.playbackRate = this.mediaIsLive ? 1 : this.params.tempoRate;
    await this.mediaEl.play();
    this.isPlaying = true;
  }

  public pauseMediaElement(): void {
    if (this.mediaEl) {
      try {
        this.mediaEl.pause();
      } catch {
        // ignore
      }
    }
    if (this.inputMode === 'direct') {
      this.isPlaying = false;
    }
  }

  public seekMediaElement(seconds: number): void {
    if (!this.mediaEl || this.mediaIsLive || !Number.isFinite(this.mediaEl.duration)) return;
    const clamped = Math.max(0, Math.min(this.mediaEl.duration, seconds));
    this.mediaEl.currentTime = clamped;
  }

  public async startLiveInput(deviceId?: string, rawStudioMode = true): Promise<MediaDeviceInfo[]> {
    await this.ensureInitialized();
    this.stopBufferSource();
    this.stopStreamInternal();
    this.stopMicInternal();

    const constraints: MediaStreamConstraints = {
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: !rawStudioMode,
        noiseSuppression: !rawStudioMode,
        autoGainControl: !rawStudioMode,
        channelCount: { ideal: 2 },
        sampleRate: { ideal: 48000 },
      },
    };

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    this.micStream = stream;
    this.micSource = this.ctx!.createMediaStreamSource(stream);
    this.micSource.connect(this.sourceBus!);
    this.inputMode = 'live';
    this.isPlaying = true;
    this.updateDegradationNodes();

    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'audioinput');
  }

  public stopLiveInput(): void {
    this.stopMicInternal();
    this.isPlaying = false;
  }

  /**
   * Captures background browser tab audio (YouTube Music, JioSaavn, Spotify Web, etc.)
   * or system audio via getDisplayMedia and routes it into Sonora's live DSP chain.
   * Keeps the hidden video track disabled (not stopped) until capture ends so Chrome/Edge
   * do not tear down the linked tab audio session prematurely.
   */
  public async startStreamCapture(): Promise<{ label: string }> {
    await this.ensureInitialized();
    this.stopBufferSource();
    this.stopMicInternal();
    this.pauseMediaElement();
    this.stopStreamInternal();

    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error(
        'Tab / system audio capture requires a desktop Chromium browser (Chrome, Edge, Brave, Opera). On phones, use Direct Music or Audio Files.'
      );
    }

    let rawStream: MediaStream;
    try {
      rawStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { max: 1 },
          width: { max: 160 },
          height: { max: 90 },
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          suppressLocalAudioPlayback: false,
        } as MediaTrackConstraints,
        systemAudio: 'include',
        selfBrowserSurface: 'exclude',
      } as DisplayMediaStreamOptions);
    } catch (err) {
      const e = err as { name?: string; message?: string };
      const msg = (e?.message || '').toLowerCase();
      if (
        msg.includes('permissions policy') ||
        msg.includes('display-capture') ||
        msg.includes('disallowed') ||
        e?.name === 'SecurityError'
      ) {
        throw new Error(
          'Tab capture is blocked inside the embedded preview frame. Click "Open in Full Tab" to capture YouTube Music, JioSaavn, or Spotify directly.'
        );
      }
      if (e?.name === 'NotAllowedError' || e?.name === 'AbortError') {
        const inIframe = typeof window !== 'undefined' && window.self !== window.top;
        if (inIframe && !msg.includes('cancel') && !msg.includes('denied by user')) {
          throw new Error(
            'Stream capture was blocked or cancelled. If no picker appeared, click "Open in Full Tab" and try again.'
          );
        }
        throw new Error('Stream capture was cancelled.');
      }
      // Fallback for browsers that reject extended DisplayMediaStreamOptions
      try {
        rawStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      } catch (fallbackErr) {
        const fe = fallbackErr as { message?: string };
        throw new Error(
          fe?.message || 'Unable to start tab audio capture. Try opening Sonora in a full Chrome/Edge tab.'
        );
      }
    }

    const audioTracks = rawStream.getAudioTracks();
    const videoTracks = rawStream.getVideoTracks();
    const videoLabel = videoTracks[0]?.label || '';

    if (audioTracks.length === 0) {
      videoTracks.forEach((vt) => {
        try {
          vt.stop();
        } catch {
          // ignore
        }
      });
      throw new Error(
        'No audio track was shared! In the Chrome/Edge picker, choose a Chrome Tab (YouTube Music / Spotify / JioSaavn) and make sure "Also share tab audio" is toggled ON.'
      );
    }

    // Disable video frames without calling stop() so Chromium keeps the tab audio track alive
    videoTracks.forEach((vt) => {
      vt.enabled = false;
      vt.onended = () => {
        this.stopStreamInternal();
        if (this.inputMode === 'stream') {
          this.isPlaying = false;
          this.onStreamEndedCb?.();
        }
      };
    });

    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    const audioOnlyStream = new MediaStream(audioTracks);
    const primaryTrack = audioTracks[0];
    primaryTrack.enabled = true;
    primaryTrack.onended = () => {
      this.stopStreamInternal();
      if (this.inputMode === 'stream') {
        this.isPlaying = false;
        this.onStreamEndedCb?.();
      }
    };

    this.displayVideoTracks = videoTracks;
    this.displayStream = audioOnlyStream;
    this.displaySource = this.ctx!.createMediaStreamSource(audioOnlyStream);
    this.displaySource.connect(this.sourceBus!);
    this.inputMode = 'stream';
    this.isPlaying = true;
    this.updateDegradationNodes();

    const label = primaryTrack.label || videoLabel || 'Captured Tab / System Audio';
    return { label };
  }

  public stopStreamCapture(): void {
    this.stopStreamInternal();
    this.isPlaying = false;
  }

  private stopStreamInternal(): void {
    if (this.displaySource) {
      try {
        this.displaySource.disconnect();
      } catch {
        // ignore
      }
      this.displaySource = null;
    }
    if (this.displayStream) {
      this.displayStream.getTracks().forEach((t) => {
        t.onended = null;
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      this.displayStream = null;
    }
    if (this.displayVideoTracks.length > 0) {
      this.displayVideoTracks.forEach((vt) => {
        vt.onended = null;
        try {
          vt.stop();
        } catch {
          // ignore
        }
      });
      this.displayVideoTracks = [];
    }
  }

  private stopMicInternal(): void {
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
  }

  private stopBufferSource(): void {
    if (this.activeBufferSource) {
      const s = this.activeBufferSource;
      this.activeBufferSource = null;
      try {
        s.onended = null;
        s.stop();
        s.disconnect();
      } catch {
        // ignore
      }
    }
  }

  public updateParams(next: DSPParams): void {
    const prevRate = this.params.tempoRate;
    // Keep accurate playback position anchor when tempoRate shifts mid-playback
    if (this.ctx && this.isPlaying && this.activeBufferSource && prevRate !== next.tempoRate) {
      const currentPos = this.getPlaybackPosition().current;
      this.playStartOffset = currentPos;
      this.playStartCtxTime = this.ctx.currentTime;
      this.activeBufferSource.playbackRate.setTargetAtTime(next.tempoRate, this.ctx.currentTime, 0.025);
    }
    if (this.mediaEl && !this.mediaIsLive && prevRate !== next.tempoRate) {
      this.mediaEl.playbackRate = next.tempoRate;
    }

    this.params = { ...next, eq32: [...next.eq32] };
    if (!next.orbit8DEnabled) {
      this.currentOrbitAzimuthDeg = next.spatialAzimuth;
    }

    if (this.ctx && this.chain) {
      applyParamsToChain(
        this.ctx,
        this.chain,
        this.params,
        this.irCache,
        this.ctx.currentTime,
        false,
        next.spatialEnabled && next.orbit8DEnabled,
        this.getTrackReplayGainDb()
      );
      this.syncOrbitLoop();
    }
  }

  public setBypass(bypassed: boolean): void {
    this.isBypassed = bypassed;
    if (this.ctx && this.dryGain && this.wetGain) {
      const now = this.ctx.currentTime;
      this.dryGain.gain.setTargetAtTime(bypassed ? 1 : 0, now, 0.015);
      this.wetGain.gain.setTargetAtTime(bypassed ? 0 : 1, now, 0.015);
    }
  }

  public setMonitorMuted(muted: boolean): void {
    this.isMonitorMuted = muted;
    if (this.ctx && this.monitorGain) {
      this.monitorGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.015);
    }
  }

  public setInputTrimDb(db: number): void {
    this.inputTrimDb = db;
    if (this.ctx && this.inputGainNode) {
      this.inputGainNode.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.02);
    }
  }

  public setDemoDegradation(deg: DemoDegradation): void {
    this.degradation = { ...deg };
    this.updateDegradationNodes();
  }

  private updateDegradationNodes(): void {
    if (!this.ctx || !this.demoFilter || !this.noiseGain || !this.humGain) return;
    const now = this.ctx.currentTime;
    const active = this.inputMode === 'demo' && this.isPlaying && this.degradation.enabled;
    this.demoFilter.frequency.setTargetAtTime(
      active ? this.degradation.lowBitrateCutoff : 20000,
      now,
      0.03
    );
    this.noiseGain.gain.setTargetAtTime(
      active ? (this.degradation.tapeHiss / 100) * 0.048 : 0,
      now,
      0.03
    );
    this.humGain.gain.setTargetAtTime(
      active ? (this.degradation.mainsHum60 / 100) * 0.042 : 0,
      now,
      0.03
    );
  }

  public startLearnNoiseProfile(): void {
    if (this.chain?.isWorkletDenoiser && this.chain.denoiseNode instanceof AudioWorkletNode) {
      this.chain.denoiseNode.port.postMessage({ type: 'start-learn' });
    }
  }

  public stopLearnNoiseProfile(): void {
    if (this.chain?.isWorkletDenoiser && this.chain.denoiseNode instanceof AudioWorkletNode) {
      this.chain.denoiseNode.port.postMessage({ type: 'stop-learn' });
    }
  }

  public resetNoiseProfile(): void {
    if (this.chain?.isWorkletDenoiser && this.chain.denoiseNode instanceof AudioWorkletNode) {
      this.chain.denoiseNode.port.postMessage({ type: 'reset-learn' });
    }
    this.lastLearnedFloorDb = -52;
  }

  public startRecording(): boolean {
    if (!this.outTapNode) return false;
    this.recordChunksL = [];
    this.recordChunksR = [];
    this.isRecording = true;
    this.outTapNode.port.postMessage({ type: 'set-capture', active: true });
    return true;
  }

  public stopRecording(bitDepth: BitDepth = 16): Blob | null {
    if (!this.isRecording) return null;
    this.isRecording = false;
    this.outTapNode?.port.postMessage({ type: 'set-capture', active: false });

    const total = this.recordChunksL.reduce((sum, c) => sum + c.length, 0);
    if (total === 0) return null;

    const mergedL = new Float32Array(total);
    const mergedR = new Float32Array(total);
    let offset = 0;
    for (let i = 0; i < this.recordChunksL.length; i++) {
      mergedL.set(this.recordChunksL[i], offset);
      mergedR.set(this.recordChunksR[i], offset);
      offset += this.recordChunksL[i].length;
    }
    this.recordChunksL = [];
    this.recordChunksR = [];

    const wav = encodeStereoToWav(mergedL, mergedR, this.getSampleRate(), bitDepth);
    return new Blob([wav], { type: 'audio/wav' });
  }

  public async captureRawSnippetBase64(durationMs = 2800): Promise<string | null> {
    if (!this.ctx) return null;

    if (this.rawTapNode && this.isPlaying) {
      this.snippetChunksL = [];
      this.snippetChunksR = [];
      this.isCapturingSnippet = true;
      this.rawTapNode.port.postMessage({ type: 'set-capture', active: true });
      await new Promise((r) => setTimeout(r, durationMs));
      this.isCapturingSnippet = false;
      this.rawTapNode.port.postMessage({ type: 'set-capture', active: false });

      const total = this.snippetChunksL.reduce((sum, c) => sum + c.length, 0);
      if (total > 1024) {
        const mergedL = new Float32Array(total);
        const mergedR = new Float32Array(total);
        let offset = 0;
        for (let i = 0; i < this.snippetChunksL.length; i++) {
          mergedL.set(this.snippetChunksL[i], offset);
          mergedR.set(this.snippetChunksR[i], offset);
          offset += this.snippetChunksL[i].length;
        }
        this.snippetChunksL = [];
        this.snippetChunksR = [];
        return encodeCompactMonoWavBase64(mergedL, mergedR, this.ctx.sampleRate, 16000);
      }
    }

    const buf = this.getActiveBuffer();
    if (buf) {
      const startFrame = Math.floor(
        Math.min(buf.duration * 0.25, this.pauseOffset) * buf.sampleRate
      );
      const maxFrames = Math.min(
        buf.length - startFrame,
        Math.floor((durationMs / 1000) * buf.sampleRate)
      );
      if (maxFrames > 1024) {
        const l = buf.getChannelData(0).subarray(startFrame, startFrame + maxFrames);
        const r = (
          buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)
        ).subarray(startFrame, startFrame + maxFrames);
        return encodeCompactMonoWavBase64(l, r, buf.sampleRate, 16000);
      }
    }
    return null;
  }

  public readRawFrequencyData(): Float32Array | null {
    if (!this.rawAnalyser) return null;
    this.rawAnalyser.getFloatFrequencyData(this.rawFreqBuf);
    return this.rawFreqBuf;
  }

  public readMeters(): LiveMeters {
    if (
      !this.ctx ||
      !this.rawAnalyserL ||
      !this.rawAnalyserR ||
      !this.outAnalyserL ||
      !this.outAnalyserR ||
      !this.rawAnalyser ||
      !this.enhancedAnalyser
    ) {
      return {
        inputPeakL: -80,
        inputPeakR: -80,
        inputRmsDb: -80,
        outputPeakL: -80,
        outputPeakR: -80,
        outputRmsDb: -80,
        noiseReductionDb: 0,
        compReductionDb: 0,
        learnedFloorDb: -52,
        rawBandwidthHz: 0,
        enhancedBandwidthHz: 0,
        crestFactorDb: 0,
        correlation: 1,
        orbitAzimuthDeg: this.currentOrbitAzimuthDeg,
      };
    }

    this.rawAnalyserL.getFloatTimeDomainData(this.timeBufRawL);
    this.rawAnalyserR.getFloatTimeDomainData(this.timeBufRawR);
    this.outAnalyserL.getFloatTimeDomainData(this.timeBufOutL);
    this.outAnalyserR.getFloatTimeDomainData(this.timeBufOutR);

    let inPeakL = 0,
      inPeakR = 0,
      inSum = 0;
    let outPeakL = 0,
      outPeakR = 0,
      outSum = 0;
    let corrNum = 0,
      corrDenL = 0,
      corrDenR = 0;

    for (let i = 0; i < this.timeBufRawL.length; i++) {
      const rl = this.timeBufRawL[i];
      const rr = this.timeBufRawR[i];
      const ol = this.timeBufOutL[i];
      const or = this.timeBufOutR[i];

      if (Math.abs(rl) > inPeakL) inPeakL = Math.abs(rl);
      if (Math.abs(rr) > inPeakR) inPeakR = Math.abs(rr);
      inSum += 0.5 * (rl * rl + rr * rr);

      if (Math.abs(ol) > outPeakL) outPeakL = Math.abs(ol);
      if (Math.abs(or) > outPeakR) outPeakR = Math.abs(or);
      outSum += 0.5 * (ol * ol + or * or);

      corrNum += ol * or;
      corrDenL += ol * ol;
      corrDenR += or * or;
    }

    const inRms = Math.sqrt(inSum / this.timeBufRawL.length);
    const outRms = Math.sqrt(outSum / this.timeBufOutL.length);
    const outPeakMax = Math.max(outPeakL, outPeakR);
    const corrDen = Math.sqrt(corrDenL * corrDenR);
    const correlation = corrDen > 1e-6 ? Math.max(-1, Math.min(1, corrNum / corrDen)) : 1;

    this.rawAnalyser.getFloatFrequencyData(this.rawFreqBuf);
    this.enhancedAnalyser.getFloatFrequencyData(this.enhFreqBuf);

    const nyquist = this.ctx.sampleRate / 2;
    const rawBandwidthHz = this.estimateBandwidth(this.rawFreqBuf, nyquist);
    const enhancedBandwidthHz = this.estimateBandwidth(this.enhFreqBuf, nyquist);

    const outPeakDb = Math.max(-80, gainToDb(outPeakMax));
    const outRmsDb = Math.max(-80, gainToDb(outRms));

    return {
      inputPeakL: Math.max(-80, gainToDb(inPeakL)),
      inputPeakR: Math.max(-80, gainToDb(inPeakR)),
      inputRmsDb: Math.max(-80, gainToDb(inRms)),
      outputPeakL: Math.max(-80, gainToDb(outPeakL)),
      outputPeakR: Math.max(-80, gainToDb(outPeakR)),
      outputRmsDb: outRmsDb,
      noiseReductionDb: this.isPlaying ? Math.min(0, this.lastNoiseReductionDb) : 0,
      compReductionDb: this.chain ? Math.min(0, this.chain.compressor.reduction) : 0,
      learnedFloorDb: this.lastLearnedFloorDb,
      rawBandwidthHz,
      enhancedBandwidthHz,
      crestFactorDb: outRms > 1e-4 ? Math.max(0, outPeakDb - outRmsDb) : 0,
      correlation,
      orbitAzimuthDeg: this.currentOrbitAzimuthDeg,
    };
  }

  public getStereoTimeData(): { left: Float32Array; right: Float32Array } {
    return { left: this.timeBufOutL, right: this.timeBufOutR };
  }

  private estimateBandwidth(freqDb: Float32Array, nyquist: number): number {
    let peak = -120;
    for (let i = 2; i < freqDb.length; i++) {
      if (freqDb[i] > peak) peak = freqDb[i];
    }
    if (peak < -68) return 0;
    const cutoff = peak - 36;
    const binHz = nyquist / freqDb.length;
    for (let i = freqDb.length - 1; i >= 4; i--) {
      if (freqDb[i] > cutoff) {
        return Math.min(20000, i * binHz);
      }
    }
    return 0;
  }

  public captureSpectralSnapshot(sourceLabel: string): SpectralSnapshot {
    const sampleRate = this.getSampleRate();
    const nyquist = sampleRate / 2;
    const meters = this.readMeters();

    if (this.rawAnalyser) {
      this.rawAnalyser.getFloatFrequencyData(this.rawFreqBuf);
    }

    const binHz = nyquist / this.rawFreqBuf.length;
    const avgBand = (lowHz: number, highHz: number): number => {
      const start = Math.max(1, Math.floor(lowHz / binHz));
      const end = Math.min(this.rawFreqBuf.length - 1, Math.ceil(highHz / binHz));
      let sum = 0;
      let count = 0;
      for (let i = start; i <= end; i++) {
        const v = Number.isFinite(this.rawFreqBuf[i]) ? this.rawFreqBuf[i] : -100;
        sum += v;
        count++;
      }
      return count > 0 ? sum / count : -90;
    };

    let weightedFreq = 0;
    let totalMag = 0;
    let highMag = 0;
    for (let i = 2; i < this.rawFreqBuf.length; i++) {
      const f = i * binHz;
      const mag = Math.pow(10, Math.max(-100, this.rawFreqBuf[i]) / 20);
      weightedFreq += f * mag;
      totalMag += mag;
      if (f >= 6000) highMag += mag;
    }

    return {
      sampleRate,
      rmsDb: meters.inputRmsDb,
      peakDb: Math.max(meters.inputPeakL, meters.inputPeakR),
      noiseFloorDb: this.lastLearnedFloorDb,
      crestFactorDb: Math.max(0, Math.max(meters.inputPeakL, meters.inputPeakR) - meters.inputRmsDb),
      rolloffHz: meters.rawBandwidthHz || 6000,
      centroidHz: totalMag > 0 ? weightedFreq / totalMag : 1200,
      hum50Db: avgBand(46, 54),
      hum60Db: avgBand(56, 64),
      hissRatio: totalMag > 0 ? highMag / totalMag : 0,
      bandEnergiesDb: {
        sub: avgBand(25, 65),
        low: avgBand(65, 180),
        lowMid: avgBand(180, 500),
        mid: avgBand(500, 1800),
        presence: avgBand(1800, 5000),
        brilliance: avgBand(5000, 10000),
        air: avgBand(10000, 18000),
      },
      sourceLabel,
    };
  }

  public async renderOfflineWav(
    targetRate: TargetSampleRate,
    bitDepth: BitDepth,
    applyEnhancement = true
  ): Promise<{ blob: Blob; actualSampleRate: number; duration: number }> {
    await this.ensureInitialized();
    const srcBuffer = this.getActiveBuffer();
    if (!srcBuffer) {
      throw new Error('No audio track or demo buffer is currently loaded.');
    }

    const rate = applyEnhancement ? this.params.tempoRate : 1;
    const baseDuration = srcBuffer.duration / rate;
    const tailPad =
      applyEnhancement && (this.params.reverbEnv !== 'dry' || this.params.echoEnabled) ? 1.5 : 0;
    const totalDuration = baseDuration + tailPad;

    let offlineCtx: OfflineAudioContext;
    let actualRate: number = targetRate;
    try {
      offlineCtx = new OfflineAudioContext(2, Math.ceil(totalDuration * targetRate), targetRate);
    } catch {
      actualRate = 48000;
      offlineCtx = new OfflineAudioContext(2, Math.ceil(totalDuration * 48000), 48000);
    }

    let workletOk = false;
    if (offlineCtx.audioWorklet) {
      try {
        await offlineCtx.audioWorklet.addModule(getDenoiseWorkletUrl());
        workletOk = true;
      } catch {
        workletOk = false;
      }
    }

    const src = offlineCtx.createBufferSource();
    src.buffer = srcBuffer;
    src.playbackRate.value = rate;

    const inTrim = offlineCtx.createGain();
    inTrim.gain.value = dbToGain(this.inputTrimDb);

    if (this.inputMode === 'demo' && this.degradation.enabled) {
      const lp = offlineCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = this.degradation.lowBitrateCutoff;
      src.connect(lp);
      lp.connect(inTrim);

      if (this.degradation.tapeHiss > 0) {
        const nBuf = offlineCtx.createBuffer(2, Math.ceil(baseDuration * actualRate), actualRate);
        for (let ch = 0; ch < 2; ch++) {
          const d = nBuf.getChannelData(ch);
          for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.55;
        }
        const nSrc = offlineCtx.createBufferSource();
        nSrc.buffer = nBuf;
        const nGain = offlineCtx.createGain();
        nGain.gain.value = (this.degradation.tapeHiss / 100) * 0.042;
        nSrc.connect(nGain);
        nGain.connect(inTrim);
        nSrc.start(0);
      }

      if (this.degradation.mainsHum60 > 0) {
        const h1 = offlineCtx.createOscillator();
        h1.frequency.value = 60;
        const h2 = offlineCtx.createOscillator();
        h2.frequency.value = 120;
        const h2g = offlineCtx.createGain();
        h2g.gain.value = 0.42;
        const hg = offlineCtx.createGain();
        hg.gain.value = (this.degradation.mainsHum60 / 100) * 0.042;
        h1.connect(hg);
        h2.connect(h2g);
        h2g.connect(hg);
        hg.connect(inTrim);
        h1.start(0);
        h2.start(0);
        h1.stop(baseDuration);
        h2.stop(baseDuration);
      }
    } else {
      src.connect(inTrim);
    }

    if (applyEnhancement) {
      const offlineIrCache = new Map<Exclude<ReverbEnvironment, 'dry'>, AudioBuffer>();
      const chain = buildDSPChain(offlineCtx, workletOk, offlineIrCache);
      applyParamsToChain(offlineCtx, chain, this.params, offlineIrCache, 0, true);
      inTrim.connect(chain.input);
      chain.output.connect(offlineCtx.destination);
    } else {
      inTrim.connect(offlineCtx.destination);
    }

    src.start(0);
    const rendered = await offlineCtx.startRendering();
    const wav = encodeAudioBufferToWav(rendered, bitDepth);
    return {
      blob: new Blob([wav], { type: 'audio/wav' }),
      actualSampleRate: actualRate,
      duration: totalDuration,
    };
  }

  public setSAREState(next: SAREState, immediate = false): ComputedSpeakerAcoustics[] {
    this.sareState = next;
    if (this.ctx && this.sareDryGain && this.sareWetGain) {
      const now = this.ctx.currentTime;
      const tc = immediate ? 0.001 : 0.03;
      this.sareDryGain.gain.setTargetAtTime(next.enabled ? 0 : 1, now, tc);
      this.sareWetGain.gain.setTargetAtTime(next.enabled ? 1 : 0, now, tc);
    }
    if (this.sare) {
      return this.sare.applyState(next, immediate);
    }
    return [];
  }

  public getSAREAcoustics(): ComputedSpeakerAcoustics[] {
    return this.sare ? this.sare.getLatestAcoustics() : [];
  }

  public readSARESpeakerMeters(): SpeakerLiveMeter[] {
    return this.sare ? this.sare.readSpeakerMeters() : [];
  }

  public dispose(): void {
    if (this.orbitRafId !== null) {
      cancelAnimationFrame(this.orbitRafId);
      this.orbitRafId = null;
    }
    this.stopBufferSource();
    this.stopMicInternal();
    this.stopStreamInternal();
    if (this.mediaEl) {
      try {
        this.mediaEl.pause();
        this.mediaEl.removeAttribute('src');
        this.mediaEl.load();
      } catch {
        // ignore
      }
      this.mediaEl = null;
    }
    if (this.mediaElSource) {
      try {
        this.mediaElSource.disconnect();
      } catch {
        // ignore
      }
      this.mediaElSource = null;
    }
    try {
      this.noiseSource?.stop();
      this.humOsc1?.stop();
      this.humOsc2?.stop();
    } catch {
      // ignore
    }
    if (this.sare) {
      this.sare.dispose();
      this.sare = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
