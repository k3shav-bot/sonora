import React, { useRef } from 'react';

interface RotaryKnobProps {
  label: string;
  subtitle?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue: number;
  displayValue: string;
  accentColor?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

const START_ANGLE = -135; // degrees (bottom-left)
const END_ANGLE = 135; // degrees (bottom-right)
const SWEEP = END_ANGLE - START_ANGLE;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export function RotaryKnob({
  label,
  subtitle,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  displayValue,
  accentColor = '#D9B36C',
  disabled = false,
  onChange,
}: RotaryKnobProps) {
  const dragStartRef = useRef<{ y: number; startVal: number } | null>(null);

  const clamped = Math.max(min, Math.min(max, value));
  const norm = max === min ? 0 : (clamped - min) / (max - min);
  const currentAngle = START_ANGLE + norm * SWEEP;

  const snapAndEmit = (raw: number) => {
    const bound = Math.max(min, Math.min(max, raw));
    const snapped = Math.round((bound - min) / step) * step + min;
    const fixed = Number(snapped.toFixed(step < 1 ? 2 : 0));
    onChange(Math.max(min, Math.min(max, fixed)));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { y: e.clientY, startVal: clamped };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || disabled) return;
    const dy = dragStartRef.current.y - e.clientY;
    const sensitivity = e.shiftKey ? 320 : 140;
    const delta = (dy / sensitivity) * (max - min);
    snapAndEmit(dragStartRef.current.startVal + delta);
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    const inc = Math.max(step, (max - min) / 40);
    snapAndEmit(clamped + dir * inc);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      snapAndEmit(clamped + Math.max(step, (max - min) / 25));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      snapAndEmit(clamped - Math.max(step, (max - min) / 25));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChange(min);
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange(max);
    }
  };

  const cx = 48;
  const cy = 48;
  const arcR = 37;
  const ticks = 11;
  const indicatorOuter = polarToCartesian(cx, cy, 24, currentAngle);
  const indicatorInner = polarToCartesian(cx, cy, 13, currentAngle);

  return (
    <div
      className={`flex flex-col items-center gap-1.5 select-none ${
        disabled ? 'opacity-40 pointer-events-none' : ''
      }`}
    >
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clamped}
        aria-valuetext={displayValue}
        title={`${label} — drag up/down to adjust, double-click to reset`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={() => onChange(defaultValue)}
        onWheel={handleWheel}
        onKeyDown={handleKeyDown}
        className="relative w-[84px] h-[84px] sm:w-[92px] sm:h-[92px] touch-none cursor-ns-resize focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D9B36C] rounded-full"
      >
        <svg viewBox="0 0 96 96" className="w-full h-full overflow-visible">
          <defs>
            <radialGradient id={`knob-face-${label.replace(/\s+/g, '')}`} cx="34%" cy="26%" r="76%">
              <stop offset="0%" stopColor="#353946" />
              <stop offset="48%" stopColor="#171922" />
              <stop offset="100%" stopColor="#090A0F" />
            </radialGradient>
            <linearGradient id={`knob-rim-${label.replace(/\s+/g, '')}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="rgba(255,248,230,0.48)" />
              <stop offset="42%" stopColor="rgba(217,179,108,0.18)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0.04)" />
            </linearGradient>
          </defs>

          {/* Outer calibration tick marks */}
          {Array.from({ length: ticks }).map((_, i) => {
            const ang = START_ANGLE + (i / (ticks - 1)) * SWEEP;
            const p1 = polarToCartesian(cx, cy, 43, ang);
            const p2 = polarToCartesian(cx, cy, 46, ang);
            const lit = i / (ticks - 1) <= norm + 0.01 && norm > 0.005;
            return (
              <line
                key={i}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={lit ? accentColor : 'rgba(255,248,232,0.16)'}
                strokeWidth={i === 0 || i === ticks - 1 || i === Math.floor(ticks / 2) ? 1.6 : 1}
                strokeLinecap="round"
              />
            );
          })}

          {/* Track arc */}
          <path
            d={describeArc(cx, cy, arcR, START_ANGLE, END_ANGLE)}
            fill="none"
            stroke="rgba(255,246,228,0.10)"
            strokeWidth="3.5"
            strokeLinecap="round"
          />

          {/* Active champagne gold value arc */}
          {norm > 0.004 && (
            <path
              d={describeArc(cx, cy, arcR, START_ANGLE, currentAngle)}
              fill="none"
              stroke={accentColor}
              strokeWidth="3.5"
              strokeLinecap="round"
              style={{ filter: `drop-shadow(0 0 4px ${accentColor}66)` }}
            />
          )}

          {/* Smoked liquid-glass metallic dial cap */}
          <circle
            cx={cx}
            cy={cy}
            r="28.5"
            fill={`url(#knob-face-${label.replace(/\s+/g, '')})`}
            stroke={`url(#knob-rim-${label.replace(/\s+/g, '')})`}
            strokeWidth="1.25"
          />
          <circle
            cx={cx}
            cy={cy}
            r="23"
            fill="none"
            stroke="rgba(255,250,240,0.06)"
            strokeWidth="1"
          />
          <path
            d="M 27 36 A 24 24 0 0 1 67 34"
            fill="none"
            stroke="rgba(255,252,244,0.16)"
            strokeWidth="1"
            strokeLinecap="round"
          />

          {/* Illuminated pointer notch */}
          <line
            x1={indicatorInner.x}
            y1={indicatorInner.y}
            x2={indicatorOuter.x}
            y2={indicatorOuter.y}
            stroke={norm > 0.004 ? '#F5DFAA' : '#8A867D'}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="text-center leading-tight">
        <div className="font-mono text-[11px] tabular-nums text-[#EED091] font-medium">
          {displayValue}
        </div>
        <div className="text-[12px] font-semibold text-[#F2EFE9] mt-0.5">{label}</div>
        {subtitle && (
          <div className="text-[10px] text-[#8B867C] mt-0.5 max-w-[140px] truncate">{subtitle}</div>
        )}
      </div>
    </div>
  );
}
