import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import {
  ComputedSpeakerAcoustics,
  SpeakerGroup,
  SpeakerId,
  VirtualSpeaker,
} from '../../types/sare';
import { ControlMode, RoutingMatrixState, SpeakerPermission } from '../../types/sai';
import { createDefaultChannelEqBands } from '../../data/sarePresets';

const GROUP_COLORS: Record<SpeakerGroup, { hex: string; label: string }> = {
  front: { hex: '#D9B36C', label: 'FRT' },
  side: { hex: '#5EB8C4', label: 'SID' },
  rear: { hex: '#8A9AE0', label: 'RER' },
  overhead: { hex: '#E59B56', label: 'OHD' },
  lfe: { hex: '#DF6A56', label: 'LFE' },
};

const MIN_GAIN_DB = -24;
const MAX_GAIN_DB = 12;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function gainToPct(db: number): number {
  return clamp(((db - MIN_GAIN_DB) / (MAX_GAIN_DB - MIN_GAIN_DB)) * 100, 0, 100);
}

/**
 * Deterministic biquad magnitude approximation in dB for the miniature per-channel OLED curve.
 */
function computeChannelCurvePoints(spk: VirtualSpeaker): string {
  const eqBands = spk.eqBands ?? createDefaultChannelEqBands();
  const isLfe = spk.id === 'LFE';
  const pts: string[] = [];
  const steps = 28;
  const fMin = 24;
  const fMax = 18000;
  const ratio = fMax / fMin;

  for (let i = 0; i <= steps; i++) {
    const f = fMin * Math.pow(ratio, i / steps);
    let db = 0;

    // Speaker crossover (24 dB/oct LR4 approximation)
    const xo = clamp(spk.crossoverHz, 40, 200);
    if (isLfe) {
      if (f > xo) {
        const oct = Math.log2(f / xo);
        db -= Math.min(18, oct * 14);
      }
    } else if (f < xo) {
      const oct = Math.log2(xo / f);
      db -= Math.min(18, oct * 14);
    }

    // Channel HPF
    if (spk.hpfEnabled && spk.hpfHz && f < spk.hpfHz) {
      const oct = Math.log2(spk.hpfHz / f);
      db -= Math.min(18, oct * 12);
    }

    // Channel LPF
    if (spk.lpfEnabled && spk.lpfHz && f > spk.lpfHz) {
      const oct = Math.log2(f / spk.lpfHz);
      db -= Math.min(18, oct * 12);
    }

    // 4-band Parametric EQ
    if (spk.eqEnabled) {
      for (const b of eqBands) {
        if (Math.abs(b.gainDb) < 0.05) continue;
        const octDist = Math.log2(f / Math.max(20, b.freqHz));
        const bw = 0.72 / Math.max(0.4, b.q);
        const bell = Math.exp(-(octDist * octDist) / (2 * bw * bw));
        db += b.gainDb * bell;
      }
    }

    const x = (i / steps) * 60;
    const clampedDb = clamp(db, -14, 14);
    const y = 13 - (clampedDb / 14) * 10.5;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }

  return pts.join(' ');
}

interface QuantumChannelStripProps {
  index: number; // 1..16
  speaker: VirtualSpeaker;
  acoustic?: ComputedSpeakerAcoustics;
  permission: SpeakerPermission;
  routingRow: RoutingMatrixState[SpeakerId];
  selected: boolean;
  hasAnySolo: boolean;
  registerMeterRef: (id: SpeakerId, el: HTMLDivElement | null) => void;
  registerPeakRef: (id: SpeakerId, el: HTMLDivElement | null) => void;
  onSelect: (id: SpeakerId) => void;
  onUpdateSpeaker: (id: SpeakerId, patch: Partial<VirtualSpeaker>) => void;
  onUpdatePermission: (id: SpeakerId, patch: Partial<SpeakerPermission>) => void;
}

