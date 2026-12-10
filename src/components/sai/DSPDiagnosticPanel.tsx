import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { SonoraDSPEngine } from '../../audio/dspEngine';
import { DSPVerificationSuiteReport, runOfflineDSPVerification } from '../../audio/dspVerification';
import {
  DiagnosticDatum,
  MetricConfidence,
  STREAMLOCK_PROFILES,
  StreamDiagnosticsSnapshot,
  StreamLockProfile,
} from '../../audio/streamLock';

interface DSPDiagnosticPanelProps {
  engine: SonoraDSPEngine;
  streamLockProfile?: StreamLockProfile;
  onChangeStreamLockProfile?: (profile: StreamLockProfile) => void;
}

type LiveDiag = ReturnType<SonoraDSPEngine['getLiveDiagnostics']>;

const PROFILE_ORDER: StreamLockProfile[] = ['automatic', 'low-latency', 'balanced', 'ultra-smooth'];

function ConfidenceTag({ c }: { c: MetricConfidence }) {
  const cls =
    c === 'Measured'
      ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300'
      : c === 'Estimated'
        ? 'border-amber-400/35 bg-amber-500/10 text-amber-200'
        : 'border-white/15 bg-white/5 text-[#8A857C]';
  return (
    <span className={`px-1 py-px rounded text-[8.5px] font-mono uppercase border ${cls}`}>
      {c}
    </span>
  );
}

