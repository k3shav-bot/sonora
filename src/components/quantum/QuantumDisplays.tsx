import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Box,
  Brain,
  Check,
  Loader2,
  MapPin,
  RotateCcw,
  Sparkles,
  Undo2,
  Wand2,
} from 'lucide-react';
import { LiveMeters } from '../../types/audio';
import {
  ComputedSpeakerAcoustics,
  HallConfig,
  SeatCoord,
  SpeakerGroup,
  SpeakerId,
  VirtualSpeaker,
} from '../../types/sare';
import {
  ConflictNotice,
  SAIState,
  ValidatedSAIProposal,
} from '../../types/sai';
import { DETERMINISTIC_REFERENCE_CONFIGS } from '../../audio/saiOptimizer';

export type SignalDisplaySubMode = 'combo' | 'fft' | 'vector';
export type StageDisplaySubMode = 'top' | 'iso';

const GROUP_HEX: Record<SpeakerGroup, string> = {
  front: '#D9B36C',
  side: '#5EB8C4',
  rear: '#8A9AE0',
  overhead: '#E59B56',
  lfe: '#DF6A56',
};

const QUICK_AI_PROMPTS = [
  { label: 'Cinema', prompt: 'Make it sound like a premium cinema with clear anchored vocals and deep sub impact.' },
  { label: 'Bollywood', prompt: 'Make it sound like a live Bollywood concert with warm bass punch and wide front stage.' },
  { label: 'Vocal Air', prompt: 'Bring lead vocals forward with crisp clarity and remove any low-mid mud.' },
  { label: 'Studio', prompt: 'Neutral audiophile studio calibration with zero artificial echo.' },
];

interface QuantumDisplaysProps {
  // Display A: Signal Intelligence
  signalCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  signalSubMode: SignalDisplaySubMode;
  onChangeSignalSubMode: (mode: SignalDisplaySubMode) => void;
  meters: LiveMeters;
  engineActive: boolean;
  pureAudioMode: boolean;

  // Display B: Acoustic Environment
  hall: HallConfig;
  seats: SeatCoord[];
  selectedSeatId: string;
  speakers: VirtualSpeaker[];
  acoustics: ComputedSpeakerAcoustics[];
  selectedSpeakerId: SpeakerId;
  stageSubMode: StageDisplaySubMode;
  onChangeStageSubMode: (mode: StageDisplaySubMode) => void;
  onSelectSeat: (seatId: string) => void;
  onSelectSpeaker: (id: SpeakerId) => void;
  onOpenFull3D: () => void;

  // Display C: AI Acoustic Director
  saiState: SAIState;
  limiterCeilingDb: number;
  masterTrimDb: number;
  promptInput: string;
  onChangePromptInput: (val: string) => void;
  isGenerating: boolean;
  directorError: string | null;
  lastFailedPrompt: string | null;
  autoApply: boolean;
  onToggleAutoApply: (val: boolean) => void;
  proposal: ValidatedSAIProposal | null;
  proposalSource: 'gemini' | 'local-fallback' | 'reference' | null;
  isPreviewing: boolean;
  undoCount: number;
  onAskDirector: (customPrompt?: string) => void;
  onApplyReferenceConfig: (id: (typeof DETERMINISTIC_REFERENCE_CONFIGS)[number]['id']) => void;
  onUseLocalFallback: () => void;
  onTogglePreview: () => void;
  onApplyProposal: () => void;
  onUndo: () => void;
}

