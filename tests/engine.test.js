'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');

const d = (color, value, locked = false) => ({ color, value, isJoker: false, locked });
const J = (locked = false) => ({ color: null, value: null, isJoker: true, locked });

function makeRng(seq) {
  let idx = 0;
  return () => {
    const val = seq[idx % seq.length];
    idx++;
    return val;
  };
}

// Test-only brute-force evaluator over all Joker substitutions (16^j)
const ALL_CONCRETE = [];
for (const color of E.COLORS) {
  for (const value of E.VALUES) {
    ALL_CONCRETE.push({ color, value, isJoker: false, locked: false });
  }
}

function bruteForceEvaluateGroup(cells) {
  const jokerPositions = [];
  for (let i = 0; i < 4; i++) {
    if (cells[i].isJoker) jokerPositions.push(i);
  }
  const j = jokerPositions.length;
  if (j === 0) return E.evaluateGroup(cells);

  const work = cells.slice();
  let best = null;

  const priority = (id) => E.COMBO_DEFS.findIndex((c) => c.id === id);

  function recurse(posIdx) {
    if (posIdx === j) {
      const res = E.evaluateGroup(work);
      if (!res) return;
      if (
        !best ||
        res.basePoints > best.basePoints ||
        (res.basePoints === best.basePoints && priority(res.id) < priority(best.id))
      ) {
        best = res;
      }
      return;
    }
    const cellIdx = jokerPositions[posIdx];
    for (let k = 0; k < ALL_CONCRETE.length; k++) {
      work[cellIdx] = ALL_CONCRETE[k];
      recurse(posIdx + 1);
    }
  }

  recurse(0);
  if (!best) return null;
  return {
    id: best.id,
    basePoints: best.basePoints,
    points: Math.round(best.basePoints * Math.max(0, 1 - 0.25 * j)),
    clears: best.clears,
    jokerCount: j,
  };
}

test('scoring groups geometry: 20 groups, cell 5 in 7, cell 0 in 5', () => {
  assert.equal(E.SCORING_GROUPS.length, 20);
  assert.equal(E.SCORING_GROUPS.filter((g) => g.type === 'row').length, 4);
  assert.equal(E.SCORING_GROUPS.filter((g) => g.type === 'col').length, 4);
  assert.equal(E.SCORING_GROUPS.filter((g) => g.type === 'diag').length, 2);
  assert.equal(E.SCORING_GROUPS.filter((g) => g.type === 'square').length, 9);
  assert.equal(E.SCORING_GROUPS.filter((g) => g.type === 'corners').length, 1);

  const countFor = (idx) => E.SCORING_GROUPS.filter((g) => g.cells.includes(idx)).length;
  assert.equal(countFor(5), 7);
  assert.equal(countFor(6), 7);
  assert.equal(countFor(9), 7);
  assert.equal(countFor(10), 7);
  assert.equal(countFor(0), 5);
  assert.equal(countFor(3), 5);
  assert.equal(countFor(12), 5);
  assert.equal(countFor(15), 5);
});

