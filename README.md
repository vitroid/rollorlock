# Roll or Lock (4×4 Dice Puzzle)

Original 4×4 dice puzzle game playable directly in the browser (PC & mobile), with probabilistic 2-step hint and full auto-play AI.

## Play

- https://vitroid.github.io/rollorlock/

> Note: An unofficial, non-commercial personal implementation and AI/probability experiment inspired by classic 4×4 dice puzzle games. All code, visuals, synthesized audio, and hint/AI algorithms are written from scratch.

## Features

- 4×4 grid with 4 colors (Red, Blue, Green, Yellow) × numbers 1–4
- All 20 scoring groups (4 rows, 4 cols, 2 diagonals, 9 overlapping 2×2 blocks, 4 corners)
- All 12 combos including the 4 board-clearing Prime Combos
- Joker wildcards (`★`) with milestone progress, max-Joker bonus, and overlay placement on existing dice (including locked dice)
- Partial lock before placing all 4 dice (lock & clear placed dice while keeping remaining dice in the tray)
- Probability-based display-only hint (`💡` / `H` key) with 2-step partial-clear lookahead and cap-aware Joker (`★`) optimization
- Full Auto-Play mode (`🤖` / `A` key) with `通常` / `高速` / `爆速` speed controls and manual high-score protection
- Drag-and-drop, tap-to-place, keyboard shortcuts (`1`–`4`, `J`, `Z`, `Enter`), Web Audio sound effects, and `localStorage` high score

## Development & Tests

No build step is required. Open `index.html` directly or serve locally:

```bash
python3 -m http.server 8765
```

Run unit tests (requires Node.js):

```bash
node --test tests/engine.test.js
```
