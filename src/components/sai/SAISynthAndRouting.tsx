import React from 'react';
import {
  Lock,
  RotateCcw,
  Sparkles,
  Unlock,
  Volume2,
  Wand2,
} from 'lucide-react';
import { SpeakerGroup, SpeakerId, VirtualSpeaker } from '../../types/sare';
import {
  ControlMode,
  RoutingMatrixState,
  SIGNAL_BUS_LIST,
  SignalBusId,
  SynthModuleConfig,
  SynthModuleId,
} from '../../types/sai';

const GROUPS: Array<{ id: SpeakerGroup; label: string }> = [
  { id: 'front', label: 'Front' },
  { id: 'side', label: 'Side' },
  { id: 'rear', label: 'Rear' },
  { id: 'overhead', label: 'Height' },
  { id: 'lfe', label: 'LFE' },
];

const CONTROL_MODES: Array<{ id: ControlMode; label: string }> = [
  { id: 'manual', label: 'Manual' },
  { id: 'ai-assisted', label: 'Assisted' },
  { id: 'ai-auto', label: 'AI Auto' },
];

interface SAISynthRackProps {
  modules: SynthModuleConfig[];
  onUpdateModule: (id: SynthModuleId, patch: Partial<SynthModuleConfig>) => void;
  meterBarRefs: React.MutableRefObject<Partial<Record<SynthModuleId, HTMLDivElement | null>>>;
}

