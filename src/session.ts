/**
 * Session encoding — the URL hash and the localStorage mirror.
 *
 * A generative field is only worth sharing if it reproduces. Everything needed
 * for that is small: a mode id, a seed string, four other ids, and a handful
 * of floats. The floats go in as raw IEEE-754 rather than rounded decimals, so
 * a restored session is bit-identical to the one that was copied — a tuned
 * value that comes back slightly different is a field that diverges.
 *
 * Species and palette are stored by ID, never by index: reordering the SPECIES
 * or PALETTES arrays must not silently reinterpret links that already exist.
 *
 * v4 added a mode slot so a link records which engine family produced it.
 * v3 and older links are implicitly physarum.
 */

import {
  FLAT_KEYS, flatten, speciesById, defaultSteerFor,
} from './sim/species';
import {
  REACTION_FLAT_KEYS, flattenReaction, reactionSpeciesById, REACTION_SPECIES,
} from './sim/reaction-species';
import { PALETTES, paletteById, roleMaps } from './color/palette';
import { DEFAULT_F, SIM_Z } from './sim/smoothing';

const VERSION = 4;
const STORE_KEY = 'algoart:last';

/**
 * Which engine family is producing the field. Each has its own species
 * catalogue and parameter shape; the id lets the app pick which engine to
 * construct and which panel to draw.
 */
export type EngineModeId = 'physarum' | 'reaction';

const MODE_IDS: readonly EngineModeId[] = ['physarum', 'reaction'];

const isModeId = (s: string): s is EngineModeId =>
  MODE_IDS.includes(s as EngineModeId);

/** Per-mode registries. Adding a mode means adding an entry here and nothing
 *  else in this file. */
const KEYS_FOR_MODE: Record<EngineModeId, readonly string[]> = {
  physarum: FLAT_KEYS,
  reaction: REACTION_FLAT_KEYS,
};

function presetFor(mode: EngineModeId, speciesId: string): Record<string, number> {
  if (mode === 'reaction') return flattenReaction(reactionSpeciesById(speciesId));
  return flatten(speciesById(speciesId));
}

function resolveSpeciesId(mode: EngineModeId, id: string): string {
  if (mode === 'reaction') return reactionSpeciesById(id).id;
  return speciesById(id).id;
}

/**
 * Stable 32-bit hash of a mode's flat-key list, tagged into v3+ links.
 *
 * Every float in the payload is positional: slot N is KEYS_FOR_MODE[mode][N].
 * Reorder or rename the list between builds and every existing link silently
 * reinterprets — a value tuned into `decay` comes back into `deposit`. The
 * panel then feeds an out-of-bounds number into the spring, which
 * momentum-flights past the clamp, and the field goes to NaN.
 *
 * On decode: if the tag matches this build's hash for that mode, decode
 * positionally as before. If it doesn't, the mapping is ambiguous — fall back
 * to the species preset for params and keep everything else. The composition
 * returns; the fine tuning is lost, which is the recoverable failure. Future
 * appends or reorders need a fresh VERSION bump; the tag makes forgetting one
 * loud instead of silent.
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

const MODE_KEY_HASHES: Record<EngineModeId, string> = {
  physarum: keysHashOf(FLAT_KEYS).toString(36),
  reaction: keysHashOf(REACTION_FLAT_KEYS).toString(36),
};

/** Response frequency bounds, in Hz. Below 0.3 a change takes seconds to land
 *  and reads as the tool having stopped responding; above 8 it is a hard cut. */
export const F_RANGE = { min: 0.3, max: 8 };

export interface SessionState {
  /** Which engine family is running. Physarum is the default for anything
   *  loaded from before v4 links existed. */
  modeId: EngineModeId;
  seed: string;
  speciesId: string;
  /** Physarum-only; ignored by reaction sessions but always encoded so old
   *  clients that don't know about mode still decode a valid state. */
  steerId: string | null;
  paletteId: string;
  roleIdx: number;
  /** Steering response frequency, Hz. */
  f: number;
  /** Steering damping ratio. Pinned at or above critical for sim safety. */
  z: number;
  /** Mode-shaped parameter map — FlatParams keys for physarum,
   *  ReactionFlatParams keys for reaction. */
  params: Record<string, number>;
}

