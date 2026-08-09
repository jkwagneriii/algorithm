import { useState } from 'react';

/**
 * Editable seed.
 *
 * Owns its own draft so that typing does not reseed the field on every
 * keystroke — the commit is blur or Enter, and Escape abandons. Lives here
 * rather than in App because it is the only control with a text-entry lifecycle,
 * and threading that through the single session writer buys nothing.
 */
export function SeedField({ seed, onSeed }: { seed: string; onSeed: (s: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <label className="scrub seed-field">
      <span className="scrub-label">seed</span>
      <input
        className="seed"
        value={draft ?? seed}
        onChange={e => setDraft(e.target.value)}
        onBlur={() => {
          const next = draft?.trim();
          if (next && next !== seed) onSeed(next);
          setDraft(null);
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') { setDraft(null); (e.target as HTMLInputElement).blur(); }
        }}
        spellCheck={false}
        aria-label="Seed — edit to reproduce a field"
      />
    </label>
  );
}
