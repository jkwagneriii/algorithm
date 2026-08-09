import { useEffect, useRef, useState, useCallback } from 'react';
import { PhysarumEngine, type EngineHost, type EngineStatus } from '../sim/engine';

/**
 * Bridges the engine to React without ever letting per-frame values through.
 * The engine emits status roughly four times a second, not every frame — a
 * setState in the render loop is the fastest way to blow the frame budget.
 */
export function useEngine(initialSeed: string) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<EngineHost | null>(null);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  // Read once. Re-seeding on every render of the parent would restart the field.
  const seedRef = useRef(initialSeed);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine: EngineHost = new PhysarumEngine();
    // Set before init(), which performs the first seeded reset — otherwise a
    // restored session would seed the default field and immediately discard it.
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
      engine.destroy();
    };
  }, []);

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
    // Re-derived rather than cached: the reach control and the window aspect
    // both change it, and neither goes through a pointer event.
    const d = engine.steerRadiusCanvasFrac * 2 * canvas.clientHeight;
    ring.style.width = ring.style.height = `${d}px`;
    ring.style.transform = `translate(${x - d / 2}px, ${y - d / 2}px)`;
  }, []);
  const placeRingRef = useRef(placeRing);
  placeRingRef.current = placeRing;

  /** Canvas-space pointer -> map coordinates. The aspect-fit correction lives on
   *  the Engine, beside the shader logic it has to agree with. */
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
    // Capture, so a release outside the canvas still reaches us. Without it,
    // steering latches on permanently the first time the user drags off-window.
    e.currentTarget.setPointerCapture(e.pointerId);
    engineRef.current?.setSteering(true);
    ringRef.current?.classList.add('active');
    onPointer(e);
  }, [onPointer]);

  /** pointerup misses browser-initiated capture loss (alt-tab, context menu, a
   *  touch interrupted by a system gesture); lostpointercapture is the net. */
  const endSteer = useCallback(() => {
    engineRef.current?.setSteering(false);
    ringRef.current?.classList.remove('active');
  }, []);

  const onPointerLeave = useCallback(() => {
    const engine = engineRef.current;
    // While steering the pointer is captured, and leaving the canvas is part of
    // the gesture — only park the cursor when the user is not holding.
    if (!engine || engine.steering > 0.01) return;
    engine.cursor.x = -1e6;
    engine.cursor.y = -1e6;
    ringRef.current?.classList.remove('visible');
  }, []);

  return {
    canvasRef, engine: engineRef, status, ringRef, placeRing,
    onPointer, onPointerDown, onPointerLeave,
    onPointerUp: endSteer, onPointerCancel: endSteer, onLostPointerCapture: endSteer,
  };
}
