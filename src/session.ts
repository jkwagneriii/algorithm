/**
 * Session encoding — the URL hash and the localStorage mirror.
 *
 * A generative field is only worth sharing if it reproduces. Everything needed
 * for that is small: a seed string, four ids, and twenty floats. The floats go
 * in as raw IEEE-754 rather than rounded decimals, so a restored session is
 * bit-identical to the one that was copied — a tuned value that comes back
 * slightly different is a field that diverges.
 *
 * Species and palette are stored by ID, never by index: reordering the SPECIES
 * or PALETTES arrays must not silently reinterpret links that already exist.
 */

import {
  FLAT_KEYS, flatten, speciesById, defaultSteerFor, type FlatParams,
} from './sim/species';
import { PALETTES, paletteById, roleMaps } from './color/palette';
import { DEFAULT_F, SIM_Z } from './sim/smoothing';

const VERSION = 3;
const STORE_KEY = 'algoart:last';

/**
 * Stable 32-bit hash of the current flat-key list, tagged into v3 links.
 *
 * Every float in the payload is positional: slot N is FLAT_KEYS[N]. Reorder or
 * rename FLAT_KEYS between builds and every existing link silently reinterprets
 * — a value tuned into `decay` comes back into `deposit`. The panel then feeds
 * an out-of-bounds number into the spring, which momentum-flights past the
 * clamp, and the field goes to NaN.
 *
 * On decode: if the tag matches this build, decode positionally as before. If
 * it doesn't, the mapping is ambiguous — fall back to the species preset for
 * params and keep everything else. The composition returns; the fine tuning is
 * lost, which is the recoverable failure. Future appends or reorders need a
 * fresh VERSION bump; the tag makes forgetting one loud instead of silent.
 */
function keysHashOf(keys: readonly string[]): number {
  let h = 5381 >>> 0;
  for (const k of keys) {
    for (let i = 0; i < k.length; i++) {
      h = ((h * 33) ^ k.charCodeAt(i)) >>> 0;
    }
    h = ((h * 33) ^ 0x2e) >>> 0;   // '.' separator between names
  }
  return h >>> 0;
}

/** Response frequency bounds, in Hz. Below 0.3 a change takes seconds to land
 *  and reads as the tool having stopped responding; above 8 it is a hard cut. */
export const F_RANGE = { min: 0.3, max: 8 };

export interface SessionState {
  seed: string;
  speciesId: string;
  steerId: string | null;
  paletteId: string;
  roleIdx: number;
  /** Steering response frequency, Hz. */
  f: number;
  /** Steering damping ratio. Pinned at or above critical for sim safety. */
  z: number;
  params: FlatParams;
}

