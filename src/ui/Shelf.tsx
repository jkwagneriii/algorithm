import { useEffect, useMemo, useRef, useState } from 'react';
import { type Plate, deletePlate, download, toggleStar } from '../shelf/store';
import { squintScore } from '../quality/squint';
import { isEditable } from './keys';
import { usePresence } from './usePresence';

/**
 * The shelf.
 *
 * Built earlier than feature priority justifies, on purpose: the riskiest
 * assumption in the whole plan is that captures from one organism cohere as a
 * body of work rather than reading as forty pictures of the same thing. That is
 * invisible until you can see thirty plates side by side, so the grid exists from
 * the start to make the answer arrive sooner.
 */
export function Shelf({
  plates, open, onClose, onReload, onBranch, onCopyLink,
}: {
  plates: Plate[];
  open: boolean;
  onClose: () => void;
  onReload: () => void;
  onBranch: (p: Plate) => void;
  onCopyLink: (p: Plate) => void;
}) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [starredOnly, setStarredOnly] = useState(false);
  const { mounted, leaving } = usePresence(open);

  /**
   * Object URLs, minted per plate and kept until that plate goes away.
   *
   * This used to rebuild every URL whenever `plates` changed identity, which is
   * on every star and every cull — so toggling one star handed every <img> in
   * the grid a brand new src and made the browser re-decode the whole shelf. At
   * forty plates that is a visible hitch on a control that should feel free.
   */
  const cache = useRef(new Map<string, string>());
  useEffect(() => {
    const live = cache.current;
    const ids = new Set(plates.map(p => p.id));
    let changed = false;

    for (const p of plates) {
      if (!live.has(p.id)) { live.set(p.id, URL.createObjectURL(p.thumb)); changed = true; }
    }
    for (const [id, url] of live) {
      if (!ids.has(id)) { URL.revokeObjectURL(url); live.delete(id); changed = true; }
    }

    if (changed) setUrls(Object.fromEntries(live));
  }, [plates]);

  // Revoke on unmount only — not on every plates change.
  useEffect(() => {
    const live = cache.current;
    return () => {
      for (const url of live.values()) URL.revokeObjectURL(url);
      live.clear();
    };
  }, []);

  const active = useMemo(
    () => plates.find(p => p.id === selected) ?? null, [plates, selected]);

  /** Chronological, always. The shelf's job is to show a body of work in the
   *  order it was made — floating starred plates to the top would break the one
   *  reading it exists to support. */
  const shown = useMemo(
    () => (starredOnly ? plates.filter(p => p.starred) : plates), [plates, starredOnly]);

  const parent = useMemo(
    () => (active?.parentId ? plates.find(p => p.id === active.parentId) ?? null : null),
    [plates, active]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isEditable(e.target)) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  return (
    <div
      className={'shelf' + (leaving ? ' leaving' : '')}
      role="dialog"
      aria-label="Shelf"
      aria-hidden={leaving}
    >
      <header>
        <h2>{plates.length} {plates.length === 1 ? 'plate' : 'plates'}</h2>
        <button
          className={'chip' + (starredOnly ? ' on' : '')}
          onClick={() => setStarredOnly(v => !v)}
        >
          ★ starred
        </button>
        <button className="chip" onClick={onClose}>close</button>
      </header>

      {plates.length === 0 && (
        <p className="empty">
          Nothing captured yet. Press <kbd>C</kbd> while the field is running.
        </p>
      )}

      {plates.length > 0 && shown.length === 0 && (
        <p className="empty">No starred plates yet.</p>
      )}

      <div className="grid">
        {shown.map(p => (
          <figure
            key={p.id}
            className={'plate' + (selected === p.id ? ' on' : '') + (p.starred ? ' starred' : '')}
            onClick={() => setSelected(selected === p.id ? null : p.id)}
          >
            <img src={urls[p.id]} alt={`plate ${p.speciesId}`} loading="lazy" />
            {p.starred && <span className="star" aria-label="starred">★</span>}
            <figcaption>
              <span>{new Date(p.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              <span className="score" title="squint reading">
                {(squintScore({ ...p.squint, preview: null as never, degenerate: null }) * 100).toFixed(0)}
              </span>
            </figcaption>
          </figure>
        ))}
      </div>

      {active && (
        <div className="actions">
          {parent && (
            <span className="lineage" title={`branched from a plate captured at ${new Date(parent.createdAt).toLocaleTimeString()}`}>
              ↳ from <img src={urls[parent.id]} alt="" />
            </span>
          )}
          <button className="chip" onClick={() => onBranch(active)}>branch from this</button>
          <button
            className={'chip' + (active.starred ? ' on' : '')}
            onClick={async () => { await toggleStar(active.id); onReload(); }}
          >
            {active.starred ? '★ starred' : '☆ star'}
          </button>
          <button className="chip" onClick={() => onCopyLink(active)}>copy link</button>
          <button className="chip" onClick={() => download(active.image, `algoart-${active.id}.png`)}>
            export png
          </button>
          <button
            className="chip danger"
            onClick={async () => {
              await deletePlate(active.id);
              setSelected(null);
              onReload();
            }}
          >
            cull
          </button>
        </div>
      )}
    </div>
  );
}
