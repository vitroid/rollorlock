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
  const MODES = Object.freeze({
    CLASSIC: 'classic',
    DELUXE: 'deluxe',
  });
  const DELUXE_START_JOKERS = 1;
  const DELUXE_START_COINS = 2;
  const DELUXE_LEVEL_BONUS_COINS = 1;
  const DELUXE_ITEMS = Object.freeze([
    {
      id: 'bomb',
      name: 'ボム',
      shortName: 'ボム',
      icon: '💣',
      cost: 2,
      kind: 'bomb',
      description: '盤面のダイス1個を爆破して消去します',
    },
    {
      id: 'cross_bomb',
      name: '十字ボム',
      shortName: '十字爆',
      icon: '💥',
      cost: 5,
      kind: 'bomb',
      description: '指定マスと上下左右（最大5マス）のダイスを爆破します',
    },
    {
      id: 'unlock_one',
      name: 'ロック解除',
      shortName: '解除',
      icon: '🔓',
      cost: 2,
      kind: 'unlock',
      description: 'ロック済みダイス1個を解除し、移動・入替可能にします',
    },
    {
      id: 'unlock_cross',
      name: '十字解除',
      shortName: '十字解除',
      icon: '✨',
      cost: 4,
      kind: 'unlock',
      description: '指定マスと上下左右（最大5マス）のロックを一気に解除します',
    },
  ]);
  const DELUXE_ITEM_BY_ID = Object.freeze(
    DELUXE_ITEMS.reduce((acc, item) => {
      acc[item.id] = item;
      return acc;
    }, {})
  );

  function getCrossCells(cellIndex) {
    if (cellIndex < 0 || cellIndex >= BOARD_CELLS) return [];
    const r = Math.floor(cellIndex / GRID_SIZE);
    const c = cellIndex % GRID_SIZE;
    const out = [cellIndex];
    if (r > 0) out.push((r - 1) * GRID_SIZE + c);
    if (r < GRID_SIZE - 1) out.push((r + 1) * GRID_SIZE + c);
    if (c > 0) out.push(r * GRID_SIZE + (c - 1));
    if (c < GRID_SIZE - 1) out.push(r * GRID_SIZE + (c + 1));
    return out;
  }

  function getItemTargetCells(itemId, cellIndex) {
    if (cellIndex < 0 || cellIndex >= BOARD_CELLS) return [];
    if (itemId === 'cross_bomb' || itemId === 'unlock_cross') {
      return getCrossCells(cellIndex);
    }
    return [cellIndex];
  }

  function getDeluxeCoinCountForLevel(level) {
    return Math.min(8, 3 + Math.max(1, level));
  }

  function getLevelMultiplier(state) {
    if (!state || state.mode !== MODES.DELUXE) return 1;
    return 1 + 0.25 * Math.max(0, (state.level || 1) - 1);
  }

  function countRemainingCoins(coinCells) {
    if (!Array.isArray(coinCells)) return 0;
    let count = 0;
    for (let i = 0; i < coinCells.length; i++) {
      if (coinCells[i]) count++;
    }
    return count;
  }

  function spawnCoinsForLevel(level, rng = Math.random) {
    const coinCells = new Array(BOARD_CELLS).fill(false);
    const count = getDeluxeCoinCountForLevel(level);
    const pool = [];
    for (let i = 0; i < BOARD_CELLS; i++) pool.push(i);
    for (let i = 0; i < count && pool.length > 0; i++) {
      const pick = Math.floor(rng() * pool.length) % pool.length;
      const [cellIdx] = pool.splice(pick, 1);
      coinCells[cellIdx] = true;
    }
    return coinCells;
  }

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

  function countReturnableDice(board) {
    let count = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (board[i] !== null && !board[i].locked && !board[i].unlockedByItem) count++;
    }
    return count;
  }

  function countLockedDice(board) {
    let count = 0;
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (board[i] !== null && board[i].locked) count++;
    }
    return count;
  }

  function countOccupiedCells(board) {
    return BOARD_CELLS - countEmptyCells(board);
  }

  function hasNonJokerOnBoard(board) {
    for (let i = 0; i < BOARD_CELLS; i++) {
      if (board[i] !== null && !board[i].isJoker) return true;
    }
    return false;
  }

  function createGameState(rngOrOptions = Math.random, maybeOptions = null) {
    let rng = Math.random;
    let options = {};
    if (typeof rngOrOptions === 'function') {
      rng = rngOrOptions;
      if (maybeOptions && typeof maybeOptions === 'object') {
        options = maybeOptions;
      }
    } else if (rngOrOptions && typeof rngOrOptions === 'object') {
      options = rngOrOptions;
      if (typeof options.rng === 'function') rng = options.rng;
    }

    const mode = options.mode === MODES.DELUXE ? MODES.DELUXE : MODES.CLASSIC;
    const isDeluxe = mode === MODES.DELUXE;

    const state = {
      mode,
      board: new Array(BOARD_CELLS).fill(null),
      tray: [],
      score: 0,
      turn: 1,
      jokers: isDeluxe ? DELUXE_START_JOKERS : 0,
      jokerMilestoneIndex: 0,
      totalCleared: 0,
      bestTurnScore: 0,
      gameOver: false,
      nextDieId: 1,
      level: 1,
      coins: isDeluxe ? DELUXE_START_COINS : 0,
      coinCells: isDeluxe ? spawnCoinsForLevel(1, rng) : new Array(BOARD_CELLS).fill(false),
      totalCoinsCollected: 0,
      itemsUsed: 0,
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
      unlockedByItem: false,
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
    if (existing && !existing.locked && !existing.unlockedByItem) {
      state.tray.push({
        id: existing.id,
        color: existing.color,
        value: existing.value,
        isJoker: false,
      });
    } else if (existing) {
      replacedDie = existing;
      overwrittenLocked = Boolean(existing.locked);
    }

    const joker = {
      id: state.nextDieId++,
      color: null,
      value: null,
      isJoker: true,
      locked: false,
      unlockedByItem: false,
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

      if (dst.locked || dst.unlockedByItem) {
        state.board[fromCell] = restore;
        src.replacedDie = dst;
        state.board[toCell] = src;
        return { ok: true, swapped: false, overwrittenLocked: Boolean(dst.locked) };
      }

      // dst is unlocked normal die from tray
      if (!restore) {
        state.board[toCell] = src;
        state.board[fromCell] = dst;
        return { ok: true, swapped: true };
      }

      // restore original die at fromCell, return unlocked tray dst to tray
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

    // src is an unlocked normal die (tray-placed or unlockedByItem)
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
    if (die.unlockedByItem) return { ok: false, reason: 'unlocked_by_item' };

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
      if (cell && !cell.locked && !cell.unlockedByItem) {
        returnUnlockedDie(state, i);
        returnedCount++;
      }
    }
    return { ok: true, returnedCount };
  }

  function canUseDeluxeItem(state, itemId) {
    if (!state || state.mode !== MODES.DELUXE || state.gameOver) return false;
    const item = DELUXE_ITEM_BY_ID[itemId];
    if (!item) return false;
    if ((state.coins || 0) < item.cost) return false;
    if (item.kind === 'bomb') {
      return countOccupiedCells(state.board) > 0;
    }
    if (item.kind === 'unlock') {
      return countLockedDice(state.board) > 0;
    }
    return false;
  }

  function useDeluxeItem(state, itemId, cellIndex, rng = Math.random) {
    if (!state || state.mode !== MODES.DELUXE) {
      return { ok: false, reason: 'not_deluxe' };
    }
    if (state.gameOver) return { ok: false, reason: 'game_over' };
    const item = DELUXE_ITEM_BY_ID[itemId];
    if (!item) return { ok: false, reason: 'invalid_item' };
    if (cellIndex < 0 || cellIndex >= BOARD_CELLS) return { ok: false, reason: 'invalid_cell' };
    if ((state.coins || 0) < item.cost) return { ok: false, reason: 'insufficient_coins' };

    const affected = getItemTargetCells(itemId, cellIndex);

    if (item.kind === 'bomb') {
      const targets = affected.filter((idx) => state.board[idx] !== null);
      if (targets.length === 0) return { ok: false, reason: 'no_target' };

      state.coins -= item.cost;
      state.itemsUsed = (state.itemsUsed || 0) + 1;

      const blasted = [];
      for (let i = 0; i < targets.length; i++) {
        const idx = targets[i];
        blasted.push({ cellIndex: idx, die: state.board[idx] });
        state.board[idx] = null;
        state.totalCleared++;
      }

      // If bomb rescued a full board with an empty tray and no unlocked dice, roll next hand
      const rolledDice = [];
      let didRoll = false;
      const emptyCount = countEmptyCells(state.board);
      if (state.tray.length === 0 && countUnlockedDice(state.board) === 0 && emptyCount > 0) {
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
        itemId,
        kind: 'bomb',
        cost: item.cost,
        blasted,
        rolledDice,
        didRoll,
      };
    }

    if (item.kind === 'unlock') {
      const targets = affected.filter((idx) => state.board[idx] !== null && state.board[idx].locked);
      if (targets.length === 0) return { ok: false, reason: 'no_locked_target' };

      state.coins -= item.cost;
      state.itemsUsed = (state.itemsUsed || 0) + 1;

      for (let i = 0; i < targets.length; i++) {
        const idx = targets[i];
        state.board[idx].locked = false;
        state.board[idx].unlockedByItem = true;
      }

      return {
        ok: true,
        itemId,
        kind: 'unlock',
        cost: item.cost,
        unlockedIndices: targets,
      };
    }

    return { ok: false, reason: 'invalid_item' };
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
    const isDeluxe = state.mode === MODES.DELUXE;
    const multiplier = getLevelMultiplier(state);

    for (let i = 0; i < BOARD_CELLS; i++) {
      if (state.board[i] !== null) {
        state.board[i].locked = true;
        state.board[i].unlockedByItem = false;
        if ('replacedDie' in state.board[i]) {
          state.board[i].replacedDie = null;
        }
      }
    }

    const collectedCoinIndices = [];
    evalResult.clearedIndices.forEach((idx) => {
      state.board[idx] = null;
      if (isDeluxe && state.coinCells && state.coinCells[idx]) {
        state.coinCells[idx] = false;
        collectedCoinIndices.push(idx);
      }
    });

    const coinsCollected = collectedCoinIndices.length;
    if (isDeluxe && coinsCollected > 0) {
      state.coins = (state.coins || 0) + coinsCollected;
      state.totalCoinsCollected = (state.totalCoinsCollected || 0) + coinsCollected;
    }

    const baseTurnPoints = Math.round(evalResult.totalPoints * multiplier);
    const allClearBonus = evalResult.isAllClear ? Math.round(ALL_CLEAR_BONUS * multiplier) : 0;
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

    // Deluxe Level Up: collecting the last coin wipes the remaining board and increases multiplier
    let leveledUp = false;
    let levelBonusCoins = 0;
    const levelUpWipedIndices = [];
    if (isDeluxe && coinsCollected > 0 && countRemainingCoins(state.coinCells) === 0) {
      leveledUp = true;
      state.level = (state.level || 1) + 1;
      levelBonusCoins = DELUXE_LEVEL_BONUS_COINS;
      state.coins = (state.coins || 0) + levelBonusCoins;
      for (let i = 0; i < BOARD_CELLS; i++) {
        if (state.board[i] !== null) {
          state.board[i] = null;
          levelUpWipedIndices.push(i);
          state.totalCleared++;
        }
      }
      state.coinCells = spawnCoinsForLevel(state.level, rng);
    }

    if (turnPoints > state.bestTurnScore) {
      state.bestTurnScore = turnPoints;
    }

    const emptyCount = countEmptyCells(state.board);
    const rolledDice = [];
    let didRoll = false;
    let needsJokerRescue = false;
    let needsItemRescue = false;

    if (emptyCount === 0) {
      const canJoker = state.jokers > 0 && hasNonJokerOnBoard(state.board);
      const canItem =
        isDeluxe &&
        (canUseDeluxeItem(state, 'bomb') ||
          canUseDeluxeItem(state, 'cross_bomb') ||
          canUseDeluxeItem(state, 'unlock_cross'));
      if (canJoker || canItem) {
        needsJokerRescue = canJoker;
        needsItemRescue = canItem;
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
      multiplier,
      baseTurnPoints,
      allClearBonus,
      turnPoints,
      jokersEarned,
      maxJokerBonusCount,
      coinsCollected,
      collectedCoinIndices,
      leveledUp,
      newLevel: state.level,
      levelBonusCoins,
      levelUpWipedIndices,
      isAllClear: evalResult.isAllClear,
      rolledDice,
      didRoll,
      needsJokerRescue,
      needsItemRescue,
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
    MODES,
    DELUXE_START_JOKERS,
    DELUXE_START_COINS,
    DELUXE_LEVEL_BONUS_COINS,
    DELUXE_ITEMS,
    DELUXE_ITEM_BY_ID,
    SCORING_GROUPS,
    COMBO_DEFS,
    COMBO_BY_ID,
    getCrossCells,
    getItemTargetCells,
    getDeluxeCoinCountForLevel,
    getLevelMultiplier,
    countRemainingCoins,
    spawnCoinsForLevel,
    getJokerMilestone,
    getJokerProgress,
    countEmptyCells,
    countUnlockedDice,
    countReturnableDice,
    countLockedDice,
    countOccupiedCells,
    hasNonJokerOnBoard,
    evaluateGroup,
    evaluateBoard,
    createGameState,
    placeTrayDie,
    placeJoker,
    moveUnlockedDie,
    returnUnlockedDie,
    resetTurnPlacements,
    canUseDeluxeItem,
    useDeluxeItem,
    canLockAndRoll,
    lockAndRoll,
  };
});
