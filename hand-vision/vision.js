/* =============================================================================
   Hand Vision — visualizes the AI's view of your hand.

   Pipeline (see CONCEPT.md):
     webcam → MediaPipe Hands (21 landmarks) → our geometry → screen overlay + panel

   This file:
     • draws the 21 numbered dots + the hand skeleton on an overlay canvas
     • computes the same primitives Air Draw uses (palmSize, curls, pinchGap, openness)
     • classifies a gesture (Point/Pinch/Fist + demo set) WITH an explanation checklist
     • prints everything live into the algorithm panel
   ============================================================================= */
'use strict';

/* =============================================================================
   §1. MediaPipe hand topology — the map of a hand (21 points)
   ============================================================================= */
const LM = {
  WRIST: 0,
  THUMB_CMC: 1, THUMB_MCP: 2, THUMB_IP: 3, THUMB_TIP: 4,
  INDEX_MCP: 5, INDEX_PIP: 6, INDEX_DIP: 7, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_DIP: 11, MIDDLE_TIP: 12,
  RING_MCP: 13, RING_PIP: 14, RING_DIP: 15, RING_TIP: 16,
  PINKY_MCP: 17, PINKY_PIP: 18, PINKY_DIP: 19, PINKY_TIP: 20
};

// Lines that form the skeleton (palm + 5 fingers), as [from,to] landmark indices.
const SKELETON = [
  // palm arch (base knuckles + wrist)
  [0, 1], [0, 5], [0, 17], [5, 9], [9, 13], [13, 17],
  // thumb
  [1, 2], [2, 3], [3, 4],
  // index
  [5, 6], [6, 7], [7, 8],
  // middle
  [9, 10], [10, 11], [11, 12],
  // ring
  [13, 14], [14, 15], [15, 16],
  // pinky
  [17, 18], [18, 19], [19, 20]
];

// Per-finger color (used for dots, skeleton, legend, and finger chips).
const FINGER_COLORS = {
  thumb:  '#ff9e3d', // amber
  index:  '#4dd2ff', // cyan
  middle: '#7CFF6B', // green
  ring:   '#c08bff', // violet
  pinky:  '#ff6b9d', // rose
  palm:   '#9fb4cc'  // grey-blue (wrist + palm bones)
};
// which finger each landmark belongs to (for coloring its dot)
const LM_FINGER = (() => {
  const a = new Array(21).fill('palm');
  [1,2,3,4].forEach(i => a[i] = 'thumb');
  [5,6,7,8].forEach(i => a[i] = 'index');
  [9,10,11,12].forEach(i => a[i] = 'middle');
  [13,14,15,16].forEach(i => a[i] = 'ring');
  [17,18,19,20].forEach(i => a[i] = 'pinky');
  a[0] = 'palm';
  return a;
})();

/* =============================================================================
   §2. Geometry primitives — the SAME math as Air Draw (so this explains it).
   Input: hand = array of 21 {x,y,z} normalized landmarks.
   ============================================================================= */
