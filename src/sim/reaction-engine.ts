/**
 * Reaction-Diffusion engine — sibling of PhysarumEngine, implements EngineHost.
 *
 * Field-based, not agent-based: two concentration channels A and B evolve
 * under the Gray-Scott PDE described in reaction-shaders.ts. Everything above
 * the engine layer is mode-neutral, so this file only has to provide the
 * EngineHost surface — the useEngine hook picks which concrete engine to
 * construct from the SessionState.modeId.
 *
 * The render pass reuses the exact fragment shader shape Physarum uses,
 * because both engines write into the same trail + color display buffers that
 * shader knows how to sample. Compute is where the two diverge. The develop
 * pass (grain, tone, palette, margin) is a shared DevelopRenderer instance and
 * doesn't need to know the family at all.
 *
 * Field resolution is fixed at 480x270 across tiers. RD is expensive per cell
 * (Laplacian × 8 neighbours × 2 channels × several sub-steps per frame), and
 * pushing it to 1920x1080 buys nothing legible — spots at that resolution just
 * look like the same spots with more grain around them. The output plate is
 * upscaled by the develop pass the same way Physarum's field is.
 */

import { REACTION_COMPUTE_WGSL, REACTION_RENDER_WGSL } from './reaction-shaders';
import { Clock, FrameTimer, SIM_DT } from './clock';
import { SmoothedBank, simResponse, DEFAULT_F, SIM_Z } from './smoothing';
import {
  REACTION_SPECIES, REACTION_FLAT_KEYS, REACTION_BOUNDS,
  flattenReaction, reactionSpeciesById,
  type ReactionSpecies, type ReactionFlatParams,
} from './reaction-species';
import type { ResTier } from './quality';
import { rngFromSeed } from './rng';
import {
  PALETTES, IDENTITY_ROLES, colorForRole,
  type Palette, type RoleMap,
} from '../color/palette';
import { oklchToOklab } from '../color/oklch';
import { DevelopRenderer, type DevelopedImage } from '../develop/renderer';
import type { DevelopSettings } from '../develop/grain';
import type {
  EngineHost, EngineStatus, SnapshotState, StatusListener,
} from './engine';

/** RD-only compute uniform: 16 floats (4 vec4s). */
const REACTION_UNIFORM_FLOATS = 16;
/** Presentation uniform — same 72-float shape as Physarum's `Params` struct,
 *  because the render fragment shader is the shared one that reads it. */
const PRESENT_UNIFORM_FLOATS = 72;

/** Fixed field size. A 480x270 grid is 129,600 cells — three orders of
 *  magnitude less than the top Physarum tier's trail, and still large enough
 *  that a spot or stripe field reads as textured rather than blocky. */
const RD_WIDTH = 480;
const RD_HEIGHT = 270;
/** Sub-steps per rAF frame. Gray-Scott is stiff-ish: a spot pattern takes
 *  several thousand steps to develop from a seed blob, and at fixed dt≤1.4
 *  that is ~5-10 seconds of wall clock. Twenty per frame lets the pattern
 *  evolve visibly rather than "did anything happen?" And 20×130k cells with a
 *  nine-point stencil is ~50 megaops per frame — cheap for any WebGPU device
 *  that can run the Physarum engine. */
const RD_SUBSTEPS = 20;

/** Reaction-diffusion pseudo-"tier" for the status readout — the RD engine
 *  doesn't scale, so this is what the UI sees. */
const RD_TIER: ResTier = { name: 'reaction', width: RD_WIDTH, height: RD_HEIGHT };

export class ReactionEngine implements EngineHost {
  private device!: GPUDevice;
  private ctx!: GPUCanvasContext;
  private canvas!: HTMLCanvasElement;
  private format!: GPUTextureFormat;

  private abBuf: GPUBuffer[] = [];
  private trailBuf!: GPUBuffer;
  private colorBuf!: GPUBuffer;
  private reactionUniform!: GPUBuffer;
  private presentUniform!: GPUBuffer;

