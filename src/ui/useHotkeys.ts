import { useEffect } from 'react';
import { isShortcutBlocked } from './keys';

export interface Hotkeys {
  /** Bare-letter shortcuts. Called only when no editable target owns the event
   *  and no modifier is held — see isShortcutBlocked. */
  c?: () => void;
  n?: () => void;
  s?: () => void;
  e?: () => void;
  p?: () => void;
  r?: () => void;
}

/**
 * Keyboard shortcuts, wired outside React's event system so a canvas that has
 * no focus semantics still hears them.
 *
 * Modifier combinations are dropped rather than intercepted: without that,
 * Cmd+R reloads and cycles the roles on the way out, and Cmd+S opens Save while
 * toggling the squint view.
 */
export function useHotkeys(handlers: Hotkeys) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isShortcutBlocked(event)) return;
      const k = event.key.toLowerCase();
      const h = (handlers as Record<string, (() => void) | undefined>)[k];
      if (!h) return;
      // c/n trigger side-effectful actions the browser has no default for at
      // these keys, but preventDefault is cheap and future-proofs against
      // accidental collisions.
      if (k === 'c' || k === 'n') event.preventDefault();
      h();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlers]);
}
