/**
 * One-pole parameter smoothing.
 *
 * Applying a parameter change instantly to a running simulation is the visual
 * equivalent of zipper noise in audio: the field snaps and steering feels like
 * flipping switches rather than moving a hand through something. The standard
 * DSP fix is a one-pole lowpass on the parameter value itself.
 *
 *   a = exp(-1 / (tau * rate))
 *   y[n] = y[n-1] + (1 - a) * (target - y[n-1])
 *
 * tau is the time constant in seconds — roughly the time to cover 63% of the
 * distance to a new target. It is the single most feel-determining number in the
 * product, which is why it is exposed in the debug panel rather than buried.
 */

export const DEFAULT_TAU = 0.10;

export class Smoothed {
  private value: number;
  private targetValue: number;
  private a: number;
  private rate: number;
  tau: number;

  constructor(initial: number, tau = DEFAULT_TAU, rate = 60) {
    this.value = initial;
    this.targetValue = initial;
    this.tau = tau;
    this.rate = rate;
    this.a = Smoothed.coeff(tau, rate);
  }

  static coeff(tau: number, rate: number): number {
    if (tau <= 0) return 0;
    return Math.exp(-1 / (tau * rate));
  }

  setTau(tau: number) {
    this.tau = tau;
    this.a = Smoothed.coeff(tau, this.rate);
  }

  setRate(rate: number) {
    this.rate = rate;
    this.a = Smoothed.coeff(this.tau, rate);
  }

  /** Move toward a new value over tau seconds. */
  set target(v: number) { this.targetValue = v; }
  get target() { return this.targetValue; }

  /** Jump immediately — for preset loads and restores, where easing would read
   *  as the system being sluggish rather than alive. */
  snap(v: number) {
    this.value = v;
    this.targetValue = v;
  }

  step(): number {
    this.value = this.targetValue + (this.value - this.targetValue) * this.a;
    // Denormal guard: park on the target once the difference stops mattering.
    if (Math.abs(this.value - this.targetValue) < 1e-7) this.value = this.targetValue;
    return this.value;
  }

  get current() { return this.value; }
  get settled() { return this.value === this.targetValue; }
}

/** A named bank of smoothers, stepped together once per simulation tick. */
export class SmoothedBank<K extends string> {
  private map = new Map<K, Smoothed>();

  constructor(initial: Record<K, number>, tau = DEFAULT_TAU, rate = 60) {
    for (const k of Object.keys(initial) as K[]) {
      this.map.set(k, new Smoothed(initial[k], tau, rate));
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

  setTauAll(tau: number) {
    for (const s of this.map.values()) s.setTau(tau);
  }

  step() {
    for (const s of this.map.values()) s.step();
  }

  snapshot(): Record<K, number> {
    const out = {} as Record<K, number>;
    for (const [k, s] of this.map) out[k] = s.current;
    return out;
  }
}
