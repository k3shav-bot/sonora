/**
 * Inline AudioWorkletProcessor code implementing:
 * 1. SonoraDenoiseProcessor: Real-time adaptive broadband noise reduction + hiss smoothing (dynamic quantum safe)
 * 2. SonoraTapProcessor: Batched zero-idle-allocation stereo PCM capture tap
 * 3. SonoraLookaheadLimiterProcessor: O(1) amortized monotonic-deque 5 ms look-ahead transparent brickwall limiter
 * 4. SonoraStreamLockProcessor: Preallocated stereo circular ring buffer with adaptive drift compensation & real render telemetry
 */
export const DENOISE_WORKLET_CODE = `
class SonoraDenoiseProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'reduction', defaultValue: 0.4, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'thresholdDb', defaultValue: -48, minValue: -80, maxValue: -20, automationRate: 'k-rate' },
      { name: 'hissSmooth', defaultValue: 0.35, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'enabled', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    this.envLinear = 0.0001;
    this.gainSmooth = 1.0;
    this.hissStateL = 0;
    this.hissStateR = 0;
    this.learnedFloorLinear = 0.0025;
    this.hasLearned = false;
    this.isLearning = false;
    this.learnAccum = 0;
    this.learnCount = 0;
    this.frameCounter = 0;
    this.lastGainDb = 0;
    this.sampleSmoothCoeff = 1.0 - Math.exp(-1.0 / Math.max(1, sampleRate * 0.00033));
    this.meterMsg = { type: 'meter', reductionDb: 0, floorDb: -52 };

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'start-learn') {
        this.isLearning = true;
        this.learnAccum = 0;
        this.learnCount = 0;
      } else if (msg.type === 'stop-learn') {
        this.isLearning = false;
        if (this.learnCount > 0) {
          const avg = Math.max(0.0001, Math.sqrt(this.learnAccum / this.learnCount));
          this.learnedFloorLinear = Math.min(0.25, avg * 1.45);
          this.hasLearned = true;
          const floorDb = 20 * Math.log10(Math.max(1e-6, this.learnedFloorLinear));
          this.port.postMessage({ type: 'learned', floorDb });
        }
      } else if (msg.type === 'reset-learn') {
        this.isLearning = false;
        this.hasLearned = false;
        this.learnedFloorLinear = 0.0025;
      }
    };
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output || output.length === 0) {
      return true;
    }

    const inL = input[0];
    const inR = input.length > 1 ? input[1] : input[0];
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const len = inL.length;
    if (len === 0) return true;

    const enabled = parameters.enabled[0] > 0.5;
    const reduction = parameters.reduction[0];
    const thresholdDb = parameters.thresholdDb[0];
    const hissSmooth = parameters.hissSmooth[0];

    // Fast path when denoise & hiss smoothing are disabled and not learning
    if ((!enabled || (reduction <= 0.001 && hissSmooth <= 0.001)) && !this.isLearning) {
      outL.set(inL);
      if (outR) outR.set(inR);
      this.gainSmooth = 1.0;
      return true;
    }

    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const l = inL[i];
      const r = inR[i];
      sumSq += 0.5 * (l * l + r * r);
    }
    const blockRms = Math.sqrt(sumSq / len);

    if (this.isLearning) {
      this.learnAccum += sumSq;
      this.learnCount += len;
    }

    // Dynamic render-quantum-independent attack/release envelope
    const blockDt = len / sampleRate;
    const attackCoeff = 1.0 - Math.exp(-blockDt / 0.0049);
    const releaseCoeff = 1.0 - Math.exp(-blockDt / 0.058);
    if (blockRms > this.envLinear) {
      this.envLinear += attackCoeff * (blockRms - this.envLinear);
    } else {
      this.envLinear += releaseCoeff * (blockRms - this.envLinear);
    }

    const userThreshLinear = Math.pow(10, thresholdDb / 20);
    const activeFloor = this.hasLearned
      ? Math.max(userThreshLinear * 0.5, this.learnedFloorLinear)
      : userThreshLinear;

    let targetGain = 1.0;
    let hissBlend = 0.0;

    if (enabled && (reduction > 0.001 || hissSmooth > 0.001)) {
      const sigPower = this.envLinear * this.envLinear;
      const noisePower = activeFloor * activeFloor * (0.4 + reduction * 1.4);
      const snrRatio = sigPower / Math.max(1e-12, sigPower + noisePower);

      const maxAttenLinear = Math.pow(10, -(reduction * 26) / 20);
      const wienerGain = Math.pow(snrRatio, 0.55 + reduction * 1.15);
      targetGain = maxAttenLinear + (1.0 - maxAttenLinear) * wienerGain;

      const quietFactor = 1.0 - Math.min(1.0, snrRatio * 1.15);
      hissBlend = hissSmooth * (0.12 + 0.78 * quietFactor);
    }

    const lpAlpha = 1.0 - Math.min(0.86, hissBlend * 0.84);
    const gSmoothCoeff = this.sampleSmoothCoeff;

    for (let i = 0; i < len; i++) {
      this.gainSmooth += gSmoothCoeff * (targetGain - this.gainSmooth);
      const rawL = inL[i];
      const rawR = inR[i];

      this.hissStateL += lpAlpha * (rawL - this.hissStateL);
      this.hissStateR += lpAlpha * (rawR - this.hissStateR);

      const cleanL = rawL + hissBlend * (this.hissStateL - rawL);
      const cleanR = rawR + hissBlend * (this.hissStateR - rawR);

      outL[i] = cleanL * this.gainSmooth;
      if (outR) {
        outR[i] = cleanR * this.gainSmooth;
      }
    }

    this.frameCounter++;
    if (this.frameCounter >= 12) {
      this.frameCounter = 0;
      this.lastGainDb = 20 * Math.log10(Math.max(1e-4, this.gainSmooth));
      this.meterMsg.reductionDb = this.lastGainDb;
      this.meterMsg.floorDb = 20 * Math.log10(Math.max(1e-6, activeFloor));
      this.port.postMessage(this.meterMsg);
    }

    return true;
  }
}

class SonoraTapProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capturing = false;
    this.chunkCap = 1024;
    this.chunkPos = 0;
    this.chunkL = new Float32Array(this.chunkCap);
    this.chunkR = new Float32Array(this.chunkCap);

    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'set-capture') {
        const next = Boolean(event.data.active);
        if (!next && this.capturing && this.chunkPos > 0) {
          const tailL = this.chunkL.slice(0, this.chunkPos);
          const tailR = this.chunkR.slice(0, this.chunkPos);
          this.port.postMessage({ l: tailL, r: tailR }, [tailL.buffer, tailR.buffer]);
          this.chunkPos = 0;
        }
        this.capturing = next;
      }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0) return true;

    const inL = input[0];
    const inR = input.length > 1 ? input[1] : input[0];
    const len = inL.length;

    if (output && output.length > 0) {
      output[0].set(inL);
      if (output.length > 1) {
        output[1].set(inR);
      }
    }

    if (this.capturing && len > 0) {
      let offset = 0;
      while (offset < len) {
        const space = this.chunkCap - this.chunkPos;
        const take = Math.min(space, len - offset);
        for (let i = 0; i < take; i++) {
          this.chunkL[this.chunkPos + i] = inL[offset + i];
          this.chunkR[this.chunkPos + i] = inR[offset + i];
        }
        this.chunkPos += take;
        offset += take;
        if (this.chunkPos >= this.chunkCap) {
          const outL = new Float32Array(this.chunkL);
          const outR = new Float32Array(this.chunkR);
          this.port.postMessage({ l: outL, r: outR }, [outL.buffer, outR.buffer]);
          this.chunkPos = 0;
        }
      }
    }

    return true;
  }
}

class SonoraLookaheadLimiterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'ceilingDb', defaultValue: -1.0, minValue: -12.0, maxValue: -0.1, automationRate: 'k-rate' },
      { name: 'releaseMs', defaultValue: 65, minValue: 15, maxValue: 400, automationRate: 'k-rate' },
      { name: 'enabled', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    this.lookaheadSamples = Math.max(16, Math.min(512, Math.round(sampleRate * 0.005)));
    this.bufL = new Float32Array(this.lookaheadSamples);
    this.bufR = new Float32Array(this.lookaheadSamples);
    this.writeIdx = 0;
    this.gainSmooth = 1.0;
    this.attackCoeff = 1.0 - Math.exp(-1.0 / Math.max(1, this.lookaheadSamples * 0.45));
    this.frameCounter = 0;
    this.minGainBlock = 1.0;
    this.clippedCount = 0;

    // Preallocated monotonic deque for O(1) amortized sliding window maximum
    let deqCap = 64;
    while (deqCap < this.lookaheadSamples * 2) deqCap <<= 1;
    this.deqMask = deqCap - 1;
    this.deqIdx = new Int32Array(deqCap);
    this.deqVal = new Float32Array(deqCap);
    this.deqHead = 0;
    this.deqTail = 0;
    this.sampleSeq = 0;
    this.limiterMsg = { type: 'limiter', reductionDb: 0, clipped: 0 };
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output || output.length === 0) {
      return true;
    }

    const inL = input[0];
    const inR = input.length > 1 ? input[1] : input[0];
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const len = inL.length;
    if (len === 0) return true;

    const enabled = parameters.enabled[0] > 0.5;
    if (!enabled) {
      outL.set(inL);
      if (outR) outR.set(inR);
      return true;
    }

    const ceilingDb = parameters.ceilingDb[0];
    const ceiling = Math.pow(10, ceilingDb / 20);
    const releaseMs = Math.max(15, parameters.releaseMs[0]);
    const releaseCoeff = 1.0 - Math.exp(-1.0 / ((releaseMs / 1000) * sampleRate));
    const ringLen = this.lookaheadSamples;
    const mask = this.deqMask;
    const attackCoeff = this.attackCoeff;

    for (let i = 0; i < len; i++) {
      const sL = inL[i];
      const sR = inR[i];
      const absL = sL < 0 ? -sL : sL;
      const absR = sR < 0 ? -sR : sR;
      const absPeak = absL > absR ? absL : absR;

      const dL = this.bufL[this.writeIdx];
      const dR = this.bufR[this.writeIdx];

      this.bufL[this.writeIdx] = sL;
      this.bufR[this.writeIdx] = sR;
      this.writeIdx++;
      if (this.writeIdx >= ringLen) this.writeIdx = 0;

      const seq = this.sampleSeq++;
      const minValidSeq = seq - ringLen;
      while (this.deqHead !== this.deqTail && this.deqIdx[this.deqHead] <= minValidSeq) {
        this.deqHead = (this.deqHead + 1) & mask;
      }
      while (this.deqHead !== this.deqTail) {
        const tailPrev = (this.deqTail - 1) & mask;
        if (this.deqVal[tailPrev] <= absPeak) {
          this.deqTail = tailPrev;
        } else {
          break;
        }
      }
      this.deqIdx[this.deqTail] = seq;
      this.deqVal[this.deqTail] = absPeak;
      this.deqTail = (this.deqTail + 1) & mask;

      const maxWin = this.deqVal[this.deqHead];
      const targetGain = maxWin > ceiling ? ceiling / maxWin : 1.0;
      if (targetGain < this.gainSmooth) {
        this.gainSmooth += attackCoeff * (targetGain - this.gainSmooth);
      } else {
        this.gainSmooth += releaseCoeff * (targetGain - this.gainSmooth);
      }
      if (this.gainSmooth < this.minGainBlock) this.minGainBlock = this.gainSmooth;

      let yL = dL * this.gainSmooth;
      let yR = dR * this.gainSmooth;
      if (yL > ceiling) {
        yL = ceiling;
        this.clippedCount++;
      } else if (yL < -ceiling) {
        yL = -ceiling;
        this.clippedCount++;
      }
      if (yR > ceiling) {
        yR = ceiling;
        this.clippedCount++;
      } else if (yR < -ceiling) {
        yR = -ceiling;
        this.clippedCount++;
      }

      outL[i] = yL;
      if (outR) outR[i] = yR;
    }

    this.frameCounter++;
    if (this.frameCounter >= 14) {
      this.frameCounter = 0;
      const grDb = this.minGainBlock < 0.999 ? 20 * Math.log10(Math.max(1e-4, this.minGainBlock)) : 0;
      this.limiterMsg.reductionDb = grDb;
      this.limiterMsg.clipped = this.clippedCount;
      this.port.postMessage(this.limiterMsg);
      this.minGainBlock = 1.0;
      this.clippedCount = 0;
    }

    return true;
  }
}

class SonoraStreamLockProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'targetSamples', defaultValue: 0, minValue: 0, maxValue: 12000, automationRate: 'k-rate' },
      { name: 'bypass', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    // Preallocated 16384-sample (~341 ms @ 48 kHz) stereo circular ring buffer
    this.cap = 16384;
    this.mask = this.cap - 1;
    this.ringL = new Float32Array(this.cap);
    this.ringR = new Float32Array(this.cap);
    this.writeIdx = 0;
    this.readIdx = 0;
    this.count = 0;
    this.fracPhase = 0;
    this.primed = false;
    this.lastOutL = 0;
    this.lastOutR = 0;

    this.underrunCount = 0;
    this.overflowCount = 0;
    this.lastBypass = true;
    this.transitionFade = 1.0;
    this.prevTailL = 0;
    this.prevTailR = 0;

    this.hasPerfNow = typeof globalThis !== 'undefined' && globalThis.performance && typeof globalThis.performance.now === 'function';
    this.avgProcessMs = 0;
    this.maxProcessMs = 0;
    this.lastQuantumSamples = 128;
    this.blockCounter = 0;
    this.clockGapCount = 0;
    this.lastWallMs = 0;

    this.telemetryMsg = {
      type: 'streamlock-telemetry',
      occupancySamples: 0,
      capacitySamples: this.cap,
      underrunCount: 0,
      overflowCount: 0,
      avgProcessMs: 0,
      maxProcessMs: 0,
      quantumSamples: 128,
      clockGapCount: 0,
      bypass: true
    };

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'reset') {
        this.writeIdx = 0;
        this.readIdx = 0;
        this.count = 0;
        this.fracPhase = 0;
        this.primed = false;
        this.lastOutL = 0;
        this.lastOutR = 0;
        if (!msg.keepStats) {
          this.underrunCount = 0;
          this.overflowCount = 0;
          this.clockGapCount = 0;
          this.maxProcessMs = 0;
        }
      }
    };
  }

  process(inputs, outputs, parameters) {
    const t0 = this.hasPerfNow ? globalThis.performance.now() : 0;

    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output || output.length === 0) {
      return true;
    }

    const inL = input[0];
    const inR = input.length > 1 ? input[1] : input[0];
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const len = inL.length;
    if (len === 0) return true;

    this.lastQuantumSamples = len;
    const bypass = parameters.bypass[0] > 0.5;
    const targetSamples = Math.max(0, Math.min(this.cap - 512, Math.round(parameters.targetSamples[0])));

    if (this.hasPerfNow && this.lastWallMs > 0) {
      const budgetMs = (len / sampleRate) * 1000;
      const wallDelta = t0 - this.lastWallMs;
      if (wallDelta > Math.max(25, budgetMs * 3.2) && wallDelta < 400) {
        this.clockGapCount++;
      }
    }
    if (this.hasPerfNow) {
      this.lastWallMs = t0;
    }

    if (bypass !== this.lastBypass) {
      this.lastBypass = bypass;
      this.transitionFade = 0;
      this.prevTailL = this.lastOutL;
      this.prevTailR = this.lastOutR;
      if (bypass) {
        this.writeIdx = 0;
        this.readIdx = 0;
        this.count = 0;
        this.fracPhase = 0;
        this.primed = false;
      }
    }

    if (bypass) {
      if (this.transitionFade >= 1.0) {
        outL.set(inL);
        if (outR) outR.set(inR);
        this.lastOutL = inL[len - 1];
        this.lastOutR = inR[len - 1];
      } else {
        const invLen = 1.0 / len;
        for (let i = 0; i < len; i++) {
          const alpha = Math.min(1.0, this.transitionFade + (i + 1) * invLen);
          const sL = this.prevTailL * (1 - alpha) + inL[i] * alpha;
          const sR = this.prevTailR * (1 - alpha) + inR[i] * alpha;
          outL[i] = sL;
          if (outR) outR[i] = sR;
          this.lastOutL = sL;
          this.lastOutR = sR;
        }
        this.transitionFade = 1.0;
      }
    } else {
      const mask = this.mask;
      const cap = this.cap;
      let w = this.writeIdx;
      let c = this.count;

      if (c + len > cap) {
        const drop = c + len - cap;
        this.readIdx = (this.readIdx + drop) & mask;
        c -= drop;
        this.overflowCount++;
      }

      for (let i = 0; i < len; i++) {
        this.ringL[w] = inL[i];
        this.ringR[w] = inR[i];
        w = (w + 1) & mask;
      }
      this.writeIdx = w;
      c += len;

      const primeTarget = Math.min(targetSamples, cap >> 1);
      if (!this.primed) {
        if (c < primeTarget) {
          this.count = c;
          for (let i = 0; i < len; i++) {
            this.lastOutL *= 0.92;
            this.lastOutR *= 0.92;
            outL[i] = this.lastOutL;
            if (outR) outR[i] = this.lastOutR;
          }
          this.reportTelemetry(t0, bypass);
          return true;
        }
        this.primed = true;
        this.transitionFade = 0;
        this.prevTailL = this.lastOutL;
        this.prevTailR = this.lastOutR;
      }

      let rate = 1.0;
      if (targetSamples > 0) {
        const error = c - targetSamples;
        if (error > 192) {
          rate = Math.min(1.004, 1.0 + (error - 192) * 0.0000025);
        } else if (error < -192) {
          rate = Math.max(0.996, 1.0 + (error + 192) * 0.0000025);
        }
      }

      let r = this.readIdx;
      let phase = this.fracPhase;
      let underrun = false;
      const needFade = this.transitionFade < 1.0;
      const invLen = 1.0 / len;

      for (let i = 0; i < len; i++) {
        let sL = 0;
        let sR = 0;
        if (c >= 2) {
          const idx0 = r;
          const idx1 = (r + 1) & mask;
          sL = this.ringL[idx0] + (this.ringL[idx1] - this.ringL[idx0]) * phase;
          sR = this.ringR[idx0] + (this.ringR[idx1] - this.ringR[idx0]) * phase;
          phase += rate;
          const adv = phase | 0;
          if (adv > 0) {
            const step = adv < c ? adv : c;
            r = (r + step) & mask;
            c -= step;
            phase -= adv;
          }
        } else if (c === 1) {
          sL = this.ringL[r];
          sR = this.ringR[r];
          r = (r + 1) & mask;
          c = 0;
          phase = 0;
        } else {
          underrun = true;
          this.lastOutL *= 0.94;
          this.lastOutR *= 0.94;
          sL = this.lastOutL;
          sR = this.lastOutR;
        }

        if (needFade) {
          const alpha = Math.min(1.0, this.transitionFade + (i + 1) * invLen);
          sL = this.prevTailL * (1 - alpha) + sL * alpha;
          sR = this.prevTailR * (1 - alpha) + sR * alpha;
        }

        outL[i] = sL;
        if (outR) outR[i] = sR;
        this.lastOutL = sL;
        this.lastOutR = sR;
      }

      this.transitionFade = 1.0;
      this.readIdx = r;
      this.count = c;
      this.fracPhase = phase;

      if (underrun) {
        this.underrunCount++;
        if (this.count === 0 && targetSamples > 256) {
          this.primed = false;
        }
      }
    }

    this.reportTelemetry(t0, bypass);
    return true;
  }

  reportTelemetry(t0, bypass) {
    if (this.hasPerfNow) {
      const dt = globalThis.performance.now() - t0;
      this.avgProcessMs = this.avgProcessMs * 0.88 + dt * 0.12;
      if (dt > this.maxProcessMs) this.maxProcessMs = dt;
    }

    this.blockCounter++;
    if (this.blockCounter >= 24) {
      this.blockCounter = 0;
      this.telemetryMsg.occupancySamples = bypass ? 0 : this.count;
      this.telemetryMsg.capacitySamples = this.cap;
      this.telemetryMsg.underrunCount = this.underrunCount;
      this.telemetryMsg.overflowCount = this.overflowCount;
      this.telemetryMsg.avgProcessMs = this.hasPerfNow ? this.avgProcessMs : -1;
      this.telemetryMsg.maxProcessMs = this.hasPerfNow ? this.maxProcessMs : -1;
      this.telemetryMsg.quantumSamples = this.lastQuantumSamples;
      this.telemetryMsg.clockGapCount = this.clockGapCount;
      this.telemetryMsg.bypass = bypass;
      this.port.postMessage(this.telemetryMsg);
    }
  }
}

registerProcessor('sonora-denoise-processor', SonoraDenoiseProcessor);
registerProcessor('sonora-tap-processor', SonoraTapProcessor);
registerProcessor('sonora-limiter-processor', SonoraLookaheadLimiterProcessor);
registerProcessor('sonora-streamlock-processor', SonoraStreamLockProcessor);
`;

let cachedWorkletUrl: string | null = null;

export function getDenoiseWorkletUrl(): string {
  if (!cachedWorkletUrl) {
    const blob = new Blob([DENOISE_WORKLET_CODE], { type: 'application/javascript' });
    cachedWorkletUrl = URL.createObjectURL(blob);
  }
  return cachedWorkletUrl;
}