// ────────────────────────────────────────────────── base64url floats ──
function floatsToB64(params: Record<string, number>, keys: readonly string[]): string {
  const f = new Float32Array(keys.length);
  keys.forEach((k, i) => { f[i] = params[k] ?? 0; });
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
    return new Float32Array(bytes.buffer, 0, Math.floor(bytes.length / 4));
  } catch { return null; }
}

// ─────────────────────────────────────────────────────────── codec ──
export function encodeSession(s: SessionState): string {
  const keys = KEYS_FOR_MODE[s.modeId];
  return [
    VERSION,
    s.modeId,
    encodeURIComponent(s.seed),
    s.speciesId,
    s.steerId ?? '_',
    s.paletteId,
    s.roleIdx,
    Math.round(s.f * 100),
    Math.round(s.z * 100),
    MODE_KEY_HASHES[s.modeId],
    floatsToB64(s.params, keys),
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
  const v4 = version === 4 && parts.length >= 11;
  if (!v1 && !v2 && !v3 && !v4) return null;

  // v4 shifts every slot after the version by one to make room for the mode id.
  const modeId: EngineModeId = v4 && isModeId(parts[1]) ? parts[1] : 'physarum';
  const off = v4 ? 1 : 0;

  const seedEnc = parts[1 + off];
  const speciesRaw = parts[2 + off];
  const steerRaw = parts[3 + off];
  const paletteRaw = parts[4 + off];
  const roleRaw = parts[5 + off];

  let seed: string;
  try { seed = decodeURIComponent(seedEnc); } catch { return null; }
  if (!seed) return null;

  const speciesId = resolveSpeciesId(modeId, speciesRaw);
  const preset = presetFor(modeId, speciesId);

  const floatsRaw = v1 ? parts[7] : v2 ? parts[8] : v3 ? parts[9] : parts[10];
  const floats = b64ToFloats(floatsRaw);
  if (!floats) return null;
  const params = { ...preset };

  // v1 and v2 predate the keys tag — implicit "these floats map to the FLAT_KEYS
  // order at encode time." That order matches this build's physarum keys, so
  // decode them positionally.
  //
  // v3 and v4 carry an explicit per-mode keys hash. On match, decode
  // positionally. On mismatch, the mapping is ambiguous — keep the preset
  // params and restore the composition instead of silently placing values into
  // the wrong slots.
  const keys = KEYS_FOR_MODE[modeId];
  const hashSlot = v3 ? parts[8] : v4 ? parts[9] : null;
  const keysOk = hashSlot === null ? true : hashSlot === MODE_KEY_HASHES[modeId];
  if (keysOk) {
    keys.forEach((k, i) => {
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
    const fSlot = v4 ? parts[7] : parts[6];
    const zSlot = v4 ? parts[8] : parts[7];
    f = clampF(Number(fSlot) / 100);
    const zRaw = Number(zSlot) / 100;
    z = Number.isFinite(zRaw) ? Math.min(2, Math.max(SIM_Z, zRaw)) : SIM_Z;
  }

  // steerId — Physarum only. For reaction sessions we still decode it (a link
  // may carry either) but the engine ignores it.
  const steerId = steerRaw === '_'
    ? null
    : modeId === 'physarum'
      ? speciesById(steerRaw).id
      : steerRaw;

  return {
    modeId,
    seed,
    speciesId,
    steerId,
    paletteId: paletteById(paletteRaw).id,
    roleIdx: Number.isInteger(roleIdx) && roleIdx >= 0 && roleIdx < roleMaps().length
      ? roleIdx : 0,
    f,
    z,
    params,
  };
}

// ────────────────────────────────────────────────────── persistence ──
export function defaultSession(
  seed: string,
  modeId: EngineModeId,
  speciesId: string,
): SessionState {
  const params = presetFor(modeId, speciesId);
  return {
    modeId,
    seed,
    speciesId,
    steerId: modeId === 'physarum' ? defaultSteerFor(speciesId) : null,
    paletteId: PALETTES[0].id,
    roleIdx: 0,
    f: DEFAULT_F,
    z: SIM_Z,
    params,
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

/** Default species for a mode. Used when switching modes — the app needs a
 *  starting species without asking. */
export function defaultSpeciesFor(mode: EngineModeId): string {
  return mode === 'reaction' ? REACTION_SPECIES[0].id : speciesById('').id;
}
