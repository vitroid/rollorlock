(function () {
  'use strict';

  const E = window.LockNRollEngine;
  const Sound = window.LockNRollSound;
  const Hint = window.LockNRollHint;

  const BEST_SCORE_KEY = 'locknroll_best_score';
  const COLOR_SYMBOLS = {
    red: '●',
    blue: '▲',
    green: '■',
    yellow: '◆',
  };
  const COLOR_LABELS = {
    red: '赤',
    blue: '青',
    green: '緑',
    yellow: '黄',
  };
  const DRAG_THRESHOLD_PX = 6;
  const CLEAR_ANIM_MS = 640;
  const DIE_FX_COLORS = {
    red: { main: '#fb7185', accent: '#ef4444', glow: 'rgba(251, 113, 133, 0.9)' },
    blue: { main: '#60a5fa', accent: '#3b82f6', glow: 'rgba(96, 165, 250, 0.9)' },
    green: { main: '#4ade80', accent: '#10b981', glow: 'rgba(52, 211, 153, 0.9)' },
    yellow: { main: '#fef08a', accent: '#facc15', glow: 'rgba(250, 204, 21, 0.95)' },
    joker: { main: '#fde047', accent: '#c084fc', glow: 'rgba(192, 132, 252, 0.95)' },
  };
  const AUTO_SPEEDS = {
    normal: { placeDelay: 260, lockPause: 400, clearWait: CLEAR_ANIM_MS, nextTurnDelay: 300, sampleCount: 32 },
    fast: { placeDelay: 80, lockPause: 120, clearWait: 240, nextTurnDelay: 90, sampleCount: 24 },
    turbo: { placeDelay: 0, lockPause: 20, clearWait: 35, nextTurnDelay: 20, sampleCount: 16 },
  };

  let state = E.createGameState();
  let bestScore = loadBestScore();
  let selection = null; // { kind: 'tray', index } | { kind: 'joker' }
  let isAnimating = false;
  let rollInIds = new Set();
  let hoveredGroupCells = null;
  let historyEntries = [];
  let toastTimer = null;
  let boardBurstTimer = null;
  let dragState = null;
  let activeHint = null;
  let autoRunning = false;
  let autoSpeed = 'normal';
  let autoTimer = null;
  let autoStatusText = '';
  let usedAutoInGame = false;

  // DOM references
  const scoreValueEl = document.getElementById('score-value');
  const bestValueEl = document.getElementById('best-value');
  const turnValueEl = document.getElementById('turn-value');
  const btnAuto = document.getElementById('btn-auto');
  const autoIconEl = document.getElementById('auto-icon');
  const autoLabelEl = document.getElementById('auto-label');
  const autoBannerEl = document.getElementById('auto-banner');
  const autoStatusTextEl = document.getElementById('auto-status-text');
  const btnAutoStop = document.getElementById('btn-auto-stop');
  const autoSpeedBtns = document.querySelectorAll('[data-auto-speed]');
  const btnHint = document.getElementById('btn-hint');
  const btnRules = document.getElementById('btn-rules');
  const btnSound = document.getElementById('btn-sound');
  const soundIconEl = document.getElementById('sound-icon');
  const soundLabelEl = document.getElementById('sound-label');
  const btnRestart = document.getElementById('btn-restart');
  const jokerSlotsEl = document.getElementById('joker-slots');
  const jokerProgressLabelEl = document.getElementById('joker-progress-label');
  const jokerProgressNumbersEl = document.getElementById('joker-progress-numbers');
  const jokerProgressBarEl = document.getElementById('joker-progressbar');
  const jokerProgressFillEl = document.getElementById('joker-progress-fill');
  const boardFrameEl = document.getElementById('board-frame');
  const boardGridEl = document.getElementById('board-grid');
  const boardFxLayerEl = document.getElementById('board-fx-layer');
  const toastBannerEl = document.getElementById('toast-banner');
  const hintBannerEl = document.getElementById('hint-banner');
  const hintBannerTextEl = document.getElementById('hint-banner-text');
  const btnHintClose = document.getElementById('btn-hint-close');
  const previewChipsEl = document.getElementById('preview-chips');
  const previewTotalEl = document.getElementById('preview-total');
  const trayPanelEl = document.getElementById('tray-panel');
  const trayHintEl = document.getElementById('tray-hint');
  const diceTrayEl = document.getElementById('dice-tray');
  const btnResetTurn = document.getElementById('btn-reset-turn');
  const btnLockRoll = document.getElementById('btn-lock-roll');
  const primeCheatsheetEl = document.getElementById('prime-cheatsheet');
  const historyListEl = document.getElementById('history-list');
  const rulesDialog = document.getElementById('rules-dialog');
  const rulesComboTbody = document.getElementById('rules-combo-tbody');
  const gameoverDialog = document.getElementById('gameover-dialog');
  const gameoverNewBestEl = document.getElementById('gameover-new-best');
  const gameoverAutoNoteEl = document.getElementById('gameover-auto-note');
  const gameoverScoreEl = document.getElementById('gameover-score');
  const goBestEl = document.getElementById('go-best');
  const goTurnsEl = document.getElementById('go-turns');
  const goClearedEl = document.getElementById('go-cleared');
  const goBestTurnEl = document.getElementById('go-best-turn');

  function loadBestScore() {
    try {
      const raw = Number(localStorage.getItem(BEST_SCORE_KEY));
      return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
    } catch (_) {
      return 0;
    }
  }

  function saveBestScore(val) {
    bestScore = val;
    try {
      localStorage.setItem(BEST_SCORE_KEY, String(val));
    } catch (_) {
      // ignore storage errors
    }
  }

  function showToast(msg, duration = 2000) {
    toastBannerEl.textContent = msg;
    toastBannerEl.classList.add('visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastBannerEl.classList.remove('visible');
    }, duration);
  }

  function createDieElement(die, options = {}) {
    const el = document.createElement('div');
    el.className = 'die';
    if (die.isJoker) {
      el.classList.add('die-joker');
      if (!die.locked && die.replacedDie) {
        el.setAttribute('aria-label', 'ジョーカー（既存ダイスに重ね中・タップで元に戻す）');
      } else {
        el.setAttribute('aria-label', 'ジョーカー');
      }
    } else {
      el.classList.add(`die-${die.color}`);
      el.setAttribute('aria-label', `${COLOR_LABELS[die.color]}の${die.value}`);
    }

    if (options.locked) {
      el.classList.add('is-locked');
    } else if (options.unlocked) {
      el.classList.add('is-unlocked');
    }
    if (options.selected) {
      el.classList.add('selected');
    }
    if (options.rollIn) {
      el.classList.add('roll-in');
    }

    if (!die.isJoker) {
      const sym = document.createElement('span');
      sym.className = 'die-symbol';
      sym.setAttribute('aria-hidden', 'true');
      sym.textContent = COLOR_SYMBOLS[die.color];
      el.appendChild(sym);
    }

    if (die.isJoker && !die.locked && die.replacedDie) {
      const ov = document.createElement('span');
      ov.className = 'die-overlay-badge';
      ov.setAttribute('aria-hidden', 'true');
      ov.textContent = '上書';
      el.appendChild(ov);
    }

    const val = document.createElement('span');
    val.className = 'die-value';
    val.textContent = die.isJoker ? '★' : String(die.value);
    el.appendChild(val);

    return el;
  }

  function ensureValidSelection() {
    if (selection) {
      if (selection.kind === 'joker' && state.jokers <= 0) {
        selection = null;
      } else if (selection.kind === 'tray' && selection.index >= state.tray.length) {
        selection = null;
      }
    }
    if (!selection) {
      if (E.countEmptyCells(state.board) === 0 && state.jokers > 0 && E.hasNonJokerOnBoard(state.board)) {
        selection = { kind: 'joker' };
      } else if (state.tray.length > 0 && E.countEmptyCells(state.board) > 0) {
        selection = { kind: 'tray', index: 0 };
      }
    }
  }

  function buildStaticReferences() {
    // Sidebar Prime Combo cheatsheet
    const primeExamples = [
      { id: 'same_color_quad', dice: [['red', 2], ['red', 2], ['red', 2], ['red', 2]] },
      { id: 'same_color_straight', dice: [['blue', 1], ['blue', 2], ['blue', 3], ['blue', 4]] },
      { id: 'four_color_quad', dice: [['red', 3], ['blue', 3], ['green', 3], ['yellow', 3]] },
      { id: 'four_color_straight', dice: [['red', 1], ['blue', 2], ['green', 3], ['yellow', 4]] },
    ];
    primeCheatsheetEl.innerHTML = '';
    primeExamples.forEach((ex) => {
      const def = E.COMBO_BY_ID[ex.id];
      const li = document.createElement('li');
      li.className = 'prime-item';

      const info = document.createElement('div');
      info.className = 'prime-info';
      const name = document.createElement('span');
      name.className = 'prime-name';
      name.textContent = def.name;
      const row = document.createElement('div');
      row.className = 'mini-dice-row';
      ex.dice.forEach(([c, v]) => {
        const md = document.createElement('span');
        md.className = `mini-die mini-${c}`;
        md.textContent = String(v);
        row.appendChild(md);
      });
      info.appendChild(name);
      info.appendChild(row);

      const pts = document.createElement('span');
      pts.className = 'prime-pts';
      pts.textContent = `+${def.basePoints}`;

      li.appendChild(info);
      li.appendChild(pts);
      primeCheatsheetEl.appendChild(li);
    });

    // Rules modal table
    rulesComboTbody.innerHTML = '';
    E.COMBO_DEFS.forEach((def) => {
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      tdName.textContent = def.name;
      tdName.style.fontWeight = '700';

      const tdCond = document.createElement('td');
      tdCond.textContent = def.description;

      const tdPts = document.createElement('td');
      tdPts.className = 'pts-cell';
      tdPts.textContent = `${def.basePoints}点`;

      const tdClr = document.createElement('td');
      if (def.clears) {
        const b = document.createElement('span');
        b.className = 'badge-clear';
        b.textContent = '消去';
        tdClr.appendChild(b);
      } else {
        tdClr.textContent = '残る';
        tdClr.style.color = '#94a3b8';
      }

      tr.append(tdName, tdCond, tdPts, tdClr);
      rulesComboTbody.appendChild(tr);
    });
  }

  function updateSoundUI() {
    const muted = Sound.isMuted();
    btnSound.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btnSound.setAttribute('aria-label', muted ? '効果音 OFF' : '効果音 ON');
    soundIconEl.textContent = muted ? '✕' : '♪';
    soundLabelEl.textContent = muted ? '音 OFF' : '音 ON';
  }

  function updateBoardGroupHighlights() {
    const evalResult = E.evaluateBoard(state.board);
    const primeCells = new Set();
    const standardCells = new Set();
    evalResult.matches.forEach(({ group, combo }) => {
      const target = combo.clears ? primeCells : standardCells;
      group.cells.forEach((idx) => target.add(idx));
    });

    const cells = boardGridEl.querySelectorAll('.board-cell');
    cells.forEach((cellEl, idx) => {
      cellEl.classList.toggle('highlight-prime', primeCells.has(idx));
      cellEl.classList.toggle('highlight-standard', !primeCells.has(idx) && standardCells.has(idx));
      cellEl.classList.toggle('hover-group', Boolean(hoveredGroupCells && hoveredGroupCells.includes(idx)));
    });
  }

  function render() {
    ensureValidSelection();

    // Header stats
    scoreValueEl.textContent = String(state.score);
    bestValueEl.textContent = String(usedAutoInGame ? bestScore : Math.max(bestScore, state.score));
    turnValueEl.textContent = String(state.turn);

    // Auto-play button & banner
    btnAuto.disabled = state.gameOver || (isAnimating && !autoRunning);
    btnAuto.setAttribute('aria-pressed', autoRunning ? 'true' : 'false');
    btnAuto.setAttribute('aria-label', autoRunning ? '全自動プレイ停止' : '全自動プレイ開始');
    autoIconEl.textContent = autoRunning ? '⏹' : '🤖';
    autoLabelEl.textContent = autoRunning ? '停止' : '自動';
    autoBannerEl.hidden = !autoRunning;
    if (autoRunning) {
      autoStatusTextEl.textContent = autoStatusText || '🤖 全自動プレイ中…';
    }
    autoSpeedBtns.forEach((b) => {
      b.classList.toggle('is-active', b.dataset.autoSpeed === autoSpeed);
    });

    // Hint maps (prepared before Joker bar so Joker slots can display step badges)
    const hintByCell = new Map();
    const hintByTray = new Map();
    const jokerHintSteps = [];
    if (activeHint && activeHint.ok) {
      activeHint.placements.forEach((p, idx) => {
        const step = idx + 1;
        hintByCell.set(p.cellIndex, { step, die: p.die, isJoker: Boolean(p.isJoker) });
        if (p.isJoker) {
          jokerHintSteps.push(step);
        } else {
          hintByTray.set(p.trayIndex, step);
        }
      });
    }

    // Joker bar
    jokerSlotsEl.innerHTML = '';
    for (let i = 0; i < E.MAX_JOKERS; i++) {
      const hasJoker = i < state.jokers;
      const isSelected = hasJoker && selection && selection.kind === 'joker' && i === state.jokers - 1;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `joker-slot ${hasJoker ? 'has-joker' : 'is-empty'}${isSelected ? ' selected' : ''}`;
      btn.textContent = hasJoker ? '★' : '☆';
      btn.disabled = !hasJoker || state.gameOver || isAnimating;
      btn.setAttribute('aria-label', hasJoker ? 'ジョーカーを選択' : '空きジョーカー枠');
      // Attach hint badge(s) onto rightmost available Joker slot(s)
      if (hasJoker && jokerHintSteps.length > 0) {
        const offsetFromRight = state.jokers - 1 - i;
        if (offsetFromRight < jokerHintSteps.length) {
          const stepNum = jokerHintSteps[offsetFromRight];
          const badge = document.createElement('span');
          badge.className = 'hint-step-badge';
          badge.setAttribute('aria-hidden', 'true');
          badge.textContent = String(stepNum);
          btn.appendChild(badge);
        }
      }
      if (hasJoker) {
        btn.addEventListener('pointerdown', (e) => startPointerInteraction(e, { kind: 'joker' }, btn));
      }
      jokerSlotsEl.appendChild(btn);
    }

    const jp = E.getJokerProgress(state);
    if (jp.isMax) {
      jokerProgressLabelEl.textContent = 'MAX（超過で +200点）';
    } else {
      jokerProgressLabelEl.textContent = '次のジョーカー';
    }
    jokerProgressNumbersEl.textContent = `${jp.current} / ${jp.next}`;
    const pct = Math.round(jp.ratio * 100);
    jokerProgressBarEl.setAttribute('aria-valuenow', String(pct));
    jokerProgressFillEl.style.width = `${pct}%`;

    btnHint.disabled = state.gameOver || isAnimating || autoRunning;
    btnHint.setAttribute('aria-pressed', activeHint ? 'true' : 'false');
    btnHint.setAttribute('aria-label', activeHint ? 'ヒントを隠す' : 'ヒントを表示');

    // Board
    const jokerSelected = Boolean(selection && selection.kind === 'joker' && state.jokers > 0);
    boardGridEl.innerHTML = '';
    for (let i = 0; i < E.BOARD_CELLS; i++) {
      const cellData = state.board[i];
      const cellEl = document.createElement('div');
      const isJokerTarget = jokerSelected && (!cellData || !cellData.isJoker);
      const hintInfo = hintByCell.get(i) || null;
      const isEmptyHint = Boolean(!cellData && hintInfo);
      const isOverlayHint = Boolean(cellData && hintInfo && hintInfo.isJoker);
      cellEl.className = `board-cell ${cellData ? 'is-occupied' : 'is-empty'}${isJokerTarget ? ' joker-target' : ''}${isEmptyHint ? ' is-hint-target' : ''}${isOverlayHint ? ' is-hint-joker-overlay' : ''}`;
      cellEl.dataset.cellIndex = String(i);
      cellEl.setAttribute('role', 'gridcell');

      if (!cellData) {
        const labelText = hintInfo
          ? hintInfo.isJoker
            ? `空きマス ${i + 1}（ヒント${hintInfo.step}: ジョーカー）`
            : `空きマス ${i + 1}（ヒント${hintInfo.step}: ${COLOR_LABELS[hintInfo.die.color]}の${hintInfo.die.value}）`
          : `空きマス ${i + 1}`;
        cellEl.setAttribute('aria-label', labelText);
        if (hintInfo) {
          const ghostEl = createDieElement(hintInfo.die, {});
          ghostEl.classList.add('hint-ghost');
          ghostEl.setAttribute('aria-hidden', 'true');
          const badge = document.createElement('span');
          badge.className = 'hint-step-badge';
          badge.textContent = String(hintInfo.step);
          ghostEl.appendChild(badge);
          cellEl.appendChild(ghostEl);
        }
        cellEl.addEventListener('click', () => handleEmptyCellClick(i));
      } else {
        const dieEl = createDieElement(cellData, {
          locked: cellData.locked,
          unlocked: !cellData.locked,
        });
        if (!cellData.locked) {
          dieEl.addEventListener('pointerdown', (e) =>
            startPointerInteraction(e, { kind: 'board', index: i }, dieEl)
          );
        } else if (isJokerTarget) {
          dieEl.addEventListener('click', () => handleEmptyCellClick(i));
        }
        cellEl.appendChild(dieEl);
        if (isOverlayHint) {
          const ov = document.createElement('div');
          ov.className = 'hint-joker-overlay';
          ov.setAttribute('aria-hidden', 'true');
          const star = document.createElement('span');
          star.className = 'hint-joker-star';
          star.textContent = '★';
          const tag = document.createElement('span');
          tag.className = 'hint-joker-tag';
          tag.textContent = '上書';
          const badge = document.createElement('span');
          badge.className = 'hint-step-badge';
          badge.textContent = String(hintInfo.step);
          ov.append(star, tag, badge);
          cellEl.appendChild(ov);
        }
      }
      boardGridEl.appendChild(cellEl);
    }

    // Hint Banner
    if (activeHint && activeHint.ok) {
      const clearPct = Math.round(activeHint.nextClearChance * 100);
      const expScore = Math.round(activeHint.nextExpectedScore);
      const jokerPrefixes = {
        rescue: '💡 ★救済：',
        refund: '💡 ★使用（得点で即回収）：',
        cap: '💡 ★上限活用：',
        crowded: '💡 ★盤面整理：',
        big_combo: '💡 ★大チャンス：',
      };
      const prefix =
        activeHint.jokersUsed > 0
          ? jokerPrefixes[activeHint.jokerReason] || '💡 ★使用：'
          : '💡 ';
      const keepSuffix =
        state.jokers > 0 && activeHint.jokersUsed === 0 ? '（★温存）' : '';

      let text = '';
      if (activeHint.isPartialLock) {
        const steps = activeHint.placements.map((_, idx) => `${idx + 1}`).join('・');
        if (activeHint.followUpClears > 0) {
          text = `${prefix}2手読み：まず ${steps} で途中ロック（${activeHint.immediateClears}マス消去 +${activeHint.immediateScore}点）→ 残り配置で計${activeHint.totalHandClears}マス消去（計+${activeHint.totalHandScore}点）＋ 次ロール期待値 +${expScore}点${keepSuffix}`;
        } else {
          text = `${prefix}2手読み：まず ${steps} で途中ロック（${activeHint.immediateClears}マス消去 +${activeHint.immediateScore}点）→ 残り配置後 次ロール期待値 +${expScore}点（消去率 ${clearPct}%）${keepSuffix}`;
        }
      } else if (activeHint.immediateClears > 0) {
        text = `${prefix}即時 ${activeHint.immediateClears}マス消去（+${activeHint.immediateScore}点）＋ 次ロール期待値 +${expScore}点（消去率 ${clearPct}%）${keepSuffix}`;
      } else {
        const immText = activeHint.immediateScore > 0 ? `即時 +${activeHint.immediateScore}点 ＋ ` : '';
        text = `${prefix}${immText}次ロール期待値 +${expScore}点（消去率 ${clearPct}%）${keepSuffix}`;
      }
      hintBannerTextEl.textContent = text;
      hintBannerEl.hidden = false;
    } else {
      hintBannerEl.hidden = true;
    }

    // Live preview
    const preview = E.evaluateBoard(state.board);
    updateBoardGroupHighlights();
    previewChipsEl.innerHTML = '';
    if (preview.matches.length === 0) {
      const ph = document.createElement('span');
      ph.className = 'preview-placeholder';
      ph.textContent =
        E.countUnlockedDice(state.board) > 0
          ? 'まだ役は成立していません'
          : 'ダイスを配置すると成立する役が表示されます';
      previewChipsEl.appendChild(ph);
      previewTotalEl.textContent = '';
    } else {
      preview.matches.forEach(({ group, combo }) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `preview-chip${combo.clears ? ' is-prime' : ''}`;
        chip.textContent = `${combo.shortName} +${combo.points}`;
        if (combo.clears) {
          const clr = document.createElement('span');
          clr.className = 'chip-clear';
          clr.textContent = '消';
          chip.appendChild(clr);
        }
        chip.title = `${group.label}: ${combo.name}${combo.jokerCount > 0 ? ` (★×${combo.jokerCount}で減額)` : ''}`;
        chip.addEventListener('mouseenter', () => {
          hoveredGroupCells = group.cells;
          updateBoardGroupHighlights();
        });
        chip.addEventListener('mouseleave', () => {
          hoveredGroupCells = null;
          updateBoardGroupHighlights();
        });
        chip.addEventListener('focus', () => {
          hoveredGroupCells = group.cells;
          updateBoardGroupHighlights();
        });
        chip.addEventListener('blur', () => {
          hoveredGroupCells = null;
          updateBoardGroupHighlights();
        });
        previewChipsEl.appendChild(chip);
      });

      const total = preview.totalPoints + (preview.isAllClear ? E.ALL_CLEAR_BONUS : 0);
      previewTotalEl.textContent = `+${total}点${preview.isAllClear ? ' ★全消去' : ''}`;
    }

    // Tray
    diceTrayEl.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const slot = document.createElement('div');
      slot.className = 'tray-slot';
      const die = state.tray[i];
      if (die) {
        const isSelected = selection && selection.kind === 'tray' && selection.index === i;
        const dieEl = createDieElement(die, {
          selected: isSelected,
          rollIn: rollInIds.has(die.id),
        });
        dieEl.setAttribute('role', 'button');
        dieEl.setAttribute('tabindex', '0');
        dieEl.addEventListener('pointerdown', (e) =>
          startPointerInteraction(e, { kind: 'tray', index: i }, dieEl)
        );
        dieEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectSource({ kind: 'tray', index: i });
          }
        });
        const trayHintStep = hintByTray.get(i);
        if (trayHintStep !== undefined) {
          const badge = document.createElement('span');
          badge.className = 'hint-step-badge';
          badge.setAttribute('aria-hidden', 'true');
          badge.textContent = String(trayHintStep);
          dieEl.appendChild(badge);
        }
        slot.appendChild(dieEl);

        const keyBadge = document.createElement('span');
        keyBadge.className = 'tray-slot-key';
        keyBadge.setAttribute('aria-hidden', 'true');
        keyBadge.textContent = String(i + 1);
        slot.appendChild(keyBadge);
      }
      diceTrayEl.appendChild(slot);
    }

    // Action buttons & hint
    const unlockedCount = E.countUnlockedDice(state.board);
    const emptyCount = E.countEmptyCells(state.board);
    const ready = E.canLockAndRoll(state);

    btnResetTurn.disabled = unlockedCount === 0 || state.gameOver || isAnimating || autoRunning;
    btnLockRoll.disabled = !ready || isAnimating || autoRunning;
    btnLockRoll.classList.remove('is-partial');

    if (state.gameOver) {
      btnLockRoll.textContent = 'GAME OVER';
      trayHintEl.textContent = 'リトライで再挑戦できます';
    } else if (unlockedCount === 0) {
      if (emptyCount === 0 && state.jokers > 0 && E.hasNonJokerOnBoard(state.board)) {
        btnLockRoll.textContent = '★を重ねて配置';
        trayHintEl.textContent = '盤面満杯！ジョーカーを既存ダイスに重ねられます';
      } else {
        btnLockRoll.textContent = 'ダイスを配置';
        trayHintEl.textContent = '1個以上置くとロック可能（タップ／ドラッグ）';
      }
    } else if (state.tray.length > 0) {
      btnLockRoll.classList.add('is-partial');
      btnLockRoll.textContent = `ロック（残り${state.tray.length}個）`;
      trayHintEl.textContent = '置いた分だけ確定・消去（残りは手元に残ります）';
    } else {
      btnLockRoll.textContent = '確定＆ロール';
      trayHintEl.textContent = 'Enter またはボタンで確定＆次ロール';
    }

    // History
    renderHistory();

    // Clear rollIn flags after render so subsequent interactions don't re-animate
    if (rollInIds.size > 0) {
      rollInIds.clear();
    }
  }

  function renderHistory() {
    historyListEl.innerHTML = '';
    if (historyEntries.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'history-empty';
      empty.textContent = 'まだ確定したターンはありません';
      historyListEl.appendChild(empty);
      return;
    }
    historyEntries.forEach((entry) => {
      const li = document.createElement('li');
      li.className = 'history-item';

      const head = document.createElement('div');
      head.className = 'history-item-head';
      const turnSpan = document.createElement('span');
      turnSpan.textContent = `Turn ${entry.turn}`;
      const ptsSpan = document.createElement('span');
      ptsSpan.className = `history-pts${entry.hasPrime ? ' is-prime' : ''}`;
      ptsSpan.textContent = `+${entry.points}`;
      head.append(turnSpan, ptsSpan);

      const detail = document.createElement('div');
      detail.className = 'history-detail';
      detail.textContent = entry.summary;

      li.append(head, detail);
      historyListEl.appendChild(li);
    });
  }

  function clearAutoTimer() {
    if (autoTimer) {
      clearTimeout(autoTimer);
      autoTimer = null;
    }
  }

  function stopAutoPlay(silent = false) {
    clearAutoTimer();
    if (!autoRunning) return;
    autoRunning = false;
    autoStatusText = '';
    if (!silent) {
      render();
    }
  }

  function formatAutoStatus(hint) {
    const jokerLabels = {
      rescue: '★救済',
      refund: '★回収',
      cap: '★上限活用',
      crowded: '★盤面整理',
      big_combo: '★大チャンス',
    };
    const parts = [];
    if (hint.jokersUsed > 0) {
      parts.push(jokerLabels[hint.jokerReason] || '★使用');
    }
    if (hint.isPartialLock) {
      parts.push('2手読み・途中ロック');
    }
    if (hint.immediateClears > 0) {
      parts.push(`${hint.immediateClears}マス消去 +${hint.immediateScore}`);
    } else if (hint.immediateScore > 0) {
      parts.push(`+${hint.immediateScore}点`);
    } else {
      parts.push(`期待値 +${Math.round(hint.nextExpectedScore)}`);
    }
    return `🤖 ${parts.join(' / ')}`;
  }

  function applyOneAutoPlacement(p) {
    if (p.isJoker) {
      return E.placeJoker(state, p.cellIndex);
    }
    const idx = state.tray.findIndex((t) => t.id === p.die.id);
    if (idx >= 0) {
      return E.placeTrayDie(state, idx, p.cellIndex);
    }
    return { ok: false };
  }

  function runAutoStep() {
    clearAutoTimer();
    if (!autoRunning) return;
    if (state.gameOver) {
      stopAutoPlay();
      return;
    }
    if (isAnimating || rulesDialog.open || gameoverDialog.open) return;

    const cfg = AUTO_SPEEDS[autoSpeed] || AUTO_SPEEDS.normal;

    if (state.tray.length === 0 && E.countUnlockedDice(state.board) > 0) {
      handleLockAndRoll();
      return;
    }

    const hint = Hint.computeHint(state, { sampleCount: cfg.sampleCount });
    if (!hint || !hint.ok) {
      if (E.canLockAndRoll(state)) {
        handleLockAndRoll();
      } else {
        stopAutoPlay();
        showToast('自動プレイを終了しました', 1800);
      }
      return;
    }

    autoStatusText = formatAutoStatus(hint);
    const placements = hint.placements.slice();

    if (cfg.placeDelay === 0) {
      placements.forEach((p) => applyOneAutoPlacement(p));
      render();
      autoTimer = setTimeout(() => {
        if (autoRunning) handleLockAndRoll();
      }, cfg.lockPause);
      return;
    }

    let i = 0;
    const placeNext = () => {
      if (!autoRunning || state.gameOver || isAnimating) return;
      if (i >= placements.length) {
        autoTimer = setTimeout(() => {
          if (autoRunning) handleLockAndRoll();
        }, cfg.lockPause);
        return;
      }
      const res = applyOneAutoPlacement(placements[i]);
      if (res.ok) Sound.place();
      i++;
      render();
      autoTimer = setTimeout(placeNext, cfg.placeDelay);
    };
    placeNext();
  }

  function startAutoPlay() {
    Sound.unlock();
    if (state.gameOver || isAnimating) return;
    clearHint();
    autoRunning = true;
    usedAutoInGame = true;
    autoStatusText = '🤖 思考中…';
    render();
    autoTimer = setTimeout(runAutoStep, 30);
  }

  function toggleAutoPlay() {
    if (autoRunning) {
      stopAutoPlay();
    } else {
      startAutoPlay();
    }
  }

  function setAutoSpeed(speed) {
    if (!AUTO_SPEEDS[speed]) return;
    autoSpeed = speed;
    autoSpeedBtns.forEach((b) => {
      b.classList.toggle('is-active', b.dataset.autoSpeed === autoSpeed);
    });
  }

  function selectSource(source) {
    Sound.unlock();
    if (state.gameOver || isAnimating || autoRunning) return;
    if (source.kind === 'joker' && state.jokers <= 0) return;
    if (source.kind === 'tray' && source.index >= state.tray.length) return;
    if (selection && selection.kind === source.kind && selection.index === source.index) {
      selection = null;
    } else {
      selection = source;
      Sound.select();
    }
    render();
  }

  function clearHint() {
    activeHint = null;
  }

  function toggleHint() {
    Sound.unlock();
    if (state.gameOver || isAnimating || autoRunning) return;
    if (activeHint) {
      clearHint();
      render();
      return;
    }
    if (!Hint || typeof Hint.computeHint !== 'function') {
      showToast('ヒント機能が読み込まれていません', 2000);
      return;
    }
    const res = Hint.computeHint(state);
    if (!res.ok) {
      if (res.reason === 'all_placed') {
        showToast('手札はすべて配置済みです', 1800);
      } else if (res.reason === 'board_full') {
        showToast('空きマスがありません（★を重ねてください）', 2200);
      } else {
        showToast('ヒントを計算できませんでした', 1800);
      }
      return;
    }
    activeHint = res;
    Sound.select();
    render();
  }

  function handleEmptyCellClick(cellIndex) {
    Sound.unlock();
    if (state.gameOver || isAnimating || autoRunning) return;
    if (dragState && dragState.moved) return;

    ensureValidSelection();
    if (!selection) return;

    let res;
    if (selection.kind === 'joker') {
      res = E.placeJoker(state, cellIndex);
      if (res.ok) {
        clearHint();
        selection = null;
        Sound.place();
        render();
      }
    } else if (selection.kind === 'tray') {
      const placedIdx = selection.index;
      res = E.placeTrayDie(state, placedIdx, cellIndex);
      if (res.ok) {
        clearHint();
        selection = state.tray.length > 0 ? { kind: 'tray', index: 0 } : null;
        Sound.place();
        render();
      }
    }
  }

  function handleUnlockedBoardTap(cellIndex) {
    Sound.unlock();
    if (state.gameOver || isAnimating || autoRunning) return;

    const target = state.board[cellIndex];
    if (selection && selection.kind === 'joker' && target && !target.isJoker) {
      const res = E.placeJoker(state, cellIndex);
      if (res.ok) {
        clearHint();
        selection = null;
        Sound.place();
        render();
        return;
      }
    }

    const res = E.returnUnlockedDie(state, cellIndex);
    if (res.ok) {
      clearHint();
      Sound.returnDie();
      if (!res.die.isJoker) {
        selection = { kind: 'tray', index: state.tray.length - 1 };
      }
      render();
    }
  }

  // Unified Pointer Events Drag & Drop + Tap
  function startPointerInteraction(event, source, sourceEl) {
    if (state.gameOver || isAnimating || autoRunning) return;
    if (event.button !== undefined && event.button !== 0) return;

    Sound.unlock();
    event.preventDefault();

    const startX = event.clientX;
    const startY = event.clientY;
    const pointerId = event.pointerId;

    let ghost = null;
    let moved = false;
    let currentDropCell = null;

    const cleanupDrag = () => {
      if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
      sourceEl.classList.remove('is-dragging-source');
      if (currentDropCell) currentDropCell.classList.remove('drop-target');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };

    const getCellAtPoint = (x, y) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return null;
      return el.closest('.board-cell');
    };

    const isOverTrayOrOutsideBoard = (x, y) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return true;
      if (el.closest('#tray-panel')) return true;
      if (el.closest('#joker-slots')) return true;
      if (!el.closest('#board-grid')) return true;
      return false;
    };

    const makeGhost = () => {
      if (source.kind === 'joker') {
        return createDieElement({ isJoker: true }, {});
      }
      if (source.kind === 'tray') {
        const die = state.tray[source.index];
        return die ? createDieElement(die, {}) : null;
      }
      if (source.kind === 'board') {
        const die = state.board[source.index];
        return die ? createDieElement(die, {}) : null;
      }
      return null;
    };

    dragState = { source, moved: false };

    const onMove = (moveEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        moved = true;
        dragState.moved = true;
        ghost = makeGhost();
        if (ghost) {
          ghost.classList.add('die-ghost');
          document.body.appendChild(ghost);
          sourceEl.classList.add('is-dragging-source');
        }
      }
      if (moved && ghost) {
        ghost.style.left = `${moveEvent.clientX}px`;
        ghost.style.top = `${moveEvent.clientY}px`;
        const cellEl = getCellAtPoint(moveEvent.clientX, moveEvent.clientY);
        if (currentDropCell && currentDropCell !== cellEl) {
          currentDropCell.classList.remove('drop-target');
          currentDropCell = null;
        }
        if (cellEl) {
          const idx = Number(cellEl.dataset.cellIndex);
          const targetDie = state.board[idx];
          let canDrop = false;
          if (source.kind === 'joker') {
            canDrop = !targetDie || !targetDie.isJoker;
          } else if (source.kind === 'board') {
            const srcDie = state.board[source.index];
            if (srcDie && srcDie.isJoker) {
              canDrop = idx !== source.index && (!targetDie || !targetDie.isJoker);
            } else {
              canDrop =
                idx !== source.index &&
                (!targetDie || (!targetDie.locked && !(targetDie.isJoker && targetDie.replacedDie)));
            }
          } else {
            canDrop = targetDie === null;
          }
          if (canDrop) {
            cellEl.classList.add('drop-target');
            currentDropCell = cellEl;
          }
        }
      }
    };

    const onUp = (upEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      cleanupDrag();
      const didMove = moved;
      dragState = null;

      if (!didMove) {
        if (source.kind === 'board') {
          handleUnlockedBoardTap(source.index);
        } else {
          selectSource(source);
        }
        return;
      }

      const cellEl = getCellAtPoint(upEvent.clientX, upEvent.clientY);
      if (cellEl) {
        const toIdx = Number(cellEl.dataset.cellIndex);
        if (source.kind === 'tray') {
          const res = E.placeTrayDie(state, source.index, toIdx);
          if (res.ok) {
            clearHint();
            Sound.place();
            selection = state.tray.length > 0 ? { kind: 'tray', index: 0 } : null;
            render();
          }
        } else if (source.kind === 'joker') {
          const res = E.placeJoker(state, toIdx);
          if (res.ok) {
            clearHint();
            Sound.place();
            selection = null;
            render();
          }
        } else if (source.kind === 'board') {
          const res = E.moveUnlockedDie(state, source.index, toIdx);
          if (res.ok) {
            clearHint();
            Sound.place();
            render();
          }
        }
      } else if (source.kind === 'board' && isOverTrayOrOutsideBoard(upEvent.clientX, upEvent.clientY)) {
        handleUnlockedBoardTap(source.index);
      }
    };

    const onCancel = () => {
      cleanupDrag();
      dragState = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }

  function handleResetTurn() {
    Sound.unlock();
    if (state.gameOver || isAnimating || autoRunning) return;
    const res = E.resetTurnPlacements(state);
    if (res.returnedCount > 0) {
      clearHint();
      Sound.returnDie();
      selection = state.tray.length > 0 ? { kind: 'tray', index: 0 } : null;
      render();
    }
  }

  function pushHistory(turnNumber, summary) {
    const names = summary.evalResult.matches.map((m) => m.combo.shortName);
    if (summary.isAllClear) names.push('ALL CLEAR +250');
    if (summary.maxJokerBonusCount > 0) names.push(`★MAX +${summary.maxJokerBonusCount * E.MAX_JOKER_BONUS}`);
    historyEntries.unshift({
      turn: summary.didRoll ? `${turnNumber}` : `${turnNumber} (途中)`,
      points: summary.turnPoints,
      hasPrime: summary.evalResult.clearedIndices.size > 0 || summary.isAllClear,
      summary: names.length > 0 ? names.join(' / ') : '役なし（ロック）',
    });
    if (historyEntries.length > 25) historyEntries.pop();
  }

  function prefersReducedMotion() {
    return Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function triggerBoardBurst(cls, durationMs) {
    if (!boardFrameEl) return;
    boardFrameEl.classList.remove('is-clear-burst', 'is-clear-mega', 'is-all-clear-burst');
    void boardFrameEl.offsetWidth;
    boardFrameEl.classList.add(cls);
    if (boardBurstTimer) clearTimeout(boardBurstTimer);
    boardBurstTimer = setTimeout(() => {
      boardFrameEl.classList.remove('is-clear-burst', 'is-clear-mega', 'is-all-clear-burst');
    }, durationMs);
  }

  function spawnParticle(x, y, palette, delayMs, spreadScale = 1) {
    const p = document.createElement('span');
    const isSpark = Math.random() < 0.42;
    p.className = `fx-particle ${isSpark ? 'is-spark' : 'is-shard'}`;
    if (isSpark) {
      p.textContent = Math.random() < 0.6 ? '✦' : '★';
    }
    const angle = Math.random() * Math.PI * 2;
    const dist = (38 + Math.random() * 68) * spreadScale;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist - 10;
    const rot = (Math.random() < 0.5 ? -1 : 1) * (140 + Math.random() * 260);
    const dur = Math.round(580 + Math.random() * 260);
    const size = isSpark
      ? Math.round(12 + Math.random() * 8)
      : Math.round(7 + Math.random() * 6);
    const colorPick = Math.random();
    const color =
      colorPick < 0.52 ? palette.main : colorPick < 0.8 ? palette.accent : '#fef08a';

    p.style.setProperty('--px', `${x.toFixed(1)}px`);
    p.style.setProperty('--py', `${y.toFixed(1)}px`);
    p.style.setProperty('--dx', `${dx.toFixed(1)}px`);
    p.style.setProperty('--dy', `${dy.toFixed(1)}px`);
    p.style.setProperty('--p-rot', `${Math.round(rot)}deg`);
    p.style.setProperty('--p-dur', `${dur}ms`);
    p.style.setProperty('--p-delay', `${delayMs}ms`);
    p.style.setProperty('--p-size', `${size}px`);
    p.style.setProperty('--p-scale', `${(0.85 + Math.random() * 0.45).toFixed(2)}`);
    p.style.setProperty('--p-color', color);
    p.style.setProperty('--p-glow', palette.glow);

    boardFxLayerEl.appendChild(p);
    setTimeout(() => p.remove(), delayMs + dur + 60);
  }

  function spawnClearEffects(preEval, cells, mode) {
    const reduced = prefersReducedMotion();
    const isTurbo = mode === 'turbo';
    const isFast = mode === 'fast';
    const clearedList = Array.from(preEval.clearedIndices).sort((a, b) => a - b);
    const primeMatches = preEval.matches.filter((m) => m.combo.clears);
    const isMega =
      preEval.isAllClear ||
      primeMatches.length >= 2 ||
      preEval.clearedIndices.size >= 7 ||
      preEval.totalPoints >= 300;

    // 1. Staggered die pop & cell glow
    clearedList.forEach((idx, order) => {
      const cellEl = cells[idx];
      if (!cellEl) return;
      cellEl.classList.add('is-clearing-cell');
      const dieEl = cellEl.querySelector('.die');
      if (dieEl) {
        const delayMs = isTurbo || reduced ? 0 : Math.min(order * 32, 150);
        dieEl.style.setProperty('--clear-delay', `${delayMs}ms`);
        dieEl.classList.add('is-clearing');
      }
    });

    if (isTurbo || !boardFrameEl || !boardFxLayerEl) return;

    // 2. Board impact pulse & shake
    if (!reduced) {
      if (preEval.isAllClear) {
        triggerBoardBurst('is-all-clear-burst', 880);
      } else if (isMega) {
        triggerBoardBurst('is-clear-mega', 700);
      } else {
        triggerBoardBurst('is-clear-burst', 580);
      }
    }

    const frameRect = boardFrameEl.getBoundingClientRect();
    const cellCenter = (idx) => {
      const el = cells[idx];
      if (!el) return { x: frameRect.width / 2, y: frameRect.height / 2 };
      const r = el.getBoundingClientRect();
      return {
        x: r.left - frameRect.left + r.width / 2,
        y: r.top - frameRect.top + r.height / 2,
      };
    };

    // 3. Per-cell shockwave ring, core flash, and burst particles
    if (!reduced) {
      const particlesPerCell = isFast ? 5 : isMega ? 13 : 10;
      const spreadScale = isMega ? 1.18 : 1.0;

      clearedList.forEach((idx, order) => {
        const die = state.board[idx];
        const palette =
          die && die.isJoker
            ? DIE_FX_COLORS.joker
            : DIE_FX_COLORS[(die && die.color) || 'yellow'] || DIE_FX_COLORS.yellow;
        const { x, y } = cellCenter(idx);
        const delayMs = isFast ? 0 : Math.min(order * 32, 150);

        const ring = document.createElement('span');
        ring.className = 'fx-ring';
        ring.style.left = `${x.toFixed(1)}px`;
        ring.style.top = `${y.toFixed(1)}px`;
        ring.style.setProperty('--fx-color', palette.main);
        ring.style.setProperty('--fx-glow', palette.glow);
        ring.style.setProperty('--fx-delay', `${delayMs}ms`);
        boardFxLayerEl.appendChild(ring);
        setTimeout(() => ring.remove(), delayMs + 600);

        const flash = document.createElement('span');
        flash.className = 'fx-flash';
        flash.style.left = `${x.toFixed(1)}px`;
        flash.style.top = `${y.toFixed(1)}px`;
        flash.style.setProperty('--fx-glow', palette.glow);
        flash.style.setProperty('--fx-delay', `${delayMs}ms`);
        boardFxLayerEl.appendChild(flash);
        setTimeout(() => flash.remove(), delayMs + 420);

        for (let k = 0; k < particlesPerCell; k++) {
          spawnParticle(x, y, palette, delayMs + Math.round(Math.random() * 60), spreadScale);
        }
      });
    }

    // 4. Centered combo callouts (persist smoothly past grid re-render)
    const placedCallouts = [];
    preEval.matches.forEach(({ group, combo }, mIdx) => {
      let sumX = 0;
      let sumY = 0;
      group.cells.forEach((idx) => {
        const c = cellCenter(idx);
        sumX += c.x;
        sumY += c.y;
      });
      const rawX = sumX / group.cells.length;
      let y = sumY / group.cells.length;
      const marginX = Math.min(82, frameRect.width * 0.24);
      const x = Math.max(marginX, Math.min(frameRect.width - marginX, rawX));

      // Avoid overlapping callouts at the same spot
      for (const prev of placedCallouts) {
        if (Math.abs(prev.x - x) < 70 && Math.abs(prev.y - y) < 30) {
          y = prev.y - 32;
        }
      }
      y = Math.max(26, Math.min(frameRect.height - 26, y));
      placedCallouts.push({ x, y });

      const callout = document.createElement('div');
      const isBigCombo = combo.clears && combo.points >= 300;
      callout.className = `fx-callout${combo.clears ? ' is-prime' : ''}${isBigCombo ? ' is-mega' : ''}`;
      callout.style.left = `${x.toFixed(1)}px`;
      callout.style.top = `${y.toFixed(1)}px`;
      callout.style.setProperty('--fx-delay', `${Math.min(mIdx * 70, 210)}ms`);

      const nameSpan = document.createElement('span');
      nameSpan.textContent = combo.shortName;
      const ptsSpan = document.createElement('span');
      ptsSpan.className = 'fx-callout-pts';
      ptsSpan.textContent = `+${combo.points}`;
      callout.append(nameSpan, ptsSpan);

      boardFxLayerEl.appendChild(callout);
      setTimeout(() => callout.remove(), 1100 + mIdx * 70);
    });

    // 5. Grand ALL CLEAR banner + golden fountain
    if (preEval.isAllClear) {
      const banner = document.createElement('div');
      banner.className = 'fx-all-clear-banner';
      banner.textContent = `★ ALL CLEAR! +${E.ALL_CLEAR_BONUS} ★`;
      boardFxLayerEl.appendChild(banner);
      setTimeout(() => banner.remove(), 1320);

      if (!reduced) {
        const cx = frameRect.width / 2;
        const cy = frameRect.height / 2;
        const palettes = [
          DIE_FX_COLORS.red,
          DIE_FX_COLORS.blue,
          DIE_FX_COLORS.green,
          DIE_FX_COLORS.yellow,
          DIE_FX_COLORS.joker,
        ];
        for (let k = 0; k < 24; k++) {
          const pal = palettes[k % palettes.length];
          spawnParticle(cx, cy, pal, 40 + Math.round(Math.random() * 140), 1.55);
        }
      }
    }
  }

  function handleLockAndRoll() {
    Sound.unlock();
    if (isAnimating || !E.canLockAndRoll(state)) return;

    const currentTurn = state.turn;
    const preEval = E.evaluateBoard(state.board);
    const hasClears = preEval.clearedIndices.size > 0;

    if (hasClears) {
      isAnimating = true;
      btnLockRoll.disabled = true;
      btnResetTurn.disabled = true;

      const cells = boardGridEl.querySelectorAll('.board-cell');
      const fxMode = autoRunning ? autoSpeed : 'normal';
      spawnClearEffects(preEval, cells, fxMode);

      const primeCount = preEval.matches.filter((m) => m.combo.clears).length;
      if (preEval.isAllClear) {
        Sound.allClear();
        showToast(`ALL CLEAR! +${E.ALL_CLEAR_BONUS}点`, 2400);
      } else if (!(autoRunning && autoSpeed === 'turbo')) {
        Sound.clearPrime(primeCount);
      }

      const clearMs = autoRunning ? AUTO_SPEEDS[autoSpeed].clearWait : CLEAR_ANIM_MS;
      setTimeout(() => {
        finalizeLockAndRoll(currentTurn);
        isAnimating = false;
        render();
        if (autoRunning && !state.gameOver) {
          clearAutoTimer();
          autoTimer = setTimeout(runAutoStep, AUTO_SPEEDS[autoSpeed].nextTurnDelay);
        }
      }, clearMs);
    } else {
      finalizeLockAndRoll(currentTurn);
      render();
      if (autoRunning && !state.gameOver) {
        clearAutoTimer();
        autoTimer = setTimeout(runAutoStep, AUTO_SPEEDS[autoSpeed].nextTurnDelay);
      }
    }
  }

  function finalizeLockAndRoll(turnNumber) {
    const summary = E.lockAndRoll(state);
    if (!summary.ok) return;

    if (!usedAutoInGame && state.score > bestScore) {
      saveBestScore(state.score);
    }

    const isTurboAuto = autoRunning && autoSpeed === 'turbo';
    clearHint();
    pushHistory(turnNumber, summary);
    rollInIds = isTurboAuto ? new Set() : new Set(summary.rolledDice.map((d) => d.id));
    selection = state.tray.length > 0 ? { kind: 'tray', index: 0 } : null;
    hoveredGroupCells = null;

    if (summary.jokersEarned > 0) {
      Sound.jokerEarned();
      showToast(`ジョーカー ★ ×${summary.jokersEarned} 獲得！`, 2200);
    } else if (summary.maxJokerBonusCount > 0) {
      Sound.jokerEarned();
      showToast(`ジョーカーMAXボーナス +${summary.maxJokerBonusCount * E.MAX_JOKER_BONUS}点！`, 2200);
    } else if (!isTurboAuto && summary.evalResult.clearedIndices.size === 0 && summary.turnPoints > 0) {
      Sound.score();
      showToast(`+${summary.turnPoints}点`, 1200);
    }

    if (summary.needsJokerRescue) {
      if (!isTurboAuto) Sound.score();
      showToast('盤面満杯！ジョーカー(★)を重ねて消去できます', 2800);
    } else if (summary.gameOver) {
      stopAutoPlay(true);
      Sound.gameOver();
      openGameOverDialog();
    } else if (!isTurboAuto && summary.evalResult.clearedIndices.size === 0) {
      if (summary.didRoll) {
        Sound.roll();
      } else if (summary.turnPoints === 0) {
        Sound.place();
      }
    }
  }

  function openGameOverDialog() {
    const isNewBest = !usedAutoInGame && state.score > 0 && state.score >= bestScore;
    gameoverNewBestEl.hidden = !isNewBest;
    gameoverAutoNoteEl.hidden = !usedAutoInGame;
    gameoverScoreEl.textContent = String(state.score);
    goBestEl.textContent = String(bestScore);
    goTurnsEl.textContent = String(state.turn);
    goClearedEl.textContent = String(state.totalCleared);
    goBestTurnEl.textContent = String(state.bestTurnScore);
    gameoverDialog.showModal();
  }

  function restartGame() {
    Sound.unlock();
    stopAutoPlay(true);
    if (isAnimating) return;
    state = E.createGameState();
    historyEntries = [];
    hoveredGroupCells = null;
    usedAutoInGame = false;
    clearHint();
    if (boardFxLayerEl) boardFxLayerEl.innerHTML = '';
    selection = state.tray.length > 0 ? { kind: 'tray', index: 0 } : null;
    rollInIds = new Set(state.tray.map((d) => d.id));
    Sound.roll();
    render();
  }

  // Fallback for browsers without <dialog closedby="any"> (e.g., Safari)
  function installDialogLightDismissFallback() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
        pressedOutside = false;
      });
    });
  }

  // Event listeners
  btnAuto.addEventListener('click', toggleAutoPlay);
  btnAutoStop.addEventListener('click', () => stopAutoPlay());
  autoSpeedBtns.forEach((b) => {
    b.addEventListener('click', () => setAutoSpeed(b.dataset.autoSpeed));
  });

  btnHint.addEventListener('click', toggleHint);
  btnHintClose.addEventListener('click', () => {
    clearHint();
    render();
  });

  btnRules.addEventListener('click', () => {
    stopAutoPlay();
    Sound.unlock();
    rulesDialog.showModal();
  });

  btnSound.addEventListener('click', () => {
    Sound.toggleMute();
    updateSoundUI();
    if (!Sound.isMuted()) {
      Sound.unlock();
      Sound.select();
    }
  });

  btnRestart.addEventListener('click', () => {
    stopAutoPlay();
    if (state.score > 0 && !state.gameOver) {
      if (!window.confirm('現在のゲームを終了して最初からやり直しますか？')) {
        return;
      }
    }
    restartGame();
  });

  function bindResponsiveButton(buttonEl, handler) {
    let activePointer = null;
    let lastTouchActivatedAt = 0;

    const cleanup = () => {
      buttonEl.classList.remove('is-pressed');
      activePointer = null;
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    };

    const onPointerUp = (upEvent) => {
      if (!activePointer || upEvent.pointerId !== activePointer.id) return;
      const startX = activePointer.x;
      const startY = activePointer.y;
      cleanup();
      if (buttonEl.disabled) return;

      const rect = buttonEl.getBoundingClientRect();
      const slop = 16;
      const inside =
        upEvent.clientX >= rect.left - slop &&
        upEvent.clientX <= rect.right + slop &&
        upEvent.clientY >= rect.top - slop &&
        upEvent.clientY <= rect.bottom + slop;
      const dist = Math.hypot(upEvent.clientX - startX, upEvent.clientY - startY);

      if (inside && dist < 48) {
        upEvent.preventDefault();
        lastTouchActivatedAt = performance.now();
        handler();
      }
    };

    const onPointerCancel = (cancelEvent) => {
      if (!activePointer || cancelEvent.pointerId !== activePointer.id) return;
      cleanup();
    };

    buttonEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (!e.isPrimary || buttonEl.disabled) return;
      Sound.unlock();
      e.preventDefault();
      if (activePointer) cleanup();
      activePointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
      buttonEl.classList.add('is-pressed');
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    });

    buttonEl.addEventListener('click', () => {
      if (performance.now() - lastTouchActivatedAt < 650) return;
      if (buttonEl.disabled) return;
      handler();
    });
  }

  bindResponsiveButton(btnResetTurn, handleResetTurn);
  bindResponsiveButton(btnLockRoll, handleLockAndRoll);

  gameoverDialog.addEventListener('close', () => {
    const val = gameoverDialog.returnValue;
    gameoverDialog.returnValue = '';
    if (val === 'restart') {
      restartGame();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (rulesDialog.open || gameoverDialog.open || state.gameOver) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === 'a' || e.key === 'A') {
      toggleAutoPlay();
      return;
    }
    if (e.key === 'Escape' && autoRunning) {
      stopAutoPlay();
      return;
    }
    if (autoRunning || isAnimating) return;

    if (e.key >= '1' && e.key <= '4') {
      const idx = Number(e.key) - 1;
      if (idx < state.tray.length) {
        selectSource({ kind: 'tray', index: idx });
      }
    } else if (e.key === 'j' || e.key === 'J') {
      if (state.jokers > 0) {
        selectSource({ kind: 'joker' });
      }
    } else if (e.key === 'h' || e.key === 'H') {
      toggleHint();
    } else if (e.key === 'z' || e.key === 'Z') {
      handleResetTurn();
    } else if ((e.key === 'Enter' || e.key === ' ') && tag !== 'BUTTON') {
      if (E.canLockAndRoll(state)) {
        e.preventDefault();
        handleLockAndRoll();
      }
    }
  });

  // Init
  buildStaticReferences();
  updateSoundUI();
  installDialogLightDismissFallback();
  rollInIds = new Set(state.tray.map((d) => d.id));
  render();
})();
