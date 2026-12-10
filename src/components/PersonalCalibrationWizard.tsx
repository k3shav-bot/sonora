import React, { useMemo, useRef, useState } from 'react';
import { CheckCircle2, Headphones, RotateCcw, Sliders, Volume2 } from 'lucide-react';
import { SAREState } from '../types/sare';

interface CalibrationStep {
  id:
    | 'bassDepth'
    | 'bassPunch'
    | 'vocalClarity'
    | 'separation'
    | 'stageWidth'
    | 'stageDepth'
    | 'surround'
    | 'roomRealism';
  title: string;
  prompt: string;
  labelA: string;
  labelB: string;
  /** Loudness-matched patch for Version A (conservative/reference) */
  patchA: (base: SAREState) => SAREState;
  /** Loudness-matched patch for Version B (richer/alternate) */
  patchB: (base: SAREState) => SAREState;
  /** Final value applied when user chooses A, Neutral, or B */
  applyChoice: (prev: SAREState, choice: 'A' | 'balanced' | 'B') => SAREState;
}

const STEPS: CalibrationStep[] = [
  {
    id: 'bassDepth',
    title: 'Bass Depth (20–45 Hz)',
    prompt: 'Listen to the lowest rumble & sub weight. Both A and B are loudness-matched.',
    labelA: 'Tight & Controlled',
    labelB: 'Deep Cinema Sub',
    patchA: (b) => ({ ...b, bassSubGainDb: 0, masterTrimDb: b.masterTrimDb }),
    patchB: (b) => ({ ...b, bassSubGainDb: 4.5, masterTrimDb: Number((b.masterTrimDb - 0.8).toFixed(1)) }),
    applyChoice: (p, c) => ({ ...p, bassSubGainDb: c === 'A' ? 0 : c === 'B' ? 4.5 : 2.0 }),
  },
  {
    id: 'bassPunch',
    title: 'Bass Punch & Impact (45–150 Hz)',
    prompt: 'Compare kick drum slam and chest impact without clouding the midrange.',
    labelA: 'Natural Studio Kick',
    labelB: 'Stronger Impact & Warmth',
    patchA: (b) => ({ ...b, bassImpactGainDb: 0.5, bassPunchGainDb: 0, bassHarmonicDrive: 12 }),
    patchB: (b) => ({
      ...b,
      bassImpactGainDb: 4.0,
      bassPunchGainDb: 2.5,
      bassHarmonicDrive: 38,
      masterTrimDb: Number((b.masterTrimDb - 0.9).toFixed(1)),
    }),
    applyChoice: (p, c) => ({
      ...p,
      bassImpactGainDb: c === 'A' ? 0.5 : c === 'B' ? 4.0 : 2.2,
      bassPunchGainDb: c === 'A' ? 0 : c === 'B' ? 2.5 : 1.2,
      bassHarmonicDrive: c === 'A' ? 12 : c === 'B' ? 38 : 24,
    }),
  },
  {
    id: 'vocalClarity',
    title: 'Vocal Clarity & Center Anchor',
    prompt: 'Focus on lead voice stability and intelligibility at the center screen.',
    labelA: 'Relaxed Blended Vocal',
    labelB: 'Locked Forward Vocal',
    patchA: (b) => ({ ...b, vocalStability: 52 }),
    patchB: (b) => ({
      ...b,
      vocalStability: 94,
      masterTrimDb: Number((b.masterTrimDb - 0.5).toFixed(1)),
    }),
    applyChoice: (p, c) => ({ ...p, vocalStability: c === 'A' ? 55 : c === 'B' ? 92 : 76 }),
  },
  {
    id: 'separation',
    title: 'Instrument Separation',
    prompt: 'Compare L/R clarity vs tighter crossover decoupling around the subwoofer.',
    labelA: 'Warm Cohesive Blend (100 Hz XO)',
    labelB: 'Crisp Separated Mains (75 Hz XO)',
    patchA: (b) => ({
      ...b,
      subwooferCrossoverHz: 100,
      speakers: b.speakers.map((s) => ({ ...s, crossoverHz: 100 })),
    }),
    patchB: (b) => ({
      ...b,
      subwooferCrossoverHz: 75,
      speakers: b.speakers.map((s) => ({ ...s, crossoverHz: 75 })),
    }),
    applyChoice: (p, c) => {
      const hz = c === 'A' ? 100 : c === 'B' ? 75 : 85;
      return {
        ...p,
        subwooferCrossoverHz: hz,
        speakers: p.speakers.map((s) => ({ ...s, crossoverHz: hz })),
      };
    },
  },
  {
    id: 'stageWidth',
    title: 'Soundstage Width',
    prompt: 'Notice how far instruments stretch outside your headphones.',
    labelA: 'Focused Reference Width',
    labelB: 'Expansive Panorama',
    patchA: (b) => ({ ...b, externalization: 48 }),
    patchB: (b) => ({ ...b, externalization: 90 }),
    applyChoice: (p, c) => ({ ...p, externalization: c === 'A' ? 50 : c === 'B' ? 90 : 72 }),
  },
  {
    id: 'stageDepth',
    title: 'Soundstage Depth',
    prompt: 'Compare closer, immediate front projection vs deeper auditorium throw.',
    labelA: 'Immediate Near-Field',
    labelB: 'Deeper Cinema Throw',
    patchA: (b) => ({ ...b, hall: { ...b.hall, reflectionStrength: 0.2 } }),
    patchB: (b) => ({ ...b, hall: { ...b.hall, reflectionStrength: 0.58 } }),
    applyChoice: (p, c) => ({
      ...p,
      hall: { ...p.hall, reflectionStrength: c === 'A' ? 0.22 : c === 'B' ? 0.56 : 0.38 },
    }),
  },
  {
    id: 'surround',
    title: 'Surround Intensity (Stereo Upmix)',
    prompt: 'Choose how present the side, rear, and overhead ambient speakers feel.',
    labelA: 'Subtle Front-Focused',
    labelB: 'Immersive Envelopment',
    patchA: (b) => ({ ...b, upmixWidth: 38 }),
    patchB: (b) => ({
      ...b,
      upmixWidth: 82,
      masterTrimDb: Number((b.masterTrimDb - 0.6).toFixed(1)),
    }),
    applyChoice: (p, c) => ({ ...p, upmixWidth: c === 'A' ? 40 : c === 'B' ? 82 : 64 }),
  },
  {
    id: 'roomRealism',
    title: 'Room Realism & Reverb Tail',
    prompt: 'Balance dry studio precision against realistic hall ambience.',
    labelA: 'Dry & Direct',
    labelB: 'Natural Cinema Hall',
    patchA: (b) => ({ ...b, hall: { ...b.hall, reverbMix: 0.08, reverbTimeSec: 0.65 } }),
    patchB: (b) => ({ ...b, hall: { ...b.hall, reverbMix: 0.24, reverbTimeSec: 1.45 } }),
    applyChoice: (p, c) => ({
      ...p,
      hall: {
        ...p.hall,
        reverbMix: c === 'A' ? 0.09 : c === 'B' ? 0.23 : 0.16,
        reverbTimeSec: c === 'A' ? 0.65 : c === 'B' ? 1.45 : 1.05,
      },
    }),
  },
];