test('all 12 combos and non-matching hands evaluate accurately', () => {
  const cases = [
    {
      name: 'same_color_quad',
      cells: [d('red', 2), d('red', 2), d('red', 2), d('red', 2)],
      id: 'same_color_quad',
      points: 600,
      clears: true,
    },
    {
      name: 'same_color_straight',
      cells: [d('blue', 4), d('blue', 1), d('blue', 3), d('blue', 2)],
      id: 'same_color_straight',
      points: 300,
      clears: true,
    },
    {
      name: 'four_color_quad',
      cells: [d('red', 3), d('blue', 3), d('green', 3), d('yellow', 3)],
      id: 'four_color_quad',
      points: 200,
      clears: true,
    },
    {
      name: 'four_color_straight',
      cells: [d('red', 1), d('blue', 2), d('green', 3), d('yellow', 4)],
      id: 'four_color_straight',
      points: 150,
      clears: true,
    },
    {
      name: 'same_color_triple',
      cells: [d('green', 4), d('green', 4), d('green', 4), d('red', 1)],
      id: 'same_color_triple',
      points: 60,
      clears: false,
    },
    {
      name: 'four_of_a_kind',
      cells: [d('red', 1), d('red', 1), d('blue', 1), d('green', 1)],
      id: 'four_of_a_kind',
      points: 50,
      clears: false,
    },
    {
      name: 'flush',
      cells: [d('yellow', 1), d('yellow', 1), d('yellow', 2), d('yellow', 3)],
      id: 'flush',
      points: 40,
      clears: false,
    },
    {
      name: 'same_color_two_pair',
      cells: [d('red', 1), d('red', 1), d('blue', 2), d('blue', 2)],
      id: 'same_color_two_pair',
      points: 40,
      clears: false,
    },
    {
      name: 'straight',
      cells: [d('red', 1), d('red', 2), d('blue', 3), d('green', 4)],
      id: 'straight',
      points: 30,
      clears: false,
    },
    {
      name: 'four_colors',
      cells: [d('red', 1), d('blue', 1), d('green', 2), d('yellow', 3)],
      id: 'four_colors',
      points: 15,
      clears: false,
    },
    {
      name: 'three_of_a_kind',
      cells: [d('red', 2), d('blue', 2), d('green', 2), d('red', 4)],
      id: 'three_of_a_kind',
      points: 10,
      clears: false,
    },
    {
      name: 'two_pair',
      cells: [d('red', 1), d('blue', 1), d('green', 4), d('yellow', 4)],
      id: 'four_colors', // 4 colors (15) outranks two pair (10)!
      points: 15,
      clears: false,
    },
    {
      name: 'pure two_pair (3 colors)',
      cells: [d('red', 1), d('blue', 1), d('red', 4), d('green', 4)],
      id: 'two_pair',
      points: 10,
      clears: false,
    },
    {
      name: 'single pair -> null',
      cells: [d('red', 1), d('red', 1), d('blue', 2), d('green', 3)],
      id: null,
    },
  ];

  for (const tc of cases) {
    const res = E.evaluateGroup(tc.cells);
    if (tc.id === null) {
      assert.equal(res, null, `expected null for ${tc.name}`);
    } else {
      assert.ok(res, `expected match for ${tc.name}`);
      assert.equal(res.id, tc.id, `combo id mismatch for ${tc.name}`);
      assert.equal(res.points, tc.points, `points mismatch for ${tc.name}`);
      assert.equal(res.clears, tc.clears, `clears mismatch for ${tc.name}`);
    }
  }
});

test('brute-force Joker cross-check (1 and 2 Jokers, 600+ hands + edges)', () => {
  const rng = makeRng([
    0.11, 0.37, 0.73, 0.91, 0.04, 0.52, 0.68, 0.29, 0.84, 0.17, 0.43, 0.61, 0.95, 0.22,
  ]);
  const randDie = () => {
    const color = E.COLORS[Math.floor(rng() * 4)];
    const value = E.VALUES[Math.floor(rng() * 4)];
    return d(color, value);
  };

  // Specific edge cases with 1 and 2 jokers
  const edges = [
    [d('red', 1), d('red', 1), d('blue', 2), J()],
    [d('red', 1), d('red', 1), d('blue', 1), J()],
    [d('red', 1), d('red', 2), d('red', 3), J()],
    [d('red', 1), d('blue', 2), d('green', 3), J()],
    [d('red', 1), d('blue', 1), d('green', 1), J()],
    [d('red', 1), d('red', 1), d('red', 1), J()],
    [d('red', 1), d('red', 2), d('blue', 2), J()],
    [d('red', 1), d('blue', 1), d('red', 2), J()],
    [d('red', 1), d('red', 1), J(), J()],
    [d('red', 1), d('red', 2), J(), J()],
    [d('red', 1), d('blue', 1), J(), J()],
    [d('red', 1), d('blue', 2), J(), J()],
    [d('red', 1), J(), J(), J()],
  ];

  for (const hand of edges) {
    const fast = E.evaluateGroup(hand);
    const brute = bruteForceEvaluateGroup(hand);
    assert.deepEqual(
      fast && { id: fast.id, points: fast.points, clears: fast.clears },
      brute && { id: brute.id, points: brute.points, clears: brute.clears },
      `mismatch on edge hand ${JSON.stringify(hand)}`
    );
  }

  for (let t = 0; t < 400; t++) {
    const hand1 = [randDie(), randDie(), randDie(), J()];
    const fast1 = E.evaluateGroup(hand1);
    const brute1 = bruteForceEvaluateGroup(hand1);
    assert.deepEqual(
      fast1 && { id: fast1.id, points: fast1.points, clears: fast1.clears },
      brute1 && { id: brute1.id, points: brute1.points, clears: brute1.clears }
    );
  }

  for (let t = 0; t < 200; t++) {
    const hand2 = [randDie(), randDie(), J(), J()];
    const fast2 = E.evaluateGroup(hand2);
    const brute2 = bruteForceEvaluateGroup(hand2);
    assert.deepEqual(
      fast2 && { id: fast2.id, points: fast2.points, clears: brute2.clears },
      brute2 && { id: brute2.id, points: brute2.points, clears: brute2.clears }
    );
  }
});

