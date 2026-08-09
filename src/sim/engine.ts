/**
 * The simulation engine.
 *
 * Owns all GPU state and the frame loop. Deliberately framework-free: nothing in
 * here imports React, and no per-frame value is ever written to React state. A
 * store update inside the render loop is the most likely cause of a blown frame
 * budget, so the boundary is structural rather than a convention to remember.
 */

import { COMPUTE_WGSL, RENDER_WGSL } from './shaders';
import { Clock, FrameTimer, SIM_DT } from './clock';
import {
  Smoothed, SmoothedBank, simResponse, DEFAULT_F, SIM_Z,
} from './smoothing';
import {
  RES_TIERS, AGENT_MAX, calibrate, QualityGovernor,
  type ResTier, type CalibrationResult,
} from './quality';
import {
  SPECIES, flatten, speciesById, defaultSteerFor, FLAT_BOUNDS,
  type Species, type FlatParams, FLAT_KEYS,
} from './species';
import { rngFromSeed, weighted, shaped, gaussian } from './rng';
import { PALETTES, ROLES, ROLE_WEIGHTS, type Palette, type RoleMap, IDENTITY_ROLES, colorForRole } from '../color/palette';
import { oklchToOklab } from '../color/oklch';
import { DevelopRenderer, type DevelopedImage } from '../develop/renderer';
import type { DevelopSettings } from '../develop/grain';

const AGENT_BYTES = 16;
const PARAM_FLOATS = 72;          // 288 bytes — see shaders.ts Params layout
const COLOR_DIV = 4;              // colour field runs at 1/4 linear resolution

export interface EngineStatus {
  ready: boolean;
  backend: 'webgpu' | 'unsupported';
  adapter: string;
  tier: ResTier;
  agents: number;
  fps: number;
  frameMs: number;
  step: number;
  error?: string;
}

export interface CaptureData {
  width: number;
  height: number;
  /** Gamma-encoded sRGB, RGBA8. */
  pixels: Uint8ClampedArray;
  seed: string;
  speciesId: string;
  paletteId: string;
  roles: RoleMap;
  params: FlatParams;
  step: number;
}

export type StatusListener = (s: EngineStatus) => void;

/**
 * A snapshot of engine state at a moment, as a mode-neutral record. Physarum
 * fills `params` with FlatParams keys; ReactionDiffusion fills it with its own
 * (Du, Dv, F, k, dt, exposure, contrast, colorSharpen). The mode label lives
 * on the SessionState / Plate that wraps this — the engine only reports what
 * it holds, not which family it belongs to.
 */
export interface SnapshotState {
  seed: string;
  speciesId: string;
  paletteId: string;
  roles: RoleMap;
  params: Record<string, number>;
  step: number;
}

/**
 * Everything the UI is allowed to touch on an engine instance.
 *
 * The UI shouldn't know or care which simulation family is running underneath —
 * whether that's the Jones-style Physarum agents in this file, or the
 * Gray-Scott reaction-diffusion field in reaction-engine.ts. Both satisfy this
 * surface; the useEngine hook swaps concrete instances on mode change without
 * anything above it needing to branch.
 *
 * The setters are string-keyed on purpose: each engine owns its own species
 * and parameter catalogues, and the controller pushes ids/names it read from a
 * SessionState. An unknown id or key is not an error — it's a no-op, so the
 * moment of switching modes (when a Physarum species id is briefly held by an
 * RD engine, or vice versa) degrades to "nothing changes" rather than throw.
 */
export interface EngineHost {
  // ── lifecycle ──
  seed: string;
  init(canvas: HTMLCanvasElement): Promise<boolean>;
  start(): void;
  stop(): void;
  destroy(): void;
  reset(seed?: string): void;

  // ── status ──
  onStatus(fn: StatusListener): () => void;
  getStatus(): EngineStatus;

