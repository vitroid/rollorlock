'use strict';

const E = require('../js/engine.js');
const H = require('../js/hint.js');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function playOneGame(seed, jokerValues) {
  const rng = mulberry32(seed);
  const state = E.createGameState(rng);
  let jokersUsedTotal = 0;
  let maxJokerBonusTotal = 0;
  let steps = 0;

  while (!state.gameOver && steps < 250) {
    steps++;
    const hint = H.computeHint(state, { jokerValues, sampleCount: 16 });
    if (!hint || !hint.ok) break;

    // Apply placements (Jokers first, then tray dice matched by die.id)
    for (const p of hint.placements) {
      if (p.isJoker) {
        const res = E.placeJoker(state, p.cellIndex);
        if (res.ok) jokersUsedTotal++;
      } else {
        const idx = state.tray.findIndex((t) => t.id === p.die.id);
        if (idx >= 0) E.placeTrayDie(state, idx, p.cellIndex);
      }
    }

    if (!E.canLockAndRoll(state)) break;
    const res = E.lockAndRoll(state, rng);
    if (!res.ok) break;
    maxJokerBonusTotal += res.maxJokerBonusCount || 0;
  }

  return {
    score: state.score,
    turns: state.turn,
    cleared: state.totalCleared,
    jokersUsedTotal,
    maxJokerBonusTotal,
  };
}

const POLICIES = [
  { name: 'Pure Conserv+Refund [0,5000,9000,12000]', jokerValues: [0, 5000, 9000, 12000] },
  { name: 'Conserve1&2,3rd(def)[0,2000,3500, 3800]', jokerValues: [0, 2000, 3500, 3800] },
  { name: 'Emergency-only      [0,2000,3500, 4800]', jokerValues: [0, 2000, 3500, 4800] },
  { name: 'Balanced            [0, 480, 780,  960]', jokerValues: [0, 480, 780, 960] },
  { name: 'Aggressive          [0, 150, 250,  300]', jokerValues: [0, 150, 250, 300] },
];

const NUM_GAMES = 20;
console.log(`Running ${NUM_GAMES} seeded games per Joker policy...\n`);

for (const policy of POLICIES) {
  const start = Date.now();
  const scores = [];
  let sumTurns = 0;
  let sumJokers = 0;
  let sumMaxBonus = 0;

  for (let g = 0; g < NUM_GAMES; g++) {
    const res = playOneGame(1000 + g * 97, policy.jokerValues);
    scores.push(res.score);
    sumTurns += res.turns;
    sumJokers += res.jokersUsedTotal;
    sumMaxBonus += res.maxJokerBonusTotal;
  }

  scores.sort((a, b) => a - b);
  const avg = Math.round(scores.reduce((a, b) => a + b, 0) / NUM_GAMES);
  const median = scores[Math.floor(NUM_GAMES / 2)];
  const max = scores[NUM_GAMES - 1];
  const min = scores[0];
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);

  console.log(
    `${policy.name} | avg: ${String(avg).padStart(5)} | med: ${String(median).padStart(5)} | min: ${String(min).padStart(5)} | max: ${String(max).padStart(5)} | turns: ${(sumTurns / NUM_GAMES).toFixed(1)} | ★used: ${(sumJokers / NUM_GAMES).toFixed(1)} | ★MAXbonus: ${(sumMaxBonus / NUM_GAMES).toFixed(2)} | ${elapsed}s`
  );
}
