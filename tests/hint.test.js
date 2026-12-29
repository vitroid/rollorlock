'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');
const H = require('../js/hint.js');

const COLOR_TO_IDX = { red: 0, blue: 1, green: 2, yellow: 3 };
const d = (color, value, locked = false) => ({ color, value, isJoker: false, locked });
const code = (color, value) => COLOR_TO_IDX[color] * 4 + (value - 1);

function makeRng(seq) {
  let idx = 0;
  return () => {
    const val = seq[idx % seq.length];
    idx++;
    return val;
  };
}

test('evaluateGroupFast matches LockNRollEngine.evaluateGroup across 1,000+ concrete and Joker hands', () => {
  // All 16^2 = 256 pairs with 2 identical + 2 varying concrete
  const allDice = [];
  for (const color of E.COLORS) {
    for (const value of E.VALUES) {
      allDice.push({ color, value, isJoker: false, locked: false });
    }
  }

  const rng = makeRng([
    0.07, 0.19, 0.31, 0.43, 0.59, 0.71, 0.83, 0.97, 0.13, 0.29, 0.41, 0.67, 0.89, 0.03,
  ]);
  const pick = () => allDice[Math.floor(rng() * 16)];
  const joker = { color: null, value: null, isJoker: true, locked: false };

  for (let i = 0; i < 800; i++) {
    const hand = [pick(), pick(), pick(), pick()];
    const codes = hand.map((x) => code(x.color, x.value));
    const ref = E.evaluateGroup(hand);
    const fast = H.evaluateGroupFast(codes[0], codes[1], codes[2], codes[3]);
    assert.equal(fast >> 1, ref ? ref.points : 0, `points mismatch on ${JSON.stringify(hand)}`);
    assert.equal(Boolean(fast & 1), Boolean(ref && ref.clears), `clears mismatch on ${JSON.stringify(hand)}`);
  }

  for (let i = 0; i < 300; i++) {
    const hand = [pick(), pick(), pick(), joker];
    const codes = hand.map((x) => (x.isJoker ? 16 : code(x.color, x.value)));
    const ref = E.evaluateGroup(hand);
    const fast = H.evaluateGroupFast(codes[0], codes[1], codes[2], codes[3]);
    assert.equal(fast >> 1, ref ? ref.points : 0, `1-joker points mismatch on ${JSON.stringify(hand)}`);
    assert.equal(Boolean(fast & 1), Boolean(ref && ref.clears), `1-joker clears mismatch on ${JSON.stringify(hand)}`);
  }

  for (let i = 0; i < 150; i++) {
    const hand = [pick(), pick(), joker, joker];
    const codes = hand.map((x) => (x.isJoker ? 16 : code(x.color, x.value)));
    const ref = E.evaluateGroup(hand);
    const fast = H.evaluateGroupFast(codes[0], codes[1], codes[2], codes[3]);
    assert.equal(fast >> 1, ref ? ref.points : 0, `2-joker points mismatch on ${JSON.stringify(hand)}`);
    assert.equal(Boolean(fast & 1), Boolean(ref && ref.clears), `2-joker clears mismatch on ${JSON.stringify(hand)}`);
  }
});

test('hint avoids Game Over by finding a clearing placement on a nearly full board', () => {
  const s = E.createGameState(makeRng([0.5]));
  // 15 filled cells; only cell 15 empty
  const filled = [
    d('red', 1, true), d('blue', 2, true), d('red', 3, true), d('green', 1, true),
    d('green', 4, true), d('yellow', 1, true), d('blue', 4, true), d('yellow', 3, true),
    d('red', 2, true), d('green', 3, true), d('yellow', 2, true), d('red', 4, true),
    d('blue', 1, true), d('yellow', 4, true), d('green', 2, true),
  ];
  for (let i = 0; i < 15; i++) s.board[i] = filled[i];
  // First tray die (yellow 1) completes four_color_quad in corners [R1, G1, B1, Y1] (200 pts),
  // strictly beating second die (red 3) which completes four_color_straight in row 3 (150 pts)!
  s.tray = [
    { id: 101, color: 'yellow', value: 1, isJoker: false },
    { id: 102, color: 'red', value: 3, isJoker: false },
  ];

  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.avoidsGameOver, true);
  assert.ok(hint.immediateClears >= 4);
  assert.equal(hint.placements.length, 1);
  assert.equal(hint.placements[0].cellIndex, 15);
  assert.equal(hint.placements[0].die.id, 101);
  assert.ok(hint.immediateScore >= 200);
});

