import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEngine } from './ui/useEngine';
import { useEngineController } from './ui/useEngineController';
import { useShelf } from './ui/useShelf';
import { useSquintSampler } from './ui/useSquintSampler';
import { useHotkeys } from './ui/useHotkeys';
import { useToast } from './ui/useToast';
import { Params } from './ui/Params';
import { Shelf } from './ui/Shelf';
import { usePresence } from './ui/usePresence';
import {
  SPECIES, speciesById, type FlatParams,
} from './sim/species';
import { REACTION_SPECIES, reactionSpeciesById } from './sim/reaction-species';
import { newSeed } from './sim/rng';
import { PALETTES, hex } from './color/palette';
import { squintScore, type SquintReport } from './quality/squint';
import type { Plate } from './shelf/store';
import {
  loadSession, defaultSession, type SessionState,
} from './session';

/**
 * First-run rule from the concept: the canvas is already running before the
 * user has done anything. No blank state, no modal, no Generate button. The
 * first cursor movement is the entire tutorial.
 *
 * The App component is composition. All engine mutation flows through the
 * single-writer contract in useEngineController; the shelf, squint sampler,
 * hotkeys and toast are their own small hooks. This file's job is to wire them
 * to each other and to the JSX.
 */
export default function App() {
  // Resolved once, before the engine exists, so the first seeded reset already
  // uses the restored seed.
  const initial = useRef<SessionState>(
    loadSession() ?? defaultSession(newSeed(), 'physarum', SPECIES[0].id),
  ).current;

  // The useEngine hook watches modeId and swaps engines when it changes; the
  // session drives it, so read modeId from session state and pass it through.
  // Bootstrap uses `initial.modeId` because session state isn't set up yet.
  const [currentModeId, setCurrentModeId] = useState(initial.modeId);

  const {
    canvasRef, engine, status, engineGeneration, ringRef, placeRing,
    onPointer, onPointerDown, onPointerLeave,
    onPointerUp, onPointerCancel, onLostPointerCapture,
  } = useEngine(initial.seed, currentModeId);

  const ready = !!status?.ready;

  const controller = useEngineController(initial, engine, ready, engineGeneration);
  const { session, reach, setReach } = controller;

  // Sync mode id from session to useEngine's driver. Keeping this as a
  // one-way sync (session → useEngine) means selectMode does not have to know
  // about the engine hook — it just updates the session and the effect below
  // triggers the swap.
  useEffect(() => {
    if (session.modeId !== currentModeId) setCurrentModeId(session.modeId);
  }, [session.modeId, currentModeId]);

  const { toast, toastLeaving, say } = useToast();
  const report = useSquintSampler(engine, ready);
  const shelf = useShelf(engine, controller, report, say);

  const [showParams, setShowParams] = useState(false);
  const [shelfOpen, setShelfOpen] = useState(false);
  const [squintOn, setSquintOn] = useState(false);

  // Species descriptor for the current mode — used only for its display name.
  const speciesName = useMemo(() => {
    return session.modeId === 'reaction'
      ? reactionSpeciesById(session.speciesId).name
      : speciesById(session.speciesId).name;
  }, [session.modeId, session.speciesId]);
  const panel = usePresence(showParams);

  // The reach knob affects the on-screen ring geometry as well as the engine
  // uniform; the controller writes the engine, we re-place the ring here.
  useEffect(() => { placeRing(); }, [reach, placeRing]);

  const reseed = useCallback((seed?: string) => {
    controller.reseed(seed);
    say(`seed · ${seed ?? controller.session.seed}`);
  }, [controller, say]);

  const revert = useCallback(() => {
    controller.revert();
    say(`reverted to ${speciesName}`);
  }, [controller, speciesName]);

  const copyLink = useCallback(async (state: SessionState = session) => {
    const url = controller.encodeLinkFor(state);
    try {
      await navigator.clipboard.writeText(url);
      say('link copied');
    } catch {
      say('could not reach the clipboard');
    }
  }, [controller, session, say]);

  const branch = useCallback((p: Plate) => {
    shelf.branch(p);
    setShelfOpen(false);
  }, [shelf]);

  useHotkeys({
    c: shelf.capture,
    n: () => reseed(),
    s: () => setSquintOn(v => !v),
    e: () => setShelfOpen(v => !v),
    p: () => setShowParams(v => !v),
    r: controller.cycleRoles,
  });

  const score = report ? squintScore(report) : 0;

  return (
    <div className="app">
      <canvas
        ref={canvasRef}
        className="stage"
        onPointerMove={onPointer}
        onPointerLeave={onPointerLeave}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onLostPointerCapture}
      />

      {/* Positioned imperatively from useEngine — never through state. */}
      <div className="steer-ring" ref={ringRef} aria-hidden="true" />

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
            <div className="tray-row">
              {SPECIES.map(s => (
                <button
                  key={s.id}
                  className={'chip'
                    + (session.modeId === 'physarum' && s.id === session.speciesId ? ' on' : '')}
                  onClick={() => controller.selectSpecies(s.id, 'physarum')}
                  title={s.blurb}
                >
                  {s.name}
                </button>
              ))}
              <span className="sep" />
              {REACTION_SPECIES.map(s => (
                <button
                  key={s.id}
                  className={'chip'
                    + (session.modeId === 'reaction' && s.id === session.speciesId ? ' on' : '')}
                  onClick={() => controller.selectSpecies(s.id, 'reaction')}
                  title={`RD · ${s.blurb}`}
                >
                  {s.name}
                </button>
              ))}
              <span className="sep" />
              {PALETTES.map(p => (
                <button
                  key={p.id}
                  className={'swatch' + (p.id === session.paletteId ? ' on' : '')}
                  onClick={() => controller.setPalette(p.id)}
                  title={`${p.name} — ${p.note}`}
                  style={{ background: hex(p.colors[0]) }}
                >
                  <i style={{ background: hex(p.colors[1]) }} />
                  <i style={{ background: hex(p.colors[2]) }} />
                </button>
              ))}
              <button
                className="chip"
                onClick={controller.cycleRoles}
                title="Reassign which colour plays dominant / secondary / highlight"
              >
                roles
              </button>
            </div>

            {/* Steer is a physarum-only concept — cursor blends between two
                species' Jenson curves. RD has no species to blend, so the row
                is hidden entirely rather than shown greyed out. In RD mode,
                holding still does something (injects V under the cursor); the
                mechanism just isn't a species picker. */}
            {session.modeId === 'physarum' && (
              <div className="tray-row steer">
                <span
                  className="tray-label"
                  title="Hold on the canvas to blend the field toward this species around the cursor. Movement behaviour only — tone, decay and colour stay global."
                >
                  steer →
                </span>
                <button
                  className={'chip mini' + (session.steerId === null ? ' on' : '')}
                  onClick={() => controller.setSteerSpecies(null)}
                >
                  off
                </button>
                {SPECIES.filter(s => s.id !== session.speciesId).map(s => (
                  <button
                    key={s.id}
                    className={'chip mini' + (s.id === session.steerId ? ' on' : '')}
                    onClick={() => controller.setSteerSpecies(s.id)}
                    title={s.blurb}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Actions live apart from the creative choices, and out of the bottom
              bar entirely — the tray grows with the palette library and would
              otherwise push these off-screen. */}
          <div className="actions-bar">
            <button className="chip solid" onClick={shelf.capture} disabled={shelf.busy}>
              {shelf.busy ? 'developing…' : 'capture'}
            </button>
            <button className="chip" onClick={() => setShelfOpen(true)}>
              shelf{shelf.plates.length ? ` ${shelf.plates.length}` : ''}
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
            <button className="chip" onClick={() => reseed()} title="New field, same organism (N)">
              reseed
            </button>
            <button className="chip" onClick={() => copyLink()} title="Copy a link that reproduces this exactly">
              link
            </button>
          </div>

          {panel.mounted && session.modeId === 'physarum' && (
            <aside className={'panel' + (panel.leaving ? ' leaving' : '')}>
              <Params
                values={session.params as FlatParams}
                onChange={controller.setParam}
                f={session.f}
                onF={controller.setResponseF}
                reach={reach}
                onReach={setReach}
                seed={session.seed}
                onSeed={reseed}
                speciesName={speciesName}
                onRevert={revert}
              />
            </aside>
          )}

          {/* Read-only. The seed is worth seeing — it is the artwork's name —
              but editing it is a determinism control and lives under + system. */}
          <div className="stat">
            <span className="seed-readout">{session.seed}</span>
            {' · '}
            {status.agents.toLocaleString()} agents · {status.tier.name} ·{' '}
            {status.fps ? status.fps.toFixed(0) : '—'} fps
          </div>

          <div className="hint">
            hold on the canvas to steer · C capture · N reseed · S squint · E shelf
          </div>
        </>
      )}

      {toast && (
        <div
          key={toast.n}
          className={'toast' + (toastLeaving ? ' leaving' : '')}
          role="status"
        >
          {toast.text}
        </div>
      )}

      <Shelf
        plates={shelf.plates}
        open={shelfOpen}
        onClose={() => setShelfOpen(false)}
        onReload={shelf.reload}
        onBranch={branch}
        onCopyLink={p => copyLink(shelf.sessionFromPlate(p))}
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
