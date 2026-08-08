/**
 * Oklab / OKLCH — Björn Ottosson, 2020. In CSS Color Level 4 since 2021.
 *
 * Why not HSB, which is what the research corpus recommends: HSL/HSV were derived
 * from sRGB by simple algebra with no model of human vision anywhere in the
 * derivation. Two consequences bite directly here — pure blue at L=50% reads far
 * darker than pure yellow at L=50%, so any lightness control produces wildly
 * uneven results across hues; and every naive hue interpolation risks running the
 * long way round the circle. Both are the "amateur generative colour" signature.
 *
 * Oklab was fitted to CAM16 lightness/chroma and IPT hue against MacAdam ellipse
 * and Luo-Rigg discrimination data. The property that matters for this tool: hue
 * shifts do not change perceived brightness or chroma, which is what makes
 * rotating a palette or swapping colour roles a safe operation.
 */

export interface Oklch { L: number; C: number; h: number }  // h in degrees
export interface Oklab { L: number; a: number; b: number }
export interface Rgb { r: number; g: number; b: number }    // gamma-encoded sRGB, 0..1

const DEG = 180 / Math.PI;

// ───────────────────────────────────────────── transfer functions ──
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

// ─────────────────────────────────────────────────── conversions ──
export function linearRgbToOklab(r: number, g: number, b: number): Oklab {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);

  return {
    L: 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  };
}

export function oklabToLinearRgb({ L, a, b }: Oklab): Rgb {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;

  return {
    r:  4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  };
}

export function oklabToOklch({ L, a, b }: Oklab): Oklch {
  const C = Math.sqrt(a * a + b * b);
  let h = Math.atan2(b, a) * DEG;
  if (h < 0) h += 360;
  return { L, C, h };
}

export function oklchToOklab({ L, C, h }: Oklch): Oklab {
  const rad = h / DEG;
  return { L, a: C * Math.cos(rad), b: C * Math.sin(rad) };
}

export function srgbToOklch({ r, g, b }: Rgb): Oklch {
  return oklabToOklch(linearRgbToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)));
}

/** Raw conversion — result may be outside sRGB. Use `toSrgb` for display. */
export function oklchToLinearRgb(c: Oklch): Rgb {
  return oklabToLinearRgb(oklchToOklab(c));
}

// ────────────────────────────────────────────────── gamut mapping ──
const EPS = 1e-6;

export function inGamut({ r, g, b }: Rgb, tol = EPS): boolean {
  return r >= -tol && r <= 1 + tol && g >= -tol && g <= 1 + tol && b >= -tol && b <= 1 + tol;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const clipRgb = ({ r, g, b }: Rgb): Rgb => ({ r: clamp01(r), g: clamp01(g), b: clamp01(b) });

/** Euclidean distance in Oklab. CSS Color 4 uses 0.02 as the JND for this metric. */
export function deltaEOK(x: Oklab, y: Oklab): number {
  const dL = x.L - y.L, da = x.a - y.a, db = x.b - y.b;
  return Math.sqrt(dL * dL + da * da + db * db);
}

export const JND_OK = 0.02;

/**
 * CSS Color Module Level 4 gamut mapping: binary search on chroma, comparing each
 * estimate against its channel-clipped version and accepting the clip once the
 * difference falls below the JND.
 *
 * This matters far more than it sounds. Naive chroma reduction — the obvious
 * approach — fails catastrophically on yellows: mapping P3 yellow into sRGB by
 * plain chroma reduction lands at C≈25, where this algorithm reaches C≈103. That
 * is the difference between a live yellow and mud.
 *
 * Used in palette authoring, where it runs once and quality beats speed. The
 * shader hot path uses the cheaper approximation in gamut.wgsl.
 */
export function gamutMapOklch(c: Oklch): Rgb {
  if (c.L <= 0) return { r: 0, g: 0, b: 0 };
  if (c.L >= 1) return { r: 1, g: 1, b: 1 };

  const direct = oklchToLinearRgb(c);
  if (inGamut(direct)) return direct;

  let lo = 0;
  let hi = c.C;
  let current = { ...c };

  // ~20 iterations resolves chroma far below anything perceptible.
  for (let i = 0; i < 20 && hi - lo > 1e-4; i++) {
    const mid = (lo + hi) / 2;
    current = { L: c.L, C: mid, h: c.h };
    const raw = oklchToLinearRgb(current);

    if (inGamut(raw)) {
      lo = mid;
      continue;
    }

    const clipped = clipRgb(raw);
    const dE = deltaEOK(
      oklchToOklab(current),
      linearRgbToOklab(clipped.r, clipped.g, clipped.b),
    );

    if (dE < JND_OK) return clipped;
    hi = mid;
  }

  return clipRgb(oklchToLinearRgb({ L: c.L, C: lo, h: c.h }));
}

/** Display-ready gamma-encoded sRGB, gamut mapped. */
export function toSrgb(c: Oklch): Rgb {
  const lin = gamutMapOklch(c);
  return { r: linearToSrgb(lin.r), g: linearToSrgb(lin.g), b: linearToSrgb(lin.b) };
}

export function toHex(c: Oklch): string {
  const { r, g, b } = toSrgb(c);
  const h = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function toCss(c: Oklch): string {
  const { r, g, b } = toSrgb(c);
  return `rgb(${Math.round(clamp01(r) * 255)} ${Math.round(clamp01(g) * 255)} ${Math.round(clamp01(b) * 255)})`;
}

// ───────────────────────────────────────────────── interpolation ──
/** Shortest path around the hue circle — never the long way. */
export function lerpHue(a: number, b: number, t: number): number {
  let d = ((b - a) % 360 + 540) % 360 - 180;
  return (a + d * t + 360) % 360;
}

export function mixOklch(a: Oklch, b: Oklch, t: number): Oklch {
  return {
    L: a.L + (b.L - a.L) * t,
    C: a.C + (b.C - a.C) * t,
    h: lerpHue(a.h, b.h, t),
  };
}

/** Perceptual distance between two OKLCH colours. */
export function distance(a: Oklch, b: Oklch): number {
  return deltaEOK(oklchToOklab(a), oklchToOklab(b));
}
