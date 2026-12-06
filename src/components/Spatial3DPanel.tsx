import React, { useEffect, useRef } from 'react';
import {
  CalibrationDevice,
  DSPParams,
  OrbitPattern,
  SpeakerLayout,
} from '../types/audio';
import { CALIBRATION_PROFILES } from '../data/presets';
import { StudioFader } from './StudioFader';

interface Spatial3DPanelProps {
  params: DSPParams;
  liveOrbitAzimuthDeg: number;
  onUpdateParam: <K extends keyof DSPParams>(key: K, value: DSPParams[K]) => void;
}

const SPEAKER_LAYOUTS: Array<{
  id: SpeakerLayout;
  label: string;
  angles: number[]; // degrees relative to front (0 = straight ahead)
  note: string;
}> = [
  { id: 'stereo', label: '2.0 Stereo', angles: [-30, 30], note: 'Direct reference pair' },
  { id: 'nearfield', label: 'Nearfield', angles: [-24, 24], note: 'Tight studio monitors' },
  { id: 'front-stage', label: 'Front Stage', angles: [-42, 0, 42], note: 'Wide concert proscenium' },
  { id: 'surround-51', label: '5.1 Surround', angles: [-30, 0, 30, -110, 110], note: 'Cinema wrap-around field' },
  { id: 'immersion-71', label: '7.1 Immersion', angles: [-30, 0, 30, -90, 90, -140, 140], note: 'Full 360° enveloping dome' },
];

