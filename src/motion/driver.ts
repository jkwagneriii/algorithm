/**
 * The motion clock.
 *
 * Deliberately a second rAF loop, separate from the engine's. The simulation
 * runs on a fixed 60Hz accumulator because determinism requires it — the same
 * seed and the same inputs must replay to the same pixels — and it deliberately
 * falls behind wall clock under load rather than taking larger steps. Motion
 * must not inherit that: a panel that opens more slowly because the GPU is busy
 * is the tool feeling broken, not the tool being honest. So motion is driven by
 * wall-clock time here, and the sim is driven by sim time over in clock.ts.
 *
 * The loop only runs while something is actually moving. An idle tool costs no
 * frames.
 */

import { Spring, type Response } from './spring';

/** A value that springs toward its target on the wall clock. */
export class Driven {
  private s: Spring;
  private x: number;
  private onChange?: (v: number) => void;

  constructor(initial: number, response: Response, onChange?: (v: number) => void) {
    this.s = new Spring(initial, response);
    this.x = initial;
    this.onChange = onChange;
  }

  get target() { return this.x; }
  set target(v: number) {
    if (v === this.x) return;
    this.x = v;
    wake(this);
  }

  get current() { return this.s.current; }
  get settled() { return this.s.settledAt(this.x); }

  setResponse(r: Response) { this.s.setResponse(r); }

  /** Arrive immediately, with no velocity. */
  snap(v: number) {
    this.x = v;
    this.s.snap(v);
    this.onChange?.(v);
    active.delete(this);
  }

  /** Arrive immediately wherever the target currently is. */
  snapToTarget() { this.snap(this.x); }

  /** @internal — returns false once there is nothing left to integrate. */
  tick(dt: number): boolean {
    const v = this.s.update(dt, this.x, 0);
    this.onChange?.(v);
    return !this.s.settledAt(this.x);
  }
}

// ─────────────────────────────────────────────────────────── loop ──

const active = new Set<Driven>();
let raf = 0;
let last = 0;

function wake(d: Driven) {
  active.add(d);
  if (raf || typeof requestAnimationFrame === 'undefined') return;
  last = 0;
  raf = requestAnimationFrame(frame);
}

function frame(now: number) {
  // First frame after waking has no previous timestamp to difference against.
  // Assume one 60Hz tick rather than integrating a garbage dt.
  const dt = last ? (now - last) / 1000 : 1 / 60;
  last = now;

  for (const d of active) {
    if (!d.tick(dt)) active.delete(d);
  }

  raf = active.size ? requestAnimationFrame(frame) : 0;
}

/**
 * Everything in flight arrives now.
 *
 * A tab that has been backgrounded for a minute has a minute of motion queued
 * against targets the user set before they left. Animating that on return is
 * the tool replaying its own history at them; the truthful thing is to already
 * be where they left it heading.
 */
export function snapAllMotion() {
  for (const d of [...active]) d.snapToTarget();
  active.clear();
  last = 0;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', snapAllMotion);
}
