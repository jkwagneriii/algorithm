import { useCallback, useEffect, useRef, useState } from 'react';
import { timing } from '../motion/tokens';

/**
 * Toast presenter — one line, held for a bit, then animated out.
 *
 * `n` distinguishes two identical messages in a row, which a bare string cannot;
 * without it, saying the same thing twice re-uses the same React key and skips
 * the enter animation, so the second capture in a row looks like nothing happened.
 */
export function useToast() {
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null);
  const [toastLeaving, setToastLeaving] = useState(false);
  const seq = useRef(0);

  const say = useCallback(
    (text: string) => setToast({ text, n: ++seq.current }), []);

  useEffect(() => {
    if (!toast) return;
    setToastLeaving(false);
    // Hold, then animate out, then unmount. Dropping mid-animation at 2600ms
    // clipped a message the moment a reader was most likely to be looking.
    const hold = setTimeout(() => setToastLeaving(true), 2600);
    const drop = setTimeout(
      () => setToast(null), 2600 + timing('SETTLE').settleMs);
    return () => { clearTimeout(hold); clearTimeout(drop); };
  }, [toast]);

  return { toast, toastLeaving, say };
}
