# Air Draw ✏️🖐️

Draw glowing strokes **in the air** with your finger, on a full-screen mirrored webcam feed —
plus a companion **visualizer** that shows you exactly how the AI sees and understands your hand.

Two standalone, single-page web apps. No build step, no installs — just a webcam and a browser
(they load [MediaPipe Hands] from a CDN).

## The two apps

| App | What it is | Folder |
|---|---|---|
| **Air Draw** | Point your index finger to draw neon strokes; pinch a stroke to grab & move it; fist-hold to undo. | [`air-draw/`](air-draw/) |
| **Hand Vision** | A visual *explainer*: shows the 21 hand-landmark dots, the skeleton, the live geometry, and the gesture it detects — with a step-by-step "why". Great for presenting the tech. | [`hand-vision/`](hand-vision/) |

Both share the same engine (MediaPipe Hands + simple geometry); opposite purpose — one *draws*,
the other *teaches*.

## Gestures (Air Draw)

- ☝️ **Point** (index out, others curled) → draw a stroke
- 🤏 **Pinch** (thumb + index together) on a stroke → grab & move it
- ✊ **Fist-hold** (~0.6 s) → undo the last stroke
- Controls deck: 5 colors, width slider (2–16), Undo / Clear

## Running

`getUserMedia` needs a **secure context**, so you can't just double-click the HTML
(`file://` is blocked). Serve over `http://localhost` — that qualifies as secure.

```bash
# Air Draw
cd air-draw && python -m http.server 8000
#   → open http://localhost:8000

# Hand Vision
cd hand-vision && python -m http.server 8001
#   → open http://localhost:8001
```

Then allow the camera when prompted. (Any static server works: `npx serve`, `php -S localhost:8000`, etc.)

## How it works (in one breath)

The webcam sends ~30 frames/second to **MediaPipe Hands**, a pre-trained AI that marks **21 points**
on your hand. Simple geometry on those points (distances, curls, a self-scaling "palm ruler") turns
them into *intent* — pointing, pinching, a fist. Air Draw feeds that intent through a small state
machine to draw reliably; Hand Vision puts the same math on screen so you can see it happening.

See [`hand-vision/CONCEPT.md`](hand-vision/CONCEPT.md) for the full plain-language explanation,
and [`plan.md`](plan.md) for the original Air Draw design/build plan.

## Repo layout

```
air-draw/      the drawing app  (index.html, draw.js, README.md)
hand-vision/   the visualizer   (index.html, vision.js, CONCEPT.md, README.md)
plan.md        Air Draw's design & phase-by-phase build plan
```

## Notes

- Best in a recent Chromium-based browser (Chrome / Edge) with a webcam.
- Pure front-end — no server code, no dependencies to install, no API keys.

[MediaPipe Hands]: https://developers.google.com/mediapipe/solutions/vision/hand_landmarker
