/**
 * Generates a warm, studio-grade 4-bar stereo musical loop (~8.73s at 110 BPM)
 * featuring Rhodes-style electric piano chords, warm analog bass, subtle kick/snare/hi-hat
 * groove, and a delicate bell-pluck counter-melody so users can immediately test
 * noise reduction and audio upscaling with real musical dynamics.
 */
export function generateDemoMusicBuffer(ctx: BaseAudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const bpm = 110;
  const beatSec = 60 / bpm;
  const totalBeats = 16; // 4 bars of 4/4
  const duration = totalBeats * beatSec;
  const numFrames = Math.floor(duration * sampleRate);

  const buffer = ctx.createBuffer(2, numFrames, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  // Chord progression: Fmaj9 -> Em7 -> Dm9 -> Cmaj9
  const chords = [
    [174.61, 220.0, 261.63, 329.63, 392.0], // Fmaj9
    [164.81, 196.0, 246.94, 293.66, 392.0], // Em7
    [146.83, 174.61, 220.0, 261.63, 329.63], // Dm9
    [130.81, 164.81, 196.0, 246.94, 293.66], // Cmaj9
  ];

  const bassNotes = [87.31, 82.41, 73.42, 65.41];

  // Deterministic PRNG for clean, repeatable hi-hats and snare brush
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646 * 2 - 1;
  };

  // 1. Warm Rhodes Electric Piano Chords (stereo autopan & tine bell)
  for (let bar = 0; bar < 4; bar++) {
    const startSec = bar * 4 * beatSec;
    const endSec = (bar + 1) * 4 * beatSec;
    const startIdx = Math.floor(startSec * sampleRate);
    const endIdx = Math.min(numFrames, Math.floor(endSec * sampleRate));
    const notes = chords[bar];

    for (let i = startIdx; i < endIdx; i++) {
      const t = (i - startIdx) / sampleRate;
      const barDur = endSec - startSec;
      const attack = Math.min(1, t / 0.025);
      const decay = Math.exp(-t * 0.72);
      const release = t > barDur - 0.14 ? Math.max(0, (barDur - t) / 0.14) : 1;
      const env = attack * decay * release;
      const tineEnv = Math.exp(-t * 14);

      let sigL = 0;
      let sigR = 0;

      for (let n = 0; n < notes.length; n++) {
        const f = notes[n];
        const pan = -0.35 + (n / (notes.length - 1)) * 0.7;
        const detune = 1 + (n % 2 === 0 ? 0.0012 : -0.0012);
        const body =
          Math.sin(2 * Math.PI * f * t) +
          0.22 * Math.sin(2 * Math.PI * f * 2 * detune * t) * Math.exp(-t * 1.4);
        const tine = 0.12 * Math.sin(2 * Math.PI * f * 5 * t) * tineEnv;
        const val = (body + tine) * 0.075 * env;
        sigL += val * (1 - pan * 0.45);
        sigR += val * (1 + pan * 0.45);
      }

      // Subtle stereo tremolo
      const tremL = 0.88 + 0.12 * Math.sin(2 * Math.PI * 2.75 * (i / sampleRate));
      const tremR = 0.88 - 0.12 * Math.sin(2 * Math.PI * 2.75 * (i / sampleRate));
      left[i] += sigL * tremL;
      right[i] += sigR * tremR;
    }
  }

  // 2. Smooth Analog Bassline (centered low end)
  for (let bar = 0; bar < 4; bar++) {
    const f = bassNotes[bar];
    const hits = [0, 1.5, 2.5];
    for (const beatOffset of hits) {
      const startSec = (bar * 4 + beatOffset) * beatSec;
      const noteDur = beatOffset === 1.5 ? 0.9 * beatSec : 1.3 * beatSec;
      const startIdx = Math.floor(startSec * sampleRate);
      const endIdx = Math.min(numFrames, Math.floor((startSec + noteDur) * sampleRate));

      for (let i = startIdx; i < endIdx; i++) {
        const t = (i - startIdx) / sampleRate;
        const env = Math.min(1, t / 0.015) * Math.exp(-t * 2.4);
        const tail = t > noteDur - 0.04 ? Math.max(0, (noteDur - t) / 0.04) : 1;
        const bass =
          Math.sin(2 * Math.PI * f * t) * 0.75 +
          Math.sin(2 * Math.PI * f * 2 * t) * 0.25 * Math.exp(-t * 4.5);
        const val = bass * 0.22 * env * tail;
        left[i] += val;
        right[i] += val;
      }
    }
  }

  // 3. Delicate Pluck Counter-Melody (adds clear mid/high harmonic detail)
  const melody: Array<{ beat: number; freq: number; pan: number }> = [
    { beat: 0.5, freq: 659.25, pan: 0.28 },
    { beat: 1.5, freq: 783.99, pan: -0.22 },
    { beat: 2.0, freq: 523.25, pan: 0.18 },
    { beat: 3.25, freq: 587.33, pan: -0.3 },
    { beat: 4.5, freq: 587.33, pan: 0.25 },
    { beat: 5.5, freq: 493.88, pan: -0.25 },
    { beat: 6.5, freq: 659.25, pan: 0.3 },
    { beat: 8.5, freq: 523.25, pan: -0.2 },
    { beat: 9.5, freq: 659.25, pan: 0.26 },
    { beat: 10.5, freq: 587.33, pan: -0.28 },
    { beat: 12.5, freq: 493.88, pan: 0.2 },
    { beat: 13.5, freq: 523.25, pan: -0.18 },
    { beat: 14.5, freq: 783.99, pan: 0.32 },
  ];

  for (const note of melody) {
    const startIdx = Math.floor(note.beat * beatSec * sampleRate);
    const dur = 0.75 * beatSec;
    const endIdx = Math.min(numFrames, startIdx + Math.floor(dur * sampleRate));
    for (let i = startIdx; i < endIdx; i++) {
      const t = (i - startIdx) / sampleRate;
      const env = Math.min(1, t / 0.008) * Math.exp(-t * 5.2);
      const tone =
        Math.sin(2 * Math.PI * note.freq * t) +
        0.35 * Math.sin(2 * Math.PI * note.freq * 2 * t) * Math.exp(-t * 9) +
        0.15 * Math.sin(2 * Math.PI * note.freq * 3 * t) * Math.exp(-t * 14);
      const val = tone * 0.075 * env;
      left[i] += val * (1 - note.pan * 0.5);
      right[i] += val * (1 + note.pan * 0.5);
    }
  }

  // 4. Clean Acoustic-Style Kick, Soft Snare, & Shimmering Hi-Hat
  for (let beat = 0; beat < totalBeats; beat++) {
    const beatInBar = beat % 4;
    const startIdx = Math.floor(beat * beatSec * sampleRate);

    // Kick on 1 and 3 (plus syncopated 2.75 on bar 2 & 4)
    if (beatInBar === 0 || beatInBar === 2) {
      const kickLen = Math.floor(0.26 * sampleRate);
      for (let i = 0; i < kickLen && startIdx + i < numFrames; i++) {
        const t = i / sampleRate;
        const pitch = 46 + 98 * Math.exp(-t * 28);
        const env = Math.exp(-t * 11.5);
        const click = Math.exp(-t * 160) * 0.15;
        const k = (Math.sin(2 * Math.PI * pitch * t) + click) * 0.34 * env;
        left[startIdx + i] += k;
        right[startIdx + i] += k;
      }
    }

    // Soft brushed snare on 2 and 4
    if (beatInBar === 1 || beatInBar === 3) {
      const snLen = Math.floor(0.18 * sampleRate);
      let prev = 0;
      for (let i = 0; i < snLen && startIdx + i < numFrames; i++) {
        const t = i / sampleRate;
        const env = Math.exp(-t * 21);
        const n = rand();
        const hp = n - prev * 0.65;
        prev = n;
        const body = Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t * 32) * 0.35;
        const s = (hp * 0.42 + body) * 0.17 * env;
        left[startIdx + i] += s * 0.96;
        right[startIdx + i] += s * 1.04;
      }
    }

    // Crisp 8th-note hi-hats (great for testing upper harmonics & hiss smoothing)
    for (let sub = 0; sub < 2; sub++) {
      const hhStart = startIdx + Math.floor(sub * 0.5 * beatSec * sampleRate);
      const hhLen = Math.floor(0.065 * sampleRate);
      const accent = sub === 0 ? 1.0 : 0.58;
      let p1 = 0;
      let p2 = 0;
      for (let i = 0; i < hhLen && hhStart + i < numFrames; i++) {
        const t = i / sampleRate;
        const env = Math.exp(-t * (sub === 0 ? 48 : 72));
        const n = rand();
        // Double high-pass for airy metallic shimmer
        const hp1 = n - p1 * 0.85;
        p1 = n;
        const hp2 = hp1 - p2 * 0.8;
        p2 = hp1;
        const h = hp2 * 0.065 * accent * env;
        left[hhStart + i] += h * 1.15;
        right[hhStart + i] += h * 0.85;
      }
    }
  }

  // Gentle seamless crossfade at loop boundaries & headroom trim
  const fadeSamples = Math.floor(0.015 * sampleRate);
  for (let i = 0; i < numFrames; i++) {
    let g = 0.78;
    if (i < fadeSamples) g *= i / fadeSamples;
    if (i > numFrames - fadeSamples) g *= (numFrames - i) / fadeSamples;
    left[i] = Math.tanh(left[i] * g * 1.15);
    right[i] = Math.tanh(right[i] * g * 1.15);
  }

  return buffer;
}
