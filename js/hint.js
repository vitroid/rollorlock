(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./engine.js'));
  } else {
    root.LockNRollHint = factory(root.LockNRollEngine);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (E) {
  'use strict';

  const BOARD_CELLS = 16;
  const JOKER_CODE = 16;
  const ALL_CLEAR_BONUS = E.ALL_CLEAR_BONUS;
  const COLOR_TO_IDX = { red: 0, blue: 1, green: 2, yellow: 3 };
  const POP4 = new Uint8Array([0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4]);

  // Flat 20 groups: 4 indices each
  const GROUPS_20 = E.SCORING_GROUPS.map((g) => Int8Array.from(g.cells));

  // Cell -> list of group indices (0..19)
  const CELL_TO_GROUPS = Array.from({ length: BOARD_CELLS }, () => []);
  for (let gi = 0; gi < GROUPS_20.length; gi++) {
    for (let k = 0; k < 4; k++) {
      CELL_TO_GROUPS[GROUPS_20[gi][k]].push(gi);
    }
  }

  // Exact order-statistic weights for max of r i.i.d. draws over 16 uniform outcomes
  // MAX_WEIGHTS[r][i] = ((i + 1) / 16)^r - (i / 16)^r
  const MAX_WEIGHTS = [null];
  for (let r = 1; r <= 4; r++) {
    const w = new Float64Array(16);
    for (let i = 0; i < 16; i++) {
      w[i] = Math.pow((i + 1) / 16, r) - Math.pow(i / 16, r);
    }
    MAX_WEIGHTS.push(w);
  }

  // D4 dihedral symmetry permutations of the 4x4 board
  function buildD4Symmetries() {
    const syms = [];
    for (let flip = 0; flip < 2; flip++) {
      for (let rot = 0; rot < 4; rot++) {
        const perm = new Int8Array(16);
        for (let r = 0; r < 4; r++) {
          for (let c = 0; c < 4; c++) {
            let nr = r;
            let nc = flip ? 3 - c : c;
            for (let t = 0; t < rot; t++) {
              const tr = nc;
              const tc = 3 - nr;
              nr = tr;
              nc = tc;
            }
            perm[r * 4 + c] = nr * 4 + nc;
          }
        }
        syms.push(perm);
      }
    }
    return syms;
  }

  const D4_SYMS = buildD4Symmetries();

  // Returns packed integer: (points << 1) | (clears ? 1 : 0)
  function evaluateGroupFast(a, b, c, d) {
    if (a < 0 || b < 0 || c < 0 || d < 0) return 0;

    // Fast path: no Jokers (most common in search & simulation)
    if (a < 16 && b < 16 && c < 16 && d < 16) {
      const cMask = (1 << (a >> 2)) | (1 << (b >> 2)) | (1 << (c >> 2)) | (1 << (d >> 2));
      const vMask = (1 << (a & 3)) | (1 << (b & 3)) | (1 << (c & 3)) | (1 << (d & 3));
      const dc = POP4[cMask];
      const dv = POP4[vMask];

      if (dc === 1 && dv === 1) return (600 << 1) | 1; // same_color_quad
      if (dc === 1 && dv === 4) return (300 << 1) | 1; // same_color_straight
      if (dc === 4 && dv === 1) return (200 << 1) | 1; // four_color_quad
      if (dc === 4 && dv === 4) return (150 << 1) | 1; // four_color_straight

      // same_color_triple (3 exact same color+value)
      if (
        (a === b && (b === c || b === d)) ||
        (a === c && c === d) ||
        (b === c && c === d)
      ) {
        return 60 << 1;
      }
      if (dv === 1) return 50 << 1; // four_of_a_kind
      if (dc === 1) return 40 << 1; // flush
      // same_color_two_pair
      if ((a === b && c === d) || (a === c && b === d) || (a === d && b === c)) {
        return 40 << 1;
      }
      if (dv === 4) return 30 << 1; // straight
      if (dc === 4) return 15 << 1; // four_colors

      const va = a & 3;
      const vb = b & 3;
      const vc = c & 3;
      const vd = d & 3;
      if (
        (va === vb && (vb === vc || vb === vd)) ||
        (va === vc && vc === vd) ||
        (vb === vc && vc === vd)
      ) {
        return 10 << 1; // three_of_a_kind
      }
      if ((va === vb && vc === vd) || (va === vc && vb === vd) || (va === vd && vb === vc)) {
        return 10 << 1; // two_pair
      }
      return 0;
    }

    // Slow path: 1+ Jokers
    let j = 0;
    let cMask = 0;
    let vMask = 0;
    const concretes = [];
    const arr = [a, b, c, d];
    for (let i = 0; i < 4; i++) {
      const code = arr[i];
      if (code === JOKER_CODE) {
        j++;
      } else {
        concretes.push(code);
        cMask |= 1 << (code >> 2);
        vMask |= 1 << (code & 3);
      }
    }

    const n = concretes.length;
    const dc = POP4[cMask];
    const dv = POP4[vMask];

    let maxPair = 0;
    let maxVal = 0;
    for (let i = 0; i < n; i++) {
      let pc = 1;
      let vc = 1;
      const vi = concretes[i] & 3;
      for (let k = i + 1; k < n; k++) {
        if (concretes[k] === concretes[i]) pc++;
        if ((concretes[k] & 3) === vi) vc++;
      }
      if (pc > maxPair) maxPair = pc;
      if (vc > maxVal) maxVal = vc;
    }

    let base = 0;
    let clears = 0;

    if (dc <= 1 && dv <= 1) {
      base = 600;
      clears = 1;
    } else if (dc <= 1 && dv === n) {
      base = 300;
      clears = 1;
    } else if (dc === n && dv <= 1) {
      base = 200;
      clears = 1;
    } else if (dc === n && dv === n) {
      base = 150;
      clears = 1;
    } else if (maxPair + j >= 3) {
      base = 60;
    } else if (dv <= 1) {
      base = 50;
    } else if (dc <= 1) {
      base = 40;
    } else if (dv === n) {
      base = 30;
    } else if (dc === n) {
      base = 15;
    } else if (maxVal + j >= 3) {
      base = 10;
    }

    if (base === 0) return 0;
    const mult = Math.max(0, 1 - 0.25 * j);
    const pts = Math.round(base * mult);
    return (pts << 1) | clears;
  }

  function popcount16(mask) {
    return POP4[mask & 15] + POP4[(mask >> 4) & 15] + POP4[(mask >> 8) & 15] + POP4[(mask >> 12) & 15];
  }

  function evaluateBoardFast(boardCodes, lockedMask) {
    let totalPoints = 0;
    let clearedMask = 0;

    for (let gi = 0; gi < 20; gi++) {
      const g = GROUPS_20[gi];
      const i0 = g[0];
      const i1 = g[1];
      const i2 = g[2];
      const i3 = g[3];
      const c0 = boardCodes[i0];
      const c1 = boardCodes[i1];
      const c2 = boardCodes[i2];
      const c3 = boardCodes[i3];
      if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) continue;

      const gm = (1 << i0) | (1 << i1) | (1 << i2) | (1 << i3);
      if ((lockedMask & gm) === gm) continue;

      const packed = evaluateGroupFast(c0, c1, c2, c3);
      if (packed !== 0) {
        totalPoints += packed >> 1;
        if (packed & 1) {
          clearedMask |= gm;
        }
      }
    }

    const clearedCount = clearedMask ? popcount16(clearedMask) : 0;
    let isAllClear = false;
    if (clearedMask !== 0) {
      isAllClear = true;
      for (let i = 0; i < BOARD_CELLS; i++) {
        if (boardCodes[i] >= 0 && (clearedMask & (1 << i)) === 0) {
          isAllClear = false;
          break;
        }
      }
    }

    return { totalPoints, clearedMask, clearedCount, isAllClear };
  }

  function hasNonJoker(boardCodes) {
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (boardCodes[i] >= 0 && boardCodes[i] < JOKER_CODE) return true;
    }
    return false;
  }

  function dieToCode(die) {
    if (!die) return -1;
    if (die.isJoker) return JOKER_CODE;
    return COLOR_TO_IDX[die.color] * 4 + (die.value - 1);
  }

  function encodeState(state) {
    const boardCodes = new Int8Array(BOARD_CELLS);
    let lockedMask = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      const cell = state.board[i];
      if (!cell) {
        boardCodes[i] = -1;
      } else {
        boardCodes[i] = dieToCode(cell);
        if (cell.locked) lockedMask |= 1 << i;
      }
    }
    return { boardCodes, lockedMask };
  }

  function getStabilizerSyms(boardCodes, lockedMask) {
    const stab = [];
    for (let s = 0; s < D4_SYMS.length; s++) {
      const perm = D4_SYMS[s];
      let ok = true;
      for (let i = 0; i < BOARD_CELLS; i++) {
        const j = perm[i];
        if (boardCodes[i] !== boardCodes[j]) {
          ok = false;
          break;
        }
        const li = (lockedMask >> i) & 1;
        const lj = (lockedMask >> j) & 1;
        if (li !== lj) {
          ok = false;
          break;
        }
      }
      if (ok) stab.push(perm);
    }
    return stab;
  }

  function getOrbitReps(emptyCells, stab) {
    if (stab.length <= 1) return emptyCells.slice();
    const seen = new Uint8Array(BOARD_CELLS);
    const reps = [];
    for (let idx = 0; idx < emptyCells.length; idx++) {
      const cell = emptyCells[idx];
      if (seen[cell]) continue;
      reps.push(cell);
      for (let s = 0; s < stab.length; s++) {
        seen[stab[s][cell]] = 1;
      }
    }
    return reps;
  }

  // Reusable scratch arrays for analytical potential (zero GC pressure)
  const _score16 = new Float64Array(16);
  const _hasReach = new Uint8Array(BOARD_CELLS);

  // Analytical next-roll potential for a post-lock, post-clear board
  function computeAnalyticalPotential(postBoard, emptyAfter) {
    if (emptyAfter <= 0) return -10000;
    const r = emptyAfter < 4 ? emptyAfter : 4;
    const weights = MAX_WEIGHTS[r];

    let potential = emptyAfter * 10; // value keeping board open
    _hasReach.fill(0);

    // Track 3-filled (1-away) groups by their single empty cell
    let twoFilledPotential = 0;
    let deadThreePenalty = 0;
    let emptyGroupBonus = 0;

    for (let gi = 0; gi < 20; gi++) {
      const g = GROUPS_20[gi];
      let filled = 0;
      let emptyCell = -1;
      let cMask = 0;
      let vMask = 0;
      let hasJoker = false;

      for (let k = 0; k < 4; k++) {
        const idx = g[k];
        const code = postBoard[idx];
        if (code < 0) {
          emptyCell = idx;
        } else {
          filled++;
          if (code === JOKER_CODE) {
            hasJoker = true;
          } else {
            cMask |= 1 << (code >> 2);
            vMask |= 1 << (code & 3);
          }
        }
      }

      if (filled === 3) {
        _hasReach[emptyCell] = 1;
        const dc = POP4[cMask];
        const dv = POP4[vMask];
        // Penalize "dead 3" groups that cannot possibly clear with any single normal die
        if (!hasJoker && dc === 2 && dv === 2) {
          deadThreePenalty += 4;
        } else if (!hasJoker && ((dc === 2 && dv === 3) || (dc === 3 && dv === 2))) {
          deadThreePenalty += 3;
        }
      } else if (filled === 2) {
        const dc = POP4[cMask];
        const dv = POP4[vMask];
        let p = 0;
        if (hasJoker) {
          p = 35;
        } else if (dc === 1 && dv === 1) {
          // 1/256 for 600 + 80
          p = 680 / 256;
        } else if (dc === 1 && dv === 2) {
          // 2/256 for 300 + 80
          p = (2 * 380) / 256;
        } else if (dc === 2 && dv === 1) {
          // 2/256 for 200 + 80
          p = (2 * 280) / 256;
        } else if (dc === 2 && dv === 2) {
          // 4/256 for 150 + 80
          p = (4 * 230) / 256;
        }
        // Scale for number of dice we get to draw next turn
        const scale = r >= 2 ? 4.2 : 0.8;
        twoFilledPotential += p * scale;
      } else if (filled === 0) {
        emptyGroupBonus += 0.35;
      }
    }

    let oneAwayEV = 0;
    for (let c = 0; c < BOARD_CELLS; c++) {
      if (!_hasReach[c]) continue;
      const adj = CELL_TO_GROUPS[c];
      let primeOuts = 0;

      for (let d = 0; d < 16; d++) {
        let sumPts = 0;
        let clearedMask = 0;
        for (let a = 0; a < adj.length; a++) {
          const g = GROUPS_20[adj[a]];
          const i0 = g[0];
          const i1 = g[1];
          const i2 = g[2];
          const i3 = g[3];
          const c0 = i0 === c ? d : postBoard[i0];
          if (c0 < 0) continue;
          const c1 = i1 === c ? d : postBoard[i1];
          if (c1 < 0) continue;
          const c2 = i2 === c ? d : postBoard[i2];
          if (c2 < 0) continue;
          const c3 = i3 === c ? d : postBoard[i3];
          if (c3 < 0) continue;

          const packed = evaluateGroupFast(c0, c1, c2, c3);
          if (packed !== 0) {
            sumPts += packed >> 1;
            if (packed & 1) {
              clearedMask |= (1 << i0) | (1 << i1) | (1 << i2) | (1 << i3);
            }
          }
        }
        if (clearedMask !== 0) {
          primeOuts++;
          sumPts += popcount16(clearedMask) * 32;
        }
        _score16[d] = sumPts;
      }

      // Insertion sort 16 floats ascending
      for (let i = 1; i < 16; i++) {
        const key = _score16[i];
        let j = i - 1;
        while (j >= 0 && _score16[j] > key) {
          _score16[j + 1] = _score16[j];
          j--;
        }
        _score16[j + 1] = key;
      }

      let cellEV = 0;
      for (let i = 0; i < 16; i++) {
        cellEV += _score16[i] * weights[i];
      }
      const clearProb = 1 - Math.pow(1 - primeOuts / 16, r);
      oneAwayEV += cellEV + clearProb * 45;
    }

    return potential + oneAwayEV + twoFilledPotential + emptyGroupBonus - deadThreePenalty;
  }

  // Deterministic PRNG seeded by board + tray + turn
  function makeSeed(boardCodes, trayCodes, turn) {
    let h = 2166136261 ^ (turn * 16777619);
    for (let i = 0; i < 16; i++) {
      h = Math.imul(h ^ (boardCodes[i] + 2), 16777619);
    }
    for (let i = 0; i < trayCodes.length; i++) {
      h = Math.imul(h ^ (trayCodes[i] + 17), 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Fast greedy placement of a sequence of dice onto a locked board for Stage-2 roll simulation
  function simulateGreedyPlace(startBoard, diceCodes, count) {
    const work = new Int8Array(startBoard);
    let lockedMask = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (work[i] >= 0) lockedMask |= 1 << i;
    }

    for (let k = 0; k < count; k++) {
      const d = diceCodes[k];
      let bestCell = -1;
      let bestKey = -1e9;

      for (let c = 0; c < BOARD_CELLS; c++) {
        if (work[c] >= 0) continue;
        work[c] = d;
        const adj = CELL_TO_GROUPS[c];
        let clears = 0;
        let pts = 0;
        let reachScore = 0;

        for (let a = 0; a < adj.length; a++) {
          const g = GROUPS_20[adj[a]];
          const c0 = work[g[0]];
          const c1 = work[g[1]];
          const c2 = work[g[2]];
          const c3 = work[g[3]];
          if (c0 >= 0 && c1 >= 0 && c2 >= 0 && c3 >= 0) {
            const packed = evaluateGroupFast(c0, c1, c2, c3);
            if (packed !== 0) {
              pts += packed >> 1;
              if (packed & 1) clears += 4;
            }
          } else {
            let filled = 0;
            let cm = 0;
            let vm = 0;
            for (let m = 0; m < 4; m++) {
              const code = work[g[m]];
              if (code >= 0 && code < JOKER_CODE) {
                filled++;
                cm |= 1 << (code >> 2);
                vm |= 1 << (code & 3);
              }
            }
            const dc = POP4[cm];
            const dv = POP4[vm];
            if ((dc === 1 || dc === filled) && (dv === 1 || dv === filled)) {
              reachScore += filled === 3 ? 28 : filled === 2 ? 7 : 1;
            } else {
              reachScore -= filled === 3 ? 5 : 1;
            }
          }
        }

        const key = clears * 200 + pts * 2.5 + reachScore;
        if (key > bestKey) {
          bestKey = key;
          bestCell = c;
        }
        work[c] = -1;
      }

      if (bestCell < 0) break;
      work[bestCell] = d;
    }

    const ev = evaluateBoardFast(work, lockedMask);
    const totalScore = ev.totalPoints + (ev.isAllClear ? ALL_CLEAR_BONUS : 0);
    return {
      score: totalScore,
      clears: ev.clearedCount,
      clearedMask: ev.clearedMask,
      work,
    };
  }

  function simulateNextRolls(postBoard, emptyAfter, samples, remainingTray) {
    let baseBoard = postBoard;
    let baseEmpty = emptyAfter;
    let extraScore = 0;
    let extraClears = 0;

    if (remainingTray && remainingTray.length > 0 && baseEmpty > 0) {
      const remCount = Math.min(remainingTray.length, baseEmpty);
      const remRes = simulateGreedyPlace(postBoard, remainingTray, remCount);
      extraScore = remRes.score;
      extraClears = remRes.clears;
      baseBoard = remRes.work;
      if (remRes.clearedMask !== 0) {
        for (let i = 0; i < BOARD_CELLS; i++) {
          if ((remRes.clearedMask & (1 << i)) !== 0) baseBoard[i] = -1;
        }
      }
      baseEmpty = 0;
      for (let i = 0; i < BOARD_CELLS; i++) {
        if (baseBoard[i] < 0) baseEmpty++;
      }
    }

    if (baseEmpty <= 0) {
      return {
        nextExpectedScore: extraScore,
        nextExpectedClears: extraClears,
        nextClearChance: extraClears > 0 ? 1 : 0,
      };
    }

    const r = Math.min(4, baseEmpty);
    const sCount = samples.length;
    let sumScore = 0;
    let sumClears = 0;
    let clearHits = 0;

    for (let s = 0; s < sCount; s++) {
      const res = simulateGreedyPlace(baseBoard, samples[s], r);
      sumScore += res.score;
      sumClears += res.clears;
      if (res.clears > 0) clearHits++;
    }

    return {
      nextExpectedScore: extraScore + sumScore / sCount,
      nextExpectedClears: extraClears + sumClears / sCount,
      nextClearChance: clearHits / sCount,
    };
  }

  // Group identical tray dice so duplicate permutations aren't repeated
  function groupTrayByCode(tray) {
    const map = new Map();
    for (let i = 0; i < tray.length; i++) {
      const code = dieToCode(tray[i]);
      if (!map.has(code)) {
        map.set(code, { code, indices: [], dies: [] });
      }
      const entry = map.get(code);
      entry.indices.push(i);
      entry.dies.push(tray[i]);
    }
    // Larger duplicate groups first for earlier symmetry/duplicate pruning
    return Array.from(map.values()).sort((a, b) => b.indices.length - a.indices.length || a.code - b.code);
  }

  function insertTopK(list, cand, k, cmp) {
    if (list.length >= k && cmp(cand, list[list.length - 1]) >= 0) return;
    let pos = list.length;
    while (pos > 0 && cmp(cand, list[pos - 1]) < 0) {
      pos--;
    }
    list.splice(pos, 0, cand);
    if (list.length > k) list.pop();
  }

  function compareStage1(a, b) {
    if (a.avoidsGameOver !== b.avoidsGameOver) return a.avoidsGameOver ? -1 : 1;
    if (a.immediateClears !== b.immediateClears) return b.immediateClears - a.immediateClears;
    return b.stage1Score - a.stage1Score;
  }

  function compareStage1Partial(a, b) {
    if (a.avoidsGameOver !== b.avoidsGameOver) return a.avoidsGameOver ? -1 : 1;
    if (a.immediateClears !== b.immediateClears) return b.immediateClears - a.immediateClears;
    return b.stage1Score - a.stage1Score;
  }

  function computeHint(state, options = {}) {
    const startMs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    if (!state || state.gameOver) return { ok: false, reason: 'game_over' };

    const { boardCodes, lockedMask } = encodeState(state);
    const emptyCells = [];
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (boardCodes[i] < 0) emptyCells.push(i);
    }

    if (state.tray.length === 0) {
      const unlocked = E.countUnlockedDice(state.board);
      return { ok: false, reason: unlocked > 0 ? 'all_placed' : 'no_tray' };
    }
    if (emptyCells.length === 0) {
      return { ok: false, reason: 'board_full' };
    }

    const topK = options.topK || 24;
    const sampleCount = options.sampleCount || 40;
    const targetCount = Math.min(state.tray.length, emptyCells.length);
    const trayCodes = state.tray.map(dieToCode);
    const stab = getStabilizerSyms(boardCodes, lockedMask);
    const orbitReps = getOrbitReps(emptyCells, stab);
    const orbitRepSet = new Set(orbitReps);

    const hasJokerInHand = state.jokers > 0;
    const fullTop = [];
    const partialTop = [];
    let evaluatedCount = 0;

    const workBoard = new Int8Array(boardCodes);
    const postBoard = new Int8Array(BOARD_CELLS);
    const usedCell = new Uint8Array(BOARD_CELLS);

    function evaluateAndRecord(placements, isPartialLock, remainingCodes) {
      evaluatedCount++;
      const ev = evaluateBoardFast(workBoard, lockedMask);
      const immediateScore = ev.totalPoints + (ev.isAllClear ? ALL_CLEAR_BONUS : 0);
      const immediateClears = ev.clearedCount;

      if (isPartialLock && immediateClears === 0) return;

      let emptyAfter = 0;
      for (let i = 0; i < BOARD_CELLS; i++) {
        if (workBoard[i] >= 0 && (ev.clearedMask & (1 << i)) === 0) {
          postBoard[i] = workBoard[i];
        } else {
          postBoard[i] = -1;
          emptyAfter++;
        }
      }

      const avoidsGameOver = emptyAfter > 0 || (hasJokerInHand && hasNonJoker(postBoard));
      const potential = computeAnalyticalPotential(postBoard, emptyAfter);
      const stage1Score = immediateScore + potential;

      const cand = {
        placements: placements.slice(),
        isPartialLock,
        remainingCodes,
        immediateClears,
        immediateScore,
        immediateAllClear: ev.isAllClear,
        emptyAfter,
        avoidsGameOver,
        stage1Score,
        postBoard: new Int8Array(postBoard),
      };

      if (isPartialLock) {
        insertTopK(partialTop, cand, 6, compareStage1Partial);
      } else {
        insertTopK(fullTop, cand, topK, compareStage1);
      }
    }

    // 1. Full placements (targetCount dice from tray)
    const groups = groupTrayByCode(state.tray);
    const placementBuf = [];

    function placeFromGroup(groupIdx, placedInGroup, minCellIdx, totalPlaced) {
      if (totalPlaced === targetCount) {
        const remaining = [];
        if (targetCount < state.tray.length) {
          const usedTray = new Uint8Array(state.tray.length);
          for (let i = 0; i < placementBuf.length; i++) usedTray[placementBuf[i].trayIndex] = 1;
          for (let i = 0; i < state.tray.length; i++) {
            if (!usedTray[i]) remaining.push(trayCodes[i]);
          }
        }
        evaluateAndRecord(placementBuf, false, remaining);
        return;
      }

      const grp = groups[groupIdx];
      const needMore = grp.indices.length - placedInGroup;
      const canStillPlace = targetCount - totalPlaced;

      // If tray has more dice than empty cells, allow skipping dice from this group
      if (placedInGroup === grp.indices.length) {
        placeFromGroup(groupIdx + 1, 0, -1, totalPlaced);
        return;
      }

      // Compute remaining tray dice available after skipping this die
      let remainingAfterGroups = 0;
      for (let gi = groupIdx + 1; gi < groups.length; gi++) {
        remainingAfterGroups += groups[gi].indices.length;
      }
      const maxTakeHere = Math.min(needMore, canStillPlace);
      const minTakeHere = Math.max(0, canStillPlace - remainingAfterGroups);

      // Branch A: place one more die from current group
      if (maxTakeHere > 0) {
        const trayIndex = grp.indices[placedInGroup];
        const die = grp.dies[placedInGroup];
        const code = grp.code;
        const useOrbitFilter = totalPlaced === 0;

        for (let ei = 0; ei < emptyCells.length; ei++) {
          const cell = emptyCells[ei];
          if (cell <= minCellIdx) continue;
          if (usedCell[cell]) continue;
          if (useOrbitFilter && !orbitRepSet.has(cell)) continue;

          usedCell[cell] = 1;
          workBoard[cell] = code;
          placementBuf.push({ trayIndex, cellIndex: cell, die });

          placeFromGroup(groupIdx, placedInGroup + 1, cell, totalPlaced + 1);

          placementBuf.pop();
          workBoard[cell] = -1;
          usedCell[cell] = 0;
        }
      }

      // Branch B: stop taking from this group (only when tray.length > emptyCells.length)
      if (placedInGroup >= 0 && minTakeHere === 0 && maxTakeHere < needMore + 1) {
        if (targetCount < state.tray.length && placedInGroup + remainingAfterGroups >= targetCount - totalPlaced + placedInGroup) {
          placeFromGroup(groupIdx + 1, 0, -1, totalPlaced);
        }
      }
    }

    placeFromGroup(0, 0, -1, 0);

    // 2. Partial-lock candidates (only those achieving immediate Prime clears)
    if (state.tray.length >= 2 && emptyCells.length >= 1) {
      const maxPartial = Math.min(state.tray.length - 1, emptyCells.length, 3);
      const uniqueTrayIndices = [];
      const seenCodes = new Set();
      for (let i = 0; i < state.tray.length; i++) {
        if (!seenCodes.has(trayCodes[i])) {
          seenCodes.add(trayCodes[i]);
          uniqueTrayIndices.push(i);
        }
      }

      // Quick helper: only enumerate partial clears where at least one die completes a group
      const pBuf = [];
      function enumPartial(startTrayPos, depth, maxDepth, prevCode, prevCell) {
        if (depth === maxDepth) {
          const usedTray = new Uint8Array(state.tray.length);
          for (let i = 0; i < pBuf.length; i++) usedTray[pBuf[i].trayIndex] = 1;
          const remaining = [];
          for (let i = 0; i < state.tray.length; i++) {
            if (!usedTray[i]) remaining.push(trayCodes[i]);
          }
          evaluateAndRecord(pBuf, true, remaining);
          return;
        }

        for (let ti = startTrayPos; ti < state.tray.length; ti++) {
          const code = trayCodes[ti];
          // Skip identical code at same depth
          if (ti > startTrayPos && code === trayCodes[ti - 1] && ti !== startTrayPos) continue;
          const startCellMin = code === prevCode ? prevCell : -1;

          for (let ei = 0; ei < emptyCells.length; ei++) {
            const cell = emptyCells[ei];
            if (cell <= startCellMin || usedCell[cell]) continue;

            // Prune: on last die of partial lock, require cell to be adjacent to a 3-filled group
            if (depth === maxDepth - 1) {
              const adj = CELL_TO_GROUPS[cell];
              let completesAny = false;
              for (let a = 0; a < adj.length; a++) {
                const g = GROUPS_20[adj[a]];
                let emptyInG = 0;
                for (let k = 0; k < 4; k++) {
                  if (g[k] !== cell && workBoard[g[k]] < 0) emptyInG++;
                }
                if (emptyInG === 0) {
                  completesAny = true;
                  break;
                }
              }
              if (!completesAny) continue;
            }

            usedCell[cell] = 1;
            workBoard[cell] = code;
            pBuf.push({ trayIndex: ti, cellIndex: cell, die: state.tray[ti] });

            enumPartial(ti + 1, depth + 1, maxDepth, code, cell);

            pBuf.pop();
            workBoard[cell] = -1;
            usedCell[cell] = 0;
          }
        }
      }

      // Limit partial search to avoid blowup on empty boards (no 3-filled group can exist anyway if < 1 die on board)
      let filledCount = 0;
      for (let i = 0; i < BOARD_CELLS; i++) {
        if (boardCodes[i] >= 0) filledCount++;
      }
      if (filledCount + maxPartial >= 4) {
        for (let m = 1; m <= maxPartial; m++) {
          if (filledCount + m < 4) continue;
          enumPartial(0, 0, m, -1, -1);
        }
      }
    }

    const candidates = fullTop.concat(partialTop);
    if (candidates.length === 0) {
      return { ok: false, reason: 'no_candidates' };
    }

    // Stage 2: Common Random Numbers simulation of next roll
    const seed = makeSeed(boardCodes, trayCodes, state.turn);
    const rng = mulberry32(seed);
    const samples = new Array(sampleCount);
    for (let s = 0; s < sampleCount; s++) {
      const roll = new Int8Array(4);
      for (let k = 0; k < 4; k++) {
        roll[k] = Math.floor(rng() * 16) % 16;
      }
      samples[s] = roll;
    }

    let best = null;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const sim = simulateNextRolls(
        cand.postBoard,
        cand.emptyAfter,
        samples,
        cand.isPartialLock ? cand.remainingCodes : null
      );
      cand.nextExpectedScore = sim.nextExpectedScore;
      cand.nextExpectedClears = sim.nextExpectedClears;
      cand.nextClearChance = sim.nextClearChance;

      // Composite value: immediate score + expected next-roll score + clear value + space bonus
      // Slight penalty on partial locks so full placements win ties naturally
      cand.totalValue =
        cand.immediateScore +
        cand.nextExpectedScore +
        cand.nextExpectedClears * 25 +
        cand.emptyAfter * 2 -
        (cand.isPartialLock ? 15 : 0);

      if (!best) {
        best = cand;
        continue;
      }

      if (cand.avoidsGameOver !== best.avoidsGameOver) {
        if (cand.avoidsGameOver) best = cand;
        continue;
      }
      if (cand.immediateClears !== best.immediateClears) {
        if (cand.immediateClears > best.immediateClears) best = cand;
        continue;
      }
      if (cand.totalValue > best.totalValue + 1e-6) {
        best = cand;
      } else if (Math.abs(cand.totalValue - best.totalValue) <= 1e-6) {
        if (cand.immediateScore > best.immediateScore) {
          best = cand;
        } else if (
          cand.immediateScore === best.immediateScore &&
          cand.nextExpectedScore > best.nextExpectedScore
        ) {
          best = cand;
        }
      }
    }

    const sortedPlacements = best.placements
      .slice()
      .sort((a, b) => a.trayIndex - b.trayIndex);

    const endMs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    return {
      ok: true,
      placements: sortedPlacements,
      isPartialLock: best.isPartialLock,
      immediateClears: best.immediateClears,
      immediateScore: best.immediateScore,
      immediateAllClear: best.immediateAllClear,
      nextExpectedScore: best.nextExpectedScore,
      nextExpectedClears: best.nextExpectedClears,
      nextClearChance: best.nextClearChance,
      avoidsGameOver: best.avoidsGameOver,
      evaluatedCount,
      elapsedMs: Math.round((endMs - startMs) * 10) / 10,
    };
  }

  return {
    computeHint,
    evaluateGroupFast,
    evaluateBoardFast,
  };
});