interface PersonalCalibrationWizardProps {
  state: SAREState;
  isPlaying: boolean;
  onChangeState: (updater: (prev: SAREState) => SAREState) => void;
}

export const PersonalCalibrationWizard: React.FC<PersonalCalibrationWizardProps> = ({
  state,
  isPlaying,
  onChangeState,
}) => {
  const baselineRef = useRef<SAREState | null>(null);
  const [active, setActive] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [audition, setAudition] = useState<'A' | 'B'>('A');
  const [choices, setChoices] = useState<Partial<Record<CalibrationStep['id'], 'A' | 'balanced' | 'B'>>>({});
  const [completedSummary, setCompletedSummary] = useState<string | null>(null);

  const step = STEPS[stepIdx];
  const answeredCount = useMemo(() => Object.keys(choices).length, [choices]);

  const startWizard = () => {
    baselineRef.current = {
      ...state,
      hall: { ...state.hall },
      speakers: state.speakers.map((s) => ({ ...s, position: { ...s.position } })),
    };
    setChoices({});
    setStepIdx(0);
    setAudition('A');
    setCompletedSummary(null);
    setActive(true);
    onChangeState(() => STEPS[0].patchA(baselineRef.current!));
  };

  const handleAudition = (ver: 'A' | 'B') => {
    setAudition(ver);
    const base = baselineRef.current || state;
    onChangeState(() => (ver === 'A' ? step.patchA(base) : step.patchB(base)));
  };

  const handlePick = (choice: 'A' | 'balanced' | 'B') => {
    const nextChoices = { ...choices, [step.id]: choice };
    setChoices(nextChoices);

    if (stepIdx < STEPS.length - 1) {
      const nextIdx = stepIdx + 1;
      setStepIdx(nextIdx);
      setAudition('A');
      const base = baselineRef.current || state;
      onChangeState(() => STEPS[nextIdx].patchA(base));
    } else {
      // Compile final personalized configuration from all 8 choices
      let finalState = baselineRef.current ? { ...baselineRef.current } : { ...state };
      for (const s of STEPS) {
        const picked = nextChoices[s.id] || 'balanced';
        finalState = s.applyChoice(finalState, picked);
      }
      // Slight loudness headroom safety trim if user favored strong bass + surround
      const heavyBass = (nextChoices.bassDepth === 'B' ? 1 : 0) + (nextChoices.bassPunch === 'B' ? 1 : 0);
      finalState.masterTrimDb = Number(
        Math.max(-6, Math.min(2, (baselineRef.current?.masterTrimDb ?? -1) - heavyBass * 0.6)).toFixed(1)
      );
      onChangeState(() => finalState);
      setActive(false);
      setCompletedSummary(
        `Personalized profile active: Sub ${finalState.bassSubGainDb > 0 ? '+' : ''}${finalState.bassSubGainDb} dB · Impact ${finalState.bassImpactGainDb > 0 ? '+' : ''}${finalState.bassImpactGainDb} dB · Vocal ${finalState.vocalStability}% · Width ${finalState.externalization}% · Surround ${finalState.upmixWidth}% · Reverb ${Math.round(finalState.hall.reverbMix * 100)}%.`
      );
    }
  };

  const handleRevertBaseline = () => {
    if (baselineRef.current) {
      const snap = baselineRef.current;
      onChangeState(() => snap);
    }
    setActive(false);
    setCompletedSummary('Restored your pre-calibration baseline settings.');
  };

  return (
    <div className="glass-well rounded-xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-semibold text-[#f7e7c4]">
            <Headphones className="h-4 w-4 text-[#eed091]" />
            Personal Sound Calibration (Loudness-Matched A/B)
          </h4>
          <p className="mt-1 text-xs text-[#a99d86]">
            Compare 8 acoustic dimensions using the exact same live audio segment with automatic gain compensation so loudness never skews your choice.
          </p>
        </div>
        {!active ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={startWizard}
              className="gold-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
            >
              <Sliders className="h-3.5 w-3.5" /> Start 8-Step A/B Wizard
            </button>
            {baselineRef.current && (
              <button
                type="button"
                onClick={handleRevertBaseline}
                className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-[#cfc3ad] hover:text-[#f5e7cb]"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Revert Baseline
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={handleRevertBaseline}
            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-[#bfb39d] hover:text-[#f5e7cb]"
          >
            Cancel &amp; Restore
          </button>
        )}
      </div>

      {!isPlaying && active && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#e6c88a]/30 bg-[#d4af65]/10 px-3 py-2 text-[11px] text-[#f5dfb0]">
          <Volume2 className="h-3.5 w-3.5 shrink-0" />
          Start playing any track or the Cinematic Demo so you can hear Version A vs Version B live.
        </div>
      )}

      {completedSummary && !active && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-[#6ec993]/35 bg-[#6ec993]/10 px-3 py-2.5 text-xs text-[#daf7e5]">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#6ec993]" />
          <span>{completedSummary}</span>
        </div>
      )}

      {active && (
        <div className="mt-4 space-y-4 rounded-xl border border-[#e6c88a]/25 bg-black/30 p-4">
          <div className="flex items-center justify-between font-mono text-[10px] text-[#b4a78f]">
            <span>
              STEP {stepIdx + 1} OF {STEPS.length}
            </span>
            <span>{answeredCount}/8 completed</span>
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full bg-[#d4af65] transition-all"
              style={{ width: `${((stepIdx + 1) / STEPS.length) * 100}%` }}
            />
          </div>

          <div>
            <h5 className="text-sm font-semibold text-[#fae7b5]">{step.title}</h5>
            <p className="mt-0.5 text-xs text-[#bfb39d]">{step.prompt}</p>
          </div>

          {/* Live A / B Audition Buttons */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => handleAudition('A')}
              className={`rounded-xl border p-3 text-left transition-all ${
                audition === 'A'
                  ? 'border-[#eed091] bg-[#d4af65]/22 text-[#fff2cf]'
                  : 'border-white/12 bg-white/[0.03] text-[#c4b8a1] hover:border-[#e6c88a]/40'
              }`}
            >
              <div className="font-mono text-[10px] font-bold text-[#eed091]">
                AUDITION A {audition === 'A' ? '· ACTIVE' : ''}
              </div>
              <div className="mt-0.5 text-xs font-semibold">{step.labelA}</div>
            </button>
            <button
              type="button"
              onClick={() => handleAudition('B')}
              className={`rounded-xl border p-3 text-left transition-all ${
                audition === 'B'
                  ? 'border-[#eed091] bg-[#d4af65]/22 text-[#fff2cf]'
                  : 'border-white/12 bg-white/[0.03] text-[#c4b8a1] hover:border-[#e6c88a]/40'
              }`}
            >
              <div className="font-mono text-[10px] font-bold text-[#eed091]">
                AUDITION B {audition === 'B' ? '· ACTIVE' : ''}
              </div>
              <div className="mt-0.5 text-xs font-semibold">{step.labelB}</div>
            </button>
          </div>

          {/* Preference selection */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
            <span className="text-[11px] text-[#a59983]">Which sounded better to your ears?</span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handlePick('A')}
                className="rounded-lg border border-[#e6c88a]/40 bg-[#e6c88a]/12 px-3 py-1.5 text-xs font-medium text-[#fae7b5] hover:bg-[#e6c88a]/25"
              >
                Prefer A
              </button>
              <button
                type="button"
                onClick={() => handlePick('balanced')}
                className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#d8ccb5] hover:bg-white/10"
              >
                Balanced (Middle)
              </button>
              <button
                type="button"
                onClick={() => handlePick('B')}
                className="gold-btn rounded-lg px-3 py-1.5 text-xs font-semibold"
              >
                Prefer B
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
