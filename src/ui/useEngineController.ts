import {
  useCallback, useEffect, useRef, useState, type MutableRefObject,
} from 'react';
import type { EngineHost } from '../sim/engine';
import {
  flatten, speciesById, defaultSteerFor, FLAT_KEYS, type FlatParams,
} from '../sim/species';
import { paletteById, roleMaps, type RoleMap } from '../color/palette';
import { newSeed } from '../sim/rng';
import {
  encodeSession, saveSession, type SessionState,
} from '../session';

/**
 * The single writer for engine state.
 *
 * Every mutation the UI can perform lives here. Nothing else may reach into the
 * engine ref — this is the contract that keeps "restoring a plate" and "the
 * user picked a species" from stepping on each other. Under the old shape the
 * species selection lived in an effect keyed on speciesId, which could not tell
 * the two apart, and restoring a plate would immediately reset its parameters
 * to the species preset.
 *
 * All actions go through `applyState`, which writes the *full* next state to
 * both React and the engine in a fixed order:
 *
 *   1. setSpecies (writes all twenty smoothing targets from the preset)
 *   2. per-key setParam (overrides them with the state's actual params)
 *   3. setSteerSpecies, palette, roles, setResponse
 *   4. optional reseed
 *
 * The species → params order matters. Doing it the other way loses whatever the
 * user has tuned when they switch species and then come back.
 */
export interface EngineController {
  session: SessionState;
  reach: number;
  setReach: (v: number) => void;

  applyState(next: SessionState, opts?: { reseed?: boolean }): void;
  setParam(k: keyof FlatParams, v: number): void;
  selectSpecies(id: string): void;
  setSteerSpecies(id: string | null): void;
  setPalette(paletteId: string): void;
  cycleRoles(): void;
  setResponseF(f: number): void;
  revert(): void;
  reseed(seed?: string): void;
  encodeLinkFor(state?: SessionState): string;
}

export function useEngineController(
  initial: SessionState,
  engine: MutableRefObject<EngineHost | null>,
  ready: boolean,
): EngineController {
  const [session, setSession] = useState<SessionState>(initial);
  const [reach, setReach] = useState(0.18);

  const applyState = useCallback((next: SessionState, opts?: { reseed?: boolean }) => {
    setSession(next);
    const e = engine.current;
    if (!e) return;
    e.setSpecies(speciesById(next.speciesId));
    for (const k of FLAT_KEYS) e.setParam(k, next.params[k]);
    e.setSteerSpecies(next.steerId);
    e.palette = paletteById(next.paletteId);
    e.roles = roleMaps()[next.roleIdx] as RoleMap;
    e.setResponse(next.f, next.z);
    if (opts?.reseed) e.reset(next.seed);
  }, [engine]);

  // First push once the device handshake resolves. The engine absorbs setters
  // before init, but its params stay at the defaults until we say otherwise.
  const pushed = useRef(false);
  useEffect(() => {
    if (!ready || pushed.current) return;
    pushed.current = true;
    applyState(initial);
  }, [ready, applyState, initial]);

  // Reach is a steer geometry knob, not a species param — carried alongside the
  // session but not persisted in the URL hash.
  useEffect(() => {
    const e = engine.current;
    if (e) e.steerRadiusFrac = reach;
  }, [reach, engine]);

  // Persistence — debounced so a scrub gesture doesn't hammer localStorage or
  // history.replaceState.
  useEffect(() => {
    if (!ready) return;
    const id = setTimeout(() => saveSession(session), 400);
    return () => clearTimeout(id);
  }, [session, ready]);

  const setParam = useCallback((k: keyof FlatParams, v: number) => {
    setSession(s => ({ ...s, params: { ...s.params, [k]: v } }));
    engine.current?.setParam(k, v);
  }, [engine]);

  const selectSpecies = useCallback((id: string) => {
    setSession(s => {
      // Never leave the steer target equal to the primary — B would equal A and
      // steering would silently turn itself off.
      const steerId = s.steerId === id ? defaultSteerFor(id) : s.steerId;
      const next = { ...s, speciesId: id, steerId, params: flatten(speciesById(id)) };
      applyState(next);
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
      const preset = flatten(speciesById(s.speciesId));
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
