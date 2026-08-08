import { useCallback, useEffect, useState } from 'react';
import { useEngine } from './ui/useEngine';
import { Params } from './ui/Params';
import { Shelf } from './ui/Shelf';
import { SPECIES, flatten, speciesById, type FlatParams } from './sim/species';
import { PALETTES, paletteById, roleMaps, hex, type RoleMap } from './color/palette';
import { DEFAULT_DEVELOP, PREVIEW_DEVELOP } from './develop/grain';
import { squint, squintScore, type SquintReport } from './quality/squint';
import { allPlates, putPlate, makeThumb, newId, type Plate } from './shelf/store';
import { toPngBlob } from './develop/renderer';

/**
 * First-run rule from the concept: the canvas is already running before the user
 * has done anything. No blank state, no modal, no Generate button. The first
 * cursor movement is the entire tutorial.
 */
export default function App() {
  const { canvasRef, engine, status, onPointer, onPointerLeave } = useEngine();

  const [speciesId, setSpeciesId] = useState(SPECIES[0].id);
  const [paletteId, setPaletteId] = useState(PALETTES[0].id);
  const [roleIdx, setRoleIdx] = useState(0);
  const [params, setParams] = useState<FlatParams>(flatten(SPECIES[0]));
  const [tau, setTau] = useState(0.10);

  const [showParams, setShowParams] = useState(false);
  const [shelfOpen, setShelfOpen] = useState(false);
  const [plates, setPlates] = useState<Plate[]>([]);
  const [report, setReport] = useState<SquintReport | null>(null);
  const [squintOn, setSquintOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const ready = !!status?.ready;

  const reloadShelf = useCallback(() => { allPlates().then(setPlates); }, []);
  useEffect(() => { reloadShelf(); }, [reloadShelf]);

  // ── push UI state into the engine ──
  useEffect(() => {
    const e = engine.current;
    if (!e || !ready) return;
    const s = speciesById(speciesId);
    e.setSpecies(s);
    setParams(flatten(s));
  }, [speciesId, engine, ready]);

  useEffect(() => {
    const e = engine.current;
    if (e) e.palette = paletteById(paletteId);
  }, [paletteId, engine, ready]);

  useEffect(() => {
    const e = engine.current;
    if (e) e.roles = roleMaps()[roleIdx] as RoleMap;
  }, [roleIdx, engine, ready]);

  useEffect(() => {
    const e = engine.current;
    if (e) e.setTau(tau);
  }, [tau, engine, ready]);

  const setParam = useCallback((k: keyof FlatParams, v: number) => {
    setParams(p => ({ ...p, [k]: v }));
    engine.current?.setParam(k, v);
  }, [engine]);

  // ── the squint reading, sampled rather than continuous ──
  // A full develop + analysis every frame would cost more than the simulation.
  // Every few seconds is plenty for an indicator whose job is to be glanceable.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const tick = async () => {
      const e = engine.current;
      if (!e || cancelled || document.hidden) return;
      try {
        const img = await e.develop({ ...PREVIEW_DEVELOP, longEdge: 480 });
        if (!cancelled) setReport(squint(img.pixels, img.width, img.height));
      } catch { /* device busy; try again next tick */ }
    };
    const id = setInterval(tick, 2500);
    const first = setTimeout(tick, 1200);
    return () => { cancelled = true; clearInterval(id); clearTimeout(first); };
  }, [ready, engine]);

  // ── capture ──
  const capture = useCallback(async () => {
    const e = engine.current;
    if (!e || busy) return;

    if (report?.degenerate) {
      setToast(report.degenerate === 'dead'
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
        ...state,
        width: img.width,
        height: img.height,
        image: await toPngBlob(img),
        thumb: await makeThumb(img.pixels, img.width, img.height),
        squint: { structure: r.structure, focal: r.focal, chroma: r.chroma },
      };
      await putPlate(plate);
      reloadShelf();
      setToast('captured');
    } catch (err) {
      setToast(`capture failed: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }, [engine, busy, report, reloadShelf]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  // ── keyboard ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const k = e.key.toLowerCase();
      if (k === 'c') { e.preventDefault(); capture(); }
      else if (k === 's') setSquintOn(v => !v);
      else if (k === 'e') setShelfOpen(v => !v);
      else if (k === 'p') setShowParams(v => !v);
      else if (k === 'r') setRoleIdx(i => (i + 1) % 6);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [capture]);

  const branch = useCallback((p: Plate) => {
    setSpeciesId(p.speciesId);
    setPaletteId(p.paletteId);
    const e = engine.current;
    if (e) {
      e.roles = p.roles;
      for (const key of Object.keys(p.params) as (keyof FlatParams)[]) {
        e.setParam(key, p.params[key]);
      }
      setParams(p.params);
    }
    setShelfOpen(false);
    setToast('branched — the field keeps running from here');
  }, [engine]);

  const score = report ? squintScore(report) : 0;

  return (
    <div className="app">
      <canvas
        ref={canvasRef}
        className="stage"
        onPointerMove={onPointer}
        onPointerLeave={onPointerLeave}
        onPointerDown={(e) => {
          const en = engine.current;
          if (en) en.cursor.strength = 1;
          onPointer(e);
        }}
        onPointerUp={() => { const en = engine.current; if (en) en.cursor.strength = 0; }}
      />

      {squintOn && report && (
        <SquintOverlay report={report} />
      )}

      {status && !status.ready && status.error && (
        <div className="blocker">
          <div>
            <h1>This machine can’t run it</h1>
            <p>{status.error}</p>
            <p className="dim">
              The simulation needs GPU compute, which has no equivalent fallback —
              there is no slower-but-working mode to offer you here.
            </p>
          </div>
        </div>
      )}

      {ready && (
        <>
          <div className="tray">
            {SPECIES.map(s => (
              <button
                key={s.id}
                className={'chip' + (s.id === speciesId ? ' on' : '')}
                onClick={() => setSpeciesId(s.id)}
                title={s.blurb}
              >
                {s.name}
              </button>
            ))}
            <span className="sep" />
            {PALETTES.map(p => (
              <button
                key={p.id}
                className={'swatch' + (p.id === paletteId ? ' on' : '')}
                onClick={() => setPaletteId(p.id)}
                title={`${p.name} — ${p.note}`}
                style={{ background: hex(p.colors[0]) }}
              >
                <i style={{ background: hex(p.colors[1]) }} />
                <i style={{ background: hex(p.colors[2]) }} />
              </button>
            ))}
            <button className="chip" onClick={() => setRoleIdx(i => (i + 1) % 6)}
                    title="Reassign which colour plays dominant / secondary / highlight">
              roles
            </button>
          </div>

          {/* Actions live apart from the creative choices, and out of the bottom
              bar entirely — the tray grows with the palette library and would
              otherwise push these off-screen. */}
          <div className="actions-bar">
            <button className="chip solid" onClick={capture} disabled={busy}>
              {busy ? 'developing…' : 'capture'}
            </button>
            <button className="chip" onClick={() => setShelfOpen(true)}>
              shelf{plates.length ? ` ${plates.length}` : ''}
            </button>
            <button className={'chip' + (showParams ? ' on' : '')} onClick={() => setShowParams(v => !v)}>
              tune
            </button>
            <button
              className={'chip' + (squintOn ? ' on' : '')}
              onClick={() => setSquintOn(v => !v)}
              title="Squint test — does structure survive when detail is removed?"
            >
              <span className="meter" style={{ ['--v' as string]: score }} />
              squint
            </button>
          </div>

          {showParams && (
            <aside className="panel">
              <Params values={params} onChange={setParam} tau={tau} onTau={setTau} />
            </aside>
          )}

          <div className="stat">
            {status.agents.toLocaleString()} agents · {status.tier.name} ·{' '}
            {status.fps ? status.fps.toFixed(0) : '—'} fps
          </div>

          <div className="hint">hold on the canvas to steer · C capture · S squint · E shelf</div>
        </>
      )}

      {toast && <div className="toast">{toast}</div>}

      <Shelf
        plates={plates}
        open={shelfOpen}
        onClose={() => setShelfOpen(false)}
        onReload={reloadShelf}
        onBranch={branch}
      />
    </div>
  );
}

function SquintOverlay({ report }: { report: SquintReport }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const c = document.createElement('canvas');
    c.width = report.preview.width;
    c.height = report.preview.height;
    c.getContext('2d')!.putImageData(report.preview, 0, 0);
    const u = c.toDataURL();
    setUrl(u);
  }, [report]);

  return (
    <div className="squint-view">
      {url && <img src={url} alt="squint preview" />}
      <dl>
        <div><dt>structure</dt><dd>{(report.structure * 100).toFixed(0)}</dd></div>
        <div><dt>focal</dt><dd>{(report.focal * 100).toFixed(0)}</dd></div>
        <div><dt>colour</dt><dd>{(report.chroma * 100).toFixed(0)}</dd></div>
      </dl>
      <p>
        A reading, not a verdict. Allover fields legitimately score low.
      </p>
    </div>
  );
}
