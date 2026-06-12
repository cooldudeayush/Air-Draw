/* =============================================================================
   Air Draw — the whole app brain.

   Architecture (plan §5):
     webcam <video> ─┬─→ CSS-fullscreen mirrored background (z1, dimmed)
                     └─→ MediaPipe Hands ─→ onResults(21 landmarks, ~30 Hz)
                                                │  build GestureFrame
                                                │  DrawMode.onFrame(frame)  ← FSM @ 30 Hz
                                                │  mutates activeStroke / strokes[] / grab
        requestAnimationFrame(60 Hz) ─→ DrawMode.render():  RENDER-ONLY
             #draw-static : finished strokes (repainted ONLY on events)
             #draw-live   : in-progress stroke + grabbed stroke + cursor reticle (every frame)

   TWO-CLOCK RULE (load-bearing): every FSM transition and stroke-point commit happens
   ONLY inside onResults (~30 Hz). The 60 Hz rAF is render-only (cursor sprite lerp + live
   repaint) and never mutates FSM state — running debounce counters in the rAF would silently
   halve every debounce window and reintroduce accidental strokes.
   ============================================================================= */
'use strict';

/* =============================================================================
   §A. One-Euro filter (plan §8 "Smoothing")
   Adaptive low-pass: low cutoff (heavy smoothing) when slow, high cutoff (low lag)
   when fast. Operates in NORMALIZED video coords, BEFORE the affine screen mapping.
   ============================================================================= */
class LowPass {
  constructor() { this.y = null; this.s = null; }
  reset() { this.y = null; this.s = null; }
  filter(value, alpha) {
    this.s = (this.y === null) ? value : alpha * value + (1 - alpha) * this.s;
    this.y = value;
    return this.s;
  }
  hasLast() { return this.y !== null; }
  last() { return this.s; }
}

class OneEuro {
  // Params at fs ≈ 30 Hz, normalized coords (plan §8).
  constructor(minCutoff = 1.2, beta = 3.0, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;          // last raw sample (per axis)
    this.tPrev = null;          // last timestamp (ms)
    this.dx = [new LowPass(), new LowPass()];
    this.xf = [new LowPass(), new LowPass()];
  }
  _alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  // Re-seed to a raw sample so re-acquisition produces no lag-streak (plan risk #8).
  reset(x, y, ts) {
    this.xf[0].reset(); this.xf[1].reset();
    this.dx[0].reset(); this.dx[1].reset();
    this.xPrev = (x !== undefined) ? [x, y] : null;
    this.tPrev = (ts !== undefined) ? ts : null;
  }
  filter(x, y, ts) {
    const v = [x, y];
    if (this.tPrev === null || this.xPrev === null) {
      this.tPrev = ts; this.xPrev = v;
      this.xf[0].filter(x, 1); this.xf[1].filter(y, 1);
      return { x, y };
    }
    let dt = (ts - this.tPrev) / 1000;
    if (!(dt > 0)) dt = 1 / 30;                 // guard NaN / non-monotonic / zero
    this.tPrev = ts;

    const out = [0, 0];
    for (let i = 0; i < 2; i++) {
      const rawDeriv = (v[i] - this.xPrev[i]) / dt;
      const edx = this.dx[i].filter(rawDeriv, this._alpha(this.dCutoff, dt));
      const cutoff = this.minCutoff + this.beta * Math.abs(edx);
      out[i] = this.xf[i].filter(v[i], this._alpha(cutoff, dt));
    }
    this.xPrev = v;
    return { x: out[0], y: out[1] };
  }
}

/* =============================================================================
   §B. Coordinate mapper (plan §7 — the #1 correctness risk)
   Landmarks are normalized to the UNMIRRORED video frame; the display is CSS-mirrored
   (scaleX(-1)) AND object-fit:cover-cropped to the window. Both transforms inverted in JS
   (never by flipping the canvas — that mirrors the cursor/reticle glyphs too).
   ============================================================================= */
const Mapper = {
  W: 1, H: 1,                 // CSS px window size
  vw: 640, vh: 480,           // live video pixel size
  B: 1, E: 1, ix: 0, iy: 0,   // cached: displayed video w/h, and crop offsets
  recompute(video) {
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    // videoWidth/Height are 0 until loadedmetadata; device may ignore 640×480 → fall back.
    this.vw = (video && video.videoWidth)  || 640;
    this.vh = (video && video.videoHeight) || 480;
    const s = Math.max(this.W / this.vw, this.H / this.vh); // object-fit: cover scale
    this.B = this.vw * s;     // displayed video width
    this.E = this.vh * s;     // displayed video height
    this.ix = (this.B + this.W) / 2;
    this.iy = (this.H - this.E) / 2;
  },
  // Normalized {x,y} (unmirrored video space) → screen CSS px. 2 mul + 2 add each.
  map(x, y) {
    return { x: this.ix - this.B * x, y: this.iy + this.E * y }; // ix term folds in scaleX(-1)
  }
};