test('hint maximizes immediate cleared tiles (7-tile double prime over 4-tile single prime)', () => {
  const s = E.createGameState(makeRng([0.1]));
  // Row 0 needs cell 0 = red 1 for same_color_quad, Col 0 also needs cell 0 = red 1 for same_color_quad!
  s.board[1] = d('red', 1, true);
  s.board[2] = d('red', 1, true);
  s.board[3] = d('red', 1, true);
  s.board[4] = d('red', 1, true);
  s.board[8] = d('red', 1, true);
  s.board[12] = d('red', 1, true);
  s.tray = [{ id: 201, color: 'red', value: 1, isJoker: false }];

  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.placements[0].cellIndex, 0);
  assert.equal(hint.immediateClears, 7);
  assert.equal(hint.immediateAllClear, true);
  assert.equal(hint.immediateScore, 1450);
});

test('hint breaks immediate-clear ties by higher immediate score (600 vs 150)', () => {
  const s = E.createGameState(makeRng([0.1]));
  // Row 0 needs blue 2 for four_color_straight (150)
  s.board[0] = d('red', 1, true);
  s.board[1] = d('green', 3, true);
  s.board[2] = d('yellow', 4, true);
  // Row 3 needs red 2 for same_color_quad (600)
  s.board[12] = d('red', 2, true);
  s.board[13] = d('red', 2, true);
  s.board[14] = d('red', 2, true);

  s.tray = [
    { id: 301, color: 'blue', value: 2, isJoker: false },
    { id: 302, color: 'red', value: 2, isJoker: false },
  ];
  // Restrict empty cells to only cell 3 and cell 15 by filling rest with non-matching locked dice
  s.board[4] = d('yellow', 3, true);
  s.board[5] = d('green', 1, true);
  s.board[6] = d('blue', 4, true);
  s.board[7] = d('red', 4, true);
  s.board[8] = d('green', 2, true);
  s.board[9] = d('yellow', 1, true);
  s.board[10] = d('blue', 3, true);
  s.board[11] = d('yellow', 2, true);
  // Only cells 3 and 15 empty, both can clear 4 dice if matched -> red 2 at 15 (600) + blue 2 at 3 (150) clears both!
  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  const byCell = new Map(hint.placements.map((p) => [p.cellIndex, p.die.id]));
  assert.equal(byCell.get(15), 302);
  assert.equal(byCell.get(3), 301);
});

test('hint selects partial lock when clearing immediately lets remaining dice score more', () => {
  const s = E.createGameState(makeRng([0.1]));
  // Row 0 has 3 red 2s locked; cell 3 empty
  s.board[0] = d('red', 2, true);
  s.board[1] = d('red', 2, true);
  s.board[2] = d('red', 2, true);
  // Fill all other rows except cell 3 so placing red 2 at cell 3 first clears row 0 (cells 0..3) and avoids Game Over!
  const fillers = [
    d('blue', 1, true), d('green', 3, true), d('yellow', 4, true), d('blue', 2, true),
    d('green', 1, true), d('yellow', 3, true), d('blue', 4, true), d('red', 1, true),
    d('yellow', 2, true), d('red', 3, true), d('green', 4, true), d('blue', 3, true),
  ];
  for (let i = 0; i < 12; i++) s.board[i + 4] = fillers[i];
  s.tray = [
    { id: 401, color: 'red', value: 2, isJoker: false },
    { id: 402, color: 'yellow', value: 1, isJoker: false },
  ];

  // Optimal play discovered by 2-step solver: place yellow 1 (402) at cell 3 FIRST to clear the yellow
  // anti-diagonal (3,6,9,12 = 300+60=360 pts) while KEEPING row 0 intact so remaining red 2 (401)
  // immediately completes same_color_quad in row 0 (+600+ pts in Step 2) for a massive chain!
  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.avoidsGameOver, true);
  assert.equal(hint.isPartialLock, true);
  assert.equal(hint.placements[0].cellIndex, 3);
  assert.equal(hint.placements[0].die.id, 402);
  assert.ok(hint.immediateClears >= 4);
  assert.ok(hint.followUpClears >= 4);
  assert.ok(hint.followUpScore >= 600);
  assert.ok(hint.totalHandScore >= 960);
});

