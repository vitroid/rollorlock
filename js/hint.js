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
    let scoredMask = 0;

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
        scoredMask |= gm;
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

    return { totalPoints, clearedMask, scoredMask, clearedCount, isAllClear };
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

  // Order-independent best-(die, cell) greedy placement for next-roll simulation
  function simulateRollBest(startBoard, diceCodes, count) {
    const work = new Int8Array(startBoard);
    let lockedMask = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (work[i] >= 0) lockedMask |= 1 << i;
    }

    let usedDieMask = 0;

    for (let step = 0; step < count; step++) {
      let bestCell = -1;
      let bestDieIdx = -1;
      let bestKey = -1e9;
      let seenCodeMask = 0;

      for (let di = 0; di < count; di++) {
        if ((usedDieMask & (1 << di)) !== 0) continue;
        const d = diceCodes[di];
        const codeBit = 1 << d;
        if ((seenCodeMask & codeBit) !== 0) continue;
        seenCodeMask |= codeBit;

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

          const key = clears * 250 + pts * 2.5 + reachScore;
          if (key > bestKey) {
            bestKey = key;
            bestCell = c;
            bestDieIdx = di;
          }
          work[c] = -1;
        }
      }

      if (bestCell < 0 || bestDieIdx < 0) break;
      work[bestCell] = diceCodes[bestDieIdx];
      usedDieMask |= 1 << bestDieIdx;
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

  function simulateNextRolls(finalBoard, finalEmpty, samples) {
    if (finalEmpty <= 0) {
      return {
        nextExpectedScore: 0,
        nextExpectedClears: 0,
        nextClearChance: 0,
      };
    }

    const r = Math.min(4, finalEmpty);
    const sCount = samples.length;
    let sumScore = 0;
    let sumClears = 0;
    let clearHits = 0;

    for (let s = 0; s < sCount; s++) {
      const res = simulateRollBest(finalBoard, samples[s], r);
      sumScore += res.score;
      sumClears += res.clears;
      if (res.clears > 0) clearHits++;
    }

    return {
      nextExpectedScore: sumScore / sCount,
      nextExpectedClears: sumClears / sCount,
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

  function makeBoardKey(boardCodes, remainingCodes) {
    let key = '';
    for (let i = 0; i < BOARD_CELLS; i++) {
      key += String.fromCharCode(boardCodes[i] + 34);
    }
    if (remainingCodes && remainingCodes.length > 0) {
      const sorted = remainingCodes.slice().sort((a, b) => a - b);
      key += '|';
      for (let i = 0; i < sorted.length; i++) {
        key += String.fromCharCode(sorted[i] + 34);
      }
    }
    return key;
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
    if (a.totalHandClears !== b.totalHandClears) return b.totalHandClears - a.totalHandClears;
    return b.stage1Score - a.stage1Score;
  }

  function compareStep1Board(a, b) {
    if (a.clears1 !== b.clears1) return b.clears1 - a.clears1;
    return b.rank1 - a.rank1;
  }

  // Exact enumeration of placing `targetCount` dice from `trayItems` onto `baseBoard`
  // Each item in `trayItems` is { trayIndex, die, code }.
  function enumerateExactPlacements(baseBoard, lockedMask, trayItems, targetCount, onComplete) {
    const emptyCells = [];
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (baseBoard[i] < 0) emptyCells.push(i);
    }
    if (emptyCells.length === 0 || targetCount === 0) return;

    const groupsMap = new Map();
    for (let i = 0; i < trayItems.length; i++) {
      const item = trayItems[i];
      if (!groupsMap.has(item.code)) {
        groupsMap.set(item.code, { code: item.code, items: [] });
      }
      groupsMap.get(item.code).items.push(item);
    }
    const groups = Array.from(groupsMap.values()).sort(
      (a, b) => b.items.length - a.items.length || a.code - b.code
    );

    const suffixRemaining = new Int32Array(groups.length + 1);
    for (let i = groups.length - 1; i >= 0; i--) {
      suffixRemaining[i] = suffixRemaining[i + 1] + groups[i].items.length;
    }

    const stab = getStabilizerSyms(baseBoard, lockedMask);
    const orbitRepSet = new Set(getOrbitReps(emptyCells, stab));
    const workBoard = new Int8Array(baseBoard);
    const usedCell = new Uint8Array(BOARD_CELLS);
    const buf = [];

    function dfs(groupIdx, placedInGroup, minCellIdx, totalPlaced) {
      if (totalPlaced === targetCount) {
        onComplete(workBoard, buf);
        return;
      }
      if (groupIdx >= groups.length) return;

      const grp = groups[groupIdx];
      const remAfterThisGroup = suffixRemaining[groupIdx + 1];
      const needMore = targetCount - totalPlaced;
      const canTakeMoreInGroup = grp.items.length - placedInGroup;

      // Branch 1: take one more die from this group (if available)
      if (canTakeMoreInGroup > 0) {
        const item = grp.items[placedInGroup];
        const useOrbit = totalPlaced === 0;
        for (let ei = 0; ei < emptyCells.length; ei++) {
          const cell = emptyCells[ei];
          if (cell <= minCellIdx || usedCell[cell]) continue;
          if (useOrbit && !orbitRepSet.has(cell)) continue;

          usedCell[cell] = 1;
          workBoard[cell] = item.code;
          buf.push(item);
          buf[buf.length - 1] = { trayIndex: item.trayIndex, cellIndex: cell, die: item.die, code: item.code };

          dfs(groupIdx, placedInGroup + 1, cell, totalPlaced + 1);

          buf.pop();
          workBoard[cell] = -1;
          usedCell[cell] = 0;
        }
      }

      // Branch 2: skip remaining dice in this group (only possible if remaining groups suffice)
      if (remAfterThisGroup >= needMore) {
        dfs(groupIdx + 1, 0, -1, totalPlaced);
      }
    }

    dfs(0, 0, -1, 0);
  }

  function makePostBoard(workBoard, clearedMask) {
    const post = new Int8Array(BOARD_CELLS);
    let emptyAfter = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (workBoard[i] >= 0 && (clearedMask & (1 << i)) === 0) {
        post[i] = workBoard[i];
      } else {
        post[i] = -1;
        emptyAfter++;
      }
    }
    return { post, emptyAfter };
  }

  function buildLockedMask(boardCodes) {
    let mask = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (boardCodes[i] >= 0) mask |= 1 << i;
    }
    return mask;
  }

  // Tuned via 20-game seeded benchmark (tests/benchmark_joker.js):
  // - Conserve 1st & 2nd Jokers strictly as high-value lifelines (+2000 / +1500 marginal)
  // - Spend 3rd Joker proactively at cap (+300 marginal) or whenever a milestone refunds it
  //   (avg 12,923 / max 35,392 / 42.6 turns vs 8,301 aggressive & 11,954 pure-conservative)
  const DEFAULT_JOKER_VALUES = [0, 2000, 3500, 3800];
  const BOARD_DANGER_PENALTY = [
    -10000, // 0 empty
    -420,   // 1 empty
    -260,   // 2 empty
    -150,   // 3 empty
    -75,    // 4 empty
    -30,    // 5 empty
  ];

  function simulateJokerAccounting(startScore, startMilestoneIdx, jokersBefore, jokersSpent, handPoints) {
    let j = Math.max(0, jokersBefore - jokersSpent);
    let s = startScore + handPoints;
    let mi = startMilestoneIdx || 0;
    let jokersEarned = 0;
    let maxJokerBonus = 0;

    while (s >= E.getJokerMilestone(mi)) {
      mi++;
      if (j < E.MAX_JOKERS) {
        j++;
        jokersEarned++;
      } else {
        s += E.MAX_JOKER_BONUS;
        maxJokerBonus += E.MAX_JOKER_BONUS;
      }
    }
    return { jokersAfter: j, jokersEarned, maxJokerBonus };
  }

  function getJokerReserveValue(jokersAfter, jokerValues) {
    const idx = Math.max(0, Math.min(E.MAX_JOKERS, jokersAfter));
    return jokerValues[idx];
  }

  function getBoardDangerPenalty(finalEmpty) {
    if (finalEmpty < BOARD_DANGER_PENALTY.length) {
      return BOARD_DANGER_PENALTY[Math.max(0, finalEmpty)];
    }
    return 0;
  }

  function cellsShareGroup(a, b) {
    const ga = CELL_TO_GROUPS[a];
    const gb = CELL_TO_GROUPS[b];
    for (let i = 0; i < ga.length; i++) {
      for (let j = 0; j < gb.length; j++) {
        if (ga[i] === gb[j]) return true;
      }
    }
    return false;
  }

  function hasPotentialFourGroup(boardCodes, cellIdx) {
    const adj = CELL_TO_GROUPS[cellIdx];
    for (let a = 0; a < adj.length; a++) {
      const g = GROUPS_20[adj[a]];
      let emptyInG = 0;
      for (let k = 0; k < 4; k++) {
        if (g[k] !== cellIdx && boardCodes[g[k]] < 0) emptyInG++;
      }
      if (emptyInG === 0) return true;
    }
    return false;
  }

  function makeJokerPlacement(state, cellIndex) {
    return {
      trayIndex: -1,
      cellIndex,
      isJoker: true,
      overlaysLocked: Boolean(state.board[cellIndex] && state.board[cellIndex].locked),
      die: { isJoker: true, color: null, value: null },
    };
  }

  function computeHint(state, options = {}) {
    const startMs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    if (!state || state.gameOver) return { ok: false, reason: 'game_over' };

    const { boardCodes, lockedMask } = encodeState(state);
    const emptyCells = [];
    let filledCount = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (boardCodes[i] < 0) {
        emptyCells.push(i);
      } else {
        filledCount++;
      }
    }

    const includeJokers = options.includeJokers !== false;
    const canTryJoker = includeJokers && state.jokers > 0 && hasNonJoker(boardCodes);
    const jokerValues = Array.isArray(options.jokerValues) ? options.jokerValues : DEFAULT_JOKER_VALUES;

    if (state.tray.length === 0 && !canTryJoker) {
      const unlocked = E.countUnlockedDice(state.board);
      return { ok: false, reason: unlocked > 0 ? 'all_placed' : 'no_tray' };
    }
    if (emptyCells.length === 0 && !canTryJoker) {
      return { ok: false, reason: 'board_full' };
    }

    const topK = options.topK || 24;
    const partialTopK = options.partialTopK || 16;
    const step1Cap = options.step1Cap || 20;
    const jokerTopK = options.jokerTopK || 12;
    const sampleCount = options.sampleCount || 40;
    const hasJokerInHand = state.jokers > 0;

    const trayItems = state.tray.map((die, idx) => ({
      trayIndex: idx,
      die,
      code: dieToCode(die),
    }));

    const fullTop = [];
    const partialTop = [];
    const step1Pool = [];
    const seenStep1Keys = new Set();
    const jokerTop = [];
    let evaluatedCount = 0;

    // Helper: solve Step 2 (and optional nested 1-die Step 3 chain) exactly on the changed board
    function solveRemainingHandExact(step1Cand, remainingItems, outList, maxOutPerStep1, targetListCap) {
      const localBest = [];
      const baseBoard = step1Cand.postBoard;
      const baseLocked = buildLockedMask(baseBoard);
      const baseEmpty = step1Cand.emptyAfter;
      const jokersUsed = step1Cand.jokersUsed || 0;
      const isPartial = step1Cand.isPartialLock !== undefined ? step1Cand.isPartialLock : true;
      const listCap = targetListCap || partialTopK;

      if (remainingItems.length === 0 || baseEmpty === 0) {
        const avoids = baseEmpty > 0 || (state.jokers - jokersUsed > 0 && hasNonJoker(baseBoard));
        const pot = computeAnalyticalPotential(baseBoard, baseEmpty);
        localBest.push({
          placements: step1Cand.placements,
          isPartialLock: isPartial,
          jokersUsed,
          immediateClears: step1Cand.clears1,
          immediateScore: step1Cand.score1,
          immediateAllClear: step1Cand.isAllClear1,
          followUpClears: 0,
          followUpScore: 0,
          totalHandClears: step1Cand.clears1,
          totalHandScore: step1Cand.score1,
          finalBoard: baseBoard,
          finalEmpty: baseEmpty,
          avoidsGameOver: avoids,
          stage1Score: step1Cand.score1 + pot,
        });
      } else {
        const step2Target = Math.min(remainingItems.length, baseEmpty);

        // 2a. Direct exact placement of remainingItems on postBoard
        enumerateExactPlacements(baseBoard, baseLocked, remainingItems, step2Target, (wBoard) => {
          evaluatedCount++;
          const ev2 = evaluateBoardFast(wBoard, baseLocked);
          const score2 = ev2.totalPoints + (ev2.isAllClear ? ALL_CLEAR_BONUS : 0);
          const clears2 = ev2.clearedCount;
          const { post: finalBoard, emptyAfter: finalEmpty } = makePostBoard(wBoard, ev2.clearedMask);

          const totalHandClears = step1Cand.clears1 + clears2;
          const totalHandScore = step1Cand.score1 + score2;
          const avoids = finalEmpty > 0 || (state.jokers - jokersUsed > 0 && hasNonJoker(finalBoard));
          const pot = computeAnalyticalPotential(finalBoard, finalEmpty);

          insertTopK(
            localBest,
            {
              placements: step1Cand.placements,
              isPartialLock: isPartial,
              jokersUsed,
              immediateClears: step1Cand.clears1,
              immediateScore: step1Cand.score1,
              immediateAllClear: step1Cand.isAllClear1,
              followUpClears: clears2,
              followUpScore: score2,
              totalHandClears,
              totalHandScore,
              finalBoard,
              finalEmpty,
              avoidsGameOver: avoids,
              stage1Score: totalHandScore + pot,
            },
            maxOutPerStep1,
            compareStage1
          );
        });

        // 2b. Nested 1-die clear (3-step chain) when remainingItems.length >= 2 and jokersUsed === 0
        if (remainingItems.length >= 2 && jokersUsed === 0) {
          const seenCode = new Set();
          const tmpBoard = new Int8Array(baseBoard);
          for (let ri = 0; ri < remainingItems.length; ri++) {
            const item = remainingItems[ri];
            if (seenCode.has(item.code)) continue;
            seenCode.add(item.code);

            for (let c = 0; c < BOARD_CELLS; c++) {
              if (tmpBoard[c] >= 0) continue;
              if (!hasPotentialFourGroup(tmpBoard, c)) continue;

              tmpBoard[c] = item.code;
              const ev2a = evaluateBoardFast(tmpBoard, baseLocked);
              if (ev2a.clearedCount > 0 && (ev2a.clearedMask & (1 << c)) !== 0) {
                const score2a = ev2a.totalPoints + (ev2a.isAllClear ? ALL_CLEAR_BONUS : 0);
                const clears2a = ev2a.clearedCount;
                const { post: post2, emptyAfter: empty2 } = makePostBoard(tmpBoard, ev2a.clearedMask);
                const locked2 = buildLockedMask(post2);
                const restItems = remainingItems.filter((_, idx) => idx !== ri);
                const target3 = Math.min(restItems.length, empty2);

                if (empty2 > 0 && target3 > 0) {
                  enumerateExactPlacements(post2, locked2, restItems, target3, (wBoard3) => {
                    evaluatedCount++;
                    const ev3 = evaluateBoardFast(wBoard3, locked2);
                    const score3 = ev3.totalPoints + (ev3.isAllClear ? ALL_CLEAR_BONUS : 0);
                    const clears3 = ev3.clearedCount;
                    const { post: finalBoard, emptyAfter: finalEmpty } = makePostBoard(
                      wBoard3,
                      ev3.clearedMask
                    );
                    const followUpClears = clears2a + clears3;
                    const followUpScore = score2a + score3;
                    const totalHandClears = step1Cand.clears1 + followUpClears;
                    const totalHandScore = step1Cand.score1 + followUpScore;
                    const avoids = finalEmpty > 0 || (hasJokerInHand && hasNonJoker(finalBoard));
                    const pot = computeAnalyticalPotential(finalBoard, finalEmpty);

                    insertTopK(
                      localBest,
                      {
                        placements: step1Cand.placements,
                        isPartialLock: true,
                        jokersUsed: 0,
                        immediateClears: step1Cand.clears1,
                        immediateScore: step1Cand.score1,
                        immediateAllClear: step1Cand.isAllClear1,
                        followUpClears,
                        followUpScore,
                        totalHandClears,
                        totalHandScore,
                        finalBoard,
                        finalEmpty,
                        avoidsGameOver: avoids,
                        stage1Score: totalHandScore + pot,
                      },
                      maxOutPerStep1,
                      compareStage1
                    );
                  });
                }
              }
              tmpBoard[c] = -1;
            }
          }
        }
      }

      for (let i = 0; i < localBest.length; i++) {
        insertTopK(outList, localBest[i], listCap, compareStage1);
      }
    }

    // 1. Full non-Joker placements (only when tray has dice and board has empty cells)
    if (trayItems.length > 0 && emptyCells.length > 0) {
      const targetCount = Math.min(trayItems.length, emptyCells.length);
      enumerateExactPlacements(boardCodes, lockedMask, trayItems, targetCount, (wBoard, placedBuf) => {
        evaluatedCount++;
        const ev = evaluateBoardFast(wBoard, lockedMask);
        const immediateScore = ev.totalPoints + (ev.isAllClear ? ALL_CLEAR_BONUS : 0);
        const immediateClears = ev.clearedCount;
        const { post: postBoard, emptyAfter } = makePostBoard(wBoard, ev.clearedMask);

        if (targetCount < trayItems.length && immediateClears > 0) {
          const usedIdx = new Uint8Array(trayItems.length);
          for (let i = 0; i < placedBuf.length; i++) usedIdx[placedBuf[i].trayIndex] = 1;
          const remainingItems = [];
          const remainingCodes = [];
          for (let i = 0; i < trayItems.length; i++) {
            if (!usedIdx[i]) {
              remainingItems.push(trayItems[i]);
              remainingCodes.push(trayItems[i].code);
            }
          }
          const key = makeBoardKey(postBoard, remainingCodes);
          if (!seenStep1Keys.has(key)) {
            seenStep1Keys.add(key);
            const pot = computeAnalyticalPotential(postBoard, emptyAfter);
            insertTopK(
              step1Pool,
              {
                placements: placedBuf.map((p) => ({
                  trayIndex: p.trayIndex,
                  cellIndex: p.cellIndex,
                  die: p.die,
                })),
                postBoard,
                emptyAfter,
                clears1: immediateClears,
                score1: immediateScore,
                isAllClear1: ev.isAllClear,
                remainingItems,
                rank1: immediateScore + pot,
              },
              step1Cap,
              compareStep1Board
            );
          }
          return;
        }

        const avoidsGameOver = emptyAfter > 0 || (hasJokerInHand && hasNonJoker(postBoard));
        const potential = computeAnalyticalPotential(postBoard, emptyAfter);

        insertTopK(
          fullTop,
          {
            placements: placedBuf.map((p) => ({
              trayIndex: p.trayIndex,
              cellIndex: p.cellIndex,
              die: p.die,
            })),
            isPartialLock: false,
            jokersUsed: 0,
            immediateClears,
            immediateScore,
            immediateAllClear: ev.isAllClear,
            followUpClears: 0,
            followUpScore: 0,
            totalHandClears: immediateClears,
            totalHandScore: immediateScore,
            finalBoard: postBoard,
            finalEmpty: emptyAfter,
            avoidsGameOver,
            stage1Score: immediateScore + potential,
          },
          topK,
          compareStage1
        );
      });
    }

    // 2. Partial-lock Step-1 enumeration (m = 1 .. min(tray.length - 1, emptyCells.length, 3))
    if (trayItems.length >= 2 && emptyCells.length >= 1) {
      const maxPartial = Math.min(trayItems.length - 1, emptyCells.length, 3);
      const groups = groupTrayByCode(state.tray);
      const suffixRem = new Int32Array(groups.length + 1);
      for (let i = groups.length - 1; i >= 0; i--) {
        suffixRem[i] = suffixRem[i + 1] + groups[i].indices.length;
      }
      const workBoard = new Int8Array(boardCodes);
      const usedCell = new Uint8Array(BOARD_CELLS);
      const pBuf = [];

      function enumPartial(m, groupIdx, placedInGroup, minCellIdx, depth, placedMask) {
        if (depth === m) {
          evaluatedCount++;
          const ev = evaluateBoardFast(workBoard, lockedMask);
          if (ev.clearedCount === 0) return;

          // Dominance pruning: every die placed in Step 1 must either be cleared
          // or participate in a scoring group formed together with the clear.
          if ((ev.scoredMask & placedMask) !== placedMask) return;

          const { post: postBoard, emptyAfter } = makePostBoard(workBoard, ev.clearedMask);
          const usedIdx = new Uint8Array(trayItems.length);
          for (let i = 0; i < pBuf.length; i++) usedIdx[pBuf[i].trayIndex] = 1;
          const remainingItems = [];
          const remainingCodes = [];
          for (let i = 0; i < trayItems.length; i++) {
            if (!usedIdx[i]) {
              remainingItems.push(trayItems[i]);
              remainingCodes.push(trayItems[i].code);
            }
          }

          const key = makeBoardKey(postBoard, remainingCodes);
          if (seenStep1Keys.has(key)) return;
          seenStep1Keys.add(key);

          const score1 = ev.totalPoints + (ev.isAllClear ? ALL_CLEAR_BONUS : 0);
          const pot = computeAnalyticalPotential(postBoard, emptyAfter);
          insertTopK(
            step1Pool,
            {
              placements: pBuf.slice(),
              postBoard,
              emptyAfter,
              clears1: ev.clearedCount,
              score1,
              isAllClear1: ev.isAllClear,
              remainingItems,
              rank1: score1 + pot,
            },
            step1Cap,
            compareStep1Board
          );
          return;
        }
        if (groupIdx >= groups.length) return;

        const grp = groups[groupIdx];
        const needMore = m - depth;
        const canTakeMore = grp.indices.length - placedInGroup;

        if (canTakeMore > 0) {
          const trayIndex = grp.indices[placedInGroup];
          const die = grp.dies[placedInGroup];
          const code = grp.code;

          for (let ei = 0; ei < emptyCells.length; ei++) {
            const cell = emptyCells[ei];
            if (cell <= minCellIdx || usedCell[cell]) continue;

            if (depth === m - 1 && !hasPotentialFourGroup(workBoard, cell)) continue;

            usedCell[cell] = 1;
            workBoard[cell] = code;
            pBuf.push({ trayIndex, cellIndex: cell, die });

            enumPartial(m, groupIdx, placedInGroup + 1, cell, depth + 1, placedMask | (1 << cell));

            pBuf.pop();
            workBoard[cell] = -1;
            usedCell[cell] = 0;
          }
        }

        if (suffixRem[groupIdx + 1] >= needMore) {
          enumPartial(m, groupIdx + 1, 0, -1, depth, placedMask);
        }
      }

      for (let m = 1; m <= maxPartial; m++) {
        if (filledCount + m < 4) continue;
        enumPartial(m, 0, 0, -1, 0, 0);
      }
    }

    // Solve exact Step 2 for every surviving non-Joker Step-1 partial clear
    for (let i = 0; i < step1Pool.length; i++) {
      solveRemainingHandExact(step1Pool[i], step1Pool[i].remainingItems, partialTop, 2, partialTopK);
    }

    // 3. Joker-aware candidate generation
    if (canTryJoker) {
      const eligibleJokerCells = [];
      for (let i = 0; i < BOARD_CELLS; i++) {
        if (boardCodes[i] !== JOKER_CODE) eligibleJokerCells.push(i);
      }
      const trayCodesAll = trayItems.map((t) => t.code);

      // Helper to push a fast Step-2 estimate when remaining tray has 4 dice & >10 empty cells
      function pushFastJokerStep2(step1Cand, remItems) {
        const remCodes = remItems.map((it) => it.code);
        const remCount = Math.min(remCodes.length, step1Cand.emptyAfter);
        const simRes = simulateRollBest(step1Cand.postBoard, remCodes, remCount);
        const { post: finalBoard, emptyAfter: finalEmpty } = makePostBoard(
          simRes.work,
          simRes.clearedMask
        );
        const totalHandClears = step1Cand.clears1 + simRes.clears;
        const totalHandScore = step1Cand.score1 + simRes.score;
        const avoids = finalEmpty > 0 || (state.jokers - step1Cand.jokersUsed > 0 && hasNonJoker(finalBoard));
        const pot = computeAnalyticalPotential(finalBoard, finalEmpty);

        insertTopK(
          jokerTop,
          {
            placements: step1Cand.placements,
            isPartialLock: step1Cand.isPartialLock,
            jokersUsed: step1Cand.jokersUsed,
            immediateClears: step1Cand.clears1,
            immediateScore: step1Cand.score1,
            immediateAllClear: step1Cand.isAllClear1,
            followUpClears: simRes.clears,
            followUpScore: simRes.score,
            totalHandClears,
            totalHandScore,
            finalBoard,
            finalEmpty,
            avoidsGameOver: avoids,
            stage1Score: totalHandScore + pot,
          },
          jokerTopK,
          compareStage1
        );
      }

      // 3a. 1-Joker solo clear (empty or overlaying any existing non-Joker die!)
      const jokerStep1Pool = [];
      const seenJokerKeys = new Set();
      for (let idx = 0; idx < eligibleJokerCells.length; idx++) {
        const c = eligibleJokerCells[idx];
        if (!hasPotentialFourGroup(boardCodes, c)) continue;

        const tmp = new Int8Array(boardCodes);
        tmp[c] = JOKER_CODE;
        const effLocked = lockedMask & ~(1 << c);
        evaluatedCount++;
        const ev = evaluateBoardFast(tmp, effLocked);
        if (ev.clearedCount === 0) continue;

        const score1 = ev.totalPoints + (ev.isAllClear ? ALL_CLEAR_BONUS : 0);
        const { post: postBoard, emptyAfter } = makePostBoard(tmp, ev.clearedMask);
        const key = makeBoardKey(postBoard, trayCodesAll);
        if (seenJokerKeys.has(key)) continue;
        seenJokerKeys.add(key);

        const pot = computeAnalyticalPotential(postBoard, emptyAfter);
        insertTopK(
          jokerStep1Pool,
          {
            placements: [makeJokerPlacement(state, c)],
            isPartialLock: trayItems.length > 0,
            jokersUsed: 1,
            postBoard,
            emptyAfter,
            clears1: ev.clearedCount,
            score1,
            isAllClear1: ev.isAllClear,
            remainingItems: trayItems,
            rank1: score1 + pot,
          },
          10,
          compareStep1Board
        );
      }

      for (let i = 0; i < jokerStep1Pool.length; i++) {
        const jc = jokerStep1Pool[i];
        if (jc.remainingItems.length >= 4 && jc.emptyAfter > 10) {
          pushFastJokerStep2(jc, jc.remainingItems);
        } else {
          solveRemainingHandExact(jc, jc.remainingItems, jokerTop, 2, jokerTopK);
        }
      }

      // 3b. 1-Joker + 1 Tray Die partial clear
      if (trayItems.length >= 1 && emptyCells.length >= 1) {
        const seenCode = new Set();
        const jtPool = [];
        const seenJTKeys = new Set();

        for (let ti = 0; ti < trayItems.length; ti++) {
          const item = trayItems[ti];
          if (seenCode.has(item.code)) continue;
          seenCode.add(item.code);

          for (let ji = 0; ji < eligibleJokerCells.length; ji++) {
            const cJ = eligibleJokerCells[ji];
            for (let ei = 0; ei < emptyCells.length; ei++) {
              const cT = emptyCells[ei];
              if (cT === cJ) continue;
              if (!cellsShareGroup(cJ, cT)) continue;

              const tmp = new Int8Array(boardCodes);
              tmp[cJ] = JOKER_CODE;
              tmp[cT] = item.code;
              const placedMask = (1 << cJ) | (1 << cT);
              const effLocked = lockedMask & ~placedMask;
              evaluatedCount++;
              const ev = evaluateBoardFast(tmp, effLocked);
              if (ev.clearedCount === 0) continue;
              if ((ev.scoredMask & placedMask) !== placedMask) continue;

              const { post: postBoard, emptyAfter } = makePostBoard(tmp, ev.clearedMask);
              const remItems = trayItems.filter((_, idx) => idx !== ti);
              const remCodes = remItems.map((it) => it.code);
              const key = makeBoardKey(postBoard, remCodes);
              if (seenJTKeys.has(key)) continue;
              seenJTKeys.add(key);

              const score1 = ev.totalPoints + (ev.isAllClear ? ALL_CLEAR_BONUS : 0);
              const pot = computeAnalyticalPotential(postBoard, emptyAfter);
              insertTopK(
                jtPool,
                {
                  placements: [
                    makeJokerPlacement(state, cJ),
                    { trayIndex: item.trayIndex, cellIndex: cT, die: item.die },
                  ],
                  isPartialLock: remItems.length > 0,
                  jokersUsed: 1,
                  postBoard,
                  emptyAfter,
                  clears1: ev.clearedCount,
                  score1,
                  isAllClear1: ev.isAllClear,
                  remainingItems: remItems,
                  rank1: score1 + pot,
                },
                8,
                compareStep1Board
              );
            }
          }
        }

        for (let i = 0; i < jtPool.length; i++) {
          solveRemainingHandExact(jtPool[i], jtPool[i].remainingItems, jokerTop, 2, jokerTopK);
        }
      }

      // 3c. 1-Joker upgrade on top 8 non-Joker full placements (1-step combined big combo)
      const upgradeCount = Math.min(8, fullTop.length);
      for (let fi = 0; fi < upgradeCount; fi++) {
        const baseCand = fullTop[fi];
        const placedBoard = new Int8Array(boardCodes);
        let placedMask = 0;
        for (let p = 0; p < baseCand.placements.length; p++) {
          const pl = baseCand.placements[p];
          placedBoard[pl.cellIndex] = dieToCode(pl.die);
          placedMask |= 1 << pl.cellIndex;
        }
        const effBaseLocked = lockedMask & ~placedMask;

        for (let ji = 0; ji < eligibleJokerCells.length; ji++) {
          const cJ = eligibleJokerCells[ji];
          if ((placedMask & (1 << cJ)) !== 0) continue; // don't overwrite newly placed tray die
          if (!hasPotentialFourGroup(placedBoard, cJ)) continue;

          const tmp = new Int8Array(placedBoard);
          tmp[cJ] = JOKER_CODE;
          const effLocked = effBaseLocked & ~(1 << cJ);
          evaluatedCount++;
          const ev = evaluateBoardFast(tmp, effLocked);
          if (ev.clearedCount === 0) continue;
          if (ev.clearedCount <= baseCand.immediateClears && ev.totalPoints <= baseCand.immediateScore) {
            continue;
          }

          const score = ev.totalPoints + (ev.isAllClear ? ALL_CLEAR_BONUS : 0);
          const { post: finalBoard, emptyAfter: finalEmpty } = makePostBoard(tmp, ev.clearedMask);
          const avoids = finalEmpty > 0 || (state.jokers - 1 > 0 && hasNonJoker(finalBoard));
          const pot = computeAnalyticalPotential(finalBoard, finalEmpty);

          insertTopK(
            jokerTop,
            {
              placements: [makeJokerPlacement(state, cJ)].concat(baseCand.placements),
              isPartialLock: false,
              jokersUsed: 1,
              immediateClears: ev.clearedCount,
              immediateScore: score,
              immediateAllClear: ev.isAllClear,
              followUpClears: 0,
              followUpScore: 0,
              totalHandClears: ev.clearedCount,
              totalHandScore: score,
              finalBoard,
              finalEmpty,
              avoidsGameOver: avoids,
              stage1Score: score + pot,
            },
            jokerTopK,
            compareStage1
          );
        }
      }

      // 3d. 2-Joker emergency rescue when NO 0-Joker or 1-Joker candidate survives!
      const anyNoJokerSurvives = fullTop.some((c) => c.avoidsGameOver) || partialTop.some((c) => c.avoidsGameOver);
      const any1JokerSurvives = jokerTop.some((c) => c.avoidsGameOver);
      if (state.jokers >= 2 && !anyNoJokerSurvives && !any1JokerSurvives) {
        const pairPool = [];
        const seenPairKeys = new Set();
        for (let i = 0; i < eligibleJokerCells.length; i++) {
          const c1 = eligibleJokerCells[i];
          for (let j = i + 1; j < eligibleJokerCells.length; j++) {
            const c2 = eligibleJokerCells[j];
            if (!cellsShareGroup(c1, c2)) continue;

            const tmp = new Int8Array(boardCodes);
            tmp[c1] = JOKER_CODE;
            tmp[c2] = JOKER_CODE;
            const effLocked = lockedMask & ~(1 << c1) & ~(1 << c2);
            evaluatedCount++;
            const ev = evaluateBoardFast(tmp, effLocked);
            if (ev.clearedCount === 0) continue;

            const score1 = ev.totalPoints + (ev.isAllClear ? ALL_CLEAR_BONUS : 0);
            const { post: postBoard, emptyAfter } = makePostBoard(tmp, ev.clearedMask);
            const key = makeBoardKey(postBoard, trayCodesAll);
            if (seenPairKeys.has(key)) continue;
            seenPairKeys.add(key);

            const pot = computeAnalyticalPotential(postBoard, emptyAfter);
            insertTopK(
              pairPool,
              {
                placements: [makeJokerPlacement(state, c1), makeJokerPlacement(state, c2)],
                isPartialLock: trayItems.length > 0,
                jokersUsed: 2,
                postBoard,
                emptyAfter,
                clears1: ev.clearedCount,
                score1,
                isAllClear1: ev.isAllClear,
                remainingItems: trayItems,
                rank1: score1 + pot,
              },
              6,
              compareStep1Board
            );
          }
        }

        for (let i = 0; i < pairPool.length; i++) {
          const pc = pairPool[i];
          if (pc.remainingItems.length >= 4 && pc.emptyAfter > 10) {
            pushFastJokerStep2(pc, pc.remainingItems);
          } else {
            solveRemainingHandExact(pc, pc.remainingItems, jokerTop, 2, jokerTopK);
          }
        }
      }
    }

    const noJokerCandidates = fullTop.concat(partialTop);
    if (noJokerCandidates.length === 0 && jokerTop.length === 0) {
      return { ok: false, reason: 'no_candidates' };
    }

    // Stage 2: Common Random Numbers simulation of next roll AFTER the full hand finishes
    const trayCodes = trayItems.map((t) => t.code);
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

    function scoreCandidate(cand) {
      const sim = simulateNextRolls(cand.finalBoard, cand.finalEmpty, samples);
      cand.nextExpectedScore = sim.nextExpectedScore;
      cand.nextExpectedClears = sim.nextExpectedClears;
      cand.nextClearChance = sim.nextClearChance;

      // Existing apples-to-apples value for choosing bestNoJoker
      cand.totalValue =
        cand.totalHandScore +
        cand.nextExpectedScore +
        cand.nextExpectedClears * 25 +
        cand.finalEmpty * 2;

      // Unified cap-aware utility for Joker vs non-Joker decision
      const acct = simulateJokerAccounting(
        state.score,
        state.jokerMilestoneIndex || 0,
        state.jokers,
        cand.jokersUsed,
        cand.totalHandScore
      );
      cand.jokersAfter = acct.jokersAfter;
      cand.jokersRefunded = acct.jokersEarned;
      cand.maxJokerBonus = acct.maxJokerBonus;
      cand.utility =
        cand.totalHandScore +
        acct.maxJokerBonus +
        cand.totalHandClears * 35 +
        cand.nextExpectedScore +
        cand.nextExpectedClears * 25 +
        cand.finalEmpty * 2 +
        getBoardDangerPenalty(cand.finalEmpty) +
        getJokerReserveValue(acct.jokersAfter, jokerValues);
    }

    // Pick best non-Joker move using exact prior priority: avoidsGameOver > totalHandClears > totalValue
    let bestNoJoker = null;
    for (let i = 0; i < noJokerCandidates.length; i++) {
      const cand = noJokerCandidates[i];
      scoreCandidate(cand);

      if (!bestNoJoker) {
        bestNoJoker = cand;
        continue;
      }
      if (cand.avoidsGameOver !== bestNoJoker.avoidsGameOver) {
        if (cand.avoidsGameOver) bestNoJoker = cand;
        continue;
      }
      if (cand.totalHandClears !== bestNoJoker.totalHandClears) {
        if (cand.totalHandClears > bestNoJoker.totalHandClears) bestNoJoker = cand;
        continue;
      }
      if (cand.totalValue > bestNoJoker.totalValue + 1e-6) {
        bestNoJoker = cand;
      } else if (Math.abs(cand.totalValue - bestNoJoker.totalValue) <= 1e-6) {
        if (cand.isPartialLock !== bestNoJoker.isPartialLock) {
          if (!cand.isPartialLock) bestNoJoker = cand;
        } else if (cand.totalHandScore > bestNoJoker.totalHandScore) {
          bestNoJoker = cand;
        } else if (
          cand.totalHandScore === bestNoJoker.totalHandScore &&
          cand.nextExpectedScore > bestNoJoker.nextExpectedScore
        ) {
          bestNoJoker = cand;
        }
      }
    }

    // Score Joker candidates and compare against bestNoJoker via unified cap-aware utility
    let best = bestNoJoker;
    for (let i = 0; i < jokerTop.length; i++) {
      const cand = jokerTop[i];
      scoreCandidate(cand);

      if (!best) {
        best = cand;
        continue;
      }
      if (cand.avoidsGameOver !== best.avoidsGameOver) {
        if (cand.avoidsGameOver) best = cand;
        continue;
      }
      if (cand.utility > best.utility + 1e-6) {
        best = cand;
      } else if (Math.abs(cand.utility - best.utility) <= 1e-6 && cand.jokersUsed < best.jokersUsed) {
        best = cand;
      }
    }

    let jokerReason = null;
    if (best.jokersUsed > 0) {
      if (!bestNoJoker || !bestNoJoker.avoidsGameOver) {
        jokerReason = 'rescue';
      } else if (best.jokersAfter >= state.jokers) {
        jokerReason = 'refund';
      } else if (state.jokers >= E.MAX_JOKERS) {
        jokerReason = 'cap';
      } else if (bestNoJoker && bestNoJoker.finalEmpty <= 3 && best.finalEmpty >= bestNoJoker.finalEmpty + 3) {
        jokerReason = 'crowded';
      } else {
        jokerReason = 'big_combo';
      }
    }

    const sortedPlacements = best.placements
      .slice()
      .sort((a, b) => {
        const aj = a.isJoker ? 0 : 1;
        const bj = b.isJoker ? 0 : 1;
        if (aj !== bj) return aj - bj;
        if (aj === 0) return a.cellIndex - b.cellIndex;
        return a.trayIndex - b.trayIndex;
      });

    const endMs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    return {
      ok: true,
      placements: sortedPlacements,
      isPartialLock: best.isPartialLock,
      jokersUsed: best.jokersUsed,
      jokersAfter: best.jokersAfter,
      jokersRefunded: best.jokersRefunded,
      jokerReason,
      immediateClears: best.immediateClears,
      immediateScore: best.immediateScore,
      immediateAllClear: best.immediateAllClear,
      followUpClears: best.followUpClears,
      followUpScore: best.followUpScore,
      totalHandClears: best.totalHandClears,
      totalHandScore: best.totalHandScore,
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
    DEFAULT_JOKER_VALUES,
  };
});
