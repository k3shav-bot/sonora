import { OscillatorLabConfig, SynthModuleConfig, SynthModuleId } from '../types/sai';

function dbToLin(db: number): number {
  return Math.pow(10, db / 20);
}

function makeSubharmonicCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 512;
  const buf = new ArrayBuffer(n * 4);
  const c = new Float32Array(buf);
  const k = 1.2 + drive * 4.5;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    // Soft full-wave-biased sub-octave warmth centered around zero DC
    const rect = Math.abs(x) - 0.36;
    c[i] = Math.tanh((x * 0.55 + rect * 0.55 * drive) * k) / Math.tanh(k);
  }
  return c;
}

function makeTubeExciterCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 512;
  const buf = new ArrayBuffer(n * 4);
  const c = new Float32Array(buf);
  const k = 1.0 + drive * 5.2;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    c[i] = Math.tanh(x * k) / Math.tanh(k) + drive * 0.08 * (x * x - 0.33) * Math.exp(-x * x * 1.4);
  }
  return c;
}

function makePsychoBassCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 512;
  const buf = new ArrayBuffer(n * 4);
  const c = new Float32Array(buf);
  const k = 1.5 + drive * 4.2;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    // Generates 2nd and 3rd harmonics (missing fundamental psychoacoustic illusion)
    const h2 = 0.28 * drive * (2 * x * x - 1) * Math.exp(-x * x);
    const h3 = 0.16 * drive * (4 * x * x * x - 3 * x) * Math.exp(-x * x);
    c[i] = Math.max(-1, Math.min(1, (Math.tanh(x * k) / Math.tanh(k)) * 0.72 + h2 + h3));
  }
  return c;
}

interface SynthModuleRuntime {
  id: SynthModuleId;
  inputGate: GainNode;
  wetGain: GainNode;
  analyser: AnalyserNode;
  hp: BiquadFilterNode;
  lp: BiquadFilterNode;
  shaper?: WaveShaperNode;
  boostPeak?: BiquadFilterNode;
  lastIntensity: number;
  // Creative oscillator sources (created lazily ONLY when explicitly enabled!)
  creativeRunning: boolean;
  creativeStop?: () => void;
  creativeBaseFreq?: AudioParam;
  creativeModGain?: AudioParam;
}

/**
 * Shared lightweight synthesis rack + muted-by-default test signal oscillator lab.
 * Runs inside the single shared Web Audio AudioContext.
 * - Inactive modules are input-gated to 0 so zero unnecessary synthesis occurs.
 * - Creative synthesizers (FM, Additive, Granular) are NEVER started until explicitly enabled.
 * - Test oscillator is ALWAYS muted by default with conservative gain ceiling (<= -6 dBFS).
 */
export class SAISynthAndOscEngine {
  private ctx: AudioContext;
  public readonly input: GainNode;
  public readonly harmonicsOut: GainNode; // Feeds SARE 'harmonics' shared bus (mono/stereo)
  public readonly ambienceOut: GainNode; // Feeds diffuse ambience/surround augmentation
  public readonly oscOut: GainNode; // Feeds selected speaker or master monitor

  private modules = new Map<SynthModuleId, SynthModuleRuntime>();
  private meterBuf = new Float32Array(64);
  private noiseBufWhite: AudioBuffer | null = null;
  private noiseBufPink: AudioBuffer | null = null;

  // Test Oscillator runtime
  private oscGain: GainNode;
  private oscNode: OscillatorNode | null = null;
  private oscNoiseNode: AudioBufferSourceNode | null = null;
  private oscSweepTimer: number | null = null;
  private oscConfig: OscillatorLabConfig | null = null;
  private lowOverheadMode = false;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.harmonicsOut = ctx.createGain();
    this.ambienceOut = ctx.createGain();
    this.oscOut = ctx.createGain();

    this.oscGain = ctx.createGain();
    this.oscGain.gain.value = 0; // Muted by default!
    this.oscGain.connect(this.oscOut);

