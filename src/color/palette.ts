/**
 * Curated palettes.
 *
 * There is no free hue picker anywhere in this product. Users choose from a
 * designed library and may reassign which colour plays which role — that single
 * constraint eliminates the "rainbow" failure outright, and role reassignment is
 * the most interesting safe knob available: it changes a plate dramatically and
 * every outcome is defensible.
 *
 * Weighting follows the corpus's 70/20/10 rule, but enforced on DEPOSITED colour
 * rather than on the palette definition. Weighting the definition is meaningless —
 * a user can pick three colours "70/20/10" and still get an even wash if the
 * agents distribute evenly.
 */

import { type Oklch, distance, toHex, toCss, mixOklch } from './oklch';

export type Role = 'dominant' | 'secondary' | 'highlight';
export const ROLES: readonly Role[] = ['dominant', 'secondary', 'highlight'];

/** The distribution the simulation must actually realise. */
export const ROLE_WEIGHTS: Record<Role, number> = {
  dominant: 0.70,
  secondary: 0.20,
  highlight: 0.10,
};

export interface Palette {
  id: string;
  name: string;
  /** Ground the plate sits on. Not deposited — this is the paper. */
  ground: Oklch;
  /** Exactly three, in default role order: dominant, secondary, highlight. */
  colors: [Oklch, Oklch, Oklch];
  note: string;
}

const c = (L: number, C: number, h: number): Oklch => ({ L, C, h });

export const PALETTES: readonly Palette[] = [
  {
    id: 'iron-gall',
    name: 'Iron Gall',
    ground: c(0.965, 0.008, 85),
    colors: [c(0.30, 0.045, 250), c(0.52, 0.075, 235), c(0.62, 0.155, 45)],
    note: 'Manuscript ink on aged paper. The rust highlight is the only warm thing in it.',
  },
  {
    id: 'cyanotype',
    name: 'Cyanotype',
    ground: c(0.925, 0.018, 230),
    colors: [c(0.34, 0.095, 245), c(0.55, 0.105, 225), c(0.90, 0.030, 95)],
    note: 'Blueprint chemistry. Highlight is the paper showing through, not a colour.',
  },
  {
    id: 'terracotta',
    name: 'Terracotta',
    ground: c(0.945, 0.014, 70),
    colors: [c(0.58, 0.115, 40), c(0.44, 0.070, 25), c(0.72, 0.135, 145)],
    note: 'Fired clay with a verdigris accent. Warm dominant, cool highlight.',
  },
  {
    id: 'nocturne',
    name: 'Nocturne',
    ground: c(0.145, 0.020, 265),
    colors: [c(0.42, 0.060, 270), c(0.60, 0.085, 290), c(0.86, 0.105, 95)],
    note: 'The one dark-ground palette. Light reads as emission rather than pigment.',
  },
  {
    id: 'lichen',
    name: 'Lichen',
    ground: c(0.940, 0.012, 120),
    colors: [c(0.56, 0.055, 145), c(0.68, 0.065, 115), c(0.40, 0.085, 25)],
    note: 'Muted greens close together, held apart by a single earth red.',
  },
  {
    id: 'risograph',
    name: 'Risograph',
    ground: c(0.955, 0.010, 90),
    colors: [c(0.60, 0.185, 25), c(0.58, 0.145, 250), c(0.80, 0.155, 105)],
    note: 'Three spot inks at full strength. The most saturated palette here.',
  },
  {
    id: 'graphite',
    name: 'Graphite',
    ground: c(0.930, 0.003, 250),
    colors: [c(0.38, 0.008, 250), c(0.58, 0.012, 250), c(0.50, 0.120, 30)],
    note: 'Near-monochrome. Structure has to carry the whole image.',
  },
  {
    id: 'sea-glass',
    name: 'Sea Glass',
    ground: c(0.950, 0.010, 195),
    colors: [c(0.66, 0.070, 195), c(0.52, 0.085, 215), c(0.74, 0.115, 65)],
    note: 'Cool and pale, warmed only at the highlight.',
  },
];

export const paletteById = (id: string): Palette =>
  PALETTES.find(p => p.id === id) ?? PALETTES[0];

// ───────────────────────────────────────────────── role assignment ──
/** Which palette index plays which role. Default is identity. */
export type RoleMap = [number, number, number];
export const IDENTITY_ROLES: RoleMap = [0, 1, 2];

export function colorForRole(p: Palette, roles: RoleMap, role: Role): Oklch {
  return p.colors[roles[ROLES.indexOf(role)]];
}

/** All six permutations — the full space of the role-assignment control. */
export function roleMaps(): RoleMap[] {
  return [
    [0, 1, 2], [0, 2, 1], [1, 0, 2],
    [1, 2, 0], [2, 0, 1], [2, 1, 0],
  ];
}

/** Index of a role map within roleMaps(), so a restored assignment can drive the
 *  same state the chip cycles through. Falls back to identity. */
export function roleIndexOf(r: RoleMap): number {
  const i = roleMaps().findIndex(m => m[0] === r[0] && m[1] === r[1] && m[2] === r[2]);
  return i < 0 ? 0 : i;
}

// ──────────────────────────────────────────────────── validation ──
/**
 * Minimum perceptual separation between palette entries.
 *
 * Deliberately well above the JND. ΔE JND is a 50%-detection threshold under
 * controlled lab conditions; on an actual display, reliably telling two colours
 * apart takes considerably more. Validating against the JND would produce
 * palettes that are technically distinct and practically mush. Calibrated by eye
 * against the library above, which all passes.
 */
export const MIN_SEPARATION = 0.10;

export interface PaletteIssue {
  palette: string;
  kind: 'separation' | 'ground-contrast';
  detail: string;
  value: number;
}

export function validatePalette(p: Palette): PaletteIssue[] {
  const issues: PaletteIssue[] = [];

  for (let i = 0; i < p.colors.length; i++) {
    for (let j = i + 1; j < p.colors.length; j++) {
      const d = distance(p.colors[i], p.colors[j]);
      if (d < MIN_SEPARATION) {
        issues.push({
          palette: p.id,
          kind: 'separation',
          detail: `colors ${i} and ${j} are ${d.toFixed(3)} apart (min ${MIN_SEPARATION})`,
          value: d,
        });
      }
    }
  }

  for (let i = 0; i < p.colors.length; i++) {
    const d = distance(p.colors[i], p.ground);
    if (d < MIN_SEPARATION) {
      issues.push({
        palette: p.id,
        kind: 'ground-contrast',
        detail: `color ${i} is ${d.toFixed(3)} from ground (min ${MIN_SEPARATION})`,
        value: d,
      });
    }
  }

  return issues;
}

export const validateLibrary = (): PaletteIssue[] => PALETTES.flatMap(validatePalette);

// ───────────────────────────────────────────────────────── output ──
export const hex = toHex;
export const css = toCss;

/** Ramp from ground toward a role colour — used for the render LUT. */
export function ramp(from: Oklch, to: Oklch, steps: number): Oklch[] {
  const out: Oklch[] = [];
  for (let i = 0; i < steps; i++) out.push(mixOklch(from, to, i / (steps - 1)));
  return out;
}
