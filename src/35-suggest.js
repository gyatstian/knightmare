  /* ------------------------------------------------------------------ */
  /*  Move suggestion                                                    */
  /* ------------------------------------------------------------------ */

  const SUGGEST_TAG = 'knightmare-suggest';
  const THREAT_TAG = 'knightmare-threat';
  let suggestBoard = null;
  let suggestFen = '';
  let suggestUci = '';
  let suggestSide = 'w';
  let suggestMark = null;
  let keyPending = null;
  let keyPreview = null;
  let keyPlayedFen = '';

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
    if (m.tags && typeof m.tags.includes === 'function') {
      if (m.tags.includes(SUGGEST_TAG)) return true;
      if (m.tags.includes(THREAT_TAG)) return false;
    }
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

  function clearSuggestionMarks() {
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

  function clearSuggestion() {
    clearSuggestionMarks();
    setMoveInfo(null);
  }

  function addSuggestion(board, fen, uci, side) {
    const game = getGame(board);
    const mk = game && game.markings;
    if (!mk || typeof mk.addOne !== 'function') return;
    clearSuggestionMarks();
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

  function setSuggestion(fen, uci, side, cand) {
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
    const info = cand || { move: uci, pv: [uci] };
    if (suggestFen === fen && suggestUci === uci && suggestBoard === board) {
      setMoveInfo(info, fen, side);
      return;
    }
    addSuggestion(board, fen, uci, side);
    setMoveInfo(info, fen, side);
  }

  function ensureSuggestion(board, fen) {
    if (!(suggestEnabled || keyPreviewOn(fen)) || !suggestUci || !suggestFen) return;
    if (suggestBoard !== board || fen !== suggestFen) {
      if (keyPreviewOn(fen) && keyPreview.cand) {
        showKeyPreview(board, fen, keyPreview.side, keyPreview.cand);
        return;
      }
      clearSuggestion();
      return;
    }
    if (!suggestForUser(board, suggestSide) || suggestBoardOver(board)) {
      clearSuggestion();
      if (keyPreviewOn(fen)) keyPreview = null;
      return;
    }
    const game = getGame(board);
    const mk = game && game.markings;
    if (!mk || typeof mk.addOne !== 'function' || hasSuggestMark(mk, suggestUci)) return;
    const uci = suggestUci, side = suggestSide;
    clearSuggestionMarks();
    addSuggestion(board, fen, uci, side);
  }

  function keyPreviewOn(fen) {
    return Boolean(keyPreview && keyPreview.fen === fen);
  }

  function resetKeyAction() {
    keyPending = null;
    keyPreview = null;
    keyPlayedFen = '';
  }

  function proposalCandidate(fen, side) {
    if (!searchTop || !searchTop.move || searchFen !== fen) return null;
    if (suggestFocus === 'balanced') return searchTop;
    const styled = pickCandidate(searchCands, fen, side, suggestFocus, suggestCustom);
    return styled && styled.move ? styled : searchTop;
  }

  function showKeyPreview(board, fen, side, cand) {
    if (!cand || !cand.move || !board || readFen(board) !== fen) return false;
    if (!suggestForUser(board, side) || suggestBoardOver(board)) return false;
    keyPreview = { fen, side, cand };
    addSuggestion(board, fen, cand.move, side);
    setMoveInfo(cand, fen, side);
    return true;
  }

  function updateKeyAction() {
    if (keyPending) {
      const pending = keyPending;
      if (pending.fen !== lastFen) { keyPending = null; return; }
      const board = findBoard();
      if (!board || readFen(board) !== pending.fen || !canAutoPlay(board, pending.side)) {
        keyPending = null;
        return;
      }
      const cand = proposalCandidate(pending.fen, pending.side);
      if (!cand) return;
      keyPending = null;
      if (pending.mode === 'show') {
        showKeyPreview(board, pending.fen, pending.side, cand);
      } else if (keyPlayedFen !== pending.fen && playProposedMove(board, pending.fen, cand.move)) {
        keyPlayedFen = pending.fen;
      }
      return;
    }
    if (keyPreview && !suggestEnabled && keyPreview.fen === lastFen) {
      if (keyPlayedFen === keyPreview.fen) return;
      const cand = proposalCandidate(keyPreview.fen, keyPreview.side);
      if (!cand || cand.move === keyPreview.cand.move) return;
      const board = findBoard();
      if (board) showKeyPreview(board, keyPreview.fen, keyPreview.side, cand);
    }
  }

  function triggerBestMoveKey() {
    const board = findBoard();
    if (!board) return;
    const fen = readFen(board);
    if (!fen) return;
    const side = fen.split(' ')[1] || 'w';
    if (!canAutoPlay(board, side)) return;
    if (lastFen !== fen) {
      resetKeyAction();
      clearSuggestion();
      lastFen = fen;
      lastRawFen = rawFen(board) || fen;
    }
    if (keyPending && keyPending.fen === fen) return;
    if (keyPlayedFen === fen) return;
    const cand = proposalCandidate(fen, side);
    if (suggestEnabled) {
      if (cand) {
        if (playProposedMove(board, fen, cand.move)) keyPlayedFen = fen;
        return;
      }
      keyPending = { fen, side, mode: 'play' };
    } else {
      if (keyPreview && keyPreview.fen === fen && keyPreview.cand && keyPreview.cand.move) {
        if (playProposedMove(board, fen, keyPreview.cand.move)) {
          keyPlayedFen = fen;
          keyPreview = null;
          clearSuggestion();
        }
        return;
      }
      if (cand && showKeyPreview(board, fen, side, cand)) return;
      keyPending = { fen, side, mode: 'show' };
    }
    if (pendingFen !== fen && tbFen !== fen && !(searching && searchFen === fen)) requestEval(fen);
  }

  function setSuggestEnabled(on) {
    suggestEnabled = Boolean(on);
    GM_setValue('suggest', suggestEnabled);
    if (suggestRowEl) suggestRowEl.setAttribute('aria-checked', String(suggestEnabled));
    resetKeyAction();
    if (!suggestEnabled) {
      clearSuggestion();
      if (!engineWanted()) teardownEngine();
    } else {
      refreshEval();
    }
    evalTick();
  }

  function hotkeyBlocked(target) {
    if (panelRoot && panelRoot.activeElement) {
      return panelRoot.activeElement.matches('input, textarea, select, [contenteditable]');
    }
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]'));
  }

  window.addEventListener('keydown', (e) => {
    if (keybindCapturing || e.repeat || e.isComposing) return;
    if (!hotkeyMatches(e, moveHotkey) || hotkeyBlocked(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    triggerBestMoveKey();
  }, true);

  /* ------------------------------------------------------------------ */
  /*  Threat / hanging-piece overlay                                     */
  /* ------------------------------------------------------------------ */

  let threatBoard = null;
  let threatFen = '';
  let threatApplied = false;
  let threatMarks = [];

  function isThreatMark(m) {
    return Boolean(m && m.tags && typeof m.tags.includes === 'function' && m.tags.includes(THREAT_TAG));
  }

  function clearThreats() {
    if (!threatBoard && !threatFen && !threatApplied && !threatMarks.length) return;
    const boards = [];
    if (threatBoard) boards.push(threatBoard);
    const board = findBoard();
    if (board && !boards.includes(board)) boards.push(board);
    for (const b of boards) {
      const game = getGame(b);
      const mk = game && game.markings;
      if (!mk || typeof mk.removeOne !== 'function') continue;
      try {
        if (typeof mk.getAll === 'function') {
          for (const m of (mk.getAll() || [])) if (isThreatMark(m)) mk.removeOne(m.key ?? m);
        }
      } catch (_) {}
      for (const m of threatMarks) {
        try { mk.removeOne(m.key ?? m); } catch (_) {}
      }
    }
    threatBoard = null;
    threatFen = '';
    threatApplied = false;
    threatMarks = [];
  }

  function squareName(idx) {
    return String.fromCharCode(97 + (idx % 8)) + (8 - Math.floor(idx / 8));
  }

  function threatSpec(fen) {
    const b64 = focusBoard(fen);
    if (!b64) return null;
    const side = fen.split(' ')[1] || 'w';
    const ownWhite = side === 'w';
    const out = [];
    for (let i = 0; i < 64; i++) {
      const ch = b64[i];
      if (ch === '.' || ch.toLowerCase() === 'k') continue;
      const white = ch === ch.toUpperCase();
      if (white === ownWhite) {
        if (focusSeeCapture(b64, i, !ownWhite) > 0) {
          out.push({ type: 'circle', square: squareName(i) });
        }
      } else if (focusSeeCapture(b64, i, ownWhite) > 0) {
        const atk = focusLeastAttacker(b64, i, ownWhite);
        if (atk) out.push({ type: 'arrow', from: squareName(atk.idx), to: squareName(i) });
        else out.push({ type: 'circle', square: squareName(i) });
      }
    }
    return out;
  }

  function hasThreatMarks(mk) {
    if (!threatMarks.length) return true;
    try {
      if (typeof mk.getAll === 'function') {
        let n = 0;
        for (const m of (mk.getAll() || [])) if (isThreatMark(m)) n++;
        return n >= threatMarks.length;
      }
    } catch (_) {}
    return true;
  }

  function addThreatMarks(board, fen) {
    const game = getGame(board);
    const mk = game && game.markings;
    if (!mk || typeof mk.addOne !== 'function') return;
    clearThreats();
    threatBoard = board;
    threatFen = fen;
    threatApplied = true;
    const spec = threatSpec(fen) || [];
    for (const s of spec) {
      try {
        const mark = s.type === 'arrow'
          ? mk.addOne({ type: 'arrow', tags: ['Arrows', THREAT_TAG], data: { from: s.from, to: s.to } })
          : mk.addOne({ type: 'circle', tags: ['Circles', THREAT_TAG], data: { square: s.square } });
        if (mark) threatMarks.push(mark);
      } catch (_) {}
    }
  }

  function ensureThreats(board, fen) {
    if (!threatEnabled) return;
    const game = getGame(board);
    const mk = game && game.markings;
    if (!mk || typeof mk.addOne !== 'function') return;
    if (threatBoard === board && threatFen === fen && threatApplied && hasThreatMarks(mk)) return;
    addThreatMarks(board, fen);
  }

  function setThreatEnabled(on) {
    threatEnabled = Boolean(on);
    GM_setValue('threats', threatEnabled);
    if (threatRowEl) threatRowEl.setAttribute('aria-checked', String(threatEnabled));
    if (!threatEnabled) clearThreats();
    evalTick();
  }
