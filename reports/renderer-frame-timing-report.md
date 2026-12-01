# Galaxy Island 0.4.2 — renderer & UI frame-timing debug report

Date: 2026-12-01 · Build under test: `phone-build-5`, `dev.island.app` 0.4.2 (versionCode 5), APK sha256 `4a5a2b7a…3797d1` (matches `update.json`)
Status: **investigation only — no code changed.** Fixes below are proposals, each with a validation step.

---

## 1. Summary

| Question | Answer |
|---|---|
| Does every animation frame hit on time? | **No.** On a phone-class CPU (4× throttle) only **17%** of vsyncs during transitions show the island's new pose in their own vsync; **80%** are one vsync late and **3%** show no update at all. At 6×: 8% / 85% / 7%. On a desktop-speed CPU: 96% / 3% / 1%. |
| Is motion still smooth? | Mostly: a new pose reaches the screen on 96.6% (4×) / 92.9% (6×) of vsyncs — the pipeline runs **one frame behind** rather than dropping every other frame. Visible hitches come from the 3–7% stalled vsyncs. |
| Main cause | Every animation frame writes properties that cannot be composited (SVG path `d`, `clip-path: path()`, `width/height/border-radius`, `box-shadow`, varying `filter: blur()`), so each frame runs the full style → layout → paint → layerize → commit pipeline (~6.8 ms avg / ~11 ms p95 on main thread at 4×). That misses the compositor's draw deadline even though it is well under 16.7 ms. |
| Is it the JS? | No. The per-frame JS callback averages **0.5 ms** (4×). No layout thrash (4–23 layout reads per transition), ResizeObserver fires 1–2× per transition. |
| Is it the visual effects (shadow / grain / keyline / content-blur)? | No measurable effect on on-time rate. Only the **blur skirt** (`blurred-copies`) is significant: removing it cuts main-thread p95 from 10.9 → 8.8 ms. |
| Other findings | (a) The now-playing level-bar CSS animation is **not composited** and ticks the main thread every vsync while music is shown, even with no transition (≈ +57 ms of main-thread time per second at 4×). (b) The app requests **120 Hz** during motion, which halves the budget the numbers above already miss. (c) On the emulator the web renderer never became ready within the app's **10 s** startup budget, so the app permanently fell back to the static renderer. |
| The earlier "68% on time" | Not reproducible without knowing how it was measured. The closest figures here: strict on-time is 96% (desktop CPU) and 17% (phone-class CPU); "new pose every vsync" is 93–97% (phone-class). One transition (expand → now-playing) measured 34–67% on-time even on the desktop CPU, run-to-run. **Please share how 68% was measured** so it can be mapped onto these metrics. |

---

## 2. What was tested, and how

### 2.1 Source availability
`galaxy-island-updates` contains only signed release APKs. The app source is not in this session (attaching `dynamic-island-android` was not permitted), so the APK was decompiled with jadx 1.5.1 and the web bundle (`assets/island/island.js`, 446 KB, React) was pretty-printed. All code references below are to decompiled/minified names; line numbers refer to the pretty-printed bundle.

### 2.2 Render architecture (as shipped)
`IslandOverlayService → OverlayWindow (TYPE_APPLICATION_OVERLAY, WRAP_CONTENT × WRAP_CONTENT) → WebIslandSurface → MeasuredIsland(ViewGroup) → WebView (fixed 400 × 320 dp) → island.js`

* Native pushes state with `evaluateJavascript("window.galaxyIsland.render(json)")`.
* JS animates the island with its own spring engine on `requestAnimationFrame` (writes DOM styles directly, not through React, per frame).
* JS reports `activity(true/false)` at motion start/end → native `FrameRatePolicy` sets `preferredRefreshRate = 120` and `WebView.setRequestedFrameRate(120)` while active.
* JS reports `bounds()` → native resizes the parent view (and therefore the WRAP_CONTENT window). **Verified:** exactly 2 `bounds()` calls per transition (reserve at start, shrink ~100 ms after motion ends) — the window is *not* resized per frame.

