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

  const AUTO_SPEEDS = {
    slow: { label: 'Slow', scale: 2.15, sigma: 0.34, capture: 1200, capVal: 45, ponder: 0.20, longMul: 1.25, quick: 3200 },
    balanced: { label: 'Balanced', scale: 1.55, sigma: 0.32, capture: 850, capVal: 32, ponder: 0.15, longMul: 1.12, quick: 2400 },
    fast: { label: 'Fast', scale: 1.0, sigma: 0.30, capture: 480, capVal: 20, ponder: 0.10, longMul: 1.0, quick: 1600 },
  };
  if (!AUTO_SPEEDS[autoSpeed]) autoSpeed = 'balanced';

  const rand = (min, max) => min + Math.random() * (max - min);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function engineWanted() {
    return evalEnabled || suggestEnabled || autoPlay || Boolean(keyPending || keyPreview || keyPlayedFen);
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

    const clockCap = rem === null ? 4500 : Math.max(60, Math.min(rem * 0.12, rem - 300));
    T = Math.min(T, clockCap);
    T = Math.max(60, Math.round(T));
    autoLastThink = T;
    const tol = Math.max(8, Math.min(32, Math.round(8 + 0.011 * (T - 350))));
    const startAt = performance.now();
    const maxT = Math.max(T, Math.min(clockCap, tc.ceil * speed.scale));
    return { fen, side, startAt, deadline: startAt + T, maxDeadline: startAt + maxT, tol, forced, recapture };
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

  function pickAutoMove(plan) {
    if (!searchFinal || !searchTop || !searchTop.move) return '';
    if (plan && searchFen !== plan.fen) return '';
    let pick = searchTop;
    if (suggestFocus !== 'balanced') {
      const styled = pickCandidate(searchCands, searchFen, searchSide, suggestFocus, suggestCustom);
      if (styled && styled.move) pick = styled;
    }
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
      autoPlan = humanize ? makePlan(board, fen, side) : { fen, side, deadline: 0, tol: 10, forced: false, recapture: false };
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

  function emitInput(target, type, x, y, down) {
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: down ? 1 : 0,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    };
    target.dispatchEvent(new PointerEvent(type, init));
    target.dispatchEvent(new MouseEvent(type.replace('pointer', 'mouse'), init));
  }

  function inputPoint(board, square) {
    const rect = board.getBoundingClientRect();
    const size = rect.width / 8;
    if (!(size > 0)) return null;
    const file = square.charCodeAt(0) - 97;
    const rank = Number(square[1]) - 1;
    let flipped = boardFlipped(board);
    const ref = board.querySelector('.piece[class*="square-"]');
    const m = ref && /square-(\d)(\d)/.exec(ref.getAttribute('class') || '');
    if (m) {
      const r = ref.getBoundingClientRect();
      const center = r.left + r.width / 2;
      const f = Number(m[1]) - 1;
      flipped = Math.abs(center - (rect.left + (7 - f + 0.5) * size)) <
        Math.abs(center - (rect.left + (f + 0.5) * size));
    }
    return {
      x: rect.left + ((flipped ? 7 - file : file) + 0.5) * size,
      y: rect.top + ((flipped ? rank : 7 - rank) + 0.5) * size,
      size,
    };
  }

  function clickPromotion(side, piece) {
    const color = side === 'w' ? 'w' : 'b';
    const el = document.querySelector(
      `.promotion-window .promotion-piece.${color}${piece}, ` +
      `.promotion-window .promotion-piece.${piece}, ` +
      `.promotion-piece.${color}${piece}, ` +
      `.promotion-piece.${piece}, ` +
      `.promotion-window [data-piece="${piece}"]`
    );
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    emitInput(el, 'pointerdown', x, y, true);
    emitInput(el, 'pointerup', x, y, false);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }

  async function playHumanMove(board, fen, uci) {
    const from = inputPoint(board, uci.slice(0, 2));
    const to = inputPoint(board, uci.slice(2, 4));
    if (!from || !to) return;
    await sleep(rand(40, 160));
    const jitter = (p) => ({
      x: p.x + (Math.random() * 2 - 1) * p.size * 0.16,
      y: p.y + (Math.random() * 2 - 1) * p.size * 0.16,
    });
    const a = jitter(from), b = jitter(to);
    const hit = (x, y) => {
      const el = document.elementFromPoint(x, y);
      return el && board.contains(el) ? el : board;
    };
    emitInput(hit(a.x, a.y), 'pointerdown', a.x, a.y, true);
    await sleep(rand(20, 60));
    const dx = b.x - a.x, dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const bend = rand(-1, 1) * Math.min(from.size * 0.35, dist * 0.12);
    const cx = (a.x + b.x) / 2 - (dy / dist) * bend;
    const cy = (a.y + b.y) / 2 + (dx / dist) * bend;
    const steps = 6 + Math.floor(Math.random() * 7);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const e = t * t * (3 - 2 * t);
      const x = (1 - e) * (1 - e) * a.x + 2 * (1 - e) * e * cx + e * e * b.x;
      const y = (1 - e) * (1 - e) * a.y + 2 * (1 - e) * e * cy + e * e * b.y;
      emitInput(hit(x, y), 'pointermove', x, y, true);
      await sleep(rand(6, 22));
    }
    await sleep(rand(10, 45));
    emitInput(hit(b.x, b.y), 'pointerup', b.x, b.y, false);
    if (uci.length > 4) {
      await sleep(rand(180, 300));
      clickPromotion(fen.split(' ')[1] || 'w', uci[4].toLowerCase());
    }
  }

  function commitMove(board, fen, uci) {
    const game = getGame(board);
    const legal = game && typeof game.getLegalMoves === 'function' ? game.getLegalMoves() : null;
    if (!legal) return false;
    const from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci.slice(4, 5).toLowerCase();
    const move = legal.find((m) => m.from === from && m.to === to &&
      (!promo || String(m.promotion || '').toLowerCase() === promo));
    if (!move) return false;
    if (humanInput) {
      playHumanMove(board, fen, uci);
      return true;
    }
    try {
      game.move({ ...move, animate: true, userGenerated: true });
      return true;
    } catch (_) {
      return false;
    }
  }

  function playProposedMove(board, fen, uci) {
    const side = fen.split(' ')[1] || 'w';
    if (!board || readFen(board) !== fen || !canAutoPlay(board, side)) return false;
    return commitMove(board, fen, uci);
  }

  function playAutoMove(fen, uci) {
    if (!autoPlay || fen !== lastFen || autoDoneFen === fen) return;
    const board = findBoard();
    if (!board || readFen(board) !== fen) return;
    if (!canAutoPlay(board, fen.split(' ')[1] || 'w')) return;
    autoDoneFen = fen;
    if (!commitMove(board, fen, uci)) autoDoneFen = '';
  }

  function syncAutoRows() {
    if (humanizeRowEl) humanizeRowEl.hidden = !autoPlay;
    if (humanInputRowEl) humanInputRowEl.hidden = !autoPlay;
    if (autoSpeedOpt) autoSpeedOpt.hidden = !autoPlay || !humanize;
    if (nerfRowEl) nerfRowEl.hidden = !autoPlay || !humanize;
    if (nerfEloOpt) nerfEloOpt.hidden = !autoPlay || !humanize || !nerf;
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
      refreshEval();
      evalTick();
    }
  }

  function setNerf(on) {
    nerf = Boolean(on);
    GM_setValue('nerf', nerf);
    if (nerfRowEl) nerfRowEl.setAttribute('aria-checked', String(nerf));
    syncAutoRows();
    if (autoPlay && humanize) {
      cancelAutoMove();
      autoDoneFen = '';
      refreshEval();
      evalTick();
    }
  }

  function setNerfElo(value) {
    const n = Math.min(3190, Math.max(1320, Math.round(Number(value) / 10) * 10));
    if (!Number.isFinite(n) || nerfElo === n) return;
    nerfElo = n;
    GM_setValue('nerfElo', n);
    if (nerfEloSel) nerfEloSel.value = String(n);
    if (nerfEloVal) nerfEloVal.textContent = String(n);
    if (autoPlay && humanize && nerf) {
      cancelAutoMove();
      autoDoneFen = '';
      refreshEval();
      evalTick();
    }
  }

  function setHumanInput(on) {
    humanInput = Boolean(on);
    GM_setValue('humanInput', humanInput);
    if (humanInputRowEl) humanInputRowEl.setAttribute('aria-checked', String(humanInput));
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
