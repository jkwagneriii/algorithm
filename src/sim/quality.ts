/**
 * Adaptive quality governor.
 *
 * Phase 0 measured, on Intel UHD 630 integrated graphics:
 *
 *   trail map   agents      ms/step
 *   1920x1080   250,000     5.05     <- diffuse floor, agents nearly free
 *   1920x1080   1,000,000   7.44
 *   1920x1080   2,000,000  10.68
 *    960x540    250,000     1.82
 *    960x540    2,000,000   6.13
 *
 * Two facts drive the design:
 *
 * 1. The diffuse pass is a FIXED FLOOR that scales with map area and dominates
 *    below ~500k agents. Trail resolution is the strong lever — not particle
 *    count, which is how the research corpus framed it.
 *
 * 2. Changing trail resolution means reallocating the trail buffers, which
 *    destroys the field. That is a visible reset and unacceptable mid-session.
 *
 * So: resolution is chosen ONCE at startup from a short calibration bench, and
 * only agent count adapts at runtime. Strong lever where it is free, weak lever
 * where it has to be dynamic.
 */

export interface ResTier {
  name: string;
  width: number;
  height: number;
}

/** Ordered best-first. Aspect ratio held at 16:9; the plate is cropped from this. */
export const RES_TIERS: readonly ResTier[] = [
  { name: 'high',   width: 1920, height: 1080 },
  { name: 'mid',    width: 1440, height: 810  },
  { name: 'low',    width: 1280, height: 720  },
  { name: 'potato', width: 960,  height: 540  },
  { name: 'floor',  width: 720,  height: 405  },
];

export const AGENT_MIN = 120_000;
export const AGENT_MAX = 2_000_000;

/** Target for the simulation portion of the frame. The rest of the 16.7ms goes to
 *  render, composite, and whatever the browser feels like doing. Deliberately
 *  conservative — this has to hold on weak integrated GPUs. */
export const SIM_BUDGET_MS = 8.0;

/** Above this we are actively dropping frames and must shed work immediately. */
export const SIM_PANIC_MS = 13.0;

export interface CalibrationResult {
  tier: ResTier;
  agents: number;
  measured: { width: number; height: number; agents: number; msPerStep: number }[];
}

/**
 * Pick a starting resolution tier and agent count from measured step cost.
 *
 * `probe` runs one real simulation step batch at the given size and returns
 * ms/step. We walk tiers best-first and take the first that leaves headroom at a
 * conservative agent count, then estimate how many agents fit in what is left.
 */
export async function calibrate(
  probe: (width: number, height: number, agents: number) => Promise<number>,
  opts: { maxTier?: number; probeAgents?: number } = {},
): Promise<CalibrationResult> {
  const probeAgents = opts.probeAgents ?? 250_000;
  const start = opts.maxTier ?? 0;
  const measured: CalibrationResult['measured'] = [];

  for (let i = start; i < RES_TIERS.length; i++) {
    const tier = RES_TIERS[i];
    const ms = await probe(tier.width, tier.height, probeAgents);
    measured.push({ width: tier.width, height: tier.height, agents: probeAgents, msPerStep: ms });

    // Reject a tier whose diffuse floor alone eats most of the budget.
    if (ms > SIM_BUDGET_MS * 0.95 && i < RES_TIERS.length - 1) continue;

    // Marginal agent cost, derived from the measured point. Agents below the
    // floor are nearly free, so this is deliberately pessimistic.
    const headroom = Math.max(0, SIM_BUDGET_MS - ms);
    const perAgentMs = ms / probeAgents * 0.55;
    const extra = perAgentMs > 0 ? Math.floor(headroom / perAgentMs) : AGENT_MAX;

    const agents = clampAgents(probeAgents + extra);
    return { tier, agents, measured };
  }

  return {
    tier: RES_TIERS[RES_TIERS.length - 1],
    agents: AGENT_MIN,
    measured,
  };
}

export const clampAgents = (n: number) =>
  Math.max(AGENT_MIN, Math.min(AGENT_MAX, Math.round(n / 1000) * 1000));

/**
 * Runtime agent-count governor.
 *
 * Asymmetric on purpose: shed work fast, add work slowly. A user who dips below
 * 60fps notices immediately; a user running at 70fps does not notice that they
 * could have had more agents. Hysteresis plus a cooldown keeps it from hunting.
 */
export class QualityGovernor {
  private cooldown = 0;
  private consecutiveGood = 0;

  /**
   * The ceiling defaults to the starting count, not AGENT_MAX. The engine only
   * ever seeds agent state up to the ceiling, so a governor allowed to ramp past
   * it would dispatch over uninitialised buffer memory — every one of those
   * agents reads position (0,0), angle 0, role 0, which deposits a hard bright
   * blob at the map origin. Making "never exceed what you started with" the
   * default keeps that impossible by construction rather than by remembering to
   * call setCeiling().
   */
  constructor(
    public agents: number,
    private ceilingValue: number = agents,
  ) {}

  get ceiling() { return this.ceilingValue; }

  setCeiling(n: number) {
    this.ceilingValue = clampAgents(n);
    if (this.agents > this.ceilingValue) this.agents = this.ceilingValue;
  }

  /**
   * @param medianFrameMs rolling median FRAME time, not sim time — what the user
   *   actually experiences, including render and composite.
   * @returns true if the agent count changed.
   */
  update(medianFrameMs: number, samples: number): boolean {
    if (samples < 30) return false;
    if (this.cooldown > 0) { this.cooldown--; return false; }

    const before = this.agents;

    if (medianFrameMs > 20.0) {
      // Missing 60fps badly — cut hard and immediately.
      this.agents = clampAgents(this.agents * 0.6);
      this.consecutiveGood = 0;
      this.cooldown = 90;
    } else if (medianFrameMs > 17.5) {
      this.agents = clampAgents(this.agents * 0.85);
      this.consecutiveGood = 0;
      this.cooldown = 90;
    } else if (medianFrameMs < 14.5) {
      // Comfortably inside budget. Ramp cautiously, and only after sustained calm.
      this.consecutiveGood++;
      if (this.consecutiveGood >= 4) {
        this.agents = clampAgents(Math.min(this.ceilingValue, this.agents * 1.12));
        this.consecutiveGood = 0;
        this.cooldown = 150;
      }
    } else {
      this.consecutiveGood = 0;
    }

    return this.agents !== before;
  }
}