/* =============================================================================
   §C. Pose primitives — COPIED VERBATIM from letsgo.html (plan §2 "reuse by copy")
   Builds the GestureFrame contract (plan §6) from 21 landmarks.
   ============================================================================= */
const PALM_SIZE_EPS = 1e-4;

function buildGestureFrame(hand1, ts) {
  const wrist = hand1[0];
  const thumbTip = hand1[4];
  const thumbIP = hand1[3];
  const indexPip = hand1[6];
  const indexTip = hand1[8];
  const middlePip = hand1[10];
  const middleTip = hand1[12];
  const ringPip = hand1[14];
  const middleBase = hand1[9];
  const ringTip = hand1[16];
  const pinkyPip = hand1[18];
  const pinkyTip = hand1[20];

  const palmSize = Math.hypot(wrist.x - middleBase.x, wrist.y - middleBase.y) || 0.08;
  const palmCenterX = (wrist.x + middleBase.x) * 0.5;
  const palmCenterY = (wrist.y + middleBase.y) * 0.5;

  const fingertipSpread =
    (
      Math.hypot(thumbTip.x - palmCenterX, thumbTip.y - palmCenterY) +
      Math.hypot(indexTip.x - palmCenterX, indexTip.y - palmCenterY) +
      Math.hypot(middleTip.x - palmCenterX, middleTip.y - palmCenterY) +
      Math.hypot(ringTip.x - palmCenterX, ringTip.y - palmCenterY) +
      Math.hypot(pinkyTip.x - palmCenterX, pinkyTip.y - palmCenterY)
    ) / 5;
  const openness = fingertipSpread / palmSize;

  const thumbCurled =
    Math.hypot(thumbTip.x - palmCenterX, thumbTip.y - palmCenterY) <
    Math.hypot(thumbIP.x - palmCenterX, thumbIP.y - palmCenterY) * 1.1;
  // Per-finger curl multipliers 1.08/1.08/1.08 (index/middle/ring), 1.12 (pinky) — hand-tuned.
  const indexCurled  = Math.hypot(indexTip.x - wrist.x, indexTip.y - wrist.y)   < Math.hypot(indexPip.x - wrist.x, indexPip.y - wrist.y)   * 1.08;
  const middleCurled = Math.hypot(middleTip.x - wrist.x, middleTip.y - wrist.y) < Math.hypot(middlePip.x - wrist.x, middlePip.y - wrist.y) * 1.08;
  const ringCurled   = Math.hypot(ringTip.x - wrist.x, ringTip.y - wrist.y)     < Math.hypot(ringPip.x - wrist.x, ringPip.y - wrist.y)     * 1.08;
  const pinkyCurled  = Math.hypot(pinkyTip.x - wrist.x, pinkyTip.y - wrist.y)   < Math.hypot(pinkyPip.x - wrist.x, pinkyPip.y - wrist.y)   * 1.12;
  const curledCount = [indexCurled, middleCurled, ringCurled, pinkyCurled].filter(Boolean).length;
  const isFist = openness < 1.72 && thumbCurled && curledCount >= 3;

  const handCenterX = (wrist.x + middleBase.x + hand1[5].x + hand1[17].x) * 0.25;
  const handCenterY = (wrist.y + middleBase.y + hand1[5].y + hand1[17].y) * 0.25;

  const safePalm = Math.max(palmSize, PALM_SIZE_EPS);
  const pinchGap = Math.hypot(thumbTip.x - indexTip.x, thumbTip.y - indexTip.y);
  const pinchGapRatio = pinchGap / safePalm;

  return {
    present: true,
    indexTip: { x: indexTip.x, y: indexTip.y },
    thumbTip: { x: thumbTip.x, y: thumbTip.y },
    indexCurled, middleCurled, ringCurled, pinkyCurled,
    isFist,
    pinchGapRatio,
    palmSize, handCenterX, handCenterY,
    ts
  };
}

/* =============================================================================
   §D. DrawMode — the FSM + data model + rendering (plan §8, §9)
   ============================================================================= */
