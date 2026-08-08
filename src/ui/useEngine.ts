import { useEffect, useRef, useState, useCallback } from 'react';
import { Engine, type EngineStatus } from '../sim/engine';

/**
 * Bridges the engine to React without ever letting per-frame values through.
 * The engine emits status roughly four times a second, not every frame — a
 * setState in the render loop is the fastest way to blow the frame budget.
 */
export function useEngine() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const [status, setStatus] = useState<EngineStatus | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new Engine();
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

    const ro = new ResizeObserver(sizeCanvas);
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

  /** Canvas-space pointer -> map coordinates. */
  const onPointer = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const engine = engineRef.current;
    const canvas = canvasRef.current;
    if (!engine || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const tier = engine.currentTier;
    engine.cursor.x = ((e.clientX - r.left) / r.width) * tier.width;
    engine.cursor.y = ((e.clientY - r.top) / r.height) * tier.height;
  }, []);

  const onPointerLeave = useCallback(() => {
    const engine = engineRef.current;
    if (engine) { engine.cursor.x = -1e6; engine.cursor.y = -1e6; }
  }, []);

  return { canvasRef, engine: engineRef, status, onPointer, onPointerLeave };
}
