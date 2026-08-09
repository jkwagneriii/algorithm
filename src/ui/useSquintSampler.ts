import { useEffect, useState, type MutableRefObject } from 'react';
import type { EngineHost } from '../sim/engine';
import { PREVIEW_DEVELOP } from '../develop/grain';
import { squint, type SquintReport } from '../quality/squint';

/**
 * The squint indicator, sampled rather than continuous.
 *
 * A full develop + analysis every frame would cost more than the simulation.
 * Every 2.5 seconds is plenty for an indicator whose job is to be glanceable.
 *
 * Grain is disabled (grainStrength = 0) and the pass runs at a fixed 480px long
 * edge — grain is specified per physical millimetre against a 420mm plate, so at
 * 480px it lands at roughly four grain cells per pixel, which is aliased white
 * noise added to Oklab lightness. Sampled with grain on, the squint test would
 * score its own emulsion instead of the composition.
 */
export function useSquintSampler(
  engine: MutableRefObject<EngineHost | null>,
  ready: boolean,
): SquintReport | null {
  const [report, setReport] = useState<SquintReport | null>(null);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const tick = async () => {
      const e = engine.current;
      if (!e || cancelled || document.hidden) return;
      try {
        const img = await e.develop({ ...PREVIEW_DEVELOP, longEdge: 480, grainStrength: 0 });
        if (!cancelled) setReport(squint(img.pixels, img.width, img.height));
      } catch { /* device busy; try again next tick */ }
    };
    const id = setInterval(tick, 2500);
    const first = setTimeout(tick, 1200);
    return () => { cancelled = true; clearInterval(id); clearTimeout(first); };
  }, [ready, engine]);

  return report;
}