test('already-locked groups do not re-score; overlapping prime combos clear together + all clear bonus', () => {
  const board = new Array(16).fill(null);
  // Row 0 already locked flush (should NOT re-score)
  board[0] = d('red', 1, true);
  board[1] = d('red', 1, true);
  board[2] = d('red', 2, true);
  board[3] = d('red', 3, true);
  const evalLocked = E.evaluateBoard(board);
  assert.equal(evalLocked.matches.length, 0);
  assert.equal(evalLocked.totalPoints, 0);

  // Overlapping row 0 and col 0 prime combos with one unlocked die at cell 0 -> all clear!
  const state = E.createGameState(makeRng([0.0]));
  state.tray = [{ id: 99, color: 'red', value: 1, isJoker: false }];
  state.board[1] = d('red', 1, true);
  state.board[2] = d('red', 1, true);
  state.board[3] = d('red', 1, true);
  state.board[4] = d('red', 1, true);
  state.board[8] = d('red', 1, true);
  state.board[12] = d('red', 1, true);
  assert.equal(E.placeTrayDie(state, 0, 0).ok, true);

  const res = E.lockAndRoll(state, makeRng([0.1, 0.3, 0.5, 0.7]));
  assert.equal(res.ok, true);
  assert.equal(res.isAllClear, true);
  assert.equal(res.allClearBonus, E.ALL_CLEAR_BONUS);
  assert.equal(res.evalResult.clearedIndices.size, 7);
  // Row 0 (600) + Col 0 (600) = 1200 + 250 all clear = 1450 -> crosses 250 and 750 milestones (2 jokers!)
  assert.equal(res.baseTurnPoints, 1200);
  assert.equal(res.turnPoints, 1450);
  assert.equal(res.jokersEarned, 2);
  assert.equal(state.jokers, 2);
});

test('max joker bonus, return/reset, partial roll (<4 empty), and game over', () => {
  const state = E.createGameState(makeRng([0.1]));
  state.jokers = E.MAX_JOKERS;
  state.score = 240;
  state.jokerMilestoneIndex = 0; // next is 250

  // Place a 4-color quad? No, place 4 red 2s in row 0 -> 600 pts -> crosses 250, 750? (240+600=840 -> crosses 250 & 750, maxJokerBonus twice = +400 -> 1240)
  state.tray = [
    { id: 10, color: 'red', value: 2, isJoker: false },
    { id: 11, color: 'red', value: 2, isJoker: false },
    { id: 12, color: 'red', value: 2, isJoker: false },
    { id: 13, color: 'red', value: 2, isJoker: false },
  ];
  for (let c = 0; c < 4; c++) {
    assert.equal(E.placeTrayDie(state, 0, c).ok, true);
  }
  const res = E.lockAndRoll(state, makeRng([0.2]));
  assert.equal(res.ok, true);
  assert.equal(state.jokers, E.MAX_JOKERS);
  assert.equal(res.jokersEarned, 0);
  assert.equal(res.maxJokerBonusCount, 2);
  assert.equal(state.score, 240 + 600 + 250 + 400);

  // Move, swap, return, reset
  const s2 = E.createGameState(makeRng([0.0, 0.3, 0.6, 0.9]));
  const firstId = s2.tray[0].id;
  const secondId = s2.tray[1].id;
  assert.equal(E.placeTrayDie(s2, 0, 0).ok, true);
  assert.equal(E.placeTrayDie(s2, 0, 1).ok, true);
  assert.equal(E.moveUnlockedDie(s2, 0, 1).swapped, true);
  assert.equal(s2.board[0].id, secondId);
  assert.equal(s2.board[1].id, firstId);
  assert.equal(E.returnUnlockedDie(s2, 0).ok, true);
  assert.equal(s2.board[0], null);
  assert.equal(s2.tray.length, 3);
  assert.equal(E.resetTurnPlacements(s2).returnedCount, 1);
  assert.equal(s2.tray.length, 4);

  // Partial roll when only 2 empty cells remain, and gameOver when 0 remain
  const s3 = E.createGameState(makeRng([0.5]));
  // Fill 14 cells with non-matching alternating pattern
  const pattern = [
    d('red', 1, true), d('blue', 2, true), d('red', 3, true), d('green', 1, true),
    d('green', 4, true), d('yellow', 1, true), d('blue', 4, true), d('yellow', 3, true),
    d('red', 2, true), d('green', 3, true), d('yellow', 2, true), d('red', 4, true),
    d('blue', 1, true), d('yellow', 4, true),
  ];
  for (let i = 0; i < 14; i++) s3.board[i] = pattern[i];
  s3.tray = [
    { id: 201, color: 'green', value: 2, isJoker: false },
    { id: 202, color: 'blue', value: 3, isJoker: false },
  ];
  s3.jokers = 1;
  // Fill cell 14 with a Joker while tray still has 2 dice -> partial lock IS now allowed!
  assert.equal(E.placeJoker(s3, 14).ok, true);
  assert.equal(E.canLockAndRoll(s3), true);
  // Fill cell 15 with tray die -> board full (0 empty) -> can lock
  assert.equal(E.placeTrayDie(s3, 0, 15).ok, true);
  assert.equal(E.canLockAndRoll(s3), true);

  // Return Joker and place both tray dice instead, verify game over (0 jokers, 0 empty)
  assert.equal(E.returnUnlockedDie(s3, 14).ok, true);
  assert.equal(s3.jokers, 1);
  s3.jokers = 0;
  assert.equal(E.placeTrayDie(s3, 0, 14).ok, true);
  const res3 = E.lockAndRoll(s3, makeRng([0.5]));
  assert.equal(res3.ok, true);
  assert.equal(res3.gameOver, true);
  assert.equal(s3.gameOver, true);
  assert.equal(s3.tray.length, 0);

  // Verify partial roll count when 2 empty cells remain (no prime clear triggered)
  const s4 = E.createGameState(makeRng([0.5]));
  for (let i = 0; i < 13; i++) s4.board[i] = { ...pattern[i] };
  s4.tray = [{ id: 301, color: 'green', value: 2, isJoker: false }];
  assert.equal(E.placeTrayDie(s4, 0, 13).ok, true);
  const res4 = E.lockAndRoll(s4, makeRng([0.1, 0.4, 0.7]));
  assert.equal(res4.ok, true);
  assert.equal(res4.evalResult.clearedIndices.size, 0);
  assert.equal(res4.gameOver, false);
  assert.equal(s4.tray.length, 2);
});

