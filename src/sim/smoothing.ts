/**
 * Parameter smoothing for the simulation.
 *
 * Applying a parameter change instantly to a running simulation is the visual
 * equivalent of zipper noise in audio: the field snaps and steering feels like
 * flipping switches rather than moving a hand through something. So parameters
 * are sprung toward their targets rather than assigned.
 *
 * This used to be a one-pole lowpass. It is now the same second-order spring the
 * rest of the tool uses (motion/spring.ts), for one reason: a first-order filter
 * cannot express weight. It has exactly one shape — exponential decay — so the
 * only thing a user could tune was how long it took, never how it felt arriving.
 *
 * Two deliberate departures from the general motion model:
 *
 *  1. This steps on SIM TIME, not wall clock. Every other spring in the tool
 *     uses wall-clock dt (see motion/driver.ts). This one cannot: the same seed
 *     and the same inputs have to replay to the same pixels, and a parameter
 *     ramp whose shape depends on the frame rate of the machine that recorded it
 *     is not reproducible. Fixed dt is the price of the share link.
 *
 *  2. Damping is pinned at or above critical (z >= 1). Overshoot here is not a
 *     flourish, it is a value leaving its legal range: decay above 1.0 is a field
 *     that grows without bound, and a p3 exponent below zero is NaN the field
 *     never comes back from. The audit's own rule agrees — a value the user is
 *     setting must not overshoot — so this costs nothing.
 *
 * Clamping to FLAT_BOUNDS on every step is the belt to that braces: z >= 1 has
 * no overshoot from rest, but a spring reversed mid-flight still carries
 * momentum through its target.
 */

import { Spring, type Response } from '../motion/spring';

/** Sim parameters are never allowed to overshoot; see note 2 above. */
export const SIM_Z = 1.0;

/**
 * Default frequency, in Hz.
 *
 * This is the single most feel-determining number in the product, which is why
 * it is tunable and travels in the share link rather than being buried here.
 *
 * 3.0Hz puts a parameter change inside 2% of its target in about 310ms. That is
 * slower than the 40-60ms attack the motion audit asks of a continuous
 * parameter, and the difference is deliberate: that figure is a floor against
 * instantaneous jumps on discrete input, and this tool wants noticeably more
 * than the floor. Steering a colony should feel like leaning on something. What
 * the audit actually forbids — input whose visual acknowledgment is delayed —
 * does not happen here, because the readout commits immediately and only the
 * value travelling into the field is sprung.
 */
export const DEFAULT_F = 3.0;

export const simResponse = (f: number, z: number = SIM_Z): Response =>
  ({ f, z: Math.max(1, z), r: 0 });

export interface Bounds { min: number; max: number }

export class Smoothed {
  private spring: Spring;
  private targetValue: number;
  private bounds?: Bounds;

  constructor(initial: number, response: Response, bounds?: Bounds) {
    this.spring = new Spring(initial, response);
    this.targetValue = initial;
    this.bounds = bounds;
  }

  setResponse(r: Response) { this.spring.setResponse(r); }

  /** Move toward a new value. */
  set target(v: number) { this.targetValue = v; }
  get target() { return this.targetValue; }

  /** Jump immediately — for preset loads and restores, where easing would read
   *  as the system being sluggish rather than alive. */
  snap(v: number) {
    this.spring.snap(v);
    this.targetValue = v;
  }

  /** Advance one fixed simulation tick. */
  step(dt: number): number {
    let v = this.spring.update(dt, this.targetValue, 0);
    if (this.bounds) {
      const c = Math.min(this.bounds.max, Math.max(this.bounds.min, v));
      // Re-seat the spring on the clamp rather than only clamping the output,
      // so a value pinned at a bound does not keep accumulating velocity into
      // it and then leap when the target finally moves away.
      if (c !== v) { this.spring.snap(c); v = c; }
    }
    return v;
  }

  get current() { return this.spring.current; }
  get settled() { return this.spring.settledAt(this.targetValue); }
}

/** A named bank of smoothers, stepped together once per simulation tick. */
export class SmoothedBank<K extends string> {
  private map = new Map<K, Smoothed>();

  constructor(
    initial: Record<K, number>,
    response: Response,
    bounds?: Partial<Record<K, Bounds>>,
  ) {
    for (const k of Object.keys(initial) as K[]) {
      this.map.set(k, new Smoothed(initial[k], response, bounds?.[k]));
    }
  }

  get(k: K): Smoothed {
    const s = this.map.get(k);
    if (!s) throw new Error(`unknown smoothed parameter: ${k}`);
    return s;
  }

  setTarget(k: K, v: number) { this.get(k).target = v; }
  value(k: K): number { return this.get(k).current; }

  snapAll(values: Partial<Record<K, number>>) {
    for (const k of Object.keys(values) as K[]) {
      const v = values[k];
      if (v !== undefined) this.get(k).snap(v);
    }
  }

  setResponseAll(r: Response) {
    for (const s of this.map.values()) s.setResponse(r);
  }

  step(dt: number) {
    for (const s of this.map.values()) s.step(dt);
  }

  snapshot(): Record<K, number> {
    const out = {} as Record<K, number>;
    for (const [k, s] of this.map) out[k] = s.current;
    return out;
  }

  /** True once every parameter has arrived. Used to tell "the field is still
   *  absorbing a change" from "the field is settling on its own". */
  get settled(): boolean {
    for (const s of this.map.values()) if (!s.settled) return false;
    return true;
  }
}
