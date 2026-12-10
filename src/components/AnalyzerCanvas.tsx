import { useEffect, useRef } from 'react';
import { SonoraDSPEngine } from '../audio/dspEngine';
import { PerformanceTierState } from '../audio/streamLock';
import { DSPParams, VisualizerMode } from '../types/audio';

interface AnalyzerCanvasProps {
  engine: SonoraDSPEngine;
  mode: VisualizerMode;
  params: DSPParams;
  isBypassed: boolean;
  isActive: boolean;
  showRawOverlay: boolean;
  perfTier?: PerformanceTierState;
}

const FREQ_TICKS = [30, 60, 100, 250, 500, 1000, 2000, 4000, 8000, 12000, 16000];
const DB_TICKS = [-12, -24, -36, -48, -60, -72];
const MIN_FREQ = 24;
const MAX_FREQ = 20000;
const MIN_DB = -90;
const MAX_DB = -2;

function freqToX(freq: number, width: number, padLeft: number, padRight: number): number {
  const usable = width - padLeft - padRight;
  const logMin = Math.log10(MIN_FREQ);
  const logMax = Math.log10(MAX_FREQ);
  const ratio = (Math.log10(Math.max(MIN_FREQ, Math.min(MAX_FREQ, freq))) - logMin) / (logMax - logMin);
  return padLeft + ratio * usable;
}

function dbToY(db: number, height: number, padTop: number, padBottom: number): number {
  const usable = height - padTop - padBottom;
  const norm = (Math.max(MIN_DB, Math.min(MAX_DB, db)) - MIN_DB) / (MAX_DB - MIN_DB);
  return padTop + (1 - norm) * usable;
}

function formatFreq(f: number): string {
  return f >= 1000 ? `${f / 1000}k` : `${f}`;
}

function heatColor(norm: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, norm));
  if (t < 0.25) {
    const k = t / 0.25;
    return [Math.round(12 + k * 14), Math.round(14 + k * 20), Math.round(18 + k * 34)];
  }
  if (t < 0.58) {
    const k = (t - 0.25) / 0.33;
    return [Math.round(26 + k * 90), Math.round(34 + k * 72), Math.round(52 + k * 42)];
  }
  if (t < 0.85) {
    const k = (t - 0.58) / 0.27;
    return [Math.round(116 + k * 113), Math.round(106 + k * 63), Math.round(94 - k * 35)];
  }
  const k = (t - 0.85) / 0.15;
  return [Math.round(229 + k * 24), Math.round(169 + k * 72), Math.round(59 + k * 140)];
}