test('Joker overlay on existing dice (locked & unlocked), undo/reset/move, reject Joker on Joker', () => {
  const s = E.createGameState(makeRng([0.1]));
  const lockedRed2 = d('red', 2, true);
  const lockedBlue3 = d('blue', 3, true);
  s.board[0] = lockedRed2;
  s.board[1] = d('red', 2, true);
  s.board[2] = d('red', 2, true);
  s.board[3] = lockedBlue3;
  s.jokers = 2;

  // Overlay Joker onto locked die at cell 3 -> completes same_color_quad with 1 Joker (450 pts, clears)
  const ov = E.placeJoker(s, 3);
  assert.equal(ov.ok, true);
  assert.equal(ov.overwrittenLocked, true);
  assert.equal(s.jokers, 1);
  assert.equal(s.board[3].isJoker, true);
  assert.equal(s.board[3].replacedDie.id, lockedBlue3.id);

  // Reject placing second Joker on top of existing Joker
  assert.equal(E.placeJoker(s, 3).ok, false);

  // Reject moving a normal unlocked die onto an overlaid Joker protecting a locked cell
  s.tray = [{ id: 500, color: 'green', value: 1, isJoker: false }];
  assert.equal(E.placeTrayDie(s, 0, 4).ok, true);
  assert.equal(E.moveUnlockedDie(s, 4, 3).ok, false);

  // Returning overlaid Joker restores the original locked die
  assert.equal(E.returnUnlockedDie(s, 3).ok, true);
  assert.equal(s.jokers, 2);
  assert.equal(s.board[3].id, lockedBlue3.id);
  assert.equal(s.board[3].locked, true);

  // Re-overlay onto locked cell 3, then move Joker to locked cell 0 -> restores cell 3, covers cell 0
  assert.equal(E.placeJoker(s, 3).ok, true);
  assert.equal(E.moveUnlockedDie(s, 3, 0).overwrittenLocked, true);
  assert.equal(s.board[3].id, lockedBlue3.id);
  assert.equal(s.board[0].isJoker, true);
  assert.equal(s.board[0].replacedDie.id, lockedRed2.id);

  // resetTurnPlacements restores locked cell 0 and returns normal die at cell 4 to tray
  assert.equal(E.resetTurnPlacements(s).returnedCount, 2);
  assert.equal(s.jokers, 2);
  assert.equal(s.board[0].id, lockedRed2.id);
  assert.equal(s.tray.length, 1);

  // Overlay Joker onto unlocked normal die returns that die to tray
  assert.equal(E.placeTrayDie(s, 0, 5).ok, true);
  assert.equal(s.tray.length, 0);
  const ovUnlocked = E.placeJoker(s, 5);
  assert.equal(ovUnlocked.ok, true);
  assert.equal(ovUnlocked.overwrittenLocked, false);
  assert.equal(s.board[5].isJoker, true);
  assert.equal(s.board[5].replacedDie, null);
  assert.equal(s.tray.length, 1);

  // Move overlaid Joker (currently on locked cell 3) onto unlocked normal die at cell 6 -> restores 3, returns 6 to tray
  assert.equal(E.returnUnlockedDie(s, 5).ok, true);
  assert.equal(E.placeTrayDie(s, 0, 6).ok, true);
  assert.equal(E.placeJoker(s, 3).ok, true);
  const mv = E.moveUnlockedDie(s, 3, 6);
  assert.equal(mv.ok, true);
  assert.equal(mv.returnedDisplaced, true);
  assert.equal(s.board[3].id, lockedBlue3.id);
  assert.equal(s.tray.length, 1);
  assert.equal(s.board[6].isJoker, true);
  assert.equal(s.board[6].replacedDie, null);

  // Confirm locking an overlaid Joker clears replacedDie and scores the prime combo
  assert.equal(E.moveUnlockedDie(s, 6, 3).ok, true);
  const lockRes = E.lockAndRoll(s, makeRng([0.2]));
  assert.equal(lockRes.ok, true);
  assert.equal(lockRes.evalResult.matches[0].combo.id, 'same_color_quad');
  assert.equal(lockRes.evalResult.matches[0].combo.points, 450);
  assert.equal(lockRes.evalResult.clearedIndices.size, 4);
  assert.equal(s.board[3], null);
});

