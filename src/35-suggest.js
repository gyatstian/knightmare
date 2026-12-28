  /* ------------------------------------------------------------------ */
  /*  Move suggestion                                                    */
  /* ------------------------------------------------------------------ */

  const SUGGEST_TAG = 'knightmare-suggest';
  let suggestBoard = null;
  let suggestFen = '';
  let suggestUci = '';
  let suggestSide = 'w';
  let suggestMark = null;

  function suggestForUser(board, side) {
    const game = getGame(board);
    let live = false;
    let known = false;
    try {
      if (game && typeof game.isPlaying === 'function') {
        known = true;
        live = Boolean(game.isPlaying());
      }
    } catch (_) {}
    if (!known) live = document.body.classList.contains('playing');
    if (!live) return true;
    let pa = null;
    try { pa = game && typeof game.getPlayingAs === 'function' ? game.getPlayingAs() : null; } catch (_) {}
    if (pa === 1 || pa === 'w' || pa === 'white') return side !== 'b';
    if (pa === 2 || pa === 'b' || pa === 'black') return side !== 'w';
    return true;
  }

  function suggestBoardOver(board) {
    const game = getGame(board);
    try { return Boolean(game && typeof game.isGameOver === 'function' && game.isGameOver()); } catch (_) {}
    return false;
  }

  function isSuggestMark(m, uci) {
    if (!m) return false;
    if (m.tags && typeof m.tags.includes === 'function' && m.tags.includes(SUGGEST_TAG)) return true;
    const from = uci ? uci.slice(0, 2) : '';
    const to = uci ? uci.slice(2, 4) : '';
    return Boolean(from && to && m.type === 'arrow' && m.data && m.data.from === from && m.data.to === to);
  }

  function hasSuggestMark(mk, uci) {
    if (!mk) return false;
    try {
      if (typeof mk.getAll === 'function') {
        return (mk.getAll() || []).some((m) => isSuggestMark(m, uci));
      }
    } catch (_) {}
    return Boolean(suggestMark);
  }

  function removeSuggestMarks(mk, uci) {
    if (!mk) return;
    try {
      if (typeof mk.getAll === 'function' && typeof mk.removeOne === 'function') {
        let found = false;
        for (const m of (mk.getAll() || [])) {
          if (isSuggestMark(m, uci)) {
            found = true;
            mk.removeOne(m.key ?? m);
          }
        }
        if (found) { suggestMark = null; return; }
      }
      if (suggestMark && typeof mk.removeOne === 'function') {
        mk.removeOne(suggestMark.key ?? suggestMark);
        suggestMark = null;
      }
    } catch (_) {}
  }

  function clearSuggestion() {
    if (!suggestBoard && !suggestUci && !suggestMark && !suggestFen) return;
    const boards = [];
    if (suggestBoard) boards.push(suggestBoard);
    const board = findBoard();
    if (board && !boards.includes(board)) boards.push(board);
    for (const b of boards) {
      const game = getGame(b);
      if (game && game.markings) removeSuggestMarks(game.markings, suggestUci);
    }
    suggestBoard = null;
    suggestFen = '';
    suggestUci = '';
    suggestSide = 'w';
    suggestMark = null;
  }

  function addSuggestion(board, fen, uci, side) {
    const game = getGame(board);
    const mk = game && game.markings;
    if (!mk || typeof mk.addOne !== 'function') return;
    clearSuggestion();
    try {
      suggestMark = mk.addOne({
        type: 'arrow',
        tags: ['Arrows', SUGGEST_TAG],
        data: { from: uci.slice(0, 2), to: uci.slice(2, 4) },
      }) || null;
      suggestBoard = board;
      suggestFen = fen;
      suggestUci = uci;
      suggestSide = side;
    } catch (_) {
      suggestBoard = null;
      suggestFen = '';
      suggestUci = '';
      suggestSide = 'w';
      suggestMark = null;
    }
  }

  function setSuggestion(fen, uci, side) {
    if (!suggestEnabled || !uci || uci.length < 4) {
      clearSuggestion();
      return;
    }
    const board = findBoard();
    if (!board || readFen(board) !== fen) return;
    if (!suggestForUser(board, side) || suggestBoardOver(board)) {
      clearSuggestion();
      return;
    }
    if (suggestFen === fen && suggestUci === uci && suggestBoard === board) return;
    addSuggestion(board, fen, uci, side);
  }

  function ensureSuggestion(board, fen) {
    if (!suggestEnabled || !suggestUci || !suggestFen) return;
    if (suggestBoard !== board || fen !== suggestFen) {
      clearSuggestion();
      return;
    }
    if (!suggestForUser(board, suggestSide) || suggestBoardOver(board)) {
      clearSuggestion();
      return;
    }
    const game = getGame(board);
    const mk = game && game.markings;
    if (!mk || typeof mk.addOne !== 'function' || hasSuggestMark(mk, suggestUci)) return;
    const uci = suggestUci, side = suggestSide;
    clearSuggestion();
    addSuggestion(board, fen, uci, side);
  }

  function setSuggestEnabled(on) {
    suggestEnabled = Boolean(on);
    GM_setValue('suggest', suggestEnabled);
    if (suggestRowEl) suggestRowEl.setAttribute('aria-checked', String(suggestEnabled));
    if (!suggestEnabled) {
      clearSuggestion();
      if (!engineWanted()) teardownEngine();
    } else {
      refreshEval();
    }
    evalTick();
  }
