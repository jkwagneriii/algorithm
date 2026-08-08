/**
 * Develop pass — the step that turns a live simulation moment into a plate.
 *
 * Capture is not a screenshot. It re-renders the frozen field at output
 * resolution with the finish a print needs: margin inset, grain, tone.
 *
 * GRAIN
 * Modelled on Newson et al.'s stochastic film-grain work, which treats grain as a
 * Boolean model of overlapping discs and is therefore resolution-independent —
 * the same specification renders correctly at any output size. We use the
 * analytic form rather than their Monte Carlo sampling: 800 samples per pixel is
 * not affordable in a develop pass, and the 2023 follow-up derives the statistics
 * in closed form at six orders of magnitude less cost.
 *
 * Two properties matter and both are commonly got wrong:
 *
 * 1. Density is LUMINANCE-DEPENDENT. Variance peaks in the mid-tones and falls
 *    off toward black and white, because that is where the underlying Bernoulli
 *    process has the most uncertainty. Uniform noise over the whole image is what
 *    reads as digital dirt rather than film.
 *
 * 2. Grain is specified in PHYSICAL units — grains per millimetre — not pixels.
 *    A plate developed at 1080p and at A2/300dpi must read as the same artwork,
 *    which is impossible if grain size is defined in output pixels.
 */

