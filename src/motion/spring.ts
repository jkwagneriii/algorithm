/**
 * Second-order spring — the one motion model.
 *
 * Everything that moves in this tool goes through this: parameter changes on
 * their way into the field, panels entering and leaving, the palette crossfade,
 * the quality ramp. The failure pattern it replaces is a scattering of CSS
 * transitions and hand-picked bezier curves, where nothing shares a sense of
 * weight because nothing shares a model.
 *
 * Parameterised by perceived behaviour rather than physical constants, because
 * "how fast and how bouncy" is the vocabulary a person actually has:
 *
 *   f  frequency, Hz      how quickly it responds            0.5 – 6.0
 *   z  damping ratio      z<1 overshoots and reads alive,
 *                         z=1 is the fastest approach with
 *                         no overshoot, z>1 reads viscous    0.4 – 1.2
 *   r  initial response   0 eases from rest, 1 matches
 *                         target velocity immediately,
 *                         >1 anticipates, <0 winds up       -1.0 – 2.0
 *
 * The integration is semi-implicit Euler with a stability floor on k2, so a
 * long frame cannot drive the system into oscillation. Constants are derived
 * only when f/z/r change — never per frame.
 */

export interface Response {
  /** Frequency in Hz — speed of response. */
  f: number;
  /** Damping ratio — overshoot behaviour. */
  z: number;
  /** Initial response — 0 eases from rest, 1 matches target velocity. */
  r: number;
}

/**
 * A frame longer than this is a stall, not motion. Integrating it would fling
 * the spring: a 2s background gap at f=3 is six full oscillation periods of
 * accumulated error applied in one step. Clamping trades a small amount of
 * catch-up lag for never producing a visible snap.
 */
export const MAX_DT = 1 / 30;

export class Spring {
  private k1 = 0;
  private k2 = 0;
  private k3 = 0;

  /** Current value and velocity. */
  private y: number;
  private yd = 0;

  /** Previous target, for estimating target velocity when none is supplied. */
  private xPrev: number;

  private res: Response;

  constructor(initial: number, response: Response) {
    this.y = initial;
    this.xPrev = initial;
    this.res = response;
    this.derive();
  }

  get response(): Response { return this.res; }

  setResponse(response: Response) {
    this.res = response;
    this.derive();
  }

  private derive() {
    const { f, z, r } = this.res;
    const w = 2 * Math.PI * f;
    this.k1 = z / (Math.PI * f);
    this.k2 = 1 / (w * w);
    this.k3 = (r * z) / w;
  }

  /**
   * Advance by `dt` seconds toward `x`.
   *
   * `xd` is the target's own velocity. Left out, it is estimated from how far
   * the target moved since the last call — which is what makes the spring track
   * a dragged value without lagging behind it, rather than chasing a position
   * it has already left.
   */
  update(dt: number, x: number, xd?: number): number {
    if (!(dt > 0)) return this.y;
    if (dt > MAX_DT) dt = MAX_DT;

    const tv = xd ?? (x - this.xPrev) / dt;
    this.xPrev = x;

    // Semi-implicit Euler is only conditionally stable, and the condition is a
    // relationship between dt and k2. Rather than substepping — which costs
    // frame time exactly when frame time is already scarce — raise k2 to the
    // point where this dt is stable. The spring goes slightly softer on a long
    // frame instead of exploding.
    const k2s = Math.max(
      this.k2,
      (dt * dt) / 2 + (dt * this.k1) / 2,
      dt * this.k1,
    );

    this.y += dt * this.yd;
    this.yd += (dt * (x + this.k3 * tv - this.y - this.k1 * this.yd)) / k2s;

    return this.y;
  }

  /** Jump to a value with zero velocity. For restores, preset loads, and
   *  returning from a backgrounded tab — anywhere animating would be a lie
   *  about continuity. */
  snap(v: number) {
    this.y = v;
    this.yd = 0;
    this.xPrev = v;
  }

  get current() { return this.y; }
  get velocity() { return this.yd; }

  /** Close enough to `x` that further integration is invisible. Scaled by the
   *  target's magnitude, because this model carries values from 1e-4 (respawn
   *  rate) to 50 (exposure). */
  settledAt(x: number): boolean {
    const scale = Math.max(1, Math.abs(x));
    return Math.abs(this.y - x) < 1e-5 * scale && Math.abs(this.yd) < 1e-4 * scale;
  }
}

// ────────────────────────────────────────────────── analysis helpers ──
// Used by the CSS easing generator and by the token tests. Both need to know
// what a response actually does, and the honest way to answer that is to run it.

/**
 * Fine enough that the sampled peak is the real peak, not a step either side,
 * and fine enough that Euler's own numerical damping stays well under the 10%
 * the audit allows. At 1/2000 the measured overshoot lands ~4% below the closed
 * form; at 1/8000 it is under 1%. Five tokens analysed once at startup, so the
 * cost is a few milliseconds of a load that already waits on a GPU handshake.
 */
const ANALYSIS_DT = 1 / 8000;

export interface StepResponse {
  /** Peak value of a unit step. 1.0 means no overshoot. */
  peak: number;
  /** Fractional overshoot — 0.046 is the 4.6% in the token table. */
  overshoot: number;
  /** Seconds until the response enters ±2% of target and stays there. */
  settle2: number;
  /** Seconds until visually indistinguishable from target (±0.1%). */
  settle: number;
  /** Uniformly spaced samples over `settle`, normalised so the last is exactly 1. */
  curve: number[];
}

/**
 * Run a unit step through a response and measure it.
 *
 * `settle2` is the last exit from the ±2% band, which is the standard
 * definition. Note this is NOT always the 4/(z·omega_n) approximation: where
 * overshoot is smaller than 2% the response never leaves the band once it
 * arrives, and true settling is markedly faster than the approximation.
 */
export function analyse(res: Response, samples = 40): StepResponse {
  const s = new Spring(0, res);
  const dt = ANALYSIS_DT;

  const trace: number[] = [];
  let peak = 0;
  let lastOutside2 = 0;
  let lastOutside = 0;
  let t = 0;

  // Bound the run so a pathological response cannot spin here forever.
  const limit = Math.ceil(20 / dt);
  for (let i = 0; i < limit; i++) {
    const v = s.update(dt, 1, 0);
    t += dt;
    trace.push(v);
    if (v > peak) peak = v;
    const err = Math.abs(v - 1);
    if (err > 0.02) lastOutside2 = t;
    if (err > 0.001) lastOutside = t;
    // Stop once it is done moving, not at a fixed horizon.
    if (err < 1e-4 && Math.abs(s.velocity) < 1e-3 && t > lastOutside) break;
  }

  const settle = lastOutside > 0 ? lastOutside : t;
  const curve: number[] = [];
  const span = Math.max(1, Math.round(settle / dt) - 1);
  for (let i = 0; i < samples; i++) {
    const idx = Math.min(trace.length - 1, Math.round((i / (samples - 1)) * span));
    curve.push(trace[idx]);
  }
  // The transition must land exactly on target; a curve ending at 0.9997 leaves
  // a permanent sub-pixel offset on every animated property.
  curve[curve.length - 1] = 1;

  return {
    peak,
    overshoot: Math.max(0, peak - 1),
    settle2: lastOutside2,
    settle,
    curve,
  };
}