export function AnalyzerCanvas({
  engine,
  mode,
  params,
  isBypassed,
  isActive,
  showRawOverlay,
  perfTier,
}: AnalyzerCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const specBufferRef = useRef<HTMLCanvasElement | null>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const bypassRef = useRef(isBypassed);
  bypassRef.current = isBypassed;
  const overlayRef = useRef(showRawOverlay);
  overlayRef.current = showRawOverlay;
  const perfTierRef = useRef(perfTier);
  perfTierRef.current = perfTier;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let frameCount = 0;
    let specColImg: ImageData | null = null;
    const rawFreq = new Float32Array(1024);
    const enhFreq = new Float32Array(1024);
    const rawTime = new Float32Array(1024);
    const enhTime = new Float32Array(1024);

    if (!specBufferRef.current) {
      const off = document.createElement('canvas');
      off.width = 640;
      off.height = 240;
      const octx = off.getContext('2d');
      if (octx) {
        octx.fillStyle = '#0E1014';
        octx.fillRect(0, 0, off.width, off.height);
      }
      specBufferRef.current = off;
    }

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const scale = perfTierRef.current?.visualizerScale ?? 1;
      const dpr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 2) * scale);
      if (canvas.width !== Math.floor(rect.width * dpr) || canvas.height !== Math.floor(rect.height * dpr)) {
        canvas.width = Math.max(1, Math.floor(rect.width * dpr));
        canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { width: rect.width, height: rect.height };
    };

    const drawSpectrum = (w: number, h: number) => {
      const padL = 38;
      const padR = 14;
      const padT = 14;
      const padB = 26;
      const p = paramsRef.current;
      const sampleRate = engine.getSampleRate();
      const nyquist = sampleRate / 2;

      ctx.fillStyle = '#0E1014';
      ctx.fillRect(0, 0, w, h);

      // Highlight Harmonic Upscaling extension zone when exciter is active
      if (p.exciterDrive > 0 && !bypassRef.current) {
        const xStart = freqToX(p.exciterFreq, w, padL, padR);
        const gradZone = ctx.createLinearGradient(xStart, 0, w - padR, 0);
        gradZone.addColorStop(0, 'rgba(229, 169, 59, 0.015)');
        gradZone.addColorStop(1, `rgba(229, 169, 59, ${0.03 + (p.exciterDrive / 100) * 0.055})`);
        ctx.fillStyle = gradZone;
        ctx.fillRect(xStart, padT, w - padR - xStart, h - padT - padB);
      }

      // Highlight High-pass rumble cut zone
      if (p.highPassHz > 22 && !bypassRef.current) {
        const xHp = freqToX(p.highPassHz, w, padL, padR);
        ctx.fillStyle = 'rgba(108, 132, 158, 0.06)';
        ctx.fillRect(padL, padT, Math.max(0, xHp - padL), h - padT - padB);
      }

      // Grid lines
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
      ctx.lineWidth = 1;
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#636A78';

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const f of FREQ_TICKS) {
        const x = Math.round(freqToX(f, w, padL, padR)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, h - padB);
        ctx.stroke();
        ctx.fillText(formatFreq(f), x, h - padB + 7);
      }

      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const db of DB_TICKS) {
        const y = Math.round(dbToY(db, h, padT, padB)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.fillText(`${db}`, padL - 6, y);
      }

      // Noise gate threshold reference line
      if (p.noiseReduction > 0 && !bypassRef.current) {
        const yThresh = dbToY(p.noiseGateThreshold, h, padT, padB);
        ctx.save();
        ctx.strokeStyle = 'rgba(108, 132, 158, 0.45)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, yThresh);
        ctx.lineTo(w - padR, yThresh);
        ctx.stroke();
        ctx.fillStyle = '#8FA5BE';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`Gate ${p.noiseGateThreshold} dB`, padL + 6, yThresh - 3);
        ctx.restore();
      }

      // De-hum notch indicator line
      if (p.deHumMode !== 'off' && p.deHumAmount > 0 && !bypassRef.current) {
        const base = p.deHumMode === '50hz' ? 50 : 60;
        const xHum = freqToX(base, w, padL, padR);
        ctx.save();
        ctx.strokeStyle = 'rgba(224, 90, 79, 0.42)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(xHum, padT);
        ctx.lineTo(xHum, h - padB);
        ctx.stroke();
        ctx.restore();
      }

      const hasAnalysers = Boolean(engine.rawAnalyser && engine.enhancedAnalyser);
      if (hasAnalysers) {
        engine.rawAnalyser!.getFloatFrequencyData(rawFreq);
        engine.enhancedAnalyser!.getFloatFrequencyData(enhFreq);
      } else {
        rawFreq.fill(-95);
        enhFreq.fill(-95);
      }

      const plotCurve = (
        data: Float32Array,
        stroke: string,
        fillTop: string,
        fillBottom: string,
        lineWidth: number
      ) => {
        const steps = 180;
        const usableW = w - padL - padR;
        const logMin = Math.log10(MIN_FREQ);
        const logMax = Math.log10(MAX_FREQ);
        const binHz = nyquist / data.length;

        ctx.beginPath();
        for (let s = 0; s <= steps; s++) {
          const frac = s / steps;
          const freq = Math.pow(10, logMin + frac * (logMax - logMin));
          const exactBin = freq / binHz;
          const b0 = Math.max(0, Math.min(data.length - 1, Math.floor(exactBin)));
          const b1 = Math.max(0, Math.min(data.length - 1, b0 + 1));
          const mix = exactBin - b0;

          // Average slightly wider in upper octaves for smooth visual clarity
          let dbVal: number;
          if (exactBin > 24) {
            const span = Math.min(8, Math.floor(exactBin * 0.04));
            let sum = 0;
            let cnt = 0;
            for (let k = Math.max(0, b0 - span); k <= Math.min(data.length - 1, b0 + span); k++) {
              const v = Number.isFinite(data[k]) ? data[k] : MIN_DB;
              sum += v;
              cnt++;
            }
            dbVal = cnt > 0 ? sum / cnt : MIN_DB;
          } else {
            const v0 = Number.isFinite(data[b0]) ? data[b0] : MIN_DB;
            const v1 = Number.isFinite(data[b1]) ? data[b1] : MIN_DB;
            dbVal = v0 + (v1 - v0) * mix;
          }

          const x = padL + frac * usableW;
          const y = dbToY(dbVal, h, padT, padB);
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        ctx.stroke();

        ctx.lineTo(padL + usableW, h - padB);
        ctx.lineTo(padL, h - padB);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, padT, 0, h - padB);
        grad.addColorStop(0, fillTop);
        grad.addColorStop(1, fillBottom);
        ctx.fillStyle = grad;
        ctx.fill();
      };

      // Draw Raw curve behind Enhanced
      if (overlayRef.current || bypassRef.current) {
        plotCurve(
          rawFreq,
          bypassRef.current ? 'rgba(138, 165, 194, 0.95)' : 'rgba(108, 132, 158, 0.65)',
          bypassRef.current ? 'rgba(108, 132, 158, 0.25)' : 'rgba(108, 132, 158, 0.14)',
          'rgba(108, 132, 158, 0.0)',
          bypassRef.current ? 1.8 : 1.2
        );
      }

      // Draw Enhanced curve on top
      if (!bypassRef.current) {
        plotCurve(
          enhFreq,
          'rgba(229, 169, 59, 0.96)',
          'rgba(229, 169, 59, 0.24)',
          'rgba(229, 169, 59, 0.01)',
          1.9
        );
      }

      // Exciter crossover subtle label
      if (p.exciterDrive > 0 && !bypassRef.current) {
        const xExc = freqToX(p.exciterFreq, w, padL, padR);
        ctx.fillStyle = 'rgba(229, 169, 59, 0.68)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(`Harmonic ext. ${(p.exciterFreq / 1000).toFixed(1)}k+`, Math.min(w - 135, xExc + 6), padT + 4);
      }
    };

    const drawWaveform = (w: number, h: number) => {
      ctx.fillStyle = '#0E1014';
      ctx.fillRect(0, 0, w, h);

      const midY = h / 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.lineWidth = 1;
      for (const frac of [0.25, 0.5, 0.75]) {
        ctx.beginPath();
        ctx.moveTo(0, h * frac);
        ctx.lineTo(w, h * frac);
        ctx.stroke();
      }

      if (engine.rawAnalyser && engine.enhancedAnalyser) {
        engine.rawAnalyser.getFloatTimeDomainData(rawTime);
        engine.enhancedAnalyser.getFloatTimeDomainData(enhTime);
      } else {
        rawTime.fill(0);
        enhTime.fill(0);
      }

      // Trigger zero-crossing alignment for steady oscilloscope trace
      let startIdx = 0;
      for (let i = 1; i < 256; i++) {
        if (enhTime[i - 1] <= 0 && enhTime[i] > 0) {
          startIdx = i;
          break;
        }
      }
      const viewLen = 512;

      const drawTrace = (buf: Float32Array, color: string, width: number) => {
        ctx.beginPath();
        for (let i = 0; i < viewLen; i++) {
          const x = (i / (viewLen - 1)) * w;
          const y = midY - buf[startIdx + i] * (h * 0.42);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      };

      if (overlayRef.current || bypassRef.current) {
        drawTrace(rawTime, bypassRef.current ? '#8AA5C2' : 'rgba(108, 132, 158, 0.55)', bypassRef.current ? 1.8 : 1.2);
      }
      if (!bypassRef.current) {
        drawTrace(enhTime, '#E5A93B', 1.85);
      }
    };

    const drawSpectrogram = (w: number, h: number) => {
      const off = specBufferRef.current!;
      const octx = off.getContext('2d');
      if (!octx) return;

      const activeAnalyser = bypassRef.current ? engine.rawAnalyser : engine.enhancedAnalyser;
      if (activeAnalyser && isActive) {
        activeAnalyser.getFloatFrequencyData(enhFreq);
        // Shift left by 2px
        octx.drawImage(off, 2, 0, off.width - 2, off.height, 0, 0, off.width - 2, off.height);

        const nyquist = engine.getSampleRate() / 2;
        const logMin = Math.log10(MIN_FREQ);
        const logMax = Math.log10(MAX_FREQ);
        const binHz = nyquist / enhFreq.length;

        if (!specColImg || specColImg.height !== off.height) {
          specColImg = octx.createImageData(2, off.height);
        }
        const img = specColImg;
        for (let y = 0; y < off.height; y++) {
          const frac = 1 - y / (off.height - 1);
          const freq = Math.pow(10, logMin + frac * (logMax - logMin));
          const bin = Math.max(0, Math.min(enhFreq.length - 1, Math.round(freq / binHz)));
          const db = Number.isFinite(enhFreq[bin]) ? enhFreq[bin] : MIN_DB;
          const norm = (db - MIN_DB) / (MAX_DB - MIN_DB);
          const [r, g, b] = heatColor(norm);
          for (let x = 0; x < 2; x++) {
            const idx = (y * 2 + x) * 4;
            img.data[idx] = r;
            img.data[idx + 1] = g;
            img.data[idx + 2] = b;
            img.data[idx + 3] = 255;
          }
        }
        octx.putImageData(img, off.width - 2, 0);
      }

      ctx.drawImage(off, 0, 0, w, h);

      // Subtle frequency axis labels on left
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillStyle = 'rgba(236, 238, 242, 0.58)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const logMin = Math.log10(MIN_FREQ);
      const logMax = Math.log10(MAX_FREQ);
      for (const f of [100, 500, 1000, 4000, 8000, 16000]) {
        const frac = (Math.log10(f) - logMin) / (logMax - logMin);
        const y = (1 - frac) * h;
        ctx.fillText(formatFreq(f) + ' Hz', 8, y);
      }
    };

    const drawVectorscope = (w: number, h: number) => {
      ctx.fillStyle = '#0E1014';
      ctx.fillRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2;
      const radius = Math.min(w, h) * 0.42;

      // Polar reference rings & M/S axes
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      for (const r of [0.5, 1]) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // L / R diagonal axes
      ctx.beginPath();
      ctx.moveTo(cx - radius * 0.707, cy - radius * 0.707);
      ctx.lineTo(cx + radius * 0.707, cy + radius * 0.707);
      ctx.moveTo(cx + radius * 0.707, cy - radius * 0.707);
      ctx.lineTo(cx - radius * 0.707, cy + radius * 0.707);
      ctx.stroke();

      // M (vertical) & S (horizontal)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - radius);
      ctx.lineTo(cx, cy + radius);
      ctx.moveTo(cx - radius, cy);
      ctx.lineTo(cx + radius, cy);
      ctx.stroke();

      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#636A78';
      ctx.textAlign = 'center';
      ctx.fillText('MID (+)', cx, cy - radius - 8);
      ctx.fillText('L', cx - radius * 0.78, cy - radius * 0.72);
      ctx.fillText('R', cx + radius * 0.78, cy - radius * 0.72);

      const { left, right } = engine.getStereoTimeData();
      ctx.beginPath();
      for (let i = 0; i < left.length; i++) {
        const l = left[i];
        const r = right[i];
        // Rotate 45 deg so mono is vertical (Mid) and stereo difference is horizontal (Side)
        const x = cx + (r - l) * radius * 0.9;
        const y = cy - (l + r) * radius * 0.65;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = bypassRef.current ? 'rgba(138, 165, 194, 0.75)' : 'rgba(229, 169, 59, 0.78)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    };

    const render = () => {
      rafId = requestAnimationFrame(render);
      if (document.hidden) return;
      const skip = Math.max(1, perfTierRef.current?.visualizerFrameSkip ?? 1);
      frameCount += 1;
      if (frameCount % skip !== 0) return;

      const { width, height } = resize();
      if (mode === 'spectrum') drawSpectrum(width, height);
      else if (mode === 'waveform') drawWaveform(width, height);
      else if (mode === 'spectrogram') drawSpectrogram(width, height);
      else drawVectorscope(width, height);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [engine, mode, isActive]);

  return (
    <div className="relative w-full h-[185px] sm:h-[250px] lg:h-[290px] rounded-md overflow-hidden border border-[#262A33] bg-[#0E1014]">
      <canvas ref={canvasRef} className="block w-full h-full" />
      {!isActive && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
          <p className="text-[11px] sm:text-xs font-mono text-[#7A8291] bg-[#0E1014]/88 px-3 py-1.5 rounded border border-[#262A33] text-center max-w-[92%]">
            Press Play, load an audio file, or enable Live Input for live analysis
          </p>
        </div>
      )}
    </div>
  );
}