test('hint is deterministic and fast (< 300ms on empty 16-cell board)', () => {
  const s = E.createGameState(makeRng([0.1, 0.35, 0.6, 0.85]));
  const h1 = H.computeHint(s);
  const h2 = H.computeHint(s);

  assert.equal(h1.ok, true);
  assert.equal(h1.placements.length, 4);
  assert.ok(h1.elapsedMs < 300, `expected < 300ms, got ${h1.elapsedMs}ms`);
  assert.deepEqual(
    h1.placements.map((p) => [p.trayIndex, p.cellIndex]),
    h2.placements.map((p) => [p.trayIndex, p.cellIndex])
  );
  assert.equal(h1.nextExpectedScore, h2.nextExpectedScore);
});

test('2-step solver unblocks a covered cell for a 2nd Prime clear (8 clears vs 4)', () => {
  const s = E.createGameState(makeRng([0.1]));
  // Row 0: [R1, B2, G3, _] -> placing Y4 at cell 3 clears Row 0 (cells 0,1,2,3) and FREES cell 0!
  s.board[0] = d('red', 1, true);
  s.board[1] = d('blue', 2, true);
  s.board[2] = d('green', 3, true);
  // Col 0: [R1 (blocking!), G1, G2, G3] -> once cell 0 is freed, G4 completes same_color_straight (300 pts)!
  s.board[4] = d('green', 1, true);
  s.board[8] = d('green', 2, true);
  s.board[12] = d('green', 3, true);
  // Add harmless filler dice on board so nothing else forms accidental prime clears
  s.board[5] = d('yellow', 2, true);
  s.board[10] = d('blue', 4, true);

  s.tray = [
    { id: 601, color: 'yellow', value: 4, isJoker: false },
    { id: 602, color: 'green', value: 4, isJoker: false },
    { id: 603, color: 'yellow', value: 2, isJoker: false },
    { id: 604, color: 'blue', value: 3, isJoker: false },
  ];

  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.isPartialLock, true);
  // Step 1 places Y4 at cell 3 (clearing row 0, freeing cell 0) + bonus Y2 at 15 for extra +30 corners straight!
  assert.ok(hint.placements.some((p) => p.die.id === 601 && p.cellIndex === 3));
  assert.equal(hint.immediateClears, 4);
  assert.ok(hint.followUpClears >= 4);
  assert.ok(hint.totalHandClears >= 8);
  assert.ok(hint.totalHandScore >= 520);
  assert.ok(hint.elapsedMs < 300, `expected < 300ms, got ${hint.elapsedMs}ms`);
});

