class SonoraExtStreamLockProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'targetSamples', defaultValue: 2160, minValue: 0, maxValue: 12000, automationRate: 'k-rate' },
      { name: 'bypass', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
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
    this.lastBypass = false;
    this.blockCount = 0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output || output.length === 0) return true;

    const inL = input[0];
    const inR = input.length > 1 ? input[1] : input[0];
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const len = inL.length;
    if (len === 0) return true;

    const bypass = parameters.bypass[0] > 0.5;
    const targetSamples = Math.max(0, Math.min(this.cap - 512, Math.round(parameters.targetSamples[0])));

    if (bypass !== this.lastBypass) {
      this.lastBypass = bypass;
      this.writeIdx = 0;
      this.readIdx = 0;
      this.count = 0;
      this.fracPhase = 0;
      this.primed = false;
    }

    if (bypass || targetSamples === 0) {
      outL.set(inL);
      if (outR) outR.set(inR);
      this.lastOutL = inL[len - 1];
      this.lastOutR = inR[len - 1];
      return true;
    }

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
        return true;
      }
      this.primed = true;
    }

    let rate = 1.0;
    const error = c - targetSamples;
    if (error > 192) {
      rate = Math.min(1.004, 1.0 + (error - 192) * 0.0000025);
    } else if (error < -192) {
      rate = Math.max(0.996, 1.0 + (error + 192) * 0.0000025);
    }

    let r = this.readIdx;
    let phase = this.fracPhase;
    let underrun = false;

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

      outL[i] = sL;
      if (outR) outR[i] = sR;
      this.lastOutL = sL;
      this.lastOutR = sR;
    }

    this.readIdx = r;
    this.count = c;
    this.fracPhase = phase;
    if (underrun) {
      this.underrunCount++;
      if (this.count === 0 && targetSamples > 256) {
        this.primed = false;
      }
    }

    this.blockCount++;
    if (this.blockCount >= 32) {
      this.blockCount = 0;
      this.port.postMessage({
        type: 'ext-streamlock',
        occupancySamples: this.count,
        underrunCount: this.underrunCount,
        overflowCount: this.overflowCount,
      });
    }

    return true;
  }
}

registerProcessor('sonora-ext-streamlock-processor', SonoraExtStreamLockProcessor);
