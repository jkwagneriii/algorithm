/**
 * Reaction-Diffusion (Gray-Scott) species presets.
 *
 * The classic activator-inhibitor model Turing described:
 *
 *   ∂A/∂t = Du·∇²A − A·B² + F(1 − A)
 *   ∂B/∂t = Dv·∇²B + A·B² − (F + k)·B
 *
 * Two chemicals diffuse and react. B consumes A autocatalytically; F is the
 * feed rate of fresh A, k is the extra kill rate on B. The pattern the field
 * settles into depends almost entirely on where (F, k) lands in the
 * two-parameter map John Pearson chartered in his 1993 paper "Complex Patterns
 * in a Simple System". The presets here name three well-known regions of that
 * map; the panel exposes F and k so a user can walk between them.
 */

/** Reaction-diffusion parameters, sim-facing. Declared as `type` (not
 *  `interface`) so it is structurally assignable to `Record<string, number>`
 *  at the session boundary. */
export type ReactionFlatParams = {
  /** Diffusion rate of activator A. */
  Du: number;
  /** Diffusion rate of inhibitor B. */
  Dv: number;
  /** Feed rate — how quickly A is replenished. */
  F: number;
  /** Extra kill rate on B, on top of F. */
  k: number;
  /** Simulation timestep. Above ~1.4 the Euler integrator diverges. */
  dt: number;
  /** Display tone. Reused verbatim from the Physarum render/develop pass. */
  exposure: number;
  contrast: number;
  colorSharpen: number;
};

export interface ReactionSpecies {
  id: string;
  name: string;
  blurb: string;
  Du: number;
  Dv: number;
  F: number;
  k: number;
  dt: number;
  exposure: number;
  contrast: number;
  colorSharpen: number;
}

export const REACTION_SPECIES: readonly ReactionSpecies[] = [
  {
    id: 'rd-spots',
    name: 'Spots',
    blurb: 'Grows outward and divides into a hexagonal pack of dots. Pearson region θ.',
    Du: 0.16, Dv: 0.08,
    F: 0.037, k: 0.060,
    dt: 1.0,
    exposure: 2.4, contrast: 0.9, colorSharpen: 2.6,
  },
  {
    id: 'rd-stripes',
    name: 'Stripes',
    blurb: 'Parallel bands that meander and merge. Pearson region β/η.',
    Du: 0.16, Dv: 0.08,
    F: 0.026, k: 0.055,
    dt: 1.0,
    exposure: 2.2, contrast: 0.95, colorSharpen: 2.4,
  },
  {
    id: 'rd-worms',
    name: 'Worms',
    blurb: 'Wandering filaments that split and rejoin. Pearson region ξ/κ.',
    Du: 0.16, Dv: 0.08,
    F: 0.055, k: 0.062,
    dt: 1.0,
    exposure: 2.3, contrast: 0.9, colorSharpen: 2.5,
  },
];

export const reactionSpeciesById = (id: string): ReactionSpecies =>
  REACTION_SPECIES.find(s => s.id === id) ?? REACTION_SPECIES[0];

export function flattenReaction(s: ReactionSpecies): ReactionFlatParams {
  return {
    Du: s.Du, Dv: s.Dv, F: s.F, k: s.k, dt: s.dt,
    exposure: s.exposure, contrast: s.contrast, colorSharpen: s.colorSharpen,
  };
}

/**
 * Hard clamp envelope for each parameter, in the units the shader receives.
 *
 * Same story as the Physarum bounds: the panel narrows what a user can *ask*
 * for, but the spring smoother carries momentum and can sail past its target.
 * Past the target is past the limit, and for Gray-Scott past the limit means
 * the Euler step blows up: at dt > 1.5 the field goes to NaN in about a second.
 */
export const REACTION_BOUNDS: Record<keyof ReactionFlatParams, { min: number; max: number }> = {
  Du: { min: 0.05, max: 0.30 },
  Dv: { min: 0.02, max: 0.15 },
  F:  { min: 0.005, max: 0.10 },
  k:  { min: 0.03, max: 0.075 },
  dt: { min: 0.25, max: 1.4 },
  exposure: { min: 0.4, max: 4.0 },
  contrast: { min: 0.5, max: 2.0 },
  colorSharpen: { min: 1.0, max: 8.0 },
};

export const REACTION_LIMITS = {
  Du: { min: 0.05, max: 0.30, step: 0.005 },
  Dv: { min: 0.02, max: 0.15, step: 0.005 },
  F:  { min: 0.005, max: 0.10, step: 0.001 },
  k:  { min: 0.03, max: 0.075, step: 0.0005 },
  dt: { min: 0.25, max: 1.4, step: 0.05 },
  exposure: { min: 0.4, max: 4.0, step: 0.05 },
  contrast: { min: 0.5, max: 2.0, step: 0.01 },
  colorSharpen: { min: 1.0, max: 8.0, step: 0.1 },
} as const;

export const REACTION_FLAT_KEYS = Object.keys(flattenReaction(REACTION_SPECIES[0])) as (keyof ReactionFlatParams)[];