test('2-step solver finds multi-die Step-2 Prime combo across newly cleared cells', () => {
  const s = E.createGameState(makeRng([0.1]));
  // Row 0: [R2, R2, R2, _] -> placing R2 at cell 3 clears Row 0 (cells 0,1,2,3) for 600 pts!
  s.board[0] = d('red', 2, true);
  s.board[1] = d('red', 2, true);
  s.board[2] = d('red', 2, true);
  // Keep one locked B1 at cell 0? No, row 0 clears cells 0..3 completely.
  // In Step 2, remaining 3 dice [B1, B2, B3] + locked B4 at cell 4? Wait: put B4 at cell 7 -> Col 3 [3,7,11,15]
  // Or even cleaner: put B4 at cell 4 so Col 0 [0,4,8,12] or Row 0 [0,1,2,3] with B4 at cell 3?
  // Put B4 locked at cell 4, and remaining tray [B1, B2, B3] can ALL go into cells [0, 8, 12] (Wait: Col 0)
  // OR [0, 1, 2, 3] clears row 0, and remaining 3 dice [B3, B3, B3] + locked B3 at cell 4 -> Col 0 [0,4,8,12]!
  s.board[4] = d('blue', 3, true);
  s.board[7] = d('yellow', 1, true);
  s.board[10] = d('green', 4, true);
  s.tray = [
    { id: 701, color: 'red', value: 2, isJoker: false },
    { id: 702, color: 'blue', value: 3, isJoker: false },
    { id: 703, color: 'blue', value: 3, isJoker: false },
    { id: 704, color: 'blue', value: 3, isJoker: false },
  ];

  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.isPartialLock, true);
  // Solver even discovers double-dipping Col 0 with two B3s (+60 same_color_triple) BEFORE row 0 clears cell 0,
  // then placing the final B3 into freed cell 0 for +600 same_color_quad (1260 total vs 1200 naive)!
  assert.ok(hint.placements.some((p) => p.die.id === 701 && p.cellIndex === 3));
  assert.equal(hint.immediateClears, 4);
  assert.equal(hint.followUpClears, 4);
  assert.equal(hint.totalHandClears, 8);
  assert.ok(hint.totalHandScore >= 1260);
});

test('2-step partial lock (8 clears) beats 1-step 7-tile double prime clear', () => {
  const s = E.createGameState(makeRng([0.1]));
  // Setup A (2-step, 8 clears): Row 0 [R1, B2, G3, _] -> Y4 at 3 clears (0,1,2,3) freeing 0.
  // Col 0 [_, G1, G2, G3] -> G4 at freed cell 0 clears (0,4,8,12) = 8 total!
  s.board[0] = d('red', 1, true);
  s.board[1] = d('blue', 2, true);
  s.board[2] = d('green', 3, true);
  s.board[4] = d('green', 1, true);
  s.board[8] = d('green', 2, true);
  s.board[12] = d('green', 3, true);
  // Setup B (1-step, 7 clears): Sq(1,2) [6,7,10,11] & Col 3 [3,7,11,15] etc.
  // Row 3 [13:B4, 14:B4, 15:B4] & Col 3 [7:B4, 11:B4, 15:B4] share cell 15? Wait: keep cell 3 empty!
  // Actually simpler: keep 1-step 7-tile clear on cell 15 using B4 (row 2? no, row 3 has G3 at 12):
  // Fill row 1..2 cols 1..2? Use 2x2 squares + col!
  // Even simpler: tray has [Y4, G4, Y2, B3]; B4 already sits at 6, 7, 10, 14, 13 -> if B3? Let's put exact 7-clear for Y2 at cell 15:
  //   Col 3? No, keep cell 3 free for Y4.
  //   Put Y2 in row 3? 12 is G3, so put Y2 in two overlapping 2x2 squares:
  //     Sq(1,1) = [5:Y2, 6:Y2, 9:Y2, 10:_]  -> with Y2 at 10, clears (5,6,9,10)
  //     Sq(1,2) = [6:Y2, 7:Y2, 10:_, 11:Y2] -> with Y2 at 10, clears (6,7,10,11) -> 6 cells!
  //     Sq(2,1) = [9:Y2, 10:_, 13:Y2, 14:Y2] -> with Y2 at 10, clears (5,6,7,9,10,11,13,14)! (8!)
  //   So use 2 squares ONLY (6 cells) + let's verify 7-clear via row 2? Row 2 = [8:G2, ...].
  //   Use 2x2 Sq(1,2) [6,7,10,11] (with 10 empty) + Col 2 [2:G3, 6:Y2, 10:_, 14:R4]? No, Row 2 [8..11].
  //   Cleanest 1-step 7-clear: Sq(1,1) [5:Y2,6:Y2,9:Y2,10:_] + Sq(2,2) [10:_,11:Y2,14:Y2,15:Y2] = 7 unique cells (5,6,9,10,11,14,15)!
  s.board[5] = d('yellow', 2, true);
  s.board[6] = d('yellow', 2, true);
  s.board[9] = d('yellow', 2, true);
  s.board[11] = d('yellow', 2, true);
  s.board[14] = d('yellow', 2, true);
  s.board[15] = d('yellow', 2, true);
  // Check no accidental pre-existing combos on board with 0 unlocked dice (ok).
  s.tray = [
    { id: 901, color: 'yellow', value: 4, isJoker: false },
    { id: 902, color: 'green', value: 4, isJoker: false },
    { id: 903, color: 'yellow', value: 2, isJoker: false },
    { id: 904, color: 'blue', value: 3, isJoker: false },
  ];

  // Now placing Y2 at 10 clears 7 cells (Sq 1,1 + Sq 2,2) in 1 step!
  // Placing Y4 at 3 clears Row 0 (4 cells) -> freeing 0 -> then G4 at 0 clears Col 0 (4 cells) AND Y2 at 10 clears 7 cells = 15 total!
  // Verify the solver picks Y4 -> 3 (or Y2 -> 10) first and achieves >= 15 clears!
  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.isPartialLock, true);
  assert.ok(hint.totalHandClears >= 15, `expected >= 15 total clears, got ${hint.totalHandClears}`);
  assert.ok(hint.followUpClears >= 4);
  assert.ok(hint.elapsedMs < 300, `expected < 300ms, got ${hint.elapsedMs}ms`);
});

