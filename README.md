<div align="center">

# ✏️ Air Draw

**Draw glowing strokes in the air with your finger — your webcam is the canvas.**

Point to draw · Pinch to grab & move · Fist to undo

![Vanilla JS](https://img.shields.io/badge/vanilla_JS-no_frameworks-f7df1e?logo=javascript&logoColor=black)
![MediaPipe Hands](https://img.shields.io/badge/MediaPipe-Hands_·_21_landmarks-00bfa5)
![Canvas API](https://img.shields.io/badge/rendering-Canvas_2D_neon-ff9e3d)
![No build](https://img.shields.io/badge/build_step-none-56e08f)

*No installs · no API keys · no build — one webcam, one browser, two apps.*

</div>

---

## 🗂️ What's inside

| | App | What it does |
|---|---|---|
| ✏️ | **[Air Draw](air-draw/)** | A full-screen mirror where your **index finger is the pen**. Draw neon strokes mid-air, then physically **pinch-grab** them and move them around. Color swatches, width slider, undo/clear. |
| 🔬 | **[Hand Vision](hand-vision/)** | The same engine, **X-rayed**: see the 21 landmark dots on your live hand, the skeleton, the geometry readouts, and a step-by-step checklist of *how* each gesture gets decided. Built for demos & presentations. |
| 📐 | **[index.html](index.html)** | An interactive landing page — your mouse draws fading neon ink on it. The front door to both apps. |

> Same engine, opposite purpose: Air Draw **uses** the tech, Hand Vision **teaches** it.
> The full plain-language explanation lives in **[hand-vision/CONCEPT.md](hand-vision/CONCEPT.md)**.

## 🚀 Try it in 30 seconds

The camera API needs a secure context, so serve over `localhost` (double-clicking the file won't work):

```bash
git clone https://github.com/cooldudeayush/Air-Draw.git
cd Air-Draw
python -m http.server 8000
```

Open **http://localhost:8000** → the landing page links to both apps. Allow the camera when asked.
(Any static server works: `npx serve`, `php -S localhost:8000`, … — and it deploys as-is to Vercel / GitHub Pages, which serve over HTTPS so the camera works there too.)

## 🖐️ Gestures

| Gesture | Pose | In Air Draw |
|---|---|---|
| ☝️ **Point** | index out, middle+ring curled | the cursor "fixes", then your fingertip **draws** |
| 🤏 **Pinch** | thumb + index tips together, *on a stroke* | **grab** it — move your hand, drop it anywhere |
| ✊ **Fist** | hold ~0.6 s | **undo** the last stroke (with a charging arc) |

Hand Vision additionally recognizes & explains: 🖐️ open palm · 👍 thumbs-up · ✌️ peace · 👌 OK · 🤘 rock · 🤙 call-me.

## 🔬 How it works

```mermaid
flowchart LR
    A["📷 webcam<br/>~30 fps"] --> B["🧠 MediaPipe Hands<br/>21 landmarks per frame"]
    B --> C["📐 geometry<br/>palm ruler · finger curls · pinch gap"]
    C --> D["🚦 gesture FSM<br/>debounced intent"]
    D --> E["✨ canvas<br/>3-pass neon ink"]
```

The AI only finds **where** the 21 points are — everything else is readable geometry:

- **A self-scaling ruler.** Key measures (pinch gap, hand openness, thumbs-up height) are expressed in `palmSize` units (wrist → middle-finger base), so gestures work at any distance from the camera.
- **Curl test.** A finger is *curled* when its tip sits closer to the wrist than its own middle knuckle — that comparison drives the finger states behind nearly every pose (the thumb gets its own sideways test against the palm center; fist/point/pinch add openness and pinch-gap checks).
- **A state machine, not raw poses.** Drawing only starts/stops after a few confirming frames (debouncing), which is what kills accidental strokes and "release-flick" tails.
- **One-Euro filtering.** Adaptive smoothing: steady when your hand moves slow (jitter hides), responsive when it moves fast (no lag).
- **Two-canvas rendering.** Finished strokes are rasterized once to a static layer; only the live stroke, any grabbed stroke, and the cursor repaint at 60 fps — so 200 glowing strokes stay smooth.

## 🗺️ Repo layout

```
index.html       interactive landing page (mouse-draw neon ink)
air-draw/        the drawing app        → index.html · draw.js · README.md
hand-vision/     the visual explainer   → index.html · vision.js · CONCEPT.md · README.md
plan.md          Air Draw's original design & phase-by-phase build plan
```

## 🛣️ Ideas for v2

- Shape recognition / snap-to-shape · export to PNG/SVG
- Two-hand mode · strokes that rescale with the window
- A shared `gesture-core.js` powering both apps from one camera

## 🙌 Credits

- Hand tracking by **[MediaPipe Hands](https://developers.google.com/mediapipe/solutions/vision/hand_landmarker)** (Google) — loaded from CDN.
- Everything else is hand-rolled vanilla JS + Canvas 2D.

<div align="center">
<sub>Best in a recent Chromium-based browser (Chrome / Edge) with a webcam.</sub>
</div>
