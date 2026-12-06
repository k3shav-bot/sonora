import React from 'react';

interface WaveformScrubberProps {
  peaks: number[];
  currentTime: number;
  duration: number;
  onSeek: (time: number) => void;
  isBypassed: boolean;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function WaveformScrubber({
  peaks,
  currentTime,
  duration,
  onSeek,
  isBypassed,
}: WaveformScrubberProps) {
  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  return (
    <div className="flex items-center gap-3 w-full">
      <span className="font-mono text-[11px] tabular-nums text-[#9299A6] w-9 text-right shrink-0">
        {formatTime(currentTime)}
      </span>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Audio playback position"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(currentTime)}
        onClick={handleClick}
        onKeyDown={(e) => {
          if (duration <= 0) return;
          if (e.key === 'ArrowRight') onSeek(Math.min(duration, currentTime + 2));
          if (e.key === 'ArrowLeft') onSeek(Math.max(0, currentTime - 2));
        }}
        className="relative flex-1 h-9 flex items-center gap-[1.5px] px-1 rounded bg-[#0E1014] border border-[#222630] cursor-pointer overflow-hidden focus-visible:outline-2 focus-visible:outline-[#E5A93B]"
      >
        {peaks.length > 0 ? (
          peaks.map((peak, idx) => {
            const barPos = idx / peaks.length;
            const passed = barPos <= progress;
            const barH = Math.max(12, Math.min(92, peak * 100));
            return (
              <div
                key={idx}
                className="flex-1 rounded-[1px]"
                style={{
                  height: `${barH}%`,
                  backgroundColor: passed
                    ? isBypassed
                      ? '#8AA5C2'
                      : '#E5A93B'
                    : '#2E3440',
                }}
              />
            );
          })
        ) : (
          <div className="w-full h-px bg-[#262A33]" />
        )}
        {duration > 0 && (
          <div
            className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-[#ECEEF2]"
            style={{ left: `${progress * 100}%` }}
          />
        )}
      </div>
      <span className="font-mono text-[11px] tabular-nums text-[#9299A6] w-9 shrink-0">
        {formatTime(duration)}
      </span>
    </div>
  );
}