export const QuantumDisplays: React.FC<QuantumDisplaysProps> = ({
  signalCanvasRef,
  signalSubMode,
  onChangeSignalSubMode,
  meters,
  engineActive,
  pureAudioMode,
  hall,
  seats,
  selectedSeatId,
  speakers,
  acoustics,
  selectedSpeakerId,
  stageSubMode,
  onChangeStageSubMode,
  onSelectSeat,
  onSelectSpeaker,
  onOpenFull3D,
  saiState,
  limiterCeilingDb,
  masterTrimDb,
  promptInput,
  onChangePromptInput,
  isGenerating,
  directorError,
  lastFailedPrompt,
  autoApply,
  onToggleAutoApply,
  proposal,
  proposalSource,
  isPreviewing,
  undoCount,
  onAskDirector,
  onApplyReferenceConfig,
  onUseLocalFallback,
  onTogglePreview,
  onApplyProposal,
  onUndo,
}) => {
  const stageCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const [showRays, setShowRays] = useState(true);

  const selectedSeat = seats.find((s) => s.id === selectedSeatId) ?? seats[31];
  const selectedSpk = speakers.find((s) => s.id === selectedSpeakerId) ?? speakers[0];
  const selectedAc = acoustics.find((a) => a.id === selectedSpeakerId);

  // Project 3D room point -> 2D canvas coordinate for Display B
  const projectPoint = React.useCallback(
    (x: number, y: number, z: number, w: number, h: number) => {
      if (stageSubMode === 'top') {
        const padX = 28;
        const padY = 20;
        const usableW = w - padX * 2;
        const usableH = h - padY * 2;
        const px = padX + ((x + hall.widthM / 2) / Math.max(1, hall.widthM)) * usableW;
        const py = padY + (z / Math.max(1, hall.lengthM)) * usableH;
        return { px, py };
      }
      // Subtle isometric projection
      const nx = x / Math.max(1, hall.widthM / 2); // -1..1
      const nz = z / Math.max(1, hall.lengthM) - 0.5; // -0.5..0.5
      const ny = y / Math.max(1, hall.heightM); // 0..1
      const cx = w * 0.5 + (nx * 0.58 - nz * 0.34) * (w * 0.44);
      const cy = h * 0.56 + (nz * 0.62 + nx * 0.14) * (h * 0.54) - ny * 42;
      return { px: cx, py: cy };
    },
    [stageSubMode, hall.widthM, hall.lengthM, hall.heightM]
  );

  // Redraw Display B Acoustic Stage canvas cleanly when room/seat/speaker state changes
  useEffect(() => {
    const canvas = stageCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Background obsidian grid
    ctx.fillStyle = '#07080B';
    ctx.fillRect(0, 0, w, h);

    // Auditorium floor outline
    const c1 = projectPoint(-hall.widthM / 2, 0, 0, w, h);
    const c2 = projectPoint(hall.widthM / 2, 0, 0, w, h);
    const c3 = projectPoint(hall.widthM / 2, 0, hall.lengthM, w, h);
    const c4 = projectPoint(-hall.widthM / 2, 0, hall.lengthM, w, h);

    ctx.beginPath();
    ctx.moveTo(c1.px, c1.py);
    ctx.lineTo(c2.px, c2.py);
    ctx.lineTo(c3.px, c3.py);
    ctx.lineTo(c4.px, c4.py);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.02)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(217,179,108,0.22)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Curved cinema screen along z=0
    ctx.beginPath();
    const scrSteps = 12;
    for (let i = 0; i <= scrSteps; i++) {
      const frac = i / scrSteps;
      const sx = -hall.widthM * 0.38 + frac * hall.widthM * 0.76;
      const sz = 0.4 + Math.sin(frac * Math.PI) * 0.45;
      const p = projectPoint(sx, hall.heightM * 0.35, sz, w, h);
      if (i === 0) ctx.moveTo(p.px, p.py);
      else ctx.lineTo(p.px, p.py);
    }
    ctx.strokeStyle = '#F2D28E';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Draw 63 seats
    for (const s of seats) {
      const p = projectPoint(s.seatPos.x, s.floorY, s.seatPos.z, w, h);
      const isSelected = s.id === selectedSeatId;
      ctx.fillStyle = isSelected ? '#F5D692' : 'rgba(180,185,198,0.28)';
      ctx.fillRect(p.px - (isSelected ? 3.5 : 2.2), p.py - (isSelected ? 3 : 2), isSelected ? 7 : 4.4, isSelected ? 6 : 4);
      if (isSelected) {
        ctx.strokeStyle = 'rgba(245,214,146,0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.px, p.py, 7, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    const earProj = selectedSeat
      ? projectPoint(selectedSeat.earPos.x, selectedSeat.earPos.y, selectedSeat.earPos.z, w, h)
      : { px: w * 0.5, py: h * 0.55 };

    // Propagation rays & 16 speakers
    const acMap = new Map(acoustics.map((a) => [a.id, a]));
    for (const spk of speakers) {
      const sp = projectPoint(spk.position.x, spk.position.y, spk.position.z, w, h);
      const ac = acMap.get(spk.id);
      const active = spk.power && !spk.mute && (ac?.isAudible ?? true);
      const isSel = spk.id === selectedSpeakerId;
      const col = GROUP_HEX[spk.group];

      if (showRays && active) {
        ctx.beginPath();
        ctx.moveTo(sp.px, sp.py);
        ctx.lineTo(earProj.px, earProj.py);
        ctx.strokeStyle = isSel ? col : `${col}3A`;
        ctx.lineWidth = isSel ? 1.5 : 0.75;
        ctx.stroke();
      }

      // Speaker node
      ctx.beginPath();
      ctx.arc(sp.px, sp.py, isSel ? 5.5 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = active ? col : '#2D303A';
      ctx.fill();
      if (isSel) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      // Speaker label
      ctx.font = '600 8.5px monospace';
      ctx.fillStyle = active ? '#E8E3D8' : '#6A675F';
      ctx.textAlign = 'center';
      ctx.fillText(spk.code, sp.px, sp.py - 7);
    }
  }, [hall, seats, selectedSeatId, selectedSeat, speakers, acoustics, selectedSpeakerId, showRays, projectPoint]);

  const handleStageCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = stageCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width;
    const clickY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height;

    // 1. Prioritize clickable speaker hit
    let bestSpk: SpeakerId | null = null;
    let bestSpkDist = 15;
    for (const spk of speakers) {
      const p = projectPoint(spk.position.x, spk.position.y, spk.position.z, canvas.width, canvas.height);
      const d = Math.hypot(p.px - clickX, p.py - clickY);
      if (d < bestSpkDist) {
        bestSpkDist = d;
        bestSpk = spk.id;
      }
    }
    if (bestSpk) {
      onSelectSpeaker(bestSpk);
      return;
    }

    // 2. Hit test 63 seats
    let bestSeat: string | null = null;
    let bestSeatDist = 14;
    for (const seat of seats) {
      const p = projectPoint(seat.seatPos.x, seat.floorY, seat.seatPos.z, canvas.width, canvas.height);
      const d = Math.hypot(p.px - clickX, p.py - clickY);
      if (d < bestSeatDist) {
        bestSeatDist = d;
        bestSeat = seat.id;
      }
    }
    if (bestSeat) {
      onSelectSeat(bestSeat);
    }
  };

  // AI Director live summary metrics (strictly derived from real state)
  const aiSpeakersCount = speakers.filter(
    (s) => saiState.speakerPermissions[s.id]?.controlMode !== 'manual' && !saiState.speakerPermissions[s.id]?.locked
  ).length;
  const manualSpeakersCount = speakers.length - aiSpeakersCount;
  const activeSynthsCount = saiState.synthModules.filter((m) => m.enabled).length;
  const conflicts: ConflictNotice[] = saiState.activeConflicts ?? [];

  const inPeakDb = Math.max(meters.inputPeakL, meters.inputPeakR);
  const outPeakDb = Math.max(meters.outputPeakL, meters.outputPeakR);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
      {/* DISPLAY A — SIGNAL INTELLIGENCE */}
      <section className="rounded-xl bg-[#0B0C10] border border-[#282B34] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] flex flex-col overflow-hidden">
        <div className="px-3 py-2 border-b border-[#20232C] bg-[#12141A] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[9.5px] font-mono font-bold uppercase tracking-[0.14em] text-[#D9B36C]">
              DSP-A · Signal Intelligence
            </span>
            <span className="text-[9px] font-mono text-[#7C7870]">
              {engineActive ? 'WET+RAW' : 'DRY BYPASS'}
            </span>
          </div>
          <div className="flex items-center gap-0.5 bg-black/50 p-0.5 rounded border border-[#282B34] text-[9.5px] font-mono">
            {(
              [
                ['combo', 'FFT+Vec'],
                ['fft', 'Spectrum'],
                ['vector', 'Phase'],
              ] as Array<[SignalDisplaySubMode, string]>
            ).map(([m, lbl]) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeSignalSubMode(m)}
                className={`px-1.5 py-0.5 rounded transition-colors ${
                  signalSubMode === m
                    ? 'bg-[#D9B36C]/25 text-[#F7E3B5]'
                    : 'text-[#8B867D] hover:text-[#ECE8DF]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="p-2 flex-1 flex flex-col gap-2">
          {pureAudioMode ? (
            <div className="h-[184px] rounded-lg bg-[#07080B] border border-[#1E2028] flex items-center justify-center text-[11px] font-mono text-[#8B867D] px-4 text-center">
              Pure Audio Mode active — analyzer graphics suspended to save CPU/GPU.
            </div>
          ) : (
            <canvas
              ref={signalCanvasRef}
              width={500}
              height={184}
              className="w-full h-[184px] rounded-lg bg-[#07080B] border border-[#1E2028]"
            />
          )}

          {/* Measured Telemetry Footer */}
          <div className="grid grid-cols-4 gap-1.5 font-mono text-[9.5px] tabular-nums">
            <div className="rounded bg-[#07080B] border border-[#1E2028] px-2 py-1">
              <div className="text-[8px] text-[#7D7970] uppercase">Corr / Crest</div>
              <div className={meters.correlation < 0 ? 'text-rose-300' : 'text-emerald-300'}>
                {meters.correlation.toFixed(2)} · {meters.crestFactorDb.toFixed(1)}dB
              </div>
            </div>
            <div className="rounded bg-[#07080B] border border-[#1E2028] px-2 py-1">
              <div className="text-[8px] text-[#7D7970] uppercase">Input RMS/Pk</div>
              <div className="text-[#C8C3B8]">
                {meters.inputRmsDb.toFixed(0)} / {inPeakDb.toFixed(0)}
              </div>
            </div>
            <div className="rounded bg-[#07080B] border border-[#1E2028] px-2 py-1">
              <div className="text-[8px] text-[#7D7970] uppercase">Output RMS/Pk</div>
              <div className="text-[#F5D692]">
                {meters.outputRmsDb.toFixed(0)} / {outPeakDb.toFixed(0)}
              </div>
            </div>
            <div className="rounded bg-[#07080B] border border-[#1E2028] px-2 py-1">
              <div className="text-[8px] text-[#7D7970] uppercase">Bandwidth</div>
              <div className="text-[#9ED0D9]">
                {meters.enhancedBandwidthHz >= 1000
                  ? `${(meters.enhancedBandwidthHz / 1000).toFixed(1)}kHz`
                  : `${Math.round(meters.enhancedBandwidthHz)}Hz`}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* DISPLAY B — ACOUSTIC ENVIRONMENT */}
      <section className="rounded-xl bg-[#0B0C10] border border-[#282B34] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] flex flex-col overflow-hidden">
        <div className="px-3 py-2 border-b border-[#20232C] bg-[#12141A] flex items-center justify-between gap-2">
          <span className="text-[9.5px] font-mono font-bold uppercase tracking-[0.14em] text-[#D9B36C]">
            DSP-B · Acoustic Stage (63 Seats · 16 Spk)
          </span>
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-0.5 bg-black/50 p-0.5 rounded border border-[#282B34] text-[9.5px] font-mono">
              <button
                type="button"
                onClick={() => onChangeStageSubMode('top')}
                className={`px-1.5 py-0.5 rounded ${
                  stageSubMode === 'top' ? 'bg-[#D9B36C]/25 text-[#F7E3B5]' : 'text-[#8B867D]'
                }`}
              >
                Top
              </button>
              <button
                type="button"
                onClick={() => onChangeStageSubMode('iso')}
                className={`px-1.5 py-0.5 rounded ${
                  stageSubMode === 'iso' ? 'bg-[#D9B36C]/25 text-[#F7E3B5]' : 'text-[#8B867D]'
                }`}
              >
                Iso
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowRays((v) => !v)}
              className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono ${
                showRays
                  ? 'border-[#D9B36C]/45 bg-[#D9B36C]/15 text-[#F1D79E]'
                  : 'border-[#282B34] text-[#8B867D]'
              }`}
            >
              Rays
            </button>
            <button
              type="button"
              onClick={onOpenFull3D}
              className="px-2 py-0.5 rounded border border-[#D9B36C]/50 bg-[#D9B36C]/18 hover:bg-[#D9B36C]/30 text-[9.5px] font-mono font-semibold text-[#F7E3B5] inline-flex items-center gap-1"
            >
              <Box className="w-3 h-3" /> Open Full 3D Cinema
            </button>
          </div>
        </div>

        <div className="p-2 flex-1 flex flex-col gap-2">
          <canvas
            ref={stageCanvasRef}
            width={500}
            height={184}
            onClick={handleStageCanvasClick}
            title="Click any of the 63 seats or 16 speakers directly"
            className="w-full h-[184px] rounded-lg bg-[#07080B] border border-[#1E2028] cursor-crosshair"
          />

          <div className="grid grid-cols-4 gap-1.5 font-mono text-[9.5px] tabular-nums">
            <div className="rounded bg-[#07080B] border border-[#1E2028] px-2 py-1">
              <div className="text-[8px] text-[#7D7970] uppercase flex items-center gap-1">
                <MapPin className="w-2.5 h-2.5 text-[#D9B36C]" /> Listener Seat
              </div>
              <div className="text-[#F5D692]">
                Seat {selectedSeatId} ({hall.seatingLayout})
              </div>
            </div>
            <div className="rounded bg-[#07080B] border border-[#1E2028] px-2 py-1">
              <div className="text-[8px] text-[#7D7970] uppercase">Selected Ch</div>
              <div className="text-[#ECE8DF] truncate">
                {selectedSpk.code} · {selectedAc ? `${selectedAc.distanceM.toFixed(1)}m` : '—'}
              </div>
            </div>
            <div className="rounded bg-[#07080B] border border-[#1E2028] px-2 py-1">
              <div className="text-[8px] text-[#7D7970] uppercase">Az / Delay</div>
              <div className="text-[#9ED0D9]">
                {selectedAc
                  ? `${Math.round(selectedAc.azimuthDeg)}° · ${selectedAc.totalDelayMs.toFixed(1)}ms`
                  : '—'}
              </div>
            </div>
            <div className="rounded bg-[#07080B] border border-[#1E2028] px-2 py-1">
              <div className="text-[8px] text-[#7D7970] uppercase">Room / RT60</div>
              <div className="text-[#C8C3B8]">
                {hall.widthM.toFixed(0)}×{hall.lengthM.toFixed(0)}m · {hall.reverbTimeSec.toFixed(1)}s
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* DISPLAY C — AI ACOUSTIC DIRECTOR */}
      <section className="rounded-xl bg-[#0B0C10] border border-[#282B34] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] flex flex-col overflow-hidden">
        <div className="px-3 py-2 border-b border-[#20232C] bg-[#12141A] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Brain className="w-3.5 h-3.5 text-[#D9B36C]" />
            <span className="text-[9.5px] font-mono font-bold uppercase tracking-[0.14em] text-[#D9B36C]">
              DSP-C · AI Acoustic Director
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[9.5px] font-mono">
            <label className="inline-flex items-center gap-1 text-[#C8C3B8] cursor-pointer">
              <input
                type="checkbox"
                checked={autoApply}
                onChange={(e) => onToggleAutoApply(e.target.checked)}
                className="accent-[#D9B36C] w-3 h-3"
              />
              <span>Auto</span>
            </label>
            <button
              type="button"
              onClick={onUndo}
              disabled={undoCount === 0}
              className="px-1.5 py-0.5 rounded border border-[#282B34] text-[#C8C3B8] hover:text-[#F4F1EA] disabled:opacity-35 inline-flex items-center gap-1"
            >
              <Undo2 className="w-2.5 h-2.5" /> Undo
            </button>
          </div>
        </div>

        <div className="p-2.5 flex-1 flex flex-col gap-2">
          {/* Prompt Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onAskDirector();
            }}
            className="flex gap-1.5"
          >
            <input
              type="text"
              value={promptInput}
              onChange={(e) => onChangePromptInput(e.target.value)}
              placeholder="Direct AI: e.g. deep bass, crisp front vocals, wide Bollywood stage…"
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#07080B] border border-[#282B34] focus:border-[#D9B36C]/60 focus:outline-none text-[11px] text-[#F4F1EA] placeholder:text-[#66625B]"
            />
            <button
              type="submit"
              disabled={isGenerating || !promptInput.trim()}
              className="gold-btn px-3 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-45"
            >
              {isGenerating ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Sparkles className="w-3 h-3" />
              )}
              Tune
            </button>
          </form>

          {/* Quick Prompt & Reference Config Strip */}
          <div className="flex flex-wrap items-center gap-1 text-[9.5px] font-mono">
            {QUICK_AI_PROMPTS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => onAskDirector(q.prompt)}
                className="px-2 py-0.5 rounded bg-[#14161D] border border-[#262934] text-[#C8C3B8] hover:text-[#F7E3B5] hover:border-[#D9B36C]/45"
              >
                {q.label}
              </button>
            ))}
            <span className="text-[#565965] px-0.5">|</span>
            {DETERMINISTIC_REFERENCE_CONFIGS.map((refCfg) => (
              <button
                key={refCfg.id}
                type="button"
                onClick={() => onApplyReferenceConfig(refCfg.id)}
                title={refCfg.tagline}
                className="px-2 py-0.5 rounded bg-[#0D1016] border border-sky-400/25 text-sky-200/85 hover:text-sky-100 hover:border-sky-400/50"
              >
                {refCfg.label}
              </button>
            ))}
          </div>

          {/* Live AI Decision / Conflict / Error Readout */}
          <div className="flex-1 min-h-[106px] rounded-lg bg-[#07080B] border border-[#1E2028] p-2 flex flex-col justify-between gap-1.5 text-[10.5px]">
            {directorError ? (
              <div className="rounded border border-rose-400/40 bg-rose-500/10 p-2 text-rose-200 flex flex-col gap-1.5">
                <div className="flex items-start gap-1.5 text-[10.5px]">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{directorError}</span>
                </div>
                {lastFailedPrompt && (
                  <button
                    type="button"
                    onClick={onUseLocalFallback}
                    className="self-start px-2 py-1 rounded bg-amber-500/20 border border-amber-400/45 text-amber-200 text-[10px] font-mono inline-flex items-center gap-1"
                  >
                    <Wand2 className="w-3 h-3" /> Apply Deterministic Local Rule Fallback
                  </button>
                )}
              </div>
            ) : proposal ? (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#F7E3B5] truncate">
                    {proposal.title}
                  </span>
                  <span className="text-[9px] font-mono uppercase text-[#8E897F] shrink-0">
                    {proposalSource === 'gemini'
                      ? 'Gemini AI'
                      : proposalSource === 'local-fallback'
                        ? 'Rule Fallback'
                        : 'Reference'}
                  </span>
                </div>
                <p className="text-[10px] text-[#B8B3A8] line-clamp-2">{proposal.summary}</p>
                {proposal.appliedChangesSummary.length > 0 && (
                  <div className="text-[9.5px] font-mono text-[#9ED0D9] truncate">
                    {proposal.appliedChangesSummary.slice(0, 3).join(' · ')}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[10.5px] text-[#9A958B] leading-snug">
                <span className="text-[#D9B36C] font-mono uppercase text-[9.5px] mr-1.5">
                  Objective:
                </span>
                {saiState.currentObjective}
              </div>
            )}

            {/* Proposal Preview/Apply controls + Status Summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.06] font-mono text-[9.5px]">
              <div className="flex flex-wrap items-center gap-2 text-[#9A958B]">
                <span>
                  {aiSpeakersCount} AI / {manualSpeakersCount} MAN
                </span>
                <span>·</span>
                <span>{activeSynthsCount} Synths</span>
                <span>·</span>
                <span>
                  Ceil {limiterCeilingDb.toFixed(1)}dB (Trim {masterTrimDb >= 0 ? '+' : ''}
                  {masterTrimDb.toFixed(1)})
                </span>
                {conflicts.length > 0 && (
                  <span className="text-amber-300">· {conflicts.length} Guard</span>
                )}
              </div>

              {proposal && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={onTogglePreview}
                    className={`px-2 py-0.5 rounded border ${
                      isPreviewing
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                        : 'border-[#282B34] text-[#D5D1C8]'
                    }`}
                  >
                    {isPreviewing ? (
                      <span className="inline-flex items-center gap-1">
                        <RotateCcw className="w-2.5 h-2.5" /> Revert
                      </span>
                    ) : (
                      'Preview'
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onApplyProposal}
                    className="px-2 py-0.5 rounded bg-[#D9B36C]/25 border border-[#D9B36C]/60 text-[#F7E3B5] inline-flex items-center gap-1"
                  >
                    <Check className="w-2.5 h-2.5" /> Apply
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
