/**
 * Species presets.
 *
 * Derived from the four behavioural classes in the research corpus, expressed in
 * Jenson "36 Points" form: every parameter is `p1 + p2 * x^p3` where x is local
 * trail intensity. Setting p2 = 0 gives the classic static Jones behaviour; a
 * non-zero p2 lets the environment drive the agent, which is what separates a
 * simulation from a demo.
 *
 * The published constants are STARTING POINTS, not truth. The corpus contradicts
 * itself on decay — one document calls 0.75 a "stable baseline" and two sentences
 * later says anything below 0.80 fades too fast to form networks, while another
 * gives 0.90–0.96. Every number here has been pulled toward the range that
 * actually holds structure and still needs tuning by eye.
 */

const DEG = Math.PI / 180;

/** [p1, p2, p3] — value = p1 + p2 * x^p3 */
export type Curve = readonly [number, number, number];

export interface Species {
  id: string;
  name: string;
  blurb: string;
  sensorDist: Curve;
  sensorAngle: Curve;
  rotAngle: Curve;
  moveDist: Curve;
  decay: number;
  colorDecay: number;
  deposit: number;
  /** How strongly an agent prefers its own role's trail. Drives colour clumping. */
  affinity: number;
  exposure: number;
  contrast: number;
  /** Sharpens role weights before mixing. 1 = linear average (uniformly muddy);
   *  higher lets a locally dominant role win its region, which is what "colour
   *  clumping" actually means. */
  colorSharpen: number;
  /** Per-step probability an agent respawns somewhere new. Prevents the colony
   *  collapsing into a degenerate attractor once trails saturate. */
  respawn: number;
}

export const SPECIES: readonly Species[] = [
  {
    id: 'branching',
    name: 'Branching Networks',
    blurb: 'Interconnected transport webs. The most legible structure — start here.',
    sensorDist:  [9.0, 6.0, 2.0],
    sensorAngle: [22.5 * DEG, -8 * DEG, 1.5],
    rotAngle:    [22.5 * DEG, 10 * DEG, 2.0],
    moveDist:    [1.0, 0.35, 1.0],
    decay: 0.93,
    colorDecay: 0.965,
    deposit: 0.055,
    affinity: 0.35,
    exposure: 1.7,
    contrast: 0.85,
    colorSharpen: 3.0,
    respawn: 0.0016,
  },
  {
    id: 'honeycomb',
    name: 'Honeycomb Lattices',
    blurb: 'Space-filling cellular structure. Slow to settle, very even once it does.',
    sensorDist:  [15.0, 5.0, 2.5],
    sensorAngle: [30 * DEG, -10 * DEG, 1.2],
    rotAngle:    [18 * DEG, 8 * DEG, 2.0],
    moveDist:    [1.1, 0.2, 1.0],
    decay: 0.955,
    colorDecay: 0.975,
    deposit: 0.040,
    affinity: 0.25,
    exposure: 1.5,
    contrast: 0.95,
    colorSharpen: 2.4,
    respawn: 0.0009,
  },
  {
    id: 'spotted',
    name: 'Spotted Arrays',
    blurb: 'Isolated clusters that divide and drift. Sparse, high negative space.',
    sensorDist:  [5.0, 3.0, 3.0],
    sensorAngle: [45 * DEG, 0, 1.0],
    rotAngle:    [45 * DEG, 12 * DEG, 2.5],
    moveDist:    [0.85, 0.4, 1.5],
    decay: 0.905,
    colorDecay: 0.955,
    deposit: 0.075,
    affinity: 0.55,
    exposure: 1.9,
    contrast: 0.8,
    colorSharpen: 4.0,
    respawn: 0.0026,
  },
  {
    id: 'fingerprint',
    name: 'Fingerprint Ribbons',
    blurb: 'Dense undulating ridges. Fills the frame — the least compositional one.',
    sensorDist:  [3.0, 2.5, 2.0],
    sensorAngle: [80 * DEG, -25 * DEG, 1.5],
    rotAngle:    [28 * DEG, 14 * DEG, 2.0],
    moveDist:    [0.9, 0.25, 1.2],
    decay: 0.925,
    colorDecay: 0.96,
    deposit: 0.06,
    affinity: 0.30,
    exposure: 1.6,
    contrast: 0.9,
    colorSharpen: 2.8,
    respawn: 0.0013,
  },
];

export const speciesById = (id: string): Species =>
  SPECIES.find(s => s.id === id) ?? SPECIES[0];

/**
 * Clamp ranges for the raw parameter panel. These are not taste limits — they are
 * the boundaries outside which the simulation dies (trails fade before networks
 * form) or saturates (everything white). The user is free to make ugly things
 * inside them.
 */
export const LIMITS = {
  sensorDist:  { min: 1,   max: 30,  step: 0.1 },
  sensorAngle: { min: 2,   max: 120, step: 0.5 },   // degrees, UI-facing
  rotAngle:    { min: 2,   max: 90,  step: 0.5 },
  moveDist:    { min: 0.2, max: 4,   step: 0.05 },
  decay:       { min: 0.86, max: 0.985, step: 0.001 },
  colorDecay:  { min: 0.90, max: 0.995, step: 0.001 },
  deposit:     { min: 0.01, max: 0.2, step: 0.005 },
  affinity:    { min: 0,    max: 1.2, step: 0.01 },
  exposure:    { min: 0.4,  max: 4,   step: 0.05 },
  contrast:    { min: 0.5,  max: 2.0, step: 0.01 },
  colorSharpen:{ min: 1,    max: 8,   step: 0.1 },
  respawn:     { min: 0,    max: 0.02, step: 0.0001 },
} as const;

export type SpeciesKey = keyof typeof LIMITS;

