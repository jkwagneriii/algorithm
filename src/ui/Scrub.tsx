import { useCallback, useRef, useState } from 'react';

/**
 * Drag-to-scrub numeric control.
 *
 * Not a slider. A slider forces a trade between range and precision — its travel
 * is fixed, so wide range means coarse control. Scrubbing has no travel limit:
 * keep dragging and keep going. Shift drags fine, Alt drags coarse.
 *
 * The mapping is non-linear by default (`curve` > 1), so the interesting part of
 * the range occupies the middle of the gesture instead of being crushed into the
 * first few pixels — the same power-law reasoning the corpus applies to agent
 * behaviour, applied to the control surface.
 */
export function Scrub({
  label, value, min, max, step, onChange, format, curve = 1,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  curve?: number;
}) {
  const [dragging, setDragging] = useState(false);
  const start = useRef({ x: 0, v: 0 });

  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const quant = (v: number) => Math.round(v / step) * step;

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, v: value };
    setDragging(true);
  }, [value]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - start.current.x;
    const fine = e.shiftKey ? 0.2 : e.altKey ? 4 : 1;
    // Normalised position, warped so precision concentrates where it matters.
    const span = max - min;
    const t = (start.current.v - min) / span;
    const warped = Math.pow(Math.max(t, 0), 1 / curve) + (dx / 320) * fine;
    const next = min + Math.pow(Math.max(warped, 0), curve) * span;
    onChange(clamp(quant(next)));
  }, [dragging, min, max, step, curve, onChange]);

  const end = useCallback(() => setDragging(false), []);

  return (
    <label className={'scrub' + (dragging ? ' dragging' : '')}>
      <span className="scrub-label">{label}</span>
      <span
        className="scrub-value"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyDown={(e) => {
          const big = e.shiftKey ? 10 : 1;
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault(); onChange(clamp(quant(value + step * big)));
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault(); onChange(clamp(quant(value - step * big)));
          }
        }}
      >
        {format ? format(value) : value.toFixed(step < 0.01 ? 3 : step < 1 ? 2 : 0)}
      </span>
    </label>
  );
}