### 2.3 Test rigs
1. **Android emulator** — API 35 Google APIs x86_64 (Pixel 7 profile, 1080×2400, 420 dpi, single 60 Hz mode), WebView 124.0.6367.219. **No KVM on this host**, so it ran under software CPU emulation (TCG) with SwiftShader GPU. Boot took ~37 min.
2. **Headless Chromium 158 harness** (`reports/harness/bench.js`) — serves the *exact* `assets/island/` files from the APK, stubs `GalaxyIslandHost` with the same method surface as `WebIslandSurface.HostBridge`, uses the WebView's real viewport (395 × 320 CSS px @ 2.625 DPR), and drives the same `galaxyIsland.render()` payloads native sends (including `boundsReserved`, `boundedOverlay`). CPU throttling (DevTools `setCPUThrottlingRate`) approximates phone CPUs: **4× ≈ mid-range, 6× ≈ low-end** (approximation, not a device model). The emulator was paused (SIGSTOP) during all harness runs to avoid CPU contention.

Ten transitions × 3 reps per configuration: appear-compact, expand, collapse, split, unsplit, swap-to-music, expand-music, track-crossfade, collapse-music, dismiss.

### 2.4 Metric definitions
Frames are measured only inside the app's own motion window (`activity(true)` → `activity(false)`), per vsync (`frame_sequence` of Chromium's `PipelineReporter` on the page's layer tree):

* **on-time** — the frame containing the new main-thread pose was presented in its own vsync.
* **late (+1 frame)** — the pose was presented, but its main-thread work spilled into the next vsync (Chromium splits the report into PRESENTED_ALL + PRESENTED_PARTIAL).
* **stalled** — that vsync showed no new pose (visible hitch for JS-driven motion).
* **missed** — no frame produced for that vsync.

> Note on rAF: the page's `requestAnimationFrame` cadence stayed 96–100% regular in every configuration. **rAF regularity is not a valid "on time" metric here** — it hides the one-frame pipeline delay. An earlier analysis pass that double-counted reporter events was corrected before these tables.

---

## 3. Results

### 3.1 Baseline (no effects disabled)

| CPU | vsyncs | on-time | late (+1 f) | stalled | missed | new pose every vsync |
|---|---|---|---|---|---|---|
| 1× (desktop) | 1771 | **96.0%** | 3.3% | 0.7% | 0.0% | 99.3% |
| 4× (≈ mid-range phone) | 1825 | **17.0%** | 79.6% | 3.3% | 0.1% | 96.6% |
| 6× (≈ low-end phone) | 1834 | **8.1%** | 84.8% | 7.1% | 0.0% | 92.9% |

Per transition at 4×: the shape morphs (expand, collapse, split, unsplit, swap/expand/collapse-music) are **0–3% on-time**; the light transitions (track-crossfade 69%, dismiss 68%, appear-compact 33%) do better. Worst stall rates at 6×: expand-music 15.6%, collapse-music 10.4%, appear-compact 9.4%, unsplit 9.3%.

### 3.2 Where the main-thread time goes (shape transitions, ms per vsync)

| Stage | 1× | 4× |
|---|---|---|
| JS (FunctionCall) | 0.38 | 1.69 |
| Style recalc (UpdateLayoutTree) | 0.34 | 1.50 |
| Layerize | 0.18 | 0.85 |
| Paint | 0.16 | 0.74 |
| PrePaint | 0.13 | 0.64 |
| Commit | 0.14 | 0.59 |
| Layout | 0.12 | 0.54 |
| Raster (other threads) | 0.82 | 0.89 |

Per-frame main-thread busy at 4×: p50 1.6 ms, **p95 10.9 ms**, 8.1% of frames > 8.3 ms (the 120 Hz budget), 0% > 16.7 ms.

Instrumentation (4×, `INSTRUMENT=1`): rAF callback avg 0.46–0.57 ms, max 10.9 ms; `getBoundingClientRect` 4–11 and `getComputedStyle` 11–23 calls per *transition*; ResizeObserver 1–2 callbacks per transition.

What is written every frame (bundle lines ≈14515–14580, 14720–14760, 15200–15235): `setAttribute('d')` on up to 6 SVG paths, `clip-path: path("…")` on content roots, `width/height/border-radius/transform` on the drawn pill and bubble boxes, a re-generated `box-shadow` string, `feFuncA slope` attributes, and `filter: blur(Npx)` with a changing radius on content layers and their blurred "skirt" copies.

