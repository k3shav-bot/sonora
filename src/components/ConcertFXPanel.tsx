import { useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import { DelayDivision, DSPParams, InputMode } from '../types/audio';
import { REVERB_ENVIRONMENTS } from '../audio/impulseResponse';
import { StudioFader } from './StudioFader';
import { StageAtmosphereRack } from './StageAtmosphereRack';

interface ConcertFXPanelProps {
  params: DSPParams;
  inputMode: InputMode;
  onUpdateParam: <K extends keyof DSPParams>(key: K, value: DSPParams[K]) => void;
  onBatchUpdate?: (patch: Partial<DSPParams>) => void;
  onToggleConcertMode: (enabled: boolean) => void;
}

const DIVISIONS: Array<{ id: DelayDivision; label: string; mult: number }> = [
  { id: '1/8', label: '1/8', mult: 0.5 },
  { id: '3/8', label: '3/8 Dot', mult: 0.75 },
  { id: '1/4', label: '1/4', mult: 1.0 },
  { id: '1/2', label: '1/2', mult: 2.0 },
];

export function ConcertFXPanel({
  params,
  inputMode,
  onUpdateParam,
  onBatchUpdate,
  onToggleConcertMode,
}: ConcertFXPanelProps) {
  const tapTimesRef = useRef<number[]>([]);

  const handleTapTempo = () => {
    const now = performance.now();
    const taps = tapTimesRef.current.filter((t) => now - t < 2400);
    taps.push(now);
    if (taps.length > 6) taps.shift();
    tapTimesRef.current = taps;
    if (taps.length >= 2) {
      let sum = 0;
      for (let i = 1; i < taps.length; i++) sum += taps[i] - taps[i - 1];
      const avgMs = sum / (taps.length - 1);
      const bpm = Math.round(Math.max(60, Math.min(180, 60000 / avgMs)));
      onUpdateParam('echoBpm', bpm);
    }
  };

  const activeDiv = DIVISIONS.find((d) => d.id === params.echoDivision) || DIVISIONS[2];
  const delayMs = Math.round((60000 / params.echoBpm) * activeDiv.mult);
  const semitones = 12 * Math.log2(Math.max(0.5, params.tempoRate));
  const isLiveSource = inputMode === 'live' || inputMode === 'stream';

  const applyBatch = (patch: Partial<DSPParams>) => {
    if (onBatchUpdate) {
      onBatchUpdate(patch);
    } else {
      (Object.keys(patch) as Array<keyof DSPParams>).forEach((k) => {
        const val = patch[k];
        if (val !== undefined) onUpdateParam(k, val as DSPParams[typeof k]);
      });
    }
  };

  return (
    <section className="rounded-2xl theater-panel flex flex-col overflow-hidden">
      {/* Top Macro Banner: Master Concert Mode */}
      <div className="px-4 sm:px-6 py-4 border-b glass-strip flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-[15px] sm:text-[16px] font-semibold text-[#F4F1EA] tracking-wide">
            Live Concert & Theater FX Rack
          </h1>
          <p className="text-[12px] text-[#A49F95] mt-0.5">
            Engages 7.1 HRTF spatial widening, Grand Hall reverb, LFE sub-bass punch, and cinema loudness in one switch.
          </p>
        </div>

        <button
          type="button"
          aria-pressed={params.concertMode}
          onClick={() => onToggleConcertMode(!params.concertMode)}
          className={`w-full sm:w-auto px-5 py-2.5 rounded-xl text-[13px] font-semibold transition-all whitespace-nowrap shrink-0 ${
            params.concertMode
              ? 'gold-btn'
              : 'glass-chip border-[#D9B36C]/35 text-[#F1D79E]'
          }`}
        >
          {params.concertMode ? 'Concert Mode: On' : 'Engage Concert Mode'}
        </button>
      </div>

      {/* Rotary Stage & Atmosphere FX Rack */}
      <StageAtmosphereRack
        params={params}
        onUpdateParam={onUpdateParam}
        onBatchUpdate={applyBatch}
      />

      {/* 3-Column FX Rack */}
      <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-[#D9B36C]/12">
        {/* Column 1: Synthetic IR Convolver Reverb */}
        <div className="p-4 sm:p-6 flex flex-col gap-5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[14px] font-semibold text-[#ECEEF2]">01. Acoustic Environments</h2>
            <span className="font-mono text-[11px] text-[#8FA5BE] tabular-nums">
              {params.reverbEnv === 'dry' ? 'Bypassed' : `${params.reverbMix}% wet`}
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            {REVERB_ENVIRONMENTS.map((env) => {
              const selected = params.reverbEnv === env.id;
              return (
                <button
                  key={env.id}
                  type="button"
                  onClick={() => {
                    onUpdateParam('reverbEnv', env.id);
                    if (env.id !== 'dry' && params.reverbMix === 0) {
                      onUpdateParam('reverbMix', env.id === 'stadium' ? 32 : env.id === 'cathedral' ? 36 : 24);
                    } else if (env.id === 'dry') {
                      onUpdateParam('reverbMix', 0);
                    }
                  }}
                  className={`px-3 py-2.5 rounded border text-left transition-colors flex items-start justify-between gap-3 ${
                    selected
                      ? 'bg-[#1F232C] border-[#E5A93B]/60 text-[#ECEEF2]'
                      : 'bg-[#0E1014] border-[#222630] text-[#9299A6] hover:text-[#ECEEF2]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className={`text-[12px] font-semibold ${selected ? 'text-[#E5A93B]' : 'text-[#ECEEF2]'}`}>
                      {env.name}
                    </div>
                    <div className="text-[11px] text-[#7A8291] leading-snug mt-0.5">{env.note}</div>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-[#88909E] shrink-0">
                    {env.decay}
                  </span>
                </button>
              );
            })}
          </div>

          <StudioFader
            label="Concert ambience mix (wet/dry)"
            value={params.reverbMix}
            min={0}
            max={100}
            unit="%"
            defaultValue={0}
            disabled={params.reverbEnv === 'dry'}
            hint="Procedural stereo impulse response via ConvolverNode"
            onChange={(v) => onUpdateParam('reverbMix', v)}
          />
        </div>

        {/* Column 2: Sub-Bass Punch, Vocal Isolator & Tempo/Pitch */}
        <div className="p-6 flex flex-col gap-6">
          <div>
            <h2 className="text-[14px] font-semibold text-[#ECEEF2]">02. DJ Tone & Deck Pitch</h2>
            <p className="text-[12px] text-[#9299A6] mt-0.5">
              Club-tuned punch, Mid-Side vocal isolation, and turntable speed shift.
            </p>
          </div>

          <StudioFader
            label="Sub-bass punch synthesizer"
            value={params.subBassPunch}
            min={0}
            max={100}
            unit="%"
            defaultValue={0}
            hint="Adds resonant 48–64 Hz chest impact & sub-shelf weight"
            onChange={(v) => onUpdateParam('subBassPunch', v)}
          />

          <div className="flex flex-col gap-2 pt-2 border-t border-[#1D2027]">
            <StudioFader
              label="Vocal enhancer / isolator"
              value={params.vocalEnhance}
              min={-100}
              max={100}
              defaultValue={0}
              accentColor="#48B884"
              formatValue={(v) =>
                v === 0 ? 'Neutral' : v > 0 ? `+${v}% Isolate` : `${v}% Dip`
              }
              hint="Negative cuts center vocals (karaoke); positive spotlights vocal clarity"
              onChange={(v) => onUpdateParam('vocalEnhance', v)}
            />
            <div className="grid grid-cols-3 gap-1 pt-1">
              {[
                { label: 'Vocal Dip', val: -75 },
                { label: 'Neutral', val: 0 },
                { label: 'Spotlight', val: 65 },
              ].map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  onClick={() => onUpdateParam('vocalEnhance', btn.val)}
                  className="py-1 rounded bg-[#0E1014] hover:bg-[#1E222A] border border-[#222630] text-[11px] text-[#B0B7C3] hover:text-[#ECEEF2] transition-colors"
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2 pt-2 border-t border-[#1D2027]">
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-[#88909E] font-mono tabular-nums">
                Pitch: {semitones >= 0 ? `+${semitones.toFixed(1)}` : semitones.toFixed(1)} st
              </span>
              <button
                type="button"
                disabled={isLiveSource || params.tempoRate === 1}
                onClick={() => onUpdateParam('tempoRate', 1.0)}
                className="inline-flex items-center gap-1 text-[11px] text-[#9299A6] hover:text-[#ECEEF2] disabled:opacity-40 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                Reset 1.00x
              </button>
            </div>
            <StudioFader
              label="Tempo / pitch shift"
              value={params.tempoRate}
              min={0.5}
              max={1.5}
              step={0.01}
              defaultValue={1.0}
              disabled={isLiveSource}
              formatValue={(v) => `${v.toFixed(2)}x`}
              hint={
                isLiveSource
                  ? 'Tempo shift is available for Demo Track and loaded Audio Files.'
                  : 'Classic vinyl speed/pitch control (0.50x slowed – 1.50x nightcore)'
              }
              onChange={(v) => onUpdateParam('tempoRate', v)}
            />
          </div>
        </div>

        {/* Column 3: Beat-Synced Dub Echo / Delay */}
        <div className="p-6 flex flex-col gap-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#ECEEF2]">03. Beat-Synced Echo</h2>
              <p className="text-[11px] text-[#7A8291] font-mono tabular-nums mt-0.5">
                Delay time: {delayMs} ms
              </p>
            </div>
            <button
              type="button"
              aria-pressed={params.echoEnabled}
              onClick={() => onUpdateParam('echoEnabled', !params.echoEnabled)}
              className={`px-3 py-1.5 rounded text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                params.echoEnabled
                  ? 'bg-[#E5A93B] text-[#0C0D0F]'
                  : 'bg-[#1F232C] border border-[#323846] text-[#B0B7C3] hover:text-[#ECEEF2]'
              }`}
            >
              {params.echoEnabled ? 'Echo: On' : 'Enable Echo'}
            </button>
          </div>

          <div className="flex items-end gap-3">
            <div className="flex-1">
              <StudioFader
                label="Track BPM"
                value={params.echoBpm}
                min={60}
                max={180}
                step={1}
                unit=" BPM"
                defaultValue={110}
                onChange={(v) => onUpdateParam('echoBpm', v)}
              />
            </div>
            <button
              type="button"
              onClick={handleTapTempo}
              className="mb-1 px-3 py-1.5 rounded bg-[#1F232C] hover:bg-[#2A2F3B] border border-[#323846] text-[11px] font-semibold text-[#ECEEF2] active:scale-95 transition-all whitespace-nowrap shrink-0"
            >
              Tap BPM
            </button>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-[#C5CBD6]">Beat division</span>
            <div className="grid grid-cols-4 gap-1 p-0.5 rounded bg-[#0E1014] border border-[#222630]">
              {DIVISIONS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onUpdateParam('echoDivision', d.id)}
                  className={`py-1.5 rounded text-[11px] font-mono transition-colors ${
                    params.echoDivision === d.id
                      ? 'bg-[#222631] text-[#E5A93B] font-medium'
                      : 'text-[#88909E] hover:text-[#ECEEF2]'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <StudioFader
            label="Echo feedback (repeats)"
            value={params.echoFeedback}
            min={0}
            max={78}
            unit="%"
            defaultValue={36}
            disabled={!params.echoEnabled}
            hint="Filtered through a warm 3.6 kHz dub low-pass feedback loop"
            onChange={(v) => onUpdateParam('echoFeedback', v)}
          />

          <StudioFader
            label="Echo wet mix"
            value={params.echoMix}
            min={0}
            max={80}
            unit="%"
            defaultValue={22}
            disabled={!params.echoEnabled}
            onChange={(v) => onUpdateParam('echoMix', v)}
          />
        </div>
      </div>
    </section>
  );
}