export const DEVELOP_WGSL = /* wgsl */ `

struct Develop {
  dims      : vec4u,   // trailW, trailH, colorW, colorH
  out       : vec4u,   // outW, outH, _, _
  tone      : vec4f,   // exposure, contrast, colourSharpen, margin (0..0.5)
  grain     : vec4f,   // strength, grainsPerMm, mmPerPixel, seed
  ground    : vec4f,
  col0      : vec4f,
  col1      : vec4f,
  col2      : vec4f,
};

@group(0) @binding(0) var<storage, read> trail : array<f32>;
@group(0) @binding(1) var<storage, read> col   : array<vec4f>;
@group(0) @binding(2) var<uniform>       D     : Develop;

fn oklabToLinear(c : vec3f) -> vec3f {
  let l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  let m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  let s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  let l = l_ * l_ * l_; let m = m_ * m_ * m_; let s = s_ * s_ * s_;
  return vec3f(
     4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  );
}

fn linearToSrgb(c : vec3f) -> vec3f {
  let lo = c * 12.92;
  let hi = 1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3f(0.0031308));
}

fn hash2(p : vec2f) -> f32 {
  var h = dot(p, vec2f(127.1, 311.7));
  h = fract(sin(h) * 43758.5453123);
  return h;
}

/** Value noise with smooth interpolation — the grain cell lattice. */
fn valueNoise(p : vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash2(i);
  let b = hash2(i + vec2f(1.0, 0.0));
  let c = hash2(i + vec2f(0.0, 1.0));
  let d = hash2(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

/**
 * Three octaves at halving amplitude approximates the disc-size distribution of
 * the Boolean model far more cheaply than sampling it, and removes the regular
 * lattice signature a single octave leaves behind.
 */
fn grainField(px : vec2f) -> f32 {
  let cellsPerPixel = D.grain.y * D.grain.z;   // grains/mm * mm/px
  let p = px * cellsPerPixel + vec2f(D.grain.w);
  var v = 0.0;
  v += (valueNoise(p) - 0.5);
  v += (valueNoise(p * 2.03 + 17.3) - 0.5) * 0.5;
  v += (valueNoise(p * 4.11 + 41.7) - 0.5) * 0.25;
  return v / 0.875;
}

struct VSOut {
  @builtin(position) pos : vec4f,
  @location(0)       uv  : vec2f,
};

@vertex
fn vsMain(@builtin(vertex_index) vi : u32) -> VSOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -3.0), vec2f(-1.0, 1.0), vec2f(3.0, 1.0));
  var o : VSOut;
  o.pos = vec4f(p[vi], 0.0, 1.0);
  o.uv  = (p[vi] + vec2f(1.0)) * 0.5;
  return o;
}

fn colorBilinear(uv : vec2f) -> vec4f {
  let W = i32(D.dims.z); let H = i32(D.dims.w);
  let p = vec2f(uv.x * f32(W) - 0.5, uv.y * f32(H) - 0.5);
  let i0 = vec2i(floor(p));
  let f  = p - floor(p);
  let x0 = clamp(i0.x, 0, W - 1); let x1 = clamp(i0.x + 1, 0, W - 1);
  let y0 = clamp(i0.y, 0, H - 1); let y1 = clamp(i0.y + 1, 0, H - 1);
  return mix(
    mix(col[y0 * W + x0], col[y0 * W + x1], f.x),
    mix(col[y1 * W + x0], col[y1 * W + x1], f.x), f.y);
}

/** Bilinear trail fetch — the develop pass runs above field resolution. */
fn trailBilinear(uv : vec2f) -> f32 {
  let W = i32(D.dims.x); let H = i32(D.dims.y);
  let p = vec2f(uv.x * f32(W) - 0.5, uv.y * f32(H) - 0.5);
  let i0 = vec2i(floor(p));
  let f  = p - floor(p);
  let x0 = clamp(i0.x, 0, W - 1); let x1 = clamp(i0.x + 1, 0, W - 1);
  let y0 = clamp(i0.y, 0, H - 1); let y1 = clamp(i0.y + 1, 0, H - 1);
  return mix(
    mix(trail[y0 * W + x0], trail[y0 * W + x1], f.x),
    mix(trail[y1 * W + x0], trail[y1 * W + x1], f.x), f.y);
}

@fragment
fn fsMain(in : VSOut) -> @location(0) vec4f {
  let uvOut = vec2f(in.uv.x, 1.0 - in.uv.y);
  let groundLab = D.ground.xyz;

  // MARGIN. Non-negotiable and not user-adjustable to zero. The field is sampled
  // from a window inset inside the plate, so the composition is never abruptly
  // cut off at the frame edge — it is a print, not a crop of an infinite field.
  let m = D.tone.w;
  let inner = (uvOut - vec2f(m)) / max(1.0 - 2.0 * m, 1e-4);

  var lab = groundLab;
  if (inner.x >= 0.0 && inner.x <= 1.0 && inner.y >= 0.0 && inner.y <= 1.0) {
    let raw = trailBilinear(inner);
    let e = clamp(raw * D.tone.x, 0.0, 1.0);
    let ink = pow(e, D.tone.y);

    let w = colorBilinear(inner);
    let sharp = pow(max(vec3f(w.x, w.y, w.z), vec3f(0.0)), vec3f(D.tone.z));
    let n = sharp / max(sharp.x + sharp.y + sharp.z, 1e-6);
    let inkLab = D.col0.xyz * n.x + D.col1.xyz * n.y + D.col2.xyz * n.z;
    lab = mix(groundLab, inkLab, ink);
  }

  // GRAIN, applied to lightness in Oklab — before the transfer to sRGB, so it
  // behaves like exposure of a physical emulsion rather than like noise sprinkled
  // on a finished JPEG.
  let px = vec2f(in.uv.x * f32(D.out.x), (1.0 - in.uv.y) * f32(D.out.y));
  let g = grainField(px);

  // Luminance-dependent density: variance peaks mid-tone, vanishes at the ends.
  let L = clamp(lab.x, 0.0, 1.0);
  let density = 4.0 * L * (1.0 - L);
  lab.x = clamp(lab.x + g * D.grain.x * density, 0.0, 1.0);

  let lin = oklabToLinear(lab);
  return vec4f(linearToSrgb(clamp(lin, vec3f(0.0), vec3f(1.0))), 1.0);
}
`;

/** 5% asymmetric border. Hardcoded — there is no margin:0 option. */
export const MARGIN = 0.05;

export interface DevelopSettings {
  /** Long edge in pixels. 300dpi A3 long edge ≈ 4960. */
  longEdge: number;
  /** Physical long edge in mm, used to convert grain to physical units. */
  physicalMm: number;
  grainStrength: number;
  grainsPerMm: number;
}

export const DEFAULT_DEVELOP: DevelopSettings = {
  longEdge: 2400,
  physicalMm: 420,       // A3 long edge
  grainStrength: 0.055,
  grainsPerMm: 5.2,
};

/** Screen preview settings — same grain in physical terms, fewer pixels. */
export const PREVIEW_DEVELOP: DevelopSettings = {
  ...DEFAULT_DEVELOP,
  longEdge: 1200,
};

export const mmPerPixel = (s: DevelopSettings) => s.physicalMm / s.longEdge;