const PALM_SIZE_EPS = 1e-4;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function analyzeHand(hand) {
  const wrist = hand[LM.WRIST];
  const thumbTip = hand[LM.THUMB_TIP], thumbIP = hand[LM.THUMB_IP];
  const indexTip = hand[LM.INDEX_TIP], indexPip = hand[LM.INDEX_PIP];
  const middleTip = hand[LM.MIDDLE_TIP], middlePip = hand[LM.MIDDLE_PIP];
  const ringTip = hand[LM.RING_TIP], ringPip = hand[LM.RING_PIP];
  const pinkyTip = hand[LM.PINKY_TIP], pinkyPip = hand[LM.PINKY_PIP];
  const middleBase = hand[LM.MIDDLE_MCP];

  // palmSize: the self-scaling "ruler" (wrist → middle base)
  const palmSize = dist(wrist, middleBase) || 0.08;
  const palmCenterX = (wrist.x + middleBase.x) * 0.5;
  const palmCenterY = (wrist.y + middleBase.y) * 0.5;
  const palmCenter = { x: palmCenterX, y: palmCenterY };

  // openness: average fingertip spread from palm center, in palm units
  const fingertipSpread = (
    dist(thumbTip, palmCenter) + dist(indexTip, palmCenter) +
    dist(middleTip, palmCenter) + dist(ringTip, palmCenter) +
    dist(pinkyTip, palmCenter)
  ) / 5;
  const openness = fingertipSpread / palmSize;

  // per-finger curl: tip closer to wrist than its PIP ⇒ curled (×1.08 / ×1.12 fudge)
  const curl = {
    index:  dist(indexTip, wrist)  < dist(indexPip, wrist)  * 1.08,
    middle: dist(middleTip, wrist) < dist(middlePip, wrist) * 1.08,
    ring:   dist(ringTip, wrist)   < dist(ringPip, wrist)   * 1.08,
    pinky:  dist(pinkyTip, wrist)  < dist(pinkyPip, wrist)  * 1.12
  };
  // thumb uses a sideways test (it bends across the palm, not toward the wrist)
  const thumbCurled =
    dist(thumbTip, palmCenter) < dist(thumbIP, palmCenter) * 1.1;
  curl.thumb = thumbCurled;

  const ext = {
    thumb: !curl.thumb, index: !curl.index, middle: !curl.middle,
    ring: !curl.ring, pinky: !curl.pinky
  };
  const extCount = [ext.thumb, ext.index, ext.middle, ext.ring, ext.pinky].filter(Boolean).length;
  const curledCount = [curl.index, curl.middle, curl.ring, curl.pinky].filter(Boolean).length;

  // pinch gap (thumb tip ↔ index tip) in palm units
  const safePalm = Math.max(palmSize, PALM_SIZE_EPS);
  const pinchGapRatio = dist(thumbTip, indexTip) / safePalm;

  // is fist (Air Draw's exact predicate)
  const isFist = openness < 1.72 && thumbCurled && curledCount >= 3;

  // OK sign: thumb tip and index tip touch (ring of fingers), other 3 extended
  const thumbIndexTouch = pinchGapRatio < 0.45;

  // thumb "pointing up" relative to wrist (screen y grows downward → up = tip above wrist)
  const thumbUp = (wrist.y - thumbTip.y) > palmSize * 0.6;

  return {
    palmSize, openness, pinchGapRatio, isFist,
    curl, ext, extCount, curledCount, thumbIndexTouch, thumbUp,
    // expose a few tip coords for the panel
    tips: { thumbTip, indexTip, middleTip, ringTip, pinkyTip, wrist }
  };
}

/* =============================================================================
   §3. Gesture classifier — each gesture is a recipe of primitives, returned WITH
   a human-readable checklist so the panel can show WHY it matched.
   Order matters: more specific / higher-priority poses first.
   ============================================================================= */
