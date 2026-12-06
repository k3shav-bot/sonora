import React, { useEffect, useRef } from 'react';
import { SonoraDSPEngine } from '../audio/dspEngine';
import { DSPParams, LiveMeters } from '../types/audio';

interface CinemaSoundstageProps {
  engine: SonoraDSPEngine;
  params: DSPParams;
  meters: LiveMeters;
  isBypassed: boolean;
  isActive: boolean;
  onUpdateParam: <K extends keyof DSPParams>(key: K, value: DSPParams[K]) => void;
  compact?: boolean;
}

function dbToNorm(db: number, min = -60, max = 0): number {
  return Math.max(0, Math.min(1, (db - min) / (max - min)));
}

function VerticalMeter({
  label,
  subLabel,
  norm,
  valueText,
  accent = '#D9B36C',
  hot = false,
}: {
  label: string;
  subLabel?: string;
  norm: number;
  valueText: string;
  accent?: string;
  hot?: boolean;
}) {
  const pct = Math.max(2, Math.min(100, norm * 100));
  return (
    <div className="flex flex-col items-center gap-1.5 h-full min-w-[34px] sm:min-w-[40px]">
      <span className="font-mono text-[9px] tabular-nums text-[#C9C3B8] whitespace-nowrap">
        {valueText}
      </span>
      <div className="relative flex-1 w-3.5 sm:w-4 rounded-[2px] bg-[#090A0D] border border-[#272522] overflow-hidden flex items-end min-h-[130px]">
        {/* Subtle horizontal segment grooves */}
        <div
          className="pointer-events-none absolute inset-0 z-10 opacity-35"
          style={{
            backgroundImage:
              'repeating-linear-gradient(to top, rgba(0,0,0,0.85) 0px, rgba(0,0,0,0.85) 1px, transparent 1px, transparent 5px)',
          }}
        />
        <div
          className="w-full transition-[height] duration-75 ease-out rounded-t-[1px]"
          style={{
            height: `${pct}%`,
            background: hot
              ? 'linear-gradient(to top, #C69B4B 0%, #E5A93B 65%, #E05A4F 100%)'
              : `linear-gradient(to top, ${accent}88 0%, ${accent} 100%)`,
            boxShadow: pct > 12 ? `0 0 8px ${accent}55` : 'none',
          }}
        />
      </div>
      <div className="text-center leading-none">
        <div className="font-mono text-[9px] font-semibold text-[#E8E3D9]">{label}</div>
        {subLabel && <div className="text-[8px] text-[#7A756C] mt-0.5">{subLabel}</div>}
      </div>
    </div>
  );
}

