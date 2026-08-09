/**
 * Reaction-Diffusion compute shader (Gray-Scott).
 *
 * Two ping-pong AB buffers hold vec2f(A, B). Every step:
 *
 *   1. Read the 5-point Laplacian of A and B at each cell.
 *   2. Apply the Gray-Scott update:
 *        A' = A + (Du·∇²A − A·B² + F·(1−A)) · dt
 *        B' = B + (Dv·∇²B + A·B² − (F+k)·B) · dt
 *   3. Inject B under the cursor when steering is active — the RD analogue of
 *      Physarum's "steer toward species B", which does not translate literally
 *      since RD has no species to blend, but does translate as "seed more of
 *      the reactant that grows the pattern under my finger".
 *   4. Write B into the display trail buffer and derived weights into color, so
 *      the shared render + develop pipelines can present the field with the
 *      same tone, grain, and palette machinery Physarum uses.
 *
 * Boundary is clamped, not periodic. Physarum uses periodic wrap because its
 * agents themselves wrap; Gray-Scott spot/stripe patterns look cleaner without
 * wrapping the reaction across the frame edge.
 */

const COMMON_LAB = /* wgsl */ `
fn oklabToLinear(c : vec3f) -> vec3f {
  let l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  let m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  let s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  let l = l_ * l_ * l_;
  let m = m_ * m_ * m_;
  let s = s_ * s_ * s_;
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
`;

/**
 * RD-only uniform. Kept separate from the Physarum uniform — the fields don't
 * overlap and sharing a layout would force each driver to know slots it should
 * not care about.
 */
export const REACTION_COMPUTE_WGSL = /* wgsl */ `

struct ReactionParams {
  dims       : vec4u,   // width, height, _, _
  step       : vec4f,   // Du, Dv, F, k
  time       : vec4f,   // dt, cursorX, cursorY, cursorRadius
  steer      : vec4f,   // strength, injectRate, _, _
};

@group(0) @binding(0) var<storage, read>       ab_src  : array<vec2f>;
@group(0) @binding(1) var<storage, read_write> ab_dst  : array<vec2f>;
@group(0) @binding(2) var<storage, read_write> trail   : array<f32>;
@group(0) @binding(3) var<storage, read_write> col     : array<vec4f>;
@group(0) @binding(4) var<uniform>             R       : ReactionParams;

fn clampi(v : i32, hi : i32) -> i32 {
  return max(0, min(v, hi - 1));
}

fn sample(xi : i32, yi : i32) -> vec2f {
  let W = i32(R.dims.x);
  let H = i32(R.dims.y);
  return ab_src[clampi(yi, H) * W + clampi(xi, W)];
}

/**
 * Standard 5-point Laplacian. Slightly anisotropic (favours the axes) but
 * that's the discretisation nearly every working Gray-Scott demo uses, and
 * matches the (Du=0.16, Dv=0.08) coefficient scale reported in the literature
 * so parameter values transfer directly instead of needing a rescale.
 *
 * Weights: centre = -4, cardinal = 1. That's the exact discrete Laplacian
 * — ∇²f ≈ f_E + f_W + f_N + f_S - 4·f_C at unit grid spacing.
 */
fn laplacian(x : i32, y : i32) -> vec2f {
  let c  = sample(x, y);
  let e  = sample(x + 1, y);
  let w  = sample(x - 1, y);
  let n  = sample(x, y - 1);
  let s  = sample(x, y + 1);
  return (e + w + n + s) - 4.0 * c;
}

fn cursorInject(pos : vec2f) -> f32 {
  let r = max(R.time.w, 1.0);
  let d = pos - vec2f(R.time.y, R.time.z);
  return exp(-dot(d, d) / (r * r)) * R.steer.x * R.steer.y;
}

@compute @workgroup_size(8, 8, 1)
fn reactionStep(@builtin(global_invocation_id) gid : vec3u) {
  if (gid.x >= R.dims.x || gid.y >= R.dims.y) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);

  let c = sample(x, y);
  let A = c.x;
  let B = c.y;
  let lap = laplacian(x, y);

  let Du = R.step.x;
  let Dv = R.step.y;
  let F  = R.step.z;
  let k  = R.step.w;
  let dt = R.time.x;

  let reaction = A * B * B;

  // Standard Gray-Scott update, forward Euler. The dt clamp on the uniform
  // side keeps this stable; without the clamp, dt > 1.5 diverges in ~1 s.
  var newA = A + (Du * lap.x - reaction + F * (1.0 - A)) * dt;
  var newB = B + (Dv * lap.y + reaction - (F + k) * B) * dt;

  // Inject V (B) under the cursor when steering is active. Analogue of the
  // Physarum steer, but in RD's own vocabulary: seed more of the reactant that
  // grows the pattern where the user is pointing.
  let inject = cursorInject(vec2f(f32(x), f32(y)));
  newB = newB + inject * dt;

  newA = clamp(newA, 0.0, 1.0);
  newB = clamp(newB, 0.0, 1.0);

  let i = gid.y * R.dims.x + gid.x;
  ab_dst[i] = vec2f(newA, newB);

  // Display fields. trail = B for the render shader's structure channel;
  // colour weights derived from A and B — three-channel weights that vary
  // continuously across the field so the palette-role machinery has something
  // to segregate.
  trail[i] = newB;
  let w0 = clamp(1.0 - newA, 0.0, 1.0);
  let w1 = clamp(newB * 4.0, 0.0, 1.0);
  let w2 = clamp((newA - newB) * 2.0, 0.0, 1.0);
  col[i] = vec4f(w0, w1, w2, 1.0);
}
`;

