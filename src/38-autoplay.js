  /* ------------------------------------------------------------------ */
  /*  Auto-play and humanizer                                            */
  /* ------------------------------------------------------------------ */

  let autoTimer = 0;
  let autoFen = '';
  let autoUci = '';
  let autoPlan = null;
  let autoDoneFen = '';
  let autoPace = 1;
  let autoLastThink = 0;
  let autoMovesSinceLong = 0;
  let prevBoard64 = null;
  let prevSide = '';
  let lastMovedTo = '';
  let lastOppCaptured = false;
  let autoMovesSinceNerf = 99;

  const NERF_MODES = {
    slight: { label: 'Nerf slightly', chance: 0.06, cooldown: 5, min: 35, max: 95, target: 60, spread: 25 },
    dumbass: { label: 'Dumbass mode', chance: 0.16, cooldown: 2, min: 45, max: 140, target: 95, spread: 40 },
  };
  if (!NERF_MODES[nerfMode]) nerfMode = 'slight';

  const AUTO_SPEEDS = {
    slow: { label: 'Slow', scale: 2.15, sigma: 0.34, capture: 1200, capVal: 45, ponder: 0.20, longMul: 1.25, quick: 3200 },
    balanced: { label: 'Balanced', scale: 1.55, sigma: 0.32, capture: 850, capVal: 32, ponder: 0.15, longMul: 1.12, quick: 2400 },
    fast: { label: 'Fast', scale: 1.0, sigma: 0.30, capture: 480, capVal: 20, ponder: 0.10, longMul: 1.0, quick: 1600 },
  };
  if (!AUTO_SPEEDS[autoSpeed]) autoSpeed = 'balanced';

  function engineWanted() {
    return evalEnabled || suggestEnabled || autoPlay;
  }

  function parseClock(text) {
    const m = String(text || '').match(/(?:(\d+):)?(\d{1,2}):(\d{2}(?:\.\d+)?)/);
    if (m) return Math.round(((Number(m[1]) || 0) * 60 + Number(m[2])) * 60000 + parseFloat(m[3]) * 1000);
    const s = String(text || '').match(/\b(\d{1,2}\.\d)\b/);
    return s ? Math.round(parseFloat(s[1]) * 1000) : null;
  }

  function playerClockMs(side) {
    const cls = side === 'w' ? '.clock-white' : '.clock-black';
    const el = document.querySelector(cls + ' .clock-time-monospace') ||
      document.querySelector(cls + ' [role="timer"]') ||
      document.querySelector(cls);
    const shown = el ? parseClock(el.textContent) : null;
    if (shown !== null) return shown;
    const board = findBoard();
    const game = board && getGame(board);
    const c = game && game.clocks;
    if (c) {
      if (typeof c.white === 'number' && typeof c.black === 'number') return side === 'w' ? c.white : c.black;
      if (typeof c[1] === 'number' && typeof c[2] === 'number') return side === 'w' ? c[1] : c[2];
    }
    return null;
  }

  function timeClass(rem) {
    if (rem === null) return { scale: 1, frac: 0.05, ceil: 2400, bullet: false, blitz: false };
    if (rem <= 120000) return { scale: 0.55, frac: 0.055, ceil: 900, bullet: true, blitz: false };
    if (rem < 600000) return { scale: 0.8, frac: 0.06, ceil: 1700, bullet: false, blitz: true };
    return { scale: 1, frac: 0.05, ceil: 2400, bullet: false, blitz: false };
  }

  function rawFen(board) {
    const game = getGame(board);
    let raw = '';
    try {
      raw = game && typeof game.getFEN === 'function' ? game.getFEN() : (game && game.fen) || '';
    } catch (_) {}
    return typeof raw === 'string' ? raw : '';
  }

  function pieceCount(board64) {
    let n = 0;
    if (board64) for (const ch of board64) if (ch !== '.') n++;
    return n;
  }

  function makePlan(board, fen, side) {
    const game = getGame(board);
    const board64 = focusBoard(fen);
    let legal = [];
    try {
      legal = game && typeof game.getLegalMoves === 'function' ? (game.getLegalMoves() || []) : [];
    } catch (_) {}
    const legalN = legal.length || 20;
    let captures = 0, promos = 0, riskyCaps = 0, canRecapture = false;
    for (const m of legal) {
      if (!m || !m.to || m.to.length < 2) continue;
      const idx = (8 - parseInt(m.to[1], 10)) * 8 + (m.to.charCodeAt(0) - 97);
      if (board64 && idx >= 0 && idx < 64) {
        const target = board64[idx];
        if (target !== '.' && (side === 'w' ? target === target.toLowerCase() : target === target.toUpperCase())) {
          captures++;
          const feat = m.from && m.from.length === 2 ? focusFeatures(m.from + m.to + (m.promotion || ''), board64, side, 0) : null;
          if (feat && feat.isSacrifice) riskyCaps++;
        }
      }
      if (m.promotion) promos++;
      if (lastMovedTo && m.to === lastMovedTo) canRecapture = true;
    }
    const tact = Math.min(3, captures + promos);
    const parts = rawFen(board).split(/\s+/);
    const full = parseInt(parts[5], 10) || 1;
    const ply = (full - 1) * 2 + (side === 'b' ? 1 : 0);
    const opening = parts.length >= 6 && ply <= 10;
    const forced = legalN === 1;
    const recapture = lastOppCaptured && canRecapture;
    if (ply <= 1) {
      autoPace = 1;
      autoLastThink = 0;
      autoMovesSinceLong = 0;
      autoMovesSinceNerf = 99;
    }

    const rem = playerClockMs(side);
    const tc = timeClass(rem);
    const speed = AUTO_SPEEDS[autoSpeed] || AUTO_SPEEDS.balanced;
    const depthScale = Math.max(0.75, Math.min(1.25, evalDepth / 16));
    let d0 = 380 + 24 * Math.min(24, Math.max(0, legalN - 6)) +
      250 * tact + 180 * Math.min(2, riskyCaps);
    d0 *= speed.scale * depthScale;
    if (opening) d0 *= 0.70;
    if (forced) d0 = Math.min(d0, 190 * speed.scale);

    let D = Math.min(d0 * tc.scale, tc.ceil * speed.scale);
    if (rem !== null) {
      D = Math.min(D, Math.max(60, rem * tc.frac));
      D = Math.min(D, Math.max(60, rem - 300));
    }
    D = Math.max(D, (forced ? 110 : 190) * Math.min(1.7, speed.scale));
    if (rem !== null) D = Math.min(D, Math.max(60, rem * 0.12));

    autoPace = Math.max(0.85, Math.min(1.15, autoPace * (0.95 + Math.random() * 0.10)));
    const z = (Math.random() + Math.random() + Math.random() - 1.5) * 2;
    let T = D * autoPace * Math.exp(speed.sigma * z);
    T = Math.max(forced ? 100 : 150, Math.min(D * 1.75, T));
    if (autoLastThink > speed.quick) T *= 0.8;

    const longOk = !tc.bullet && !opening && (tact >= 2 || legalN >= 28) &&
      autoMovesSinceLong >= 6 && (rem === null || rem > 15000) &&
      !forced && !recapture && Math.random() < speed.ponder;
    if (longOk) {
      const longCap = ((tc.blitz || rem === null) ? 2600 : 3500) * speed.longMul;
      const remCap = rem === null ? longCap : Math.max(80, Math.min(longCap, rem * 0.08));
      T = Math.min(Math.max(T, Math.min(D * 2, longCap)), remCap);
      autoMovesSinceLong = 0;
    } else {
      autoMovesSinceLong++;
    }

    autoMovesSinceNerf++;
    const nm = nerf ? (NERF_MODES[nerfMode] || NERF_MODES.slight) : null;
    const nerfTurn = Boolean(nm) && !forced && !recapture && ply >= 4 &&
      autoMovesSinceNerf >= nm.cooldown && Math.random() < nm.chance;
    if (nerfTurn) {
      autoMovesSinceNerf = 0;
      T *= 1.25;
    }

    const clockCap = rem === null ? 4500 : Math.max(60, Math.min(rem * 0.12, rem - 300));
    T = Math.min(T, clockCap);
    T = Math.max(60, Math.round(T));
    autoLastThink = T;
    const tol = Math.max(8, Math.min(32, Math.round(8 + 0.011 * (T - 350))));
    const startAt = performance.now();
    const maxT = Math.max(T, Math.min(clockCap, tc.ceil * speed.scale));
    return { fen, side, startAt, deadline: startAt + T, maxDeadline: startAt + maxT, tol, forced, recapture, nerf: nerfTurn };
  }

  function captureDeadline(plan, uci) {
    if (!plan || plan.forced || !uci) return 0;
    const b64 = focusBoard(plan.fen);
    if (!b64) return 0;
    const feat = focusFeatures(uci, b64, plan.side, 0);
    if (!feat || !feat.isCapture) return 0;
    const speed = AUTO_SPEEDS[autoSpeed] || AUTO_SPEEDS.balanced;
    let ms = speed.capture + (feat.capVal || 0) * speed.capVal;
    if (plan.recapture) ms *= 0.6;
    if (feat.isSacrifice) ms *= 1.4;
    return Math.min(plan.startAt + Math.round(ms), plan.maxDeadline);
  }

  function pickNerfMove(plan) {
    const nm = NERF_MODES[nerfMode];
    if (!nerf || !nm || !humanize || !plan || !plan.nerf || !searchTop || !searchTop.move || searchTop.type !== 'cp') return '';
    if (plan.forced || plan.recapture) return '';
    const pool = [];
    for (const c of searchCands.values()) {
      if (!c || !c.move || c.type !== 'cp' || c.move === searchTop.move) continue;
      const loss = searchTop.val - c.val;
      if (loss >= nm.min && loss <= nm.max) {
        pool.push({ move: c.move, weight: Math.exp(-Math.abs(loss - nm.target) / nm.spread) });
      }
    }
    if (!pool.length) return '';
    let r = Math.random() * pool.reduce((sum, x) => sum + x.weight, 0);
    for (const x of pool) {
      r -= x.weight;
      if (r <= 0) return x.move;
    }
    return pool[0].move;
  }

  function pickAutoMove(plan) {
    if (!searchTop || !searchTop.move) return '';
    let pick = searchTop;
    if (suggestFocus !== 'balanced') {
      const styled = pickCandidate(searchCands, searchFen, searchSide, suggestFocus, suggestCustom);
      if (styled && styled.move) pick = styled;
    }
    const nerfed = pickNerfMove(plan);
    if (nerfed) return nerfed;
    if (!humanize || suggestFocus !== 'balanced' || !plan) return pick.move || '';
    if (pick.type === 'mate' || plan.forced || plan.recapture) return pick.move || '';
    const tol = plan.tol || 10;
    const pool = [];
    for (const c of searchCands.values()) {
      if (!c || !c.move || c.type !== 'cp') continue;
      const loss = searchTop.val - c.val;
      if (loss >= 0 && loss <= tol) pool.push({ move: c.move, weight: Math.exp(-loss / Math.max(4, tol / 2)) });
    }
    if (pool.length > 1) {
      let r = Math.random() * pool.reduce((sum, x) => sum + x.weight, 0);
      for (const x of pool) {
        r -= x.weight;
        if (r <= 0) { pick = { move: x.move }; break; }
      }
    }
    return pick.move || '';
  }

  function canAutoPlay(board, side) {
    const game = getGame(board);
    if (!game || typeof game.move !== 'function') return false;
    try {
      if (typeof game.isGameOver === 'function' && game.isGameOver()) return false;
      if (typeof game.isPlaying === 'function' && !game.isPlaying()) return false;
      if (typeof game.isViewingLive === 'function' && !game.isViewingLive()) return false;
      if (typeof game.getTurn === 'function') {
        const turn = game.getTurn();
        const ts = turn === 1 || turn === 'w' || turn === 'white' ? 'w' : turn === 2 || turn === 'b' || turn === 'black' ? 'b' : null;
        if (ts && ts !== side) return false;
      }
      const pa = typeof game.getPlayingAs === 'function' ? game.getPlayingAs() : null;
      const me = pa === 1 || pa === 'w' || pa === 'white' ? 'w' : pa === 2 || pa === 'b' || pa === 'black' ? 'b' : null;
      if (!me || me !== side) return false;
    } catch (_) {
      return false;
    }
    return true;
  }

  function cancelAutoMove() {
    if (autoTimer) {
      clearTimeout(autoTimer);
      autoTimer = 0;
    }
    autoFen = '';
    autoUci = '';
    autoPlan = null;
  }

  function scheduleAutoDeadline(delay) {
    if (autoTimer) {
      clearTimeout(autoTimer);
      autoTimer = 0;
    }
    if (!autoPlan) return;
    const plan = autoPlan;
    const wait = delay === undefined ? Math.max(0, plan.deadline - performance.now()) : delay;
    autoTimer = setTimeout(() => {
      autoTimer = 0;
      if (plan !== autoPlan || autoDoneFen === plan.fen) return;
      if (plan.nerf && !pickNerfMove(plan) && searching && performance.now() < plan.maxDeadline) {
        scheduleAutoDeadline(80);
        return;
      }
      const uci = pickAutoMove(plan);
      if (!uci) return;
      const capTarget = captureDeadline(plan, uci);
      if (capTarget > plan.deadline && capTarget > performance.now()) {
        plan.deadline = capTarget;
        scheduleAutoDeadline();
        return;
      }
      playAutoMove(plan.fen, uci);
    }, wait);
  }

  function onFenChanged(fen) {
    cancelAutoMove();
    autoDoneFen = '';
    const side = fen.split(' ')[1] || 'w';
    const board = findBoard();
    const board64 = focusBoard(fen);
    if (prevBoard64 && board64 && prevSide && prevSide !== side) {
      const moverWhite = prevSide === 'w';
      lastOppCaptured = pieceCount(board64) < pieceCount(prevBoard64);
      for (let i = 0; i < 64; i++) {
        const ch = board64[i];
        if (ch === prevBoard64[i] || ch === '.') continue;
        if (moverWhite ? ch === ch.toUpperCase() : ch === ch.toLowerCase()) {
          lastMovedTo = String.fromCharCode(97 + (i % 8)) + (8 - Math.floor(i / 8));
          break;
        }
      }
    }
    prevBoard64 = board64;
    prevSide = side;
    if (autoPlay && board && canAutoPlay(board, side)) {
      autoPlan = humanize ? makePlan(board, fen, side) : { fen, side, deadline: 0, tol: 10, forced: false, recapture: false, nerf: false };
      if (humanize) scheduleAutoDeadline();
    }
  }

  function armAutoMove() {
    if (!autoPlay || !searchFen || searchFen !== lastFen || pendingFen) return;
    const board = findBoard();
    if (!board || readFen(board) !== searchFen || autoDoneFen === searchFen) return;
    if (!canAutoPlay(board, searchSide) || !searchTop || !searchTop.move) return;
    if (!humanize) {
      const uci = pickAutoMove(null);
      if (!uci) return;
      cancelAutoMove();
      autoFen = searchFen;
      autoUci = uci;
      autoTimer = setTimeout(() => {
        autoTimer = 0;
        playAutoMove(autoFen, autoUci);
      }, 0);
      return;
    }
    if (!autoPlan || autoPlan.fen !== searchFen) {
      autoPlan = makePlan(board, searchFen, searchSide);
      scheduleAutoDeadline();
      return;
    }
    const now = performance.now();
    const uci = pickAutoMove(autoPlan);
    if (!uci) return;
    if (searchTop.type === 'mate' && searchTop.val > 0) {
      const quick = autoPlan.startAt + 420;
      if (quick < autoPlan.deadline) {
        autoPlan.deadline = Math.max(now, quick);
        scheduleAutoDeadline();
      }
    } else {
      const capTarget = captureDeadline(autoPlan, uci);
      if (capTarget > autoPlan.deadline) {
        autoPlan.deadline = capTarget;
        scheduleAutoDeadline();
      }
    }
    if (now >= autoPlan.deadline) {
      if (autoTimer) {
        clearTimeout(autoTimer);
        autoTimer = 0;
      }
      playAutoMove(autoPlan.fen, uci);
    }
  }

  function playAutoMove(fen, uci) {
    if (!autoPlay || fen !== lastFen || autoDoneFen === fen) return;
    const board = findBoard();
    if (!board || readFen(board) !== fen) return;
    if (!canAutoPlay(board, fen.split(' ')[1] || 'w')) return;
    const game = getGame(board);
    const legal = typeof game.getLegalMoves === 'function' ? game.getLegalMoves() : null;
    if (!legal) return;
    const from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci.slice(4, 5).toLowerCase();
    const move = legal.find((m) => m.from === from && m.to === to &&
      (!promo || String(m.promotion || '').toLowerCase() === promo));
    if (!move) return;
    autoDoneFen = fen;
    try {
      game.move({ ...move, animate: true, userGenerated: true });
    } catch (_) {
      autoDoneFen = '';
    }
  }

  function syncAutoRows() {
    if (humanizeRowEl) humanizeRowEl.hidden = !autoPlay;
    if (autoSpeedOpt) autoSpeedOpt.hidden = !autoPlay || !humanize;
    if (nerfRowEl) nerfRowEl.hidden = !autoPlay || !humanize;
    if (nerfModeOpt) nerfModeOpt.hidden = !autoPlay || !humanize || !nerf;
  }

  function setAutoPlay(on) {
    autoPlay = Boolean(on);
    GM_setValue('autoPlay', autoPlay);
    if (autoRowEl) autoRowEl.setAttribute('aria-checked', String(autoPlay));
    syncAutoRows();
    autoDoneFen = '';
    if (!autoPlay) cancelAutoMove();
    if (!engineWanted()) {
      teardownEngine();
    } else {
      if (autoPlay && !worker && !engineLoading) ensureEngine();
      refreshEval();
    }
    evalTick();
  }

  function setHumanize(on) {
    humanize = Boolean(on);
    GM_setValue('humanize', humanize);
    if (humanizeRowEl) humanizeRowEl.setAttribute('aria-checked', String(humanize));
    syncAutoRows();
    if (autoPlay) {
      cancelAutoMove();
      autoDoneFen = '';
      evalTick();
    }
  }

  function setNerf(on) {
    nerf = Boolean(on);
    GM_setValue('nerf', nerf);
    if (nerfRowEl) nerfRowEl.setAttribute('aria-checked', String(nerf));
    syncAutoRows();
    if (nerf) autoMovesSinceNerf = 99;
    if (autoPlay && humanize) {
      cancelAutoMove();
      autoDoneFen = '';
      evalTick();
    }
  }

  function setNerfMode(value) {
    if (!NERF_MODES[value] || nerfMode === value) return;
    nerfMode = value;
    GM_setValue('nerfMode', value);
    if (nerfModeSel) nerfModeSel.value = value;
    if (autoPlay && humanize && nerf) {
      cancelAutoMove();
      autoDoneFen = '';
      evalTick();
    }
  }

  function setAutoSpeed(value) {
    if (!AUTO_SPEEDS[value] || autoSpeed === value) return;
    autoSpeed = value;
    GM_setValue('autoSpeed', value);
    if (autoSpeedSel) autoSpeedSel.value = value;
    if (autoPlay && humanize) {
      cancelAutoMove();
      autoDoneFen = '';
      evalTick();
    }
  }