  private stepPipe!: GPUComputePipeline;
  private renderPipe!: GPURenderPipeline;
  private stepBG: GPUBindGroup[] = [];
  private renderBG!: GPUBindGroup;

  private rBytes = new ArrayBuffer(REACTION_UNIFORM_FLOATS * 4);
  private rF = new Float32Array(this.rBytes);
  private rU = new Uint32Array(this.rBytes);

  private pBytes = new ArrayBuffer(PRESENT_UNIFORM_FLOATS * 4);
  private pF = new Float32Array(this.pBytes);
  private pU = new Uint32Array(this.pBytes);

  private clock = new Clock();
  private timer = new FrameTimer();
  private developer?: DevelopRenderer;
  private ping = 0;
  private raf = 0;
  private running = false;

  private smooth = new SmoothedBank<keyof ReactionFlatParams>(
    flattenReaction(REACTION_SPECIES[0]), simResponse(DEFAULT_F), REACTION_BOUNDS,
  );

  private status: EngineStatus = {
    ready: false, backend: 'unsupported', adapter: '',
    tier: RD_TIER, agents: RD_WIDTH * RD_HEIGHT, fps: 0, frameMs: 0, step: 0,
  };
  private listeners = new Set<StatusListener>();

  seed = 'algoart';
  species: ReactionSpecies = REACTION_SPECIES[0];
  palette: Palette = PALETTES[0];
  roles: RoleMap = IDENTITY_ROLES;
  tier: ResTier = RD_TIER;

  cursor = { x: -1e6, y: -1e6 };
  steerRadiusFrac = 0.18;
  private strength = { current: 0, target: 0 };

