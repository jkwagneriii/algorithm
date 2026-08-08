// THROWAWAY — Phase 0 performance spike. Not product code. Do not import from src/.
// WGSL kept in a .js string so the spike runs with zero build tooling.
// Split into two modules because WGSL only permits `storage, read_write` in
// compute stages — the fragment shader must bind the trail map read-only.

const PARAMS = /* wgsl */ `
struct Params {
  width        : u32,
  height       : u32,
  numAgents    : u32,
  strideX      : u32,   // agents per dispatch row = gridX * 64
  sensorAngle  : f32,
  sensorDist   : f32,
  rotAngle     : f32,
  moveDist     : f32,
  decay        : f32,
  deposit      : f32,
  frame        : f32,
  exposure     : f32,
};
`;

export const COMPUTE_WGSL = /* wgsl */ `
${PARAMS}

struct Agent {
  pos   : vec2f,
  angle : f32,
  _pad  : f32,
};

@group(0) @binding(0) var<storage, read_write> agents : array<Agent>;
@group(0) @binding(1) var<storage, read_write> src    : array<f32>;
@group(0) @binding(2) var<storage, read_write> dst    : array<f32>;
@group(0) @binding(3) var<uniform>             P      : Params;

fn hashU(x0 : u32) -> u32 {
  var x = x0;
  x ^= x >> 17u; x *= 0xed5ad4bbu;
  x ^= x >> 11u; x *= 0xac4c1b51u;
  x ^= x >> 15u; x *= 0x31848babu;
  x ^= x >> 14u;
  return x;
}
fn rand01(seed : u32) -> f32 { return f32(hashU(seed)) / 4294967295.0; }

fn wrapf(v : f32, hi : f32) -> f32 { return v - floor(v / hi) * hi; }

fn readTrail(xi : i32, yi : i32) -> f32 {
  let W = i32(P.width);
  let H = i32(P.height);
  let x = ((xi % W) + W) % W;
  let y = ((yi % H) + H) % H;
  return src[y * W + x];
}

fn senseAt(a : Agent, offset : f32) -> f32 {
  let ang = a.angle + offset;
  let sx  = a.pos.x + cos(ang) * P.sensorDist;
  let sy  = a.pos.y + sin(ang) * P.sensorDist;
  return readTrail(i32(floor(sx)), i32(floor(sy)));
}

// NOTE: deposit is a non-atomic read-modify-write. Races are possible and are
// visually harmless at these densities; this matches how the high-particle-count
// reference implementations are written, so the number this spike reports is
// comparable to the 13M-particle claim being tested.
@compute @workgroup_size(64, 1, 1)
fn updateAgents(@builtin(global_invocation_id) gid : vec3u) {
  let i = gid.y * P.strideX + gid.x;
  if (i >= P.numAgents) { return; }

  var a = agents[i];

  let fC = senseAt(a, 0.0);
  let fL = senseAt(a,  P.sensorAngle);
  let fR = senseAt(a, -P.sensorAngle);

  let rnd = rand01(i ^ (u32(P.frame) * 0x9e3779b9u));

  var ang = a.angle;
  if (fC > fL && fC > fR) {
    // strongest signal straight ahead — hold heading
  } else if (fC < fL && fC < fR) {
    // ambiguous — random binary turn (Jones 2010)
    ang += select(-P.rotAngle, P.rotAngle, rnd > 0.5);
  } else if (fL > fR) {
    ang += P.rotAngle;
  } else if (fR > fL) {
    ang -= P.rotAngle;
  }

  var np = a.pos + vec2f(cos(ang), sin(ang)) * P.moveDist;
  np.x = wrapf(np.x, f32(P.width));
  np.y = wrapf(np.y, f32(P.height));

  agents[i] = Agent(np, ang, 0.0);

  let idx = u32(floor(np.y)) * P.width + u32(floor(np.x));
  src[idx] = src[idx] + P.deposit;
}

@compute @workgroup_size(8, 8, 1)
fn diffuse(@builtin(global_invocation_id) gid : vec3u) {
  if (gid.x >= P.width || gid.y >= P.height) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);

  var sum = 0.0;
  for (var dy = -1; dy <= 1; dy = dy + 1) {
    for (var dx = -1; dx <= 1; dx = dx + 1) {
      sum = sum + readTrail(x + dx, y + dy);
    }
  }
  dst[gid.y * P.width + gid.x] = (sum / 9.0) * P.decay;
}
`;

export const RENDER_WGSL = /* wgsl */ `
${PARAMS}

@group(0) @binding(0) var<storage, read> trail : array<f32>;
@group(0) @binding(1) var<uniform>       P     : Params;

struct VSOut {
  @builtin(position) pos : vec4f,
  @location(0)       uv  : vec2f,
};

@vertex
fn vsMain(@builtin(vertex_index) vi : u32) -> VSOut {
  var p = array<vec2f, 3>(
    vec2f(-1.0, -3.0),
    vec2f(-1.0,  1.0),
    vec2f( 3.0,  1.0),
  );
  var o : VSOut;
  o.pos = vec4f(p[vi], 0.0, 1.0);
  o.uv  = (p[vi] + vec2f(1.0, 1.0)) * 0.5;
  return o;
}

@fragment
fn fsMain(in : VSOut) -> @location(0) vec4f {
  let x = u32(clamp(in.uv.x, 0.0, 0.9999) * f32(P.width));
  let y = u32(clamp(1.0 - in.uv.y, 0.0, 0.9999) * f32(P.height));
  let v = clamp(trail[y * P.width + x] * P.exposure, 0.0, 1.0);

  // Spike-only ramp. Real colour goes through OKLCH + gamut mapping in src/color.
  return vec4f(pow(v, 0.85), pow(v, 1.15), pow(v, 1.6), 1.0);
}
`;
