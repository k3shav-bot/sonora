import { LiveMeters } from '../types/audio';

interface MeterBridgeProps {
  meters: LiveMeters;
  isBypassed: boolean;
}

function dbToPercent(db: number, min = -66, max = 0): number {
  return Math.max(0, Math.min(100, ((db - min) / (max - min)) * 100));
}

function StereoBar({ label, leftDb, rightDb, accent }: { label: string; leftDb: number; rightDb: number; accent: string }) {
  const peak = Math.max(leftDb, rightDb);
  const peakText = peak <= -72 ? '-inf' : `${peak.toFixed(1)}`;
  const isClip = peak > -0.8;

  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#9299A6] font-medium">{label}</span>
        <span className={`font-mono tabular-nums ${isClip ? 'text-[#E05A4F]' : 'text-[#ECEEF2]'}`}>
          {peakText} dB
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <div className="h-[5px] w-full rounded-[2px] bg-[#1E222A] overflow-hidden">
          <div
            className="h-full transition-[width] duration-75 ease-out rounded-[2px]"
            style={{
              width: `${dbToPercent(leftDb)}%`,
              backgroundColor: leftDb > -1 ? '#E05A4F' : leftDb > -6 ? '#E5A93B' : accent,
            }}
          />
        </div>
        <div className="h-[5px] w-full rounded-[2px] bg-[#1E222A] overflow-hidden">
          <div
            className="h-full transition-[width] duration-75 ease-out rounded-[2px]"
            style={{
              width: `${dbToPercent(rightDb)}%`,
              backgroundColor: rightDb > -1 ? '#E05A4F' : rightDb > -6 ? '#E5A93B' : accent,
            }}
          />
        </div>
      </div>
    </div>
  );
}

export function MeterBridge({ meters, isBypassed }: MeterBridgeProps) {
  const nrPct = Math.max(0, Math.min(100, (Math.abs(meters.noiseReductionDb) / 24) * 100));
  const compPct = Math.max(0, Math.min(100, (Math.abs(meters.compReductionDb) / 18) * 100));
  const corrPct = ((meters.correlation + 1) / 2) * 100;

  const rawKhz = meters.rawBandwidthHz > 0 ? `${(meters.rawBandwidthHz / 1000).toFixed(1)}` : '—';
  const enhKhz = meters.enhancedBandwidthHz > 0 ? `${(meters.enhancedBandwidthHz / 1000).toFixed(1)}` : '—';
  const bwGain =
    meters.rawBandwidthHz > 0 && meters.enhancedBandwidthHz > meters.rawBandwidthHz
      ? `+${((meters.enhancedBandwidthHz - meters.rawBandwidthHz) / 1000).toFixed(1)} kHz`
      : null;

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4 pt-3 border-t border-[#1D2027]">
      <StereoBar label="Input L/R" leftDb={meters.inputPeakL} rightDb={meters.inputPeakR} accent="#6C849E" />
      <StereoBar
        label={isBypassed ? 'Output (Raw)' : 'Output (Enhanced)'}
        leftDb={meters.outputPeakL}
        rightDb={meters.outputPeakR}
        accent={isBypassed ? '#6C849E' : '#48B884'}
      />

      <div className="flex flex-col gap-1.5 min-w-0">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#9299A6] font-medium">Noise Atten.</span>
          <span className="font-mono tabular-nums text-[#ECEEF2]">
            {isBypassed ? '0.0' : meters.noiseReductionDb.toFixed(1)} dB
          </span>
        </div>
        <div className="h-[11px] w-full rounded-[2px] bg-[#1E222A] overflow-hidden flex justify-end">
          <div
            className="h-full bg-[#6C849E] transition-[width] duration-75"
            style={{ width: `${isBypassed ? 0 : nrPct}%` }}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5 min-w-0">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#9299A6] font-medium">Comp GR</span>
          <span className="font-mono tabular-nums text-[#ECEEF2]">
            {isBypassed ? '0.0' : meters.compReductionDb.toFixed(1)} dB
          </span>
        </div>
        <div className="h-[11px] w-full rounded-[2px] bg-[#1E222A] overflow-hidden flex justify-end">
          <div
            className="h-full bg-[#E5A93B] transition-[width] duration-75"
            style={{ width: `${isBypassed ? 0 : compPct}%` }}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5 min-w-0">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#9299A6] font-medium">Phase Corr.</span>
          <span className="font-mono tabular-nums text-[#ECEEF2]">
            {meters.correlation >= 0 ? '+' : ''}
            {meters.correlation.toFixed(2)}
          </span>
        </div>
        <div className="relative h-[11px] w-full rounded-[2px] bg-[#1E222A] overflow-hidden">
          <div className="absolute left-1/2 top-0 bottom-0 w-px bg-[#343A46]" />
          <div
            className="absolute top-[1px] bottom-[1px] w-2 rounded-[1px] bg-[#48B884] transition-[left] duration-75 -translate-x-1/2"
            style={{ left: `${corrPct}%` }}
          />
        </div>
      </div>

      <div className="flex flex-col justify-between min-w-0">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#9299A6] font-medium">Bandwidth</span>
          {bwGain && !isBypassed && (
            <span className="font-mono tabular-nums text-[#E5A93B]">{bwGain}</span>
          )}
        </div>
        <div className="font-mono tabular-nums text-[12px] text-[#ECEEF2] flex items-center gap-1.5">
          <span className="text-[#8FA5BE]">{rawKhz}</span>
          <span className="text-[#636A78]">→</span>
          <span className="text-[#ECEEF2]">{isBypassed ? rawKhz : enhKhz} kHz</span>
        </div>
      </div>
    </div>
  );
}