export function Spatial3DPanel({
  params,
  liveOrbitAzimuthDeg,
  onUpdateParam,
}: Spatial3DPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const trailRef = useRef<Array<{ x: number; y: number }>>([]);

  const activeAzimuth = params.spatialEnabled && params.orbit8DEnabled
    ? liveOrbitAzimuthDeg
    : params.spatialAzimuth;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = 280;
    if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = size / 2;
    const cy = size / 2;
    const maxR = size * 0.42;

    ctx.fillStyle = '#0E1014';
    ctx.fillRect(0, 0, size, size);

    // Distance rings
    ctx.strokeStyle = 'rgba(255,255,255,0.065)';
    ctx.lineWidth = 1;
    for (const frac of [0.33, 0.66, 1.0]) {
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * frac, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Crosshairs
    ctx.strokeStyle = 'rgba(255,255,255,0.045)';
    ctx.beginPath();
    ctx.moveTo(cx, cy - maxR);
    ctx.lineTo(cx, cy + maxR);
    ctx.moveTo(cx - maxR, cy);
    ctx.lineTo(cx + maxR, cy);
    ctx.stroke();

    // Cardinal labels
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#636A78';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FRONT', cx, cy - maxR - 11);
    ctx.fillText('REAR', cx, cy + maxR + 11);
    ctx.fillText('L', cx - maxR - 11, cy);
    ctx.fillText('R', cx + maxR + 11, cy);

    // Virtual surround speaker nodes
    const layout = SPEAKER_LAYOUTS.find((l) => l.id === params.speakerLayout) || SPEAKER_LAYOUTS[0];
    for (const deg of layout.angles) {
      const rad = (deg * Math.PI) / 180;
      const sx = cx + Math.sin(rad) * (maxR * 0.96);
      const sy = cy - Math.cos(rad) * (maxR * 0.96);
      ctx.fillStyle = params.spatialEnabled ? 'rgba(108, 132, 158, 0.85)' : 'rgba(99, 106, 120, 0.35)';
      ctx.beginPath();
      ctx.arc(sx, sy, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Orbit radius ring
    const distNorm = Math.max(0.18, Math.min(1, (params.spatialDepth - 0.5) / 7.5 * 0.78 + 0.2));
    const orbitR = maxR * distNorm;
    if (params.spatialEnabled) {
      ctx.save();
      ctx.strokeStyle = params.orbit8DEnabled
        ? 'rgba(229, 169, 59, 0.35)'
        : 'rgba(229, 169, 59, 0.16)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, orbitR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Listener head icon at center
    ctx.fillStyle = '#1D212A';
    ctx.strokeStyle = '#4B5363';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Nose indicator facing Front (-Y)
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy - 12);
    ctx.lineTo(cx, cy - 18);
    ctx.lineTo(cx + 4, cy - 12);
    ctx.closePath();
    ctx.fillStyle = '#88909E';
    ctx.fill();
    // Headphone cups (L/R)
    ctx.fillStyle = params.spatialEnabled ? '#E5A93B' : '#636A78';
    ctx.fillRect(cx - 17, cy - 5, 4, 10);
    ctx.fillRect(cx + 13, cy - 5, 4, 10);

    // Active sound source dot + 8D orbit trail
    const azRad = (activeAzimuth * Math.PI) / 180;
    const px = cx + Math.sin(azRad) * orbitR;
    const py = cy - Math.cos(azRad) * orbitR;

    if (params.spatialEnabled && params.orbit8DEnabled) {
      trailRef.current.push({ x: px, y: py });
      if (trailRef.current.length > 26) trailRef.current.shift();
      for (let i = 1; i < trailRef.current.length; i++) {
        const alpha = (i / trailRef.current.length) * 0.55;
        ctx.strokeStyle = `rgba(229, 169, 59, ${alpha})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(trailRef.current[i - 1].x, trailRef.current[i - 1].y);
        ctx.lineTo(trailRef.current[i].x, trailRef.current[i].y);
        ctx.stroke();
      }
    } else {
      trailRef.current = [];
    }

    // Beam from head to source
    ctx.strokeStyle = params.spatialEnabled ? 'rgba(229, 169, 59, 0.32)' : 'rgba(108, 132, 158, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(px, py);
    ctx.stroke();

    // Source node (size subtly reflects elevation height)
    const nodeR = 7 + (params.spatialElevation / 60) * 2.5;
    ctx.fillStyle = params.spatialEnabled ? '#E5A93B' : '#6C849E';
    ctx.beginPath();
    ctx.arc(px, py, nodeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0C0D0F';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }, [activeAzimuth, params.spatialDepth, params.spatialElevation, params.spatialEnabled, params.orbit8DEnabled, params.speakerLayout]);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const dx = clientX - rect.left - cx;
    const dy = clientY - rect.top - cy;

    const azDeg = Math.round((Math.atan2(dx, -dy) * 180) / Math.PI);
    const maxR = rect.width * 0.42;
    const distFrac = Math.max(0, Math.min(1, Math.hypot(dx, dy) / maxR));
    const depth = Number((0.5 + distFrac * 7.5).toFixed(1));

    if (!params.spatialEnabled) onUpdateParam('spatialEnabled', true);
    if (params.orbit8DEnabled) onUpdateParam('orbit8DEnabled', false);
    onUpdateParam('spatialAzimuth', azDeg);
    onUpdateParam('spatialDepth', depth);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current) return;
    updateFromPointer(e.clientX, e.clientY);
  };

  return (
    <section className="rounded-2xl theater-panel p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-[310px_1fr_1fr] gap-6 lg:gap-8 items-start">
      {/* Column 1: Interactive 360° HRTF Polar Stage */}
      <div className="flex flex-col items-center gap-3 w-full">
        <div className="w-full flex items-center justify-between gap-2">
          <h1 className="text-[15px] font-semibold text-[#F4F1EA] tracking-wide">3D HRTF Sound Stage</h1>
          <button
            type="button"
            aria-pressed={params.spatialEnabled}
            onClick={() => onUpdateParam('spatialEnabled', !params.spatialEnabled)}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-all whitespace-nowrap shrink-0 ${
              params.spatialEnabled
                ? 'gold-btn'
                : 'glass-chip text-[#C4BFB5] hover:text-[#F4F1EA]'
            }`}
          >
            {params.spatialEnabled ? '3D Active' : 'Enable 3D'}
          </button>
        </div>

        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => {
            draggingRef.current = false;
          }}
          className="w-full max-w-[280px] aspect-square rounded-md border border-[#262A33] touch-none cursor-grab active:cursor-grabbing"
        />

        <div className="w-full flex items-center justify-between font-mono text-[11px] tabular-nums text-[#9299A6] px-1">
          <span>Az: {Math.round(activeAzimuth)}°</span>
          <span>El: {params.spatialElevation > 0 ? `+${params.spatialElevation}` : params.spatialElevation}°</span>
          <span>Dist: {params.spatialDepth.toFixed(1)}m</span>
        </div>
        <p className="text-[11px] text-[#7A8291] text-center">
          Drag the amber node around the listener head to position audio in 3D space.
        </p>
      </div>

      {/* Column 2: 8D Auto-Orbit & Surround Placement */}
      <div className="flex flex-col gap-5 lg:border-l lg:border-[#1D2027] lg:pl-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-[#ECEEF2]">8D Auto-Orbit & Position</h2>
            <p className="text-[12px] text-[#9299A6] mt-0.5">
              Binaural head-related transfer function (HRTF) 360° panning. Best experienced on headphones.
            </p>
          </div>
          <button
            type="button"
            aria-pressed={params.orbit8DEnabled}
            onClick={() => {
              const next = !params.orbit8DEnabled;
              if (next && !params.spatialEnabled) onUpdateParam('spatialEnabled', true);
              onUpdateParam('orbit8DEnabled', next);
            }}
            className={`px-3 py-1.5 rounded text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
              params.orbit8DEnabled
                ? 'bg-[#E5A93B] text-[#0C0D0F]'
                : 'bg-[#1F232C] border border-[#323846] text-[#ECEEF2] hover:bg-[#282E3A]'
            }`}
          >
            {params.orbit8DEnabled ? '8D Orbit: On' : '8D Auto-Orbit'}
          </button>
        </div>

        <StudioFader
          label="3D spatial intensity (wet/dry)"
          value={params.spatialMix}
          min={0}
          max={100}
          unit="%"
          defaultValue={65}
          disabled={!params.spatialEnabled}
          onChange={(v) => onUpdateParam('spatialMix', v)}
        />

        <StudioFader
          label="8D orbit speed"
          value={params.orbit8DSpeed}
          min={0.04}
          max={0.6}
          step={0.01}
          defaultValue={0.14}
          formatValue={(v) => `${v.toFixed(2)} rev/s`}
          disabled={!params.spatialEnabled || !params.orbit8DEnabled}
          onChange={(v) => onUpdateParam('orbit8DSpeed', v)}
        />

        <div className={`flex flex-col gap-1.5 ${!params.spatialEnabled || !params.orbit8DEnabled ? 'opacity-45' : ''}`}>
          <span className="text-[12px] font-medium text-[#C5CBD6]">Orbit trajectory</span>
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded bg-[#0E1014] border border-[#222630]">
            {(
              [
                ['cw', 'Clockwise'],
                ['ccw', 'Counter-CW'],
                ['figure8', 'Figure-8'],
              ] as Array<[OrbitPattern, string]>
            ).map(([pat, label]) => (
              <button
                key={pat}
                type="button"
                disabled={!params.spatialEnabled || !params.orbit8DEnabled}
                onClick={() => onUpdateParam('orbit8DPattern', pat)}
                className={`py-1.5 px-2 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  params.orbit8DPattern === pat
                    ? 'bg-[#222631] text-[#E5A93B]'
                    : 'text-[#88909E] hover:text-[#ECEEF2]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#1D2027]">
          <StudioFader
            label="Azimuth angle"
            value={params.spatialAzimuth}
            min={-180}
            max={180}
            unit="°"
            defaultValue={0}
            disabled={!params.spatialEnabled || params.orbit8DEnabled}
            onChange={(v) => onUpdateParam('spatialAzimuth', v)}
          />
          <StudioFader
            label="Elevation height"
            value={params.spatialElevation}
            min={-60}
            max={60}
            unit="°"
            defaultValue={8}
            disabled={!params.spatialEnabled}
            onChange={(v) => onUpdateParam('spatialElevation', v)}
          />
        </div>

        <StudioFader
          label="Virtual room depth"
          value={params.spatialDepth}
          min={0.5}
          max={8.0}
          step={0.1}
          defaultValue={1.8}
          formatValue={(v) => `${v.toFixed(1)} m`}
          disabled={!params.spatialEnabled}
          onChange={(v) => onUpdateParam('spatialDepth', v)}
        />
      </div>

      {/* Column 3: Virtual Surround Speakers & Output Calibration */}
      <div className="flex flex-col gap-6 lg:border-l lg:border-[#1D2027] lg:pl-8">
        <div className="flex flex-col gap-2.5">
          <div>
            <h2 className="text-[15px] font-semibold text-[#ECEEF2]">Virtual Speaker Layout</h2>
            <p className="text-[12px] text-[#9299A6] mt-0.5">
              Adjusts surround stereo spread and Haas acoustic crossfeed.
            </p>
          </div>
          <div className="divide-y divide-[#1D2027] border-t border-b border-[#1D2027]">
            {SPEAKER_LAYOUTS.map((l) => {
              const active = params.speakerLayout === l.id;
              return (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => {
                    if (!params.spatialEnabled) onUpdateParam('spatialEnabled', true);
                    onUpdateParam('speakerLayout', l.id);
                  }}
                  className={`w-full py-2.5 px-2 flex items-center justify-between gap-2 text-left transition-colors ${
                    active ? 'bg-[#1D212A] text-[#ECEEF2]' : 'text-[#A0A8B6] hover:bg-[#171A20]'
                  }`}
                >
                  <div>
                    <div className={`text-[12px] font-semibold ${active ? 'text-[#E5A93B]' : 'text-[#ECEEF2]'}`}>
                      {l.label}
                    </div>
                    <div className="text-[11px] text-[#7A8291]">{l.note}</div>
                  </div>
                  <span className="font-mono text-[10px] text-[#7A8291] tabular-nums">
                    {l.angles.length} ch
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <div>
            <h2 className="text-[15px] font-semibold text-[#ECEEF2]">Output Device Calibration</h2>
            <p className="text-[12px] text-[#9299A6] mt-0.5">
              Acoustic target curve matching your listening hardware.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-1.5">
            {(Object.keys(CALIBRATION_PROFILES) as CalibrationDevice[]).map((key) => {
              const prof = CALIBRATION_PROFILES[key];
              const selected = params.calibrationDevice === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onUpdateParam('calibrationDevice', key)}
                  className={`px-3 py-2 rounded border text-left transition-colors flex items-center justify-between gap-3 ${
                    selected
                      ? 'bg-[#1F232C] border-[#E5A93B]/60 text-[#ECEEF2]'
                      : 'bg-[#0E1014] border-[#222630] text-[#9299A6] hover:text-[#ECEEF2]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-[#ECEEF2]">{prof.name}</div>
                    <div className="text-[11px] text-[#7A8291] truncate">{prof.subtitle}</div>
                  </div>
                  <span className="font-mono text-[10px] tabular-nums text-[#8FA5BE] shrink-0">
                    {prof.lowDb >= 0 ? `+${prof.lowDb}` : prof.lowDb} /{' '}
                    {prof.midDb >= 0 ? `+${prof.midDb}` : prof.midDb} /{' '}
                    {prof.highDb >= 0 ? `+${prof.highDb}` : prof.highDb}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
