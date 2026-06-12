# Hand Vision 🖐️🔬

A **visual explainer** for AI hand tracking — the companion demo to **Air Draw**.

Stand in front of your webcam and the screen shows you *exactly* how the computer sees your
hand: the **21 landmark points** the AI finds, the **skeleton** it builds, the **live geometry**
(distances, curls, pinch gap), and the **gesture it decides you're making** — with a step-by-step
checklist of *why*.

> Read **[CONCEPT.md](CONCEPT.md)** for the full plain-language explanation of the pipeline and
> the math. This README is just how to run it.

## What's on screen

- **Left (camera):** a mirrored webcam feed with 21 colour-coded, numbered dots + the hand
  skeleton overlaid; extended fingertips pulse; the thumb–index "pinch line" lights up green
  when you pinch. A big floating label names the detected gesture.
- **Right (algorithm panel):** three numbered steps —
  1. **21 Landmarks** — raw `(x, y)` coordinates straight from the AI.
  2. **Measurements** — `palmSize`, `pinchGap`, `openness`, and each finger's extended/curled state.
  3. **Decision** — a ✓/○ checklist of the conditions for the matched gesture, then the verdict.

## Gestures it recognizes

- **Point · Pinch · Fist** — the *exact* poses the **Air Draw** app uses (marked "· Air Draw").
  This is what makes the visualizer double as an explainer for that project.
- **Open palm · Thumbs-up · Peace/Victory · OK · Rock/horns · Call-me** — extra variety for
  demos and showing the hand-movement classification.

## Running it

`getUserMedia` needs a **secure context**, so don't open the file directly (`file://` is blocked).
Serve it over `http://localhost`. From this `hand-vision/` folder:

```bash
python -m http.server 8000
```

Then open **http://localhost:8000** and allow the camera. (Any static server works:
`npx serve`, `php -S localhost:8000`, etc. HTTPS or `localhost` only.)

## Presenting tips

- **Move slowly** so the audience can follow the panel updating per frame.
- Do a gesture, then **point at the checklist** — "see how the AI confirmed index-out and the
  other fingers curled? *That's* how it knows I want to draw."
- Toggle one finger at a time (e.g. raise just the index) and watch the finger chips and the
  verdict flip — it makes the "it's just geometry" point land.
- Talk over the **FPS badge** to explain the ~30-frames-per-second loop.

## Files

| File | Purpose |
|---|---|
| `index.html`  | Two-pane layout (camera stage + algorithm panel) and styling. |
| `vision.js`   | Landmark/skeleton drawing, the geometry primitives, the explained gesture classifier. |
| `CONCEPT.md`  | The plain-language teaching document. |
| `README.md`   | This file. |

A webcam + a recent Chromium-based browser (Chrome/Edge) is recommended.
