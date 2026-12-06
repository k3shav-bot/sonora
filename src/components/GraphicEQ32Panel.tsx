import React, { useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { AutoEQSpeed, AutoEQState, EQ32_FREQUENCIES, formatEqFreq } from '../types/audio';
import { EQ32_QUICK_CURVES } from '../data/presets';
import { StudioFader } from './StudioFader';

interface GraphicEQ32PanelProps {
  eq32: number[];
  onChangeEq32: (next: number[], label?: string) => void;
  autoEq: AutoEQState;
  onToggleAutoEq: (enabled: boolean) => void;
  onChangeAutoEqStrength: (strength: number) => void;
  onChangeAutoEqSpeed: (speed: AutoEQSpeed) => void;
  isBypassed: boolean;
}

const MIN_DB = -12;
const MAX_DB = 12;

function clampDb(v: number): number {
  return Number(Math.max(MIN_DB, Math.min(MAX_DB, v)).toFixed(1));
}

export function GraphicEQ32Panel({
  eq32,
  onChangeEq32,
  autoEq,
  onToggleAutoEq,
  onChangeAutoEqStrength,
  onChangeAutoEqSpeed,
  isBypassed,
}: GraphicEQ32PanelProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const lastBandRef = useRef<number | null>(null);
  const [hoveredBand, setHoveredBand] = useState<number | null>(null);
  const [mobileZoomed, setMobileZoomed] = useState(false);

  const applyPointerToBands = (clientX: number, clientY: number, isStart: boolean) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const relX = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
    const relY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const bandIdx = Math.floor(relX * EQ32_FREQUENCIES.length);
    const gainDb = clampDb(MAX_DB - relY * (MAX_DB - MIN_DB));

    setHoveredBand(bandIdx);
    const next = [...eq32];

    if (!isStart && lastBandRef.current !== null && Math.abs(bandIdx - lastBandRef.current) > 1) {
      // Linearly interpolate skipped bands so fast drag sweeps draw smooth curves
      const startIdx = lastBandRef.current;
      const startVal = next[startIdx];
      const step = bandIdx > startIdx ? 1 : -1;
      const span = Math.abs(bandIdx - startIdx);
      for (let i = 1; i <= span; i++) {
        const idx = startIdx + i * step;
        const t = i / span;
        next[idx] = clampDb(startVal + (gainDb - startVal) * t);
      }
    } else {
      next[bandIdx] = gainDb;
    }

    lastBandRef.current = bandIdx;
    if (autoEq.enabled) {
      onToggleAutoEq(false);
    }
    onChangeEq32(next);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    applyPointerToBands(e.clientX, e.clientY, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el) return;
    if (draggingRef.current) {
      applyPointerToBands(e.clientX, e.clientY, false);
    } else {
      const rect = el.getBoundingClientRect();
      const relX = Math.max(0, Math.min(0.9999, (e.clientX - rect.left) / rect.width));
      setHoveredBand(Math.floor(relX * EQ32_FREQUENCIES.length));
    }
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
    lastBandRef.current = null;
  };

  const handleSmooth = () => {
    const next = eq32.map((v, i) => {
      const prev = eq32[Math.max(0, i - 1)];
      const after = eq32[Math.min(eq32.length - 1, i + 1)];
      return clampDb(prev * 0.25 + v * 0.5 + after * 0.25);
    });
    if (autoEq.enabled) onToggleAutoEq(false);
    onChangeEq32(next);
  };

  const handleInvert = () => {
    const next = eq32.map((v) => clampDb(-v));
    if (autoEq.enabled) onToggleAutoEq(false);
    onChangeEq32(next);
  };

  // Build smooth SVG polyline coordinates across 32 band centers
  const svgPoints = eq32
    .map((db, idx) => {
      const x = ((idx + 0.5) / EQ32_FREQUENCIES.length) * 1000;
      const y = ((MAX_DB - db) / (MAX_DB - MIN_DB)) * 220;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const svgFillPoints = `0,110 ${svgPoints} 1000,110`;

  const activeColor = isBypassed ? '#6C849E' : autoEq.enabled ? '#48B884' : '#E5A93B';

  return (
    <section className="rounded-2xl theater-panel flex flex-col overflow-hidden">
      {/* Header & Quick Curve Row */}
      <div className="px-4 sm:px-5 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-[15px] sm:text-[16px] font-semibold text-[#F2EFE9]">
            32-Band Cinema ISO Equalizer
          </h1>
          <p className="text-[12px] text-[#9D988E] mt-0.5">
            20 Hz – 20 kHz dubbing stage cascade. Drag across bands to sculpt, or double-tap to zero.
          </p>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-0.5 sm:flex-wrap sm:overflow-visible">
          {EQ32_QUICK_CURVES.map((curve) => {
            const isTheater = [
              'imax-thump',
              'grand-cinema',
              'theatrical-speech',
              'dolby-space',
              'broadway-hall',
              'vintage-film',
            ].includes(curve.id);
            return (
              <button
                key={curve.id}
                type="button"
                onClick={() => {
                  if (autoEq.enabled) onToggleAutoEq(false);
                  onChangeEq32([...curve.values], curve.label);
                }}
                className={`px-2.5 py-1.5 rounded border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isTheater
                    ? 'bg-[#1A1712] hover:bg-[#241F17] border-[#D9B36C]/40 text-[#EED091] hover:border-[#D9B36C]/75'
                    : 'bg-[#16181E] hover:bg-[#21242D] border-[#2C2A26] text-[#C9C3B8] hover:text-[#F2EFE9]'
                }`}
              >
                {curve.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={handleSmooth}
            className="px-2.5 py-1.5 rounded bg-[#0E1014] hover:bg-[#1E222A] border border-[#262A33] text-[11px] text-[#9299A6] hover:text-[#ECEEF2] transition-colors whitespace-nowrap shrink-0"
          >
            Smooth
          </button>
          <button
            type="button"
            onClick={handleInvert}
            className="px-2.5 py-1.5 rounded bg-[#0E1014] hover:bg-[#1E222A] border border-[#262A33] text-[11px] text-[#9299A6] hover:text-[#ECEEF2] transition-colors whitespace-nowrap shrink-0"
          >
            Invert
          </button>
          <button
            type="button"
            onClick={() => {
              if (autoEq.enabled) onToggleAutoEq(false);
              onChangeEq32(new Array(32).fill(0), 'EQ: Flat');
            }}
            className="px-2.5 py-1.5 rounded border border-[#262A33] hover:bg-[#1E222A] text-[11px] text-[#9299A6] hover:text-[#ECEEF2] inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            Zero
          </button>
        </div>
      </div>

      {/* Continuous Theater Auto-EQ Control Strip */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-[#D9B36C]/15 bg-[#0A0B0F]/90 grid grid-cols-1 lg:grid-cols-[auto_1fr_auto] gap-5 items-center">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-pressed={autoEq.enabled}
            onClick={() => onToggleAutoEq(!autoEq.enabled)}
            className={`px-4 py-2 rounded text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
              autoEq.enabled
                ? 'gold-btn'
                : 'bg-[#181A20] hover:bg-[#23252E] border border-[#D9B36C]/35 text-[#EED091]'
            }`}
          >
            {autoEq.enabled ? 'Theater Auto-EQ: Active' : 'Enable Theater Auto-EQ'}
          </button>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-[#F2EFE9] truncate">
              {autoEq.enabled ? autoEq.detectedGenre : 'Manual 32-Band Dubbing Mode'}
              {autoEq.enabled && autoEq.confidence > 0 && (
                <span className="font-mono text-[11px] font-normal text-[#EED091] ml-2 tabular-nums">
                  {autoEq.confidence}%
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#8E897F] truncate max-w-[380px]">
              {autoEq.enabled
                ? autoEq.vibeNote
                : 'Dynamically adapts sub-bass punch, orchestral warmth, and high-frequency spatial air.'}
            </p>
          </div>
        </div>

        {/* Live 6-zone spectral balance micro-bars */}
        <div className="grid grid-cols-6 gap-2 items-end max-w-[380px] w-full">
          {(
            [
              ['Sub', autoEq.bandBalance.sub],
              ['Bass', autoEq.bandBalance.bass],
              ['L-Mid', autoEq.bandBalance.lowMid],
              ['Vocal', autoEq.bandBalance.vocal],
              ['Pres', autoEq.bandBalance.presence],
              ['Air', autoEq.bandBalance.air],
            ] as Array<[string, number]>
          ).map(([lbl, pct]) => (
            <div key={lbl} className="flex flex-col gap-1">
              <div className="h-5 w-full rounded-[2px] bg-[#1A1D23] overflow-hidden flex items-end">
                <div
                  className="w-full transition-[height] duration-150"
                  style={{
                    height: `${Math.max(4, pct)}%`,
                    backgroundColor: autoEq.enabled ? '#48B884' : '#6C849E',
                  }}
                />
              </div>
              <span className="text-[9px] font-mono text-[#7A8291] text-center">{lbl}</span>
            </div>
          ))}
        </div>

        {/* Strength & Morph Speed */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="w-36">
            <StudioFader
              label="Strength"
              value={autoEq.strength}
              min={10}
              max={100}
              unit="%"
              defaultValue={70}
              accentColor="#48B884"
              onChange={onChangeAutoEqStrength}
            />
          </div>
          <div className="flex items-center gap-0.5 p-0.5 rounded bg-[#0E1014] border border-[#222630]">
            {(['gentle', 'balanced', 'fast'] as AutoEQSpeed[]).map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => onChangeAutoEqSpeed(spd)}
                className={`px-2 py-1 rounded text-[11px] capitalize transition-colors ${
                  autoEq.speed === spd
                    ? 'bg-[#222631] text-[#ECEEF2]'
                    : 'text-[#7A8291] hover:text-[#ECEEF2]'
                }`}
              >
                {spd}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Click-and-Drag 32-Band Interactive Surface */}
      <div className="p-3 sm:p-5 overflow-x-auto no-scrollbar">
        {/* Mobile Fit-All vs Wide-Scroll Mode Switch */}
        <div className="flex items-center justify-between gap-2 mb-2.5 lg:hidden text-[11px]">
          <span className="font-mono tabular-nums text-[#ECEEF2] truncate">
            {hoveredBand !== null
              ? `${formatEqFreq(EQ32_FREQUENCIES[hoveredBand])} Hz: ${eq32[hoveredBand] > 0 ? '+' : ''}${eq32[hoveredBand].toFixed(1)} dB`
              : mobileZoomed
                ? 'Scroll sideways to adjust bands'
                : 'Swipe finger to draw curve'}
          </span>
          <div className="flex items-center gap-0.5 p-0.5 rounded bg-[#0E1014] border border-[#222630] shrink-0">
            <button
              type="button"
              onClick={() => setMobileZoomed(false)}
              className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                !mobileZoomed ? 'bg-[#222631] text-[#E5A93B]' : 'text-[#88909E]'
              }`}
            >
              Fit all
            </button>
            <button
              type="button"
              onClick={() => setMobileZoomed(true)}
              className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                mobileZoomed ? 'bg-[#222631] text-[#E5A93B]' : 'text-[#88909E]'
              }`}
            >
              Zoom
            </button>
          </div>
        </div>

        <div className={`${mobileZoomed ? 'min-w-[780px]' : 'w-full lg:min-w-[820px]'} flex flex-col gap-2`}>
          {/* Active hovered band readout (desktop) */}
          <div className="hidden lg:flex items-center justify-between text-[11px] font-mono tabular-nums text-[#88909E] px-1">
            <span>Sub-Bass (20–80 Hz) · Bass (100–250 Hz) · Mid / Vocals (315–2.5k Hz) · Presence & Air (3.1k–20k Hz)</span>
            <span className="text-[#ECEEF2]">
              {hoveredBand !== null
                ? `${formatEqFreq(EQ32_FREQUENCIES[hoveredBand])} Hz: ${eq32[hoveredBand] > 0 ? '+' : ''}${eq32[hoveredBand].toFixed(1)} dB`
                : 'Drag across sliders to sculpt'}
            </span>
          </div>

          <div className="flex gap-1.5 sm:gap-2">
            {/* dB Scale Axis */}
            <div className="w-7 sm:w-9 h-[210px] sm:h-[230px] flex flex-col justify-between text-right pr-1 font-mono text-[9px] sm:text-[10px] tabular-nums text-[#636A78] select-none py-0.5">
              <span>+12</span>
              <span>+6</span>
              <span className="text-[#9299A6]">0</span>
              <span>-6</span>
              <span>-12</span>
            </div>

            {/* Interactive 32-Band Canvas + Fader Columns */}
            <div
              ref={trackRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={() => {
                if (!draggingRef.current) setHoveredBand(null);
              }}
              onDoubleClick={() => {
                if (hoveredBand !== null) {
                  const next = [...eq32];
                  next[hoveredBand] = 0;
                  if (autoEq.enabled) onToggleAutoEq(false);
                  onChangeEq32(next);
                }
              }}
              className="relative flex-1 h-[210px] sm:h-[230px] rounded bg-[#0E1014] border border-[#222630] select-none touch-none cursor-crosshair overflow-hidden"
            >
              {/* Horizontal dB grid lines */}
              {[0, 25, 50, 75, 100].map((pct) => (
                <div
                  key={pct}
                  className="pointer-events-none absolute left-0 right-0"
                  style={{
                    top: `${pct}%`,
                    height: '1px',
                    backgroundColor: pct === 50 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)',
                  }}
                />
              ))}

              {/* Smooth continuous response curve SVG */}
              <svg
                viewBox="0 0 1000 220"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 w-full h-full"
              >
                <polygon
                  points={svgFillPoints}
                  fill={activeColor}
                  fillOpacity={0.11}
                />
                <polyline
                  points={svgPoints}
                  fill="none"
                  stroke={activeColor}
                  strokeWidth={2}
                  strokeOpacity={0.78}
                />
              </svg>

              {/* 32 vertical slider tracks & thumbs */}
              <div className="relative z-10 grid grid-cols-32 h-full w-full">
                {EQ32_FREQUENCIES.map((freq, idx) => {
                  const db = eq32[idx] ?? 0;
                  const norm = (MAX_DB - db) / (MAX_DB - MIN_DB); // 0 = top (+12), 1 = bottom (-12)
                  const topPct = norm * 100;
                  const barTop = db >= 0 ? topPct : 50;
                  const barHeight = Math.abs(50 - topPct);
                  const isHov = hoveredBand === idx;

                  return (
                    <div
                      key={freq}
                      className={`relative h-full flex justify-center ${
                        isHov ? 'bg-white/[0.04]' : ''
                      }`}
                    >
                      {/* Center vertical slot */}
                      <div className="w-[2px] h-full bg-[#1C2028]" />
                      {/* Gain fill from 0 dB */}
                      <div
                        className="absolute w-[4px] rounded-[1px]"
                        style={{
                          top: `${barTop}%`,
                          height: `${barHeight}%`,
                          backgroundColor: activeColor,
                          opacity: isHov ? 1 : 0.82,
                        }}
                      />
                      {/* Fader cap */}
                      <div
                        className="absolute w-[12px] h-[6px] rounded-[1px] -translate-y-1/2 border border-[#0C0D0F] shadow"
                        style={{
                          top: `${Math.max(2, Math.min(98, topPct))}%`,
                          backgroundColor: isHov ? '#FFFFFF' : Math.abs(db) > 0.2 ? '#ECEEF2' : '#7A8291',
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 32 ISO Frequency Labels */}
          <div className="flex gap-1.5 sm:gap-2">
            <div className="w-7 sm:w-9 shrink-0" />
            <div className="flex-1 grid grid-cols-32 text-center font-mono text-[8px] sm:text-[9px] tabular-nums text-[#7A8291] select-none">
              {EQ32_FREQUENCIES.map((freq, idx) => {
                const showCompact = mobileZoomed || idx % 4 === 0 || idx === 31;
                return (
                  <span
                    key={freq}
                    className={`${showCompact ? 'inline' : 'hidden lg:inline'} ${
                      hoveredBand === idx
                        ? 'text-[#ECEEF2] font-semibold'
                        : idx % 2 === 0
                          ? 'text-[#88909E]'
                          : 'text-[#555C69]'
                    }`}
                  >
                    {formatEqFreq(freq)}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