export function CinemaSoundstage({
  engine,
  params,
  meters,
  isBypassed,
  isActive,
  onUpdateParam,
  compact = false,
}: CinemaSoundstageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const bypassRef = useRef(isBypassed);
  bypassRef.current = isBypassed;
  const metersRef = useRef(meters);
  metersRef.current = meters;

  const bandLevelsRef = useRef({ sub: 0.08, lowMid: 0.08, vocal: 0.08, air: 0.08 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const freq = new Uint8Array(512);
    let rafId = 0;
    let phase = 0;

    const render = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const analyser = bypassRef.current ? engine.rawAnalyser : engine.enhancedAnalyser;
      if (analyser) {
        analyser.getByteFrequencyData(freq);
      } else {
        freq.fill(0);
      }

      const avg = (a: number, b: number) => {
        let s = 0;
        for (let i = a; i < b; i++) s += freq[i];
        return s / Math.max(1, (b - a) * 255);
      };

      const subE = avg(1, 10);
      const lowMidE = avg(10, 36);
      const vocalE = avg(36, 120);
      const airE = avg(120, 290);
      const idle = subE < 0.01 && vocalE < 0.01;

      const smooth = (cur: number, target: number) => cur + (target - cur) * 0.22;
      bandLevelsRef.current = {
        sub: smooth(bandLevelsRef.current.sub, idle ? 0.08 + 0.03 * Math.sin(phase) : subE),
        lowMid: smooth(bandLevelsRef.current.lowMid, idle ? 0.07 + 0.03 * Math.cos(phase * 1.1) : lowMidE),
        vocal: smooth(bandLevelsRef.current.vocal, idle ? 0.09 + 0.02 * Math.sin(phase * 1.5) : vocalE),
        air: smooth(bandLevelsRef.current.air, idle ? 0.06 : airE),
      };

      phase += 0.014 + bandLevelsRef.current.sub * 0.018;

      const p = paramsRef.current;
      const m = metersRef.current;
      const bypassed = bypassRef.current;

      const cx = w / 2;
      const cy = h / 2 + 4;
      const rx = Math.min(w * 0.42, h * 0.44 * 1.38);
      const ry = Math.min(h * 0.39, rx * 0.74);

      // Deep obsidian radial background
      ctx.fillStyle = '#08090C';
      ctx.fillRect(0, 0, w, h);

      const stageGlow = ctx.createRadialGradient(cx, cy, 6, cx, cy, rx * 1.15);
      if (bypassed) {
        stageGlow.addColorStop(0, 'rgba(108, 132, 158, 0.14)');
        stageGlow.addColorStop(1, 'rgba(8, 9, 12, 0)');
      } else {
        stageGlow.addColorStop(0, `rgba(217, 179, 108, ${0.14 + bandLevelsRef.current.sub * 0.16})`);
        stageGlow.addColorStop(0.55, 'rgba(176, 134, 62, 0.05)');
        stageGlow.addColorStop(1, 'rgba(8, 9, 12, 0)');
      }
      ctx.fillStyle = stageGlow;
      ctx.fillRect(0, 0, w, h);

      // Concentric tilted golden acoustic stage rings (3D dubbing theater perspective)
      const gold = bypassed ? '108, 132, 158' : '217, 179, 108';
      for (const frac of [0.28, 0.54, 0.78, 1.0]) {
        ctx.strokeStyle = `rgba(${gold}, ${frac === 1 ? 0.34 : 0.14})`;
        ctx.lineWidth = frac === 1 ? 1.4 : 1;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx * frac, ry * frac, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Acoustic radial axis spokes
      ctx.strokeStyle = `rgba(${gold}, 0.08)`;
      ctx.lineWidth = 1;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
        ctx.stroke();
      }

      // Curved cinema screen arc at top ("SCREEN / STAGE")
      ctx.strokeStyle = `rgba(${gold}, 0.55)`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 1.06, ry * 1.06, 0, Math.PI * 1.28, Math.PI * 1.72);
      ctx.stroke();
      ctx.font = '9px "IBM Plex Mono", monospace';
      ctx.fillStyle = `rgba(${gold}, 0.75)`;
      ctx.textAlign = 'center';
      ctx.fillText('IMAX / ATMOS STAGE FRONT', cx, cy - ry * 1.09 - 4);

      // Live circular FFT aura hugging the stage perimeter
      if (!idle) {
        ctx.beginPath();
        const steps = 72;
        for (let i = 0; i <= steps; i++) {
          const ang = (i / steps) * Math.PI * 2;
          const bin = Math.floor(((i % 36) / 36) * 140) + 2;
          const fv = (freq[bin] / 255) * (bypassed ? 0.06 : 0.14);
          const x = cx + Math.cos(ang) * rx * (0.78 + fv);
          const y = cy + Math.sin(ang) * ry * (0.78 + fv);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = `rgba(${gold}, 0.36)`;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // Sweet-spot listener chair marker at center
      ctx.fillStyle = '#15161B';
      ctx.strokeStyle = `rgba(${gold}, 0.65)`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = `rgba(${gold}, 0.9)`;
      ctx.beginPath();
      ctx.moveTo(cx - 3.5, cy - 10);
      ctx.lineTo(cx, cy - 15.5);
      ctx.lineTo(cx + 3.5, cy - 10);
      ctx.closePath();
      ctx.fill();

      // Compute the 4 flagship spatial audio nodes
      const atmosAz =
        p.spatialEnabled && p.orbit8DEnabled ? m.orbitAzimuthDeg : p.spatialAzimuth;
      const atmosRad = ((atmosAz - 90) * Math.PI) / 180;
      const atmosDist = Math.max(0.32, Math.min(0.98, (p.spatialDepth - 0.5) / 7.5 * 0.68 + 0.3));

      const reverbAng = -Math.PI * 0.18 + Math.sin(phase * 0.45) * 0.28;
      const reverbDist = 0.52 + (p.reverbMix / 100) * 0.42;

      const lfeAng = Math.PI * 0.76 + Math.cos(phase * 0.38) * 0.18;
      const lfeDist = 0.48 + ((p.subBassPunch + p.subHarmonic) / 200) * 0.44;

      const dialogueY = cy - ry * (0.64 + (p.vocalEnhance / 100) * 0.16);

      const nodes = [
        {
          label: 'Atmos Surround',
          sub: p.orbit8DEnabled ? '8D Orbit' : `${Math.round(atmosAz)}°`,
          x: cx + Math.cos(atmosRad) * rx * atmosDist,
          y: cy + Math.sin(atmosRad) * ry * atmosDist,
          energy: bandLevelsRef.current.air + (p.spatialEnabled ? 0.35 : 0.05),
          color: bypassed ? '#6C849E' : '#EED091',
          active: p.spatialEnabled && !bypassed,
          primary: true,
        },
        {
          label: 'Orchestral Reverb',
          sub: p.reverbEnv === 'dry' ? 'Dry' : `${p.reverbMix}%`,
          x: cx + Math.cos(reverbAng) * rx * reverbDist,
          y: cy + Math.sin(reverbAng) * ry * reverbDist,
          energy: bandLevelsRef.current.lowMid + (p.reverbMix / 100) * 0.5,
          color: bypassed ? '#6C849E' : '#D9B36C',
          active: p.reverbEnv !== 'dry' && p.reverbMix > 0 && !bypassed,
          primary: false,
        },
        {
          label: 'Sub-Bass LFE',
          sub: `${Math.round(Math.max(p.subBassPunch, p.subHarmonic))}%`,
          x: cx + Math.cos(lfeAng) * rx * lfeDist,
          y: cy + Math.sin(lfeAng) * ry * lfeDist,
          energy: bandLevelsRef.current.sub * 1.4 + (p.subBassPunch / 100) * 0.3,
          color: bypassed ? '#6C849E' : '#E58F4B',
          active: (p.subBassPunch > 0 || p.subHarmonic > 0) && !bypassed,
          primary: false,
        },
        {
          label: 'Center Dialogue',
          sub: p.vocalEnhance === 0 ? '0%' : `${p.vocalEnhance > 0 ? '+' : ''}${p.vocalEnhance}%`,
          x: cx,
          y: dialogueY,
          energy: bandLevelsRef.current.vocal + Math.abs(p.vocalEnhance) / 250,
          color: bypassed ? '#6C849E' : '#48B884',
          active: !bypassed,
          primary: false,
        },
      ];

      // Draw acoustic beams & glowing nodes
      for (const n of nodes) {
        ctx.strokeStyle = `${n.color}${n.active ? '45' : '20'}`;
        ctx.lineWidth = n.primary ? 1.4 : 1;
        ctx.setLineDash(n.primary ? [] : [3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(n.x, n.y);
        ctx.stroke();
        ctx.setLineDash([]);

        const haloR = (n.primary ? 22 : 17) + n.energy * 18;
        const g = ctx.createRadialGradient(n.x, n.y, 1, n.x, n.y, haloR);
        g.addColorStop(0, `${n.color}${n.active ? '66' : '28'}`);
        g.addColorStop(1, 'rgba(8, 9, 12, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(n.x, n.y, haloR, 0, Math.PI * 2);
        ctx.fill();

        const coreR = (n.primary ? 7.5 : 5.5) + n.energy * 3;
        ctx.fillStyle = n.color;
        ctx.beginPath();
        ctx.arc(n.x, n.y, coreR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#070709';
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Crisp node label
        ctx.font = '10px "Manrope", sans-serif';
        ctx.fillStyle = n.active ? '#F2EFE9' : '#8A857C';
        ctx.textAlign = 'center';
        const labelOffset = n.y < cy ? -coreR - 14 : coreR + 14;
        ctx.fillText(n.label, n.x, n.y + labelOffset);
        ctx.font = '9px "IBM Plex Mono", monospace';
        ctx.fillStyle = n.active ? n.color : '#68645C';
        ctx.fillText(n.sub, n.x, n.y + labelOffset + (n.y < cy ? 10 : 10));
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [engine]);

  const updateAtmosFromPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2 + 4;
    const rx = Math.min(rect.width * 0.42, rect.height * 0.44 * 1.38);
    const ry = Math.min(rect.height * 0.39, rx * 0.74);

    const dx = (clientX - rect.left - cx) / Math.max(1, rx);
    const dy = (clientY - rect.top - cy) / Math.max(1, ry);
    const azDeg = Math.round((Math.atan2(dx, -dy) * 180) / Math.PI);
    const dist = Math.max(0, Math.min(1, Math.hypot(dx, dy)));
    const depth = Number((0.5 + dist * 7.5).toFixed(1));

    if (!params.spatialEnabled) onUpdateParam('spatialEnabled', true);
    if (params.orbit8DEnabled) onUpdateParam('orbit8DEnabled', false);
    onUpdateParam('spatialAzimuth', azDeg);
    onUpdateParam('spatialDepth', depth);
  };

  const outLNorm = dbToNorm(meters.outputPeakL);
  const outRNorm = dbToNorm(meters.outputPeakR);
  const subNorm = Math.min(1, bandLevelsRef.current.sub * 1.35 + (isActive && !isBypassed ? params.subBassPunch * 0.002 : 0));
  const lowMidNorm = Math.min(1, bandLevelsRef.current.lowMid * 1.35);

  const fmtDb = (db: number) => (db <= -68 ? '-inf' : `${db.toFixed(0)}`);

  return (
    <div
      className={`grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3 items-stretch ${
        compact ? 'min-h-[210px] sm:min-h-[250px]' : 'min-h-[250px] sm:min-h-[300px]'
      }`}
    >
      {/* Interactive Golden 3D Acoustic Stage Canvas */}
      <div className="relative rounded-xl overflow-hidden glass-well min-h-[210px] sm:min-h-[250px]">
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            draggingRef.current = true;
            updateAtmosFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            updateAtmosFromPointer(e.clientX, e.clientY);
          }}
          onPointerUp={() => {
            draggingRef.current = false;
          }}
          className="block w-full h-full touch-none cursor-grab active:cursor-grabbing"
        />
        <div className="pointer-events-none absolute bottom-2 left-3 right-3 flex items-center justify-between text-[10px] font-mono text-[#8A857C]">
          <span>Drag stage to steer Atmos Surround node</span>
          <span className="hidden sm:inline text-[#D9B36C]/85">
            {isBypassed ? 'Theater Bypass' : params.orbit8DEnabled ? '360° 8D Orbit Active' : '7.1.4 Dubbing Field'}
          </span>
        </div>
      </div>

      {/* Tall Vertical Orchestral L/R dB & Sub-Bass / L-Mid Level Meters */}
      <div className="rounded-xl glass-well px-3 py-2.5 flex items-stretch justify-around md:justify-center gap-2.5 sm:gap-3">
        {/* Scale ticks column */}
        <div className="hidden sm:flex flex-col justify-between py-5 text-right font-mono text-[8px] tabular-nums text-[#66635C] select-none pr-0.5">
          <span>0</span>
          <span>-6</span>
          <span>-12</span>
          <span>-24</span>
          <span>-48</span>
        </div>
        <VerticalMeter
          label="L"
          subLabel="Orch"
          norm={outLNorm}
          valueText={fmtDb(meters.outputPeakL)}
          accent={isBypassed ? '#6C849E' : '#D9B36C'}
          hot={meters.outputPeakL > -3}
        />
        <VerticalMeter
          label="R"
          subLabel="Orch"
          norm={outRNorm}
          valueText={fmtDb(meters.outputPeakR)}
          accent={isBypassed ? '#6C849E' : '#D9B36C'}
          hot={meters.outputPeakR > -3}
        />
        <div className="w-px bg-[#24221F] my-2" />
        <VerticalMeter
          label="LFE"
          subLabel="Sub"
          norm={subNorm}
          valueText={`${Math.round(subNorm * 100)}%`}
          accent={isBypassed ? '#6C849E' : '#E58F4B'}
        />
        <VerticalMeter
          label="LM"
          subLabel="Warm"
          norm={lowMidNorm}
          valueText={`${Math.round(lowMidNorm * 100)}%`}
          accent={isBypassed ? '#6C849E' : '#48B884'}
        />
      </div>
    </div>
  );
}
