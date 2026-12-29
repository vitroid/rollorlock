(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LockNRollEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const GRID_SIZE = 4;
  const BOARD_CELLS = 16;
  const ROLL_SIZE = 4;
  const COLORS = ['red', 'blue', 'green', 'yellow'];
  const VALUES = [1, 2, 3, 4];
  const MAX_JOKERS = 3;
  const MAX_JOKER_BONUS = 200;
  const ALL_CLEAR_BONUS = 250;
  const JOKER_BASE_MILESTONES = [250, 750, 1500, 2500, 4000, 6000];
  const JOKER_LATE_STEP = 2500;

  function getJokerMilestone(index) {
    if (index < JOKER_BASE_MILESTONES.length) {
      return JOKER_BASE_MILESTONES[index];
    }
    const extra = index - (JOKER_BASE_MILESTONES.length - 1);
    return JOKER_BASE_MILESTONES[JOKER_BASE_MILESTONES.length - 1] + extra * JOKER_LATE_STEP;
  }

  function buildScoringGroups() {
    const groups = [];

    for (let r = 0; r < GRID_SIZE; r++) {
      groups.push({
        id: `row-${r}`,
        type: 'row',
        label: `横 ${r + 1}行目`,
        cells: [r * 4, r * 4 + 1, r * 4 + 2, r * 4 + 3],
      });
    }

    for (let c = 0; c < GRID_SIZE; c++) {
      groups.push({
        id: `col-${c}`,
        type: 'col',
        label: `縦 ${c + 1}列目`,
        cells: [c, c + 4, c + 8, c + 12],
      });
    }

    groups.push({
      id: 'diag-main',
      type: 'diag',
      label: '斜め（↘）',
      cells: [0, 5, 10, 15],
    });
    groups.push({
      id: 'diag-anti',
      type: 'diag',
      label: '斜め（↙）',
      cells: [3, 6, 9, 12],
    });

    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        groups.push({
          id: `sq-${r}-${c}`,
          type: 'square',
          label: `2×2 (${r + 1},${c + 1})`,
          cells: [r * 4 + c, r * 4 + c + 1, (r + 1) * 4 + c, (r + 1) * 4 + c + 1],
        });
      }
    }

    groups.push({
      id: 'corners',
      type: 'corners',
      label: '四隅',
      cells: [0, 3, 12, 15],
    });

    return groups;
  }

  const SCORING_GROUPS = Object.freeze(buildScoringGroups());

  const COMBO_DEFS = Object.freeze([
    {
      id: 'same_color_quad',
      name: '同色・同数 4カード',
      shortName: '同色4カード',
      basePoints: 600,
      clears: true,
      description: '同じ色・同じ数字が4つ',
    },
    {
      id: 'same_color_straight',
      name: '同色・ストレート',
      shortName: '同色スト',
      basePoints: 300,
      clears: true,
      description: '同じ色で数字が 1・2・3・4',
    },
    {
      id: 'four_color_quad',
      name: '4色・同数 4カード',
      shortName: '4色4カード',
      basePoints: 200,
      clears: true,
      description: '4色すべて別々・同じ数字が4つ',
    },
    {
      id: 'four_color_straight',
      name: '4色・ストレート',
      shortName: '4色スト',
      basePoints: 150,
      clears: true,
      description: '4色すべて別々・数字が 1・2・3・4',
    },
    {
      id: 'same_color_triple',
      name: '同色・3カード',
      shortName: '同色3カード',
      basePoints: 60,
      clears: false,
      description: '同じ色・同じ数字が3つ',
    },
    {
      id: 'four_of_a_kind',
      name: '同数 4カード',
      shortName: '4カード',
      basePoints: 50,
      clears: false,
      description: '色混在で同じ数字が4つ',
    },
    {
      id: 'flush',
      name: 'フラッシュ（同色4つ）',
      shortName: 'フラッシュ',
      basePoints: 40,
      clears: false,
      description: '同じ色が4つ（数字不問）',
    },
    {
      id: 'same_color_two_pair',
      name: '同色・2ペア',
      shortName: '同色2ペア',
      basePoints: 40,
      clears: false,
      description: '同じ色＆同じ数字のペアが2組',
    },
    {
      id: 'straight',
      name: 'ストレート（1-2-3-4）',
      shortName: 'ストレート',
      basePoints: 30,
      clears: false,
      description: '色混在で数字が 1・2・3・4',
    },
    {
      id: 'four_colors',
      name: '4色揃い',
      shortName: '4色揃い',
      basePoints: 15,
      clears: false,
      description: '赤・青・緑・黄がすべて1つずつ',
    },
    {
      id: 'three_of_a_kind',
      name: '3カード',
      shortName: '3カード',
      basePoints: 10,
      clears: false,
      description: '色混在で同じ数字が3つ',
    },
    {
      id: 'two_pair',
      name: '2ペア',
      shortName: '2ペア',
      basePoints: 10,
      clears: false,
      description: '同じ数字のペアが2組',
    },
  ]);

  const COMBO_BY_ID = Object.freeze(
    COMBO_DEFS.reduce((acc, def) => {
      acc[def.id] = def;
      return acc;
    }, {})
  );

  function evaluateGroup(cells) {
    if (!Array.isArray(cells) || cells.length !== 4) return null;
    for (let i = 0; i < 4; i++) {
      if (!cells[i]) return null;
    }

    const concrete = [];
    let j = 0;
    for (let i = 0; i < 4; i++) {
      if (cells[i].isJoker) {
        j++;
      } else {
        concrete.push(cells[i]);
      }
    }

    const n = concrete.length;
    const colorSet = new Set();
    const valueSet = new Set();
    const pairFreq = new Map();
    const valueFreq = new Map();

    for (let i = 0; i < n; i++) {
      const d = concrete[i];
      colorSet.add(d.color);
      valueSet.add(d.value);
      const pk = `${d.color}:${d.value}`;
      pairFreq.set(pk, (pairFreq.get(pk) || 0) + 1);
      valueFreq.set(d.value, (valueFreq.get(d.value) || 0) + 1);
    }

    const distinctColors = colorSet.size;
    const distinctValues = valueSet.size;
    const exactPairCounts = Array.from(pairFreq.values()).sort((a, b) => b - a);
    const valueCounts = Array.from(valueFreq.values()).sort((a, b) => b - a);
    const maxPairCount = exactPairCounts.length > 0 ? exactPairCounts[0] : 0;
    const maxValueCount = valueCounts.length > 0 ? valueCounts[0] : 0;

    let matchedId = null;

    if (distinctColors <= 1 && distinctValues <= 1) {
      matchedId = 'same_color_quad';
    } else if (distinctColors <= 1 && distinctValues === n) {
      matchedId = 'same_color_straight';
    } else if (distinctColors === n && distinctValues <= 1) {
      matchedId = 'four_color_quad';
    } else if (distinctColors === n && distinctValues === n) {
      matchedId = 'four_color_straight';
    } else if (maxPairCount + j >= 3) {
      matchedId = 'same_color_triple';
    } else if (distinctValues <= 1) {
      matchedId = 'four_of_a_kind';
    } else if (distinctColors <= 1) {
      matchedId = 'flush';
    } else if (
      (j === 0 && exactPairCounts[0] === 2 && exactPairCounts[1] === 2) ||
      (j === 1 && exactPairCounts[0] === 2)
    ) {
      matchedId = 'same_color_two_pair';
    } else if (distinctValues === n) {
      matchedId = 'straight';
    } else if (distinctColors === n) {
      matchedId = 'four_colors';
    } else if (maxValueCount + j >= 3) {
      matchedId = 'three_of_a_kind';
    } else if (j === 0 && valueCounts[0] === 2 && valueCounts[1] === 2) {
      matchedId = 'two_pair';
    }

    if (!matchedId) return null;

    const def = COMBO_BY_ID[matchedId];
    const multiplier = Math.max(0, 1 - 0.25 * j);
    const points = Math.round(def.basePoints * multiplier);

    return {
      id: def.id,
      name: def.name,
      shortName: def.shortName,
      basePoints: def.basePoints,
      points,
      clears: def.clears,
      jokerCount: j,
    };
  }

  function evaluateBoard(board) {
    const matches = [];
    let totalPoints = 0;
    const clearedIndices = new Set();

    for (let i = 0; i < SCORING_GROUPS.length; i++) {
      const group = SCORING_GROUPS[i];
      const groupCells = [
        board[group.cells[0]],
        board[group.cells[1]],
        board[group.cells[2]],
        board[group.cells[3]],
      ];

      if (!groupCells[0] || !groupCells[1] || !groupCells[2] || !groupCells[3]) {
        continue;
      }

      const allLocked =
        groupCells[0].locked &&
        groupCells[1].locked &&
        groupCells[2].locked &&
        groupCells[3].locked;
      if (allLocked) {
        continue;
      }

      const combo = evaluateGroup(groupCells);
      if (combo) {
        matches.push({ group, combo });
        totalPoints += combo.points;
        if (combo.clears) {
          for (let k = 0; k < 4; k++) {
            clearedIndices.add(group.cells[k]);
          }
        }
      }
    }

    let isAllClear = false;
    if (clearedIndices.size > 0) {
      isAllClear = true;
      for (let i = 0; i < BOARD_CELLS; i++) {
        if (board[i] !== null && !clearedIndices.has(i)) {
          isAllClear = false;
          break;
        }
      }
    }

    return {
      matches,
      totalPoints,
      clearedIndices,
      isAllClear,
    };
  }

  function rollOneDie(state, rng) {
    const color = COLORS[Math.floor(rng() * COLORS.length) % COLORS.length];
    const value = VALUES[Math.floor(rng() * VALUES.length) % VALUES.length];
    return {
      id: state.nextDieId++,
      color,
      value,
      isJoker: false,
    };
  }

  function countEmptyCells(board) {
    let empty = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (board[i] === null) empty++;
    }
    return empty;
  }

  function countUnlockedDice(board) {
    let count = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (board[i] !== null && !board[i].locked) count++;
    }
    return count;
  }

  function hasNonJokerOnBoard(board) {
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (board[i] !== null && !board[i].isJoker) return true;
    }
    return false;
  }

  function createGameState(rng = Math.random) {
    const state = {
      board: new Array(BOARD_CELLS).fill(null),
      tray: [],
      score: 0,
      turn: 1,
      jokers: 0,
      jokerMilestoneIndex: 0,
      totalCleared: 0,
      bestTurnScore: 0,
      gameOver: false,
      nextDieId: 1,
    };
    for (let i = 0; i < ROLL_SIZE; i++) {
      state.tray.push(rollOneDie(state, rng));
    }
    return state;
  }

  function placeTrayDie(state, trayIndex, cellIndex) {
    if (state.gameOver) return { ok: false, reason: 'game_over' };
    if (cellIndex < 0 || cellIndex >= BOARD_CELLS) return { ok: false, reason: 'invalid_cell' };
    if (trayIndex < 0 || trayIndex >= state.tray.length) return { ok: false, reason: 'invalid_tray' };
    if (state.board[cellIndex] !== null) return { ok: false, reason: 'occupied' };

    const [die] = state.tray.splice(trayIndex, 1);
    state.board[cellIndex] = {
      id: die.id,
      color: die.color,
      value: die.value,
      isJoker: false,
      locked: false,
    };
    return { ok: true, die: state.board[cellIndex] };
  }

  function placeJoker(state, cellIndex) {
    if (state.gameOver) return { ok: false, reason: 'game_over' };
    if (state.jokers <= 0) return { ok: false, reason: 'no_jokers' };
    if (cellIndex < 0 || cellIndex >= BOARD_CELLS) return { ok: false, reason: 'invalid_cell' };

    const existing = state.board[cellIndex];
    if (existing && existing.isJoker) return { ok: false, reason: 'already_joker' };

    state.jokers--;
    let replacedDie = null;
    let overwrittenLocked = false;
    if (existing && !existing.locked) {
      state.tray.push({
        id: existing.id,
        color: existing.color,
        value: existing.value,
        isJoker: false,
      });
    } else if (existing && existing.locked) {
      replacedDie = existing;
      overwrittenLocked = true;
    }

    const joker = {
      id: state.nextDieId++,
      color: null,
      value: null,
      isJoker: true,
      locked: false,
      replacedDie,
    };
    state.board[cellIndex] = joker;
    return { ok: true, die: joker, overwrittenLocked };
  }

  function moveUnlockedDie(state, fromCell, toCell) {
    if (state.gameOver) return { ok: false, reason: 'game_over' };
    if (fromCell < 0 || fromCell >= BOARD_CELLS || toCell < 0 || toCell >= BOARD_CELLS) {
      return { ok: false, reason: 'invalid_cell' };
    }
    if (fromCell === toCell) return { ok: false, reason: 'same_cell' };

    const src = state.board[fromCell];
    if (!src || src.locked) return { ok: false, reason: 'not_movable' };

    const dst = state.board[toCell];

    if (src.isJoker) {
      if (dst && dst.isJoker) return { ok: false, reason: 'already_joker' };
      const restore = src.replacedDie || null;

      if (!dst) {
        state.board[fromCell] = restore;
        src.replacedDie = null;
        state.board[toCell] = src;
        return { ok: true, swapped: false };
      }

      if (dst.locked) {
        state.board[fromCell] = restore;
        src.replacedDie = dst;
        state.board[toCell] = src;
        return { ok: true, swapped: false, overwrittenLocked: true };
      }

      // dst is unlocked normal die
      if (!restore) {
        state.board[toCell] = src;
        state.board[fromCell] = dst;
        return { ok: true, swapped: true };
      }

      // restore original locked die at fromCell, return unlocked dst to tray
      state.board[fromCell] = restore;
      state.tray.push({
        id: dst.id,
        color: dst.color,
        value: dst.value,
        isJoker: false,
      });
      src.replacedDie = null;
      state.board[toCell] = src;
      return { ok: true, swapped: false, returnedDisplaced: true };
    }

    // src is an unlocked normal die
    if (dst && dst.locked) return { ok: false, reason: 'target_locked' };
    if (dst && dst.isJoker && dst.replacedDie) return { ok: false, reason: 'target_locked' };

    state.board[toCell] = src;
    state.board[fromCell] = dst || null;
    return { ok: true, swapped: Boolean(dst) };
  }

  function returnUnlockedDie(state, cellIndex) {
    if (state.gameOver) return { ok: false, reason: 'game_over' };
    if (cellIndex < 0 || cellIndex >= BOARD_CELLS) return { ok: false, reason: 'invalid_cell' };

    const die = state.board[cellIndex];
    if (!die || die.locked) return { ok: false, reason: 'not_returnable' };

    if (die.isJoker) {
      state.board[cellIndex] = die.replacedDie || null;
      state.jokers++;
    } else {
      state.board[cellIndex] = null;
      state.tray.push({
        id: die.id,
        color: die.color,
        value: die.value,
        isJoker: false,
      });
    }
    return { ok: true, die };
  }

  function resetTurnPlacements(state) {
    if (state.gameOver) return { ok: false, returnedCount: 0 };
    let returnedCount = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      const cell = state.board[i];
      if (cell && !cell.locked) {
        returnUnlockedDie(state, i);
        returnedCount++;
      }
    }
    return { ok: true, returnedCount };
  }

  function canLockAndRoll(state) {
    if (state.gameOver) return false;
    return countUnlockedDice(state.board) > 0;
  }

  function lockAndRoll(state, rng = Math.random) {
    if (!canLockAndRoll(state)) {
      return { ok: false, reason: 'cannot_lock' };
    }

    const evalResult = evaluateBoard(state.board);

    for (let i = 0; i < BOARD_CELLS; i++) {
      if (state.board[i] !== null) {
        state.board[i].locked = true;
        if ('replacedDie' in state.board[i]) {
          state.board[i].replacedDie = null;
        }
      }
    }

    evalResult.clearedIndices.forEach((idx) => {
      state.board[idx] = null;
    });

    const baseTurnPoints = evalResult.totalPoints;
    const allClearBonus = evalResult.isAllClear ? ALL_CLEAR_BONUS : 0;
    let turnPoints = baseTurnPoints + allClearBonus;
    state.score += turnPoints;

    let jokersEarned = 0;
    let maxJokerBonusCount = 0;
    while (state.score >= getJokerMilestone(state.jokerMilestoneIndex)) {
      state.jokerMilestoneIndex++;
      if (state.jokers < MAX_JOKERS) {
        state.jokers++;
        jokersEarned++;
      } else {
        state.score += MAX_JOKER_BONUS;
        turnPoints += MAX_JOKER_BONUS;
        maxJokerBonusCount++;
      }
    }

    state.totalCleared += evalResult.clearedIndices.size;
    if (turnPoints > state.bestTurnScore) {
      state.bestTurnScore = turnPoints;
    }

    const emptyCount = countEmptyCells(state.board);
    const rolledDice = [];
    let didRoll = false;
    let needsJokerRescue = false;

    if (emptyCount === 0) {
      if (state.jokers > 0 && hasNonJokerOnBoard(state.board)) {
        needsJokerRescue = true;
      } else {
        state.gameOver = true;
        state.tray = [];
      }
    } else if (state.tray.length === 0) {
      const nextRollCount = Math.min(ROLL_SIZE, emptyCount);
      for (let i = 0; i < nextRollCount; i++) {
        const die = rollOneDie(state, rng);
        state.tray.push(die);
        rolledDice.push(die);
      }
      didRoll = true;
      state.turn++;
    }

    return {
      ok: true,
      evalResult,
      baseTurnPoints,
      allClearBonus,
      turnPoints,
      jokersEarned,
      maxJokerBonusCount,
      isAllClear: evalResult.isAllClear,
      rolledDice,
      didRoll,
      needsJokerRescue,
      gameOver: state.gameOver,
    };
  }

  function getJokerProgress(state) {
    const prev = state.jokerMilestoneIndex === 0 ? 0 : getJokerMilestone(state.jokerMilestoneIndex - 1);
    const next = getJokerMilestone(state.jokerMilestoneIndex);
    const span = Math.max(1, next - prev);
    const ratio = Math.max(0, Math.min(1, (state.score - prev) / span));
    return { prev, next, ratio, current: state.score, isMax: state.jokers >= MAX_JOKERS };
  }

  return {
    GRID_SIZE,
    BOARD_CELLS,
    ROLL_SIZE,
    COLORS,
    VALUES,
    MAX_JOKERS,
    MAX_JOKER_BONUS,
    ALL_CLEAR_BONUS,
    SCORING_GROUPS,
    COMBO_DEFS,
    COMBO_BY_ID,
    getJokerMilestone,
    getJokerProgress,
    countEmptyCells,
    countUnlockedDice,
    hasNonJokerOnBoard,
    evaluateGroup,
    evaluateBoard,
    createGameState,
    placeTrayDie,
    placeJoker,
    moveUnlockedDie,
    returnUnlockedDie,
    resetTurnPlacements,
    canLockAndRoll,
    lockAndRoll,
  };
});