export const SAISynthRack: React.FC<SAISynthRackProps> = ({
  modules,
  onUpdateModule,
  meterBarRefs,
}) => {
  const enhancementMods = modules.filter((m) => m.category === 'enhancement');
  const creativeMods = modules.filter((m) => m.category === 'creative');

  const renderCard = (mod: SynthModuleConfig) => {
    const isCreative = mod.category === 'creative';
    return (
      <div
        key={mod.id}
        className={`rounded-xl p-3 border transition-all flex flex-col gap-2.5 ${
          mod.enabled
            ? isCreative
              ? 'bg-amber-500/[0.06] border-amber-400/35'
              : 'bg-[#D9B36C]/[0.06] border-[#D9B36C]/35'
            : 'glass-well border-white/10 opacity-85'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onUpdateModule(mod.id, { enabled: !mod.enabled })}
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border transition-colors ${
                  mod.enabled
                    ? 'bg-[#D9B36C] text-[#11100E] border-[#F1D79E]'
                    : 'bg-black/40 text-[#9F9A90] border-white/15 hover:text-[#F4F1EA]'
                }`}
              >
                {mod.enabled ? 'ON' : 'OFF'}
              </button>
              <span className="text-xs font-semibold text-[#F4F1EA] truncate">{mod.name}</span>
            </div>
            <p className="text-[10.5px] text-[#9F9A90] mt-1 leading-snug">{mod.description}</p>
          </div>
          <button
            type="button"
            title={mod.locked ? 'Unlock parameter' : 'Lock parameter'}
            onClick={() => onUpdateModule(mod.id, { locked: !mod.locked })}
            className={`p-1.5 rounded-lg border shrink-0 transition-colors ${
              mod.locked
                ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                : 'border-white/10 text-[#9F9A90] hover:text-[#F4F1EA]'
            }`}
          >
            {mod.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
          </button>
        </div>

        {/* Real-time output meter (mutated directly by single rAF scheduler!) */}
        <div className="h-1.5 w-full rounded-full bg-black/50 overflow-hidden border border-white/5">
          <div
            ref={(el) => {
              meterBarRefs.current[mod.id] = el;
            }}
            style={{ width: '0%' }}
            className="h-full bg-gradient-to-r from-[#B89049] via-[#D9B36C] to-[#F7E3B5] transition-[width] duration-75"
          />
        </div>

        {/* Sliders */}
        <div className="grid grid-cols-3 gap-2 text-[10px] font-mono">
          <label className="flex flex-col gap-0.5">
            <span className="text-[#9F9A90] flex justify-between">
              <span>Int</span>
              <span className="text-[#F4F1EA]">{mod.intensity}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              value={mod.intensity}
              disabled={mod.locked}
              onChange={(e) => onUpdateModule(mod.id, { intensity: Number(e.target.value) })}
              className="accent-[#D9B36C] disabled:opacity-40"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[#9F9A90] flex justify-between">
              <span>Mix</span>
              <span className="text-[#F4F1EA]">{mod.dryWet}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              value={mod.dryWet}
              disabled={mod.locked}
              onChange={(e) => onUpdateModule(mod.id, { dryWet: Number(e.target.value) })}
              className="accent-[#D9B36C] disabled:opacity-40"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[#9F9A90] flex justify-between">
              <span>Out</span>
              <span className="text-[#F4F1EA]">
                {mod.outputGainDb >= 0 ? '+' : ''}
                {mod.outputGainDb}dB
              </span>
            </span>
            <input
              type="range"
              min={-12}
              max={isCreative ? -6 : 6}
              step={0.5}
              value={mod.outputGainDb}
              disabled={mod.locked}
              onChange={(e) => onUpdateModule(mod.id, { outputGainDb: Number(e.target.value) })}
              className="accent-[#D9B36C] disabled:opacity-40"
            />
          </label>
        </div>

        {/* Frequency range & optional creative base pitch */}
        <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[#9F9A90]">
          <span>Band:</span>
          <input
            type="number"
            min={20}
            max={12000}
            value={mod.freqMinHz}
            disabled={mod.locked}
            onChange={(e) =>
              onUpdateModule(mod.id, { freqMinHz: Math.max(20, Number(e.target.value) || 20) })
            }
            className="w-16 px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-[#F4F1EA]"
          />
          <span>–</span>
          <input
            type="number"
            min={60}
            max={19500}
            value={mod.freqMaxHz}
            disabled={mod.locked}
            onChange={(e) =>
              onUpdateModule(mod.id, { freqMaxHz: Math.min(19500, Number(e.target.value) || 4000) })
            }
            className="w-16 px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-[#F4F1EA]"
          />
          <span>Hz</span>
          {isCreative && (
            <label className="ml-auto inline-flex items-center gap-1">
              <span>Pitch</span>
              <input
                type="number"
                min={40}
                max={1800}
                value={Math.round(mod.baseFreqHz ?? 110)}
                onChange={(e) =>
                  onUpdateModule(mod.id, {
                    baseFreqHz: Math.max(40, Math.min(1800, Number(e.target.value) || 110)),
                  })
                }
                className="w-14 px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-[#F1D79E]"
              />
            </label>
          )}
        </div>

        {/* Speaker Routing Groups & AI Control Mode */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/5">
          <div className="flex flex-wrap gap-1">
            {GROUPS.map((g) => {
              const active = mod.routeGroups.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    const next = active
                      ? mod.routeGroups.filter((x) => x !== g.id)
                      : [...mod.routeGroups, g.id];
                    onUpdateModule(mod.id, { routeGroups: next });
                  }}
                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono border ${
                    active
                      ? 'border-[#D9B36C]/40 bg-[#D9B36C]/15 text-[#F1D79E]'
                      : 'border-white/10 text-[#9F9A90]'
                  }`}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
          {!isCreative ? (
            <div className="flex items-center gap-0.5 bg-black/40 p-0.5 rounded-md border border-white/10">
              {CONTROL_MODES.map((cm) => (
                <button
                  key={cm.id}
                  type="button"
                  onClick={() => onUpdateModule(mod.id, { controlMode: cm.id })}
                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono transition-colors ${
                    mod.controlMode === cm.id
                      ? 'bg-[#D9B36C]/25 text-[#F1D79E]'
                      : 'text-[#9F9A90] hover:text-[#F4F1EA]'
                  }`}
                >
                  {cm.label}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-[9.5px] font-mono text-amber-300/80">Manual Only</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {enhancementMods.map(renderCard)}
      </div>
      <div className="pt-2 border-t border-white/10">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="text-xs font-medium text-[#D4CFC5] inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            Optional Creative Synthesizers (Disabled by default — never auto-added to music)
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {creativeMods.map(renderCard)}
        </div>
      </div>
    </div>
  );
};

interface SAIRoutingMatrixProps {
  speakers: VirtualSpeaker[];
  matrix: RoutingMatrixState;
  locked: boolean;
  onToggleLock: () => void;
  onChangeCell: (speakerId: SpeakerId, busId: SignalBusId, nextVal: number) => void;
  onAutoRoute: () => void;
  onResetMatrix: () => void;
}

export const SAIRoutingMatrix: React.FC<SAIRoutingMatrixProps> = ({
  speakers,
  matrix,
  locked,
  onToggleLock,
  onChangeCell,
  onAutoRoute,
  onResetMatrix,
}) => {
  const cycleWeight = (current: number) => {
    if (current <= 0.01) return 0.5;
    if (current < 0.85) return 1.0;
    return 0;
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-[#9F9A90]">
          Click any cell to cycle send level (<span className="font-mono text-[#F4F1EA]">Off → 50% → 100%</span>).
          Derived buses (<span className="font-mono">CTR, AMB, SUR, HGT, LFE, HRM, RFL</span>) are{' '}
          <strong className="text-[#D4CFC5] font-medium">estimated stereo upmix signals</strong>, not isolated original stems.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleLock}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border inline-flex items-center gap-1 ${
              locked
                ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                : 'border-white/10 glass-chip text-[#D4CFC5]'
            }`}
          >
            {locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            {locked ? 'Locked' : 'Unlocked'}
          </button>
          <button
            type="button"
            onClick={onAutoRoute}
            disabled={locked}
            className="gold-btn px-3 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <Wand2 className="w-3 h-3" />
            AI Auto Routing
          </button>
          <button
            type="button"
            onClick={onResetMatrix}
            disabled={locked}
            className="glass-chip px-2.5 py-1 rounded-lg text-[11px] text-[#D4CFC5] border border-white/10 hover:text-[#F4F1EA] inline-flex items-center gap-1 disabled:opacity-40"
          >
            <RotateCcw className="w-3 h-3" />
            Default
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl glass-well border border-white/10">
        <table className="w-full text-[10.5px] font-mono border-collapse min-w-[740px]">
          <thead>
            <tr className="border-b border-white/10 text-[#9F9A90] bg-black/30">
              <th className="py-2 px-3 text-left font-medium">Speaker</th>
              {SIGNAL_BUS_LIST.map((bus) => (
                <th key={bus.id} className="py-2 px-2 text-center font-medium" title={bus.description}>
                  <div className="text-[#F4F1EA]">{bus.shortLabel}</div>
                  <div className="text-[8.5px] text-[#9F9A90] font-sans">
                    {bus.isDerivedUpmix ? 'upmix' : 'direct'}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {speakers.map((spk, idx) => {
              const row = matrix[spk.id] ?? {};
              const inactive = !spk.power || spk.mute;
              return (
                <tr
                  key={spk.id}
                  className={inactive ? 'opacity-40 bg-black/20' : 'hover:bg-white/[0.02]'}
                >
                  <td className="py-1.5 px-3 whitespace-nowrap">
                    <span className="text-[#9F9A90] mr-1.5">#{String(idx + 1).padStart(2, '0')}</span>
                    <span className="text-[#F4F1EA] font-semibold">{spk.code}</span>
                    <span className="text-[#9F9A90] font-sans text-[10px] ml-2 hidden sm:inline">
                      {spk.name}
                    </span>
                    {inactive && (
                      <span className="ml-1.5 text-[9px] text-rose-300 uppercase">
                        {!spk.power ? 'off' : 'mute'}
                      </span>
                    )}
                  </td>
                  {SIGNAL_BUS_LIST.map((bus) => {
                    const val = row[bus.id] ?? 0;
                    const active = val > 0.01;
                    return (
                      <td key={bus.id} className="py-1 px-1 text-center">
                        <button
                          type="button"
                          disabled={locked || !spk.power}
                          onClick={() => onChangeCell(spk.id, bus.id, cycleWeight(val))}
                          title={`${spk.code} ← ${bus.label}: ${Math.round(val * 100)}%`}
                          className={`w-12 h-6 rounded text-[10px] border transition-all disabled:cursor-not-allowed ${
                            active
                              ? val >= 0.8
                                ? 'bg-[#D9B36C]/30 border-[#D9B36C]/60 text-[#F7E3B5] font-semibold'
                                : 'bg-[#D9B36C]/14 border-[#D9B36C]/30 text-[#E5C98E]'
                              : 'bg-black/30 border-white/5 text-[#6F6A62] hover:border-white/20'
                          }`}
                        >
                          {active ? `${Math.round(val * 100)}%` : '·'}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-2 text-[10px] text-[#9F9A90]">
        <Volume2 className="w-3 h-3 text-[#D9B36C]" />
        Multi-bus sums are automatically normalized above 135% per speaker to prevent clipping and preserve phase headroom.
      </div>
    </div>
  );
};