function TelemetryCell({
  label,
  datum,
  display,
  highlight,
}: {
  label: string;
  datum: DiagnosticDatum<unknown>;
  display: string;
  highlight?: 'good' | 'warn' | 'bad';
}) {
  const valCls =
    highlight === 'bad'
      ? 'text-rose-300'
      : highlight === 'warn'
        ? 'text-amber-300'
        : highlight === 'good'
          ? 'text-emerald-300'
          : 'text-[#F4F1EA]';

  return (
    <div
      title={datum.detail}
      className="rounded-lg border border-white/10 bg-black/45 px-2.5 py-2 flex flex-col gap-1"
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-[9.5px] font-mono uppercase text-[#9F9A90] truncate">{label}</span>
        <ConfidenceTag c={datum.confidence} />
      </div>
      <div className={`font-mono text-[11px] font-semibold tabular-nums truncate ${valCls}`}>
        {display}
      </div>
    </div>
  );
}

export const DSPDiagnosticPanel: React.FC<DSPDiagnosticPanelProps> = ({
  engine,
  streamLockProfile,
  onChangeStreamLockProfile,
}) => {
  const [diag, setDiag] = useState<LiveDiag>(() => engine.getLiveDiagnostics());
  const [streamDiag, setStreamDiag] = useState<StreamDiagnosticsSnapshot>(() =>
    engine.getStreamDiagnosticsSnapshot()
  );
  const [runningTests, setRunningTests] = useState(false);
  const [report, setReport] = useState<DSPVerificationSuiteReport | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => {
      setDiag(engine.getLiveDiagnostics());
      setStreamDiag(engine.getStreamDiagnosticsSnapshot());
    };
    refresh();
    const id = window.setInterval(refresh, 500);
    return () => window.clearInterval(id);
  }, [engine]);

  const activeProfile = streamLockProfile ?? streamDiag.streamLockProfile;
  const profileSpec = STREAMLOCK_PROFILES[activeProfile];

  const handleProfileChange = (next: StreamLockProfile) => {
    if (onChangeStreamLockProfile) {
      onChangeStreamLockProfile(next);
    } else {
      engine.setStreamLockProfile(next);
    }
    setStreamDiag(engine.getStreamDiagnosticsSnapshot());
  };

  const handleRunVerification = async () => {
    if (runningTests) return;
    setRunningTests(true);
    setTestError(null);
    try {
      const res = await runOfflineDSPVerification();
      setReport(res);
    } catch (err: unknown) {
      setTestError(err instanceof Error ? err.message : 'OfflineAudioContext verification failed.');
    } finally {
      setRunningTests(false);
    }
  };

  const gatePairs: Array<[string, number]> = [
    ['dryGain', diag.gates.dryGainLin],
    ['wetGain', diag.gates.wetGainLin],
    ['chainIn', diag.gates.chainInputGateLin],
    ['legacySpatial', diag.gates.legacySpatialGateLin],
    ['sareDry', diag.gates.sareDryLin],
    ['sareWet', diag.gates.sareWetLin],
    ['oscDuck', diag.gates.musicOscDuckLin],
    ['monitor', diag.gates.monitorGainLin],
  ];

  const capSrText =
    streamDiag.captureTrackSampleRate.value !== null
      ? `${streamDiag.captureTrackSampleRate.value} Hz`
      : 'Unavailable';

  const workletTimeText =
    streamDiag.workletAvgProcessMs.confidence === 'Measured'
      ? `${streamDiag.workletAvgProcessMs.value.toFixed(3)} / ${streamDiag.workletMaxProcessMs.value.toFixed(3)} ms`
      : 'Unavailable';

  const workletHeadroomText =
    streamDiag.workletHeadroomPct.confidence === 'Measured'
      ? `${streamDiag.workletHeadroomPct.value.toFixed(1)}% (budget ${streamDiag.workletBudgetMs.value.toFixed(2)} ms)`
      : `Unavailable (budget ${streamDiag.workletBudgetMs.value > 0 ? streamDiag.workletBudgetMs.value.toFixed(2) : '—'} ms)`;

  const perf = streamDiag.performanceTier;

  return (
    <div className="flex flex-col gap-4 text-xs">
      {/* Top summary bar */}
      <div className="rounded-xl border border-white/10 bg-black/40 p-3 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[#F4F1EA]">
              ctx:{' '}
              <strong className={diag.contextState === 'running' ? 'text-emerald-300' : 'text-amber-300'}>
                {diag.contextState}
              </strong>
            </span>
            <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[#D4CFC5]">
              {diag.sampleRate > 0 ? `${diag.sampleRate} Hz` : '—'}
            </span>
            <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[#D4CFC5]">
              Limiter: {diag.isLookaheadLimiter ? '5ms Look-Ahead Worklet' : 'Compressor Fallback'}
            </span>
            <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[#D4CFC5]">
              In: {diag.inputRmsDb.toFixed(1)} RMS / {diag.inputPeakDb.toFixed(1)} pk dBFS
            </span>
            <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[#F1D79E]">
              Out: {diag.outputRmsDb.toFixed(1)} RMS / {diag.outputPeakDb.toFixed(1)} pk dBFS
            </span>
            <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[#D4CFC5]">
              True A/B:{' '}
              {diag.abCompareMode === 'loudness-matched'
                ? `Matched (${diag.loudnessMatchTrimDb >= 0 ? '+' : ''}${diag.loudnessMatchTrimDb.toFixed(1)} dB)`
                : 'Actual Output'}{' '}
              · Dry Comp: {diag.dryLatencyMs.toFixed(1)} ms
            </span>
            <span
              className={`px-2 py-0.5 rounded border ${
                diag.dspSuspended
                  ? 'border-sky-400/35 bg-sky-500/10 text-sky-200'
                  : 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
              }`}
            >
              DSP: {diag.dspSuspended ? 'SUSPENDED (CPU save)' : 'ACTIVE'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setDiag(engine.getLiveDiagnostics());
              setStreamDiag(engine.getStreamDiagnosticsSnapshot());
            }}
            className="glass-chip px-2.5 py-1 rounded-lg border border-white/15 text-[11px] text-[#E4DFD4] hover:text-[#F1D79E] inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3 h-3" /> Poll Live Nodes
          </button>
        </div>

        <div className="text-[11px] font-mono text-[#C8C3B8] bg-black/45 px-2.5 py-1.5 rounded-lg border border-white/10 break-all">
          <span className="text-[#9F9A90]">Active Signal Path: </span>
          {diag.activeRoutingPath}
        </div>

        {/* Live Gain Gate Badges */}
        <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
          {gatePairs.map(([label, val]) => (
            <span
              key={label}
              className={`px-2 py-0.5 rounded border ${
                val > 0.001
                  ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-white/10 bg-black/35 text-[#8A857C]'
              }`}
            >
              {label}={val.toFixed(3)}
            </span>
          ))}
        </div>

        {diag.errors.length > 0 && (
          <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 flex flex-col gap-1">
            {diag.errors.map((err, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{err}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* StreamLock Real-Time Stability & Ring Buffer Telemetry */}
      <div className="rounded-xl border border-[#D9B36C]/25 bg-black/40 p-3 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#D9B36C]" />
            <div>
              <div className="font-semibold text-[#F4F1EA]">
                SONORA StreamLock — Real-Time Audio Stability Telemetry
              </div>
              <div className="text-[10.5px] text-[#9F9A90] font-mono">
                {profileSpec.avSyncNote}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-[#0C0D11] border border-white/10 font-mono text-[10px]">
            {PROFILE_ORDER.map((id) => {
              const spec = STREAMLOCK_PROFILES[id];
              const isSelected = activeProfile === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleProfileChange(id)}
                  title={spec.description}
                  className={`px-2 py-1 rounded transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-[#D9B36C]/25 text-[#F7E3B5] border border-[#D9B36C]/45'
                      : 'text-[#9A958B] border border-transparent hover:text-[#F4F1EA]'
                  }`}
                >
                  {spec.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Ring Buffer Fill Visual Bar */}
        <div className="rounded-lg border border-white/10 bg-black/35 px-3 py-2 flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono">
            <span className="text-[#D4CFC5] inline-flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[#D9B36C]" />
              Ring Buffer Occupancy:{' '}
              <strong className="text-[#F1D79E] tabular-nums">
                {streamDiag.ringBufferOccupancySamples.value} / {streamDiag.ringBufferCapacitySamples.value} smp
              </strong>{' '}
              ({streamDiag.ringBufferOccupancyMs.value.toFixed(1)} ms ·{' '}
              {streamDiag.ringBufferFillPct.value.toFixed(1)}%)
            </span>
            <div className="flex items-center gap-2">
              <span className="text-[#9F9A90]">
                Mode:{' '}
                <strong
                  className={
                    streamDiag.streamLockMode.value === 'buffered' ? 'text-emerald-300' : 'text-sky-300'
                  }
                >
                  {streamDiag.streamLockMode.value}
                </strong>
              </span>
              <ConfidenceTag c={streamDiag.ringBufferOccupancySamples.confidence} />
            </div>
          </div>
          <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className="h-full transition-all duration-300 bg-gradient-to-r from-[#5EB8C4] via-[#D9B36C] to-[#E87A48]"
              style={{
                width: `${Math.max(0, Math.min(100, streamDiag.ringBufferFillPct.value))}%`,
              }}
            />
          </div>
        </div>

        {/* Complete Grid of Measured / Estimated / Unavailable Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
          <TelemetryCell
            label="AudioContext"
            datum={streamDiag.audioContextState}
            display={String(streamDiag.audioContextState.value)}
            highlight={streamDiag.audioContextState.value === 'running' ? 'good' : 'warn'}
          />
          <TelemetryCell
            label="Capture Status"
            datum={streamDiag.captureStatus}
            display={streamDiag.captureStatus.value}
          />
          <TelemetryCell
            label="Context Sample Rate"
            datum={streamDiag.contextSampleRate}
            display={
              streamDiag.contextSampleRate.value > 0
                ? `${streamDiag.contextSampleRate.value} Hz`
                : 'Unavailable'
            }
          />
          <TelemetryCell
            label="Capture Track Rate"
            datum={streamDiag.captureTrackSampleRate}
            display={capSrText}
            highlight={streamDiag.sampleRateMismatch.value ? 'warn' : undefined}
          />
          <TelemetryCell
            label="Sample Rate Match"
            datum={streamDiag.sampleRateMismatch}
            display={
              streamDiag.sampleRateMismatch.confidence === 'Unavailable'
                ? 'Unavailable'
                : streamDiag.sampleRateMismatch.value
                  ? 'Mismatch Resampled'
                  : 'Locked 1:1'
            }
            highlight={
              streamDiag.sampleRateMismatch.confidence === 'Unavailable'
                ? undefined
                : streamDiag.sampleRateMismatch.value
                  ? 'warn'
                  : 'good'
            }
          />
          <TelemetryCell
            label="Buffer Underruns"
            datum={streamDiag.underrunCount}
            display={`${streamDiag.underrunCount.value}`}
            highlight={streamDiag.underrunCount.value > 0 ? 'warn' : 'good'}
          />
          <TelemetryCell
            label="Buffer Overflows"
            datum={streamDiag.overflowCount}
            display={`${streamDiag.overflowCount.value}`}
            highlight={streamDiag.overflowCount.value > 0 ? 'warn' : undefined}
          />
          <TelemetryCell
            label="Stream Interrupts"
            datum={streamDiag.streamInterruptions}
            display={`${streamDiag.streamInterruptions.value}`}
            highlight={streamDiag.streamInterruptions.value > 0 ? 'warn' : 'good'}
          />
          <TelemetryCell
            label="Worklet Avg / Max"
            datum={streamDiag.workletAvgProcessMs}
            display={workletTimeText}
          />
          <TelemetryCell
            label="Worklet Headroom"
            datum={streamDiag.workletHeadroomPct}
            display={workletHeadroomText}
            highlight={
              streamDiag.workletHeadroomPct.confidence === 'Measured'
                ? streamDiag.workletHeadroomPct.value > 55
                  ? 'good'
                  : streamDiag.workletHeadroomPct.value > 25
                    ? 'warn'
                    : 'bad'
                : undefined
            }
          />
          <TelemetryCell
            label="Quantum Size"
            datum={streamDiag.quantumSizeSamples}
            display={`${streamDiag.quantumSizeSamples.value} smp`}
          />
          <TelemetryCell
            label="Est. Total Latency"
            datum={streamDiag.estimatedLatencyMs}
            display={`~${streamDiag.estimatedLatencyMs.value.toFixed(1)} ms`}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[10.5px] font-mono">
          <div className="rounded-lg border border-white/10 bg-black/35 px-2.5 py-2 flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-[#9F9A90] uppercase text-[9.5px]">Adaptive Scheduler</span>
              <ConfidenceTag c="Measured" />
            </div>
            <div className="text-[#F1D79E] font-semibold">
              Tier {perf.tier}: {perf.label}
            </div>
            <div className="text-[#A8A399] text-[10px]">
              Avg Δ {perf.avgFrameDeltaMs.toFixed(1)} ms · Long frames: {perf.longFrameCount} · Meters:{' '}
              {perf.meterRefreshHz} Hz
            </div>
          </div>

          <div className="rounded-lg border border-white/10 bg-black/35 px-2.5 py-2 flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-[#9F9A90] uppercase text-[9.5px]">Active DSP Modules</span>
              <ConfidenceTag c={streamDiag.activeDspModules.confidence} />
            </div>
            <div className="text-[#E4DFD4] text-[10px] leading-relaxed">
              {streamDiag.activeDspModules.value.length > 0
                ? streamDiag.activeDspModules.value.join(' · ')
                : 'Dry / Idle'}
            </div>
          </div>

          <div className="rounded-lg border border-white/10 bg-black/35 px-2.5 py-2 flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-[#9F9A90] uppercase text-[9.5px]">AI Director Status</span>
              <ConfidenceTag c={streamDiag.aiLastUpdateStatus.confidence} />
            </div>
            <div className="text-[#E4DFD4] text-[10px] leading-relaxed">
              {streamDiag.aiLastUpdateStatus.value}
            </div>
          </div>
        </div>
      </div>

      {/* Per-module Requested vs Actual AudioParam Table */}
      {diag.modules.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-black/35">
          <table className="w-full text-left border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-white/10 text-[#9F9A90] font-mono uppercase text-[10px]">
                <th className="py-2 px-3">DSP Module</th>
                <th className="py-2 px-3">Requested (UI / AI)</th>
                <th className="py-2 px-3">Actual Live AudioParam</th>
                <th className="py-2 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-mono">
              {diag.modules.map((m) => (
                <tr key={m.module} className="hover:bg-white/[0.02]">
                  <td className="py-1.5 px-3 font-sans text-[#F4F1EA] font-medium">{m.module}</td>
                  <td className="py-1.5 px-3 text-[#C8C3B8]">{m.requested}</td>
                  <td className="py-1.5 px-3 text-[#F1D79E]">{m.actual}</td>
                  <td className="py-1.5 px-3">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] uppercase border ${
                        m.status === 'active'
                          ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
                          : m.status === 'error'
                            ? 'border-rose-400/40 bg-rose-500/10 text-rose-300'
                            : 'border-white/10 bg-white/5 text-[#9F9A90]'
                      }`}
                    >
                      {m.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* SARE 16-Speaker Live AudioParams */}
      {diag.sare && (
        <div className="rounded-xl border border-white/10 bg-black/35 p-3 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-[#F4F1EA]">
              SARE 16-Speaker Live AudioParams ({diag.sare.audibleSpeakers}/16 audible · {diag.sare.matrixMode})
            </span>
            <span className="font-mono text-[10px] text-[#9F9A90]">
              convolver={diag.sare.convolverConnected ? 'connected' : 'bypassed'} · brir=
              {diag.sare.customBrirConnected ? 'loaded' : 'disconnected'} · ambGate={diag.sare.ambienceGateLin}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5 font-mono text-[10px]">
            {diag.sare.speakers.map((sp) => (
              <div
                key={sp.id}
                className={`rounded-lg p-1.5 border ${
                  Math.abs(sp.actualGainLin) > 1e-5
                    ? 'border-white/15 bg-black/45 text-[#E4DFD4]'
                    : 'border-white/5 bg-black/25 text-[#6E6961]'
                }`}
              >
                <div className="flex justify-between font-semibold text-[#F1D79E]">
                  <span>{sp.id}</span>
                  <span>{sp.actualGainLin.toFixed(3)}x</span>
                </div>
                <div>
                  {sp.actualDelayMs.toFixed(1)} ms · {sp.actualCrossoverHz} Hz
                </div>
                <div className="text-[9px] text-[#8A857C] truncate">{sp.pannerModel}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* OfflineAudioContext & StreamLock Verification Suite */}
      <div className="rounded-xl border border-[#D9B36C]/30 bg-[#D9B36C]/[0.05] p-3 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-semibold text-[#F7E3B5]">
              OfflineAudioContext &amp; StreamLock Stability Verification (20 Tests)
            </div>
            <p className="text-[11px] text-[#C8C3B8]">
              Renders real test signals through the production DSP/SARE chain and runs continuous StreamLock ring-buffer &amp; scheduler stability stress simulations.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleRunVerification()}
            disabled={runningTests}
            className="gold-btn px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            {runningTests ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Rendering &amp; Stress Testing…
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" /> Run Full DSP &amp; StreamLock Verification
              </>
            )}
          </button>
        </div>

        {testError && (
          <div className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
            {testError}
          </div>
        )}

        {report && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between text-[11px] font-mono">
              <span
                className={
                  report.passedCount === report.totalCount
                    ? 'text-emerald-300 font-semibold'
                    : 'text-rose-300 font-semibold'
                }
              >
                Result: {report.passedCount} / {report.totalCount} PASSED
              </span>
              <span className="text-[#9F9A90]">
                {report.sampleRate} Hz · rendered in {report.durationMs} ms
              </span>
            </div>
            <div className="overflow-x-auto rounded-lg border border-white/10 bg-black/45">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-white/10 text-[#9F9A90] font-mono text-[10px] uppercase">
                    <th className="py-1.5 px-2.5">Status</th>
                    <th className="py-1.5 px-2.5">Test</th>
                    <th className="py-1.5 px-2.5">Before</th>
                    <th className="py-1.5 px-2.5">After</th>
                    <th className="py-1.5 px-2.5">Measured Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono">
                  {report.results.map((r) => (
                    <tr key={r.id}>
                      <td className="py-1.5 px-2.5">
                        {r.passed ? (
                          <span className="inline-flex items-center gap-1 text-emerald-300">
                            <CheckCircle2 className="w-3.5 h-3.5" /> PASS
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-300">
                            <XCircle className="w-3.5 h-3.5" /> FAIL
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 font-sans text-[#F4F1EA]">
                        <div>{r.name}</div>
                        <div className="text-[10px] text-[#9F9A90]">{r.detail}</div>
                      </td>
                      <td className="py-1.5 px-2.5 text-[#C8C3B8]">{r.measuredBefore}</td>
                      <td className="py-1.5 px-2.5 text-[#F1D79E]">{r.measuredAfter}</td>
                      <td className="py-1.5 px-2.5 text-[#E4DFD4]">{r.delta}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