  // ─────────────────────────────────────────────────────── setup ──
  async init(canvas: HTMLCanvasElement): Promise<boolean> {
    if (!navigator.gpu) {
      this.fail('This browser has no WebGPU.');
      return false;
    }
    let adapter: GPUAdapter | null = null;
    try { adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }); } catch { /* fall through */ }
    if (!adapter) { this.fail('WebGPU is present but no graphics adapter was offered.'); return false; }

    try {
      this.device = await adapter.requestDevice();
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
    this.smooth.snapAll(flattenReaction(this.species));

    this.status = {
      ...this.status, backend: 'webgpu', adapter: adapterLabel, ready: true,
    };

    this.reset(this.seed);
    this.emit();
    return true;
  }

  private fail(error: string) {
    this.status = { ...this.status, ready: false, backend: 'unsupported', error };
    this.emit();
  }

  private allocate() {
    const cells = RD_WIDTH * RD_HEIGHT;
    const S = GPUBufferUsage.STORAGE;

    for (let i = 0; i < 2; i++) {
      this.abBuf.push(this.device.createBuffer({
        size: cells * 8,   // vec2f = 8 bytes
        usage: S | GPUBufferUsage.COPY_DST,
      }));
    }
    this.trailBuf = this.device.createBuffer({
      size: cells * 4,
      usage: S | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.colorBuf = this.device.createBuffer({
      size: cells * 16,
      usage: S | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.reactionUniform = this.device.createBuffer({
      size: REACTION_UNIFORM_FLOATS * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.presentUniform = this.device.createBuffer({
      size: PRESENT_UNIFORM_FLOATS * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  private buildPipelines() {
    const d = this.device;
    const CS = GPUShaderStage.COMPUTE;
    const FS = GPUShaderStage.FRAGMENT;

    const stepBGL = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: CS, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: CS, buffer: { type: 'storage' } },
        { binding: 2, visibility: CS, buffer: { type: 'storage' } },
        { binding: 3, visibility: CS, buffer: { type: 'storage' } },
        { binding: 4, visibility: CS, buffer: { type: 'uniform' } },
      ],
    });
    const renderBGL = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: FS, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: FS, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: FS, buffer: { type: 'uniform' } },
      ],
    });

    const cMod = d.createShaderModule({ code: REACTION_COMPUTE_WGSL, label: 'rd-compute' });
    const rMod = d.createShaderModule({ code: REACTION_RENDER_WGSL, label: 'rd-render' });

    // Report WGSL compilation errors where they happen, same rationale as the
    // physarum engine — otherwise they surface as "invalid pipeline" at draw.
    for (const [name, mod, src] of [
      ['rd-compute', cMod, REACTION_COMPUTE_WGSL] as const,
      ['rd-render', rMod, REACTION_RENDER_WGSL] as const,
    ]) {
      mod.getCompilationInfo().then(info => {
        for (const m of info.messages) {
          if (m.type === 'info') continue;
          const line = src.split('\n')[m.lineNum - 1] ?? '';
          console.error(`[wgsl:${name}] ${m.type} ${m.lineNum}:${m.linePos} — ${m.message}\n  ${line.trim()}`);
        }
      });
    }

    this.stepPipe = d.createComputePipeline({
      layout: d.createPipelineLayout({ bindGroupLayouts: [stepBGL] }),
      compute: { module: cMod, entryPoint: 'reactionStep' },
    });
    this.renderPipe = d.createRenderPipeline({
      layout: d.createPipelineLayout({ bindGroupLayouts: [renderBGL] }),
      vertex: { module: rMod, entryPoint: 'vsMain' },
      fragment: { module: rMod, entryPoint: 'fsMain', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list' },
    });

    const mkStep = (i: number) => d.createBindGroup({
      layout: stepBGL,
      entries: [
        { binding: 0, resource: { buffer: this.abBuf[i] } },
        { binding: 1, resource: { buffer: this.abBuf[1 - i] } },
        { binding: 2, resource: { buffer: this.trailBuf } },
        { binding: 3, resource: { buffer: this.colorBuf } },
        { binding: 4, resource: { buffer: this.reactionUniform } },
      ],
    });
    this.stepBG = [mkStep(0), mkStep(1)];

    this.renderBG = d.createBindGroup({
      layout: renderBGL,
      entries: [
        { binding: 0, resource: { buffer: this.trailBuf } },
        { binding: 1, resource: { buffer: this.colorBuf } },
        { binding: 2, resource: { buffer: this.presentUniform } },
      ],
    });
  }

  // ─────────────────────────────────────────────────── parameters ──
  private writeReactionParams() {
    const cur = this.smooth.snapshot();
    // dims
    this.rU[0] = RD_WIDTH; this.rU[1] = RD_HEIGHT; this.rU[2] = 0; this.rU[3] = 0;
    // step: Du, Dv, F, k
    this.rF[4] = cur.Du; this.rF[5] = cur.Dv; this.rF[6] = cur.F; this.rF[7] = cur.k;
    // time: dt, cursorX, cursorY, cursorRadius (in RD field units, not canvas)
    this.rF[8] = cur.dt;
    this.rF[9] = this.cursor.x;
    this.rF[10] = this.cursor.y;
    this.rF[11] = Math.max(1, this.steerRadiusFrac * RD_HEIGHT);
    // steer: strength (0..1), injectRate, _, _
    this.rF[12] = this.strength.current;
    this.rF[13] = 0.15;   // injection intensity — tuned to feel like painting V
    this.rF[14] = 0; this.rF[15] = 0;
    this.device.queue.writeBuffer(this.reactionUniform, 0, this.rBytes);
  }

  private writePresentParams() {
    const cur = this.smooth.snapshot();
    // dims: trailW, trailH, colorW, colorH — RD keeps both at field res
    this.pU[32] = RD_WIDTH; this.pU[33] = RD_HEIGHT;
    this.pU[34] = RD_WIDTH; this.pU[35] = RD_HEIGHT;

    // tone: exposure, contrast, colorSharpen, canvasAspect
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

    this.device.queue.writeBuffer(this.presentUniform, 0, this.pBytes);
  }

  private get canvasAspect(): number {
    if (!this.canvas || !this.canvas.height) return RD_WIDTH / RD_HEIGHT;
    return this.canvas.width / this.canvas.height;
  }

  // ────────────────────────────────────────────────────────── cursor ──
  setCursorFromCanvasUV(u: number, v: number) {
    const canvasA = this.canvasAspect;
    const mapA = RD_WIDTH / RD_HEIGHT;
    let fu = u, fv = v;
    if (canvasA > mapA) fu = (u - 0.5) * (canvasA / mapA) + 0.5;
    else                fv = (v - 0.5) * (mapA / canvasA) + 0.5;
    this.cursor.x = fu * RD_WIDTH;
    this.cursor.y = fv * RD_HEIGHT;
  }

  get steerRadiusCanvasFrac(): number {
    const canvasA = this.canvasAspect;
    const mapA = RD_WIDTH / RD_HEIGHT;
    return canvasA > mapA
      ? this.steerRadiusFrac
      : this.steerRadiusFrac * (canvasA / mapA);
  }

  setSteering(on: boolean) { this.strength.target = on ? 1 : 0; }
  get steering() { return this.strength.current; }

  // ─────────────────────────────────────────────────────── lifecycle ──
  /** Seed the AB field. A = 1 everywhere; B = 0 except a soft central blob
   *  of B = 1, jittered by the seed's RNG so two seeds don't reset to the
   *  same starting pattern. */
  reset(seed = this.seed) {
    this.seed = seed;
    const rng = rngFromSeed(seed);

    const cells = RD_WIDTH * RD_HEIGHT;
    const initial = new Float32Array(cells * 2);
    // Asymmetric centre — a dead-centre blob reads as a logo rather than a
    // developing field.
    const cx = RD_WIDTH * (0.42 + rng() * 0.16);
    const cy = RD_HEIGHT * (0.44 + rng() * 0.14);
    const rBlob = Math.min(RD_WIDTH, RD_HEIGHT) * 0.12;
    for (let y = 0; y < RD_HEIGHT; y++) {
      for (let x = 0; x < RD_WIDTH; x++) {
        const dx = x - cx, dy = y - cy;
        const d2 = dx * dx + dy * dy;
        const b = Math.exp(-d2 / (rBlob * rBlob));
        // A little jitter on both channels — a perfectly uniform starting field
        // never breaks symmetry, and the Gray-Scott PDE without noise is a
        // stationary point. Extra noise everywhere on B lets patterns nucleate
        // wherever, not only from the seed blob.
        const jitterA = (rng() - 0.5) * 0.04;
        const jitterB = rng() * 0.04;
        const i = (y * RD_WIDTH + x) * 2;
        initial[i] = 1.0 + jitterA;
        initial[i + 1] = Math.min(1.0, b + jitterB);
      }
    }
    this.device.queue.writeBuffer(this.abBuf[0], 0, initial.buffer);
    this.device.queue.writeBuffer(this.abBuf[1], 0, initial.buffer);

    // Zero the display buffers — the first step writes them, but until then
    // the render pass would sample garbage.
    this.device.queue.writeBuffer(this.trailBuf, 0, new Float32Array(cells).buffer);
    this.device.queue.writeBuffer(this.colorBuf, 0, new Float32Array(cells * 4).buffer);

    this.clock.reset();
    this.timer.clear();
    this.ping = 0;
  }

  setSpecies(s: ReactionSpecies) {
    this.species = s;
    const f = flattenReaction(s);
    for (const k of REACTION_FLAT_KEYS) this.smooth.setTarget(k, f[k]);
  }

  setSpeciesById(id: string) {
    this.setSpecies(reactionSpeciesById(id));
  }

  setParam(key: string, value: number) {
    if (!(key in REACTION_BOUNDS)) return;
    this.smooth.setTarget(key as keyof ReactionFlatParams, value);
  }

  /** Physarum-only concept; RD has no species to blend so this is a no-op. */
  setSteerSpecies(_id: string | null) { /* no-op */ }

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

  destroy() {
    this.stop();
    this.listeners.clear();
    for (const b of [...this.abBuf, this.trailBuf, this.colorBuf, this.reactionUniform, this.presentUniform]) {
      try { b?.destroy(); } catch { /* already gone */ }
    }
    this.abBuf = [];
  }

  private frame(now: number) {
    this.timer.mark(now);

    // Ease the steer strength on both directions — pointerdown/up would
    // otherwise pop the injection on and off. This is the same one-line
    // approximation the physarum engine uses.
    const s = this.strength;
    s.current += (s.target - s.current) * 0.15;

    // RD ignores the Clock's fixed-timestep guard and just runs a fixed
    // number of substeps per rAF. Fixed-timestep is a determinism device for
    // simulations whose output depends on real time — the Physarum agent
    // update reads clock in its RNG seed and would drift if you ran variable
    // steps. RD has no such dependency: its state is a pure function of the
    // number of iterations, and rAF cadence already caps that at ~60/sec.
    // Advancing clock by 1 per rAF keeps the status readout meaningful.
    this.smooth.step(SIM_DT);
    this.clock.advance(now);

    for (let inner = 0; inner < RD_SUBSTEPS; inner++) {
      this.writeReactionParams();
      const enc = this.device.createCommandEncoder();
      const cp = enc.beginComputePass();
      cp.setPipeline(this.stepPipe);
      cp.setBindGroup(0, this.stepBG[this.ping]);
      cp.dispatchWorkgroups(Math.ceil(RD_WIDTH / 8), Math.ceil(RD_HEIGHT / 8), 1);
      cp.end();
      this.device.queue.submit([enc.finish()]);
      this.ping ^= 1;
    }

    // Present. Always render even on a frame with zero sim steps — otherwise
    // the canvas flickers when the accumulator lands short.
    this.writePresentParams();
    const enc = this.device.createCommandEncoder();
    const rp = enc.beginRenderPass({
      colorAttachments: [{
        view: this.ctx.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear', storeOp: 'store',
      }],
    });
    rp.setPipeline(this.renderPipe);
    rp.setBindGroup(0, this.renderBG);
    rp.draw(3);
    rp.end();
    this.device.queue.submit([enc.finish()]);

    // Emit ~4/sec regardless of clock cadence — the physarum-style
    // step-modulo approach silences when the sim under-runs its budget, and
    // an fps readout that never appears is a UI bug.
    if (now - this.lastEmit > 250) {
      this.lastEmit = now;
      this.emit();
    }
  }

  private lastEmit = 0;

  // ───────────────────────────────────────────────────────── status ──
  onStatus(fn: StatusListener) {
    this.listeners.add(fn);
    fn(this.getStatus());
    return () => { this.listeners.delete(fn); };
  }

  getStatus(): EngineStatus {
    return {
      ...this.status,
      tier: RD_TIER,
      agents: RD_WIDTH * RD_HEIGHT,   // cell count reported here — the stat
                                       // label reads "agents" but for RD the
                                       // count is fixed at field size.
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
  async develop(settings: DevelopSettings): Promise<DevelopedImage> {
    if (!this.developer) this.developer = new DevelopRenderer(this.device);
    const cur = this.smooth.snapshot();
    return this.developer.render({
      trail: this.trailBuf,
      color: this.colorBuf,
      trailW: RD_WIDTH, trailH: RD_HEIGHT,
      colorW: RD_WIDTH, colorH: RD_HEIGHT,
      palette: this.palette,
      roles: this.roles,
      exposure: cur.exposure,
      contrast: cur.contrast,
      colorSharpen: cur.colorSharpen,
      seed: this.clock.step,
    }, settings);
  }

  snapshotState(): SnapshotState {
    return {
      seed: this.seed,
      speciesId: this.species.id,
      paletteId: this.palette.id,
      roles: this.roles,
      params: this.smooth.snapshot(),
      step: this.clock.step,
    };
  }
}