  // ── steered creative state ──
  /** Set the driver's species by id. Unknown ids fall back to the engine's
   *  default species. */
  setSpeciesById(id: string): void;
  /** Set one parameter by name. Unknown keys are ignored. */
  setParam(key: string, value: number): void;
  /** Physarum's cursor-blends-toward-species knob. RD engines no-op. */
  setSteerSpecies(id: string | null): void;
  setResponse(f: number, z?: number): void;
  palette: Palette;
  roles: RoleMap;

  // ── cursor / steering ──
  cursor: { x: number; y: number };
  steerRadiusFrac: number;
  readonly steerRadiusCanvasFrac: number;
  readonly steering: number;
  setSteering(on: boolean): void;
  setCursorFromCanvasUV(u: number, v: number): void;

  // ── capture ──
  develop(settings: DevelopSettings): Promise<DevelopedImage>;
  snapshotState(): SnapshotState;
}

export class PhysarumEngine implements EngineHost {
  private device!: GPUDevice;
  private ctx!: GPUCanvasContext;
  private canvas!: HTMLCanvasElement;
  private format!: GPUTextureFormat;

  private agentBuf!: GPUBuffer;
  private trail: GPUBuffer[] = [];
  private colorF: GPUBuffer[] = [];
  private paramBuf!: GPUBuffer;

  private agentPipe!: GPUComputePipeline;
  private diffTrailPipe!: GPUComputePipeline;
  private diffColorPipe!: GPUComputePipeline;
  private renderPipe!: GPURenderPipeline;
  private stepBG: GPUBindGroup[] = [];
  private renderBG: GPUBindGroup[] = [];

  private pBytes = new ArrayBuffer(PARAM_FLOATS * 4);
  private pF = new Float32Array(this.pBytes);
  private pU = new Uint32Array(this.pBytes);

  private clock = new Clock();
  private timer = new FrameTimer();
  private governor = new QualityGovernor(400_000);
  // Constructed eagerly, not in init(): the UI can set a species before the async
  // device handshake resolves, and a half-built engine should absorb that rather
  // than throw.
  private smooth = new SmoothedBank<keyof FlatParams>(
    flatten(SPECIES[0]), simResponse(DEFAULT_F), FLAT_BOUNDS,
  );

  private developer?: DevelopRenderer;
  private ping = 0;
  private raf = 0;
  private running = false;
  private maxWgDim = 65535;

  // ── public-ish state, read by the UI layer via getStatus() ──
  private status: EngineStatus = {
    ready: false, backend: 'unsupported', adapter: '',
    tier: RES_TIERS[0], agents: 0, fps: 0, frameMs: 0, step: 0,
  };
  private listeners = new Set<StatusListener>();

  seed = 'algoart';
  species: Species = SPECIES[0];
  palette: Palette = PALETTES[0];
  roles: RoleMap = IDENTITY_ROLES;
  tier: ResTier = RES_TIERS[0];

  /** Cursor position, in map coordinates. */
  cursor = { x: -1e6, y: -1e6 };

  /**
   * Reach of the cursor, as a fraction of map height rather than a pixel count.
   * The tier varies from 1080 to 405 rows, so a fixed radius would cover a third
   * of the field on a weak machine and a tenth on a strong one.
   */
  steerRadiusFrac = 0.18;

  /**
   * Steering strength, smoothed. A hard 0 -> 1 on pointer-down pops the morph in;
   * easing it makes pressing feel like leaning on the field. It also means a
   * missed pointerup degrades to a slow fade rather than a stuck cursor.
   */
  private strength = new Smoothed(0, simResponse(1.4), { min: 0, max: 1 });

  /**
   * Species the cursor blends toward, by id. `null` means "no target", which
   * writes A into B and restores the un-steered behaviour.
   *
   * Only the twelve Jenson curve floats live in B — decay, deposit, colour and
   * tone are global and do not morph under the cursor.
   */
  steerSpeciesId: string | null = defaultSteerFor(SPECIES[0].id);
  private steerTarget: FlatParams = flatten(speciesById(defaultSteerFor(SPECIES[0].id)));

