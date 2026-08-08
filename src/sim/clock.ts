/**
 * Fixed-timestep accumulator.
 *
 * Variable timestep breaks deterministic reproduction: the same seed and the same
 * recorded input must replay to the same pixels, and that is impossible if step
 * size depends on how fast the machine happened to be running. So simulation runs
 * at a fixed rate and rendering happens at whatever rate the display allows.
 *
 * The virtual clock mode drives the develop pass, where we advance simulation time
 * without any relationship to wall clock.
 */

export const SIM_HZ = 60;
export const SIM_DT = 1 / SIM_HZ;

/** Never simulate more than this many steps in one frame — prevents a spiral of
 *  death where a slow frame schedules more work, making the next frame slower. */
const MAX_STEPS_PER_FRAME = 3;

export class Clock {
  private accumulator = 0;
  private last = 0;
  private started = false;

  /** Simulation steps elapsed since start. The canonical time index. */
  step = 0;

  /** Returns how many fixed steps to run this frame. */
  advance(nowMs: number): number {
    if (!this.started) {
      this.started = true;
      this.last = nowMs;
      return 1;
    }

    let dt = (nowMs - this.last) / 1000;
    this.last = nowMs;

    // A tab that was backgrounded returns a huge dt; clamp rather than catch up.
    if (dt > 0.25) dt = SIM_DT;

    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= SIM_DT && steps < MAX_STEPS_PER_FRAME) {
      this.accumulator -= SIM_DT;
      steps++;
    }
    if (this.accumulator > SIM_DT * MAX_STEPS_PER_FRAME) this.accumulator = 0;

    this.step += steps;
    return steps;
  }

  reset() {
    this.accumulator = 0;
    this.started = false;
    this.step = 0;
  }
}

/** Rolling frame-time statistics. Median is used for quality decisions because a
 *  mean is dragged around by single-frame hitches that no one perceives. */
export class FrameTimer {
  private samples: number[] = [];
  private lastMs = 0;
  private cap: number;

  constructor(window = 90) {
    this.cap = window;
  }

  mark(nowMs: number) {
    if (this.lastMs > 0) {
      const dt = nowMs - this.lastMs;
      if (dt > 0 && dt < 500) {
        this.samples.push(dt);
        if (this.samples.length > this.cap) this.samples.shift();
      }
    }
    this.lastMs = nowMs;
  }

  get count() { return this.samples.length; }

  percentile(p: number): number {
    if (!this.samples.length) return 0;
    const s = [...this.samples].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(s.length * p))];
  }

  get median() { return this.percentile(0.5); }
  get p95() { return this.percentile(0.95); }
  get fps() { const m = this.median; return m > 0 ? 1000 / m : 0; }

  clear() { this.samples = []; this.lastMs = 0; }
}
