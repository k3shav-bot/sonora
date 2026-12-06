import { useState } from 'react';
import { Loader2, Check, AlertCircle, RotateCcw, BookmarkPlus } from 'lucide-react';
import { AIAnalysisResult, AutoEQState, DSPParams } from '../types/audio';

interface AIEngineerPanelProps {
  isAnalyzing: boolean;
  capturePhase: 'idle' | 'capturing' | 'analyzing';
  error: string | null;
  result: AIAnalysisResult | null;
  autoApply: boolean;
  onToggleAutoApply: (v: boolean) => void;
  onRunAnalysis: (userGoal: string) => void;
  onApplyParams: (params: DSPParams, label?: string) => void;
  onSaveAsPreset: (name: string, params: DSPParams, summary: string) => void;
  onRevertBeforeAI: () => void;
  canRevert: boolean;
  hasActiveSignal: boolean;
  autoEq: AutoEQState;
  onToggleAutoEq: (enabled: boolean) => void;
  onOpenEqTab: () => void;
}

const QUICK_GOALS = [
  'Clean room noise & open high end',
  'Warm analog tape restoration',
  'Crisp acoustic & live vocal',
  'Punchy club bass & wide stereo',
];

function severityStyle(severity: 'low' | 'moderate' | 'high'): { text: string; label: string } {
  if (severity === 'high') return { text: 'text-[#E05A4F]', label: 'High' };
  if (severity === 'moderate') return { text: 'text-[#E5A93B]', label: 'Moderate' };
  return { text: 'text-[#8FA5BE]', label: 'Low' };
}

