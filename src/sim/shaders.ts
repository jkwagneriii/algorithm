/**
 * Physarum compute + render shaders.
 *
 * Two fields, deliberately at different resolutions:
 *
 *   trail       full map res, scalar    — structure. Diffused every frame.
 *   colorField  quarter res, vec4       — role weights. Diffused every frame.
 *
 * Phase 0 showed the diffuse pass is a fixed floor that scales with map area and
 * dominates the frame. Keeping structure scalar keeps that floor where we
 * measured it; running colour at 1/16 the pixels makes a vec4 diffuse nearly
 * free. And low-resolution colour is not a compromise — large soft colour
 * regions are exactly what "clumping into large-scale forms" means, and what
 * survives the squint test. Fine-grained colour would fail it.
 *
 * Colour clumping is emergent, not painted on: each agent carries a palette role,
 * deposits into that role's channel, and senses its own channel preferentially
 * (`affinity`). Same-role agents therefore follow each other and segregate into
 * regions. Nothing post-hoc.
 */

const COMMON = /* wgsl */ `
struct Species {
  sd : vec4f,   // Jenson p1,p2,p3 for sensor distance
  sa : vec4f,   // sensor angle
  ra : vec4f,   // rotation angle
  md : vec4f,   // move distance
};

struct Params {
  A       : Species,
  B       : Species,
  dims    : vec4u,   // width, height, colorW, colorH
  counts  : vec4u,   // numAgents, strideX, frame, seed
  sim     : vec4f,   // decay, deposit, colorDecay, affinity
  cursor  : vec4f,   // x, y, radius, strength
  extra   : vec4f,   // exposure, contrast, colourSharpen, canvasAspect
  ground  : vec4f,   // Oklab L,a,b
  col0    : vec4f,
  col1    : vec4f,
  col2    : vec4f,
  misc    : vec4f,   // respawnRate, _, _, _
};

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

export const COMPUTE_WGSL = /* wgsl */ `
${COMMON}

struct Agent {
  pos   : vec2f,
  angle : f32,
  role  : f32,   // 0,1,2 — palette role, fixed for the agent's lifetime
};

@group(0) @binding(0) var<storage, read_write> agents    : array<Agent>;
@group(0) @binding(1) var<storage, read_write> trailSrc  : array<f32>;
@group(0) @binding(2) var<storage, read_write> trailDst  : array<f32>;
@group(0) @binding(3) var<storage, read_write> colSrc    : array<vec4f>;
@group(0) @binding(4) var<storage, read_write> colDst    : array<vec4f>;
@group(0) @binding(5) var<uniform>             P         : Params;

fn hashU(x0 : u32) -> u32 {
  var x = x0;
  x ^= x >> 17u; x *= 0xed5ad4bbu;
  x ^= x >> 11u; x *= 0xac4c1b51u;
  x ^= x >> 15u; x *= 0x31848babu;
  x ^= x >> 14u;
  return x;
}
fn rand01(s : u32) -> f32 { return f32(hashU(s)) / 4294967295.0; }

fn wrapf(v : f32, hi : f32) -> f32 { return v - floor(v / hi) * hi; }

// Branch-free wrap. Diffuse is the frame's bottleneck and calls this nine times
// per invocation, so integer modulo here is worth avoiding.
fn wrapi(v : i32, hi : i32) -> i32 {
  return select(select(v, v - hi, v >= hi), v + hi, v < 0);
}

fn trailAt(xi : i32, yi : i32) -> f32 {
  let W = i32(P.dims.x);
  let x = wrapi(xi, W);
  let y = wrapi(yi, i32(P.dims.y));
  return trailSrc[y * W + x];
}

fn colorAt(xi : i32, yi : i32) -> vec4f {
  let W = i32(P.dims.z);
  let x = wrapi(xi, W);
  let y = wrapi(yi, i32(P.dims.w));
  return colSrc[y * W + x];
}

fn roleWeight(c : vec4f, role : f32) -> f32 {
  let r = u32(role);
  if (r == 0u) { return c.x; }
  if (r == 1u) { return c.y; }
  return c.z;
}

/** Jenson power-law: p1 + p2 * x^p3, with x the local trail intensity. */
fn jenson(p : vec4f, x : f32) -> f32 {
  return p.x + p.y * pow(clamp(x, 0.001, 1.0), p.z);
}

