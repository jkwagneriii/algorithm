/**
 * Deterministic PRNG. `Math.random()` is not seedable and is hardware-dependent,
 * so it appears nowhere in this codebase. The one place fresh entropy is wanted —
 * minting a new seed — uses crypto.getRandomValues instead, which keeps every
 * consumer of a seed reproducible from the seed string alone.
 *
 * cyrb128 hashes a seed string into four 32-bit words; sfc32 (Simple Fast Counter,
 * 128-bit state) consumes them. Chosen over Mulberry32 for statistical rigour —
 * we generate a great many draws per frame and bias would show up as visible
 * structure in the spawn distribution.
 */

export type Rng = () => number;

export function cyrb128(seed: string): [number, number, number, number] {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  return [
    (h1 ^ h2 ^ h3 ^ h4) >>> 0,
    (h2 ^ h1) >>> 0,
    (h3 ^ h1) >>> 0,
    (h4 ^ h1) >>> 0,
  ];
}

export function sfc32(a: number, b: number, c: number, d: number): Rng {
  return function () {
    a |= 0; b |= 0; c |= 0; d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

export function rngFromSeed(seed: string): Rng {
  const [a, b, c, d] = cyrb128(seed);
  const r = sfc32(a, b, c, d);
  // sfc32 wants a short warm-up before its output is well distributed
  for (let i = 0; i < 12; i++) r();
  return r;
}

/** Uniform in [min, max). */
export const range = (r: Rng, min: number, max: number) => min + r() * (max - min);

/** Integer in [0, n). */
export const int = (r: Rng, n: number) => Math.floor(r() * n) % n;

/**
 * Box-Muller normal deviate. The corpus is explicit that uniform randomness is
 * the primary cause of "cheap"-looking output; Gaussian and Pareto shaping give
 * the rhythm that flat distributions lack.
 */
export function gaussian(r: Rng, mean = 0, sd = 1): number {
  let u = 0, v = 0;
  while (u === 0) u = r();
  while (v === 0) v = r();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Pareto-ish long tail: mostly small values, rare large anomalies.
 * `alpha` higher = shorter tail.
 */
export function pareto(r: Rng, alpha = 1.6): number {
  return Math.pow(1 - r(), -1 / alpha) - 1;
}

/**
 * Power-shaped unit value. The corpus's `y <- y^1.5` remap: concentrates
 * density and creates focal points instead of a flat field.
 */
export const shaped = (r: Rng, power = 1.5) => Math.pow(r(), power);

/**
 * Mint a fresh seed.
 *
 * Word pairs rather than hex, because the point of a seed here is that it can be
 * said out loud, written on a print, and typed back in. The vocabulary is drawn
 * from the same register as the palettes — materials and marks, not fantasy.
 */
const SEED_A = [
  'iron', 'chalk', 'amber', 'slate', 'copper', 'ash', 'linen', 'ochre',
  'cobalt', 'bone', 'moss', 'salt', 'ember', 'clay', 'indigo', 'quartz',
];
const SEED_B = [
  'bloom', 'ridge', 'lattice', 'drift', 'vein', 'thicket', 'basin', 'span',
  'furrow', 'spire', 'delta', 'fold', 'weave', 'hollow', 'braid', 'shoal',
];

export function newSeed(): string {
  const r = new Uint32Array(3);
  crypto.getRandomValues(r);
  const a = SEED_A[r[0] % SEED_A.length];
  const b = SEED_B[r[1] % SEED_B.length];
  return `${a}-${b}-${r[2] % 100}`;
}

/** Weighted pick. Weights need not be normalised. */
export function weighted<T>(r: Rng, items: readonly T[], weights: readonly number[]): T {
  let total = 0;
  for (const w of weights) total += w;
  let x = r() * total;
  for (let i = 0; i < items.length; i++) {
    x -= weights[i];
    if (x <= 0) return items[i];
  }
  return items[items.length - 1];
}