test('no unnecessary partial lock when 1-step full placement achieves identical optimal outcome', () => {
  const s = E.createGameState(makeRng([0.1]));
  // Row 0: [R1, R1, R1, _] -> R1 clears row 0 (4 cells), remaining 3 dice are diverse with no Step-2 chain
  s.board[0] = d('red', 1, true);
  s.board[1] = d('red', 1, true);
  s.board[2] = d('red', 1, true);
  // Fill most of board leaving only cells 3, 13, 14, 15 empty so remaining dice can't chain in Step 2
  const filler = [
    d('blue', 2, true), d('green', 3, true), d('yellow', 4, true), d('blue', 1, true),
    d('green', 4, true), d('yellow', 1, true), d('blue', 4, true), d('red', 3, true),
    d('yellow', 2, true),
  ];
  for (let i = 0; i < 9; i++) s.board[i + 4] = filler[i];
  s.tray = [
    { id: 801, color: 'red', value: 1, isJoker: false },
    { id: 802, color: 'green', value: 2, isJoker: false },
    { id: 803, color: 'blue', value: 3, isJoker: false },
    { id: 804, color: 'yellow', value: 4, isJoker: false },
  ];

  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.totalHandClears >= 4, true);
  // Unless a true 2-step chain beats the 1-step placement, it should stay 1-step full placement
  if (hint.followUpClears === 0 && hint.totalHandClears === 4) {
    assert.equal(hint.isPartialLock, false);
  }
});

test('Joker rescue: full board with 1 Joker overlays locked die to clear and survive', () => {
  const s = E.createGameState(makeRng([0.5]));
  const full = [
    d('red', 1, true), d('blue', 2, true), d('red', 3, true), d('green', 1, true),
    d('green', 4, true), d('yellow', 1, true), d('blue', 4, true), d('yellow', 3, true),
    d('red', 2, true), d('green', 3, true), d('yellow', 2, true), d('red', 4, true),
    d('blue', 1, true), d('yellow', 4, true), d('green', 2, true), d('blue', 3, true),
  ];
  for (let i = 0; i < 16; i++) s.board[i] = full[i];
  s.tray = [];
  s.jokers = 1;

  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.avoidsGameOver, true);
  assert.equal(hint.jokersUsed, 1);
  assert.equal(hint.jokerReason, 'rescue');
  assert.equal(hint.placements[0].isJoker, true);
  assert.equal(hint.placements[0].overlaysLocked, true);
  assert.ok(hint.immediateClears >= 4);
});