test('partial lock keeps remaining tray dice, does not advance turn, clears space, and rolls when emptied', () => {
  const s = E.createGameState(makeRng([0.1, 0.3, 0.5, 0.7]));
  s.tray = [
    { id: 1, color: 'red', value: 1, isJoker: false },
    { id: 2, color: 'blue', value: 2, isJoker: false },
    { id: 3, color: 'green', value: 3, isJoker: false },
    { id: 4, color: 'yellow', value: 4, isJoker: false },
  ];
  assert.equal(E.placeTrayDie(s, 0, 0).ok, true);
  assert.equal(E.canLockAndRoll(s), true);

  // Partial lock with 1 placed, 3 remaining
  const r1 = E.lockAndRoll(s, makeRng([0.2]));
  assert.equal(r1.ok, true);
  assert.equal(r1.didRoll, false);
  assert.equal(r1.rolledDice.length, 0);
  assert.equal(s.turn, 1);
  assert.equal(s.board[0].locked, true);
  assert.equal(s.tray.length, 3);

  // Place remaining 3 to complete row 0 (four_color_straight = 150, all clear +250 = 400)
  assert.equal(E.placeTrayDie(s, 0, 1).ok, true);
  assert.equal(E.placeTrayDie(s, 0, 2).ok, true);
  assert.equal(E.placeTrayDie(s, 0, 3).ok, true);
  const r2 = E.lockAndRoll(s, makeRng([0.4, 0.6, 0.8, 0.0]));
  assert.equal(r2.ok, true);
  assert.equal(r2.didRoll, true);
  assert.equal(r2.rolledDice.length, 4);
  assert.equal(s.turn, 2);
  assert.equal(r2.isAllClear, true);
  assert.equal(r2.turnPoints, 400);
  assert.equal(s.tray.length, 4);
});

test('full board with Joker triggers rescue mode instead of immediate game over', () => {
  const s = E.createGameState(makeRng([0.5]));
  const full = [
    d('red', 1, true), d('blue', 2, true), d('red', 3, true), d('green', 1, true),
    d('green', 4, true), d('yellow', 1, true), d('blue', 4, true), d('yellow', 3, true),
    d('red', 2, true), d('green', 3, true), d('yellow', 2, true), d('red', 4, true),
    d('blue', 1, true), d('yellow', 4, true), d('green', 2, true),
  ];
  for (let i = 0; i < 15; i++) s.board[i] = full[i];
  s.tray = [{ id: 901, color: 'blue', value: 3, isJoker: false }];
  s.jokers = 1;

  assert.equal(E.placeTrayDie(s, 0, 15).ok, true);
  const r1 = E.lockAndRoll(s, makeRng([0.5]));
  assert.equal(r1.ok, true);
  assert.equal(r1.gameOver, false);
  assert.equal(r1.needsJokerRescue, true);
  assert.equal(s.gameOver, false);

  // Use Joker overlay on cell 15 to rescue the board
  assert.equal(E.placeJoker(s, 15).ok, true);
  const r2 = E.lockAndRoll(s, makeRng([0.5]));
  assert.equal(r2.ok, true);
  // Row 3 [B1, Y4, G2, ★], Col 3 [G1, Y3, R4, ★], and Corners [R1, G1, B1, ★] all clear (8 unique cells)!
  assert.equal(r2.gameOver, false);
  assert.equal(r2.evalResult.clearedIndices.size, 8);
  assert.equal(s.tray.length, 4);
});

