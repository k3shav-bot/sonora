import React, { useRef, useState } from 'react';
import {
  Check,
  Dna,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
  Volume2,
} from 'lucide-react';
import { DSPParams } from '../../types/audio';
import { SAREState } from '../../types/sare';
import {
  createDefaultSoundDNA,
  RatedSAIConfig,
  SoundDNAProfile,
} from '../../types/sai';

interface DNAFieldDef {
  key: keyof Omit<SoundDNAProfile, 'comparisonsCompleted' | 'updatedAt'>;
  label: string;
  lowLabel: string;
  highLabel: string;
  /** Loudness-matched A (lean/subtle) vs B (rich/enhanced) preview patches */
  applyVariant: (
    variant: 'A' | 'B',
    baseSare: SAREState,
    baseDsp: DSPParams
  ) => { sare: SAREState; dsp: DSPParams };
}

const DNA_FIELDS: readonly DNAFieldDef[] = [
  {
    key: 'bassDepth',
    label: 'Bass Depth',
    lowLabel: 'Tight / Neutral',
    highLabel: 'Deep Sub-Bass',
    applyVariant: (v, s, d) => ({
      sare: {
        ...s,
        bassSubGainDb: v === 'A' ? -1.0 : 3.5,
        masterTrimDb: v === 'A' ? s.masterTrimDb : Math.max(-9, s.masterTrimDb - 0.8),
      },
      dsp: d,
    }),
  },
  {
    key: 'bassPunch',
    label: 'Bass Punch',
    lowLabel: 'Smooth',
    highLabel: 'Impactful Kick',
    applyVariant: (v, s, d) => ({
      sare: {
        ...s,
        bassImpactGainDb: v === 'A' ? -0.5 : 3.2,
        bassPunchGainDb: v === 'A' ? -0.5 : 1.8,
        masterTrimDb: v === 'A' ? s.masterTrimDb : Math.max(-9, s.masterTrimDb - 0.7),
      },
      dsp: d,
    }),
  },
  {
    key: 'vocalPresence',
    label: 'Vocal Presence',
    lowLabel: 'Blended',
    highLabel: 'Forward / Clear',
    applyVariant: (v, s, d) => ({
      sare: { ...s, vocalStability: v === 'A' ? 50 : 85 },
      dsp: {
        ...d,
        vocalEnhance: v === 'A' ? 0 : 28,
        outputGainDb: v === 'A' ? d.outputGainDb : Math.max(-6, d.outputGainDb - 0.5),
      },
    }),
  },
  {
    key: 'instrumentSeparation',
    label: 'Instrument Separation',
    lowLabel: 'Cohesive',
    highLabel: 'Analytical',
    applyVariant: (v, s, d) => ({
      sare: { ...s, upmixWidth: v === 'A' ? 40 : 72 },
      dsp: {
        ...d,
        clarityAmount: v === 'A' ? 15 : 52,
        outputGainDb: v === 'A' ? d.outputGainDb : Math.max(-6, d.outputGainDb - 0.4),
      },
    }),
  },
  {
    key: 'spatialWidth',
    label: 'Spatial Width',
    lowLabel: 'Intimate Stage',
    highLabel: 'Expansive Width',
    applyVariant: (v, s, d) => ({
      sare: { ...s, upmixWidth: v === 'A' ? 32 : 82 },
      dsp: d,
    }),
  },
  {
    key: 'spatialDepth',
    label: 'Spatial Depth',
    lowLabel: 'Close / Direct',
    highLabel: 'Out-of-Head Depth',
    applyVariant: (v, s, d) => ({
      sare: { ...s, externalization: v === 'A' ? 30 : 84 },
      dsp: d,
    }),
  },
  {
    key: 'surroundIntensity',
    label: 'Surround Intensity',
    lowLabel: 'Front-Focused',
    highLabel: '360° Enveloping',
    applyVariant: (v, s, d) => ({
      sare: {
        ...s,
        speakers: s.speakers.map((spk) =>
          spk.group === 'side' || spk.group === 'rear' || spk.group === 'overhead'
            ? { ...spk, gainDb: v === 'A' ? -4.5 : 1.2 }
            : spk
        ),
        masterTrimDb: v === 'A' ? s.masterTrimDb : Math.max(-9, s.masterTrimDb - 0.5),
      },
      dsp: d,
    }),
  },
  {
    key: 'acousticRealism',
    label: 'Acoustic Realism',
    lowLabel: 'Studio Dry',
    highLabel: 'Natural Hall',
    applyVariant: (v, s, d) => ({
      sare: {
        ...s,
        hall: {
          ...s.hall,
          reverbMix: v === 'A' ? 0.06 : 0.28,
          reflectionStrength: v === 'A' ? 0.18 : 0.54,
        },
      },
      dsp: d,
    }),
  },
  {
    key: 'warmth',
    label: 'Warmth',
    lowLabel: 'Crisp / Airy',
    highLabel: 'Warm / Analog',
    applyVariant: (v, s, d) => ({
      sare: { ...s, bassHarmonicDrive: v === 'A' ? 10 : 48 },
      dsp: {
        ...d,
        airBoostDb: v === 'A' ? 3.2 : 0.6,
        toneBassDb: v === 'A' ? -0.5 : 1.5,
      },
    }),
  },
  {
    key: 'dynamicImpact',
    label: 'Dynamic Impact',
    lowLabel: 'Relaxed / Smooth',
    highLabel: 'Punchy / Live',
    applyVariant: (v, s, d) => ({
      sare: s,
      dsp: {
        ...d,
        clarityAmount: v === 'A' ? 18 : 56,
        exciterDrive: v === 'A' ? 12 : 38,
        outputGainDb: v === 'A' ? d.outputGainDb : Math.max(-6, d.outputGainDb - 0.5),
      },
    }),
  },
];

