import {
  useCallback, useEffect, useRef, useState, type MutableRefObject,
} from 'react';
import type { EngineHost } from '../sim/engine';
import {
  flatten, speciesById, defaultSteerFor, FLAT_KEYS,
} from '../sim/species';
import {
  flattenReaction, reactionSpeciesById, REACTION_FLAT_KEYS,
} from '../sim/reaction-species';
import { paletteById, roleMaps, type RoleMap } from '../color/palette';
import { newSeed } from '../sim/rng';
import {
  encodeSession, saveSession,
  type SessionState, type EngineModeId,
} from '../session';

/**
 * The single writer for engine state.
 *
 * Every mutation the UI can perform lives here. Nothing else may reach into
 * the engine ref — this is the contract that keeps "restoring a plate" and
 * "the user picked a species" from stepping on each other.
 *
 * All actions go through `applyState`, which writes the *full* next state to
 * both React and the engine in a fixed order:
 *
 *   1. setSpeciesById (writes the smoothing targets from the species preset)
 *   2. per-key setParam (overrides them with the state's actual params)
 *   3. setSteerSpecies (physarum-only; RD engines no-op)
 *   4. palette, roles, setResponse
 *   5. optional reseed
 *
 * The species → params order matters. Doing it the other way loses whatever
 * the user has tuned when they switch species and come back.
 *
 * Mode switching is a bigger deal: the engine itself has to be torn down and
 * rebuilt (useEngine handles that on the modeId prop). The controller reacts
 * to `engineGeneration` — which bumps whenever the engine ref points at a new
 * instance — by re-pushing the current session onto the fresh engine.
 */
export interface EngineController {
  session: SessionState;
  reach: number;
  setReach: (v: number) => void;

  applyState(next: SessionState, opts?: { reseed?: boolean }): void;
  setParam(k: string, v: number): void;
  /** Select a species. If `modeId` differs from the current mode, this also
   *  switches modes; useEngine will tear down and rebuild the engine. */
  selectSpecies(id: string, modeId?: EngineModeId): void;
  setSteerSpecies(id: string | null): void;
  setPalette(paletteId: string): void;
  cycleRoles(): void;
  setResponseF(f: number): void;
  revert(): void;
  reseed(seed?: string): void;
  encodeLinkFor(state?: SessionState): string;
}

function keysFor(mode: EngineModeId): readonly string[] {
  return mode === 'reaction' ? REACTION_FLAT_KEYS : FLAT_KEYS;
}

function presetFor(mode: EngineModeId, speciesId: string): Record<string, number> {
  return mode === 'reaction'
    ? flattenReaction(reactionSpeciesById(speciesId))
    : flatten(speciesById(speciesId));
}

export function useEngineController(
  initial: SessionState,
  engine: MutableRefObject<EngineHost | null>,
  ready: boolean,
  engineGeneration: number,
): EngineController {
  const [session, setSession] = useState<SessionState>(initial);
  const [reach, setReach] = useState(0.18);

  const applyState = useCallback((next: SessionState, opts?: { reseed?: boolean }) => {
    setSession(next);
    const e = engine.current;
    if (!e) return;
    e.setSpeciesById(next.speciesId);
    for (const k of keysFor(next.modeId)) {
      const v = next.params[k];
      if (typeof v === 'number') e.setParam(k, v);
    }
    e.setSteerSpecies(next.steerId);
    e.palette = paletteById(next.paletteId);
    e.roles = roleMaps()[next.roleIdx] as RoleMap;
    e.setResponse(next.f, next.z);
    if (opts?.reseed) e.reset(next.seed);
  }, [engine]);

  // Push whenever a *fresh* engine becomes ready. Keyed on engineGeneration so
  // a mode swap (which builds a new engine) re-pushes; the old one-shot pushed
  // flag would have only fired for the first mount.
  const lastPushedGen = useRef(-1);
  useEffect(() => {
    if (!ready) return;
    if (lastPushedGen.current === engineGeneration) return;
    lastPushedGen.current = engineGeneration;
    // Use the latest session, not the initial — a mode swap changes the
    // session before the new engine reports ready.
    setSession(s => { applyState(s); return s; });
  }, [ready, engineGeneration, applyState]);

  useEffect(() => {
    const e = engine.current;
    if (e) e.steerRadiusFrac = reach;
  }, [reach, engine]);

  useEffect(() => {
    if (!ready) return;
    const id = setTimeout(() => saveSession(session), 400);
    return () => clearTimeout(id);
  }, [session, ready]);

  const setParam = useCallback((k: string, v: number) => {
    setSession(s => ({ ...s, params: { ...s.params, [k]: v } }));
    engine.current?.setParam(k, v);
  }, [engine]);

  const selectSpecies = useCallback((id: string, modeIdArg?: EngineModeId) => {
    setSession(s => {
      const targetMode = modeIdArg ?? s.modeId;
      const changingMode = targetMode !== s.modeId;

      // Physarum: keep steer target off the primary (mix() would collapse to A
      // and steering would silently disable). Reaction: steer is n/a, null.
      const steerId = targetMode === 'physarum'
        ? (s.steerId === id ? defaultSteerFor(id) : s.steerId)
        : null;
      const next: SessionState = {
        ...s,
        modeId: targetMode,
        speciesId: id,
        steerId,
        params: presetFor(targetMode, id),
      };
      // Only apply directly when staying in the same mode. On a mode change
      // the current engine is about to be destroyed by useEngine; the fresh
      // engine's push happens via the engineGeneration effect above.
      if (!changingMode) applyState(next);
      return next;
    });
  }, [applyState]);

  const setSteerSpecies = useCallback((id: string | null) => {
    setSession(s => {
      const next = { ...s, steerId: id };
      applyState(next);
      return next;
    });
  }, [applyState]);

  const setPalette = useCallback((paletteId: string) => {
    setSession(s => {
      const next = { ...s, paletteId };
      applyState(next);
      return next;
    });
  }, [applyState]);

  const cycleRoles = useCallback(() => {
    setSession(s => {
      const next = { ...s, roleIdx: (s.roleIdx + 1) % 6 };
      applyState(next);
      return next;
    });
  }, [applyState]);

  const setResponseF = useCallback((v: number) => {
    setSession(s => ({ ...s, f: v }));
    engine.current?.setResponse(v);
  }, [engine]);

  const revert = useCallback(() => {
    setSession(s => {
      const preset = presetFor(s.modeId, s.speciesId);
      const next = { ...s, params: preset };
      applyState(next);
      return next;
    });
  }, [applyState]);

  const reseed = useCallback((seed = newSeed()) => {
    setSession(s => {
      const next = { ...s, seed };
      applyState(next, { reseed: true });
      return next;
    });
  }, [applyState]);

  const encodeLinkFor = useCallback((state: SessionState = session) => {
    return `${location.origin}${location.pathname}#${encodeSession(state)}`;
  }, [session]);

  return {
    session, reach, setReach,
    applyState, setParam, selectSpecies, setSteerSpecies,
    setPalette, cycleRoles, setResponseF, revert, reseed, encodeLinkFor,
  };
}
