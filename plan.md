# Air Draw — Build Plan (Standalone Project)

> **Status:** Planning. To be built in a **separate folder** as its own single-file web app.
> **Source of design:** distilled from a 3-specialist design pass (gesture FSM, canvas/coordinate
> math, architecture). The original recommendation was to integrate as a 5th mode in `letsgo.html`;
> you chose a separate project, so this plan is written **standalone** — but it deliberately reuses
> the exact, already-hand-tuned gesture primitives and patterns from `letsgo.html` so behavior is
> consistent and you don't re-tune thresholds from scratch.

---

## 1. What we're building

A full-screen, webcam-driven **draw-in-the-air** app:

1. **Point** your forefinger (index extended, middle/ring curled) → a cursor "fixes" and your finger movement **draws** a glowing stroke.
2. **Remove the finger** (curl it, open the hand, pinch, or leave frame) → the stroke **finalizes** and stays as an object.
3. **Pinch** (thumb + forefinger close together) **on** a drawn stroke → **grab** it; move your hand → the stroke **moves**; release → drop it.
4. The **whole screen is the mirrored camera feed** (you draw "on yourself"), unlike the 3D app where the webcam is a corner preview.
5. It must be **effective**: stable cursor, no accidental strokes, reliable grab.

Extras (small, non-destructive): **stroke color** swatches, **width** slider, **Undo** (button + fist-hold gesture), **Clear** (button only).

---

## 2. Why a separate project is viable (and the one caveat)

The gesture app proves a foreign rendering stack (Cesium) integrates cleanly, so a 2D canvas would integrate even more easily. **Integration was the recommended path** because ~80% of the value is the *already-tuned gesture plumbing* (camera bootstrap, MediaPipe wiring, finger-curl thresholds, pinch normalization). 

Building standalone is fine **provided you copy those primitives verbatim** rather than re-deriving them. The one real cost of "separate": this app opens **its own camera** and downloads **its own ~10 MB MediaPipe model** — independent of the 3D app. That's acceptable for a standalone tool. If you ever want both to share one camera/model, that's a later merge, not a v1 concern.

**Reuse-by-copy from `letsgo.html` (do not re-invent):**
- The `getUserMedia` + MediaPipe `Camera`/`Hands` bootstrap **with its error paths**.
- The pose primitives: per-finger curl tests (multipliers `1.08/1.08/1.08` for index/middle/ring, `1.12` for pinky), `palmSize` normalization, `pinchGapRatio`, `handCenterX/Y`, `isFist`.
- The deck/HUD/theme CSS patterns (so it looks like a sibling of the 3D app).

---

## 3. Tech stack

| Concern | Choice | Notes |
|---|---|---|
| Shell | Single `index.html`, no build step, CDN scripts | Same philosophy as `letsgo.html` |
| Hand tracking | MediaPipe **Hands** + **camera_utils** (jsDelivr CDN) | Same versions as the 3D app; `maxNumHands: 1` |
| Rendering | Two stacked HTML5 `<canvas>` (2D context) | No WebGL needed |
| Camera background | The **same `<video>` element** MediaPipe samples, CSS-fullscreened | Never a 2nd stream / clone / `drawImage` |
| Smoothing | **One-Euro filter** (small custom class) | Adaptive cutoff; EMA fallback documented |
| Fonts/CSS tokens | Orbitron + Space Grotesk, CSS variables | Match the 3D app's "control deck" look |
| State | Plain JS module-scope | No framework |

Serve over **`http://`** (e.g. `python -m http.server`) — `getUserMedia` needs a secure context; `localhost` qualifies.

---

## 4. Project structure (separate folder)

```
air-draw/
  index.html          # markup + <style> + the <script> tags
  style.css           # (optional split; can stay inline like letsgo.html)
  draw.js             # the DrawMode module — the whole app brain
  README.md           # run instructions (python -m http.server 8000)
```

`draw.js` is organized as one cohesive module exposing a tiny surface:

