/**
 * The squint test, made operational.
 *
 * Narrow your eyes at a composition: detail vanishes and only large forms
 * survive. If nothing survives, there is no compositional hierarchy — the work is
 * noise at every scale above the mark. That is the single most useful piece of
 * criticism in the research corpus and it is entirely mechanical to compute.
 *
 * This is the same computation as thumbnail generation — downsample hard, strip
 * high frequencies, keep colour faithful — so one implementation serves both the
 * shelf and the quality instrument.
 *
 * It reports; it does not gate. Plenty of good generative work is deliberately
 * allover and field-like and will score poorly. A tool that blocked capture on a
 * squint score would be wrong. The value is that the reading is VISIBLE, so the
 * user develops an instinct rather than being corrected by software.
 */

import { linearRgbToOklab, srgbToLinear } from '../color/oklch';

export interface SquintReport {
  /** Does any structure survive the blur? Variance of lightness, normalised. */
  structure: number;
  /** Are there a few large forms rather than one blob or confetti? */
  focal: number;
  /** Do colours survive as distinct regions, or average to a single hue? */
  chroma: number;
  /** Blurred preview for the squint toggle. */
  preview: ImageData;
  /** Degenerate states are the one hard gate: nothing to capture. */
  degenerate: 'dead' | 'saturated' | null;
}

const SQUINT_W = 128;

function downsample(
  pixels: Uint8ClampedArray<ArrayBuffer>, w: number, h: number, tw: number,
): { data: Float32Array; w: number; h: number } {
  const th = Math.max(1, Math.round((tw * h) / w));
  const out = new Float32Array(tw * th * 3);
  const sx = w / tw, sy = h / th;

  for (let y = 0; y < th; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.min(h, Math.ceil((y + 1) * sy));
    for (let x = 0; x < tw; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.min(w, Math.ceil((x + 1) * sx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * w + xx) * 4;
          // Average in LINEAR light. Averaging gamma-encoded values darkens
          // midtones and would make every thumbnail muddier than its source.
          r += srgbToLinear(pixels[i] / 255);
          g += srgbToLinear(pixels[i + 1] / 255);
          b += srgbToLinear(pixels[i + 2] / 255);
          n++;
        }
      }
      const o = (y * tw + x) * 3;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
    }
  }
  return { data: out, w: tw, h: th };
}

/** Separable box blur, three passes — a cheap, close approximation to Gaussian. */
function blur(data: Float32Array, w: number, h: number, radius: number): Float32Array {
  let src: Float32Array = data;
  let dst: Float32Array = new Float32Array(data.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, n = 0;
        for (let k = -radius; k <= radius; k++) {
          const xx = Math.min(w - 1, Math.max(0, x + k));
          const i = (y * w + xx) * 3;
          r += src[i]; g += src[i + 1]; b += src[i + 2]; n++;
        }
        const o = (y * w + x) * 3;
        dst[o] = r / n; dst[o + 1] = g / n; dst[o + 2] = b / n;
      }
    }
    [src, dst] = [dst, src];
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        let r = 0, g = 0, b = 0, n = 0;
        for (let k = -radius; k <= radius; k++) {
          const yy = Math.min(h - 1, Math.max(0, y + k));
          const i = (yy * w + x) * 3;
          r += src[i]; g += src[i + 1]; b += src[i + 2]; n++;
        }
        const o = (y * w + x) * 3;
        dst[o] = r / n; dst[o + 1] = g / n; dst[o + 2] = b / n;
      }
    }
    [src, dst] = [dst, src];
  }
  return src;
}

