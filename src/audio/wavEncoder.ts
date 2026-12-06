import { BitDepth } from '../types/audio';

function writeString(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

export function encodeStereoToWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  bitDepth: BitDepth = 16
): ArrayBuffer {
  const numChannels = 2;
  const numFrames = Math.min(left.length, right.length);
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  if (bitDepth === 16) {
    for (let i = 0; i < numFrames; i++) {
      const l = Math.max(-1, Math.min(1, left[i]));
      const r = Math.max(-1, Math.min(1, right[i]));
      view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
      offset += 2;
      view.setInt16(offset, r < 0 ? r * 0x8000 : r * 0x7fff, true);
      offset += 2;
    }
  } else {
    // 24-bit signed PCM little-endian
    for (let i = 0; i < numFrames; i++) {
      const l = Math.max(-1, Math.min(1, left[i]));
      const r = Math.max(-1, Math.min(1, right[i]));
      const li = Math.round(l < 0 ? l * 0x800000 : l * 0x7fffff);
      const ri = Math.round(r < 0 ? r * 0x800000 : r * 0x7fffff);

      view.setUint8(offset, li & 0xff);
      view.setUint8(offset + 1, (li >> 8) & 0xff);
      view.setUint8(offset + 2, (li >> 16) & 0xff);
      offset += 3;

      view.setUint8(offset, ri & 0xff);
      view.setUint8(offset + 1, (ri >> 8) & 0xff);
      view.setUint8(offset + 2, (ri >> 16) & 0xff);
      offset += 3;
    }
  }

  return buffer;
}

export function encodeAudioBufferToWav(
  audioBuffer: AudioBuffer,
  bitDepth: BitDepth = 16
): ArrayBuffer {
  const left = audioBuffer.getChannelData(0);
  const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;
  return encodeStereoToWav(left, right, audioBuffer.sampleRate, bitDepth);
}

/**
 * Downsamples mono snippet to 16 kHz 16-bit WAV and returns base64 string
 * for compact, fast server-side AI audio analysis.
 */
export function encodeCompactMonoWavBase64(
  left: Float32Array,
  right: Float32Array,
  sourceSampleRate: number,
  targetRate = 16000
): string {
  const ratio = sourceSampleRate / targetRate;
  const outLen = Math.max(1, Math.floor(left.length / ratio));
  const dataSize = outLen * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < outLen; i++) {
    const srcIdx = Math.min(left.length - 1, Math.floor(i * ratio));
    const sample = Math.max(-1, Math.min(1, 0.5 * (left[srcIdx] + (right[srcIdx] ?? left[srcIdx]))));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