export function AIEngineerPanel({
  isAnalyzing,
  capturePhase,
  error,
  result,
  autoApply,
  onToggleAutoApply,
  onRunAnalysis,
  onApplyParams,
  onSaveAsPreset,
  onRevertBeforeAI,
  canRevert,
  hasActiveSignal,
  autoEq,
  onToggleAutoEq,
  onOpenEqTab,
}: AIEngineerPanelProps) {
  const [goal, setGoal] = useState('');
  const [savedToast, setSavedToast] = useState(false);

  const handleSave = () => {
    if (!result) return;
    onSaveAsPreset(result.presetName, result.params, result.summary);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1800);
  };

  const buttonLabel =
    capturePhase === 'capturing'
      ? 'Listening (2.8s)...'
      : capturePhase === 'analyzing'
        ? 'Analyzing spectrum...'
        : 'Analyze & Master';

  return (
    <aside className="flex flex-col rounded-2xl theater-panel overflow-hidden h-full">
      <div className="px-5 py-4 border-b border-white/[0.08]">
        <h2 className="text-[15px] font-semibold text-[#F4F1EA] tracking-wide">
          AI Mastering Engineer
        </h2>
        <p className="text-[12px] text-[#A49F95] mt-1 leading-relaxed">
          Listens to a live audio capture and FFT profile to diagnose noise, hum, and bandwidth loss, or runs continuous Auto-EQ.
        </p>
      </div>

      {/* Continuous AI Auto-EQ Strip */}
      <div className="px-5 py-3.5 border-b glass-strip flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-semibold text-[#F4F1EA]">Continuous AI Auto-EQ</span>
          <button
            type="button"
            aria-pressed={autoEq.enabled}
            onClick={() => onToggleAutoEq(!autoEq.enabled)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap shrink-0 ${
              autoEq.enabled
                ? 'bg-[#48B884] text-[#08090C]'
                : 'glass-chip text-[#D0CBBF] hover:text-[#F4F1EA]'
            }`}
          >
            {autoEq.enabled ? 'Active' : 'Off'}
          </button>
        </div>
        {autoEq.enabled ? (
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-[#48B884] font-medium truncate">{autoEq.detectedGenre}</span>
            <button
              type="button"
              onClick={onOpenEqTab}
              className="text-[#8FA5BE] hover:text-[#ECEEF2] underline underline-offset-2 shrink-0"
            >
              View 32-band
            </button>
          </div>
        ) : (
          <p className="text-[11px] text-[#7A8291] leading-snug">
            Auto-classifies genre from live FFT and smoothly morphs the 32-band EQ.
          </p>
        )}
      </div>

      <div className="p-5 flex flex-col gap-4 flex-1">
        <div className="flex flex-col gap-2">
          <label htmlFor="ai-goal-input" className="text-[12px] font-medium text-[#C5CBD6]">
            Target sound (optional)
          </label>
          <textarea
            id="ai-goal-input"
            rows={2}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="e.g. Remove 60 Hz hum, restore crisp cymbals, keep warmth"
            className="w-full rounded bg-[#0E1014] border border-[#262A33] px-3 py-2 text-[13px] text-[#ECEEF2] placeholder:text-[#5B6270] focus:outline-none focus:border-[#E5A93B] resize-none"
          />
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#8FA5BE]">
            {QUICK_GOALS.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGoal(g)}
                className="hover:text-[#ECEEF2] underline-offset-2 hover:underline text-left transition-colors"
              >
                {g}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 text-[12px] text-[#9299A6]">
          <label className="flex items-center gap-2 select-none cursor-pointer">
            <input
              type="checkbox"
              checked={autoApply}
              onChange={(e) => onToggleAutoApply(e.target.checked)}
              className="accent-[#E5A93B] w-3.5 h-3.5 rounded"
            />
            <span>Auto-apply settings</span>
          </label>
          {canRevert && (
            <button
              type="button"
              onClick={onRevertBeforeAI}
              className="inline-flex items-center gap-1 text-[11px] text-[#9299A6] hover:text-[#ECEEF2] transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              Revert
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={isAnalyzing}
          onClick={() => onRunAnalysis(goal)}
          className="w-full py-2.5 px-4 rounded bg-[#E5A93B] hover:bg-[#EEB852] disabled:opacity-60 text-[#0C0D0F] text-[13px] font-semibold transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
        >
          {isAnalyzing && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>{buttonLabel}</span>
        </button>

        {!hasActiveSignal && !result && !isAnalyzing && (
          <p className="text-[11px] text-[#7A8291] leading-relaxed">
            Tip: Start playback or enable Live Input before analyzing so the engineer can inspect your live audio stream. Paused tracks are sampled directly from the buffer.
          </p>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 rounded border border-[#E05A4F]/40 bg-[#E05A4F]/10 text-[12px] text-[#F4B4AE]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#E05A4F]" />
            <p className="leading-relaxed">{error}</p>
          </div>
        )}

        {result && (
          <div className="flex flex-col gap-4 pt-4 border-t border-[#1D2027]">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-[14px] font-semibold text-[#ECEEF2] truncate">
                  {result.presetName}
                </h3>
                <span className="font-mono text-[10px] text-[#7A8291] tabular-nums shrink-0">
                  {result.analyzedAt}
                </span>
              </div>
              <p className="text-[11px] text-[#8FA5BE] mt-0.5">
                {result.sourceProfile} · {result.includedAudioClip ? 'Audio + FFT' : 'FFT Snapshot'}
              </p>
              <p className="text-[12px] text-[#C5CBD6] mt-2 leading-relaxed">{result.summary}</p>
            </div>

            {result.detectedIssues.length > 0 && (
              <div className="flex flex-col gap-2">
                <h4 className="text-[12px] font-medium text-[#9299A6]">Acoustic diagnosis</h4>
                <div className="divide-y divide-[#1D2027] border-t border-b border-[#1D2027]">
                  {result.detectedIssues.map((issue, i) => {
                    const sev = severityStyle(issue.severity);
                    return (
                      <div key={i} className="py-2 flex flex-col gap-0.5">
                        <div className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="font-medium text-[#ECEEF2]">{issue.label}</span>
                          <span className={`font-mono text-[11px] ${sev.text}`}>{sev.label}</span>
                        </div>
                        <p className="text-[11px] text-[#88909E] leading-snug">{issue.detail}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {result.chainNotes.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <h4 className="text-[12px] font-medium text-[#9299A6]">Calibration notes</h4>
                <ul className="space-y-1 text-[11px] text-[#B0B7C3] leading-snug list-disc pl-4">
                  {result.chainNotes.slice(0, 4).map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onApplyParams(result.params, result.presetName)}
                className="flex-1 py-2 px-3 rounded bg-[#1F232C] hover:bg-[#282D38] border border-[#323846] text-[12px] font-medium text-[#ECEEF2] transition-colors whitespace-nowrap"
              >
                Apply settings
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="py-2 px-3 rounded bg-[#1A1D23] hover:bg-[#242832] border border-[#2C313D] text-[12px] font-medium text-[#C5CBD6] hover:text-[#ECEEF2] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {savedToast ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#48B884]" />
                    Saved
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    Save preset
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