export function squint(
  pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number,
): SquintReport {
  const small = downsample(pixels, width, height, SQUINT_W);
  const blurred = blur(small.data, small.w, small.h, 3);
  const n = small.w * small.h;

  const L = new Float32Array(n);
  const A = new Float32Array(n);
  const B = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lab = linearRgbToOklab(blurred[i * 3], blurred[i * 3 + 1], blurred[i * 3 + 2]);
    L[i] = lab.L; A[i] = lab.a; B[i] = lab.b;
  }

  // ── structure: how much lightness variation survives the blur ──
  let mean = 0;
  for (let i = 0; i < n; i++) mean += L[i];
  mean /= n;
  let variance = 0;
  for (let i = 0; i < n; i++) variance += (L[i] - mean) ** 2;
  variance /= n;
  const sd = Math.sqrt(variance);
  const structure = Math.min(1, sd / 0.14);

  // ── focal: size distribution of regions above the mean ──
  // One region covering nearly everything is a flat blob; many tiny equal ones
  // are confetti. What we want is a few large forms with a clear largest.
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = L[i] > mean ? 1 : 0;
  const sizes = connectedSizes(mask, small.w, small.h);
  let focal = 0;
  if (sizes.length) {
    sizes.sort((a, b) => b - a);
    const covered = sizes.reduce((s, x) => s + x, 0);
    const largestShare = sizes[0] / Math.max(covered, 1);
    const significant = sizes.filter(s => s > n * 0.005).length;
    // Reward a dominant form; punish both "one blob" and "forty specks".
    // Asymmetric and floored rather than a symmetric cliff: a single centred mass
    // is a weak composition but it is not a zero, and reporting zero for it makes
    // the reading useless as a gradient to steer by.
    const dominance = largestShare <= 0.45
      ? 0.6 + 0.4 * (largestShare / 0.45)
      : Math.max(0.15, 1 - (largestShare - 0.45) / 0.75);
    const count = significant >= 2 && significant <= 12 ? 1 : significant > 12 ? 0.35 : 0.5;
    focal = Math.max(0, Math.min(1, dominance * count));
  }

  // ── chroma: do colours survive as distinct regions? ──
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += A[i]; mb += B[i]; }
  ma /= n; mb /= n;
  let spread = 0;
  for (let i = 0; i < n; i++) spread += Math.hypot(A[i] - ma, B[i] - mb);
  spread /= n;
  const chroma = Math.min(1, spread / 0.035);

  // ── degenerate gate ──
  let degenerate: SquintReport['degenerate'] = null;
  if (sd < 0.012 && mean < 0.25) degenerate = 'dead';
  else if (sd < 0.012 && mean > 0.80) degenerate = 'saturated';

  // ── preview for the squint toggle ──
  const preview = new ImageData(small.w, small.h);
  for (let i = 0; i < n; i++) {
    const enc = (v: number) => {
      const c = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055;
      return Math.round(Math.min(1, Math.max(0, c)) * 255);
    };
    preview.data[i * 4] = enc(blurred[i * 3]);
    preview.data[i * 4 + 1] = enc(blurred[i * 3 + 1]);
    preview.data[i * 4 + 2] = enc(blurred[i * 3 + 2]);
    preview.data[i * 4 + 3] = 255;
  }

  return { structure, focal, chroma, preview, degenerate };
}

function connectedSizes(mask: Uint8Array, w: number, h: number): number[] {
  const seen = new Uint8Array(mask.length);
  const sizes: number[] = [];
  const stack: number[] = [];

  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let size = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      size++;
      const x = i % w, y = (i / w) | 0;
      if (x > 0     && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack.push(i - 1); }
      if (x < w - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack.push(i + 1); }
      if (y > 0     && mask[i - w] && !seen[i - w]) { seen[i - w] = 1; stack.push(i - w); }
      if (y < h - 1 && mask[i + w] && !seen[i + w]) { seen[i + w] = 1; stack.push(i + w); }
    }
    sizes.push(size);
  }
  return sizes;
}

/** Overall readiness, for the passive indicator. Weighted toward structure —
 *  colour cannot rescue a composition that has no form. */
export const squintScore = (r: SquintReport) =>
  r.degenerate ? 0 : r.structure * 0.5 + r.focal * 0.3 + r.chroma * 0.2;
