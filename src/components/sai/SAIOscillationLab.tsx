import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Play,
  Radio,
  Square,
  Waves,
  Zap,
} from 'lucide-react';
import { ComputedSpeakerAcoustics, SpeakerId, VirtualSpeaker } from '../../types/sare';
import {
  OscillatorLabConfig,
  OscillatorWaveType,
  PhaseAlignmentSuggestion,
  SpeakerDetailedTelemetry,
} from '../../types/sai';
import { computeOscillatorPeriod, computePhaseAlignment } from '../../audio/saiOptimizer';

interface SAIOscillationLabProps {
  speakers: VirtualSpeaker[];
  acoustics: ComputedSpeakerAcoustics[];
  selectedSpeakerId: SpeakerId;
  onSelectSpeaker: (id: SpeakerId) => void;
  referenceSpeakerId: SpeakerId;
  onChangeReferenceSpeaker: (id: SpeakerId) => void;
  analysisFreqHz: number;
  onChangeAnalysisFreqHz: (hz: number) => void;
  oscillator: OscillatorLabConfig;
  onChangeOscillator: (next: OscillatorLabConfig) => void;
  onUpdateSpeaker: (id: SpeakerId, patch: Partial<VirtualSpeaker>) => void;
  onApplyPhaseAlignment: (suggestions: PhaseAlignmentSuggestion[]) => void;
  scopeCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  spectrumCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  selectedTelemetry: SpeakerDetailedTelemetry | null;
  correlationsSnapshot: Partial<Record<SpeakerId, number>>;
  pureAudioMode: boolean;
}

const WAVE_TYPES: Array<{ id: OscillatorWaveType; label: string }> = [
  { id: 'sine', label: 'Sine' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'square', label: 'Square' },
  { id: 'sawtooth', label: 'Saw' },
  { id: 'pink', label: 'Pink Noise' },
  { id: 'white', label: 'White Noise' },
  { id: 'sweep', label: 'Log Sweep' },
];

const QUICK_FREQS = [50, 80, 125, 250, 440, 1000, 2500, 5000, 10000];