/**
 * The render shader is *identical* to the Physarum one in what it needs from
 * the uniform (dims, extra=tone+aspect, ground, col0-2). Rather than importing
 * from shaders.ts and sharing a WGSL preamble across two very differently
 * shaped uniforms, we duplicate the minimal Params struct here with only the
 * slots the render pass uses. Compute and render each get the uniform that
 * matches their own vocabulary.
 */
export const REACTION_RENDER_WGSL = /* wgsl */ `
${COMMON_LAB}

/** Presentation-only uniform. Same slot layout as the Physarum render pass
 *  reads from, so the fragment shader below can be identical to that one. */
struct PresentParams {
  _a       : vec4f,  _b : vec4f,  _c : vec4f,  _d : vec4f,   // physarum A curves
  _e       : vec4f,  _f : vec4f,  _g : vec4f,  _h : vec4f,   // physarum B curves
  dims     : vec4u,   // width, height, colorW, colorH
  _counts  : vec4u,
  _sim     : vec4f,
  _cursor  : vec4f,
  extra    : vec4f,   // exposure, contrast, colourSharpen, canvasAspect
  ground   : vec4f,
  col0     : vec4f,
  col1     : vec4f,
  col2     : vec4f,
  _misc    : vec4f,
};

@group(0) @binding(0) var<storage, read> trail : array<f32>;
@group(0) @binding(1) var<storage, read> col   : array<vec4f>;
@group(0) @binding(2) var<uniform>       P     : PresentParams;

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
  let W = i32(P.dims.z);
  let H = i32(P.dims.w);
  let p = vec2f(uv.x * f32(W) - 0.5, uv.y * f32(H) - 0.5);
  let i0 = vec2i(floor(p));
  let f  = p - floor(p);

  let x0 = clamp(i0.x, 0, W - 1); let x1 = clamp(i0.x + 1, 0, W - 1);
  let y0 = clamp(i0.y, 0, H - 1); let y1 = clamp(i0.y + 1, 0, H - 1);

  let c00 = col[y0 * W + x0]; let c10 = col[y0 * W + x1];
  let c01 = col[y1 * W + x0]; let c11 = col[y1 * W + x1];
  return mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y);
}

@fragment
fn fsMain(in : VSOut) -> @location(0) vec4f {
  var uv = vec2f(clamp(in.uv.x, 0.0, 1.0), clamp(1.0 - in.uv.y, 0.0, 1.0));

  let canvasA = P.extra.w;
  let mapA = f32(P.dims.x) / f32(P.dims.y);
  if (canvasA > mapA) {
    uv.x = (uv.x - 0.5) * (canvasA / mapA) + 0.5;
  } else {
    uv.y = (uv.y - 0.5) * (mapA / canvasA) + 0.5;
  }

  let groundLin = linearToSrgb(clamp(oklabToLinear(P.ground.xyz), vec3f(0.0), vec3f(1.0)));
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return vec4f(groundLin * 0.55, 1.0);
  }

  let tx = u32(clamp(uv.x, 0.0, 0.9999) * f32(P.dims.x));
  let ty = u32(clamp(uv.y, 0.0, 0.9999) * f32(P.dims.y));
  let raw = trail[ty * P.dims.x + tx];

  let e = clamp(raw * P.extra.x, 0.0, 1.0);
  let ink = pow(e, P.extra.y);

  let w = colorBilinear(uv);
  let k = P.extra.z;
  let sharp = pow(max(vec3f(w.x, w.y, w.z), vec3f(0.0)), vec3f(k));
  let n = sharp / max(sharp.x + sharp.y + sharp.z, 1e-6);

  let lab = P.col0.xyz * n.x + P.col1.xyz * n.y + P.col2.xyz * n.z;

  let mixed = mix(P.ground.xyz, lab, ink);
  let lin = oklabToLinear(mixed);
  return vec4f(linearToSrgb(clamp(lin, vec3f(0.0), vec3f(1.0))), 1.0);
}
`;