/**
 * Spatial point mixing. Blends between two parameter sets with a Gaussian falloff
 * around the cursor, so a parameter change is applied WHERE THE USER IS rather
 * than globally. This is what makes steering feel like tending something rather
 * than configuring it.
 */
fn blendWeight(pos : vec2f) -> f32 {
  let r = max(P.cursor.z, 1.0);
  let d = pos - P.cursor.xy;
  return exp(-dot(d, d) / (r * r)) * P.cursor.w;
}

fn speciesAt(pos : vec2f, x : f32) -> vec4f {
  let t = blendWeight(pos);
  return vec4f(
    mix(jenson(P.A.sd, x), jenson(P.B.sd, x), t),
    mix(jenson(P.A.sa, x), jenson(P.B.sa, x), t),
    mix(jenson(P.A.ra, x), jenson(P.B.ra, x), t),
    mix(jenson(P.A.md, x), jenson(P.B.md, x), t),
  );
}

fn sense(a : Agent, offset : f32, sd : f32) -> f32 {
  let ang = a.angle + offset;
  let s   = a.pos + vec2f(cos(ang), sin(ang)) * sd;
  let xi  = i32(floor(s.x));
  let yi  = i32(floor(s.y));

  let structure = trailAt(xi, yi);
  let own = roleWeight(colorAt(xi >> 2u, yi >> 2u), a.role);
  return structure + P.sim.w * own;
}

@compute @workgroup_size(64, 1, 1)
fn updateAgents(@builtin(global_invocation_id) gid : vec3u) {
  let i = gid.y * P.counts.y + gid.x;
  if (i >= P.counts.x) { return; }

  var a = agents[i];

  let here = clamp(trailAt(i32(a.pos.x), i32(a.pos.y)), 0.0, 1.0);
  let sp = speciesAt(a.pos, here);

  let fC = sense(a, 0.0,   sp.x);
  let fL = sense(a,  sp.y, sp.x);
  let fR = sense(a, -sp.y, sp.x);

  let rnd = rand01(i ^ (P.counts.z * 0x9e3779b9u) ^ P.counts.w);

  var ang = a.angle;
  if (fC > fL && fC > fR) {
    // strongest ahead — hold
  } else if (fC < fL && fC < fR) {
    ang += select(-sp.z, sp.z, rnd > 0.5);   // ambiguous: random binary turn
  } else if (fL > fR) {
    ang += sp.z;
  } else if (fR > fL) {
    ang -= sp.z;
  }

  var np = a.pos + vec2f(cos(ang), sin(ang)) * sp.w;
  np.x = wrapf(np.x, f32(P.dims.x));
  np.y = wrapf(np.y, f32(P.dims.y));

  // RESPAWN.
  // Without this the colony collapses: agents fall into high-density trails,
  // reinforce them, and eventually every agent is trapped in the same few
  // channels — which shows up as a degenerate axis-aligned cross rather than a
  // network. A small per-step respawn probability keeps a continuous supply of
  // agents exploring empty space, which is what sustains structural formation.
  let seed = (i * 2654435761u) ^ (P.counts.z * 40503u) ^ P.counts.w;
  if (rand01(seed) < P.misc.x) {
    let a2  = rand01(seed ^ 0x1f83d9abu) * 6.28318530718;
    // Shaped radius, never uniform — a flat respawn disc reads as a flat field.
    let rad = pow(rand01(seed ^ 0x5be0cd19u), 1.3)
              * f32(min(P.dims.x, P.dims.y)) * 0.46;
    np = vec2f(
      wrapf(f32(P.dims.x) * 0.5 + cos(a2) * rad, f32(P.dims.x)),
      wrapf(f32(P.dims.y) * 0.5 + sin(a2) * rad, f32(P.dims.y)),
    );
    ang = rand01(seed ^ 0x9b05688cu) * 6.28318530718;
  }

  agents[i] = Agent(np, ang, a.role);

  // Deposit. Non-atomic read-modify-write; races are visually harmless at these
  // densities and this matches the reference implementations.
  let xi = u32(np.x);
  let yi = u32(np.y);
  let ti = yi * P.dims.x + xi;
  trailSrc[ti] = trailSrc[ti] + P.sim.y;

  let ci = (yi >> 2u) * P.dims.z + (xi >> 2u);
  var add = vec4f(0.0);
  let r = u32(a.role);
  if (r == 0u) { add.x = P.sim.y; } else if (r == 1u) { add.y = P.sim.y; } else { add.z = P.sim.y; }
  colSrc[ci] = colSrc[ci] + add;
}