    this.buildEnhancementModules();
    this.buildCreativeModuleSlots();
  }

  public setLowOverheadMode(low: boolean): void {
    if (this.lowOverheadMode === low) return;
    this.lowOverheadMode = low;
    this.modules.forEach((rt) => {
      if (rt.shaper) {
        rt.shaper.oversample = !low && rt.wetGain.gain.value > 1e-4 ? '2x' : 'none';
      }
    });
  }

  private createNoiseBuffers(): void {
    if (this.noiseBufWhite && this.noiseBufPink) return;
    const sr = this.ctx.sampleRate;
    const len = sr * 3;
    const white = this.ctx.createBuffer(1, len, sr);
    const pink = this.ctx.createBuffer(1, len, sr);
    const wd = white.getChannelData(0);
    const pd = pink.getChannelData(0);
    // Paul Kellet pink-noise approximation
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      wd[i] = w * 0.5;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      pd[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.065;
      b6 = w * 0.115926;
    }
    this.noiseBufWhite = white;
    this.noiseBufPink = pink;
  }

  private buildEnhancementModules(): void {
    const ctx = this.ctx;

    const makeBase = (id: SynthModuleId, hpHz: number, lpHz: number, dest: GainNode) => {
      const inputGate = ctx.createGain();
      inputGate.gain.value = 0;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = hpHz;
      hp.Q.value = 0.707;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = lpHz;
      lp.Q.value = 0.707;
      const wetGain = ctx.createGain();
      wetGain.gain.value = 0;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;

      this.input.connect(inputGate);
      wetGain.connect(analyser);
      wetGain.connect(dest);

      return { id, inputGate, hp, lp, wetGain, analyser, lastIntensity: -1, creativeRunning: false };
    };

    // 1. Subharmonic Synthesizer (24–75 Hz)
    {
      const base = makeBase('subharmonic', 22, 80, this.harmonicsOut);
      const preLp = ctx.createBiquadFilter();
      preLp.type = 'lowpass';
      preLp.frequency.value = 110;
      const shaper = ctx.createWaveShaper();
      shaper.oversample = 'none';
      shaper.curve = makeSubharmonicCurve(0.28);
      const dcBlock = ctx.createBiquadFilter();
      dcBlock.type = 'highpass';
      dcBlock.frequency.value = 20;
      base.inputGate.connect(preLp);
      preLp.connect(shaper);
      shaper.connect(dcBlock);
      dcBlock.connect(base.hp);
      base.hp.connect(base.lp);
      base.lp.connect(base.wetGain);
      this.modules.set('subharmonic', { ...base, shaper });
    }

    // 2. Harmonic Exciter (2.8–14 kHz)
    {
      const base = makeBase('harmonicExciter', 2800, 14000, this.harmonicsOut);
      const shaper = ctx.createWaveShaper();
      shaper.oversample = 'none';
      shaper.curve = makeTubeExciterCurve(0.25);
      base.inputGate.connect(base.hp);
      base.hp.connect(shaper);
      shaper.connect(base.lp);
      base.lp.connect(base.wetGain);
      this.modules.set('harmonicExciter', { ...base, shaper });
    }

    // 3. Transient Enhancement (1.2–7.5 kHz attack contour)
    {
      const base = makeBase('transient', 1200, 7500, this.harmonicsOut);
      const boostPeak = ctx.createBiquadFilter();
      boostPeak.type = 'peaking';
      boostPeak.frequency.value = 3400;
      boostPeak.Q.value = 1.1;
      boostPeak.gain.value = 3.5;
      base.inputGate.connect(base.hp);
      base.hp.connect(boostPeak);
      boostPeak.connect(base.lp);
      base.lp.connect(base.wetGain);
      this.modules.set('transient', { ...base, boostPeak });
    }

    // 4. Psychoacoustic Bass Synthesizer (missing fundamental 2nd/3rd harmonics 45–165 Hz)
    {
      const base = makeBase('psychoBass', 45, 180, this.harmonicsOut);
      const preLp = ctx.createBiquadFilter();
      preLp.type = 'lowpass';
      preLp.frequency.value = 95;
      const shaper = ctx.createWaveShaper();
      shaper.oversample = 'none';
      shaper.curve = makePsychoBassCurve(0.26);
      base.inputGate.connect(preLp);
      preLp.connect(shaper);
      shaper.connect(base.hp);
      base.hp.connect(base.lp);
      base.lp.connect(base.wetGain);
      this.modules.set('psychoBass', { ...base, shaper });
    }

    // 5. Spatial Ambience Synthesizer (diffused side ambience)
    {
      const base = makeBase('spatialAmbience', 320, 8500, this.ambienceOut);
      const ap1 = ctx.createBiquadFilter();
      ap1.type = 'allpass';
      ap1.frequency.value = 780;
      ap1.Q.value = 0.9;
      const ap2 = ctx.createBiquadFilter();
      ap2.type = 'allpass';
      ap2.frequency.value = 1950;
      ap2.Q.value = 0.8;
      const d = ctx.createDelay(0.05);
      d.delayTime.value = 0.011;
      base.inputGate.connect(base.hp);
      base.hp.connect(ap1);
      ap1.connect(ap2);
      ap2.connect(d);
      d.connect(base.lp);
      base.lp.connect(base.wetGain);
      this.modules.set('spatialAmbience', base);
    }

    // 6. Stereo Decorrelation Processor (phase-coherent side rotation, vocals preserved)
    {
      const base = makeBase('stereoDecorrelation', 260, 9500, this.ambienceOut);
      const ap = ctx.createBiquadFilter();
      ap.type = 'allpass';
      ap.frequency.value = 1120;
      ap.Q.value = 1.1;
      const d = ctx.createDelay(0.03);
      d.delayTime.value = 0.0042;
      base.inputGate.connect(base.hp);
      base.hp.connect(ap);
      ap.connect(d);
      d.connect(base.lp);
      base.lp.connect(base.wetGain);
      this.modules.set('stereoDecorrelation', base);
    }
  }

  private buildCreativeModuleSlots(): void {
    const ctx = this.ctx;
    const ids: SynthModuleId[] = ['fmCreative', 'additiveCreative', 'granularCreative'];
    for (const id of ids) {
      const inputGate = ctx.createGain();
      inputGate.gain.value = 0;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 80;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4000;
      const wetGain = ctx.createGain();
      wetGain.gain.value = 0;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;

      inputGate.connect(hp);
      hp.connect(lp);
      lp.connect(wetGain);
      wetGain.connect(analyser);
      wetGain.connect(this.harmonicsOut);

      this.modules.set(id, {
        id,
        inputGate,
        hp,
        lp,
        wetGain,
        analyser,
        lastIntensity: -1,
        creativeRunning: false,
      });
    }
  }

  private startCreativeModule(rt: SynthModuleRuntime, cfg: SynthModuleConfig): void {
    if (rt.creativeRunning) return;
    const ctx = this.ctx;
    const baseFreq = Math.max(40, Math.min(2000, cfg.baseFreqHz ?? 110));

    if (cfg.id === 'fmCreative') {
      const carrier = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      carrier.type = 'sine';
      mod.type = 'sine';
      carrier.frequency.value = baseFreq;
      mod.frequency.value = baseFreq * 2;
      modGain.gain.value = baseFreq * (cfg.intensity / 100) * 1.4;
      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(rt.inputGate);
      carrier.start();
      mod.start();
      rt.creativeRunning = true;
      rt.creativeBaseFreq = carrier.frequency;
      rt.creativeModGain = modGain.gain;
      rt.creativeStop = () => {
        try {
          carrier.stop();
          mod.stop();
          carrier.disconnect();
          mod.disconnect();
          modGain.disconnect();
        } catch {
          // ignore
        }
      };
    } else if (cfg.id === 'additiveCreative') {
      const oscs: OscillatorNode[] = [];
      const gains: GainNode[] = [];
      const ratios = [1, 2, 3, 4];
      const amps = [0.48, 0.24, 0.14, 0.08];
      for (let i = 0; i < ratios.length; i++) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = baseFreq * ratios[i];
        const g = ctx.createGain();
        g.gain.value = amps[i];
        o.connect(g);
        g.connect(rt.inputGate);
        o.start();
        oscs.push(o);
        gains.push(g);
      }
      rt.creativeRunning = true;
      rt.creativeStop = () => {
        for (const o of oscs) {
          try { o.stop(); o.disconnect(); } catch { /* ignore */ }
        }
        for (const g of gains) {
          try { g.disconnect(); } catch { /* ignore */ }
        }
      };
    } else if (cfg.id === 'granularCreative') {
      this.createNoiseBuffers();
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBufPink;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = Math.max(250, Math.min(4000, baseFreq * 2.5));
      bp.Q.value = 2.8;
      // Gentle slow LFO modulates grain shimmer envelope
      const lfo = ctx.createOscillator();
      lfo.type = 'triangle';
      lfo.frequency.value = 3.2;
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = 0.25;
      const env = ctx.createGain();
      env.gain.value = 0.3;
      lfo.connect(lfoDepth);
      lfoDepth.connect(env.gain);
      src.connect(bp);
      bp.connect(env);
      env.connect(rt.inputGate);
      src.start();
      lfo.start();
      rt.creativeRunning = true;
      rt.creativeStop = () => {
        try {
          src.stop(); lfo.stop();
          src.disconnect(); lfo.disconnect();
          bp.disconnect(); env.disconnect(); lfoDepth.disconnect();
        } catch { /* ignore */ }
      };
    }
  }

  private stopCreativeModule(rt: SynthModuleRuntime): void {
    if (!rt.creativeRunning) return;
    rt.creativeStop?.();
    rt.creativeStop = undefined;
    rt.creativeRunning = false;
    rt.creativeBaseFreq = undefined;
    rt.creativeModGain = undefined;
  }

  public applySynthModules(configs: SynthModuleConfig[], immediate = false): void {
    const now = this.ctx.currentTime;
    const tc = immediate ? 0.002 : 0.03;

    for (const cfg of configs) {
      const rt = this.modules.get(cfg.id);
      if (!rt) continue;

      const safeMin = Math.max(20, Math.min(16000, cfg.freqMinHz));
      const safeMax = Math.max(safeMin + 40, Math.min(19500, cfg.freqMaxHz));
      rt.hp.frequency.setTargetAtTime(safeMin, now, tc);
      rt.lp.frequency.setTargetAtTime(safeMax, now, tc);

      if (cfg.category === 'creative') {
        if (cfg.enabled) {
          this.startCreativeModule(rt, cfg);
          const wet = (cfg.dryWet / 100) * dbToLin(Math.min(-6, cfg.outputGainDb)) * 0.25;
          rt.inputGate.gain.setTargetAtTime(1, now, tc);
          rt.wetGain.gain.setTargetAtTime(wet, now, tc);
          if (rt.creativeBaseFreq && cfg.baseFreqHz) {
            rt.creativeBaseFreq.setTargetAtTime(Math.max(40, Math.min(2000, cfg.baseFreqHz)), now, tc);
          }
          if (rt.creativeModGain && cfg.baseFreqHz) {
            rt.creativeModGain.setTargetAtTime(cfg.baseFreqHz * (cfg.intensity / 100) * 1.4, now, tc);
          }
        } else {
          rt.inputGate.gain.setTargetAtTime(0, now, 0.015);
          rt.wetGain.gain.setTargetAtTime(0, now, 0.015);
          this.stopCreativeModule(rt);
        }
        continue;
      }

      if (!cfg.enabled) {
        rt.inputGate.gain.setTargetAtTime(0, now, 0.015);
        rt.wetGain.gain.setTargetAtTime(0, now, 0.015);
        if (rt.shaper && rt.shaper.oversample !== 'none') {
          rt.shaper.oversample = 'none';
        }
        continue;
      }

      const normInt = Math.max(0, Math.min(1, cfg.intensity / 100));
      if (rt.shaper) {
        const targetOversample = this.lowOverheadMode ? 'none' : '2x';
        if (rt.shaper.oversample !== targetOversample) {
          rt.shaper.oversample = targetOversample;
        }
        if (Math.abs(cfg.intensity - rt.lastIntensity) >= 2) {
          rt.lastIntensity = cfg.intensity;
          if (cfg.id === 'subharmonic') rt.shaper.curve = makeSubharmonicCurve(normInt);
          else if (cfg.id === 'harmonicExciter') rt.shaper.curve = makeTubeExciterCurve(normInt);
          else if (cfg.id === 'psychoBass') rt.shaper.curve = makePsychoBassCurve(normInt);
        }
      }
      if (rt.boostPeak) {
        rt.boostPeak.gain.setTargetAtTime(1 + normInt * 6, now, tc);
      }

      // Conservative scaling so synthesis enhances clarity & depth without clipping or distortion
      const wetScale =
        cfg.id === 'subharmonic' || cfg.id === 'psychoBass'
          ? 0.42
          : cfg.id === 'harmonicExciter'
            ? 0.26
            : cfg.id === 'transient'
              ? 0.34
              : 0.38;
      const wet = (cfg.dryWet / 100) * (0.35 + normInt * 0.65) * dbToLin(cfg.outputGainDb) * wetScale;

      rt.inputGate.gain.setTargetAtTime(1, now, tc);
      rt.wetGain.gain.setTargetAtTime(wet, now, tc);
    }
  }

  public readModuleMeters(): Record<SynthModuleId, number> {
    const out = {} as Record<SynthModuleId, number>;
    this.modules.forEach((rt, id) => {
      if (rt.wetGain.gain.value < 1e-4) {
        out[id] = 0;
        return;
      }
      rt.analyser.getFloatTimeDomainData(this.meterBuf);
      let sq = 0;
      for (let i = 0; i < this.meterBuf.length; i++) {
        sq += this.meterBuf[i] * this.meterBuf[i];
      }
      const rms = Math.sqrt(sq / this.meterBuf.length);
      const db = rms > 1e-5 ? 20 * Math.log10(rms) : -80;
      out[id] = Math.max(0, Math.min(1, (db + 60) / 54));
    });
    return out;
  }

  // --- INDEPENDENT TEST SIGNAL OSCILLATOR LABORATORY ---

  private stopOscSources(): void {
    if (this.oscSweepTimer !== null) {
      window.clearInterval(this.oscSweepTimer);
      this.oscSweepTimer = null;
    }
    if (this.oscNode) {
      try {
        this.oscNode.stop();
        this.oscNode.disconnect();
      } catch { /* ignore */ }
      this.oscNode = null;
    }
    if (this.oscNoiseNode) {
      try {
        this.oscNoiseNode.stop();
        this.oscNoiseNode.disconnect();
      } catch { /* ignore */ }
      this.oscNoiseNode = null;
    }
  }

  public applyOscillatorConfig(cfg: OscillatorLabConfig): void {
    const prev = this.oscConfig;
    this.oscConfig = cfg;
    const now = this.ctx.currentTime;

    if (!cfg.enabled) {
      // Smooth ramp to silence before stopping sources (no clicks!)
      this.oscGain.gain.cancelScheduledValues(now);
      this.oscGain.gain.setTargetAtTime(0, now, 0.015);
      if (prev?.enabled) {
        window.setTimeout(() => {
          if (!this.oscConfig?.enabled) this.stopOscSources();
        }, 90);
      }
      return;
    }

    // Hard conservative ceiling: <= -6 dBFS
    const safeDb = Math.max(-48, Math.min(-6, cfg.gainDb));
    const targetLin = dbToLin(safeDb);
    const waveChanged = !prev || !prev.enabled || prev.waveType !== cfg.waveType;

    if (waveChanged) {
      this.stopOscSources();
      if (cfg.waveType === 'white' || cfg.waveType === 'pink') {
        this.createNoiseBuffers();
        const src = this.ctx.createBufferSource();
        src.buffer = cfg.waveType === 'white' ? this.noiseBufWhite : this.noiseBufPink;
        src.loop = true;
        src.connect(this.oscGain);
        src.start();
        this.oscNoiseNode = src;
      } else {
        const osc = this.ctx.createOscillator();
        osc.type = cfg.waveType === 'sweep' ? 'sine' : cfg.waveType;
        const startF = cfg.waveType === 'sweep' ? Math.max(20, cfg.sweepStartHz) : Math.max(20, cfg.frequencyHz);
        osc.frequency.setValueAtTime(startF, now);
        osc.connect(this.oscGain);
        osc.start();
        this.oscNode = osc;

        if (cfg.waveType === 'sweep') {
          const scheduleSweep = () => {
            if (!this.oscNode || !this.oscConfig || !this.oscConfig.enabled) return;
            const t = this.ctx.currentTime;
            const f0 = Math.max(20, Math.min(18000, this.oscConfig.sweepStartHz));
            const f1 = Math.max(f0 + 10, Math.min(20000, this.oscConfig.sweepEndHz));
            const dur = Math.max(1, Math.min(30, this.oscConfig.sweepDurationSec));
            this.oscNode.frequency.cancelScheduledValues(t);
            this.oscNode.frequency.setValueAtTime(f0, t);
            this.oscNode.frequency.exponentialRampToValueAtTime(f1, t + dur);
          };
          scheduleSweep();
          const durMs = Math.max(1000, Math.min(30000, cfg.sweepDurationSec * 1000));
          this.oscSweepTimer = window.setInterval(scheduleSweep, durMs + 60);
        }
      }
    } else if (this.oscNode && cfg.waveType !== 'sweep') {
      const safeF = Math.max(20, Math.min(20000, cfg.frequencyHz));
      this.oscNode.frequency.setTargetAtTime(safeF, now, 0.02);
    }

    this.oscGain.gain.cancelScheduledValues(now);
    this.oscGain.gain.setTargetAtTime(targetLin, now, 0.025);
  }

  public dispose(): void {
    this.stopOscSources();
    this.modules.forEach((rt) => {
      this.stopCreativeModule(rt);
      try {
        rt.inputGate.disconnect();
        rt.wetGain.disconnect();
        rt.analyser.disconnect();
      } catch { /* ignore */ }
    });
    this.modules.clear();
    try {
      this.input.disconnect();
      this.harmonicsOut.disconnect();
      this.ambienceOut.disconnect();
      this.oscGain.disconnect();
      this.oscOut.disconnect();
    } catch { /* ignore */ }
  }
}
