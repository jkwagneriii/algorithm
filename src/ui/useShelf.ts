import {
  useCallback, useEffect, useRef, useState, type MutableRefObject,
} from 'react';
import type { EngineHost } from '../sim/engine';
import { DEFAULT_DEVELOP } from '../develop/grain';
import { toPngBlob } from '../develop/renderer';
import { squint, type SquintReport } from '../quality/squint';
import { allPlates, putPlate, makeThumb, newId, type Plate } from '../shelf/store';
import { roleIndexOf } from '../color/palette';
import type { SessionState } from '../session';
import type { EngineController } from './useEngineController';

/**
 * The shelf and its two verbs: capture (develop → analyse → persist) and
 * branch (restore a plate as the live field, carrying its id as parent for the
 * next capture's lineage).
 */
export interface ShelfApi {
  plates: Plate[];
  busy: boolean;
  reload(): void;
  capture(): Promise<void>;
  branch(p: Plate): void;
  /** Reconstruct a full session from a plate + the current live session's
   *  non-plate fields (steer, response). Used when copying a plate's link. */
  sessionFromPlate(p: Plate): SessionState;
}

export function useShelf(
  engine: MutableRefObject<EngineHost | null>,
  controller: EngineController,
  report: SquintReport | null,
  say: (text: string) => void,
): ShelfApi {
  const [plates, setPlates] = useState<Plate[]>([]);
  const [busy, setBusy] = useState(false);

  /** Plate this field was branched from; carried onto the next capture. */
  const parentRef = useRef<string | undefined>(undefined);

  const reload = useCallback(() => { allPlates().then(setPlates); }, []);
  useEffect(() => { reload(); }, [reload]);

  // A new seed is a new lineage root, so clear the parent whenever the seed
  // changes without a branch action in between.
  const seedAtLastBranch = useRef<string | null>(null);
  useEffect(() => {
    if (seedAtLastBranch.current !== null &&
        controller.session.seed !== seedAtLastBranch.current) {
      parentRef.current = undefined;
      seedAtLastBranch.current = null;
    }
  }, [controller.session.seed]);

  const capture = useCallback(async () => {
    const e = engine.current;
    if (!e || busy) return;

    if (report?.degenerate) {
      say(report.degenerate === 'dead'
        ? 'Nothing to capture — the field has faded out.'
        : 'Nothing to capture — the field is fully saturated.');
      return;
    }

    setBusy(true);
    try {
      const img = await e.develop(DEFAULT_DEVELOP);
      const r = squint(img.pixels, img.width, img.height);
      const state = e.snapshotState();
      const plate: Plate = {
        id: newId(),
        createdAt: Date.now(),
        modeId: controller.session.modeId,
        ...state,
        parentId: parentRef.current,
        width: img.width,
        height: img.height,
        image: await toPngBlob(img),
        thumb: await makeThumb(img.pixels, img.width, img.height),
        squint: { structure: r.structure, focal: r.focal, chroma: r.chroma },
      };
      await putPlate(plate);
      reload();
      say('captured');
    } catch (err) {
      say(`capture failed: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }, [engine, busy, report, reload, say]);

  const branch = useCallback((p: Plate) => {
    parentRef.current = p.id;
    seedAtLastBranch.current = p.seed;
    const s = controller.session;
    // Plates written before modeId existed decode as physarum. The engine mode
    // may need to switch — the controller's applyState pushes a new session
    // and the useEngine hook will swap engines if modeId changed.
    const modeId = p.modeId ?? 'physarum';
    controller.applyState({
      modeId,
      seed: p.seed,
      speciesId: p.speciesId,
      // Only Physarum sessions use steerId; carry the live one across when
      // branching within the same mode, otherwise reset it.
      steerId: modeId === 'physarum' && s.modeId === 'physarum' ? s.steerId : null,
      paletteId: p.paletteId,
      roleIdx: roleIndexOf(p.roles),
      f: s.f,
      z: s.z,
      params: p.params,
    });
    say('branched — the field keeps running from here');
  }, [controller, say]);

  const sessionFromPlate = useCallback((p: Plate): SessionState => {
    const s = controller.session;
    const modeId = p.modeId ?? 'physarum';
    return {
      modeId,
      seed: p.seed,
      speciesId: p.speciesId,
      steerId: modeId === 'physarum' && s.modeId === 'physarum' ? s.steerId : null,
      paletteId: p.paletteId,
      roleIdx: roleIndexOf(p.roles),
      f: s.f,
      z: s.z,
      params: p.params,
    };
  }, [controller]);

  return { plates, busy, reload, capture, branch, sessionFromPlate };
}