test('Deluxe start state preserves Jokers, spawns 4 coins, and Classic remains default', () => {
  const classic = E.createGameState(makeRng([0.1, 0.3, 0.5, 0.7]));
  assert.equal(classic.mode, E.MODES.CLASSIC);
  assert.equal(classic.jokers, 0);
  assert.equal(classic.coins, 0);
  assert.equal(E.countRemainingCoins(classic.coinCells), 0);
  assert.equal(E.canUseDeluxeItem(classic, 'bomb'), false);

  const dx = E.createGameState(makeRng([0.1, 0.3, 0.5, 0.7]), { mode: E.MODES.DELUXE });
  assert.equal(dx.mode, E.MODES.DELUXE);
  assert.equal(dx.jokers, E.DELUXE_START_JOKERS);
  assert.equal(dx.coins, E.DELUXE_START_COINS);
  assert.equal(dx.level, 1);
  assert.equal(E.getLevelMultiplier(dx), 1);
  assert.equal(E.countRemainingCoins(dx.coinCells), 4);
  assert.equal(dx.tray.length, 4);
  // No dice on board yet, so bomb & unlock are not usable yet
  assert.equal(E.canUseDeluxeItem(dx, 'bomb'), false);
  assert.equal(E.canUseDeluxeItem(dx, 'unlock_one'), false);
});

test('Deluxe coin collection on clearing combos only, Level Up board wipe, bonus coin, and multiplier scaling', () => {
  const dx = E.createGameState(makeRng([0.2]), { mode: E.MODES.DELUXE });
  dx.coinCells = new Array(16).fill(false);
  dx.coinCells[0] = true;
  dx.coinCells[1] = true;
  dx.coinCells[5] = true; // 3 coins total

  // Non-clearing combo (flush on row 0) should NOT collect coins at cells 0 & 1
  dx.board[0] = d('red', 1, true);
  dx.board[1] = d('red', 1, true);
  dx.board[2] = d('red', 2, true);
  dx.tray = [{ id: 10, color: 'red', value: 3, isJoker: false }];
  assert.equal(E.placeTrayDie(dx, 0, 3).ok, true);
  const nonClear = E.lockAndRoll(dx, makeRng([0.2]));
  assert.equal(nonClear.ok, true);
  assert.equal(nonClear.coinsCollected, 0);
  assert.equal(dx.coins, E.DELUXE_START_COINS);
  assert.equal(E.countRemainingCoins(dx.coinCells), 3);

  // Now set up clearing combo on row 0 covering coins 0 & 1, leaving coin 5 and a stray locked die at cell 15
  dx.board = new Array(16).fill(null);
  dx.board[0] = d('blue', 1, true);
  dx.board[1] = d('blue', 2, true);
  dx.board[2] = d('blue', 3, true);
  dx.board[15] = d('yellow', 4, true);
  dx.tray = [{ id: 11, color: 'blue', value: 4, isJoker: false }];
  assert.equal(E.placeTrayDie(dx, 0, 3).ok, true);
  const r1 = E.lockAndRoll(dx, makeRng([0.2]));
  assert.equal(r1.ok, true);
  assert.equal(r1.coinsCollected, 2);
  assert.deepEqual(r1.collectedCoinIndices, [0, 1]);
  assert.equal(r1.leveledUp, false);
  assert.equal(dx.coins, E.DELUXE_START_COINS + 2);
  assert.equal(E.countRemainingCoins(dx.coinCells), 1);
  assert.ok(dx.board[15] !== null);

  // Collect the final coin at cell 5 -> triggers Level Up to LV.2, wipes cell 15, awards +1 bonus coin, spawns 5 coins
  dx.board[4] = d('green', 2, true);
  dx.board[5] = d('green', 2, true);
  dx.board[6] = d('green', 2, true);
  dx.tray = [{ id: 12, color: 'green', value: 2, isJoker: false }];
  assert.equal(E.placeTrayDie(dx, 0, 7).ok, true);
  const r2 = E.lockAndRoll(dx, makeRng([0.1, 0.3, 0.5, 0.7, 0.9]));
  assert.equal(r2.ok, true);
  assert.equal(r2.coinsCollected, 1);
  assert.equal(r2.leveledUp, true);
  assert.equal(r2.newLevel, 2);
  assert.equal(r2.levelBonusCoins, E.DELUXE_LEVEL_BONUS_COINS);
  assert.deepEqual(r2.levelUpWipedIndices, [15]);
  assert.equal(dx.board[15], null);
  assert.equal(dx.level, 2);
  assert.equal(E.getLevelMultiplier(dx), 1.25);
  assert.equal(dx.coins, E.DELUXE_START_COINS + 2 + 1 + E.DELUXE_LEVEL_BONUS_COINS);
  assert.equal(E.countRemainingCoins(dx.coinCells), 5); // getDeluxeCoinCountForLevel(2) === 5

  // Verify 1.25x multiplier applies to combo points AND ALL CLEAR bonus on LV.2
  dx.board = new Array(16).fill(null);
  dx.board[0] = d('red', 1, true);
  dx.board[1] = d('blue', 1, true);
  dx.board[2] = d('green', 1, true);
  dx.tray = [{ id: 13, color: 'yellow', value: 1, isJoker: false }];
  assert.equal(E.placeTrayDie(dx, 0, 3).ok, true);
  const r3 = E.lockAndRoll(dx, makeRng([0.2]));
  assert.equal(r3.ok, true);
  assert.equal(r3.multiplier, 1.25);
  assert.equal(r3.baseTurnPoints, Math.round(200 * 1.25)); // 250
  assert.equal(r3.allClearBonus, Math.round(250 * 1.25)); // 313
  // Also crosses 1500 milestone at MAX_JOKERS (1 start + 2 earned), awarding +200 MAX_JOKER_BONUS
  assert.equal(r3.maxJokerBonusCount, 1);
  assert.equal(r3.turnPoints, 250 + 313 + E.MAX_JOKER_BONUS);
});