@compute @workgroup_size(8, 8, 1)
fn diffuseTrail(@builtin(global_invocation_id) gid : vec3u) {
  if (gid.x >= P.dims.x || gid.y >= P.dims.y) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);

  var sum = 0.0;
  for (var dy = -1; dy <= 1; dy = dy + 1) {
    for (var dx = -1; dx <= 1; dx = dx + 1) {
      sum = sum + trailAt(x + dx, y + dy);
    }
  }
  trailDst[gid.y * P.dims.x + gid.x] = min((sum / 9.0) * P.sim.x, 4.0);
}

@compute @workgroup_size(8, 8, 1)
fn diffuseColor(@builtin(global_invocation_id) gid : vec3u) {
  if (gid.x >= P.dims.z || gid.y >= P.dims.w) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);

  var sum = vec4f(0.0);
  for (var dy = -1; dy <= 1; dy = dy + 1) {
    for (var dx = -1; dx <= 1; dx = dx + 1) {
      sum = sum + colorAt(x + dx, y + dy);
    }
  }
  colDst[gid.y * P.dims.z + gid.x] = min((sum / 9.0) * P.sim.z, vec4f(8.0));
}
`;

export const RENDER_WGSL = /* wgsl */ `
${COMMON}

@group(0) @binding(0) var<storage, read> trail : array<f32>;
@group(0) @binding(1) var<storage, read> col   : array<vec4f>;
@group(0) @binding(2) var<uniform>       P     : Params;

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

/** Bilinear fetch of the quarter-res colour field, so colour regions read as
 *  soft large forms rather than blocks. */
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

  // Fit the map into the canvas preserving aspect. Stretching the field to the
  // window would distort the artwork, and the artwork is the point.
  let canvasA = P.extra.w;
  let mapA = f32(P.dims.x) / f32(P.dims.y);
  if (canvasA > mapA) {
    uv.x = (uv.x - 0.5) * (canvasA / mapA) + 0.5;
  } else {
    uv.y = (uv.y - 0.5) * (mapA / canvasA) + 0.5;
  }

  let groundLin = linearToSrgb(clamp(oklabToLinear(P.ground.xyz), vec3f(0.0), vec3f(1.0)));
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return vec4f(groundLin * 0.55, 1.0);   // outside the plate
  }

  let tx = u32(clamp(uv.x, 0.0, 0.9999) * f32(P.dims.x));
  let ty = u32(clamp(uv.y, 0.0, 0.9999) * f32(P.dims.y));
  let raw = trail[ty * P.dims.x + tx];

  // Structure: exposure then a soft contrast curve. Never a hard clip — clipped
  // highlights are one of the tells that reads as "rendered" rather than made.
  let e = clamp(raw * P.extra.x, 0.0, 1.0);
  let ink = pow(e, P.extra.y);

  // Role weights -> a single ink colour, mixed in Oklab. Mixing weighted colours
  // in linear RGB is exactly the muddy-transition failure the corpus warns about.
  //
  // The weights are sharpened before mixing. Linear normalisation makes every
  // pixel an average of all three roles, which is uniformly brown — the exact
  // "no compositional hierarchy" failure. Raising to a power lets locally
  // dominant roles win their region outright, which is what clumping means.
  let w = colorBilinear(uv);
  let k = P.extra.z;
  let sharp = pow(max(vec3f(w.x, w.y, w.z), vec3f(0.0)), vec3f(k));
  let n = sharp / max(sharp.x + sharp.y + sharp.z, 1e-6);

  let lab = P.col0.xyz * n.x + P.col1.xyz * n.y + P.col2.xyz * n.z;

  // Paper -> ink in Oklab, so the transition stays perceptually even.
  let mixed = mix(P.ground.xyz, lab, ink);
  let lin = oklabToLinear(mixed);
  return vec4f(linearToSrgb(clamp(lin, vec3f(0.0), vec3f(1.0))), 1.0);
}
`;
