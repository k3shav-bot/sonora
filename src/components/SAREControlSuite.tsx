import React, { useMemo, useState } from 'react';
import {
  Activity,
  Armchair,
  Building2,
  CheckCircle2,
  Chrome,
  Cpu,
  Download,
  Headphones,
  Info,
  Power,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Target,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import {
  CalibrationReport,
  ComputedSpeakerAcoustics,
  HallConfig,
  ListeningModeId,
  QualityMode,
  SAREState,
  SeatingLayoutId,
  SpeakerGroup,
  SpeakerId,
  SPEED_OF_SOUND_MPS,
  VirtualSpeaker,
  WallMaterialId,
} from '../types/sare';
import {
  computeSpeakerAcoustics,
  createDefault16Speakers,
  findSweetSpotSeat,
  generate63Seats,
  LISTENING_MODES,
  ROW_LETTERS,
  runCinemaCalibration,
  SEATS_PER_ROW,
  WALL_MATERIALS,
} from '../data/sarePresets';
import { SpeakerLiveMeter } from '../audio/sareEngine';
import { PersonalCalibrationWizard } from './PersonalCalibrationWizard';

interface SAREControlSuiteProps {
  state: SAREState;
  acoustics: ComputedSpeakerAcoustics[];
  speakerMeters: SpeakerLiveMeter[];
  isPlaying?: boolean;
  limiterStats?: { reductionDb: number; clippedSamples: number; isLookaheadWorklet: boolean };
  onLoadCustomBrir?: (file: File | null) => Promise<void>;
  onChangeState: (updater: (prev: SAREState) => SAREState) => void;
  onApplyListeningMode: (modeId: ListeningModeId) => void;
}

type SuiteTab = 'modes' | 'tuning' | 'speakers' | 'architect' | 'calibration' | 'extension';

const GROUP_LABELS: Record<SpeakerGroup, { label: string; count: number }> = {
  front: { label: 'Front Screen Array', count: 3 },
  side: { label: 'Side Surround Array', count: 6 },
  rear: { label: 'Rear Surround', count: 2 },
  overhead: { label: 'Overhead Height', count: 4 },
  lfe: { label: 'Subwoofer (LFE)', count: 1 },
};

const SEATING_LAYOUTS: Array<{ id: SeatingLayoutId; name: string; desc: string }> = [
  { id: 'standard', name: 'Standard Cinema', desc: 'Balanced 7×9 terraced rake with side aisles.' },
  { id: 'wide-aisle', name: 'Wide Center Aisle', desc: 'Split luxury seating blocks with extra corridor width.' },
  { id: 'stadium-steep', name: 'Stadium Steep', desc: 'High vertical risers for unobstructed sightlines.' },
  { id: 'intimate-vip', name: 'Intimate VIP', desc: 'Compact screening-room recliner cluster.' },
];

const QUALITY_MODES: Array<{ id: QualityMode; label: string; detail: string }> = [
  { id: 'performance', label: 'Performance', detail: 'Equal-power panning · 1x DPR · low GPU/CPU load' },
  { id: 'studio', label: 'Studio', detail: 'HRTF binaural · soft shadows · balanced IR' },
  { id: 'ultra', label: 'Ultra Cinema', detail: 'Full HRTF · high-res IR · rich wave pool' },
];

interface DiagnosticResult {
  name: string;
  passed: boolean;
  detail: string;
}

export const SAREControlSuite: React.FC<SAREControlSuiteProps> = ({
  state,
  acoustics,
  speakerMeters,
  isPlaying = false,
  limiterStats,
  onLoadCustomBrir,
  onChangeState,
  onApplyListeningMode,
}) => {
  const [tab, setTab] = useState<SuiteTab>('modes');
  const [report, setReport] = useState<CalibrationReport | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticResult[] | null>(null);
  const [appliedNote, setAppliedNote] = useState<string | null>(null);

  const seats = useMemo(() => generate63Seats(state.hall), [state.hall]);
  const seatMap = useMemo(() => new Map(seats.map((s) => [s.id, s])), [seats]);
  const acousticMap = useMemo(() => new Map(acoustics.map((a) => [a.id, a])), [acoustics]);
  const meterMap = useMemo(() => new Map(speakerMeters.map((m) => [m.id, m])), [speakerMeters]);

  const selectedSpeaker = useMemo(
    () => state.speakers.find((s) => s.id === state.selectedSpeakerId) || state.speakers[0],
    [state.speakers, state.selectedSpeakerId]
  );
  const selectedAcoustics = acousticMap.get(selectedSpeaker.id);
  const selectedSeat = seatMap.get(state.selectedSeatId) || seats[31];

  const sweetSpot = useMemo(
    () => findSweetSpotSeat(seats, state.speakers, state.hall),
    [seats, state.speakers, state.hall]
  );

  const activeCount = useMemo(() => acoustics.filter((a) => a.isAudible).length, [acoustics]);
  const anySolo = useMemo(() => state.speakers.some((s) => s.solo), [state.speakers]);

  const updateSpeaker = (id: SpeakerId, patch: Partial<VirtualSpeaker>) => {
    onChangeState((prev) => ({
      ...prev,
      speakers: prev.speakers.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const updateSpeakerPos = (id: SpeakerId, axis: 'x' | 'y' | 'z', value: number) => {
    onChangeState((prev) => ({
      ...prev,
      speakers: prev.speakers.map((s) =>
        s.id === id ? { ...s, position: { ...s.position, [axis]: value } } : s
      ),
    }));
  };

  const updateHall = (patch: Partial<HallConfig>) => {
    onChangeState((prev) => ({
      ...prev,
      hall: { ...prev.hall, ...patch },
    }));
  };

  const handleSetAllPower = (power: boolean) => {
    onChangeState((prev) => ({
      ...prev,
      speakers: prev.speakers.map((s) => ({ ...s, power, mute: power ? false : s.mute })),
    }));
  };

  const handleClearSolo = () => {
    onChangeState((prev) => ({
      ...prev,
      speakers: prev.speakers.map((s) => ({ ...s, solo: false })),
    }));
  };

  const handleFitSpeakersToHall = () => {
    onChangeState((prev) => ({
      ...prev,
      speakers: createDefault16Speakers(prev.hall),
    }));
  };

  const handleAnalyzeCalibration = () => {
    const rep = runCinemaCalibration(state, seats);
    setReport(rep);
    setAppliedNote(null);
  };

  const handleApplyCalibration = () => {
    const rep = report || runCinemaCalibration(state, seats);
    setReport(rep);
    const adjMap = new Map(rep.speakerAdjustments.map((a) => [a.id, a]));
    onChangeState((prev) => ({
      ...prev,
      subwooferCrossoverHz: rep.recommendedSubCrossoverHz,
      masterTrimDb: rep.recommendedHeadroomDb,
      hall: {
        ...prev.hall,
        reverbMix: rep.recommendedReverbMix,
      },
      speakers: prev.speakers.map((s) => {
        const adj = adjMap.get(s.id);
        if (!adj) return s;
        return {
          ...s,
          gainDb: adj.recommendedGainDb,
          delayMs: adj.recommendedDelayMs,
          crossoverHz: rep.recommendedSubCrossoverHz,
        };
      }),
    }));
    setAppliedNote(`Applied 343 m/s alignment & trims for Seat ${rep.targetSeatId}.`);
  };

  const handleRunDiagnostics = () => {
    const generated = generate63Seats(state.hall);
    const frontLeftSeat = generated[0]; // A1
    const backRightSeat = generated[generated.length - 1]; // G9

    const acA1 = computeSpeakerAcoustics(
      state.speakers,
      frontLeftSeat.earPos,
      state.hall,
      state.autoHeadroom,
      state.masterTrimDb,
      state.lfeGainDb
    );
    const acG9 = computeSpeakerAcoustics(
      state.speakers,
      backRightSeat.earPos,
      state.hall,
      state.autoHeadroom,
      state.masterTrimDb,
      state.lfeGainDb
    );

    const flA1 = acA1.find((a) => a.id === 'FL')!;
    const flG9 = acG9.find((a) => a.id === 'FL')!;
    const expectedDelayA1 = (flA1.distanceM / SPEED_OF_SOUND_MPS) * 1000;
    const delayErr = Math.abs(flA1.propagationDelayMs - expectedDelayA1);

    const allOffSpeakers = state.speakers.map((s) => ({ ...s, power: false }));
    const acAllOff = computeSpeakerAcoustics(
      allOffSpeakers,
      selectedSeat.earPos,
      state.hall,
      state.autoHeadroom,
      state.masterTrimDb,
      state.lfeGainDb
    );
    const maxOffGain = Math.max(...acAllOff.map((a) => a.effectiveGainLinear));

    const movedSpeakers = state.speakers.map((s) =>
      s.id === 'FL' ? { ...s, position: { ...s.position, x: s.position.x + 2.5 } } : s
    );
    const acMoved = computeSpeakerAcoustics(
      movedSpeakers,
      selectedSeat.earPos,
      state.hall,
      state.autoHeadroom,
      state.masterTrimDb,
      state.lfeGainDb
    );
    const flOrig = acoustics.find((a) => a.id === 'FL')!;
    const flMoved = acMoved.find((a) => a.id === 'FL')!;

    const groupCounts = {
      front: state.speakers.filter((s) => s.group === 'front').length,
      side: state.speakers.filter((s) => s.group === 'side').length,
      rear: state.speakers.filter((s) => s.group === 'rear').length,
      overhead: state.speakers.filter((s) => s.group === 'overhead').length,
      lfe: state.speakers.filter((s) => s.group === 'lfe').length,
    };

    const results: DiagnosticResult[] = [
      {
        name: '63 Selectable Seats (7 rows × 9 cols)',
        passed: generated.length === 63 && new Set(generated.map((s) => s.id)).size === 63,
        detail: `${generated.length} unique seats (${generated[0].id}–${generated[62].id})`,
      },
      {
        name: '16 Independent Virtual Speakers (3+6+2+4+1)',
        passed:
          state.speakers.length === 16 &&
          groupCounts.front === 3 &&
          groupCounts.side === 6 &&
          groupCounts.rear === 2 &&
          groupCounts.overhead === 4 &&
          groupCounts.lfe === 1,
        detail: `${groupCounts.front} Front · ${groupCounts.side} Side · ${groupCounts.rear} Rear · ${groupCounts.overhead} Overhead · ${groupCounts.lfe} LFE`,
      },
      {
        name: '343 m/s Acoustic Propagation Delay Accuracy',
        passed: delayErr < 0.15,
        detail: `FL @ A1 = ${flA1.distanceM.toFixed(2)} m → ${flA1.propagationDelayMs.toFixed(2)} ms (err ${delayErr.toFixed(3)} ms)`,
      },
      {
        name: 'Seat Change Recalculates Spatial Parameters',
        passed:
          Math.abs(flG9.distanceM - flA1.distanceM) > 1.5 &&
          Math.abs(flG9.propagationDelayMs - flA1.propagationDelayMs) > 4 &&
          Math.abs(flG9.azimuthDeg - flA1.azimuthDeg) > 1,
        detail: `A1→G9 Δdist ${(flG9.distanceM - flA1.distanceM).toFixed(1)} m · Δdelay ${(flG9.propagationDelayMs - flA1.propagationDelayMs).toFixed(1)} ms · Δaz ${(flG9.azimuthDeg - flA1.azimuthDeg).toFixed(1)}°`,
      },
      {
        name: 'All Speakers Off Silences Cinema Output',
        passed: maxOffGain === 0 && acAllOff.every((a) => !a.isAudible),
        detail: `Max effective linear gain = ${maxOffGain.toFixed(4)} (digital silence)`,
      },
      {
        name: 'Moving Speaker Recalculates Direction',
        passed: Math.abs(flMoved.azimuthDeg - flOrig.azimuthDeg) > 2,
        detail: `FL +2.5m X: azimuth ${flOrig.azimuthDeg.toFixed(1)}° → ${flMoved.azimuthDeg.toFixed(1)}°`,
      },
    ];
    setDiagnostics(results);
  };

  return (
    <div className="theater-panel rounded-2xl p-4 sm:p-5">
      {/* Top Engine Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e6c88a]/15 pb-3.5">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-serif text-lg tracking-wide text-[#f6e6c3] sm:text-xl">
              SONORA HyperAcoustic 2.0
            </h3>
            <span className="rounded-md border border-[#e6c88a]/35 bg-[#e6c88a]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#eed091]">
              SARE 2.0
            </span>
            {limiterStats && (
              <span className="hidden rounded-md border border-white/10 bg-black/30 px-1.5 py-0.5 font-mono text-[10px] text-[#b8ac96] sm:inline">
                {limiterStats.isLookaheadWorklet ? '5ms Look-Ahead' : 'Safety'} Limiter ·{' '}
                {limiterStats.reductionDb < -0.1
                  ? `${limiterStats.reductionDb.toFixed(1)} dB GR`
                  : '0.0 dB GR'}{' '}
                · {limiterStats.clippedSamples} clips
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[#a99d86]">
            Authoritative 16-speaker stereo-upmix engine (not native multichannel) · 24 dB/oct LR4 crossover · 343 m/s · Single unified master stage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onChangeState((p) => ({ ...p, enabled: !p.enabled }))}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all ${
              state.enabled
                ? 'border-[#eed091]/70 bg-[#d4af65]/22 text-[#fae7b5]'
                : 'border-white/15 bg-white/5 text-[#b4a894] hover:text-[#f2e4c7]'
            }`}
          >
            <Power className="h-3.5 w-3.5" />
            {state.enabled ? 'SARE 3D Active' : 'SARE Bypassed'}
          </button>

          <button
            type="button"
            onClick={() =>
              onChangeState((p) => ({ ...p, selectedSeatId: sweetSpot.seatId }))
            }
            className="glass-chip inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs text-[#f0dca8] hover:border-[#eed091]/55"
          >
            <Target className="h-3.5 w-3.5 text-[#eed091]" />
            Sweet Spot ({sweetSpot.seatId})
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="mt-3.5 flex flex-wrap gap-1.5">
        {(
          [
            { id: 'modes', label: 'Modes & 63 Seats', icon: Armchair },
            { id: 'tuning', label: 'Bass & Binaural', icon: Sliders },
            { id: 'speakers', label: `16 Speakers (${activeCount})`, icon: Volume2 },
            { id: 'architect', label: 'Cinema Architect', icon: Building2 },
            { id: 'calibration', label: 'Calibration & A/B', icon: Wand2 },
            { id: 'extension', label: 'YT Music Extension', icon: Chrome },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-all ${
                active
                  ? 'border border-[#eed091]/65 bg-[#d4af65]/18 text-[#fae7b5]'
                  : 'border border-white/10 bg-white/[0.03] text-[#bfb39e] hover:border-[#e6c88a]/30 hover:text-[#f5e7cb]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: MODES & 63 SEATS */}
      {tab === 'modes' && (
        <div className="mt-4 space-y-5">
          {/* 9 Premium Listening Modes */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[11px] tracking-wider text-[#cdbda1] uppercase">
                9 Premium Acoustic Listening Modes
              </span>
              <span className="text-[11px] text-[#8f8470]">
                Updates hall geometry, RT60, absorption &amp; speaker voicing
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {LISTENING_MODES.map((m) => {
                const active = state.activeMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onApplyListeningMode(m.id)}
                    className={`rounded-xl border p-3 text-left transition-all ${
                      active
                        ? 'border-[#eed091]/70 bg-[#d4af65]/15 text-[#faf0d7]'
                        : 'border-white/10 bg-white/[0.025] text-[#cfc3ad] hover:border-[#e6c88a]/35 hover:bg-white/[0.045]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">{m.name}</span>
                      <span className="font-mono text-[10px] text-[#d4af65]">
                        {m.hall.reverbTimeSec.toFixed(1)}s
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#b4a78f]">{m.tagline}</p>
                    <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px] text-[#8d816d]">
                      <span>
                        {m.hall.widthM}×{m.hall.lengthM}×{m.hall.heightM}m
                      </span>
                      <span>·</span>
                      <span>XO {m.subwooferCrossoverHz} Hz</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 63-Seat Selector + Master Acoustic Controls */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Interactive 63-Seat Grid (A1-G9) */}
            <div className="glass-well rounded-xl p-3.5 lg:col-span-7">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] tracking-wider text-[#d9c7a4] uppercase">
                  63-Seat Auditorium Map (Click any seat)
                </span>
                <span className="font-mono text-[11px] text-[#eed091]">
                  Seated: {selectedSeat.id} · Ear ({selectedSeat.earPos.x.toFixed(1)},{' '}
                  {selectedSeat.earPos.y.toFixed(1)}, {selectedSeat.earPos.z.toFixed(1)} m)
                </span>
              </div>

              {/* Curved Screen Bar */}
              <div className="mx-auto mb-3 h-2 w-4/5 rounded-b-full bg-gradient-to-r from-[#d4af65]/20 via-[#f7df9d]/75 to-[#d4af65]/20" />
              <div className="mb-2 text-center font-mono text-[9px] tracking-[0.25em] text-[#9b8f7a] uppercase">
                Curved Cinema Screen
              </div>

              <div className="space-y-1.5 overflow-x-auto pb-1">
                {ROW_LETTERS.map((row) => (
                  <div key={row} className="flex items-center justify-center gap-1.5">
                    <span className="w-4 font-mono text-[10px] font-semibold text-[#a59983]">
                      {row}
                    </span>
                    {Array.from({ length: SEATS_PER_ROW }, (_, i) => {
                      const col = i + 1;
                      const id = `${row}${col}`;
                      const isSel = state.selectedSeatId === id;
                      const isSweet = sweetSpot.seatId === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => onChangeState((p) => ({ ...p, selectedSeatId: id }))}
                          title={`Seat ${id}${isSweet ? ' (Approx. Sweet Spot)' : ''}`}
                          className={`h-7 min-w-[28px] rounded-md border font-mono text-[10px] font-medium transition-all sm:min-w-[34px] ${
                            isSel
                              ? 'border-[#fae7b5] bg-[#d4af65] text-[#09080c] shadow-sm'
                              : isSweet
                                ? 'border-[#eed091]/70 bg-[#d4af65]/20 text-[#fae7b5]'
                                : 'border-white/10 bg-white/[0.04] text-[#bfb39d] hover:border-[#e6c88a]/45 hover:text-[#f8ebcf]'
                          }`}
                        >
                          {id}
                        </button>
                      );
                    })}
                    <span className="w-4 text-right font-mono text-[10px] text-[#776c5b]">
                      {row}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-2.5 flex items-center justify-between text-[10px] text-[#928671]">
                <span>Smooth real-time acoustic interpolation on seat change</span>
                <span className="font-mono text-[#d4af65]">
                  Approx. Sweet Spot: {sweetSpot.seatId} ({sweetSpot.score}/100)
                </span>
              </div>
            </div>

            {/* Quality Mode & Engine Trim Controls */}
            <div className="glass-well flex flex-col justify-between gap-3 rounded-xl p-3.5 lg:col-span-5">
              <div>
                <span className="flex items-center gap-1.5 font-mono text-[11px] tracking-wider text-[#d9c7a4] uppercase">
                  <Cpu className="h-3.5 w-3.5 text-[#eed091]" /> Engine Quality Mode
                </span>
                <div className="mt-2 grid grid-cols-3 gap-1.5">
                  {QUALITY_MODES.map((q) => {
                    const active = state.quality === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => onChangeState((p) => ({ ...p, quality: q.id }))}
                        className={`rounded-lg border px-2 py-2 text-center text-[11px] font-medium transition-all ${
                          active
                            ? 'border-[#eed091]/70 bg-[#d4af65]/20 text-[#fae7b5]'
                            : 'border-white/10 bg-white/[0.03] text-[#b8ac96] hover:border-[#e6c88a]/35'
                        }`}
                      >
                        {q.label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[10px] text-[#928671]">
                  {QUALITY_MODES.find((q) => q.id === state.quality)?.detail}
                </p>
              </div>

              <div className="space-y-2.5 border-t border-white/10 pt-3">
                <label className="block text-[11px] text-[#d5c8b0]">
                  <div className="mb-1 flex justify-between font-mono">
                    <span>Stereo Upmix Width</span>
                    <span className="text-[#eed091]">{state.upmixWidth}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={state.upmixWidth}
                    onChange={(e) =>
                      onChangeState((p) => ({ ...p, upmixWidth: Number(e.target.value) }))
                    }
                    className="w-full accent-[#d4af65]"
                  />
                </label>

                <label className="block text-[11px] text-[#d5c8b0]">
                  <div className="mb-1 flex justify-between font-mono">
                    <span>Subwoofer Crossover</span>
                    <span className="text-[#eed091]">{state.subwooferCrossoverHz} Hz</span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={160}
                    step={5}
                    value={state.subwooferCrossoverHz}
                    onChange={(e) => {
                      const hz = Number(e.target.value);
                      onChangeState((p) => ({
                        ...p,
                        subwooferCrossoverHz: hz,
                        speakers: p.speakers.map((s) => ({ ...s, crossoverHz: hz })),
                      }));
                    }}
                    className="w-full accent-[#d4af65]"
                  />
                </label>

                <label className="block text-[11px] text-[#d5c8b0]">
                  <div className="mb-1 flex justify-between font-mono">
                    <span>LFE Sub Trim</span>
                    <span className="text-[#eed091]">
                      {state.lfeGainDb > 0 ? `+${state.lfeGainDb}` : state.lfeGainDb} dB
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={9}
                    step={0.5}
                    value={state.lfeGainDb}
                    onChange={(e) =>
                      onChangeState((p) => ({ ...p, lfeGainDb: Number(e.target.value) }))
                    }
                    className="w-full accent-[#d4af65]"
                  />
                </label>

                <label className="block text-[11px] text-[#d5c8b0]">
                  <div className="mb-1 flex justify-between font-mono">
                    <span>Master Output Trim</span>
                    <span className="text-[#eed091]">
                      {state.masterTrimDb > 0 ? `+${state.masterTrimDb}` : state.masterTrimDb} dB
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={6}
                    step={0.5}
                    value={state.masterTrimDb}
                    onChange={(e) =>
                      onChangeState((p) => ({ ...p, masterTrimDb: Number(e.target.value) }))
                    }
                    className="w-full accent-[#d4af65]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-1.5 text-[11px] text-[#d5c8b0]">
                  <span>Automatic Headroom &amp; Limiter</span>
                  <input
                    type="checkbox"
                    checked={state.autoHeadroom}
                    onChange={(e) =>
                      onChangeState((p) => ({ ...p, autoHeadroom: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 accent-[#d4af65]"
                  />
                </label>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1B: HYPERACOUSTIC 2.0 BASS & BINAURAL REALISM */}
      {tab === 'tuning' && (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* 3-Band Adaptive Cinema Bass Processor */}
          <div className="glass-well space-y-3 rounded-xl p-4 lg:col-span-6">
            <div>
              <span className="font-mono text-[11px] tracking-wider text-[#d9c7a4] uppercase">
                3-Band Adaptive Cinema Bass Processor
              </span>
              <p className="mt-0.5 text-[11px] text-[#9b8f7a]">
                Complementary 24 dB/oct Linkwitz-Riley crossover prevents LFE/main bass doubling. Harmonic warmth is band-limited below 165 Hz to keep vocals pristine.
              </p>
            </div>

            <div className="space-y-2.5 text-[11px] text-[#d5c8b0]">
              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Deep Sub-Bass (20–45 Hz)</span>
                  <span className="text-[#e87a48]">
                    {state.bassSubGainDb > 0 ? `+${state.bassSubGainDb}` : state.bassSubGainDb} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-6}
                  max={9}
                  step={0.5}
                  value={state.bassSubGainDb}
                  onChange={(e) =>
                    onChangeState((p) => ({ ...p, bassSubGainDb: Number(e.target.value) }))
                  }
                  className="w-full accent-[#e87a48]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Cinema Impact (45–80 Hz)</span>
                  <span className="text-[#eed091]">
                    {state.bassImpactGainDb > 0 ? `+${state.bassImpactGainDb}` : state.bassImpactGainDb} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-6}
                  max={9}
                  step={0.5}
                  value={state.bassImpactGainDb}
                  onChange={(e) =>
                    onChangeState((p) => ({ ...p, bassImpactGainDb: Number(e.target.value) }))
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Musical Punch (80–150 Hz)</span>
                  <span className="text-[#eed091]">
                    {state.bassPunchGainDb > 0 ? `+${state.bassPunchGainDb}` : state.bassPunchGainDb} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-6}
                  max={9}
                  step={0.5}
                  value={state.bassPunchGainDb}
                  onChange={(e) =>
                    onChangeState((p) => ({ ...p, bassPunchGainDb: Number(e.target.value) }))
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Warm Harmonic Drive (35–165 Hz)</span>
                  <span className="text-[#eed091]">{state.bassHarmonicDrive}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={2}
                  value={state.bassHarmonicDrive}
                  onChange={(e) =>
                    onChangeState((p) => ({ ...p, bassHarmonicDrive: Number(e.target.value) }))
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-[11px] text-[#d5c8b0]">
                <span>Allow Optional Creative DJ Echo with SARE 2.0</span>
                <input
                  type="checkbox"
                  checked={state.allowCreativeEcho}
                  onChange={(e) =>
                    onChangeState((p) => ({ ...p, allowCreativeEcho: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 accent-[#d4af65]"
                />
              </label>
            </div>
          </div>

          {/* Binaural Realism, Manual Head Orientation & Optional Measured BRIR */}
          <div className="glass-well space-y-3 rounded-xl p-4 lg:col-span-6">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] tracking-wider text-[#d9c7a4] uppercase">
                Binaural Head Orientation &amp; Externalization
              </span>
              <button
                type="button"
                onClick={() => onChangeState((p) => ({ ...p, headYawDeg: 0, headPitchDeg: 0 }))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] text-[#cfc3ad] hover:text-[#fae7b5]"
              >
                <RotateCcw className="h-2.5 w-2.5" /> Center Head
              </button>
            </div>

            <div className="space-y-2.5 text-[11px] text-[#d5c8b0]">
              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Head Yaw (Left ↔ Right)</span>
                  <span className="text-[#eed091]">
                    {state.headYawDeg > 0 ? `+${state.headYawDeg}° R` : state.headYawDeg < 0 ? `${state.headYawDeg}° L` : '0° Screen'}
                  </span>
                </div>
                <input
                  type="range"
                  min={-90}
                  max={90}
                  step={1}
                  value={state.headYawDeg}
                  onChange={(e) =>
                    onChangeState((p) => ({ ...p, headYawDeg: Number(e.target.value) }))
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Head Pitch (Down ↕ Up)</span>
                  <span className="text-[#eed091]">
                    {state.headPitchDeg > 0 ? `+${state.headPitchDeg}°` : `${state.headPitchDeg}°`}
                  </span>
                </div>
                <input
                  type="range"
                  min={-45}
                  max={45}
                  step={1}
                  value={state.headPitchDeg}
                  onChange={(e) =>
                    onChangeState((p) => ({ ...p, headPitchDeg: Number(e.target.value) }))
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Externalization Strength</span>
                  <span className="text-[#eed091]">{state.externalization}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={state.externalization}
                  onChange={(e) =>
                    onChangeState((p) => ({ ...p, externalization: Number(e.target.value) }))
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Front Vocal Anchor Stability</span>
                  <span className="text-[#eed091]">{state.vocalStability}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={state.vocalStability}
                  onChange={(e) =>
                    onChangeState((p) => ({ ...p, vocalStability: Number(e.target.value) }))
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              {/* Optional User-Supplied Measured HRTF / BRIR WAV Loader */}
              {onLoadCustomBrir && (
                <div className="rounded-lg border border-white/10 bg-black/25 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-mono text-[10px] font-semibold text-[#e6d2a5]">
                        Optional Measured HRTF / BRIR WAV
                      </div>
                      <div className="text-[10px] text-[#928671]">
                        {state.customBrirName
                          ? `Loaded: ${state.customBrirName}`
                          : 'Using built-in Web Audio HRTF (load your own licensed WAV IR).'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <label className="cursor-pointer rounded-md border border-[#e6c88a]/40 bg-[#e6c88a]/12 px-2 py-1 text-[10px] font-medium text-[#fae7b5] hover:bg-[#e6c88a]/22">
                        Load WAV
                        <input
                          type="file"
                          accept=".wav,audio/wav"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0] || null;
                            if (f) void onLoadCustomBrir(f);
                            e.currentTarget.value = '';
                          }}
                        />
                      </label>
                      {state.customBrirName && (
                        <button
                          type="button"
                          onClick={() => void onLoadCustomBrir(null)}
                          className="rounded-md border border-white/15 px-2 py-1 text-[10px] text-[#bfb39d] hover:text-white"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 16 INDEPENDENT VIRTUAL SPEAKERS */}
      {tab === 'speakers' && (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* 16-Speaker Live-Metered Matrix */}
          <div className="space-y-3 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] tracking-wider text-[#d9c7a4] uppercase">
                16 Independent DSP Channels ({activeCount} active)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {anySolo && (
                  <button
                    type="button"
                    onClick={handleClearSolo}
                    className="rounded-lg border border-[#7ec8f2]/50 bg-[#7ec8f2]/15 px-2.5 py-1 text-[11px] font-medium text-[#b5e2fa]"
                  >
                    Clear Solo
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSetAllPower(true)}
                  className="rounded-lg border border-[#e6c88a]/35 bg-[#e6c88a]/12 px-2.5 py-1 text-[11px] font-medium text-[#f6e2b3] hover:bg-[#e6c88a]/22"
                >
                  All On
                </button>
                <button
                  type="button"
                  onClick={() => handleSetAllPower(false)}
                  className="rounded-lg border border-[#e87a48]/40 bg-[#e87a48]/12 px-2.5 py-1 text-[11px] font-medium text-[#f5b08f] hover:bg-[#e87a48]/22"
                >
                  All Off (Silence Test)
                </button>
              </div>
            </div>

            {(['front', 'side', 'rear', 'overhead', 'lfe'] as SpeakerGroup[]).map((group) => {
              const items = state.speakers.filter((s) => s.group === group);
              return (
                <div key={group} className="glass-well rounded-xl p-2.5">
                  <div className="mb-1.5 flex items-center justify-between px-1">
                    <span className="font-mono text-[10px] tracking-wider text-[#b7aa92] uppercase">
                      {GROUP_LABELS[group].label} ({items.length})
                    </span>
                  </div>
                  <div className="space-y-1">
                    {items.map((spk) => {
                      const isSel = spk.id === state.selectedSpeakerId;
                      const ac = acousticMap.get(spk.id);
                      const meter = meterMap.get(spk.id);
                      const rmsPct = ac?.isAudible && meter ? Math.min(100, Math.round(meter.rms * 100)) : 0;
                      const barColor =
                        meter?.dominantBand === 'bass'
                          ? 'bg-[#e87a48]'
                          : meter?.dominantBand === 'high'
                            ? 'bg-[#7ec8f2]'
                            : 'bg-[#eed091]';

                      return (
                        <div
                          key={spk.id}
                          onClick={() => onChangeState((p) => ({ ...p, selectedSpeakerId: spk.id }))}
                          className={`flex cursor-pointer flex-wrap items-center gap-2 rounded-lg border px-2 py-1.5 text-xs transition-all ${
                            isSel
                              ? 'border-[#eed091]/65 bg-[#d4af65]/16'
                              : 'border-white/5 bg-white/[0.02] hover:border-white/15'
                          }`}
                        >
                          <div className="w-12 font-mono text-[11px] font-semibold text-[#f3dfb1]">
                            {spk.code}
                          </div>
                          <div className="min-w-[110px] flex-1 truncate text-[11px] text-[#cfc3ad]">
                            {spk.name}
                          </div>

                          {/* Real per-speaker AnalyserNode level bar */}
                          <div className="hidden h-2 w-24 overflow-hidden rounded-full bg-black/50 sm:block">
                            <div
                              className={`h-full transition-[width] duration-75 ${barColor}`}
                              style={{ width: `${rmsPct}%` }}
                            />
                          </div>

                          <span className="w-14 text-right font-mono text-[10px] text-[#a59983]">
                            {ac ? `${ac.distanceM.toFixed(1)}m` : '--'}
                          </span>

                          {/* Power / Mute / Solo */}
                          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              title="Power"
                              onClick={() => updateSpeaker(spk.id, { power: !spk.power })}
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                spk.power
                                  ? 'bg-[#d4af65]/25 text-[#fae7b5]'
                                  : 'bg-white/5 text-[#6f6556]'
                              }`}
                            >
                              PWR
                            </button>
                            <button
                              type="button"
                              title="Mute"
                              onClick={() => updateSpeaker(spk.id, { mute: !spk.mute })}
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                spk.mute
                                  ? 'bg-[#e87a48]/35 text-[#ffc5a8]'
                                  : 'bg-white/5 text-[#8f8370]'
                              }`}
                            >
                              M
                            </button>
                            <button
                              type="button"
                              title="Solo"
                              onClick={() => updateSpeaker(spk.id, { solo: !spk.solo })}
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                spk.solo
                                  ? 'bg-[#7ec8f2]/35 text-[#d4f0ff]'
                                  : 'bg-white/5 text-[#8f8370]'
                              }`}
                            >
                              S
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Selected Speaker DSP Inspector */}
          <div className="glass-well flex flex-col gap-3 rounded-xl p-4 lg:col-span-5">
            <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-2.5">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-[#d4af65]/20 px-1.5 py-0.5 font-mono text-xs font-bold text-[#fae7b5]">
                    {selectedSpeaker.code}
                  </span>
                  <h4 className="text-sm font-semibold text-[#f5e7cb]">{selectedSpeaker.name}</h4>
                </div>
                <p className="mt-0.5 text-[11px] text-[#9b8f7a]">
                  Tip: Click &amp; drag this speaker directly inside the 3D auditorium.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  updateSpeaker(selectedSpeaker.id, { phaseInvert: !selectedSpeaker.phaseInvert })
                }
                className={`rounded-lg border px-2 py-1 font-mono text-[10px] font-semibold ${
                  selectedSpeaker.phaseInvert
                    ? 'border-[#e87a48]/60 bg-[#e87a48]/20 text-[#ffc4a6]'
                    : 'border-white/15 bg-white/5 text-[#b5a994]'
                }`}
              >
                Ø {selectedSpeaker.phaseInvert ? '180°' : '0°'}
              </button>
            </div>

            {/* Live Computed Acoustic Telemetry */}
            {selectedAcoustics && (
              <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-[#e6c88a]/15 bg-black/30 p-2.5 font-mono text-[10px]">
                <div>
                  <div className="text-[#8e826d]">Distance</div>
                  <div className="text-[#f4e2bc]">{selectedAcoustics.distanceM.toFixed(2)} m</div>
                </div>
                <div>
                  <div className="text-[#8e826d]">Delay @343</div>
                  <div className="text-[#f4e2bc]">
                    {selectedAcoustics.propagationDelayMs.toFixed(1)} ms
                  </div>
                </div>
                <div>
                  <div className="text-[#8e826d]">Total Delay</div>
                  <div className="text-[#eed091]">{selectedAcoustics.totalDelayMs.toFixed(1)} ms</div>
                </div>
                <div>
                  <div className="text-[#8e826d]">Azimuth</div>
                  <div className="text-[#f4e2bc]">{selectedAcoustics.azimuthDeg.toFixed(1)}°</div>
                </div>
                <div>
                  <div className="text-[#8e826d]">Elevation</div>
                  <div className="text-[#f4e2bc]">{selectedAcoustics.elevationDeg.toFixed(1)}°</div>
                </div>
                <div>
                  <div className="text-[#8e826d]">Dist Atten</div>
                  <div className="text-[#f4e2bc]">
                    {selectedAcoustics.distanceAttenDb.toFixed(1)} dB
                  </div>
                </div>
                <div>
                  <div className="text-[#8e826d]">Air Cutoff</div>
                  <div className="text-[#f4e2bc]">
                    {Math.round(selectedAcoustics.airAbsorptionHz).toLocaleString()} Hz
                  </div>
                </div>
                <div>
                  <div className="text-[#8e826d]">ITD (approx)</div>
                  <div className="text-[#f4e2bc]">{selectedAcoustics.itdMs.toFixed(2)} ms</div>
                </div>
                <div>
                  <div className="text-[#8e826d]">ILD (approx)</div>
                  <div className="text-[#f4e2bc]">{selectedAcoustics.ildDb.toFixed(1)} dB</div>
                </div>
              </div>
            )}

            {/* Independent DSP Sliders */}
            <div className="space-y-2.5 text-[11px] text-[#d5c8b0]">
              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Channel Gain</span>
                  <span className="text-[#eed091]">
                    {selectedSpeaker.gainDb > 0 ? `+${selectedSpeaker.gainDb}` : selectedSpeaker.gainDb} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-24}
                  max={12}
                  step={0.5}
                  value={selectedSpeaker.gainDb}
                  onChange={(e) =>
                    updateSpeaker(selectedSpeaker.id, { gainDb: Number(e.target.value) })
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Manual Alignment Delay</span>
                  <span className="text-[#eed091]">{selectedSpeaker.delayMs.toFixed(1)} ms</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={0.5}
                  value={selectedSpeaker.delayMs}
                  onChange={(e) =>
                    updateSpeaker(selectedSpeaker.id, { delayMs: Number(e.target.value) })
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>
                    {selectedSpeaker.group === 'lfe' ? 'Low-Pass Crossover' : 'High-Pass Crossover'}
                  </span>
                  <span className="text-[#eed091]">{selectedSpeaker.crossoverHz} Hz</span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={200}
                  step={5}
                  value={selectedSpeaker.crossoverHz}
                  onChange={(e) =>
                    updateSpeaker(selectedSpeaker.id, { crossoverHz: Number(e.target.value) })
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <div className="mb-0.5 flex justify-between font-mono">
                    <span>Aim Yaw</span>
                    <span className="text-[#eed091]">{Math.round(selectedSpeaker.aimYawDeg)}°</span>
                  </div>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={2}
                    value={selectedSpeaker.aimYawDeg}
                    onChange={(e) =>
                      updateSpeaker(selectedSpeaker.id, { aimYawDeg: Number(e.target.value) })
                    }
                    className="w-full accent-[#d4af65]"
                  />
                </label>

                <label className="block">
                  <div className="mb-0.5 flex justify-between font-mono">
                    <span>Aim Pitch</span>
                    <span className="text-[#eed091]">{Math.round(selectedSpeaker.aimPitchDeg)}°</span>
                  </div>
                  <input
                    type="range"
                    min={-90}
                    max={45}
                    step={2}
                    value={selectedSpeaker.aimPitchDeg}
                    onChange={(e) =>
                      updateSpeaker(selectedSpeaker.id, { aimPitchDeg: Number(e.target.value) })
                    }
                    className="w-full accent-[#d4af65]"
                  />
                </label>
              </div>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Horn Directivity</span>
                  <span className="text-[#eed091]">
                    {Math.round(selectedSpeaker.directivity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={selectedSpeaker.directivity}
                  onChange={(e) =>
                    updateSpeaker(selectedSpeaker.id, { directivity: Number(e.target.value) })
                  }
                  className="w-full accent-[#d4af65]"
                />
              </label>

              {/* 3D Coordinates X / Y / Z */}
              <div className="grid grid-cols-3 gap-2 border-t border-white/10 pt-2.5">
                <label className="block">
                  <div className="mb-0.5 flex justify-between font-mono text-[10px]">
                    <span>X</span>
                    <span className="text-[#eed091]">{selectedSpeaker.position.x.toFixed(1)}m</span>
                  </div>
                  <input
                    type="range"
                    min={Number((-state.hall.widthM * 0.5 + 0.2).toFixed(1))}
                    max={Number((state.hall.widthM * 0.5 - 0.2).toFixed(1))}
                    step={0.1}
                    value={selectedSpeaker.position.x}
                    onChange={(e) =>
                      updateSpeakerPos(selectedSpeaker.id, 'x', Number(e.target.value))
                    }
                    className="w-full accent-[#d4af65]"
                  />
                </label>

                <label className="block">
                  <div className="mb-0.5 flex justify-between font-mono text-[10px]">
                    <span>Y</span>
                    <span className="text-[#eed091]">{selectedSpeaker.position.y.toFixed(1)}m</span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={Number((state.hall.heightM - 0.2).toFixed(1))}
                    step={0.1}
                    value={selectedSpeaker.position.y}
                    onChange={(e) =>
                      updateSpeakerPos(selectedSpeaker.id, 'y', Number(e.target.value))
                    }
                    className="w-full accent-[#d4af65]"
                  />
                </label>

                <label className="block">
                  <div className="mb-0.5 flex justify-between font-mono text-[10px]">
                    <span>Z</span>
                    <span className="text-[#eed091]">{selectedSpeaker.position.z.toFixed(1)}m</span>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={Number((state.hall.lengthM - 0.25).toFixed(1))}
                    step={0.1}
                    value={selectedSpeaker.position.z}
                    onChange={(e) =>
                      updateSpeakerPos(selectedSpeaker.id, 'z', Number(e.target.value))
                    }
                    className="w-full accent-[#d4af65]"
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Complete All-16-Speakers Acoustic Info Matrix */}
          <div className="glass-well rounded-xl p-3.5 lg:col-span-12">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] tracking-wider text-[#d9c7a4] uppercase">
                All 16 Speakers — Live Acoustic &amp; Steering Telemetry (Seat {selectedSeat.id})
              </span>
              <span className="font-mono text-[10px] text-[#8f8370]">
                Stereo upmix steering · 24 dB/oct LR4 crossover · 343 m/s
              </span>
            </div>
            <div className="max-h-64 overflow-auto rounded-lg border border-white/10">
              <table className="w-full min-w-[720px] text-left font-mono text-[10px]">
                <thead className="sticky top-0 bg-[#121118] text-[#b4a78f]">
                  <tr>
                    <th className="px-2 py-1.5">Ch</th>
                    <th className="px-2 py-1.5">Role / Steering</th>
                    <th className="px-2 py-1.5">Live dB</th>
                    <th className="px-2 py-1.5">Band</th>
                    <th className="px-2 py-1.5">Dist</th>
                    <th className="px-2 py-1.5">Delay</th>
                    <th className="px-2 py-1.5">Az / El</th>
                    <th className="px-2 py-1.5">Air LP</th>
                    <th className="px-2 py-1.5">ITD / ILD</th>
                    <th className="px-2 py-1.5">XO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-[#dfd3bc]">
                  {state.speakers.map((spk) => {
                    const ac = acousticMap.get(spk.id);
                    const m = meterMap.get(spk.id);
                    const roleNote =
                      spk.id === 'FC'
                        ? 'Center Mid Vocal Anchor'
                        : spk.group === 'front'
                          ? 'L/R Main (−Mid Sub)'
                          : spk.id === 'SL1' || spk.id === 'SR1'
                            ? 'Front-Side Transient'
                            : spk.id === 'SL2' || spk.id === 'SR2'
                              ? 'Mid-Side Allpass Amb'
                              : spk.id === 'SL3' || spk.id === 'SR3'
                                ? 'Rear-Side Warm Diff'
                                : spk.group === 'rear'
                                  ? 'Rear Diff (Vocal Dip)'
                                  : spk.group === 'overhead'
                                    ? 'Height Air Canopy'
                                    : '3-Band Adaptive Bass';
                    return (
                      <tr
                        key={spk.id}
                        onClick={() => onChangeState((p) => ({ ...p, selectedSpeakerId: spk.id }))}
                        className={`cursor-pointer ${
                          spk.id === state.selectedSpeakerId
                            ? 'bg-[#d4af65]/18'
                            : !ac?.isAudible
                              ? 'opacity-45'
                              : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <td className="px-2 py-1 font-bold text-[#eed091]">{spk.code}</td>
                        <td className="px-2 py-1 text-[#cbbda4]">{roleNote}</td>
                        <td className="px-2 py-1">
                          {ac?.isAudible && m ? `${m.db.toFixed(1)}` : 'OFF'}
                        </td>
                        <td className="px-2 py-1 uppercase">
                          {ac?.isAudible && m ? m.dominantBand : '—'}
                        </td>
                        <td className="px-2 py-1">{ac ? `${ac.distanceM.toFixed(2)}m` : '—'}</td>
                        <td className="px-2 py-1">{ac ? `${ac.totalDelayMs.toFixed(1)}ms` : '—'}</td>
                        <td className="px-2 py-1">
                          {ac ? `${Math.round(ac.azimuthDeg)}° / ${Math.round(ac.elevationDeg)}°` : '—'}
                        </td>
                        <td className="px-2 py-1">
                          {ac ? `${Math.round(ac.airAbsorptionHz)}Hz` : '—'}
                        </td>
                        <td className="px-2 py-1">
                          {ac ? `${ac.itdMs.toFixed(2)}ms / ${ac.ildDb.toFixed(1)}dB` : '—'}
                        </td>
                        <td className="px-2 py-1">{spk.crossoverHz}Hz</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CINEMA ARCHITECT */}
      {tab === 'architect' && (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="glass-well space-y-3 rounded-xl p-4 lg:col-span-6">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] tracking-wider text-[#d9c7a4] uppercase">
                Auditorium Dimensions &amp; Acoustics
              </span>
              <button
                type="button"
                onClick={handleFitSpeakersToHall}
                className="inline-flex items-center gap-1 rounded-lg border border-[#e6c88a]/35 bg-[#e6c88a]/12 px-2.5 py-1 text-[11px] text-[#f5dfb0] hover:bg-[#e6c88a]/22"
              >
                <RotateCcw className="h-3 w-3" /> Fit 16 Speakers to Hall
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 text-[11px] text-[#d5c8b0] sm:grid-cols-3">
              <label className="block">
                <div className="mb-1 flex justify-between font-mono">
                  <span>Width</span>
                  <span className="text-[#eed091]">{state.hall.widthM.toFixed(1)} m</span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={32}
                  step={0.5}
                  value={state.hall.widthM}
                  onChange={(e) => updateHall({ widthM: Number(e.target.value) })}
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-1 flex justify-between font-mono">
                  <span>Length</span>
                  <span className="text-[#eed091]">{state.hall.lengthM.toFixed(1)} m</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={42}
                  step={0.5}
                  value={state.hall.lengthM}
                  onChange={(e) => updateHall({ lengthM: Number(e.target.value) })}
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-1 flex justify-between font-mono">
                  <span>Ceiling</span>
                  <span className="text-[#eed091]">{state.hall.heightM.toFixed(1)} m</span>
                </div>
                <input
                  type="range"
                  min={3.5}
                  max={16}
                  step={0.5}
                  value={state.hall.heightM}
                  onChange={(e) => updateHall({ heightM: Number(e.target.value) })}
                  className="w-full accent-[#d4af65]"
                />
              </label>
            </div>

            <div className="rounded-lg border border-white/10 bg-black/25 px-3 py-2 font-mono text-[10px] text-[#b4a790]">
              Volume ≈{' '}
              <span className="text-[#eed091]">
                {Math.round(state.hall.widthM * state.hall.lengthM * state.hall.heightM).toLocaleString()} m³
              </span>{' '}
              · Axial Modes ≈ {(SPEED_OF_SOUND_MPS / (2 * state.hall.widthM)).toFixed(1)} Hz (W),{' '}
              {(SPEED_OF_SOUND_MPS / (2 * state.hall.lengthM)).toFixed(1)} Hz (L),{' '}
              {(SPEED_OF_SOUND_MPS / (2 * state.hall.heightM)).toFixed(1)} Hz (H)
            </div>

            <div className="space-y-2.5 border-t border-white/10 pt-2 text-[11px] text-[#d5c8b0]">
              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Acoustic Absorption</span>
                  <span className="text-[#eed091]">{Math.round(state.hall.absorption * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={0.98}
                  step={0.01}
                  value={state.hall.absorption}
                  onChange={(e) => updateHall({ absorption: Number(e.target.value) })}
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Early Wall Reflections</span>
                  <span className="text-[#eed091]">
                    {Math.round(state.hall.reflectionStrength * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={state.hall.reflectionStrength}
                  onChange={(e) => updateHall({ reflectionStrength: Number(e.target.value) })}
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Reverberation Time (approx. RT60)</span>
                  <span className="text-[#eed091]">{state.hall.reverbTimeSec.toFixed(2)} s</span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={4.8}
                  step={0.05}
                  value={state.hall.reverbTimeSec}
                  onChange={(e) => updateHall({ reverbTimeSec: Number(e.target.value) })}
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Reverb Wet Mix</span>
                  <span className="text-[#eed091]">{Math.round(state.hall.reverbMix * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.85}
                  step={0.01}
                  value={state.hall.reverbMix}
                  onChange={(e) => updateHall({ reverbMix: Number(e.target.value) })}
                  className="w-full accent-[#d4af65]"
                />
              </label>

              <label className="block">
                <div className="mb-0.5 flex justify-between font-mono">
                  <span>Approx. Room Resonance</span>
                  <span className="text-[#eed091]">
                    {Math.round(state.hall.roomResonance * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={state.hall.roomResonance}
                  onChange={(e) => updateHall({ roomResonance: Number(e.target.value) })}
                  className="w-full accent-[#d4af65]"
                />
              </label>
            </div>
          </div>

          <div className="space-y-4 lg:col-span-6">
            {/* Wall Materials */}
            <div className="glass-well rounded-xl p-4">
              <span className="font-mono text-[11px] tracking-wider text-[#d9c7a4] uppercase">
                Wall Surface Material
              </span>
              <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(Object.keys(WALL_MATERIALS) as WallMaterialId[]).map((id) => {
                  const mat = WALL_MATERIALS[id];
                  const active = state.hall.wallMaterial === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() =>
                        updateHall({
                          wallMaterial: id,
                          absorption: Number(((mat.alphaLow + mat.alphaMid + mat.alphaHigh) / 3).toFixed(2)),
                        })
                      }
                      className={`rounded-lg border p-2.5 text-left transition-all ${
                        active
                          ? 'border-[#eed091]/70 bg-[#d4af65]/16 text-[#faf0d7]'
                          : 'border-white/10 bg-white/[0.02] text-[#cfc3ad] hover:border-[#e6c88a]/35'
                      }`}
                    >
                      <div className="text-xs font-semibold">{mat.name}</div>
                      <p className="mt-0.5 text-[10px] text-[#a59983]">{mat.description}</p>
                      <div className="mt-1 font-mono text-[9px] text-[#d4af65]">
                        α L/M/H: {mat.alphaLow} / {mat.alphaMid} / {mat.alphaHigh}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Seating Layout */}
            <div className="glass-well rounded-xl p-4">
              <span className="font-mono text-[11px] tracking-wider text-[#d9c7a4] uppercase">
                63-Seat Tiered Layout
              </span>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                {SEATING_LAYOUTS.map((l) => {
                  const active = state.hall.seatingLayout === l.id;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => updateHall({ seatingLayout: l.id })}
                      className={`rounded-lg border p-2.5 text-left transition-all ${
                        active
                          ? 'border-[#eed091]/70 bg-[#d4af65]/16 text-[#faf0d7]'
                          : 'border-white/10 bg-white/[0.02] text-[#cfc3ad] hover:border-[#e6c88a]/35'
                      }`}
                    >
                      <div className="text-xs font-semibold">{l.name}</div>
                      <p className="mt-0.5 text-[10px] text-[#a59983]">{l.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: INTELLIGENT CALIBRATION, PERSONAL A/B WIZARD & DIAGNOSTIC TESTS */}
      {tab === 'calibration' && (
        <div className="mt-4 space-y-4">
          <PersonalCalibrationWizard
            state={state}
            isPlaying={isPlaying}
            onChangeState={onChangeState}
          />
          <div className="glass-well rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="flex items-center gap-1.5 text-sm font-semibold text-[#f7e7c4]">
                  <Sparkles className="h-4 w-4 text-[#eed091]" /> Intelligent Cinema Calibration Wizard
                </h4>
                <p className="mt-0.5 text-xs text-[#a59983]">
                  Evaluates geometry, speaker throws, and 343 m/s arrival times for Seat{' '}
                  <strong className="text-[#f5dfb0]">{state.selectedSeatId}</strong> (approximate mathematical model).
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleAnalyzeCalibration}
                  className="gold-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                >
                  <Sliders className="h-3.5 w-3.5" /> Analyze Hall &amp; Speakers
                </button>
                {report && (
                  <button
                    type="button"
                    onClick={handleApplyCalibration}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#eed091]/65 bg-[#d4af65]/22 px-3.5 py-2 text-xs font-semibold text-[#fae7b5] hover:bg-[#d4af65]/32"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Apply Recommendations
                  </button>
                )}
              </div>
            </div>

            {appliedNote && (
              <div className="mt-3 rounded-lg border border-[#eed091]/40 bg-[#d4af65]/12 px-3 py-2 text-xs text-[#f7e3b3]">
                {appliedNote}
              </div>
            )}

            {report && (
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-white/10 bg-black/25 p-2.5">
                    <div className="text-[10px] text-[#9b8f7a]">Sweet Spot Seat</div>
                    <div className="mt-0.5 flex items-center justify-between">
                      <span className="font-mono text-sm font-bold text-[#eed091]">
                        {report.sweetSpotSeatId}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeState((p) => ({ ...p, selectedSeatId: report.sweetSpotSeatId }))
                        }
                        className="rounded border border-[#e6c88a]/40 px-1.5 py-0.5 text-[10px] text-[#f4dfb0]"
                      >
                        Move Here
                      </button>
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-black/25 p-2.5">
                    <div className="text-[10px] text-[#9b8f7a]">Max Throw Spread</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[#f3e5c7]">
                      {report.maxDistanceSpreadM} m ({report.maxDelaySpreadMs} ms)
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-black/25 p-2.5">
                    <div className="text-[10px] text-[#9b8f7a]">Rec. Sub XO / Reverb</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[#f3e5c7]">
                      {report.recommendedSubCrossoverHz} Hz · {Math.round(report.recommendedReverbMix * 100)}%
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-black/25 p-2.5">
                    <div className="text-[10px] text-[#9b8f7a]">Rec. Headroom Trim</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[#f3e5c7]">
                      {report.recommendedHeadroomDb > 0
                        ? `+${report.recommendedHeadroomDb}`
                        : report.recommendedHeadroomDb}{' '}
                      dB
                    </div>
                  </div>
                </div>

                <ul className="space-y-1 text-xs text-[#cbbda4]">
                  {report.notes.map((n, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#d4af65]" />
                      <span>{n}</span>
                    </li>
                  ))}
                </ul>

                <div className="max-h-56 overflow-auto rounded-lg border border-white/10">
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead className="sticky top-0 bg-[#121118] text-[#b4a78f]">
                      <tr>
                        <th className="px-2.5 py-1.5">Ch</th>
                        <th className="px-2.5 py-1.5">Dist</th>
                        <th className="px-2.5 py-1.5">Gain → Rec</th>
                        <th className="px-2.5 py-1.5">Delay → Rec</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-[#dfd3bc]">
                      {report.speakerAdjustments.map((item) => (
                        <tr key={item.id}>
                          <td className="px-2.5 py-1 font-semibold text-[#eed091]">{item.code}</td>
                          <td className="px-2.5 py-1">{item.distanceM.toFixed(2)} m</td>
                          <td className="px-2.5 py-1">
                            {item.currentGainDb.toFixed(1)} →{' '}
                            <span className="text-[#fae7b5]">
                              {item.recommendedGainDb > 0 ? `+${item.recommendedGainDb}` : item.recommendedGainDb} dB
                            </span>
                          </td>
                          <td className="px-2.5 py-1">
                            {item.currentDelayMs.toFixed(1)} →{' '}
                            <span className="text-[#7ec8f2]">{item.recommendedDelayMs.toFixed(1)} ms</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Built-in Live Verification Diagnostics */}
          <div className="glass-well rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="flex items-center gap-1.5 text-sm font-semibold text-[#f7e7c4]">
                  <Activity className="h-4 w-4 text-[#eed091]" /> Acoustic Engine Verification Suite
                </h4>
                <p className="mt-0.5 text-xs text-[#a59983]">
                  Runs live math checks across all 63 seats, 16 speakers, 343 m/s timing, silence gating, and speaker drag response.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRunDiagnostics}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#e6c88a]/40 bg-[#e6c88a]/12 px-3 py-1.5 text-xs font-medium text-[#f5dfb0] hover:bg-[#e6c88a]/22"
              >
                <ShieldCheck className="h-3.5 w-3.5" /> Run Self-Test
              </button>
            </div>

            {diagnostics && (
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {diagnostics.map((d) => (
                  <div
                    key={d.name}
                    className={`rounded-lg border p-2.5 text-xs ${
                      d.passed
                        ? 'border-[#6ec993]/35 bg-[#6ec993]/10 text-[#daf7e5]'
                        : 'border-[#e87a48]/45 bg-[#e87a48]/10 text-[#ffd5c0]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-medium">
                      {d.passed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#6ec993]" />
                      ) : (
                        <VolumeX className="h-3.5 w-3.5 text-[#e87a48]" />
                      )}
                      <span>{d.name}</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] opacity-85">{d.detail}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: COMPANION CHROME / EDGE MV3 EXTENSION */}
      {tab === 'extension' && (
        <div className="mt-4 glass-well rounded-xl p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-xl">
              <div className="flex items-center gap-2">
                <Headphones className="h-4 w-4 text-[#eed091]" />
                <h4 className="text-sm font-semibold text-[#f7e7c4]">
                  SONORA Tab Audio Bridge (Chrome &amp; Edge · Manifest V3)
                </h4>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#bfb39d]">
                Official-API companion extension for one-click YouTube Music tab audio capture using{' '}
                <code className="rounded bg-black/40 px-1 py-0.5 font-mono text-[10px] text-[#eed091]">
                  chrome.tabCapture
                </code>{' '}
                and a Manifest V3 offscreen document. Requires your explicit click, prevents duplicated tab audio &amp; feedback loops, and never bypasses DRM or downloads copyrighted streams.
              </p>
            </div>

            <a
              href="/api/extension/download"
              download="sonora-ytm-bridge-mv3.zip"
              className="gold-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
            >
              <Download className="h-4 w-4" /> Download Extension (.zip)
            </a>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {[
              {
                step: '01',
                title: 'Unzip Package',
                body: 'Extract sonora-ytm-bridge-mv3.zip into any local folder (contains manifest.json, background.js, offscreen & popup).',
              },
              {
                step: '02',
                title: 'Load Unpacked',
                body: 'Open chrome://extensions or edge://extensions, toggle Developer Mode on, and click “Load unpacked”.',
              },
              {
                step: '03',
                title: 'One-Click Capture',
                body: 'Open music.youtube.com, click the SONORA Bridge icon to activate capture, then switch to Sonora’s Captures tab.',
              },
            ].map((item) => (
              <div key={item.step} className="rounded-lg border border-white/10 bg-black/25 p-3">
                <div className="font-mono text-[10px] font-bold text-[#d4af65]">STEP {item.step}</div>
                <div className="mt-0.5 text-xs font-semibold text-[#f4e4c2]">{item.title}</div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#a89c86]">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
