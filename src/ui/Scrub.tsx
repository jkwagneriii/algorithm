import { useCallback, useEffect, useRef, useState } from 'react';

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
 *
 * Two things keep the handle stuck to the cursor:
 *
 * 1. While dragging, the number shown comes from a local ref written straight
 *    out to the DOM, not from the `value` prop. The prop makes a round trip
 *    through App's session state and back down; on a 120Hz trackpad that is a
 *    re-render of the panel per pointer event, and the readout visibly trails
 *    the hand. A dragged control that lags its cursor is the one latency defect
 *    a user cannot help noticing, because they are staring right at it.
 *
 * 2. `onChange` is coalesced to one call per frame. Pointer events arrive faster
 *    than frames and every extra call is a React commit that renders nothing new.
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
  const readout = useRef<HTMLSpanElement | null>(null);

  /** Latest value produced by the gesture, awaiting its frame. */
  const pending = useRef<number | null>(null);
  const raf = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const quant = (v: number) => Math.round(v / step) * step;
  const show = (v: number) =>
    (format ? format(v) : v.toFixed(step < 0.01 ? 3 : step < 1 ? 2 : 0));

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  /** Paint the new number now; tell React about it on the next frame. */
  const emit = useCallback((v: number) => {
    pending.current = v;
    if (readout.current) readout.current.textContent = show(v);
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const next = pending.current;
      pending.current = null;
      if (next !== null) onChangeRef.current(next);
    });
    // `show` closes over format/step, both stable for the life of a control.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [format, step]);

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
    emit(clamp(quant(next)));
  }, [dragging, min, max, step, curve, emit]);

  const end = useCallback(() => {
    setDragging(false);
    // Flush whatever the last frame did not carry, so the committed value is
    // exactly where the gesture stopped rather than up to one frame behind.
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    const last = pending.current;
    pending.current = null;
    if (last !== null) onChangeRef.current(last);
  }, []);

  return (
    <label className={'scrub' + (dragging ? ' dragging' : '')}>
      <span className="scrub-label">{label}</span>
      <span
        ref={readout}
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
            e.preventDefault(); emit(clamp(quant(value + step * big)));
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault(); emit(clamp(quant(value - step * big)));
          }
        }}
      >
        {show(value)}
      </span>
    </label>
  );
}
