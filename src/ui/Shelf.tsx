import { useEffect, useMemo, useState } from 'react';
import { type Plate, deletePlate, download } from '../shelf/store';
import { squintScore } from '../quality/squint';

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
  plates, open, onClose, onReload, onBranch,
}: {
  plates: Plate[];
  open: boolean;
  onClose: () => void;
  onReload: () => void;
  onBranch: (p: Plate) => void;
}) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const p of plates) next[p.id] = URL.createObjectURL(p.thumb);
    setUrls(next);
    return () => { for (const u of Object.values(next)) URL.revokeObjectURL(u); };
  }, [plates]);

  const active = useMemo(
    () => plates.find(p => p.id === selected) ?? null, [plates, selected]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="shelf" role="dialog" aria-label="Shelf">
      <header>
        <h2>{plates.length} {plates.length === 1 ? 'plate' : 'plates'}</h2>
        <button className="chip" onClick={onClose}>close</button>
      </header>

      {plates.length === 0 && (
        <p className="empty">
          Nothing captured yet. Press <kbd>C</kbd> while the field is running.
        </p>
      )}

      <div className="grid">
        {plates.map(p => (
          <figure
            key={p.id}
            className={'plate' + (selected === p.id ? ' on' : '')}
            onClick={() => setSelected(selected === p.id ? null : p.id)}
          >
            <img src={urls[p.id]} alt={`plate ${p.speciesId}`} loading="lazy" />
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
          <button className="chip" onClick={() => onBranch(active)}>branch from this</button>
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