```
const DrawMode = { init, enter, onFrame(frame), onHandLost(), render(), resize() }
```

Its **only** per-frame input is a `GestureFrame` struct (the contract — see §6), so the gesture
detection is decoupled from the drawing logic. This is the same "clean seam" the integrated design
used, which keeps the door open to later sharing a `gesture-core.js` between this app and `letsgo.html`.

---

## 5. Architecture & data flow

```
 webcam <video> ──┬─→ CSS fullscreen mirrored background (z1, dimmed)
                  └─→ MediaPipe Hands ──→ onResults(21 landmarks, ~30Hz)
                                              │
                                  build GestureFrame (pose primitives)
                                              │
                                     DrawMode.onFrame(frame)   ← FSM lives here (30Hz)
                                              │
                              mutates: activeStroke, strokes[], grab state
                                              │
   requestAnimationFrame(60Hz) ─→ DrawMode.render():
        • #draw-static  : finished strokes (repainted ONLY on events)
        • #draw-live    : in-progress stroke + grabbed stroke + cursor reticle (every frame)
```

**Two-clock rule (load-bearing):** all FSM transitions and stroke-point commits happen **only on
`onResults` frames (~30 Hz)**. The 60 Hz rAF is **render-only** (cursor sprite lerp + live repaint)
and never mutates state. Running debounce counters in the rAF would silently halve every debounce
window and reintroduce accidental strokes.

**Z-stack:** video `z1` → `#draw-stack` (both canvases) `z2` → vignette `z5` → UI deck/controls `z9/10`.

---

## 6. The GestureFrame contract

Built once per `onResults` frame, passed to `DrawMode.onFrame`:

```js
GestureFrame = {
  present,                       // hand detected this frame?
  indexTip, thumbTip,            // {x,y} normalized, UNMIRRORED video space
  indexCurled, middleCurled,     // booleans from the curl tests
  ringCurled, pinkyCurled,
  isFist,                        // existing fist predicate
  pinchGapRatio,                 // thumb-index gap / palmSize
  palmSize, handCenterX, handCenterY,
  ts                             // performance.now()
}
```

---

## 7. Coordinate math (the #1 correctness risk)

Landmarks are normalized to the **unmirrored** video frame; the display is **CSS-mirrored**
(`scaleX(-1)`) **and** `object-fit: cover`-cropped to the window. Both transforms must be inverted
**in JS** (never by flipping the canvas — that would mirror the cursor/reticle glyphs too).

Let `vw,vh` = `video.videoWidth/Height` (read **live**; they're `0` until `loadedmetadata`, and the
device may not honor 640×480 — fallback `|| 640`, `|| 480`). `W,H` = `innerWidth/Height` (CSS px).

```
s  = max(W/vw, H/vh)            // object-fit: cover scale
B  = vw * s                     // displayed video width
E  = vh * s                     // displayed video height

sx = (B + W)/2 - B * x          // includes the scaleX(-1) mirror
sy = (H - E)/2 + E * y
```

Cache `{B, E, ix=(B+W)/2, iy=(H-E)/2}`; recompute **only** on `resize` and `loadedmetadata`.
Per-landmark cost: 2 mul + 2 add.

**Sanity check** (1920×1080 window, 640×480 feed → s=3, B=1920, E=1440):
`sx = 1920 − 1920·x` (camera-left holds the user's right hand → maps to screen-right; cursor lands
under the fingertip), `sy = 1440·y − 180` (the 4:3 frame's top/bottom 180 px are cover-cropped,
exactly as displayed). The formula handles any aspect (portrait verified).