function classify(a) {
  const c = a.curl, e = a.ext;

  // helper to build a checklist entry
  const C = (label, pass) => ({ label, pass });

  // NOTE ON ORDER: gestures are tested from MOST specific to LEAST specific. The looser
  // poses (POINT needs 3 conditions, PINCH needs ~1) would otherwise greedily swallow more
  // specific ones — e.g. a FIST puts the thumb tip next to the index tip (small gap), which
  // looks like a PINCH; an OK sign is also a thumb–index touch. So FIST and the multi-finger
  // shapes are matched first; POINT/PINCH catch only what's left. The `app:true` flag (not the
  // position) is what marks the three Air Draw gestures in the UI, so reordering is safe.

  // FIST — all fingers curled, hand not spread (checked FIRST: thumb+index sit adjacent in a
  // fist and would misread as a pinch otherwise — same reason Air Draw guards pinch with !isFist).
  // We also require the INDEX curled: Air Draw's isFist only needs 3-of-4 fingers curled, which a
  // POINT pose (middle+ring+pinky curled, index out) satisfies — so without this guard a point
  // would read as a fist. A real fist curls the index too; that's what separates the two.
  {
    const checks = [
      C('index curled (not pointing)', c.index),
      C('hand not spread ( openness <1.72 )', a.openness < 1.72),
      C('thumb curled', c.thumb),
      C('≥3 fingers curled', a.curledCount >= 3)
    ];
    if (a.isFist && c.index)
      return { name: 'FIST', emoji: '✊', tag: 'hold = undo', app: true,
               desc: 'Everything curled → Air Draw undoes a stroke (hold).', checks };
  }

  // THUMBS-UP — thumb up & extended, all four fingers curled
  {
    const checks = [
      C('thumb extended & up', e.thumb && a.thumbUp),
      C('index curled', c.index),
      C('middle curled', c.middle),
      C('ring + pinky curled', c.ring && c.pinky)
    ];
    if (checks.every(x => x.pass))
      return { name: 'THUMBS-UP', emoji: '👍', tag: 'nice!', app: false,
               desc: 'Thumb up, fingers folded.', checks };
  }

  // OK SIGN — thumb+index form a ring (touch), middle+ring+pinky extended.
  // Checked BEFORE PINCH: the thumb–index touch reads as a small gap, but the three extended
  // fingers tell it apart from a real pinch (where they're relaxed/curled).
  {
    const checks = [
      C('thumb + index touching (ring)', a.thumbIndexTouch),
      C('middle extended', e.middle),
      C('ring extended', e.ring),
      C('pinky extended', e.pinky)
    ];
    if (checks.every(x => x.pass))
      return { name: 'OK', emoji: '👌', tag: 'okay', app: false,
               desc: 'Thumb+index circle, other three out.', checks };
  }

  // PEACE / VICTORY — index + middle extended, ring + pinky curled
  {
    const checks = [
      C('index extended', e.index),
      C('middle extended', e.middle),
      C('ring curled', c.ring),
      C('pinky curled', c.pinky)
    ];
    if (checks.every(x => x.pass))
      return { name: 'PEACE', emoji: '✌️', tag: 'victory', app: false,
               desc: 'Index + middle up, last two folded.', checks };
  }

  // ROCK / horns — index + pinky extended, middle + ring curled.
  // Checked BEFORE POINT: POINT ignores the pinky (it sticks out naturally), so horns would
  // otherwise read as a POINT. Pinning the pinky "out" + middle/ring "curled" is more specific.
  {
    const checks = [
      C('index extended', e.index),
      C('pinky extended', e.pinky),
      C('middle curled', c.middle),
      C('ring curled', c.ring)
    ];
    if (checks.every(x => x.pass))
      return { name: 'ROCK', emoji: '🤘', tag: 'horns', app: false,
               desc: 'Index + pinky out, middle two folded.', checks };
  }

  // CALL ME — thumb + pinky extended, middle three curled
  {
    const checks = [
      C('thumb extended', e.thumb),
      C('pinky extended', e.pinky),
      C('index curled', c.index),
      C('middle + ring curled', c.middle && c.ring)
    ];
    if (checks.every(x => x.pass))
      return { name: 'CALL ME', emoji: '🤙', tag: 'shaka', app: false,
               desc: 'Thumb + pinky out, middle three folded.', checks };
  }

  // OPEN PALM — all five extended & spread
  {
    const checks = [
      C('all five fingers extended', a.extCount === 5),
      C('hand spread ( openness >1.5 )', a.openness > 1.5)
    ];
    if (checks.every(x => x.pass))
      return { name: 'OPEN PALM', emoji: '🖐️', tag: 'hello', app: false,
               desc: 'Every finger out and spread.', checks };
  }

  // ---- the two loosest Air Draw poses LAST (only what no specific gesture claimed) ----

  // POINT — index extended, middle+ring curled, wide thumb-index gap.
  // (Pinky is intentionally ignored — it sticks out naturally; the gap>0.70 term is the
  // pinch/point disambiguator, exactly as in Air Draw.)
  {
    const checks = [
      C('index extended', e.index),
      C('middle curled', c.middle),
      C('ring curled', c.ring),
      C('thumb–index gap wide ( >0.70 )', a.pinchGapRatio > 0.70)
    ];
    if (checks.every(x => x.pass))
      return { name: 'POINT', emoji: '☝️', tag: 'draw', app: true,
               desc: 'Index out, others curled → Air Draw starts a stroke.', checks };
  }

  // PINCH — thumb & index tips very close, not a fist
  {
    const checks = [
      C('thumb–index gap tight ( <0.35 )', a.pinchGapRatio < 0.35),
      C('not a fist', !a.isFist)
    ];
    if (checks.every(x => x.pass))
      return { name: 'PINCH', emoji: '🤏', tag: 'grab & move', app: true,
               desc: 'Thumb meets index → Air Draw grabs a stroke.', checks };
  }

  // fallback: a hand, but no named pose
  return {
    name: 'UNKNOWN', emoji: '✋', tag: 'no named pose', app: false,
    desc: 'Hand detected, but it doesn’t match a known gesture.',
    checks: [
      C('index extended', e.index), C('middle extended', e.middle),
      C('ring extended', e.ring), C('pinky extended', e.pinky),
      C('thumb extended', e.thumb)
    ]
  };
}

