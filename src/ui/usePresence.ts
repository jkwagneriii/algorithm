import { useEffect, useState } from 'react';
import { timing, type TokenName } from '../motion/tokens';

/**
 * Keeps an element mounted long enough to animate out.
 *
 * Conditional rendering (`{open && <Panel/>}`) can only ever produce a hard cut
 * on the way out — by the time React has removed the node there is nothing left
 * to transition. This holds the node through its exit and then drops it.
 *
 * Entry is left to a CSS `animation`, which starts on its own the moment the
 * node is inserted. The usual React alternative — mount in the closed state,
 * then flip a class on the next frame so a `transition` has something to move
 * from — depends on requestAnimationFrame having fired, and rAF does not fire
 * in a hidden or throttled tab. That failure mode is a panel that mounts
 * invisible and stays that way, which is worse than the problem it solves.
 *
 * Unmount fires on the token's *perceptual* settle rather than its full
 * duration. The full duration runs the spring's tail out to 0.1% so motion
 * lands exactly on target; waiting for that before unmounting would add a third
 * of a second of invisible element to every close, and make a fast double-toggle
 * feel stuck.
 */
export function usePresence(open: boolean, token: TokenName = 'SETTLE') {
  const [mounted, setMounted] = useState(open);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (open) {
      setLeaving(false);
      setMounted(true);
      return;
    }
    // Nothing to animate out of if it was never in.
    if (!mounted) return;
    setLeaving(true);
    const id = setTimeout(() => {
      setMounted(false);
      setLeaving(false);
    }, timing(token).settleMs);
    return () => clearTimeout(id);
    // `mounted` is read but deliberately not a dependency: re-running this when
    // mounted flips would restart the exit timer partway through the exit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, token]);

  return { mounted, leaving };
}
