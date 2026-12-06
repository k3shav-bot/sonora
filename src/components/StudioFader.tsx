import React from 'react';

interface StudioFaderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  defaultValue?: number;
  formatValue?: (v: number) => string;
  onChange: (value: number) => void;
  accentColor?: string;
  hint?: string;
  disabled?: boolean;
}

export function StudioFader({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  defaultValue,
  formatValue,
  onChange,
  accentColor = '#E5A93B',
  hint,
  disabled = false,
}: StudioFaderProps) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  const display = formatValue
    ? formatValue(value)
    : `${step < 1 ? value.toFixed(1) : Math.round(value)}${unit}`;

  const handleDoubleClick = () => {
    if (!disabled && defaultValue !== undefined) {
      onChange(defaultValue);
    }
  };

  return (
    <div className={`flex flex-col gap-1 ${disabled ? 'opacity-45' : ''}`}>
      <div className="flex items-baseline justify-between gap-2">
        <label className="text-[13px] font-medium text-[#D2D6DF] truncate" title={hint || label}>
          {label}
        </label>
        <button
          type="button"
          onDoubleClick={handleDoubleClick}
          onClick={defaultValue !== undefined ? undefined : undefined}
          title={defaultValue !== undefined ? 'Double-click slider to reset' : undefined}
          className="font-mono text-[12px] tabular-nums text-[#ECEEF2] shrink-0 select-none"
          tabIndex={-1}
        >
          {display}
        </button>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onDoubleClick={handleDoubleClick}
        aria-label={label}
        className="studio-fader"
        style={
          {
            '--fader-pct': `${Math.max(0, Math.min(100, pct))}%`,
            '--fader-color': accentColor,
          } as React.CSSProperties
        }
      />
      {hint && <span className="text-[11px] text-[#7A8291] leading-tight">{hint}</span>}
    </div>
  );
}
