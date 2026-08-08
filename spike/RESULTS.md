# Phase 0 Spike — Results

**Date:** 2026-08-08
**Verdict: GATE PASSES.** Proceed with the live-system fork.

## Machine

Intel Mac — **Intel UHD Graphics 630** (ANGLE Metal), 6 cores, dpr 1, Chromium 148 (Electron).
This is the *weak* end of the plausible target range, which makes the result more useful than a
fast-machine number would have been.

Note the plan's Assumption 1 anticipated testing "an M-series MacBook." The actual dev machine is
an Intel Mac with integrated graphics — a materially weaker target than planned for, and the
numbers below are therefore close to a floor rather than a typical case.

## Method

rAF frame pacing is **unusable as a measurement** inside an embedded/occluded browser pane: it
throttles to ~0.2–0.5 Hz regardless of workload, and a 16× *smaller* trail map measured *slower*.
Any number taken from the rAF loop here is noise.

The bench path instead submits K sim steps back-to-back and awaits `device.queue.onSubmittedWorkDone()`,
timing wall clock across 40 iterations after 8 warm-up steps. This measures GPU sim throughput and
excludes present/compositing. Run it with `?bench=1`.

## Numbers — ms per simulation step (agent pass + diffuse pass)

| agents | 1920×1080 map | 960×540 map |
|--------:|--------------:|------------:|
| 125,000 | 5.06 | 1.67 |
| 250,000 | 5.05 | 1.82 |
| 500,000 | 5.55 | 2.33 |
| 1,000,000 | 7.44 | 4.19 |
| 2,000,000 | 10.68 | 6.13 |

## What this says

**1. The diffuse pass is a fixed floor, and it dominates.** ~5.0ms at 1080p and ~1.7ms at 540p,
independent of agent count. Agents are nearly free below ~500k — the first three rows at 1080p are
flat within noise.

**2. Trail-map resolution is the primary performance lever, not particle count.** This inverts the
framing the research corpus gave, which is organised entirely around particle counts ("13M particles
at 60fps"). That headline number is close to meaningless as a planning input: it says nothing about
the map resolution it was measured at, and the map is what actually costs.

**3. 1M agents at a 1080p trail map is viable at 60fps on integrated graphics.** 7.4ms of a 16.7ms
budget leaves ~9ms for render and composite. 2M at 1080p is 10.7ms and is borderline — possible, but
without headroom for the develop pass or UI work.

**4. Adaptive quality has an obvious first knob.** When the budget blows, drop trail-map resolution
before dropping particle count — it buys roughly 3× for a 4× area reduction and costs far less
visually than thinning the colony.

## Caveats

- **One machine.** Still needs a mid-range Windows laptop and Safari before Assumption 1 is fully
  retired.
- **Frame pacing is unverified.** This measures GPU throughput, not sustained presented framerate.
  The 60fps claim must be confirmed in a real browser window on real hardware, running the rAF loop
  for five minutes under thermal load. The embedded pane cannot answer this.
- **Deposit is non-atomic**, matching the reference implementations — see the note in the shader.
- **`readTrail` uses integer modulo** for wrapping, called 9× per diffuse invocation. Since diffuse
  is the bottleneck, replacing the modulo with branch-free wrapping is the first optimisation to try
  and may move the floor meaningfully.

## Reproducing

```bash
npm run dev
```

- `/spike/?bench=1&n=2000000` — GPU-timed sweep, the number that matters
- `/spike/?bench=1&n=2000000&w=960&h=540` — map-size comparison
- `/spike/?n=1000000` — live view (valid only in a real browser window, not the embedded pane)
