# Hand Vision — a visual explainer for AI hand tracking

> A companion demo to **Air Draw**. Where Air Draw *uses* hand tracking to draw, this app
> **shows you the AI's view of your hand** — the 21 points it finds, the skeleton it builds,
> and the live math it runs to decide what your hand is doing.
>
> Use it to *present* the technology: stand in front of the camera and the screen narrates,
> in real time, exactly how the computer is "seeing" and "understanding" your hand.

---

## 1. The one-sentence idea

> "An AI looks at the webcam, drops **21 dots** on your hand (one per knuckle + fingertips),
> and from the geometry of those dots we can tell whether you're pointing, pinching, making a
> fist, a thumbs-up, a peace sign, and so on — this screen shows all of that happening live."

---

## 2. The pipeline (what's happening, in order)

```
  WEBCAM            MEDIAPIPE (the AI)         OUR MATH                 SCREEN
 ┌───────┐         ┌──────────────────┐      ┌────────────┐          ┌──────────────┐
 │ 30     │  ───▶  │ finds the hand,   │ ──▶ │ measure    │  ──▶    │ draw 21 dots │
 │ photos │        │ outputs 21 points │      │ distances  │          │ + skeleton   │
 │ /second│        │ as (x, y) coords  │      │ & angles   │          │ + readouts   │
 └───────┘         └──────────────────┘      └────────────┘          └──────────────┘
   input              the "AI finder"          the "rules"             the explainer
```

- **Webcam** → just your normal camera, ~30 frames per second.
- **MediaPipe Hands** → Google's pre-trained neural network. *We did not train it.* It returns
  21 landmarks, each as a normalized `(x, y)` between 0 and 1 (plus a depth `z`). Think of 21
  sticky dots placed on your hand in every single frame.
- **Our math** → simple geometry (distances between dots) turns those raw points into meaning:
  "the index fingertip is far from the palm → the index is *extended*."
- **Screen** → we paint the dots, connect them into a skeleton, and print the math + the verdict.

The big teaching point: **the AI only finds *where* the points are. Deciding what the hand
*means* is ordinary geometry that you can read on screen.** That demystifies the "AI magic."

---

## 3. The 21 landmarks (the map of a hand)

MediaPipe numbers the points 0–20. Memorize the pattern and the whole thing clicks:

```
        8   12  16          ← FINGERTIPS
        |   |   |  20
        7   11  15  |19
        |   |   |   |
        6   10  14  18      ← (PIP) middle knuckles
        |   |   |   |
   4    5   9   13  17      ← (MCP) base knuckles / where fingers meet the palm
    \   |  /   /   /
     3  \ | /  /  /
      \  \|/  / /
       2  \  //
        \  \//
         1  \
          \  \
           ── 0 ──           ← WRIST (the root of everything)
```

| Finger | Point numbers | Tip | Mid joint (PIP) | Base (MCP) |
|---|---|---|---|---|
| **Thumb**  | 1, 2, 3, 4   | **4**  | 3 (IP) | 2 |
| **Index**  | 5, 6, 7, 8   | **8**  | 6      | 5 |
| **Middle** | 9, 10, 11, 12| **12** | 10     | 9 |
| **Ring**   | 13,14,15,16  | **16** | 14     | 13 |
| **Pinky**  | 17,18,19,20  | **20** | 18     | 17 |
| **Wrist**  | 0            | —      | —      | 0 |

Rule of thumb (pun intended): **for each finger, the tip is the highest number.** Point 0 is
always the wrist. The "skeleton" is just lines connecting these in finger order.

---

## 4. How we decide what the hand is doing (the algorithm, in plain language)

Every gesture is built from a few **primitive measurements**. The screen shows all of these live:

**a) `palmSize` — how big the hand looks right now.**
Distance from the wrist (0) to the base of the middle finger (9). We divide other distances by
this, so the gestures work whether your hand is close to the camera or far away.
> *Plain language:* "a built-in ruler that rescales itself to your hand."

**b) Is a finger curled or extended?**
For a finger, compare the distance **(fingertip → wrist)** vs **(middle-knuckle → wrist)**.
- If the **tip is farther** from the wrist than its own knuckle → the finger is **extended**.
- If the **tip is closer** (it folded back toward the palm) → the finger is **curled**.