test('Deluxe Bomb and Cross Bomb blast dice, do not collect coins, and auto-roll on full-board rescue', () => {
  const dx = E.createGameState(makeRng([0.2]), { mode: E.MODES.DELUXE });
  dx.coins = 10;
  dx.coinCells = new Array(16).fill(false);
  dx.coinCells[5] = true;

  dx.board[1] = d('red', 1, true);
  dx.board[4] = d('blue', 2, true);
  dx.board[5] = d('green', 3, true);
  dx.board[6] = d('yellow', 4, true);
  dx.board[9] = d('red', 4, true);
  dx.board[10] = d('blue', 1, true);

  // Single bomb on cell 10
  const b1 = E.useDeluxeItem(dx, 'bomb', 10, makeRng([0.3]));
  assert.equal(b1.ok, true);
  assert.equal(b1.blasted.length, 1);
  assert.equal(dx.board[10], null);
  assert.equal(dx.coins, 8);
  assert.equal(b1.didRoll, false);

  // Cross bomb on center cell 5 blasts 1, 4, 5, 6, 9 (5 dice) and does NOT collect coin at cell 5
  const b2 = E.useDeluxeItem(dx, 'cross_bomb', 5, makeRng([0.3]));
  assert.equal(b2.ok, true);
  assert.equal(b2.blasted.length, 5);
  assert.equal(dx.board[1], null);
  assert.equal(dx.board[4], null);
  assert.equal(dx.board[5], null);
  assert.equal(dx.board[6], null);
  assert.equal(dx.board[9], null);
  assert.equal(dx.coinCells[5], true); // Coin still sits on cell 5
  assert.equal(dx.coins, 3);

  // Full board rescue via Bomb when tray is empty -> auto-rolls 1 die and advances turn
  const full = [
    d('red', 1, true), d('blue', 2, true), d('red', 3, true), d('green', 1, true),
    d('green', 4, true), d('yellow', 1, true), d('blue', 4, true), d('yellow', 3, true),
    d('red', 2, true), d('green', 3, true), d('yellow', 2, true), d('red', 4, true),
    d('blue', 1, true), d('yellow', 4, true), d('green', 2, true),
  ];
  dx.board = full.concat([null]);
  dx.jokers = 0;
  dx.coins = 2;
  dx.tray = [{ id: 801, color: 'blue', value: 3, isJoker: false }];
  assert.equal(E.placeTrayDie(dx, 0, 15).ok, true);
  const fullRes = E.lockAndRoll(dx, makeRng([0.5]));
  assert.equal(fullRes.ok, true);
  assert.equal(fullRes.gameOver, false);
  assert.equal(fullRes.needsJokerRescue, false);
  assert.equal(fullRes.needsItemRescue, true);

  const prevTurn = dx.turn;
  const rescue = E.useDeluxeItem(dx, 'bomb', 15, makeRng([0.4]));
  assert.equal(rescue.ok, true);
  assert.equal(rescue.didRoll, true);
  assert.equal(rescue.rolledDice.length, 1);
  assert.equal(dx.tray.length, 1);
  assert.equal(dx.turn, prevTurn + 1);
  assert.equal(dx.coins, 0);

  // With 0 jokers and 0 coins, filling the last cell triggers Game Over
  dx.tray = [{ id: 802, color: 'blue', value: 3, isJoker: false }];
  assert.equal(E.placeTrayDie(dx, 0, 15).ok, true);
  const goRes = E.lockAndRoll(dx, makeRng([0.5]));
  assert.equal(goRes.ok, true);
  assert.equal(goRes.gameOver, true);
  assert.equal(dx.gameOver, true);
});

