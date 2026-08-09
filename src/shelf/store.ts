/**
 * The shelf — local-first plate storage.
 *
 * No account, no server, no sync. Plates live in IndexedDB on this machine.
 *
 * Undo applies HERE and to parameter changes, never to the canvas: a live
 * simulation has no undo because time only runs forward. The branching-history
 * and undo-as-delete material from the research maps cleanly onto a shelf of
 * captures and not at all onto a running field — which is the single most useful
 * thing those documents contribute.
 */

import type { RoleMap } from '../color/palette';
import type { EngineModeId } from '../session';

export interface Plate {
  id: string;
  createdAt: number;
  /** Which engine family produced this plate. Physarum plates from before this
   *  field existed decode as 'physarum' — see the loader in useShelf. */
  modeId?: EngineModeId;
  seed: string;
  speciesId: string;
  paletteId: string;
  roles: RoleMap;
  /** Mode-shaped parameter map. Physarum plates carry FlatParams keys;
   *  reaction plates carry ReactionFlatParams keys. Typed access happens at
   *  the mode-branching layer, never here. */
  params: Record<string, number>;
  step: number;
  width: number;
  height: number;
  /** Full develop output. */
  image: Blob;
  /** Legible shelf thumbnail. */
  thumb: Blob;
  squint: { structure: number; focal: number; chroma: number };
  /** Plate this was branched from, if any. */
  parentId?: string;
  starred?: boolean;
}

const DB_NAME = 'algoart';
const DB_VERSION = 1;
const STORE = 'plates';

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: 'id' });
        os.createIndex('createdAt', 'createdAt');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(db => new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

export const putPlate = (p: Plate) => tx('readwrite', s => s.put(p) as IDBRequest<IDBValidKey>);
export const deletePlate = (id: string) => tx('readwrite', s => s.delete(id) as unknown as IDBRequest<undefined>);
export const getPlate = (id: string) => tx<Plate | undefined>('readonly', s => s.get(id));

export async function allPlates(): Promise<Plate[]> {
  const list = await tx<Plate[]>('readonly', s => s.getAll());
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

/** Star toggle. IndexedDB records are schemaless, so `starred` needs no
 *  migration — plates written before it existed simply read back undefined. */
export async function toggleStar(id: string): Promise<void> {
  const p = await getPlate(id);
  if (p) await putPlate({ ...p, starred: !p.starred });
}

export const newId = () =>
  `${Date.now().toString(36)}-${Math.floor(performance.now() * 1000).toString(36).slice(-4)}`;

/**
 * Thumbnails at 240px, not the 120px the research cites. That figure comes from a
 * study of CHARTS — high-contrast artefacts with distinct structural signatures.
 * Field art is far less distinguishable at that size; forty plates at 120px are
 * forty grey smudges. Contrast is boosted on top, because a faithful downsample
 * of a low-contrast plate is not a recognisable thumbnail.
 */
export const THUMB_W = 240;

export async function makeThumb(
  pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number,
): Promise<Blob> {
  const tw = THUMB_W;
  const th = Math.max(1, Math.round((tw * height) / width));

  const src = document.createElement('canvas');
  src.width = width; src.height = height;
  src.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0);

  const dst = document.createElement('canvas');
  dst.width = tw; dst.height = th;
  const ctx = dst.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.filter = 'contrast(1.14) saturate(1.10)';
  ctx.drawImage(src, 0, 0, tw, th);

  return new Promise((resolve, reject) =>
    dst.toBlob(b => (b ? resolve(b) : reject(new Error('thumb encode failed'))), 'image/webp', 0.9));
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
