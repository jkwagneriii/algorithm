/**
 * Motion tokens.
 *
 * Five named responses. Every animated property in the tool references one of
 * them — there are no local durations and no hand-picked curves. The point is
 * not that five is the right number; it is that a fixed, small set is the only
 * way a tool ends up feeling like one object rather than a pile of components
 * that each animate to their author's taste.
 *
 *   SNAP      numeric readouts, toggles, value commits
 *   CRISP     slider handles, direct-drag follow
 *   SETTLE    panels, layout shifts, thumbnail entry
 *   WEIGHTED  canvas transform, zoom, large objects
 *   DRIFT     autonomous and ambient motion
 *
 * SNAP and CRISP should account for most of the motion here. WEIGHTED and DRIFT
 * are for things that ought to read as having mass, and using them anywhere else
 * makes the whole tool feel slow.
 *
 * r is 0 across the board: these are all responses to a discrete event, easing
 * from rest. A non-zero r belongs on motion that inherits velocity from a
 * gesture already in progress, which is not something this tool has.
 */

import { analyse, type Response } from './spring';

export const SNAP: Response     = { f: 4.0, z: 1.0, r: 0 };
export const CRISP: Response    = { f: 3.5, z: 0.8, r: 0 };
export const SETTLE: Response   = { f: 3.0, z: 0.7, r: 0 };
export const WEIGHTED: Response = { f: 2.5, z: 0.6, r: 0 };
export const DRIFT: Response    = { f: 1.5, z: 0.5, r: 0 };

export const TOKENS = { SNAP, CRISP, SETTLE, WEIGHTED, DRIFT } as const;
export type TokenName = keyof typeof TOKENS;

/**
 * Published behaviour of each token, as specified rather than as measured.
 *
 * Overshoot is exact — it is exp(-PI*z / sqrt(1-z^2)), a closed form with no
 * approximation in it, so a measured value that misses these is an integrator
 * bug and the test suite treats it as one.
 *
 * Settle is the 4/(z*omega_n) engineering approximation for the 2% band (and the
 * exact 5.834/omega_n for the critically damped case). It is a conservative
 * ceiling, not a prediction: where overshoot is under 2% the response never
 * re-exits the band and truly settles sooner. CRISP is the case in point —
 * 1.5% overshoot means it is done in ~172ms against a published 227ms.
 */
export const SPEC: Record<TokenName, { overshoot: number; settleMs: number }> = {
  SNAP:     { overshoot: 0.000, settleMs: 233 },
  CRISP:    { overshoot: 0.015, settleMs: 227 },
  SETTLE:   { overshoot: 0.046, settleMs: 303 },
  WEIGHTED: { overshoot: 0.095, settleMs: 424 },
  DRIFT:    { overshoot: 0.163, settleMs: 849 },
};

// ───────────────────────────────────────────────────────── timing ──

const cache = new Map<TokenName, ReturnType<typeof analyse>>();

/** Measured behaviour of a token. Analysed once per token, then cached. */
export function timing(name: TokenName) {
  let a = cache.get(name);
  if (!a) { a = analyse(TOKENS[name]); cache.set(name, a); }
  return {
    /** Milliseconds until the value is exactly on target — the CSS duration. */
    durationMs: Math.round(a.settle * 1000),
    /** Milliseconds until it is perceptually there — use this for unmounting. */
    settleMs: Math.round(a.settle2 * 1000),
    overshoot: a.overshoot,
  };
}

// ─────────────────────────────────────────────────────── CSS bridge ──

const CSS_VAR: Record<TokenName, string> = {
  SNAP: 'snap',
  CRISP: 'crisp',
  SETTLE: 'settle',
  WEIGHTED: 'weighted',
  DRIFT: 'drift',
};

/**
 * Emit each token as a CSS `linear()` easing plus its duration.
 *
 * A cubic-bezier cannot express overshoot beyond its control points and cannot
 * express a damped oscillation at all, which is why "spring-like" CSS is
 * normally a lie told with an ease-out curve. `linear()` takes an arbitrary
 * number of stops, so sampling the real step response gives CSS the actual
 * model — the same integrator the canvas uses, not an impression of it.
 *
 * Browser support for `linear()` (Chrome 113, Safari 17.2, Firefox 112) is a
 * strict superset of the WebGPU support this tool already requires to render
 * anything at all, so there is no fallback path to maintain.
 */
export function motionCss(): string {
  const lines: string[] = [];
  for (const name of Object.keys(TOKENS) as TokenName[]) {
    let a = cache.get(name);
    if (!a) { a = analyse(TOKENS[name]); cache.set(name, a); }
    const key = CSS_VAR[name];
    const stops = a.curve.map(v => v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0'));
    lines.push(`  --ease-${key}: linear(${stops.join(', ')});`);
    // --dur runs to the 0.1% band, not the 2% one. A transition has to end
    // exactly on target or it leaves a permanent offset, so the declared
    // duration covers the whole tail. Perceived settling is still the token's
    // published figure: the tail is inside 2% the entire time, which is what
    // settling time is measured against.
    lines.push(`  --dur-${key}: ${Math.round(a.settle * 1000)}ms;`);
    // The perceptual arrival, for anything that needs to know when the motion
    // has effectively finished rather than formally finished.
    lines.push(`  --settle-${key}: ${Math.round(a.settle2 * 1000)}ms;`);
  }
  return `:root {\n${lines.join('\n')}\n}\n`;
}

let injected: HTMLStyleElement | null = null;

/** Install the generated easings. Called once, before first paint. */
export function installMotionTokens(doc: Document = document) {
  if (injected) return;
  injected = doc.createElement('style');
  injected.dataset.motionTokens = '';
  injected.textContent = motionCss();
  doc.head.appendChild(injected);
}