test('Deluxe Unlock and Cross Unlock allow moving/swapping locked dice without overflowing tray', () => {
  const dx = E.createGameState(makeRng([0.2]), { mode: E.MODES.DELUXE });
  dx.coins = 10;
  dx.jokers = 1;
  dx.board[0] = { id: 401, color: 'red', value: 1, isJoker: false, locked: true };
  dx.board[1] = { id: 402, color: 'blue', value: 2, isJoker: false, locked: true };
  dx.board[4] = { id: 403, color: 'green', value: 3, isJoker: false, locked: true };
  dx.tray = [{ id: 404, color: 'yellow', value: 4, isJoker: false }];

  // Unlock single cell 0
  const u1 = E.useDeluxeItem(dx, 'unlock_one', 0);
  assert.equal(u1.ok, true);
  assert.deepEqual(u1.unlockedIndices, [0]);
  assert.equal(dx.board[0].locked, false);
  assert.equal(dx.board[0].unlockedByItem, true);
  assert.equal(dx.coins, 8);

  // returnUnlockedDie must reject unlockedByItem so tray never overflows
  assert.equal(E.returnUnlockedDie(dx, 0).ok, false);
  assert.equal(dx.tray.length, 1);

  // Place tray die on cell 2, then resetTurnPlacements should only return cell 2, keeping cell 0 unlocked on board
  assert.equal(E.placeTrayDie(dx, 0, 2).ok, true);
  assert.equal(E.countReturnableDice(dx.board), 1);
  assert.equal(E.resetTurnPlacements(dx).returnedCount, 1);
  assert.equal(dx.tray.length, 1);
  assert.equal(dx.board[0].id, 401);
  assert.equal(dx.board[0].unlockedByItem, true);

  // Move unlocked die from cell 0 to empty cell 3
  assert.equal(E.moveUnlockedDie(dx, 0, 3).ok, true);
  assert.equal(dx.board[0], null);
  assert.equal(dx.board[3].id, 401);

  // Cross unlock around cell 0 unlocks locked neighbors 1 and 4
  const u2 = E.useDeluxeItem(dx, 'unlock_cross', 0);
  assert.equal(u2.ok, true);
  assert.deepEqual(u2.unlockedIndices.sort((a, b) => a - b), [1, 4]);
  assert.equal(dx.coins, 4);

  // Swap unlocked cell 1 with unlocked cell 4
  const sw = E.moveUnlockedDie(dx, 1, 4);
  assert.equal(sw.ok, true);
  assert.equal(sw.swapped, true);
  assert.equal(dx.board[1].id, 403);
  assert.equal(dx.board[4].id, 402);

  // Overlaying Joker onto unlockedByItem die preserves it in replacedDie and restores on undo
  assert.equal(E.placeJoker(dx, 1).ok, true);
  assert.equal(dx.board[1].isJoker, true);
  assert.equal(dx.board[1].replacedDie.id, 403);
  assert.equal(E.returnUnlockedDie(dx, 1).ok, true);
  assert.equal(dx.board[1].id, 403);
  assert.equal(dx.board[1].unlockedByItem, true);
  assert.equal(dx.jokers, 1);

  // Locking relocks all unlockedByItem dice and clears unlockedByItem flag
  const locked = E.lockAndRoll(dx, makeRng([0.5]));
  assert.equal(locked.ok, true);
  assert.equal(dx.board[1].locked, true);
  assert.equal(dx.board[1].unlockedByItem, false);
  assert.equal(dx.board[3].locked, true);
  assert.equal(dx.board[3].unlockedByItem, false);
  assert.equal(dx.board[4].locked, true);
  assert.equal(dx.board[4].unlockedByItem, false);
});