export interface Limit { min: number; max: number; step: number }

/**
 * Bounds for the raw Jenson grid, derived from LIMITS rather than invented.
 *
 * Over x in [0.001, 1] the curve `p1 + p2*x^p3` is bounded by p1 and p1 + p2, so
 * the same window that bounds the effective value bounds p1 directly and bounds
 * p2 as a signed offset from it. The exponent needs its own bound and is the one
 * that matters most: the shader evaluates pow(clamp(x, 0.001, 1), p3), so a
 * negative p3 of any size produces astronomically large values — at p3 = -20,
 * 0.001^-20 is 1e60, which drives move distance to infinity, agent positions to
 * NaN through wrapf, and NaN into the trail buffer. The field never recovers.
 */
export const CURVE_BASE = {
  sd: LIMITS.sensorDist,
  sa: LIMITS.sensorAngle,
  ra: LIMITS.rotAngle,
  md: LIMITS.moveDist,
} as const;

export type CurveKey = keyof typeof CURVE_BASE;

/** Exponents stay positive. Below ~0.25 the curve is effectively a step. */
export const EXP_LIMIT: Limit = { min: 0.25, max: 4, step: 0.05 };

/** p2 is the amplitude at x = 1, so p1 + p2 must land inside the same window. */
export const p2Range = (lim: Limit, p1: number): Limit =>
  ({ min: lim.min - p1, max: lim.max - p1, step: lim.step });

/** Angle families are stored in radians and scrubbed in degrees. */
export const CURVE_IS_ANGLE: Record<CurveKey, boolean> =
  { sd: false, sa: true, ra: true, md: false };

/**
 * Hard envelope for every flat parameter, in the units the shader receives.
 *
 * The panel already bounds what a user can *ask for*, but asking is not the only
 * way a value moves. Parameters are sprung toward their targets, and a spring
 * carries momentum: reverse a scrub hard enough and the value sails past the
 * target before it comes back. Past the target is past the limit, and for the p3
 * exponents past the limit is the NaN described above — from which the field
 * never returns. So the smoother clamps to this on every step.
 *
 * p2 slots are signed offsets from p1, so their envelope is the full width of
 * the family window in either direction; the panel narrows that to a window that
 * slides with p1, but this only has to stop the flight, not reproduce the rule.
 */
const span = (l: Limit) => l.max - l.min;
const offsetOf = (l: Limit, scale = 1) =>
  ({ min: -span(l) * scale, max: span(l) * scale });
const scaled = (l: Limit, scale = 1) => ({ min: l.min * scale, max: l.max * scale });

export const FLAT_BOUNDS: Record<keyof FlatParams, { min: number; max: number }> = {
  sd0: scaled(LIMITS.sensorDist),        sd1: offsetOf(LIMITS.sensorDist),        sd2: EXP_LIMIT,
  sa0: scaled(LIMITS.sensorAngle, DEG),  sa1: offsetOf(LIMITS.sensorAngle, DEG),  sa2: EXP_LIMIT,
  ra0: scaled(LIMITS.rotAngle, DEG),     ra1: offsetOf(LIMITS.rotAngle, DEG),     ra2: EXP_LIMIT,
  md0: scaled(LIMITS.moveDist),          md1: offsetOf(LIMITS.moveDist),          md2: EXP_LIMIT,
  decay: LIMITS.decay,
  colorDecay: LIMITS.colorDecay,
  deposit: LIMITS.deposit,
  affinity: LIMITS.affinity,
  exposure: LIMITS.exposure,
  contrast: LIMITS.contrast,
  colorSharpen: LIMITS.colorSharpen,
  respawn: LIMITS.respawn,
};

export const CURVE_LABEL: Record<CurveKey, string> = {
  sd: 'sensor dist', sa: 'sensor angle', ra: 'rotation', md: 'move dist',
};

/**
 * Default steer target: the next species, wrapping. Pairs Branching with
 * Honeycomb (a structural morph) and Spotted with Fingerprint (a density one),
 * so holding the pointer does something legible before the user has configured
 * anything.
 */
export function defaultSteerFor(id: string): string {
  const i = SPECIES.findIndex(s => s.id === id);
  return SPECIES[(Math.max(0, i) + 1) % SPECIES.length].id;
}

/** Flat scalar view of a species, for smoothing and for the parameter panel.
 *
 *  Declared as a `type` (not `interface`) so it is structurally assignable to
 *  `Record<string, number>` — the boundary shape SessionState uses to hold
 *  either Physarum or reaction-diffusion params in the same field. */
export type FlatParams = {
  sd0: number; sd1: number; sd2: number;
  sa0: number; sa1: number; sa2: number;
  ra0: number; ra1: number; ra2: number;
  md0: number; md1: number; md2: number;
  decay: number; colorDecay: number; deposit: number;
  affinity: number; exposure: number; contrast: number; colorSharpen: number;
  respawn: number;
};

export function flatten(s: Species): FlatParams {
  return {
    sd0: s.sensorDist[0],  sd1: s.sensorDist[1],  sd2: s.sensorDist[2],
    sa0: s.sensorAngle[0], sa1: s.sensorAngle[1], sa2: s.sensorAngle[2],
    ra0: s.rotAngle[0],    ra1: s.rotAngle[1],    ra2: s.rotAngle[2],
    md0: s.moveDist[0],    md1: s.moveDist[1],    md2: s.moveDist[2],
    decay: s.decay, colorDecay: s.colorDecay, deposit: s.deposit,
    affinity: s.affinity, exposure: s.exposure, contrast: s.contrast,
    colorSharpen: s.colorSharpen, respawn: s.respawn,
  };
}

export const FLAT_KEYS = Object.keys(flatten(SPECIES[0])) as (keyof FlatParams)[];