### 3.3 Effect A/B (4×, diagnostics hook `galaxyIslandDebug.setEffect`)

| Effect disabled | on-time | late | stalled | main p95 |
|---|---|---|---|---|
| none (baseline) | 17.0% | 79.6% | 3.3% | 10.9 ms |
| shadow | 16.5% | 78.5% | 5.0% | 12.3 ms |
| grain | 11.8% | 84.3% | 4.0% | 11.6 ms |
| content-blur | 11.5% | 84.9% | 3.6% | 10.3 ms |
| keyline | 8.0% | 87.9% | 4.0% | 11.8 ms |
| **blurred-copies** | 19.2% | 78.1% | **2.7%** | **8.8 ms** |

The variation in on-time between rows (8–19%) is within run-to-run noise. Only `blurred-copies` moves main-thread cost meaningfully.

### 3.4 Idle cost of the now-playing level bars
Compact now-playing, no transition, 3 s:

| | main-thread ms per second (1×) | (4×) | vsyncs with a main-thread update |
|---|---|---|---|
| level bars on (shipping) | 15.6–19.0 | 76.4–85.7 | 100% |
| level bars off (`animation:none`) | 6.6–8.1 | 20.3–29.1 | 0% |

The infinite `icn-level` keyframe animation (`.icn-level-bar[data-active]`) runs on the **main thread**: Blink reports `compositeFailed = 0x20000` for it inside the island. The same keyframes composite fine in isolation (tested: `var()` keyframes, inline transform + transition, `overflow: clip`, `clip-path: path()` ancestors), so **the exact reason is unresolved**. A/B also showed that disabling it does **not** fix transition latency — that hypothesis was tested and rejected.

### 3.5 Startup budget
`WebIslandSurface` falls back to the static Compose renderer if JS has not called `ready()` within 10 s, and never retries for that surface.

* Harness, cold page, navigation → `ready()`: 1×: 53–59 ms · 4×: 144–181 ms · 6×: 197–241 ms · 10×: 398–420 ms · 20×: 769–929 ms.
* Emulator (TCG): fallback fired both times (`W GalaxyIsland: Web renderer unavailable; using static fallback`, exactly 10 s after start, even with WebView already warm).

So the budget has large headroom on real phones; the emulator trips it because of sandboxed renderer process start-up under software emulation.

### 3.6 Emulator results
* App installs and runs; overlay window matches the code: `APPLICATION_OVERLAY`, `wrap × wrap`, `NOT_FOCUSABLE | NOT_TOUCH_MODAL | LAYOUT_IN_SCREEN | WATCH_OUTSIDE_TOUCH`, idle size 147 × 63 px (56 × 24 dp envelope).
* **WebView frame timing could not be measured on this emulator**: the renderer always fell back (3.5). Frame stats taken there would describe the static fallback, not the web renderer, and under TCG + SwiftShader they would mostly measure emulation overhead anyway.
* Environmental noise seen: system_server restart once, ANRs in GMS / Google app, one app process kill because a GMS provider process died. None of these point at the app.

---

## 4. Root causes (ranked)

| # | Finding | Evidence | Confidence |
|---|---|---|---|
| R1 | Shape morph animates non-composited properties every frame → full main-thread pipeline per frame misses the draw deadline on phone-class CPUs → 80–85% of transition frames one vsync late, 3–7% stalled. | 3.1, 3.2; effect A/B shows it is structural, not a single effect. | High in the harness; device magnitude **not yet verified**. |
| R2 | The app requests 120 Hz during motion (`FrameRateHints`, `setRequestedFrameRate(120)`), halving the budget to 8.3 ms per frame. 8–17% of frames already exceed 8.3 ms of main-thread work alone at 4–6×. | Code + 3.2. Harness could only run at 60 Hz. | Medium (projection). |
| R3 | Blur skirt (`blurred-copies`) is the most expensive optional effect. | 3.3. | Medium. |
| R4 | `icn-level` level bars run on the main thread continuously while now-playing is visible (CPU / battery; contends with transitions). | 3.4. Root reason in Blink unresolved. | High for the cost; low for the reason. |
| R5 | Transition start is gated on native work: envelope reservation resizes the WRAP_CONTENT window and `afterLayout` delays state delivery; frame-rate `updateViewLayout` fires at the same moment. The spring clock starts at state-apply time, so a delayed first frame becomes a jump at the start of the motion. | Code only (`MeasuredIsland.reserveForTransition`, `OverlayWindow.show$lambda$6`). Could not observe on the emulator (fallback renderer). | Hypothesis — **needs a device trace**. |
| R6 | Permanent fallback after a 10 s startup timeout with no retry. | 3.5. | Real but low impact on phones. |

