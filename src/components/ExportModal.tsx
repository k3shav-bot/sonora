import { useState } from 'react';
import { X, Download, Loader2 } from 'lucide-react';
import { BitDepth, InputMode, TargetSampleRate } from '../types/audio';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  inputMode: InputMode;
  trackName: string;
  targetRate: TargetSampleRate;
  onChangeTargetRate: (rate: TargetSampleRate) => void;
  bitDepth: BitDepth;
  onChangeBitDepth: (depth: BitDepth) => void;
  onRenderOffline: (applyEnhancement: boolean) => Promise<void>;
  lastRecordingUrl: string | null;
  lastRecordingName: string | null;
}

const RATES: TargetSampleRate[] = [44100, 48000, 96000];
const DEPTHS: BitDepth[] = [16, 24];

export function ExportModal({
  open,
  onClose,
  inputMode,
  trackName,
  targetRate,
  onChangeTargetRate,
  bitDepth,
  onChangeBitDepth,
  onRenderOffline,
  lastRecordingUrl,
  lastRecordingName,
}: ExportModalProps) {
  const [rendering, setRendering] = useState<'enhanced' | 'raw' | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleRender = async (applyEnhancement: boolean) => {
    setError(null);
    setRendering(applyEnhancement ? 'enhanced' : 'raw');
    try {
      await onRenderOffline(applyEnhancement);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to render WAV file.');
    } finally {
      setRendering(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl theater-panel text-[#F4F1EA] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <h2 id="export-modal-title" className="text-[16px] font-semibold tracking-wide">
            Export Cinematic WAV
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="p-1.5 rounded-lg text-[#A49F95] hover:text-[#F4F1EA] hover:bg-white/[0.08] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-5">
          {inputMode !== 'live' && inputMode !== 'stream' && inputMode !== 'direct' ? (
            <>
              <div className="text-[12px] text-[#9299A6]">
                Source track: <span className="text-[#ECEEF2] font-medium">{trackName}</span>
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-[12px] font-medium text-[#C5CBD6]">
                  Target upscale sample rate
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded bg-[#0E1014] border border-[#222630]">
                  {RATES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => onChangeTargetRate(r)}
                      className={`py-2 px-2 rounded text-[12px] font-mono tabular-nums transition-colors ${
                        targetRate === r
                          ? 'bg-[#222631] text-[#E5A93B] font-medium'
                          : 'text-[#9299A6] hover:text-[#ECEEF2]'
                      }`}
                    >
                      {(r / 1000).toFixed(1)} kHz
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-[12px] font-medium text-[#C5CBD6]">PCM bit depth</span>
                <div className="grid grid-cols-2 gap-1 p-1 rounded bg-[#0E1014] border border-[#222630]">
                  {DEPTHS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => onChangeBitDepth(d)}
                      className={`py-2 px-2 rounded text-[12px] font-mono tabular-nums transition-colors ${
                        bitDepth === d
                          ? 'bg-[#222631] text-[#E5A93B] font-medium'
                          : 'text-[#9299A6] hover:text-[#ECEEF2]'
                      }`}
                    >
                      {d}-bit PCM
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-[#e6c88a]/20 bg-[#121118] px-3 py-2.5 text-[11px] leading-relaxed text-[#b9ae98]">
                <div className="font-mono text-[10px] font-semibold tracking-wider text-[#eed091] uppercase">
                  HyperAcoustic 2.0 Offline Export Disclosure
                </div>
                <p className="mt-1">
                  Includes: active denoising, 32-band EQ, SARE 2.0 16-speaker virtual cinema (current seat, 3-band bass, LR4 crossover, image-source reflections &amp; reverb tail), headphone calibration, and 5 ms look-ahead peak limiter.
                </p>
                <p className="mt-1 text-[10px] text-[#8f8470]">
                  Not animated offline: live 8D auto-orbit movement, live noise-floor learning, or custom BRIR files whose sample rate differs from the chosen export rate.
                </p>
              </div>

              {error && (
                <p className="text-[12px] text-[#E05A4F]" role="alert">
                  {error}
                </p>
              )}

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  disabled={rendering !== null}
                  onClick={() => handleRender(true)}
                  className="w-full py-2.5 px-4 rounded bg-[#E5A93B] hover:bg-[#EEB852] disabled:opacity-60 text-[#0C0D0F] text-[13px] font-semibold transition-colors inline-flex items-center justify-center gap-2"
                >
                  {rendering === 'enhanced' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>
                    {rendering === 'enhanced' ? 'Rendering upscaled WAV...' : 'Download Enhanced WAV'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={rendering !== null}
                  onClick={() => handleRender(false)}
                  className="w-full py-2 px-4 rounded bg-[#1A1D23] hover:bg-[#232731] border border-[#2C313D] text-[12px] font-medium text-[#C5CBD6] hover:text-[#ECEEF2] transition-colors inline-flex items-center justify-center gap-2"
                >
                  {rendering === 'raw' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                  <span>Download Raw Reference WAV</span>
                </button>
              </div>
            </>
          ) : (
            <div className="text-[13px] text-[#9299A6] leading-relaxed">
              In Live Input mode, use the <span className="text-[#ECEEF2] font-medium">Record</span> button in the transport bar to capture processed audio directly to a lossless WAV file.
            </div>
          )}

          {lastRecordingUrl && (
            <div className="pt-4 border-t border-[#1D2027] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] font-medium text-[#ECEEF2] truncate">
                  {lastRecordingName || 'Live session capture.wav'}
                </p>
                <p className="text-[11px] text-[#7A8291]">Latest real-time recording</p>
              </div>
              <a
                href={lastRecordingUrl}
                download={lastRecordingName || 'sonora-live-recording.wav'}
                className="py-1.5 px-3 rounded bg-[#1F232C] hover:bg-[#2A2F3B] border border-[#323846] text-[12px] font-medium text-[#ECEEF2] inline-flex items-center gap-1.5 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Save
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