// ────────────────────────────────────────────────── base64url floats ──
function floatsToB64(params: FlatParams): string {
  const f = new Float32Array(FLAT_KEYS.length);
  FLAT_KEYS.forEach((k, i) => { f[i] = params[k]; });
  const bytes = new Uint8Array(f.buffer);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64ToFloats(s: string): Float32Array | null {
  try {
    const pad = s.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(pad + '='.repeat((4 - (pad.length % 4)) % 4));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    // Trailing bytes that don't complete a float are dropped rather than throwing.
    return new Float32Array(bytes.buffer, 0, Math.floor(bytes.length / 4));
  } catch { return null; }
}

// ─────────────────────────────────────────────────────────── codec ──
const CURRENT_KEYS_HASH = keysHashOf(FLAT_KEYS);

export function encodeSession(s: SessionState): string {
  return [
    VERSION,
    encodeURIComponent(s.seed),
    s.speciesId,
    s.steerId ?? '_',
    s.paletteId,
    s.roleIdx,
    Math.round(s.f * 100),
    Math.round(s.z * 100),
    CURRENT_KEYS_HASH.toString(36),
    floatsToB64(s.params),
  ].join('.');
}

const clampF = (f: number) =>
  Number.isFinite(f) ? Math.min(F_RANGE.max, Math.max(F_RANGE.min, f)) : DEFAULT_F;

/**
 * A v1 link carried the old one-pole time constant. Map it to the frequency
 * whose spring covers comparable ground in comparable time, and pin damping to
 * critical — v1 motion could not overshoot, so a restored v1 link must not
 * start overshooting either.
 *
 * Version 1 links exist in the wild. Returning null for them, which is what an
 * unrecognised version does, would silently reset someone's saved field to the
 * defaults and look exactly like data loss.
 */
const fFromTau = (tau: number) => clampF(1 / (2 * Math.PI * tau));

export function decodeSession(hash: string): SessionState | null {
  const raw = hash.replace(/^#/, '');
  if (!raw) return null;
  const parts = raw.split('.');

  const version = Number(parts[0]);
  const v1 = version === 1 && parts.length >= 8;
  const v2 = version === 2 && parts.length >= 9;
  const v3 = version === 3 && parts.length >= 10;
  if (!v1 && !v2 && !v3) return null;

  const [, seedEnc, speciesRaw, steerRaw, paletteRaw, roleRaw] = parts;
  const floatsRaw = v1 ? parts[7] : v2 ? parts[8] : parts[9];

  let seed: string;
  try { seed = decodeURIComponent(seedEnc); } catch { return null; }
  if (!seed) return null;

  // speciesById / paletteById already fall back to the first entry, so an id
  // from a future build degrades to something valid rather than throwing.
  const species = speciesById(speciesRaw);
  const preset = flatten(species);

  const floats = b64ToFloats(floatsRaw);
  if (!floats) return null;
  const params = { ...preset };

  // v1 and v2 predate the keys tag — they carry an implicit "these floats map
  // to the FLAT_KEYS order at encode time." That order matches this build, so
  // decode them positionally. A future reorder would break these; a v4 bump
  // would leave them here as documented archaeology.
  //
  // v3 carries an explicit keys hash. On match, decode positionally. On
  // mismatch, the mapping is ambiguous — keep the preset params and restore
  // the composition instead of silently placing values into the wrong slots.
  const keysOk = v3 ? parts[8] === CURRENT_KEYS_HASH.toString(36) : true;
  if (keysOk) {
    // A short array is tolerated and filled from the preset, so appending a
    // parameter later stays backward compatible without a version bump.
    FLAT_KEYS.forEach((k, i) => {
      if (i < floats.length && Number.isFinite(floats[i])) params[k] = floats[i];
    });
  }

  const roleIdx = Number(roleRaw);

  let f: number;
  let z: number;
  if (v1) {
    const tauMs = Number(parts[6]);
    f = Number.isFinite(tauMs) && tauMs > 0 ? fFromTau(tauMs / 1000) : DEFAULT_F;
    z = SIM_Z;
  } else {
    f = clampF(Number(parts[6]) / 100);
    const zRaw = Number(parts[7]) / 100;
    z = Number.isFinite(zRaw) ? Math.min(2, Math.max(SIM_Z, zRaw)) : SIM_Z;
  }

  return {
    seed,
    speciesId: species.id,
    steerId: steerRaw === '_' ? null : speciesById(steerRaw).id,
    paletteId: paletteById(paletteRaw).id,
    roleIdx: Number.isInteger(roleIdx) && roleIdx >= 0 && roleIdx < roleMaps().length
      ? roleIdx : 0,
    f,
    z,
    params,
  };
}

// ────────────────────────────────────────────────────── persistence ──
export function defaultSession(seed: string, speciesId: string): SessionState {
  return {
    seed,
    speciesId,
    steerId: defaultSteerFor(speciesId),
    paletteId: PALETTES[0].id,
    roleIdx: 0,
    f: DEFAULT_F,
    z: SIM_Z,
    params: flatten(speciesById(speciesId)),
  };
}

/** Hash wins over the mirror: a link someone opened is an explicit intent. */
export function loadSession(): SessionState | null {
  const fromHash = decodeSession(location.hash);
  if (fromHash) return fromHash;
  try {
    const stored = localStorage.getItem(STORE_KEY);
    return stored ? decodeSession(stored) : null;
  } catch { return null; }
}

export function saveSession(s: SessionState) {
  const encoded = encodeSession(s);
  // replaceState, never pushState — pushState would make the Back button step
  // through every tick of a scrub gesture.
  try { history.replaceState(null, '', `#${encoded}`); } catch { /* file:// */ }
  try { localStorage.setItem(STORE_KEY, encoded); } catch { /* private mode */ }
}