**Ruled out:** per-frame window resizing; layout thrash; JS cost of the spring engine; shadow / grain / keyline / content-blur as primary causes; ResizeObserver loops; the level-bar animation as the cause of transition latency.

---

## 5. Proposed fixes (not implemented)

Ordered by expected impact. Each should be validated with the same harness (`analyze3.js` on-time / late / stalled at 4× and 6×) and then on a device.

1. **Move the shape morph to compositor-friendly properties (R1).** Animate pre-rendered pill/bubble layers with `transform` (scale/translate) and `opacity` only, and avoid writing `clip-path: path()`, SVG `d`, `width/height/border-radius` and `box-shadow` per frame. Where the shape must change, consider a fixed-geometry SVG scaled with a transform, or nine-slice style corners whose positions are transforms. *Target:* on-time ≥ 90% at 4×, stalled < 1% at 6×.
2. **Make the 120 Hz request conditional (R2).** Request 120 Hz only after the measured frame cost fits 8.3 ms (or keep 60 Hz until fix 1 lands). *Validate:* Perfetto on a 120 Hz device, comparing app-deadline-missed frames at 60 vs 120 Hz.
3. **Cheapen or drop the blur skirt during motion (R3).** Fixed blur radius, scale it with a transform, or disable it while `activity` is true. *Target:* main p95 ≤ 9 ms at 4×.
4. **Stop the level bars from ticking the main thread (R4).** Pause the animation when the island is not visible or the screen is off, honour `reducedMotion`, or drive bars from a composited Web Animations API animation. First find out why Blink refuses to composite it (DevTools Animations panel / `compositeFailed` on device). *Target:* idle main-thread time with music showing ≈ the "bars off" row in 3.4.
5. **Start the spring clock at the first presented frame, not at state apply (R5),** and issue the refresh-rate `updateViewLayout` after the envelope relayout rather than alongside it. *Validate:* device Perfetto trace of a transition start (`relayoutWindow`, first WebView draw, first JS frame).
6. **Retry once before permanent fallback, or extend the budget on first boot (R6).** Low priority.

---

## 6. What could not be done here, and recommended next step
* **Real-device numbers.** This host has no hardware virtualisation, so the emulator ran under software emulation and could not run the web renderer at all. The harness numbers show *where* the time goes and *which direction* fixes move it, but absolute phone numbers need a device. Recommended: a Perfetto trace (`gfx`, `view`, `webview`, `input`, SurfaceFlinger FrameTimeline) on one 120 Hz phone and one 60 Hz phone, for the 10 transitions above, before and after fix 1.
* **App source.** Fixes should be made in the original source (likely `dynamic-island-android`), not the decompiled code.
* **The 68% baseline** needs its measurement method to be compared directly.

---

## 7. Reproduce

Harness scripts are in `reports/harness/`. Extract the assets from the APK first (`unzip Galaxy-Island.apk 'assets/*'`). Arguments: `node bench.js <assetsDir> <out.json> <cpuThrottle> <effect|none> <reps>`.

```bash
node reports/harness/bench.js <apk>/assets/island base_t4.json 4 none 3
```

```bash
node reports/harness/analyze3.js base_t4.json
```

Environment variables: `INSTRUMENT=1` (layout-read / RO / rAF-cost counters), `EXTRA_CSS='…'` (CSS A/B), `ONLY=a,b` (subset of steps). Other scripts: `readyprobe.js` (time to `ready()`), `compcheck.js` (Blink composite-failure reasons for running animations), `analyze2.js` (per-frame main-thread busy and budgets).