export const QuantumChannelStrip: React.FC<QuantumChannelStripProps> = React.memo(
  ({
    index,
    speaker,
    acoustic,
    permission,
    routingRow,
    selected,
    hasAnySolo,
    registerMeterRef,
    registerPeakRef,
    onSelect,
    onUpdateSpeaker,
    onUpdatePermission,
  }) => {
    const faderTrackRef = useRef<HTMLDivElement | null>(null);
    const [draggingFader, setDraggingFader] = useState(false);
    const trimDragRef = useRef<{ startY: number; startTrim: number } | null>(null);

    const groupMeta = GROUP_COLORS[speaker.group];
    const isEffectivelyAudible = speaker.power && !speaker.mute && (!hasAnySolo || speaker.solo);
    const trimDb = speaker.inputTrimDb ?? 0;

    const curvePoints = useMemo(
      () => computeChannelCurvePoints(speaker),
      [
        speaker.id,
        speaker.crossoverHz,
        speaker.hpfEnabled,
        speaker.hpfHz,
        speaker.lpfEnabled,
        speaker.lpfHz,
        speaker.eqEnabled,
        speaker.eqBands,
      ]
    );

    const primaryBus = useMemo(() => {
      if (!routingRow) return 'DIR';
      let bestKey = 'DIR';
      let bestVal = 0;
      for (const [k, v] of Object.entries(routingRow)) {
        if (typeof v === 'number' && v > bestVal) {
          bestVal = v;
          bestKey = k.slice(0, 3).toUpperCase();
        }
      }
      return bestKey;
    }, [routingRow]);

    const hasFxActive = Boolean(
      speaker.eqEnabled ||
        speaker.compEnabled ||
        speaker.hpfEnabled ||
        speaker.lpfEnabled ||
        speaker.satEnabled ||
        Math.abs(trimDb) > 0.05
    );

    // Fader pointer capture
    const updateGainFromPointer = useCallback(
      (clientY: number, fine: boolean) => {
        const track = faderTrackRef.current;
        if (!track) return;
        const rect = track.getBoundingClientRect();
        const relY = clamp((rect.bottom - clientY) / Math.max(1, rect.height), 0, 1);
        const rawDb = MIN_GAIN_DB + relY * (MAX_GAIN_DB - MIN_GAIN_DB);
        const step = fine ? 0.1 : 0.25;
        const snapped = Number((Math.round(rawDb / step) * step).toFixed(2));
        onUpdateSpeaker(speaker.id, { gainDb: clamp(snapped, MIN_GAIN_DB, MAX_GAIN_DB) });
      },
      [onUpdateSpeaker, speaker.id]
    );

    const handleFaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      onSelect(speaker.id);
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraggingFader(true);
      updateGainFromPointer(e.clientY, e.shiftKey);
    };

    const handleFaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingFader) return;
      updateGainFromPointer(e.clientY, e.shiftKey);
    };

    const handleFaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingFader) return;
      setDraggingFader(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };

    const handleFaderKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 0.2 : 1.0;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
        e.preventDefault();
        onUpdateSpeaker(speaker.id, { gainDb: clamp(Number((speaker.gainDb + step).toFixed(2)), MIN_GAIN_DB, MAX_GAIN_DB) });
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
        e.preventDefault();
        onUpdateSpeaker(speaker.id, { gainDb: clamp(Number((speaker.gainDb - step).toFixed(2)), MIN_GAIN_DB, MAX_GAIN_DB) });
      } else if (e.key === 'Home') {
        e.preventDefault();
        onUpdateSpeaker(speaker.id, { gainDb: 0 });
      }
    };

    // Input Trim rotary drag
    const handleTrimPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      onSelect(speaker.id);
      e.currentTarget.setPointerCapture(e.pointerId);
      trimDragRef.current = { startY: e.clientY, startTrim: trimDb };
    };

    const handleTrimPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = trimDragRef.current;
      if (!drag) return;
      const dy = drag.startY - e.clientY;
      const sens = e.shiftKey ? 0.05 : 0.14;
      const next = clamp(Math.round((drag.startTrim + dy * sens) * 4) / 4, -12, 12);
      onUpdateSpeaker(speaker.id, { inputTrimDb: next });
    };

    const handleTrimPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!trimDragRef.current) return;
      trimDragRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };

    const cycleAiMode = (e: React.MouseEvent) => {
      e.stopPropagation();
      const order: ControlMode[] = ['manual', 'ai-assisted', 'ai-auto'];
      const curIdx = order.indexOf(permission.controlMode);
      const nextMode = order[(curIdx + 1) % order.length];
      onUpdatePermission(speaker.id, { controlMode: nextMode });
    };

    const faderPct = gainToPct(speaker.gainDb);
    const zeroPct = gainToPct(0);
    const trimAngle = (trimDb / 12) * 135; // -135 .. +135 deg
    const trimPolar = (deg: number) => {
      const rad = ((deg - 90) * Math.PI) / 180;
      return { x: 18 + Math.cos(rad) * 13, y: 18 + Math.sin(rad) * 13 };
    };
    const trimTip = trimPolar(trimAngle);

    const modeBadge =
      permission.controlMode === 'ai-auto'
        ? { text: 'AUT', cls: 'bg-[#D9B36C]/25 border-[#D9B36C]/60 text-[#F7E3B5]' }
        : permission.controlMode === 'ai-assisted'
          ? { text: 'AST', cls: 'bg-sky-500/15 border-sky-400/40 text-sky-200' }
          : { text: 'MAN', cls: 'bg-black/50 border-white/10 text-[#8B867D]' };

    return (
      <div
        onClick={() => onSelect(speaker.id)}
        className={`w-[74px] shrink-0 rounded-lg border select-none flex flex-col overflow-hidden transition-colors cursor-pointer ${
          selected
            ? 'bg-gradient-to-b from-[#1D1E25] via-[#131419] to-[#0B0C0F] border-[#D9B36C]/75 shadow-[0_0_0_1px_rgba(217,179,108,0.28)]'
            : 'bg-gradient-to-b from-[#16171C] via-[#101115] to-[#0A0B0E] border-[#272932] hover:border-[#3A3D49]'
        } ${!speaker.power ? 'opacity-55' : ''}`}
      >
        {/* Top RGB Channel Group Identification Strip */}
        <div
          className="h-[3px] w-full"
          style={{
            backgroundColor: speaker.power ? groupMeta.hex : '#32343D',
            boxShadow: speaker.power && selected ? `0 0 8px ${groupMeta.hex}` : 'none',
          }}
        />

        {/* Recessed OLED Channel Name Strip */}
        <div className="px-1.5 pt-1.5 pb-1 border-b border-black/80 bg-[#08090C]">
          <div className="flex items-center justify-between text-[9px] font-mono leading-none">
            <span className="text-[#8E897F] tabular-nums">{String(index).padStart(2, '0')}</span>
            <span style={{ color: groupMeta.hex }} className="font-semibold tracking-wider">
              {primaryBus}
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-1">
            <span className="text-[11px] font-mono font-bold text-[#F5F1E8] tracking-tight truncate">
              {speaker.code}
            </span>
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isEffectivelyAudible ? 'bg-emerald-400' : 'bg-[#353740]'
              }`}
            />
          </div>
        </div>

        {/* SVG Input Trim Rotary Encoder (-12..+12 dB) */}
        <div className="px-1.5 pt-1.5 pb-1 flex flex-col items-center border-b border-white/[0.04]">
          <div
            role="slider"
            aria-label={`${speaker.code} input trim`}
            aria-valuemin={-12}
            aria-valuemax={12}
            aria-valuenow={trimDb}
            onPointerDown={handleTrimPointerDown}
            onPointerMove={handleTrimPointerMove}
            onPointerUp={handleTrimPointerUp}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onUpdateSpeaker(speaker.id, { inputTrimDb: 0 });
            }}
            title={`Input Trim: ${trimDb >= 0 ? '+' : ''}${trimDb.toFixed(1)} dB (drag or double-click to reset)`}
            className="w-9 h-9 cursor-ns-resize touch-none flex items-center justify-center"
          >
            <svg viewBox="0 0 36 36" className="w-9 h-9 overflow-visible">
              {/* Outer scale arc */}
              <circle
                cx="18"
                cy="18"
                r="15"
                fill="none"
                stroke="#282B34"
                strokeWidth="2"
                strokeDasharray="72 24"
                transform="rotate(135 18 18)"
              />
              {/* Metallic brushed encoder cap */}
              <circle cx="18" cy="18" r="11.5" fill="#1E2027" stroke="#424654" strokeWidth="1" />
              <circle cx="18" cy="18" r="8.5" fill="#13151A" />
              {/* Indicator line */}
              <line
                x1="18"
                y1="18"
                x2={trimTip.x}
                y2={trimTip.y}
                stroke={Math.abs(trimDb) > 0.05 ? '#D9B36C' : '#D5D2CA'}
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <span className="text-[8.5px] font-mono tabular-nums text-[#A6A198] leading-none">
            TRM {trimDb >= 0 ? '+' : ''}
            {trimDb.toFixed(1)}
          </span>
        </div>

        {/* Miniature OLED EQ / Crossover Response Curve */}
        <div className="px-1.5 pt-1 pb-1 border-b border-white/[0.04]">
          <div className="h-[26px] w-full rounded bg-[#07080B] border border-[#242730] overflow-hidden relative">
            <svg viewBox="0 0 60 26" preserveAspectRatio="none" className="w-full h-full block">
              <line x1="0" y1="13" x2="60" y2="13" stroke="rgba(255,255,255,0.10)" strokeWidth="0.6" />
              <polyline
                points={curvePoints}
                fill="none"
                stroke={hasFxActive ? '#D9B36C' : '#65A4B0'}
                strokeWidth="1.25"
              />
            </svg>
          </div>
        </div>

        {/* Illuminated Processing & Channel Keys */}
        <div className="px-1.5 pt-1.5 pb-1 flex flex-col gap-1 border-b border-white/[0.04]">
          {/* Row 1: EQ / CMP / Ø */}
          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect(speaker.id);
                onUpdateSpeaker(speaker.id, { eqEnabled: !speaker.eqEnabled });
              }}
              title="Toggle 4-band Channel Parametric EQ"
              className={`h-4 rounded-[3px] text-[8.5px] font-mono font-semibold border transition-colors ${
                speaker.eqEnabled
                  ? 'bg-[#D9B36C]/25 border-[#D9B36C]/70 text-[#F7E3B5]'
                  : 'bg-[#0C0D11] border-[#262932] text-[#7D7970] hover:text-[#D5D1C8]'
              }`}
            >
              EQ
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect(speaker.id);
                onUpdateSpeaker(speaker.id, { compEnabled: !speaker.compEnabled });
              }}
              title="Toggle Channel Compressor"
              className={`h-4 rounded-[3px] text-[8.5px] font-mono font-semibold border transition-colors ${
                speaker.compEnabled
                  ? 'bg-sky-500/25 border-sky-400/65 text-sky-200'
                  : 'bg-[#0C0D11] border-[#262932] text-[#7D7970] hover:text-[#D5D1C8]'
              }`}
            >
              CMP
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateSpeaker(speaker.id, { phaseInvert: !speaker.phaseInvert });
              }}
              title="Invert Polarity (180°)"
              className={`h-4 rounded-[3px] text-[8.5px] font-mono font-semibold border transition-colors ${
                speaker.phaseInvert
                  ? 'bg-amber-500/25 border-amber-400/70 text-amber-200'
                  : 'bg-[#0C0D11] border-[#262932] text-[#7D7970] hover:text-[#D5D1C8]'
              }`}
            >
              Ø
            </button>
          </div>

          {/* Row 2: ON / M / S */}
          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateSpeaker(speaker.id, { power: !speaker.power });
              }}
              title={speaker.power ? 'Power OFF Speaker' : 'Power ON Speaker'}
              className={`h-[18px] rounded-[3px] text-[8.5px] font-mono font-bold border transition-colors ${
                speaker.power
                  ? 'bg-emerald-500/22 border-emerald-400/60 text-emerald-200'
                  : 'bg-[#0C0D11] border-[#262932] text-[#66625B]'
              }`}
            >
              ON
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateSpeaker(speaker.id, { mute: !speaker.mute });
              }}
              title="Mute Speaker"
              className={`h-[18px] rounded-[3px] text-[8.5px] font-mono font-bold border transition-colors ${
                speaker.mute
                  ? 'bg-rose-500/35 border-rose-400/80 text-rose-100'
                  : 'bg-[#0C0D11] border-[#262932] text-[#8E897F] hover:text-[#F4F1EA]'
              }`}
            >
              M
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateSpeaker(speaker.id, { solo: !speaker.solo });
              }}
              title="Solo Speaker"
              className={`h-[18px] rounded-[3px] text-[8.5px] font-mono font-bold border transition-colors ${
                speaker.solo
                  ? 'bg-amber-400/35 border-amber-300/80 text-amber-100'
                  : 'bg-[#0C0D11] border-[#262932] text-[#8E897F] hover:text-[#F4F1EA]'
              }`}
            >
              S
            </button>
          </div>

          {/* Row 3: AI Permission + Lock */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={cycleAiMode}
              title={`Control Mode: ${permission.controlMode} (click to cycle Manual / Assisted / AI-Auto)`}
              className={`flex-1 h-4 rounded-[3px] text-[8px] font-mono font-semibold border transition-colors ${modeBadge.cls}`}
            >
              {modeBadge.text}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUpdatePermission(speaker.id, { locked: !permission.locked });
              }}
              title={permission.locked ? 'Locked against AI changes' : 'Unlocked for AI'}
              className={`w-5 h-4 rounded-[3px] flex items-center justify-center border transition-colors ${
                permission.locked
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-[#0C0D11] border-[#262932] text-[#7D7970] hover:text-[#E4DFD4]'
              }`}
            >
              {permission.locked ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5" />}
            </button>
          </div>
        </div>

        {/* Delay Readout */}
        <div className="px-1.5 py-0.5 text-center font-mono text-[8.5px] tabular-nums text-[#8B867D] border-b border-white/[0.04] bg-[#0B0C10]">
          {acoustic ? `${acoustic.totalDelayMs.toFixed(1)} ms` : `${speaker.delayMs.toFixed(1)} ms`}
        </div>

        {/* Long-Throw Fader + Segmented Vertical LED Meter */}
        <div className="px-1.5 py-2 flex items-stretch justify-between gap-1.5 bg-[#0C0D11]">
          {/* Vertical LED Meter (imperatively mutated by single rAF loop) */}
          <div className="w-3 h-[160px] rounded-[3px] bg-[#060709] border border-[#22242C] p-[1px] relative overflow-hidden flex flex-col justify-end">
            {/* Peak hold indicator */}
            <div
              ref={(el) => registerPeakRef(speaker.id, el)}
              style={{ bottom: '0%', opacity: 0 }}
              className="absolute inset-x-[1px] h-[2px] bg-[#FFF4D2] z-10 pointer-events-none"
            />
            {/* Continuous gradient masked into crisp LED segments */}
            <div
              ref={(el) => registerMeterRef(speaker.id, el)}
              style={{
                height: '0%',
                backgroundImage:
                  'linear-gradient(to top, #22C55E 0%, #34D399 58%, #EAB308 78%, #EF4444 96%)',
              }}
              className="w-full relative overflow-hidden"
            />
            {/* Crisp segmented grille overlay */}
            <div
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(to top, transparent 0px, transparent 4px, #060709 4px, #060709 6px)',
              }}
            />
          </div>

          {/* Long-Throw Motorized-Style Fader */}
          <div
            ref={faderTrackRef}
            role="slider"
            tabIndex={0}
            aria-label={`${speaker.code} level fader`}
            aria-valuemin={MIN_GAIN_DB}
            aria-valuemax={MAX_GAIN_DB}
            aria-valuenow={speaker.gainDb}
            onPointerDown={handleFaderPointerDown}
            onPointerMove={handleFaderPointerMove}
            onPointerUp={handleFaderPointerUp}
            onKeyDown={handleFaderKeyDown}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onUpdateSpeaker(speaker.id, { gainDb: 0 });
            }}
            title={`${speaker.code} Gain: ${speaker.gainDb >= 0 ? '+' : ''}${speaker.gainDb.toFixed(1)} dB (double-click to reset 0 dB)`}
            className="relative flex-1 h-[160px] cursor-ns-resize touch-none flex items-center justify-center focus:outline-none"
          >
            {/* Calibration scale marks */}
            <div aria-hidden="true" className="absolute inset-y-2 left-0 w-2 pointer-events-none">
              {[100, 83, 66.7, 50, 33, 16, 0].map((pct) => (
                <div
                  key={pct}
                  style={{ bottom: `${pct}%` }}
                  className={`absolute left-0 h-px ${
                    Math.abs(pct - zeroPct) < 2 ? 'w-2 bg-[#D9B36C]/80' : 'w-1.5 bg-[#3A3D48]'
                  }`}
                />
              ))}
            </div>

            {/* 0 dB gold baseline across slot */}
            <div
              style={{ bottom: `calc(${zeroPct}% * 0.88 + 6%)` }}
              className="absolute inset-x-1 h-px bg-[#D9B36C]/35 pointer-events-none"
            />

            {/* Recessed slot groove */}
            <div className="w-[5px] h-[144px] rounded-full bg-[#040507] border border-[#242731] shadow-[inset_0_2px_4px_rgba(0,0,0,0.9)] pointer-events-none" />

            {/* Sculpted brushed-titanium fader cap */}
            <div
              style={{
                bottom: `calc(${faderPct}% * 0.84 + 2%)`,
              }}
              className={`absolute left-1/2 -translate-x-1/2 w-[32px] h-[20px] rounded-[4px] border pointer-events-none flex items-center justify-center ${
                draggingFader ? '' : 'transition-[bottom] duration-150 ease-out'
              } ${
                selected
                  ? 'border-[#E7C683] bg-gradient-to-b from-[#454853] via-[#2A2C34] to-[#1A1C22] shadow-[0_3px_8px_rgba(0,0,0,0.85),0_0_8px_rgba(217,179,108,0.28)]'
                  : 'border-[#505462] bg-gradient-to-b from-[#3A3D47] via-[#24262E] to-[#17181E] shadow-[0_3px_8px_rgba(0,0,0,0.8)]'
              }`}
            >
              {/* Tactile concave line */}
              <div
                className={`w-6 h-[2px] rounded-full ${
                  selected ? 'bg-[#F5D999]' : 'bg-[#D9B36C]/80'
                }`}
              />
            </div>
          </div>
        </div>

        {/* Bottom OLED Digital Gain Readout */}
        <div
          className={`px-1 py-1 text-center font-mono text-[10px] font-semibold tabular-nums border-t border-[#242730] bg-[#07080A] ${
            !isEffectivelyAudible
              ? 'text-[#6A675F]'
              : speaker.gainDb > 0.05
                ? 'text-[#F5D692]'
                : 'text-[#ECE8DF]'
          }`}
        >
          {!speaker.power
            ? 'OFF'
            : speaker.mute
              ? 'MUTE'
              : `${speaker.gainDb >= 0 ? '+' : ''}${speaker.gainDb.toFixed(1)}`}
        </div>
      </div>
    );
  }
);

QuantumChannelStrip.displayName = 'QuantumChannelStrip';