/* =============================================================================
   §4. Overlay drawing — 21 dots + skeleton, mapped to the mirrored stage.
   We mirror the X in JS (sx below) so the cursor sits under the real fingertip
   while number labels stay readable (never CSS-flip the canvas).
   ============================================================================= */
const Stage = {
  el: null, canvas: null, ctx: null, dpr: 1,
  W: 1, H: 1, vw: 640, vh: 480, B: 1, E: 1, ix: 0, iy: 0,
  init(stageEl, canvas, video) {
    this.el = stageEl; this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.video = video;
    this.resize();
  },
  resize() {
    const r = this.el.getBoundingClientRect();
    this.W = r.width; this.H = r.height;
    this.vw = (this.video && this.video.videoWidth) || 640;
    this.vh = (this.video && this.video.videoHeight) || 480;
    const s = Math.max(this.W / this.vw, this.H / this.vh); // object-fit: cover
    this.B = this.vw * s; this.E = this.vh * s;
    this.ix = (this.B + this.W) / 2;   // folds in the scaleX(-1) mirror
    this.iy = (this.H - this.E) / 2;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  },
  // normalized (unmirrored video) → stage CSS px, with mirror + cover crop
  map(p) { return { x: this.ix - this.B * p.x, y: this.iy + this.E * p.y }; },
  clear() { this.ctx.clearRect(0, 0, this.W, this.H); },

  draw(hand, analysis) {
    const ctx = this.ctx;
    this.clear();
    const pts = hand.map(p => this.map(p));

    // 1) skeleton lines (under the dots)
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const [a, b] of SKELETON) {
      const fa = LM_FINGER[a], fb = LM_FINGER[b];
      const color = (fa === fb) ? FINGER_COLORS[fa] : FINGER_COLORS.palm;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 3;
      ctx.shadowBlur = 8; ctx.shadowColor = color;
      ctx.beginPath();
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
      ctx.stroke();
    }
    ctx.shadowBlur = 0; ctx.globalAlpha = 1;

    // 2) dots + number labels
    for (let i = 0; i < pts.length; i++) {
      const finger = LM_FINGER[i];
      const color = FINGER_COLORS[finger];
      const isTip = (i === 4 || i === 8 || i === 12 || i === 16 || i === 20);
      const isWrist = (i === 0);
      const extended = finger !== 'palm' && analysis && analysis.ext[finger];

      const r = isWrist ? 9 : (isTip ? 7 : 5);
      // pulsing ring on extended fingertips (the "this finger is out" affordance)
      if (isTip && extended) {
        ctx.beginPath();
        ctx.strokeStyle = color; ctx.globalAlpha = 0.5; ctx.lineWidth = 2;
        ctx.arc(pts[i].x, pts[i].y, r + 6, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // dot
      ctx.beginPath();
      ctx.fillStyle = color;
      ctx.shadowBlur = isTip ? 12 : 6; ctx.shadowColor = color;
      ctx.arc(pts[i].x, pts[i].y, r, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      // white core for tips/wrist
      if (isTip || isWrist) {
        ctx.beginPath(); ctx.fillStyle = '#fff'; ctx.globalAlpha = 0.85;
        ctx.arc(pts[i].x, pts[i].y, r * 0.4, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      }
      // number label
      ctx.font = '700 11px JetBrains Mono, monospace';
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillText(String(i), pts[i].x + r + 2 + 0.6, pts[i].y - r - 0.6 + 0.6);
      ctx.fillStyle = '#fff';
      ctx.fillText(String(i), pts[i].x + r + 2, pts[i].y - r);
    }

    // 3) highlight the pinch gap line when thumb+index are close-ish
    if (analysis && analysis.pinchGapRatio < 0.9) {
      const t = pts[LM.THUMB_TIP], idx = pts[LM.INDEX_TIP];
      const close = analysis.pinchGapRatio < 0.35;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = close ? '#56e08f' : 'rgba(255,255,255,0.5)';
      ctx.lineWidth = close ? 3 : 1.5;
      ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(idx.x, idx.y); ctx.stroke();
      ctx.setLineDash([]);
    }
  }
};

/* =============================================================================
   §5. Panel updates — write coordinates, primitives, finger states, checklist, verdict.
   ============================================================================= */
const Panel = (() => {
  const $ = (id) => document.getElementById(id);
  const KEY_LM = [
    ['Wrist', 0], ['Thumb tip', 4], ['Index tip', 8],
    ['Middle tip', 12], ['Ring tip', 16], ['Pinky tip', 20]
  ];

  function buildLegend() {
    const el = $('legend'); el.innerHTML = '';
    const entries = [
      ['Thumb', FINGER_COLORS.thumb], ['Index', FINGER_COLORS.index],
      ['Middle', FINGER_COLORS.middle], ['Ring', FINGER_COLORS.ring],
      ['Pinky', FINGER_COLORS.pinky], ['Wrist/palm', FINGER_COLORS.palm]
    ];
    for (const [name, color] of entries) {
      const d = document.createElement('div'); d.className = 'lg';
      d.innerHTML = `<span class="sw" style="background:${color}"></span>${name}`;
      el.appendChild(d);
    }
  }

  function showLandmarks(hand) {
    const el = $('landmark-rows'); el.innerHTML = '';
    for (const [label, i] of KEY_LM) {
      const p = hand[i];
      const row = document.createElement('div'); row.className = 'row';
      row.innerHTML = `<span class="k">${label} (${i})</span>` +
        `<span class="v">x ${p.x.toFixed(2)} · y ${p.y.toFixed(2)}</span>`;
      el.appendChild(row);
    }
  }

  function showPrimitives(a) {
    $('m-palm').textContent = a.palmSize.toFixed(3);
    const pinch = $('m-pinch');
    pinch.textContent = a.pinchGapRatio.toFixed(2);
    pinch.className = 'v ' + (a.pinchGapRatio < 0.35 ? 'yes' : '');
    $('m-open').textContent = a.openness.toFixed(2);

    for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
      const chip = document.querySelector(`.finger[data-f="${f}"]`);
      const ext = a.ext[f];
      chip.classList.toggle('ext', ext);
      chip.querySelector('.fs').textContent = ext ? 'OUT' : 'curl';
    }
  }

  function showVerdict(g) {
    // checklist
    const cl = $('checklist'); cl.innerHTML = '';
    for (const ch of g.checks) {
      const d = document.createElement('div');
      d.className = 'check' + (ch.pass ? ' pass' : '');
      d.innerHTML = `<span class="mark">${ch.pass ? '✓' : '○'}</span><span>${ch.label}</span>`;
      cl.appendChild(d);
    }
    // verdict box
    const box = $('verdict-box');
    const known = g.name !== 'UNKNOWN';
    box.classList.toggle('idle', !known);
    $('vb-emoji').textContent = g.emoji;
    $('vb-name').textContent = g.name + (g.app ? '  · Air Draw' : '');
    $('vb-desc').textContent = g.desc;

    // floating verdict on the camera
    const vf = $('verdict-float');
    vf.classList.toggle('detected', known);
    $('vf-emoji').textContent = g.emoji;
    $('vf-name').textContent = g.name;
  }

  function noHand() {
    $('landmark-rows').innerHTML = '<div class="row dim"><span class="k">waiting for hand…</span><span class="v">—</span></div>';
    $('m-palm').textContent = $('m-pinch').textContent = $('m-open').textContent = '—';
    document.querySelectorAll('.finger').forEach(c => { c.classList.remove('ext'); c.querySelector('.fs').textContent = '—'; });
    $('checklist').innerHTML = '<div class="check"><span class="mark">·</span><span>show a hand to begin</span></div>';
    const box = $('verdict-box'); box.classList.add('idle');
    $('vb-emoji').textContent = '🖐️'; $('vb-name').textContent = 'NO HAND';
    $('vb-desc').textContent = 'Raise your hand in front of the camera';
    const vf = $('verdict-float'); vf.classList.remove('detected');
    $('vf-emoji').textContent = '🖐️'; $('vf-name').textContent = 'SHOW HAND';
  }

  return { buildLegend, showLandmarks, showPrimitives, showVerdict, noHand };
})();

/* =============================================================================
   §6. Bootstrap — camera + MediaPipe wiring (with error paths), FPS meter.
   ============================================================================= */
(function bootstrap() {
  const video = document.getElementById('cam');
  const overlay = document.getElementById('overlay');
  const stageEl = document.getElementById('stage');
  const loading = document.getElementById('loading');
  const loadingText = document.getElementById('loading-text');
  const badgeHand = document.getElementById('badge-hand');
  const badgeFps = document.getElementById('badge-fps');
  const badgePts = document.getElementById('badge-pts');

  Stage.init(stageEl, overlay, video);
  Panel.buildLegend();
  Panel.noHand();

  window.addEventListener('resize', () => Stage.resize());
  video.addEventListener('loadedmetadata', () => Stage.resize());

  // FPS meter (counts onResults calls per second)
  let frames = 0, lastFpsT = performance.now();
  // keep last hand so the rAF can keep the overlay smooth between detections
  let lastHand = null, lastAnalysis = null;

  // render loop (just repaints the overlay from the latest detection)
  function loop() {
    if (lastHand) Stage.draw(lastHand, lastAnalysis);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  if (!window.Hands || !window.Camera) {
    loadingText.textContent = 'Hand-tracking library failed to load — check your network and refresh.';
    return;
  }

  const hands = new Hands({ locateFile: (f) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}` });
  hands.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });

  let loadingGone = false;
  function dismissLoading() {
    if (loadingGone) return; loadingGone = true;
    loading.style.opacity = '0'; setTimeout(() => loading.remove(), 500);
  }

  hands.onResults((results) => {
    dismissLoading();

    // FPS
    frames++;
    const now = performance.now();
    if (now - lastFpsT >= 500) {
      badgeFps.textContent = Math.round(frames * 1000 / (now - lastFpsT));
      frames = 0; lastFpsT = now;
    }

    const has = results.multiHandLandmarks && results.multiHandLandmarks.length > 0;
    document.body.classList.toggle('hand-on', has);

    if (has) {
      const hand = results.multiHandLandmarks[0];
      const analysis = analyzeHand(hand);
      const gesture = classify(analysis);

      lastHand = hand; lastAnalysis = analysis;       // rAF will draw it
      badgeHand.textContent = 'YES';
      badgePts.textContent = hand.length + ' / 21';

      Panel.showLandmarks(hand);
      Panel.showPrimitives(analysis);
      Panel.showVerdict(gesture);
    } else {
      lastHand = null; lastAnalysis = null;
      Stage.clear();
      badgeHand.textContent = 'no';
      badgePts.textContent = '0 / 21';
      Panel.noHand();
    }
  });

  const cam = new Camera(video, {
    onFrame: async () => { await hands.send({ image: video }); },
    width: 640, height: 480
  });
  cam.start()
    .then(() => { /* running */ })
    .catch((err) => {
      console.error(err);
      loadingText.textContent = 'Camera failed to start — allow camera access and open this page via http://localhost (not file://).';
    });
})();

/* expose pure logic for headless testing (ignored in the browser) */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { LM, SKELETON, analyzeHand, classify, dist };
}