export const SAIOscillationLab: React.FC<SAIOscillationLabProps> = ({
  speakers,
  acoustics,
  selectedSpeakerId,
  onSelectSpeaker,
  referenceSpeakerId,
  onChangeReferenceSpeaker,
  analysisFreqHz,
  onChangeAnalysisFreqHz,
  oscillator,
  onChangeOscillator,
  onUpdateSpeaker,
  onApplyPhaseAlignment,
  scopeCanvasRef,
  spectrumCanvasRef,
  selectedTelemetry,
  correlationsSnapshot,
  pureAudioMode,
}) => {
  const [showAlignTable, setShowAlignTable] = useState(false);

  const selectedSpeaker = useMemo(
    () => speakers.find((s) => s.id === selectedSpeakerId) ?? speakers[0],
    [speakers, selectedSpeakerId]
  );
  const selectedAcoustic = useMemo(
    () => acoustics.find((a) => a.id === selectedSpeakerId),
    [acoustics, selectedSpeakerId]
  );

  const analysisPeriod = useMemo(() => computeOscillatorPeriod(analysisFreqHz), [analysisFreqHz]);
  const oscPeriod = useMemo(() => computeOscillatorPeriod(oscillator.frequencyHz), [oscillator.frequencyHz]);

  const alignmentSuggestions = useMemo(
    () => computePhaseAlignment(speakers, acoustics, correlationsSnapshot),
    [speakers, acoustics, correlationsSnapshot]
  );

  const issueCount = useMemo(
    () =>
      alignmentSuggestions.filter(
        (s) => Math.abs(s.deltaDelayMs) >= 0.8 || s.recommendedPhaseInvert !== s.currentPhaseInvert
      ).length,
    [alignmentSuggestions]
  );

  const fmtPeriod = (ms: number) => {
    if (ms >= 10) return `${ms.toFixed(2)} ms`;
    if (ms >= 1) return `${ms.toFixed(3)} ms`;
    return `${(ms * 1000).toFixed(1)} µs`;
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left 7 cols: Real-Time Dual-Trace Oscilloscope + FFT Harmonic Spectrum */}
      <div className="xl:col-span-7 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-[#9F9A90] uppercase tracking-wider font-mono">Probe:</span>
            <select
              value={selectedSpeakerId}
              onChange={(e) => onSelectSpeaker(e.target.value as SpeakerId)}
              className="glass-chip px-2.5 py-1 rounded-lg text-[#F4F1EA] bg-[#141311] border border-white/10 font-mono text-[11px]"
            >
              {speakers.map((s, idx) => (
                <option key={s.id} value={s.id}>
                  #{idx + 1} {s.code} — {s.name}
                </option>
              ))}
            </select>
            <span className="text-[#9F9A90] uppercase tracking-wider font-mono ml-1">Ref:</span>
            <select
              value={referenceSpeakerId}
              onChange={(e) => onChangeReferenceSpeaker(e.target.value as SpeakerId)}
              className="glass-chip px-2 py-1 rounded-lg text-[#D9B36C] bg-[#141311] border border-white/10 font-mono text-[11px]"
            >
              {speakers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onUpdateSpeaker(selectedSpeaker.id, { phaseInvert: !selectedSpeaker.phaseInvert })
              }
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-colors ${
                selectedSpeaker.phaseInvert
                  ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                  : 'border-white/10 glass-chip text-[#D4CFC5] hover:text-[#F4F1EA]'
              }`}
            >
              Polarity: {selectedSpeaker.phaseInvert ? '−180° INV' : '+0° NORM'}
            </button>
            <button
              type="button"
              onClick={() => setShowAlignTable((v) => !v)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-mono border border-[#D9B36C]/35 bg-[#D9B36C]/10 text-[#F1D79E] hover:bg-[#D9B36C]/20 transition-colors"
            >
              Phase Align {issueCount > 0 ? `(${issueCount})` : '✓'}
            </button>
          </div>
        </div>

        {/* Live Canvases */}
        {pureAudioMode ? (
          <div className="rounded-xl glass-well p-6 text-center text-xs text-[#9F9A90] border border-white/5">
            Pure Audio Mode active — oscilloscope & FFT spectrum rendering suspended to eliminate GPU/CPU overhead.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl glass-well p-2.5 border border-white/10">
              <div className="flex items-center justify-between text-[10px] font-mono text-[#9F9A90] mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-[#F4F1EA]">
                  <Activity className="w-3 h-3 text-[#D9B36C]" />
                  Waveform ({selectedSpeaker.code} vs Input)
                </span>
                <span>Gold: Out · Slate: In</span>
              </div>
              <canvas
                ref={scopeCanvasRef}
                width={380}
                height={132}
                className="w-full h-[132px] rounded-lg bg-[#09090B]"
              />
            </div>
            <div className="rounded-xl glass-well p-2.5 border border-white/10">
              <div className="flex items-center justify-between text-[10px] font-mono text-[#9F9A90] mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-[#F4F1EA]">
                  <Waves className="w-3 h-3 text-[#D9B36C]" />
                  FFT Spectrum & Harmonics
                </span>
                <span>
                  H1/H2/H3:{' '}
                  {selectedTelemetry && selectedTelemetry.isAudible
                    ? `${Math.round(selectedTelemetry.harmonics[0] * 100)}/${Math.round(
                        selectedTelemetry.harmonics[1] * 100
                      )}/${Math.round(selectedTelemetry.harmonics[2] * 100)}%`
                    : '0/0/0%'}
                </span>
              </div>
              <canvas
                ref={spectrumCanvasRef}
                width={380}
                height={132}
                className="w-full h-[132px] rounded-lg bg-[#09090B]"
              />
            </div>
          </div>
        )}

        {/* Frequency Component Selector & Live Measured Readouts */}
        <div className="rounded-xl glass-well p-3 border border-white/10 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-[#D4CFC5] font-medium">
              Selected Component Phase Probe:{' '}
              <span className="font-mono text-[#F1D79E]">{analysisFreqHz} Hz</span>{' '}
              <span className="text-[#9F9A90] font-mono">(T = 1/f = {fmtPeriod(analysisPeriod.periodMs)})</span>
            </span>
            <span className="text-[10px] text-[#9F9A90]">
              Single-bin DFT probe — complex music spans many simultaneous frequencies &amp; phases.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_FREQS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => onChangeAnalysisFreqHz(f)}
                className={`px-2 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                  analysisFreqHz === f
                    ? 'border-[#D9B36C]/50 bg-[#D9B36C]/15 text-[#F1D79E]'
                    : 'border-white/10 text-[#9F9A90] hover:text-[#F4F1EA]'
                }`}
              >
                {f >= 1000 ? `${f / 1000}k` : `${f}`} Hz
              </button>
            ))}
            <input
              type="range"
              min={20}
              max={12000}
              step={10}
              value={analysisFreqHz}
              onChange={(e) => onChangeAnalysisFreqHz(Number(e.target.value))}
              className="flex-1 min-w-[110px] accent-[#D9B36C]"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px] font-mono pt-1">
            <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5">
              <div className="text-[9px] text-[#9F9A90] uppercase">Dominant Peak</div>
              <div className="text-[#F4F1EA]">
                {selectedTelemetry?.dominantFreqHz ? `${selectedTelemetry.dominantFreqHz} Hz` : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5">
              <div className="text-[9px] text-[#9F9A90] uppercase">RMS / Peak</div>
              <div className="text-[#F4F1EA]">
                {selectedTelemetry ? `${selectedTelemetry.rmsDb.toFixed(1)} / ${selectedTelemetry.peakDb.toFixed(1)}` : '-80 / -80'}
              </div>
            </div>
            <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5">
              <div className="text-[9px] text-[#9F9A90] uppercase">Phase vs {referenceSpeakerId}</div>
              <div className="text-[#F1D79E]">
                {selectedTelemetry ? `${selectedTelemetry.phaseAngleDeg >= 0 ? '+' : ''}${selectedTelemetry.phaseAngleDeg}°` : '0°'}
              </div>
            </div>
            <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5">
              <div className="text-[9px] text-[#9F9A90] uppercase">Correlation</div>
              <div
                className={
                  (selectedTelemetry?.phaseCorrelation ?? 0) < -0.25
                    ? 'text-rose-300'
                    : 'text-emerald-300'
                }
              >
                {selectedTelemetry ? selectedTelemetry.phaseCorrelation.toFixed(2) : '0.00'}
              </div>
            </div>
            <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5">
              <div className="text-[9px] text-[#9F9A90] uppercase">Prop. Delay</div>
              <div className="text-[#F4F1EA]">
                {selectedAcoustic ? `${selectedAcoustic.totalDelayMs.toFixed(1)} ms` : '0.0 ms'}
              </div>
            </div>
            <div className="rounded-lg bg-black/30 px-2.5 py-1.5 border border-white/5">
              <div className="text-[9px] text-[#9F9A90] uppercase">Cycle T = 1/f</div>
              <div className="text-[#F4F1EA]">{fmtPeriod(analysisPeriod.periodMs)}</div>
            </div>
          </div>
        </div>

        {/* Phase Alignment Optimizer Table */}
        {showAlignTable && (
          <div className="rounded-xl glass-well p-3 border border-[#D9B36C]/25 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-medium text-[#F1D79E] inline-flex items-center gap-1.5">
                {issueCount > 0 ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                )}
                Time &amp; Phase Alignment Optimizer (respects locked/disabled speakers)
              </div>
              <button
                type="button"
                onClick={() => onApplyPhaseAlignment(alignmentSuggestions)}
                className="gold-btn px-3 py-1 rounded-lg text-[11px] font-semibold"
              >
                Apply Alignment
              </button>
            </div>
            <div className="max-h-44 overflow-y-auto text-[11px] font-mono">
              <table className="w-full text-left border-collapse">
                <thead className="text-[10px] text-[#9F9A90] border-b border-white/10">
                  <tr>
                    <th className="py-1 pr-2">Spk</th>
                    <th className="py-1 pr-2">Cur Delay</th>
                    <th className="py-1 pr-2">Rec Delay</th>
                    <th className="py-1 pr-2">Polarity</th>
                    <th className="py-1 pr-2">Corr</th>
                    <th className="py-1">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {alignmentSuggestions.map((s) => (
                    <tr key={s.id} className="text-[#D4CFC5]">
                      <td className="py-1 pr-2 text-[#F4F1EA] font-semibold">{s.code}</td>
                      <td className="py-1 pr-2">{s.currentDelayMs.toFixed(1)} ms</td>
                      <td className="py-1 pr-2 text-[#F1D79E]">{s.recommendedDelayMs.toFixed(1)} ms</td>
                      <td className="py-1 pr-2">
                        {s.recommendedPhaseInvert !== s.currentPhaseInvert ? (
                          <span className="text-amber-300">Flip to {s.recommendedPhaseInvert ? '−' : '+'}</span>
                        ) : (
                          <span>{s.currentPhaseInvert ? '−' : '+'}</span>
                        )}
                      </td>
                      <td className={`py-1 pr-2 ${s.correlation < -0.25 ? 'text-rose-300' : 'text-emerald-300'}`}>
                        {s.correlation.toFixed(2)}
                      </td>
                      <td className="py-1 font-sans text-[10.5px] text-[#9F9A90]">{s.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Right 5 cols: Independent Muted-by-Default Test Signal Oscillator Generator */}
      <div className="xl:col-span-5 rounded-xl glass-well p-3.5 border border-white/10 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-[#F4F1EA] inline-flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5 text-[#D9B36C]" />
              Test Signal Oscillator Generator
            </div>
            <p className="text-[10.5px] text-[#9F9A90]">
              Muted by default · Conservative ceiling (−6 dBFS max) · Smooth 25 ms gain ramps
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChangeOscillator({ ...oscillator, enabled: !oscillator.enabled })}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition-all ${
              oscillator.enabled
                ? 'bg-rose-500/20 border-rose-400/50 text-rose-200 hover:bg-rose-500/30'
                : 'bg-[#D9B36C]/15 border-[#D9B36C]/40 text-[#F1D79E] hover:bg-[#D9B36C]/25'
            }`}
          >
            {oscillator.enabled ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            {oscillator.enabled ? 'Mute Tone' : 'Generate'}
          </button>
        </div>

        {/* Waveform Selector */}
        <div className="flex flex-wrap gap-1.5">
          {WAVE_TYPES.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => onChangeOscillator({ ...oscillator, waveType: w.id })}
              className={`px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${
                oscillator.waveType === w.id
                  ? 'border-[#D9B36C]/50 bg-[#D9B36C]/15 text-[#F1D79E]'
                  : 'border-white/10 text-[#9F9A90] hover:text-[#F4F1EA]'
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>

        {/* Frequency / Sweep Controls */}
        {oscillator.waveType === 'sweep' ? (
          <div className="grid grid-cols-3 gap-2 text-[11px]">
            <label className="flex flex-col gap-1">
              <span className="text-[#9F9A90] font-mono text-[10px]">Start Hz</span>
              <input
                type="number"
                min={20}
                max={10000}
                value={oscillator.sweepStartHz}
                onChange={(e) =>
                  onChangeOscillator({ ...oscillator, sweepStartHz: Math.max(20, Number(e.target.value) || 20) })
                }
                className="px-2 py-1 rounded bg-black/40 border border-white/10 font-mono text-[#F4F1EA]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[#9F9A90] font-mono text-[10px]">End Hz</span>
              <input
                type="number"
                min={40}
                max={20000}
                value={oscillator.sweepEndHz}
                onChange={(e) =>
                  onChangeOscillator({ ...oscillator, sweepEndHz: Math.min(20000, Number(e.target.value) || 12000) })
                }
                className="px-2 py-1 rounded bg-black/40 border border-white/10 font-mono text-[#F4F1EA]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[#9F9A90] font-mono text-[10px]">Duration (s)</span>
              <input
                type="number"
                min={1}
                max={30}
                value={oscillator.sweepDurationSec}
                onChange={(e) =>
                  onChangeOscillator({
                    ...oscillator,
                    sweepDurationSec: Math.max(1, Math.min(30, Number(e.target.value) || 8)),
                  })
                }
                className="px-2 py-1 rounded bg-black/40 border border-white/10 font-mono text-[#F4F1EA]"
              />
            </label>
          </div>
        ) : oscillator.waveType === 'pink' || oscillator.waveType === 'white' ? (
          <div className="rounded-lg bg-black/30 px-3 py-2 text-[11px] text-[#9F9A90] border border-white/5">
            {oscillator.waveType === 'pink'
              ? 'Pink noise (−3 dB/octave) — equal energy per octave for speaker loudness & room calibration.'
              : 'White noise (flat power density) — broadband impulse & high-frequency absorption test.'}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className="text-[#D4CFC5]">
                f = <span className="text-[#F1D79E]">{oscillator.frequencyHz} Hz</span>
              </span>
              <span className="text-[#9F9A90]">
                T = 1/f = <span className="text-[#F4F1EA]">{fmtPeriod(oscPeriod.periodMs)}</span> (
                {oscPeriod.periodSec.toFixed(6)} s)
              </span>
            </div>
            <input
              type="range"
              min={20}
              max={16000}
              step={1}
              value={oscillator.frequencyHz}
              onChange={(e) => onChangeOscillator({ ...oscillator, frequencyHz: Number(e.target.value) })}
              className="w-full accent-[#D9B36C]"
            />
          </div>
        )}

        {/* Output Level (Conservative Cap -6 dBFS) */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[11px] font-mono">
            <span className="text-[#9F9A90]">Test Signal Level</span>
            <span className="text-[#F4F1EA]">{oscillator.gainDb.toFixed(0)} dBFS</span>
          </div>
          <input
            type="range"
            min={-48}
            max={-6}
            step={1}
            value={oscillator.gainDb}
            onChange={(e) => onChangeOscillator({ ...oscillator, gainDb: Number(e.target.value) })}
            className="w-full accent-[#D9B36C]"
          />
        </div>

        {/* Target Speaker & Mix With Music */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
          <label className="flex flex-col gap-1">
            <span className="text-[#9F9A90] text-[10px] font-mono uppercase">Target Speaker</span>
            <select
              value={oscillator.targetSpeaker}
              onChange={(e) =>
                onChangeOscillator({ ...oscillator, targetSpeaker: e.target.value as 'all' | SpeakerId })
              }
              className="px-2 py-1.5 rounded-lg bg-[#141311] border border-white/10 text-[#F4F1EA] font-mono text-[11px]"
            >
              <option value="all">All Active Speakers (16)</option>
              {speakers.map((s, idx) => (
                <option key={s.id} value={s.id}>
                  #{idx + 1} {s.code} — {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-col justify-end">
            <button
              type="button"
              onClick={() => onChangeOscillator({ ...oscillator, mixWithMusic: !oscillator.mixWithMusic })}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] border text-left transition-colors inline-flex items-center gap-1.5 ${
                oscillator.mixWithMusic
                  ? 'border-amber-400/40 bg-amber-500/10 text-amber-200'
                  : 'border-white/10 bg-black/30 text-[#D4CFC5]'
              }`}
            >
              <Zap className="w-3 h-3 shrink-0" />
              {oscillator.mixWithMusic ? 'Mixed With Music' : 'Isolated (Ducks Music)'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
