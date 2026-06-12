# Air Draw ✏️

Draw glowing strokes **in the air** with your finger, on a full-screen mirrored webcam feed.
A standalone, single-page web app (no build step) driven by [MediaPipe Hands].

## What it does

- **Point** your index finger (index extended, middle/ring curled) → a cursor fixes and your
  finger movement **draws** a glowing neon stroke.
- **Remove the finger** (curl it, open the hand, pinch, or leave frame) → the stroke **finalizes**
  and stays as an object.
- **Pinch** (thumb + index together) **on** a stroke → **grab** it; move your hand → it **moves**;
  release → it drops in place.
- **Fist-hold** (~0.6 s) → **undo** the last stroke (a charging arc shows progress).
- Controls deck: 5 stroke colors, width slider (2–16), **Undo** / **Clear** buttons.

## Running it

`getUserMedia` requires a **secure context**, so you can't just double-click `index.html`
(a `file://` URL is not secure). Serve it over `http://localhost` — that qualifies as secure.

From this `air-draw/` folder:

```bash
python -m http.server 8000
```

Then open **http://localhost:8000** and allow the camera when prompted.

(Any static server works — e.g. `npx serve`, `php -S localhost:8000`. HTTPS or `localhost` only.)

## Tips

- Stand far enough back that your whole hand is in frame; better lighting = steadier tracking.
- To **draw**: extend just your index finger and move it. Curl the finger to finish the stroke.
- To **move** a stroke: bring thumb + index together *over* a drawn stroke, then move your hand.
- The feed is intentionally a bit soft (640×480 upscaled) — it's the "mirror" aesthetic; the
  strokes are drawn at full crispness on top.

## Files

| File | Purpose |
|---|---|
| `index.html` | Markup, styles (control-deck theme), and the CDN script tags. |
| `draw.js`    | The whole app brain: camera + MediaPipe bootstrap, gesture state machine, rendering. |
| `README.md`  | This file. |

## Browser support

Chrome / Edge / a recent Chromium-based browser is recommended (best `getUserMedia` +
MediaPipe support). A webcam is required.

[MediaPipe Hands]: https://developers.google.com/mediapipe/solutions/vision/hand_landmarker
