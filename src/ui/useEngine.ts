import { useEffect, useRef, useState, useCallback } from 'react';
import { PhysarumEngine, type EngineHost, type EngineStatus } from '../sim/engine';
import { ReactionEngine } from '../sim/reaction-engine';
import type { EngineModeId } from '../session';

/**
 * Bridges the engine to React without ever letting per-frame values through.
 * The engine emits status roughly four times a second, not every frame — a
 * setState in the render loop is the fastest way to blow the frame budget.
 *
 * Two families of engine live behind this hook: PhysarumEngine (agents on a
 * pheromone trail) and ReactionEngine (Gray-Scott). The `modeId` parameter
 * decides which; when it changes the current engine is torn down and rebuilt.
 * `engineGeneration` bumps on every rebuild so callers (the controller) can
 * re-push their state to the fresh instance instead of trusting a one-shot
 * push-on-mount effect that would only fire once.
 */
export function useEngine(initialSeed: string, modeId: EngineModeId) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<EngineHost | null>(null);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [engineGeneration, setEngineGeneration] = useState(0);
  // The very first construction uses the initialSeed captured on mount. All
  // subsequent rebuilds (mode swap) inherit whatever seed the last engine
  // held — the controller re-pushes state right after ready, and the reseed
  // path is the one legitimate way to change seeds anyway.
  const seedRef = useRef(initialSeed);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine: EngineHost = modeId === 'reaction'
      ? new ReactionEngine()
      : new PhysarumEngine();
    engine.seed = seedRef.current;
    engineRef.current = engine;
    let disposed = false;
    let offStatus: (() => void) | undefined;

    const sizeCanvas = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    };
    sizeCanvas();

    (async () => {
      const ok = await engine.init(canvas);
      if (disposed) return;
      offStatus = engine.onStatus(setStatus);
      if (ok) engine.start();
      // Signal to the controller that a fresh engine is ready. Bumping after
      // ready means the controller's push effect sees both the new
      // generation and status.ready in the same tick.
      setEngineGeneration(g => g + 1);
    })();

    const ro = new ResizeObserver(() => { sizeCanvas(); placeRingRef.current(); });
    ro.observe(canvas);

    const onVisibility = () => {
      if (document.hidden) engine.stop();
      else if (!disposed) engine.start();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      ro.disconnect();
      offStatus?.();
      // Carry the current seed forward so the next engine picks up where this
      // one left off, then destroy.
      seedRef.current = engine.seed;
      engine.destroy();
      engineRef.current = null;
      setStatus(null);
    };
  }, [modeId]);

  /**
   * The steering ring is driven imperatively through this ref rather than
   * through state. Pointer moves arrive faster than frames on a 120Hz trackpad,
   * and a setState per move would re-render the whole tray and panel — the same
   * reason the engine emits status four times a second instead of every frame.
   */
  const ringRef = useRef<HTMLDivElement | null>(null);
  const ringAt = useRef({ x: 0, y: 0 });

  const placeRing = useCallback((x = ringAt.current.x, y = ringAt.current.y) => {
    const ring = ringRef.current;
    const engine = engineRef.current;
    const canvas = canvasRef.current;
    if (!ring || !engine || !canvas) return;
    ringAt.current = { x, y };
    const d = engine.steerRadiusCanvasFrac * 2 * canvas.clientHeight;
    ring.style.width = ring.style.height = `${d}px`;
    ring.style.transform = `translate(${x - d / 2}px, ${y - d / 2}px)`;
  }, []);
  const placeRingRef = useRef(placeRing);
  placeRingRef.current = placeRing;

  const onPointer = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const engine = engineRef.current;
    const canvas = canvasRef.current;
    if (!engine || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    engine.setCursorFromCanvasUV(x / r.width, y / r.height);
    placeRing(x, y);
    ringRef.current?.classList.add('visible');
  }, [placeRing]);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    engineRef.current?.setSteering(true);
    ringRef.current?.classList.add('active');
    onPointer(e);
  }, [onPointer]);

  const endSteer = useCallback(() => {
    engineRef.current?.setSteering(false);
    ringRef.current?.classList.remove('active');
  }, []);

  const onPointerLeave = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.steering > 0.01) return;
    engine.cursor.x = -1e6;
    engine.cursor.y = -1e6;
    ringRef.current?.classList.remove('visible');
  }, []);

  return {
    canvasRef, engine: engineRef, status, engineGeneration, ringRef, placeRing,
    onPointer, onPointerDown, onPointerLeave,
    onPointerUp: endSteer, onPointerCancel: endSteer, onLostPointerCapture: endSteer,
  };
}
