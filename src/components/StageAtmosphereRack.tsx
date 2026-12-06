import { DSPParams, ReverbEnvironment } from '../types/audio';
import { RotaryKnob } from './RotaryKnob';

interface StageAtmosphereRackProps {
  params: DSPParams;
  onUpdateParam: <K extends keyof DSPParams>(key: K, value: DSPParams[K]) => void;
  onBatchUpdate: (patch: Partial<DSPParams>) => void;
}

const ROOM_SPACES: Array<{ env: ReverbEnvironment; label: string; short: string }> = [
  { env: 'dry', label: 'Screening Room (Dry)', short: 'Screening' },
  { env: 'jazz', label: 'Intimate Jazz Hall', short: 'Intimate' },
  { env: 'club', label: 'Atmos Arena Club', short: 'Arena' },
  { env: 'cathedral', label: 'Grand Symphony Hall', short: 'Symphony' },
  { env: 'stadium', label: 'IMAX Live Stadium', short: 'Stadium' },
];

export function StageAtmosphereRack({
  params,
  onBatchUpdate,
}: StageAtmosphereRackProps) {
  const spatialValue = params.spatialEnabled ? params.spatialMix : 0;
  const concertDepthValue = Math.round(((params.spatialDepth - 0.5) / 7.5) * 100);
  const roomIndex = Math.max(
    0,
    ROOM_SPACES.findIndex((r) => r.env === params.reverbEnv)
  );
  const dynamicImpactValue = Math.round(
    (params.subBassPunch * 0.5 + params.subHarmonic * 0.3 + params.clarityAmount * 0.2)
  );

  return (
    <div className="px-4 sm:px-5 py-4 border-b glass-strip">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
        <div className="flex items-center gap-2 text-[12px]">
          <span className="font-semibold text-[#F2EFE9] tracking-wide">
            Stage & Atmosphere FX Rack
          </span>
          <span aria-hidden="true" className="text-[#59554C]">·</span>
          <span className="text-[11px] text-[#9D988E]">
            Drag knobs vertically · Double-click to reset
          </span>
        </div>
        <span className="font-mono text-[10px] text-[#D9B36C] tabular-nums">
          {ROOM_SPACES[roomIndex]?.label}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-6 items-start justify-items-center">
        <RotaryKnob
          label="Spatial 3D"
          subtitle="Surround width & height"
          value={spatialValue}
          min={0}
          max={100}
          defaultValue={65}
          displayValue={spatialValue === 0 ? 'Off' : `${spatialValue}%`}
          accentColor="#EED091"
          onChange={(v) => {
            onBatchUpdate({
              spatialEnabled: v > 0,
              spatialMix: v > 0 ? v : params.spatialMix,
              stereoWidth: Math.round(100 + v * 0.55),
              spatialElevation: Math.round(4 + v * 0.28),
            });
          }}
        />

        <RotaryKnob
          label="Concert FX"
          subtitle="Hall reflections & depth"
          value={params.reverbMix}
          min={0}
          max={100}
          defaultValue={0}
          displayValue={
            params.reverbMix === 0
              ? 'Dry'
              : `${params.reverbMix}% · ${params.spatialDepth.toFixed(1)}m`
          }
          accentColor="#D9B36C"
          onChange={(v) => {
            onBatchUpdate({
              reverbMix: v,
              reverbEnv: v > 0 && params.reverbEnv === 'dry' ? 'cathedral' : params.reverbEnv,
              spatialDepth: Number((0.9 + (v / 100) * 4.6).toFixed(1)),
            });
          }}
        />

        <RotaryKnob
          label="Reverb Space"
          subtitle="Acoustic room model"
          value={roomIndex}
          min={0}
          max={ROOM_SPACES.length - 1}
          step={1}
          defaultValue={0}
          displayValue={ROOM_SPACES[roomIndex]?.short || 'Screening'}
          accentColor="#48B884"
          onChange={(idx) => {
            const target = ROOM_SPACES[Math.round(idx)] || ROOM_SPACES[0];
            onBatchUpdate({
              reverbEnv: target.env,
              reverbMix:
                target.env === 'dry'
                  ? 0
                  : params.reverbMix === 0
                    ? target.env === 'cathedral' || target.env === 'stadium'
                      ? 30
                      : 20
                    : params.reverbMix,
            });
          }}
        />

        <RotaryKnob
          label="Dynamic Impact"
          subtitle="Transient punch & LFE"
          value={dynamicImpactValue}
          min={0}
          max={100}
          defaultValue={25}
          displayValue={`${dynamicImpactValue}%`}
          accentColor="#E58F4B"
          onChange={(v) => {
            onBatchUpdate({
              subBassPunch: v,
              subHarmonic: Math.round(v * 0.85),
              clarityAmount: Math.round(Math.min(100, 14 + v * 0.72)),
              exciterDrive: Math.round(Math.min(100, 18 + v * 0.62)),
            });
          }}
        />
      </div>

      {/* Subtle hidden-on-desktop helper kept clean via single readout */}
      <div className="sr-only">Stage depth {concertDepthValue}%</div>
    </div>
  );
}