- **Smoothing happens in normalized coords BEFORE this mapping** (One-Euro params assume normalized units; the affine map doesn't distort the filter).
- Mapped points can land off-screen (in the cropped band): **clamp only the displayed cursor**; store stroke geometry **unclamped** so it stays true.
- **DPR:** size both canvases to `innerWidth/Height × dpr` (`dpr = min(devicePixelRatio, 2)`), then `ctx.setTransform(dpr,0,0,dpr,0,0)` so all drawing/hit-testing is in CSS px.

---

## 8. Gesture state machine (the heart of "effective")

**Pose predicates** (from GestureFrame):

- **POINT** = `!indexCurled && middleCurled && ringCurled && pinchGapRatio > 0.70`
  *(pinky ignored — it sticks out; thumb ignored. The `gap > 0.70` term is the pinch/point
  disambiguator: as you close into a pinch, the gap falls through 0.70 and POINT dies BEFORE the
  fingertips meet — kills the "swoop into pinch" tail stroke.)*
- **PINCH** = `pinchGapRatio < (state===GRABBING ? 0.55 : 0.35) && !isFist`
  *(hysteresis: engage below 0.35, release above 0.55. Do NOT require index-extended — `indexCurled`
  flips true mid-pinch. Keep `!isFist` — inside a fist the thumb/index tips are adjacent so the gap
  reads tiny.)*
- **FIST** = existing `isFist`, unchanged.
- **Dead band:** pinch releases at 0.55, drawing pauses at 0.60, POINT needs 0.70 — the 0.55–0.70
  band belongs to neither pose, so a hand hovering at one threshold can't flap between draw and grab.

> ⚠️ Do **not** reuse the 3D app's `isPinch` (`gap < 1.6`) for grabbing — that's a zoom-*range*
> classifier (true for almost any non-spread hand). Grab needs the tight 0.35/0.55 pair above.

**States (7):**

| State | Behavior | Key transitions |
|---|---|---|
| **NO_HAND** | cursor hidden | first hand frame → IDLE (reset both One-Euro filters to raw sample; `cooldownUntil = now+150ms`) |
| **IDLE** | ghost cursor ring at filtered tip; hover hit-test highlights nearest grabbable stroke | POINT (1 frame, past cooldown) → POINT_PENDING · PINCH (1 frame) + stroke in hitRadius → PINCH_PENDING · FIST held 18 frames (~600ms) → **UNDO** (charging arc; re-arm needs fist break) · no hand 8 frames (~250ms grace) → NO_HAND |
| **POINT_PENDING** | cursor "**fixes**" here (spec item 1); ring fills over the window; **nothing buffered** | POINT holds 4 frames (~130ms) → DRAWING (stroke begins at the **current** filtered point only — discards the finger-unfurl lead-in arc) · POINT breaks → IDLE |
| **DRAWING** | commit filtered point each frame **if moved ≥ 3 CSS px** from last; solid-dot cursor; live ink | POINT breaks OR gap ≤ 0.60 → DRAW_PAUSED (`exitCnt=1`; committing stops **this** frame — the tail fix) · hand lost 8 frames → finalize → NO_HAND |
| **DRAW_PAUSED** | stroke open but frozen | POINT returns (gap>0.70) while `exitCnt<5` → DRAWING, **same stroke** (≤165ms gap bridges as one segment — survives 1–2-frame curl flicker) · `exitCnt≥5` (~165ms) → **FINALIZE** · if exit was a pinch-closure, evaluate PINCH_PENDING same frame (draw-then-immediately-drag flow) |
| **PINCH_PENDING** | candidate stroke locked at pinch **onset** (no drive-by grabs) | PINCH holds 3 frames (~100ms) + still in hitRadius → GRABBING (store `P0`, `off0`) · PINCH breaks → IDLE |
| **GRABBING** | `stroke.off = off0 + (P_now − P0)` (**absolute from grab start**, never per-frame delta → no drift); accent glow; pincer cursor | gap>0.55 for 3 frames → DROP in place → IDLE **and set `cooldownUntil = now+250ms`** (release flicks the index straight = reads as POINT = would paint a release-flick stroke — this cooldown is load-bearing) · hand lost 8 frames → drop in place → NO_HAND |

**FINALIZE:** trim the last 2 committed points (curl onset leads the boolean flip by 1–2 frames);
discard if `< 4 points` OR arc length `< 20 CSS px` (kills accidental dots); else push to `strokes[]`
and re-rasterize the static layer.

**"Remove finger" (spec item 2)** = **any** loss of POINT: index curls, other fingers extend, pinch
closes (gap ≤ 0.60), or hand leaves > 250 ms — all funnel through the same DRAW_PAUSED debounce.

**Smoothing — One-Euro filter** (drawing has two regimes: slow precise curves where jitter
dominates, fast flicks where lag dominates):
- Params at fs ≈ 30 Hz, normalized coords: `minCutoff = 1.2`, `beta = 3.0`, `dCutoff = 1.0` (tune beta 1–5).
- Two instances: **cursor** (index tip) and **grab point** (thumb/index midpoint). Reset on
  NO_HAND→IDLE and on GRABBING entry.
- The 60 Hz rAF lerps only the cursor **sprite**: `pos += (target − pos) * 0.5` — cosmetic; stroke geometry stays 30 Hz.
- **Fallback** if One-Euro is cut for time: adaptive EMA `alpha = lerp(0.18, 0.7, clamp(speedPx/40,0,1))` — works but visibly worse at both extremes.

---

## 9. Data model & rendering

**Stroke:** `{ pts: [x0,y0,x1,y1,…] CSS px; color; width (2–16, default 5); off:{x,y} drag offset
(drags mutate ONLY off, never pts); bbox of raw pts; len: path length }`. Points appended from the
smoothed 30 Hz cursor only when moved ≥ 3 px (a still finger adds nothing). Caps: **MAX_STROKES=200**,
**MAX_PTS=2000/stroke**.

**Two stacked canvases** (`position:fixed; inset:0; z-index:2; pointer-events:none`):
- **`#draw-static`** — finished strokes; re-rasterized **only on events** (finalize, grab-start, drop, undo, clear, resize). Worst case ~5–10 ms once, not per frame.
- **`#draw-live`** — cleared/repainted **every rAF**: the in-progress stroke, the grabbed stroke (translated by live `off`), the cursor reticle. Per-frame cost ≈ 1 stroke + cursor regardless of total count → glow stays affordable.

**Glow = 3-pass neon stroking, NO `shadowBlur` in the per-frame path** (shadowBlur is CPU-rasterized
and blows the budget): pass1 `width×3 @ 0.15`, pass2 `width×1.6 @ 0.35`, pass3 `width×1 @ 1.0`
lightened ~35% toward white; `round` caps/joins; `globalCompositeOperation='lighter'` on the halo
passes (blooms over the dimmed video). Geometry via **quadratic-midpoint smoothing**
(`quadraticCurveTo` between successive midpoints) — 30 Hz polylines look continuous with zero data growth.

**Hit-testing (grab):** `P` = One-Euro midpoint of mapped thumbTip+indexTip. Iterate strokes
**last→first** (topmost wins): (1) bbox prefilter inflated by `R = clamp(24·min(W,H)/1080, 16, 32) +
width/2`; (2) exact min point-to-segment distance in stroke-local coords (`P − off`); hit iff
`minDistSq ≤ R²`. Worst case 200×100 segments < 0.5 ms → run **every frame** for hover; grab
eligibility evaluated only at **pinch onset**.

**Drag:** store `P0,off0` at grab; each pinched frame `off = off0 + (P − P0)`. Grabbed stroke moves to
the live layer (one static redraw); composites back on drop. Hand-lost 8 frames mid-drag → drop in place.

---

## 10. UI

- **Fullscreen mirrored camera:** the existing `<video>` is CSS-fullscreened (`position:fixed; inset:0; z1`), `filter: brightness(0.78) saturate(0.9)` so neon strokes pop. No ambient wash on top of it.
- **Cursor reticle states** (on `#draw-live`): idle = faint ring @ 35% accent · **arming** (POINT_PENDING) = ring **filling** over the 4-frame window (this is the "cursor fixes" affordance) · drawing = filled dot in stroke color + glow · hover-grabbable = open **pincer** + the hovered stroke brightens (you know a pinch will connect *before* committing) · grabbing = closed pincer · fist-undo = charging arc.
- **Controls deck** (glass panel, same look as the 3D app): 5 stroke-color swatches, width slider (2–16), **Undo** + **Clear** buttons. Accent theme color: **amber `#ff9e3d`**.
- **Destructive actions off gestures:** Clear = button only; **fist-hold 600 ms = Undo last stroke** (recoverable, hard to trigger by accident, charging feedback, re-arm needs fist release). *(Fist-as-eraser rejected: every pinch transits fist-adjacent shapes.)*
- **HUD:** `"✏️ Air Draw — drawing · 12 strokes"` / `"🤏 Moving stroke #3"` / `"Hold fist to undo"` / idle `"Point with your index finger to draw · pinch a stroke to move it"`; readout `"STK 12 · PTS 1.2k"`. A gesture-guide strip: **Point = draw · Pinch = grab & move · Fist-hold = undo**.

---

## 11. Phase-by-phase build plan

> Standalone numbering. Each phase ends in something runnable/testable.

### Phase 0 — Project scaffold
- **Tasks:** `air-draw/` folder; `index.html` with the CDN script tags (MediaPipe Hands + camera_utils), fonts, CSS tokens; empty `draw.js`; `README.md` (`python -m http.server 8000` → `http://localhost:8000`).
- **Accept:** page loads, no console errors, fonts applied.

### Phase 1 — Camera + MediaPipe + fullscreen feed
- **Tasks:** Copy the `getUserMedia` + `Hands`/`Camera` bootstrap (with error paths) from `letsgo.html`. Fullscreen mirrored `<video>` (dimmed). Loading overlay. `onResults` logs landmark count.
- **Accept:** fullscreen mirrored camera visible; allowing the camera shows live video; hand presence logged at ~30 fps; camera-denied path shows a friendly message.

### Phase 2 — Coordinate mapping + stabilized cursor
- **Tasks:** Build the `GestureFrame` (port pose primitives). Implement the cached affine mapper (§7) recomputed on resize + `loadedmetadata`. One-Euro filter class + 2 instances. `DrawMode.render()` draws the idle cursor ring on `#draw-live` with the 0.5 sprite lerp; DPR-correct canvas sizing.
- **Accept:** the cursor sits **visually under the fingertip** across the whole screen — center, all four corners, the cover-cropped band — verified at 16:9, portrait, and after live resizes. A still hand → stationary cursor (≤ ~2 px wobble); a fast flick tracks with no lag streak; re-entry shows no jump-streak.

### Phase 3 — Drawing FSM (point → stroke → finalize)
- **Tasks:** POINT predicate + NO_HAND/IDLE/POINT_PENDING/DRAWING/DRAW_PAUSED with the exact debounce numbers (§8). Stroke commit with 3 px gate; finalize with 2-pt trim + discard rules; MAX caps. Render live stroke (quadratic smoothing + 3-pass neon) on `#draw-live`; rasterize finished strokes to `#draw-static`; re-rasterize on resize. Arming/drawing cursor states + HUD.
- **Accept:** point → cursor fixes (~130 ms ring-fill) → smooth glowing stroke starting where the pose confirmed (no unfurl arc). Retract finger (any route) → clean finish, no tail flick. Waving an open hand / fists / pinching empty air → **zero strokes**. 1–2-frame tracking flickers don't split a stroke. Strokes survive resize. 50+ strokes at 60 fps.

### Phase 4 — Pinch grab & drag
- **Tasks:** PINCH predicate (0.35/0.55 hysteresis + `!isFist`), PINCH_PENDING (3-frame, target locked at onset), GRABBING. Hit-testing (bbox prefilter + point-to-segment, topmost tie-break) run every frame for hover. Hover feedback (highlight + open-pincer). Drag `off = off0 + (P − P0)`; grabbed stroke on live layer, composite on drop; 8-frame hand-lost drop; 250 ms post-release cooldown blocking POINT_PENDING. Draw→immediately-drag flow from DRAW_PAUSED.
- **Accept:** hovering a near-closed hand over a stroke shows glow + pincer **before** pinching; pinching on it grabs (~100 ms); stroke follows smoothly, **no drift over a 30 s drag**; release drops in place and paints **no release-flick stroke**. Pinching empty space / sweeping a closed pinch grabs nothing; overlaps resolve topmost. Drawing works immediately after a drop.

### Phase 5 — Controls, fist-undo, polish
- **Tasks:** Controls deck (5 swatches, width slider, Undo/Clear). Fist-hold 600 ms undo with charging arc + release re-arm. Gesture-guide strip. Final HUD strings. Mid-session cleanliness (no dangling active stroke). Reduced-motion respect.
- **Accept:** controls work by mouse and coexist with gestures; fist-hold undoes exactly one stroke per fist with visible charge; clear wipes; color/width affect new strokes; resize/DPR-change handled; no-hand path clean; loading overlay fades on first `onResults`.

---

## 12. Risks & mitigations (carry-over)

1. **Coordinate mapping** is the top correctness risk — apply both the `(mirror)` and cover-crop offsets in JS; guard `videoWidth/Height` (`|| 640/480`) and recompute on `loadedmetadata` + resize, or the cursor floats off the fingertip.
2. **Don't reuse a loose pinch threshold** for grab — use the tight 0.35/0.55 hysteresis or every relaxed hand steals strokes.
3. `indexCurled` flips true during a real pinch — **don't** require index-extended for PINCH; **do** keep the `gap>0.70` guard on POINT so pinch attempts don't start a stroke first.
4. Keep the **`!isFist` guard** on every pinch gate (fist makes the gap read tiny).
5. **Run the FSM at 30 Hz (onResults), not in the 60 Hz rAF** — else every debounce window halves.
6. **8-frame (~250 ms) hand-lost grace** — MediaPipe drops the hand 1–3 frames routinely; without grace, strokes fragment and grabs drop mid-drag. The **5-frame finalize-with-resume** keeps one intended stroke from splitting.
7. **Release-flick cooldown (250 ms)** after a drop is load-bearing, not polish.
8. **Reset One-Euro filters** to the raw sample on every hand (re)acquisition, or you get a lag-streak from stale state.
9. **One camera/stream only** — CSS-fullscreen the existing `<video>`; never a 2nd `getUserMedia`, `srcObject` clone, reparent, or per-frame `drawImage`.
10. **No `shadowBlur` in the per-frame path** — use the 3-pass glow; `shadowBlur` allowed only on event-rate static redraws. Enforce MAX_STROKES/MAX_PTS.
11. **Canvas resize clears the backing store** — re-rasterize `#draw-static` in the resize handler or finished strokes vanish; use `setTransform(dpr…)` or strokes are soft on retina. (v1 tradeoff: CSS-px strokes stay anchored top-left on resize rather than rescaling.)
12. `640×480` upscaled ~3× fullscreen is **visibly soft** — accepted as a "mirror" aesthetic in v1; raising capture resolution increases MediaPipe latency.

---

## 13. v2 ideas (explicitly out of scope for v1)

- Shape recognition / snap-to-shape; export PNG/SVG.
- Two-hand mode (needs `maxNumHands: 2` — a different Hands config).
- Normalized-by-height stroke storage so drawings **rescale** on resize.
- Shared `gesture-core.js` so this app and `letsgo.html` use one camera + model.
- Higher capture resolution as a single tuning knob.

---

## 14. Definition of done (v1)

Open the app over `http://`, allow the camera, and on a full-screen mirrored feed: **point to draw**
smooth glowing strokes with no accidental marks, **retract** to finish cleanly, **pinch a stroke to
grab and move** it with no drift and no release-flick, plus color/width/undo/clear — all reliably,
with a cursor that sits under your fingertip everywhere on screen.