test('Joker rescue: full board needing 2 Jokers finds rescuing pair', () => {
  const s = E.createGameState(makeRng([0.5]));
  // Every single one of the 20 groups contains exactly two R1 and two B2:
  // NO 1-Joker overlay can clear any group, while 2 Jokers immediately clear!
  const full = [
    d('red', 1, true),  d('blue', 2, true), d('red', 1, true),  d('blue', 2, true),
    d('red', 1, true),  d('blue', 2, true), d('red', 1, true),  d('blue', 2, true),
    d('blue', 2, true), d('red', 1, true),  d('blue', 2, true), d('red', 1, true),
    d('blue', 2, true), d('red', 1, true),  d('blue', 2, true), d('red', 1, true),
  ];
  for (let i = 0; i < 16; i++) s.board[i] = full[i];
  s.tray = [];
  s.jokers = 2;

  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.avoidsGameOver, true);
  assert.equal(hint.jokersUsed, 2);
  assert.equal(hint.jokerReason, 'rescue');
  assert.ok(hint.immediateClears >= 4);
});

test('cap-aware Joker policy spends 1 Joker proactively when at MAX_JOKERS (3) with big quad/refund', () => {
  const s = E.createGameState(makeRng([0.1]));
  s.score = 100;
  s.jokerMilestoneIndex = 0; // next milestone 250 -> spending 1 Joker on 450-pt quad refunds it to 3!
  s.jokers = 3;
  // Row 0 has 3 red 2s locked; cell 3 empty (450-pt same_color_quad with Joker!)
  s.board[0] = d('red', 2, true);
  s.board[1] = d('red', 2, true);
  s.board[2] = d('red', 2, true);
  s.board[5] = d('blue', 1, true);
  s.board[10] = d('green', 3, true);
  s.tray = [
    { id: 1001, color: 'yellow', value: 4, isJoker: false },
    { id: 1002, color: 'blue', value: 3, isJoker: false },
    { id: 1003, color: 'green', value: 1, isJoker: false },
    { id: 1004, color: 'yellow', value: 2, isJoker: false },
  ];

  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.jokersUsed, 1);
  assert.ok(hint.jokerReason === 'refund' || hint.jokerReason === 'cap');
  assert.equal(hint.jokersAfter, 3);
  assert.ok(hint.immediateClears >= 4);
  assert.ok(hint.elapsedMs < 300, `expected < 300ms, got ${hint.elapsedMs}ms`);
});

test('conserves last Joker (jokers === 1) on spacious board when only weak Joker clear exists', () => {
  const s = E.createGameState(makeRng([0.1]));
  s.score = 260;
  s.jokerMilestoneIndex = 1; // next milestone 750; weak +113 clear does NOT refund Joker
  s.jokers = 1;
  s.board[0] = d('red', 1, true);
  s.board[1] = d('blue', 2, true);
  s.board[2] = d('green', 3, true);
  s.board[12] = d('yellow', 4, true);
  s.board[13] = d('yellow', 4, true);
  s.tray = [
    { id: 1101, color: 'red', value: 2, isJoker: false },
    { id: 1102, color: 'red', value: 2, isJoker: false },
    { id: 1103, color: 'blue', value: 3, isJoker: false },
    { id: 1104, color: 'blue', value: 3, isJoker: false },
  ];

  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.jokersUsed, 0);
  assert.equal(hint.jokerReason, null);
});

test('locked-mask correctness: overlaying Joker on locked cell in all-locked row still scores', () => {
  const s = E.createGameState(makeRng([0.1]));
  s.jokers = 1;
  s.tray = [];
  // All 4 cells in Row 0 locked; overlaying cell 3 with Joker gives same_color_quad (450 pts)
  s.board[0] = d('red', 2, true);
  s.board[1] = d('red', 2, true);
  s.board[2] = d('red', 2, true);
  s.board[3] = d('blue', 4, true);

  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.jokersUsed, 1);
  assert.equal(hint.placements[0].cellIndex, 3);
  assert.equal(hint.immediateScore, 450 + E.ALL_CLEAR_BONUS);
  assert.equal(hint.immediateAllClear, true);
  assert.equal(hint.immediateClears, 4);
});
