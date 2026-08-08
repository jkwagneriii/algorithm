import { DEVELOP_WGSL, MARGIN, mmPerPixel, type DevelopSettings } from './grain';
import { oklchToOklab } from '../color/oklch';
import type { Palette, RoleMap } from '../color/palette';
import { colorForRole } from '../color/palette';

const U_FLOATS = 32;   // 128 bytes — see Develop struct in grain.ts

export interface DevelopInput {
  trail: GPUBuffer;
  color: GPUBuffer;
  trailW: number; trailH: number;
  colorW: number; colorH: number;
  palette: Palette;
  roles: RoleMap;
  exposure: number;
  contrast: number;
  colorSharpen: number;
  seed: number;
}

export interface DevelopedImage {
  width: number;
  height: number;
  /** RGBA8, gamma-encoded sRGB. Pinned to a concrete ArrayBuffer because
   *  ImageData will not accept the ArrayBufferLike default. */
  pixels: Uint8ClampedArray<ArrayBuffer>;
}

/**
 * Renders a frozen field to an offscreen target at output resolution and reads it
 * back. Separate from the live render path on purpose: this one costs whatever it
 * costs, and never runs inside the frame loop.
 *
 * Note this is an upscale of the field rather than a re-simulation at print size.
 * Re-simulating at 4960px wide would need a trail map ~7x the area of the largest
 * tier, which Phase 0 showed is the dominant cost — it would take minutes. The
 * bilinear upscale holds up because grain is applied at OUTPUT resolution, which
 * restores high-frequency detail the upscale cannot.
 */
export class DevelopRenderer {
  private pipeline: GPURenderPipeline;
  private bgl: GPUBindGroupLayout;
  private uniform: GPUBuffer;
  private bytes = new ArrayBuffer(U_FLOATS * 4);
  private f32 = new Float32Array(this.bytes);
  private u32 = new Uint32Array(this.bytes);

  constructor(private device: GPUDevice) {
    this.bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    const mod = device.createShaderModule({ code: DEVELOP_WGSL, label: 'develop' });
    this.pipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.bgl] }),
      vertex: { module: mod, entryPoint: 'vsMain' },
      fragment: { module: mod, entryPoint: 'fsMain', targets: [{ format: 'rgba8unorm' }] },
      primitive: { topology: 'triangle-list' },
    });
    this.uniform = device.createBuffer({
      size: U_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  async render(input: DevelopInput, settings: DevelopSettings): Promise<DevelopedImage> {
    const d = this.device;
    const aspect = input.trailW / input.trailH;
    const width = settings.longEdge;
    const height = Math.round(settings.longEdge / aspect);

    this.u32[0] = input.trailW; this.u32[1] = input.trailH;
    this.u32[2] = input.colorW; this.u32[3] = input.colorH;
    this.u32[4] = width; this.u32[5] = height; this.u32[6] = 0; this.u32[7] = 0;

    this.f32[8]  = input.exposure;
    this.f32[9]  = input.contrast;
    this.f32[10] = input.colorSharpen;
    this.f32[11] = MARGIN;

    this.f32[12] = settings.grainStrength;
    this.f32[13] = settings.grainsPerMm;
    this.f32[14] = mmPerPixel(settings);
    this.f32[15] = input.seed % 1000;

    const lab = (o: number, c: { L: number; a: number; b: number }) => {
      this.f32[o] = c.L; this.f32[o + 1] = c.a; this.f32[o + 2] = c.b; this.f32[o + 3] = 1;
    };
    lab(16, oklchToOklab(input.palette.ground));
    lab(20, oklchToOklab(colorForRole(input.palette, input.roles, 'dominant')));
    lab(24, oklchToOklab(colorForRole(input.palette, input.roles, 'secondary')));
    lab(28, oklchToOklab(colorForRole(input.palette, input.roles, 'highlight')));
    d.queue.writeBuffer(this.uniform, 0, this.bytes);

    const target = d.createTexture({
      size: { width, height },
      format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });

    const bg = d.createBindGroup({
      layout: this.bgl,
      entries: [
        { binding: 0, resource: { buffer: input.trail } },
        { binding: 1, resource: { buffer: input.color } },
        { binding: 2, resource: { buffer: this.uniform } },
      ],
    });

    // copyTextureToBuffer requires bytesPerRow to be a multiple of 256.
    const bytesPerRow = Math.ceil(width * 4 / 256) * 256;
    const readback = d.createBuffer({
      size: bytesPerRow * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });

    const enc = d.createCommandEncoder();
    const rp = enc.beginRenderPass({
      colorAttachments: [{
        view: target.createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear', storeOp: 'store',
      }],
    });
    rp.setPipeline(this.pipeline);
    rp.setBindGroup(0, bg);
    rp.draw(3);
    rp.end();
    enc.copyTextureToBuffer({ texture: target }, { buffer: readback, bytesPerRow }, { width, height });
    d.queue.submit([enc.finish()]);

    await readback.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(readback.getMappedRange());

    // Strip row padding into a tight RGBA buffer.
    const pixels = new Uint8ClampedArray(new ArrayBuffer(width * height * 4));
    for (let y = 0; y < height; y++) {
      pixels.set(src.subarray(y * bytesPerRow, y * bytesPerRow + width * 4), y * width * 4);
    }
    readback.unmap();
    readback.destroy();
    target.destroy();

    return { width, height, pixels };
  }
}

export async function toPngBlob(img: DevelopedImage): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d')!;
  ctx.putImageData(new ImageData(img.pixels, img.width, img.height), 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/png'));
}
