/**
 * Inline AudioWorkletProcessor code implementing:
 * 1. Real-time adaptive broadband noise reduction (soft-knee downward expander + Wiener-style SNR gain)
 * 2. Adaptive high-frequency hiss low-pass damping during quiet passages
 * 3. Noise floor learning mode (averages ambient signal level when active)
 * 4. Optional live stereo PCM capture tap (for zero-dependency WAV recording & AI snippet upload)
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
    this.learnedFloorLinear = 0.0025; // ~ -52 dBFS default
    this.hasLearned = false;
    this.isLearning = false;
    this.learnAccum = 0;
    this.learnCount = 0;
    this.frameCounter = 0;
    this.lastGainDb = 0;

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

    const enabled = parameters.enabled[0] > 0.5;
    const reduction = parameters.reduction[0];
    const thresholdDb = parameters.thresholdDb[0];
    const hissSmooth = parameters.hissSmooth[0];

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

    // Fast attack, smooth musical release envelope (per 128-sample block)
    const attackCoeff = 0.42;
    const releaseCoeff = 0.045;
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
      // Wiener-inspired broadband SNR suppression
      const sigPower = this.envLinear * this.envLinear;
      const noisePower = activeFloor * activeFloor * (0.4 + reduction * 1.4);
      const snrRatio = sigPower / Math.max(1e-12, sigPower + noisePower);

      // Soft-knee downward expansion floor (max ~26 dB attenuation at 100%)
      const maxAttenLinear = Math.pow(10, -(reduction * 26) / 20);
      const wienerGain = Math.pow(snrRatio, 0.55 + reduction * 1.15);
      targetGain = maxAttenLinear + (1.0 - maxAttenLinear) * wienerGain;

      // Dynamic high-frequency hiss damping kicks in stronger as SNR falls
      const quietFactor = 1.0 - Math.min(1.0, snrRatio * 1.15);
      hissBlend = hissSmooth * (0.12 + 0.78 * quietFactor);
    }

    // One-pole low-pass coefficient for hiss smoother (~2.8kHz to 14kHz adaptive)
    const lpAlpha = 1.0 - Math.min(0.86, hissBlend * 0.84);

    for (let i = 0; i < len; i++) {
      this.gainSmooth += 0.08 * (targetGain - this.gainSmooth);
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
      const floorDb = 20 * Math.log10(Math.max(1e-6, activeFloor));
      this.port.postMessage({
        type: 'meter',
        reductionDb: this.lastGainDb,
        floorDb,
      });
    }

    return true;
  }
}

class SonoraTapProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capturing = false;
    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'set-capture') {
        this.capturing = Boolean(event.data.active);
      }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0) return true;

    const inL = input[0];
    const inR = input.length > 1 ? input[1] : input[0];

    if (output && output.length > 0) {
      output[0].set(inL);
      if (output.length > 1) {
        output[1].set(inR);
      }
    }

    if (this.capturing) {
      const copyL = new Float32Array(inL);
      const copyR = new Float32Array(inR);
      this.port.postMessage({ l: copyL, r: copyR }, [copyL.buffer, copyR.buffer]);
    }

    return true;
  }
}

registerProcessor('sonora-denoise-processor', SonoraDenoiseProcessor);
registerProcessor('sonora-tap-processor', SonoraTapProcessor);
`;

let cachedWorkletUrl: string | null = null;

export function getDenoiseWorkletUrl(): string {
  if (!cachedWorkletUrl) {
    const blob = new Blob([DENOISE_WORKLET_CODE], { type: 'application/javascript' });
    cachedWorkletUrl = URL.createObjectURL(blob);
  }
  return cachedWorkletUrl;
}
