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

  // Optimal play discovered by hint: place yellow 1 (402) at cell 3 FIRST to clear the yellow
  // anti-diagonal (3,6,9,12 = 300+60=360 pts) while KEEPING row 0 intact so remaining red 2 (401)
  // immediately completes same_color_quad in row 0 for a massive chain!
  const hint = H.computeHint(s);
  assert.equal(hint.ok, true);
  assert.equal(hint.avoidsGameOver, true);
  assert.equal(hint.isPartialLock, true);
  assert.equal(hint.placements[0].cellIndex, 3);
  assert.equal(hint.placements[0].die.id, 402);
  assert.ok(hint.immediateClears >= 4);
  assert.ok(hint.nextExpectedScore > 600);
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