  /** How many agents hold valid seeded state. The governor may never exceed it. */
  private seeded = 0;

  calibration?: CalibrationResult;

  // ─────────────────────────────────────────────────────── setup ──
  async init(canvas: HTMLCanvasElement): Promise<boolean> {
    if (!navigator.gpu) {
      this.fail('This browser has no WebGPU. Roughly one browser in six is in that ' +
                'position today — Linux, Intel Macs and Android are the usual causes.');
      return false;
    }

    let adapter: GPUAdapter | null = null;
    try {
      adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    } catch { /* fall through */ }
    if (!adapter) {
      this.fail('WebGPU is present but no usable graphics adapter was offered.');
      return false;
    }

    const L = adapter.limits;
    this.maxWgDim = L.maxComputeWorkgroupsPerDimension;

    try {
      this.device = await adapter.requestDevice({
        requiredLimits: {
          maxStorageBufferBindingSize: L.maxStorageBufferBindingSize,
          maxBufferSize: L.maxBufferSize,
          maxComputeWorkgroupsPerDimension: L.maxComputeWorkgroupsPerDimension,
        },
      });
    } catch (e) {
      this.fail(`Could not create a graphics device: ${(e as Error).message}`);
      return false;
    }

    this.device.lost.then(info => {
      if (this.running) this.fail(`Graphics device lost: ${info.message || info.reason}`);
    });

    const info = adapter.info ?? ({} as GPUAdapterInfo);
    const adapterLabel = [info.vendor, info.architecture, info.device]
      .filter(Boolean).join(' / ') || 'graphics adapter';

    const ctx = canvas.getContext('webgpu');
    if (!ctx) { this.fail('Could not acquire a WebGPU canvas context.'); return false; }
    this.ctx = ctx;
    this.canvas = canvas;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.ctx.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });

    this.allocate();
    this.buildPipelines();
    this.smooth.snapAll(flatten(this.species));

    this.status = {
      ...this.status, backend: 'webgpu', adapter: adapterLabel, ready: true,
    };

    // Calibrate before the user sees anything, so we open at a level this machine
    // can actually hold rather than dropping frames and then recovering.
    this.calibration = await calibrate((w, h, agents) => this.probe(w, h, agents));
    this.tier = this.calibration.tier;
    this.governor = new QualityGovernor(this.calibration.agents);

    // Preset values are snapped once, here, rather than in reset() — reseeding
    // must give a new field without discarding whatever the user has tuned.
    this.smooth.snapAll(flatten(this.species));
    this.reset(this.seed);
    this.emit();
    return true;
  }

  private fail(error: string) {
    this.status = { ...this.status, ready: false, backend: 'unsupported', error };
    this.emit();
  }

  /** Buffers are sized for the largest tier and the maximum agent count once.
   *  Smaller tiers simply address a prefix, so changing tier never reallocates. */
  private allocate() {
    const top = RES_TIERS[0];
    const trailCells = top.width * top.height;
    const colorCells = (top.width / COLOR_DIV) * (top.height / COLOR_DIV);
    const S = GPUBufferUsage.STORAGE;

    this.agentBuf = this.device.createBuffer({
      size: AGENT_MAX * AGENT_BYTES, usage: S | GPUBufferUsage.COPY_DST,
    });
    for (let i = 0; i < 2; i++) {
      this.trail.push(this.device.createBuffer({
        size: trailCells * 4, usage: S | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
      }));
      this.colorF.push(this.device.createBuffer({
        size: colorCells * 16, usage: S | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
      }));
    }
    this.paramBuf = this.device.createBuffer({
      size: PARAM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  private buildPipelines() {
    const d = this.device;
    const CS = GPUShaderStage.COMPUTE;
    const FS = GPUShaderStage.FRAGMENT;

    // Explicit layouts, never layout:'auto'. Auto derives a layout from only the
    // bindings a given entry point references, so one bind group cannot serve
    // three entry points that each touch a different subset.
    const computeBGL = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: CS, buffer: { type: 'storage' } },
        { binding: 1, visibility: CS, buffer: { type: 'storage' } },
        { binding: 2, visibility: CS, buffer: { type: 'storage' } },
        { binding: 3, visibility: CS, buffer: { type: 'storage' } },
        { binding: 4, visibility: CS, buffer: { type: 'storage' } },
        { binding: 5, visibility: CS, buffer: { type: 'uniform' } },
      ],
    });
    const renderBGL = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: FS, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: FS, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: FS, buffer: { type: 'uniform' } },
      ],
    });

    const cMod = d.createShaderModule({ code: COMPUTE_WGSL, label: 'physarum-compute' });
    const rMod = d.createShaderModule({ code: RENDER_WGSL, label: 'physarum-render' });

    // WGSL compile failures otherwise surface only as "invalid pipeline" at draw
    // time, with no clue what is wrong. Report them where they happen.
    for (const [name, mod, src] of [
      ['compute', cMod, COMPUTE_WGSL] as const,
      ['render', rMod, RENDER_WGSL] as const,
    ]) {
      mod.getCompilationInfo().then(info => {
        for (const m of info.messages) {
          if (m.type === 'info') continue;
          const line = src.split('\n')[m.lineNum - 1] ?? '';
          console.error(`[wgsl:${name}] ${m.type} ${m.lineNum}:${m.linePos} — ${m.message}\n  ${line.trim()}`);
        }
      });
    }
    const cLayout = d.createPipelineLayout({ bindGroupLayouts: [computeBGL] });

    this.agentPipe = d.createComputePipeline({
      layout: cLayout, compute: { module: cMod, entryPoint: 'updateAgents' },
    });
    this.diffTrailPipe = d.createComputePipeline({
      layout: cLayout, compute: { module: cMod, entryPoint: 'diffuseTrail' },
    });
    this.diffColorPipe = d.createComputePipeline({
      layout: cLayout, compute: { module: cMod, entryPoint: 'diffuseColor' },
    });
    this.renderPipe = d.createRenderPipeline({
      layout: d.createPipelineLayout({ bindGroupLayouts: [renderBGL] }),
      vertex: { module: rMod, entryPoint: 'vsMain' },
      fragment: { module: rMod, entryPoint: 'fsMain', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list' },
    });

    const mk = (i: number) => d.createBindGroup({
      layout: computeBGL,
      entries: [
        { binding: 0, resource: { buffer: this.agentBuf } },
        { binding: 1, resource: { buffer: this.trail[i] } },
        { binding: 2, resource: { buffer: this.trail[1 - i] } },
        { binding: 3, resource: { buffer: this.colorF[i] } },
        { binding: 4, resource: { buffer: this.colorF[1 - i] } },
        { binding: 5, resource: { buffer: this.paramBuf } },
      ],
    });
    this.stepBG = [mk(0), mk(1)];

    const mkR = (i: number) => d.createBindGroup({
      layout: renderBGL,
      entries: [
        { binding: 0, resource: { buffer: this.trail[i] } },
        { binding: 1, resource: { buffer: this.colorF[i] } },
        { binding: 2, resource: { buffer: this.paramBuf } },
      ],
    });
    // diffuse writes into 1-ping, which is what we display
    this.renderBG = [mkR(1), mkR(0)];
  }

  // ─────────────────────────────────────────────────── parameters ──
  private colorDims() {
    return { w: Math.floor(this.tier.width / COLOR_DIV), h: Math.floor(this.tier.height / COLOR_DIV) };
  }

  private writeParams(agents: number, overrideDims?: { w: number; h: number }) {
    const dims = overrideDims ?? { w: this.tier.width, h: this.tier.height };
    const cw = Math.floor(dims.w / COLOR_DIV);
    const ch = Math.floor(dims.h / COLOR_DIV);

    const cur = this.smooth.snapshot();
    const put = (off: number, a: number, b: number, c: number) => {
      this.pF[off] = a; this.pF[off + 1] = b; this.pF[off + 2] = c; this.pF[off + 3] = 0;
    };

    // Species A — the smoothed current parameters
    put(0,  cur.sd0, cur.sd1, cur.sd2);
    put(4,  cur.sa0, cur.sa1, cur.sa2);
    put(8,  cur.ra0, cur.ra1, cur.ra2);
    put(12, cur.md0, cur.md1, cur.md2);
    // Species B — what the cursor blends toward. With no steer target selected,
    // B is written as a copy of A, which is what makes mix(A, B, t) collapse to A
    // for every t and genuinely disables steering rather than morphing back
    // toward the untuned preset.
    const t = this.steerSpeciesId === null ? cur : this.steerTarget;
    put(16, t.sd0, t.sd1, t.sd2);
    put(20, t.sa0, t.sa1, t.sa2);
    put(24, t.ra0, t.ra1, t.ra2);
    put(28, t.md0, t.md1, t.md2);

    this.pU[32] = dims.w; this.pU[33] = dims.h; this.pU[34] = cw; this.pU[35] = ch;
    this.pU[36] = agents;
    this.pU[37] = this.dispatchStride(agents);
    this.pU[38] = this.clock.step >>> 0;
    this.pU[39] = 0x9e37;

    this.pF[40] = cur.decay;
    this.pF[41] = cur.deposit;
    this.pF[42] = cur.colorDecay;
    this.pF[43] = cur.affinity;

    this.pF[44] = this.cursor.x;
    this.pF[45] = this.cursor.y;
    this.pF[46] = this.steerRadiusFrac * dims.h;
    this.pF[47] = this.strength.current;

    this.pF[48] = cur.exposure;
    this.pF[49] = cur.contrast;
    this.pF[50] = cur.colorSharpen;
    this.pF[51] = this.canvasAspect;

    const lab = (o: number, col: { L: number; a: number; b: number }) => {
      this.pF[o] = col.L; this.pF[o + 1] = col.a; this.pF[o + 2] = col.b; this.pF[o + 3] = 1;
    };
    lab(52, oklchToOklab(this.palette.ground));
    lab(56, oklchToOklab(colorForRole(this.palette, this.roles, 'dominant')));
    lab(60, oklchToOklab(colorForRole(this.palette, this.roles, 'secondary')));
    lab(64, oklchToOklab(colorForRole(this.palette, this.roles, 'highlight')));

    this.pF[68] = cur.respawn;
    this.pF[69] = 0; this.pF[70] = 0; this.pF[71] = 0;

    this.device.queue.writeBuffer(this.paramBuf, 0, this.pBytes);
  }

  private get canvasAspect(): number {
    if (!this.canvas || !this.canvas.height) return this.tier.width / this.tier.height;
    return this.canvas.width / this.canvas.height;
  }

  // ────────────────────────────────────────────────────────── cursor ──
  /**
   * Canvas UV (0..1, origin top-left) -> map coordinates.
   *
   * The render shader aspect-fits the 16:9 field into whatever shape the window
   * is, so a linear mapping from the canvas rect lands the cursor somewhere the
   * user is not pointing, by an amount that grows toward the edges. This applies
   * the same transform the fragment shader applies, and lives here so the two
   * cannot drift apart.
   *
   * Values outside 0..1 are kept rather than clamped: a pointer in the letterbox
   * margin genuinely has no influence, and the Gaussian falloff gives that free.
   */
  setCursorFromCanvasUV(u: number, v: number) {
    const { width: W, height: H } = this.tier;
    const canvasA = this.canvasAspect;
    const mapA = W / H;
    let fu = u, fv = v;
    if (canvasA > mapA) fu = (u - 0.5) * (canvasA / mapA) + 0.5;
    else                fv = (v - 0.5) * (mapA / canvasA) + 0.5;
    this.cursor.x = fu * W;
    this.cursor.y = fv * H;
  }

  /** Inverse of the above, for positioning DOM overlays over the field. */
  canvasUVFromMap(mx: number, my: number): [number, number] {
    const { width: W, height: H } = this.tier;
    const canvasA = this.canvasAspect;
    const mapA = W / H;
    let u = mx / W, v = my / H;
    if (canvasA > mapA) u = (u - 0.5) * (mapA / canvasA) + 0.5;
    else                v = (v - 0.5) * (canvasA / mapA) + 0.5;
    return [u, v];
  }

  /**
   * Radius of the steering falloff as a fraction of canvas HEIGHT, for the ring
   * overlay. The field is aspect-fit, so a circle in map space stays a circle on
   * screen; only the scale changes with which axis is the fitted one.
   */
  get steerRadiusCanvasFrac(): number {
    const canvasA = this.canvasAspect;
    const mapA = this.tier.width / this.tier.height;
    // canvas wider than the map: the map fills canvas height, so the fraction of
    // map height is already the fraction of canvas height.
    return canvasA > mapA
      ? this.steerRadiusFrac
      : this.steerRadiusFrac * (canvasA / mapA);
  }

  setSteering(on: boolean) { this.strength.target = on ? 1 : 0; }
  get steering() { return this.strength.current; }

  private dispatchStride(agents: number) {
    const wg = Math.ceil(agents / 64);
    return Math.min(wg, this.maxWgDim) * 64;
  }

  private dispatchGrid(agents: number) {
    const wg = Math.ceil(agents / 64);
    const gx = Math.min(wg, this.maxWgDim);
    return { gx, gy: Math.ceil(wg / gx) };
  }

  // ─────────────────────────────────────────────────────── stepping ──
  private encodeStep(enc: GPUCommandEncoder, agents: number, dims: { w: number; h: number }) {
    const { gx, gy } = this.dispatchGrid(agents);
    const cw = Math.floor(dims.w / COLOR_DIV), ch = Math.floor(dims.h / COLOR_DIV);

    const cp = enc.beginComputePass();
    cp.setPipeline(this.agentPipe);
    cp.setBindGroup(0, this.stepBG[this.ping]);
    cp.dispatchWorkgroups(gx, gy, 1);

    cp.setPipeline(this.diffTrailPipe);
    cp.setBindGroup(0, this.stepBG[this.ping]);
    cp.dispatchWorkgroups(Math.ceil(dims.w / 8), Math.ceil(dims.h / 8), 1);

    cp.setPipeline(this.diffColorPipe);
    cp.setBindGroup(0, this.stepBG[this.ping]);
    cp.dispatchWorkgroups(Math.ceil(cw / 8), Math.ceil(ch / 8), 1);
    cp.end();
  }

  /** GPU-timed probe used by calibration. rAF cadence cannot measure this. */
  private async probe(w: number, h: number, agents: number): Promise<number> {
    const dims = { w, h };
    const iters = 24;
    for (let i = 0; i < 6; i++) {
      this.writeParams(agents, dims);
      const enc = this.device.createCommandEncoder();
      this.encodeStep(enc, agents, dims);
      this.device.queue.submit([enc.finish()]);
      this.ping ^= 1;
    }
    await this.device.queue.onSubmittedWorkDone();

    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      this.writeParams(agents, dims);
      const enc = this.device.createCommandEncoder();
      this.encodeStep(enc, agents, dims);
      this.device.queue.submit([enc.finish()]);
      this.ping ^= 1;
    }
    await this.device.queue.onSubmittedWorkDone();
    return (performance.now() - t0) / iters;
  }

  // ─────────────────────────────────────────────────────── lifecycle ──
  /** Reseed and repopulate. Spawn is deliberately non-uniform — a flat field is
   *  the corpus's number-one named cause of cheap-looking output. */
  reset(seed = this.seed) {
    this.seed = seed;
    const rng = rngFromSeed(seed);

    const { width: W, height: H } = this.tier;
    // Seed the CEILING, not the current count. The governor may ramp back up to
    // the ceiling at any time and every agent it enables must already hold valid
    // state — anything unseeded reads zeroed memory and lands at the map origin.
    const n = Math.max(
      this.governor.agents,
      this.calibration?.agents ?? this.governor.ceiling,
    );
    this.governor.setCeiling(n);
    this.seeded = n;

    // Zero the fields
    const zeroT = new Float32Array(Math.min(W * H, 1 << 20));
    for (let off = 0; off < W * H; off += zeroT.length) {
      const len = Math.min(zeroT.length, W * H - off);
      for (const b of this.trail) {
        this.device.queue.writeBuffer(b, off * 4, zeroT.buffer, 0, len * 4);
      }
    }
    const { w: cw, h: ch } = this.colorDims();
    const zeroC = new Float32Array(cw * ch * 4);
    for (const b of this.colorF) this.device.queue.writeBuffer(b, 0, zeroC);

    // Asymmetric spawn centre — a dead-centre bloom reads as a logo, not a picture.
    const cx = W * (0.42 + rng() * 0.16);
    const cy = H * (0.44 + rng() * 0.14);
    const R = Math.min(W, H) * 0.34;

    const CHUNK = 1 << 17;
    const buf = new Float32Array(CHUNK * 4);
    const roleIdx = [0, 1, 2];
    const roleW = ROLES.map(r => ROLE_WEIGHTS[r]);

    let done = 0;
    while (done < n) {
      const count = Math.min(CHUNK, n - done);
      for (let i = 0; i < count; i++) {
        const a = rng() * Math.PI * 2;
        // shaped radius, not sqrt-uniform: density falls off unevenly on purpose
        const r = R * Math.sqrt(shaped(rng, 1.3)) * (1 + gaussian(rng, 0, 0.06));
        buf[i * 4 + 0] = ((cx + Math.cos(a) * r) % W + W) % W;
        buf[i * 4 + 1] = ((cy + Math.sin(a) * r) % H + H) % H;
        buf[i * 4 + 2] = rng() * Math.PI * 2;
        buf[i * 4 + 3] = weighted(rng, roleIdx, roleW);
      }
      this.device.queue.writeBuffer(this.agentBuf, done * AGENT_BYTES, buf.buffer, 0, count * AGENT_BYTES);
      done += count;
    }

    this.clock.reset();
    this.timer.clear();
    this.refreshSteer();
    this.ping = 0;
  }

  setSpecies(s: Species) {
    this.species = s;
    const f = flatten(s);
    for (const k of FLAT_KEYS) this.smooth.setTarget(k, f[k]);
    this.refreshSteer();
  }

  /** EngineHost surface — resolves the id and delegates. */
  setSpeciesById(id: string) {
    this.setSpecies(speciesById(id));
  }

  /** Choose what the cursor blends toward. `null` disables steering by making B
   *  identical to A, which is what mix() collapsing to A means. */
  setSteerSpecies(id: string | null) {
    this.steerSpeciesId = id;
    this.refreshSteer();
  }

  private refreshSteer() {
    this.steerTarget = flatten(speciesById(this.steerSpeciesId ?? this.species.id));
  }

  /** Widened to `string` for EngineHost — unknown keys are silently ignored,
   *  which is how the RD/Physarum swap safely lets a full parameter set flow
   *  through both engines. */
  setParam(key: string, value: number) {
    if (!(key in FLAT_BOUNDS)) return;
    this.smooth.setTarget(key as keyof FlatParams, value);
  }

  /** Response frequency for every steered parameter, in Hz. Damping is pinned at
   *  or above critical — see the note in smoothing.ts. */
  setResponse(f: number, z: number = SIM_Z) {
    this.smooth.setResponseAll(simResponse(f, z));
  }

  start() {
    if (this.running || !this.status.ready) return;
    this.running = true;
    const loop = (now: number) => {
      if (!this.running) return;
      this.frame(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** Release GPU memory. React StrictMode mounts effects twice in development,
   *  so without this every reload leaks a full set of buffers. */
  destroy() {
    this.stop();
    this.listeners.clear();
    for (const b of [this.agentBuf, this.paramBuf, ...this.trail, ...this.colorF]) {
      try { b?.destroy(); } catch { /* already gone */ }
    }
    this.trail = [];
    this.colorF = [];
  }

  private frame(now: number) {
    this.timer.mark(now);

    const steps = this.clock.advance(now);
    const dims = { w: this.tier.width, h: this.tier.height };

    for (let s = 0; s < steps; s++) {
      this.smooth.step(SIM_DT);
      this.strength.step(SIM_DT);
      this.writeParams(this.governor.agents, dims);
      const enc = this.device.createCommandEncoder();
      this.encodeStep(enc, this.governor.agents, dims);
      this.device.queue.submit([enc.finish()]);
      this.ping ^= 1;
    }

    // Render always, even on a frame with zero sim steps — otherwise the canvas
    // flickers when the accumulator happens to land short.
    const enc = this.device.createCommandEncoder();
    const rp = enc.beginRenderPass({
      colorAttachments: [{
        view: this.ctx.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear', storeOp: 'store',
      }],
    });
    rp.setPipeline(this.renderPipe);
    rp.setBindGroup(0, this.renderBG[this.ping]);
    rp.draw(3);
    rp.end();
    this.device.queue.submit([enc.finish()]);

    // Agent count may change here. Nothing to re-upload: the governor's ceiling
    // is pinned to `seeded` by reset(), so every agent it can enable already
    // holds valid state.
    this.governor.update(this.timer.median, this.timer.count);

    if (this.clock.step % 15 === 0) this.emit();
  }

  // ───────────────────────────────────────────────────────── status ──
  onStatus(fn: StatusListener) {
    this.listeners.add(fn);
    fn(this.getStatus());
    return () => { this.listeners.delete(fn); };
  }

  getStatus(): EngineStatus {
    return {
      ...this.status,
      tier: this.tier,
      agents: this.governor.agents,
      fps: this.timer.fps,
      frameMs: this.timer.median,
      step: this.clock.step,
    };
  }

  private emit() {
    const s = this.getStatus();
    for (const fn of this.listeners) fn(s);
  }

  // ──────────────────────────────────────────────────────── capture ──
  /**
   * Freeze the current field and develop it. `settings.longEdge` decides whether
   * this is a fast preview or a print-scale plate; everything else is identical,
   * which is what makes the preview honest.
   */
  async develop(settings: DevelopSettings): Promise<DevelopedImage> {
    if (!this.developer) this.developer = new DevelopRenderer(this.device);
    const cur = this.smooth.snapshot();
    const { w: cw, h: ch } = this.colorDims();
    // The freshly diffused buffers are at 1-ping, matching what is on screen.
    const idx = 1 - this.ping;
    return this.developer.render({
      trail: this.trail[idx],
      color: this.colorF[idx],
      trailW: this.tier.width, trailH: this.tier.height,
      colorW: cw, colorH: ch,
      palette: this.palette,
      roles: this.roles,
      exposure: cur.exposure,
      contrast: cur.contrast,
      colorSharpen: cur.colorSharpen,
      seed: this.clock.step,
    }, settings);
  }

  snapshotState() {
    return {
      seed: this.seed,
      speciesId: this.species.id,
      paletteId: this.palette.id,
      roles: this.roles,
      params: this.smooth.snapshot(),
      step: this.clock.step,
    };
  }

  get currentTier() { return this.tier; }
  get seededAgents() { return this.seeded; }
}