interface SAISoundDNAPanelProps {
  soundDna: SoundDNAProfile;
  ratedConfigs: RatedSAIConfig[];
  sareState: SAREState;
  dspParams: DSPParams;
  onUpdateSoundDna: (next: SoundDNAProfile) => void;
  onPreviewAudio: (sare: SAREState, dsp: DSPParams) => void;
  onRestoreAudio: (sare: SAREState, dsp: DSPParams) => void;
}

export const SAISoundDNAPanel: React.FC<SAISoundDNAPanelProps> = ({
  soundDna,
  ratedConfigs,
  sareState,
  dspParams,
  onUpdateSoundDna,
  onPreviewAudio,
  onRestoreAudio,
}) => {
  const [abIndex, setAbIndex] = useState<number | null>(null);
  const [activeVariant, setActiveVariant] = useState<'A' | 'B' | null>(null);
  const baselineRef = useRef<{ sare: SAREState; dsp: DSPParams } | null>(null);

  const startAB = (idx = 0) => {
    baselineRef.current = { sare: sareState, dsp: dspParams };
    setAbIndex(idx);
    setActiveVariant('A');
    const patched = DNA_FIELDS[idx].applyVariant('A', sareState, dspParams);
    onPreviewAudio(patched.sare, patched.dsp);
  };

  const switchVariant = (variant: 'A' | 'B') => {
    if (abIndex === null || !baselineRef.current) return;
    setActiveVariant(variant);
    const patched = DNA_FIELDS[abIndex].applyVariant(
      variant,
      baselineRef.current.sare,
      baselineRef.current.dsp
    );
    onPreviewAudio(patched.sare, patched.dsp);
  };

  const stopAB = () => {
    if (baselineRef.current) {
      onRestoreAudio(baselineRef.current.sare, baselineRef.current.dsp);
      baselineRef.current = null;
    }
    setAbIndex(null);
    setActiveVariant(null);
  };

  const recordChoice = (choice: 'A' | 'neutral' | 'B') => {
    if (abIndex === null || !baselineRef.current) return;
    const field = DNA_FIELDS[abIndex];
    const delta = choice === 'A' ? -2.5 : choice === 'B' ? 2.5 : 0;
    const cur = soundDna[field.key];
    const nextVal = Math.max(-10, Math.min(10, Number((cur * 0.65 + delta * 1.4).toFixed(1))));
    onUpdateSoundDna({
      ...soundDna,
      [field.key]: nextVal,
      comparisonsCompleted: soundDna.comparisonsCompleted + 1,
      updatedAt: new Date().toISOString(),
    });

    const nextIdx = abIndex + 1;
    if (nextIdx < DNA_FIELDS.length) {
      setAbIndex(nextIdx);
      setActiveVariant('A');
      const patched = DNA_FIELDS[nextIdx].applyVariant(
        'A',
        baselineRef.current.sare,
        baselineRef.current.dsp
      );
      onPreviewAudio(patched.sare, patched.dsp);
    } else {
      stopAB();
    }
  };

  const activeField = abIndex !== null ? DNA_FIELDS[abIndex] : null;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left 7 cols: 10-Trait Sound DNA Profile + A/B Listening Calibration */}
      <div className="xl:col-span-7 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-[#F4F1EA] inline-flex items-center gap-1.5">
              <Dna className="w-3.5 h-3.5 text-[#D9B36C]" />
              Personal Sound DNA ({soundDna.comparisonsCompleted} A/B choices saved locally)
            </div>
            <p className="text-[10.5px] text-[#9F9A90]">
              Stores your subjective listening preferences in this browser to guide future AI recommendations. It does not objectively measure your hearing or thoughts.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {abIndex === null ? (
              <button
                type="button"
                onClick={() => startAB(0)}
                className="gold-btn px-3 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5"
              >
                <Volume2 className="w-3.5 h-3.5" />
                Start Loudness-Matched A/B
              </button>
            ) : (
              <button
                type="button"
                onClick={stopAB}
                className="glass-chip px-3 py-1.5 rounded-lg text-[11px] text-rose-200 border border-rose-400/35"
              >
                Exit A/B &amp; Restore
              </button>
            )}
            <button
              type="button"
              onClick={() => onUpdateSoundDna(createDefaultSoundDNA())}
              className="glass-chip px-2.5 py-1.5 rounded-lg text-[11px] text-[#9F9A90] hover:text-[#F4F1EA] border border-white/10 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          </div>
        </div>

        {/* Interactive Loudness-Matched A/B Box */}
        {activeField && abIndex !== null && (
          <div className="rounded-xl p-3.5 border border-[#D9B36C]/40 bg-[#D9B36C]/[0.07] flex flex-col gap-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#F1D79E]">
                Step {abIndex + 1} / {DNA_FIELDS.length}: {activeField.label}
              </span>
              <span className="text-[10.5px] font-mono text-[#D4CFC5]">
                Loudness-compensated live audition
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => switchVariant('A')}
                className={`py-2.5 px-3 rounded-xl border text-left transition-all ${
                  activeVariant === 'A'
                    ? 'border-[#D9B36C] bg-[#D9B36C]/20 text-[#F7F3EA]'
                    : 'border-white/10 bg-black/30 text-[#9F9A90] hover:text-[#F4F1EA]'
                }`}
              >
                <div className="text-[11px] font-mono uppercase">Audition A</div>
                <div className="text-xs font-semibold mt-0.5">{activeField.lowLabel}</div>
              </button>
              <button
                type="button"
                onClick={() => switchVariant('B')}
                className={`py-2.5 px-3 rounded-xl border text-left transition-all ${
                  activeVariant === 'B'
                    ? 'border-[#D9B36C] bg-[#D9B36C]/20 text-[#F7F3EA]'
                    : 'border-white/10 bg-black/30 text-[#9F9A90] hover:text-[#F4F1EA]'
                }`}
              >
                <div className="text-[11px] font-mono uppercase">Audition B</div>
                <div className="text-xs font-semibold mt-0.5">{activeField.highLabel}</div>
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => recordChoice('A')}
                className="px-3 py-1.5 rounded-lg text-[11px] border border-white/15 bg-black/40 text-[#F4F1EA] hover:border-[#D9B36C]/50 inline-flex items-center gap-1"
              >
                <Check className="w-3 h-3 text-[#D9B36C]" /> Prefer A ({activeField.lowLabel})
              </button>
              <button
                type="button"
                onClick={() => recordChoice('neutral')}
                className="px-3 py-1.5 rounded-lg text-[11px] border border-white/10 text-[#9F9A90] hover:text-[#F4F1EA]"
              >
                No Preference / Skip
              </button>
              <button
                type="button"
                onClick={() => recordChoice('B')}
                className="px-3 py-1.5 rounded-lg text-[11px] border border-white/15 bg-black/40 text-[#F4F1EA] hover:border-[#D9B36C]/50 inline-flex items-center gap-1"
              >
                <Check className="w-3 h-3 text-[#D9B36C]" /> Prefer B ({activeField.highLabel})
              </button>
            </div>
          </div>
        )}

        {/* 10 Dimension Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {DNA_FIELDS.map((field, idx) => {
            const val = soundDna[field.key];
            return (
              <div
                key={field.key}
                className="rounded-xl glass-well px-3 py-2 border border-white/10 flex flex-col gap-1"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <button
                    type="button"
                    onClick={() => startAB(idx)}
                    className="text-[#F4F1EA] font-medium hover:text-[#F1D79E] transition-colors text-left"
                    title="Click to run A/B test on this dimension"
                  >
                    {field.label}
                  </button>
                  <span className="font-mono text-[10.5px] text-[#D9B36C]">
                    {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min={-10}
                  max={10}
                  step={0.5}
                  value={val}
                  onChange={(e) =>
                    onUpdateSoundDna({
                      ...soundDna,
                      [field.key]: Number(e.target.value),
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  className="w-full accent-[#D9B36C]"
                />
                <div className="flex justify-between text-[9px] text-[#9F9A90]">
                  <span>{field.lowLabel}</span>
                  <span>{field.highLabel}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right 5 cols: Rated AI Configuration History */}
      <div className="xl:col-span-5 rounded-xl glass-well p-3.5 border border-white/10 flex flex-col gap-2.5">
        <div className="text-xs font-semibold text-[#F4F1EA]">
          Rated AI Configurations ({ratedConfigs.length})
        </div>
        <p className="text-[10.5px] text-[#9F9A90]">
          Ratings are stored locally and sent only as short text summaries when you ask the AI Acoustic Director for a new configuration.
        </p>
        {ratedConfigs.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-[11px] text-[#9F9A90] py-8 text-center">
            Generate a configuration in the AI Acoustic Director above and rate it with 👍 / 👎 to build your history.
          </div>
        ) : (
          <div className="flex flex-col gap-2 max-h-[340px] overflow-y-auto pr-1">
            {ratedConfigs.map((item) => (
              <div
                key={item.id}
                className="rounded-lg bg-black/30 px-3 py-2 border border-white/5 flex items-start justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[#F4F1EA] truncate">{item.title}</div>
                  <div className="text-[10.5px] text-[#9F9A90] line-clamp-2">&ldquo;{item.objective}&rdquo;</div>
                </div>
                <span
                  className={`p-1 rounded border shrink-0 ${
                    item.rating === 'up'
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-rose-400/40 bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {item.rating === 'up' ? (
                    <ThumbsUp className="w-3 h-3" />
                  ) : (
                    <ThumbsDown className="w-3 h-3" />
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