const DrawMode = (() => {
  // ---- tuning constants ----
  const MAX_STROKES = 200;
  const MAX_PTS = 2000;             // per stroke (x,y pairs → 4000 numbers)
  const MIN_MOVE_PX = 3;            // commit a point only if moved ≥ this from last
  const FINALIZE_MIN_PTS = 4;       // (x,y) pairs
  const FINALIZE_MIN_LEN = 20;      // CSS px arc length
  const FINALIZE_TRIM = 2;          // trim trailing points (curl onset leads boolean flip)

  // debounce windows (in 30 Hz frames) — exact numbers from plan §8
  const COOLDOWN_FIRST_MS = 150;    // after NO_HAND→IDLE
  const COOLDOWN_DROP_MS = 250;     // after a grab DROP (release-flick guard)
  const HANDLOST_GRACE = 8;         // ~250 ms: frames of no-hand before NO_HAND
  const POINT_PENDING_FRAMES = 4;   // ~130 ms point hold → DRAWING
  const DRAW_RESUME_FRAMES = 5;     // <5 paused frames (~165 ms) bridges as same stroke
  const PINCH_PENDING_FRAMES = 3;   // ~100 ms pinch hold → GRABBING
  const GRAB_RELEASE_FRAMES = 3;    // gap>0.55 for N frames → drop
  const FIST_UNDO_FRAMES = 18;      // ~600 ms fist hold → undo

  // thresholds (plan §8 "Pose predicates")
  const POINT_GAP = 0.70;           // POINT requires gap > this (pinch/point disambiguator)
  const DRAW_PAUSE_GAP = 0.60;      // drawing pauses at/below this gap
  const PINCH_ENGAGE = 0.35;        // pinch engages below
  const PINCH_RELEASE = 0.55;       // pinch releases above (hysteresis)

  // ---- state ----
  const S = {
    NO_HAND: 'NO_HAND', IDLE: 'IDLE', POINT_PENDING: 'POINT_PENDING',
    DRAWING: 'DRAWING', DRAW_PAUSED: 'DRAW_PAUSED',
    PINCH_PENDING: 'PINCH_PENDING', GRABBING: 'GRABBING'
  };
  let state = S.NO_HAND;

  const strokes = [];               // finished strokes
  let activeStroke = null;          // in-progress stroke (DRAWING / DRAW_PAUSED)

  // current brush
  let curColor = '#ff9e3d';
  let curWidth = 5;

  // smoothing
  const cursorEuro = new OneEuro();      // index tip
  const grabEuro = new OneEuro();        // thumb/index midpoint

  // mapped + sprite-lerped cursor (CSS px). target set @30 Hz, sprite lerped @60 Hz.
  const cursor = { tx: null, ty: null, sx: null, sy: null, visible: false };

  // counters
  let pendCnt = 0;        // POINT_PENDING / PINCH_PENDING hold counter
  let exitCnt = 0;        // DRAW_PAUSED frames
  let releaseCnt = 0;     // GRABBING release frames
  let fistCnt = 0;        // fist-hold-undo charge
  let fistArmed = true;   // must break fist to re-arm undo
  let lostCnt = 0;        // consecutive no-hand frames
  let cooldownUntil = 0;  // blocks POINT_PENDING until this ts

  // grab bookkeeping
  let grabStroke = null;  // stroke being dragged
  let grabCandidate = null; // stroke locked at pinch onset (PINCH_PENDING)
  let P0 = null, off0 = null;
  let hoverStroke = null; // IDLE hover highlight (also drives the open-pincer cursor)

  // ring-fill progress for the arming reticle (0..1), and fist charge (0..1)
  let armProgress = 0;
  let fistProgress = 0;

  let staticDirty = true; // request a static-layer re-raster on next render

  // canvases / contexts (set in init)
  let cStatic, ctxStatic, cLive, ctxLive, dpr = 1;

  // ---- helpers ----
  function setColor(c) { curColor = c; }
  function setWidth(w) { curWidth = w; }

  function emptyStroke() {
    return {
      pts: [],                      // [x0,y0,x1,y1,…] CSS px
      color: curColor, width: curWidth,
      off: { x: 0, y: 0 },          // drag offset (drags mutate ONLY off, never pts)
      bbox: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
      len: 0
    };
  }

  function pushPoint(stroke, x, y) {
    const n = stroke.pts.length;
    if (n >= 2) {
      const lx = stroke.pts[n - 2], ly = stroke.pts[n - 1];
      const d = Math.hypot(x - lx, y - ly);
      if (d < MIN_MOVE_PX) return false;     // a still finger adds nothing
      stroke.len += d;
    }
    if (n / 2 >= MAX_PTS) return false;
    stroke.pts.push(x, y);
    if (x < stroke.bbox.minX) stroke.bbox.minX = x;
    if (y < stroke.bbox.minY) stroke.bbox.minY = y;
    if (x > stroke.bbox.maxX) stroke.bbox.maxX = x;
    if (y > stroke.bbox.maxY) stroke.bbox.maxY = y;
    return true;
  }

  function recomputeStroke(stroke) {
    // recompute bbox + len after trimming
    stroke.bbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    stroke.len = 0;
    const p = stroke.pts;
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i], y = p[i + 1];
      if (x < stroke.bbox.minX) stroke.bbox.minX = x;
      if (y < stroke.bbox.minY) stroke.bbox.minY = y;
      if (x > stroke.bbox.maxX) stroke.bbox.maxX = x;
      if (y > stroke.bbox.maxY) stroke.bbox.maxY = y;
      if (i >= 2) stroke.len += Math.hypot(x - p[i - 2], y - p[i - 1]);
    }
  }

  function finalizeActive() {
    if (!activeStroke) return;
    const s = activeStroke;
    activeStroke = null;
    // trim trailing points (curl onset leads the boolean flip by 1–2 frames)
    if (s.pts.length / 2 > FINALIZE_TRIM) {
      s.pts.length -= FINALIZE_TRIM * 2;
      recomputeStroke(s);
    }
    // discard accidental dots
    if (s.pts.length / 2 < FINALIZE_MIN_PTS || s.len < FINALIZE_MIN_LEN) return;
    strokes.push(s);
    if (strokes.length > MAX_STROKES) strokes.shift();
    staticDirty = true;
  }

  function undoLast() {
    if (grabStroke || activeStroke) return;       // don't undo mid-action
    if (strokes.length) { strokes.pop(); staticDirty = true; }
  }
  function clearAll() {
    strokes.length = 0; activeStroke = null; grabStroke = null; grabCandidate = null;
    staticDirty = true;
  }

  // ---- hit-testing (plan §9) ----
  function hitRadius() {
    return clamp(24 * Math.min(Mapper.W, Mapper.H) / 1080, 16, 32);
  }
  // P in CSS px → topmost stroke whose path passes within R (incl. width/2). last→first.
  function pickStroke(px, py) {
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      const R = hitRadius() + s.width / 2;
      const R2 = R * R;
      // bbox prefilter (inflated by R), in stroke-local coords (P − off)
      const lx = px - s.off.x, ly = py - s.off.y;
      if (lx < s.bbox.minX - R || lx > s.bbox.maxX + R ||
          ly < s.bbox.minY - R || ly > s.bbox.maxY + R) continue;
      // exact min point-to-segment distance
      const p = s.pts;
      if (p.length < 4) {
        if (p.length === 2 && distSq(lx, ly, p[0], p[1]) <= R2) return s;
        continue;
      }
      for (let j = 0; j < p.length - 2; j += 2) {
        if (segDistSq(lx, ly, p[j], p[j + 1], p[j + 2], p[j + 3]) <= R2) return s;
      }
    }
    return null;
  }

  // ============================================================
  // The FSM. Runs ONCE per onResults frame (~30 Hz). NEVER from rAF.
  // ============================================================
  function onFrame(f) {
    const ts = f ? f.ts : performance.now();

    // -------- hand absent --------
    if (!f || !f.present) {
      hoverStroke = null;
      armProgress = 0; fistProgress = 0; fistCnt = 0; fistArmed = false;
      lostCnt++;
      if (lostCnt >= HANDLOST_GRACE) {
        // grace exceeded → resolve open actions, go NO_HAND
        if (state === S.DRAWING || state === S.DRAW_PAUSED) finalizeActive();
        if (state === S.GRABBING || state === S.PINCH_PENDING) endGrab(false);
        cursor.visible = false;
        state = S.NO_HAND;
      }
      // else: keep state during the grace window (cursor stays where it was)
      return;
    }

    lostCnt = 0;

    // pose predicates (plan §8)
    const point = (!f.indexCurled && f.middleCurled && f.ringCurled && f.pinchGapRatio > POINT_GAP);
    const pinchEngaged = (f.pinchGapRatio < (state === S.GRABBING ? PINCH_RELEASE : PINCH_ENGAGE) && !f.isFist);

    // smoothed cursor (index tip) + grab point (thumb/index midpoint), normalized → mapped
    const ci = cursorEuro.filter(f.indexTip.x, f.indexTip.y, ts);
    const cm = grabEuro.filter((f.thumbTip.x + f.indexTip.x) / 2, (f.thumbTip.y + f.indexTip.y) / 2, ts);
    const cursorPt = Mapper.map(ci.x, ci.y);
    const grabPt = Mapper.map(cm.x, cm.y);
    cursor.tx = cursorPt.x; cursor.ty = cursorPt.y; cursor.visible = true;

    // -------- fist-hold undo (available whenever a hand is present & not drawing/grabbing) --------
    handleFistUndo(f);

    // -------- main state switch --------
    switch (state) {
      case S.NO_HAND: {
        // first hand frame → IDLE; reset both filters to raw sample; cooldown.
        cursorEuro.reset(f.indexTip.x, f.indexTip.y, ts);
        grabEuro.reset((f.thumbTip.x + f.indexTip.x) / 2, (f.thumbTip.y + f.indexTip.y) / 2, ts);
        // re-seed mapped cursor so the sprite doesn't lerp from a stale far-away point
        const seed = Mapper.map(f.indexTip.x, f.indexTip.y);
        cursor.tx = cursor.sx = seed.x; cursor.ty = cursor.sy = seed.y;
        cooldownUntil = ts + COOLDOWN_FIRST_MS;
        state = S.IDLE;
        break;
      }

      case S.IDLE: {
        hoverStroke = pickStroke(grabPt.x, grabPt.y);
        if (pinchEngaged && hoverStroke) {
          grabCandidate = hoverStroke;
          pendCnt = 1; state = S.PINCH_PENDING;
        } else if (point && ts >= cooldownUntil) {
          pendCnt = 1; armProgress = 0; state = S.POINT_PENDING;
        }
        break;
      }

      case S.POINT_PENDING: {
        // cursor "fixes" here; ring fills over the window; nothing buffered.
        if (point) {
          pendCnt++;
          armProgress = clamp(pendCnt / POINT_PENDING_FRAMES, 0, 1);
          if (pendCnt >= POINT_PENDING_FRAMES) {
            // stroke begins at the CURRENT filtered point only (discards unfurl lead-in)
            activeStroke = emptyStroke();
            pushPoint(activeStroke, cursorPt.x, cursorPt.y);
            armProgress = 0;
            state = S.DRAWING;
          }
        } else {
          armProgress = 0; state = S.IDLE;
        }
        break;
      }

      case S.DRAWING: {
        if (!point || f.pinchGapRatio <= DRAW_PAUSE_GAP) {
          // committing stops THIS frame (the tail fix) → pause immediately
          exitCnt = 1; state = S.DRAW_PAUSED;
          // if the exit was a pinch closure, evaluate a grab THIS frame too
          if (pinchEngaged) {
            const cand = pickStroke(grabPt.x, grabPt.y);
            if (cand) { finalizeActive(); grabCandidate = cand; pendCnt = 1; state = S.PINCH_PENDING; }
          }
        } else {
          if (activeStroke) pushPoint(activeStroke, cursorPt.x, cursorPt.y);
        }
        break;
      }

      case S.DRAW_PAUSED: {
        if (point && f.pinchGapRatio > POINT_GAP && exitCnt < DRAW_RESUME_FRAMES) {
          // POINT returns within the bridge window → same stroke, resume
          state = S.DRAWING;
          if (activeStroke) pushPoint(activeStroke, cursorPt.x, cursorPt.y);
        } else {
          exitCnt++;
          // draw-then-immediately-drag: a pinch closure during pause → grab
          if (pinchEngaged) {
            const cand = pickStroke(grabPt.x, grabPt.y);
            if (cand) { finalizeActive(); grabCandidate = cand; pendCnt = 1; state = S.PINCH_PENDING; break; }
          }
          if (exitCnt >= DRAW_RESUME_FRAMES) { finalizeActive(); state = S.IDLE; }
        }
        break;
      }

      case S.PINCH_PENDING: {
        // candidate locked at onset (no drive-by grabs)
        if (pinchEngaged) {
          pendCnt++;
          // still in hitRadius?
          const stillOn = grabCandidate && pickStrokeIs(grabPt.x, grabPt.y, grabCandidate);
          if (pendCnt >= PINCH_PENDING_FRAMES && stillOn) {
            grabStroke = grabCandidate;
            P0 = { x: grabPt.x, y: grabPt.y };
            off0 = { x: grabStroke.off.x, y: grabStroke.off.y };
            grabEuro.reset(cm.x, cm.y, ts);   // reset grab filter on GRABBING entry
            releaseCnt = 0;
            staticDirty = true;               // grabbed stroke moves to live layer
            state = S.GRABBING;
          }
        } else {
          grabCandidate = null; state = S.IDLE;
        }
        break;
      }

      case S.GRABBING: {
        if (f.pinchGapRatio > PINCH_RELEASE) {
          releaseCnt++;
          if (releaseCnt >= GRAB_RELEASE_FRAMES) {
            endGrab(true);                     // drop in place
            cooldownUntil = ts + COOLDOWN_DROP_MS; // release-flick guard (load-bearing)
            state = S.IDLE;
          }
        } else {
          releaseCnt = 0;
          // absolute-from-grab-start offset → no drift
          if (grabStroke) {
            grabStroke.off.x = off0.x + (grabPt.x - P0.x);
            grabStroke.off.y = off0.y + (grabPt.y - P0.y);
          }
        }
        break;
      }
    }
  }

  // fist-hold undo charging; re-arm requires a fist break. Suppressed while drawing/grabbing.
  function handleFistUndo(f) {
    const busy = (state === S.DRAWING || state === S.GRABBING ||
                  state === S.PINCH_PENDING || state === S.POINT_PENDING || activeStroke);
    if (f.isFist && !busy) {
      if (fistArmed) {
        fistCnt++;
        fistProgress = clamp(fistCnt / FIST_UNDO_FRAMES, 0, 1);
        if (fistCnt >= FIST_UNDO_FRAMES) {
          undoLast();
          fistArmed = false; fistCnt = 0; fistProgress = 0; // re-arm needs fist break
        }
      }
    } else {
      if (!f.isFist) fistArmed = true;       // fist broke → re-armed
      fistCnt = 0; fistProgress = 0;
    }
  }

  function endGrab(composite) {
    if (grabStroke) staticDirty = true;       // composite back onto static on drop
    grabStroke = null; grabCandidate = null; P0 = null; off0 = null; releaseCnt = 0;
  }

  function onHandLost() { onFrame(null); }

  // ============================================================
  // RENDERING (rAF, 60 Hz) — render-only, mutates NO FSM state.
  // ============================================================
  function render() {
    // cursor sprite lerp (cosmetic; stroke geometry stays 30 Hz)
    if (cursor.visible && cursor.tx !== null) {
      if (cursor.sx === null) { cursor.sx = cursor.tx; cursor.sy = cursor.ty; }
      cursor.sx += (cursor.tx - cursor.sx) * 0.5;
      cursor.sy += (cursor.ty - cursor.sy) * 0.5;
    }

    if (staticDirty) { rasterStatic(); staticDirty = false; }

    // live layer: clear + repaint in-progress stroke + grabbed stroke + cursor reticle
    ctxLive.clearRect(0, 0, Mapper.W, Mapper.H);

    if (activeStroke) drawNeonStroke(ctxLive, activeStroke, true);
    if (grabStroke) drawNeonStroke(ctxLive, grabStroke, true);

    drawCursor();
  }

  function rasterStatic() {
    ctxStatic.clearRect(0, 0, Mapper.W, Mapper.H);
    for (let i = 0; i < strokes.length; i++) {
      if (strokes[i] === grabStroke) continue;   // grabbed one lives on the live layer
      drawNeonStroke(ctxStatic, strokes[i], false);
    }
  }

  /* 3-pass neon stroking (plan §9). NO shadowBlur in the per-frame path.
     pass1 width×3 @0.15, pass2 width×1.6 @0.35, pass3 width×1 @1.0 (lightened ~35% → white).
     Halo passes composite with 'lighter'. Geometry via quadratic-midpoint smoothing. */
  function drawNeonStroke(ctx, stroke, isLive) {
    const p = stroke.pts;
    if (p.length < 2) return;
    const ox = stroke.off.x, oy = stroke.off.y;
    const w = stroke.width;
    const passes = [
      { mul: 3.0, alpha: 0.15, comp: 'lighter', color: stroke.color },
      { mul: 1.6, alpha: 0.35, comp: 'lighter', color: stroke.color },
      { mul: 1.0, alpha: 1.0, comp: 'source-over', color: lighten(stroke.color, 0.35) }
    ];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const pass of passes) {
      ctx.globalCompositeOperation = pass.comp;
      ctx.globalAlpha = pass.alpha;
      ctx.strokeStyle = pass.color;
      ctx.lineWidth = Math.max(0.5, w * pass.mul);
      strokePath(ctx, p, ox, oy);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  // quadratic-midpoint smoothing: quadraticCurveTo between successive midpoints.
  function strokePath(ctx, p, ox, oy) {
    ctx.beginPath();
    if (p.length === 2) {
      // single point → tiny dot
      ctx.moveTo(p[0] + ox, p[1] + oy);
      ctx.lineTo(p[0] + ox + 0.01, p[1] + oy);
      ctx.stroke();
      return;
    }
    ctx.moveTo(p[0] + ox, p[1] + oy);
    let i;
    for (i = 2; i < p.length - 2; i += 2) {
      const mx = (p[i] + p[i + 2]) / 2;
      const my = (p[i + 1] + p[i + 3]) / 2;
      ctx.quadraticCurveTo(p[i] + ox, p[i + 1] + oy, mx + ox, my + oy);
    }
    // last segment to the final point
    ctx.quadraticCurveTo(p[i] + ox, p[i + 1] + oy, p[p.length - 2] + ox, p[p.length - 1] + oy);
    ctx.stroke();
  }

  // ---- cursor reticle (plan §10) ----
  function drawCursor() {
    if (!cursor.visible || cursor.sx === null) return;
    const ctx = ctxLive;
    let x = cursor.sx, y = cursor.sy;
    // clamp ONLY the displayed cursor (stroke geometry stays unclamped)
    x = clamp(x, 0, Mapper.W); y = clamp(y, 0, Mapper.H);
    const accent = '#ff9e3d';

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';

    if (state === S.DRAWING) {
      // filled dot in stroke color + glow
      const r = Math.max(4, curWidth * 0.7);
      glowDot(ctx, x, y, r, curColor);
    } else if (state === S.POINT_PENDING) {
      // arming: ring FILLING over the window (the "cursor fixes" affordance)
      ringBase(ctx, x, y, 16, accent, 0.5);
      ctx.beginPath();
      ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.shadowBlur = 12; ctx.shadowColor = accent;
      ctx.arc(x, y, 16, -Math.PI / 2, -Math.PI / 2 + armProgress * Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    } else if (state === S.GRABBING) {
      pincer(ctx, x, y, accent, true);
    } else if (state === S.PINCH_PENDING || (state === S.IDLE && hoverStroke)) {
      pincer(ctx, x, y, accent, false);  // open pincer over a grabbable stroke
    } else {
      ringBase(ctx, x, y, 13, accent, 0.35);  // faint idle ring
    }

    // fist-undo charging arc (drawn at cursor, distinct color)
    if (fistProgress > 0) {
      ctx.beginPath();
      ctx.strokeStyle = '#ff5a4d'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.shadowBlur = 10; ctx.shadowColor = '#ff5a4d';
      ctx.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + fistProgress * Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.restore();
  }

  function ringBase(ctx, x, y, r, color, alpha) {
    ctx.beginPath();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function glowDot(ctx, x, y, r, color) {
    ctx.save();
    ctx.shadowBlur = 16; ctx.shadowColor = color;
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(x, y, Math.max(1.5, r * 0.4), 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // a stylized pincer: two arcs that close when grabbing
  function pincer(ctx, x, y, color, closed) {
    const gap = closed ? 4 : 11;
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.shadowBlur = 10; ctx.shadowColor = color;
    ctx.beginPath(); ctx.arc(x, y, 15, Math.PI * 0.15 + gap * 0.02, Math.PI * 0.85 - gap * 0.02); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 15, Math.PI * 1.15 + gap * 0.02, Math.PI * 1.85 - gap * 0.02); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = color; ctx.globalAlpha = closed ? 1 : 0.5;
    ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // ---- canvas sizing (DPR-correct) ----
  function resize() {
    Mapper.recompute(_video);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const c of [cStatic, cLive]) {
      c.width = Math.round(Mapper.W * dpr);
      c.height = Math.round(Mapper.H * dpr);
      c.style.width = Mapper.W + 'px';
      c.style.height = Mapper.H + 'px';
    }
    ctxStatic.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctxLive.setTransform(dpr, 0, 0, dpr, 0, 0);
    staticDirty = true;   // backing store cleared by resize → must re-raster
  }

  let _video = null;
  function init(opts) {
    _video = opts.video;
    cStatic = opts.staticCanvas; ctxStatic = cStatic.getContext('2d');
    cLive = opts.liveCanvas; ctxLive = cLive.getContext('2d');
    resize();
  }

  // ---- readouts for the HUD ----
  function status() {
    return { state, strokeCount: strokes.length, ptCount: totalPts(),
             grabbing: state === S.GRABBING, grabIndex: grabStroke ? strokes.indexOf(grabStroke) : -1,
             fistProgress };
  }
  function totalPts() {
    let n = activeStroke ? activeStroke.pts.length / 2 : 0;
    for (const s of strokes) n += s.pts.length / 2;
    return n;
  }

  return {
    init, onFrame, onHandLost, render, resize,
    setColor, setWidth, undoLast, clearAll, status, S
  };
})();

/* =============================================================================
   §E. small math utils
   ============================================================================= */
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function distSq(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }
function segDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return distSq(px, py, ax, ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / l2;
  t = clamp(t, 0, 1);
  return distSq(px, py, ax + t * dx, ay + t * dy);
}
// helper exposed for "still in hitRadius" check without an extra full pick
function pickStrokeIs(px, py, stroke) {
  const R = clamp(24 * Math.min(Mapper.W, Mapper.H) / 1080, 16, 32) + stroke.width / 2;
  const R2 = R * R;
  const lx = px - stroke.off.x, ly = py - stroke.off.y;
  if (lx < stroke.bbox.minX - R || lx > stroke.bbox.maxX + R ||
      ly < stroke.bbox.minY - R || ly > stroke.bbox.maxY + R) return false;
  const p = stroke.pts;
  if (p.length < 4) return p.length === 2 && distSq(lx, ly, p[0], p[1]) <= R2;
  for (let j = 0; j < p.length - 2; j += 2) {
    if (segDistSq(lx, ly, p[j], p[j + 1], p[j + 2], p[j + 3]) <= R2) return true;
  }
  return false;
}
function lighten(hex, amt) {
  const c = hexToRgb(hex);
  if (!c) return hex;
  return `rgb(${Math.round(lerp(c.r, 255, amt))},${Math.round(lerp(c.g, 255, amt))},${Math.round(lerp(c.b, 255, amt))})`;
}
function lerp(a, b, t) { return a + (b - a) * t; }
function hexToRgb(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return m ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) } : null;
}

/* =============================================================================
   §F. App bootstrap — camera + MediaPipe wiring (ported from letsgo.html with error paths)
   ============================================================================= */
(function bootstrap() {
  const video = document.getElementById('cam');
  const loading = document.getElementById('loading');
  const loadingText = document.getElementById('loading-text');
  const hudMsg = document.getElementById('hud-msg');
  const hudReadout = document.getElementById('hud-readout');

  DrawMode.init({
    video,
    staticCanvas: document.getElementById('draw-static'),
    liveCanvas: document.getElementById('draw-live')
  });

  // recompute the mapper/canvas on resize AND when the video reports its real size
  window.addEventListener('resize', () => DrawMode.resize());
  video.addEventListener('loadedmetadata', () => DrawMode.resize());

  // ---- render loop (60 Hz, render-only) ----
  function loop() { DrawMode.render(); updateHud(); requestAnimationFrame(loop); }
  requestAnimationFrame(loop);

  // ---- HUD text (read-only view of FSM status) ----
  function updateHud() {
    const st = DrawMode.status();
    hudReadout.textContent = `STK ${st.strokeCount} · PTS ${fmtK(st.ptCount)}`;
    let msg;
    if (st.fistProgress > 0) msg = 'Hold fist to undo…';
    else if (st.state === DrawMode.S.DRAWING) msg = `✏️ Air Draw — drawing · ${st.strokeCount} strokes`;
    else if (st.state === DrawMode.S.GRABBING) msg = `🤏 Moving stroke #${st.grabIndex + 1}`;
    else if (st.state === DrawMode.S.PINCH_PENDING) msg = '🤏 Grabbing…';
    else msg = 'Point with your index finger to draw · pinch a stroke to move it';
    hudMsg.textContent = msg;
  }
  function fmtK(n) { return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n); }

  // ---- guard: libraries loaded? ----
  if (!window.Hands || !window.Camera) {
    loadingText.textContent = 'Hand-tracking library failed to load — check your network and refresh.';
    return;
  }

  const hands = new Hands({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
  });
  hands.setOptions({
    maxNumHands: 1,
    modelComplexity: 1,
    minDetectionConfidence: 0.5,
    minTrackingConfidence: 0.5
  });

  let loadingGone = false;
  function dismissLoading() {
    if (loadingGone) return;
    loadingGone = true;
    loading.style.opacity = '0';
    setTimeout(() => loading.remove(), 500);
  }

  // onResults: build GestureFrame, drive the FSM. THIS is the 30 Hz clock.
  hands.onResults((results) => {
    dismissLoading();
    const has = results.multiHandLandmarks && results.multiHandLandmarks.length > 0;
    document.body.classList.toggle('hand-active', has);
    if (has) {
      const frame = buildGestureFrame(results.multiHandLandmarks[0], performance.now());
      DrawMode.onFrame(frame);
    } else {
      DrawMode.onHandLost();
    }
  });

  // Use MediaPipe's Camera helper to pump frames — same single <video> stream it samples.
  const cam = new Camera(video, {
    onFrame: async () => { await hands.send({ image: video }); },
    width: 640,
    height: 480
  });
  cam.start()
    .then(() => { hudMsg.textContent = 'Camera ready — raise your hand and point to draw'; })
    .catch((err) => {
      console.error(err);
      loadingText.textContent = 'Camera failed to start — allow camera access and open this page via http://localhost (not file://).';
    });

  // ============================================================
  // §G. UI wiring (controls deck) — mouse-driven, coexists with gestures
  // ============================================================
  // color swatches
  const palette = document.getElementById('palette');
  palette.addEventListener('click', (e) => {
    const btn = e.target.closest('.swatch');
    if (!btn) return;
    palette.querySelectorAll('.swatch').forEach(s => s.classList.remove('selected'));
    btn.classList.add('selected');
    DrawMode.setColor(btn.dataset.color);
  });

  // width slider
  const widthSlider = document.getElementById('width-slider');
  const widthVal = document.getElementById('width-val');
  const widthDot = document.getElementById('width-dot');
  function applyWidth() {
    const w = parseInt(widthSlider.value, 10);
    DrawMode.setWidth(w);
    widthVal.textContent = String(w);
    widthDot.style.width = w + 'px';
    widthDot.style.height = w + 'px';
  }
  widthSlider.addEventListener('input', applyWidth);
  applyWidth();

  // actions
  document.getElementById('btn-undo').addEventListener('click', () => DrawMode.undoLast());
  document.getElementById('btn-clear').addEventListener('click', () => DrawMode.clearAll());

  // deck collapse / reopen
  document.getElementById('btn-collapse').addEventListener('click', () => document.body.classList.add('deck-collapsed'));
  document.getElementById('btn-reopen').addEventListener('click', () => document.body.classList.remove('deck-collapsed'));

  // fullscreen
  document.getElementById('btn-fullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
    else document.exitFullscreen?.();
  });

  // keyboard niceties (don't interfere with the gesture flow)
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); DrawMode.undoLast(); }
  });

  // live gesture-guide highlight (purely cosmetic; reads FSM status)
  setInterval(() => {
    const st = DrawMode.status();
    const map = {
      point: st.state === DrawMode.S.DRAWING || st.state === DrawMode.S.POINT_PENDING,
      pinch: st.state === DrawMode.S.GRABBING || st.state === DrawMode.S.PINCH_PENDING,
      fist: st.fistProgress > 0
    };
    for (const k of ['point', 'pinch', 'fist']) {
      const el = document.getElementById('gg-' + k);
      if (el) el.classList.toggle('gg-live', !!map[k]);
    }
  }, 100);
})();