```
   EXTENDED                 CURLED
   tip (far)                  knuckle
     |                         |
   knuckle                    tip (folded back, now closer to wrist)
     |                         |
   wrist                     wrist
```

> *Plain language:* "A straight finger pokes out past its knuckle. A curled finger tucks its
> tip back in, closer to the wrist than the knuckle is."

(In the code this is `dist(tip,wrist) < dist(pip,wrist) * 1.08` → curled. The `1.08` is a small
fudge factor so a *slightly* bent finger still counts as extended — tuned by hand.)

**c) Pinch gap — are thumb and index touching?**
Distance between thumb tip (4) and index tip (8), divided by `palmSize`. A tight pinch is a
small number (~0.2); a wide-open hand is large (~1.6).
> *Plain language:* "how far apart your thumb and finger tips are, measured in 'palm units.'"

**d) Openness / spread — how splayed the hand is.**
Average distance of all fingertips from the palm center, over `palmSize`. Big = open hand,
small = closed fist.

### Putting primitives together → gestures

Each gesture is a little **recipe** of the primitives above. The panel shows which conditions
are currently true (✓/✗) and the resulting verdict.

| Gesture | Recipe (plain language) |
|---|---|
| **POINT** (draw)   | index **extended**, middle + ring **curled**, thumb–index gap **wide** |
| **PINCH** (grab)   | thumb tip and index tip **very close** (small gap), not a fist |
| **FIST** (undo)    | all fingers **curled**, hand **not spread** |
| **OPEN PALM**      | all five fingers **extended**, hand **spread wide** |
| **THUMBS-UP**      | thumb **extended & pointing up**, all other fingers **curled** |
| **PEACE / VICTORY**| index + middle **extended**, ring + pinky **curled** |
| **OK SIGN**        | thumb + index form a **small circle** (touching), other 3 **extended** |
| **ROCK / horns**   | index + pinky **extended**, middle + ring **curled** |
| **CALL ME**        | thumb + pinky **extended**, middle three **curled** |

> These first three (POINT / PINCH / FIST) are the **exact** poses the **Air Draw** app uses —
> so this visualizer doubles as an explainer for that project. The rest are extra variety for
> the demo.

---

## 5. What you'll see on screen

A full-screen **mirrored** camera (so it feels like a mirror), with overlays:

- **21 dots**, color-coded per finger, each labeled with its number (0–20).
- **The skeleton** — lines connecting the dots in anatomical order (palm + each finger).
- A pulsing **highlight** on whichever fingers are currently *extended*.
- A side **ALGORITHM panel** that updates every frame:
  - raw landmark coordinates (e.g. `index tip (8): x=0.62, y=0.20`),
  - the live primitives (`palmSize`, each finger curled/extended, `pinchGap`, `openness`),
  - a **checklist** for the detected gesture (which conditions passed), and
  - the big **VERDICT** ("→ POINT").
- A small **FPS / hand-present** indicator so you can talk about the 30-frames-per-second loop.

---

## 6. Why this is a good way to *present* the tech

1. **It makes the invisible visible.** People hear "AI" and imagine a black box. Showing the 21
   points reframes it as "the AI finds dots; the rest is geometry you can read."
2. **It connects to a real app.** The Point/Pinch/Fist logic is literally what powers Air Draw,
   so you can say "and *this* is how that drawing app knows I want to draw."
3. **It's interactive.** The audience (or you) move a hand and the explanation reacts instantly —
   far stickier than slides.

---

## 7. How it relates to Air Draw

| | **Hand Vision** (this) | **Air Draw** |
|---|---|---|
| Goal | *Explain* the tech visually | *Use* the tech to draw |
| Shows landmarks? | Yes — the whole point | No (hidden) |
| Gesture logic | Same primitives, shown openly + extra demo gestures | Same primitives, hidden inside an FSM |
| Audience | Someone you're teaching/presenting to | Someone who wants to draw |

Same engine under the hood (MediaPipe Hands + simple geometry); opposite purpose
(teach vs. do).
