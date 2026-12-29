  /* ------------------------------------------------------------------ */
  /*  Engine search                                                      */
  /* ------------------------------------------------------------------ */

  let worker = null;
  let engineReady = false;
  let searching = false;
  let stopSent = false;
  let searchFen = '';
  let searchSide = 'w';
  let pendingFen = '';
  let engineGen = 0;
  let engineLoading = false;
  let engineWasmUrl = '';
  let engineCodeUrl = '';
  let searchCands = new Map();
  let searchTop = null;
  let searchFinal = false;
  let liveCands = new Map();
  let liveTop = null;
  let liveDepth = 0;
  let altCands = new Map();
  let altTop = null;
  let altFinal = false;
  let altFen = '';
  let altSide = 'w';
  let tbToken = 0;
  let tbFen = '';
  let lastRawFen = '';

  function pickFrom(cands, top, preset, custom) {
    if (!top || !top.move) return null;
    if (preset === 'balanced') return top;
    return pickCandidate(cands, searchFen, searchSide, preset, custom) || top;
  }

  function publishEval() {
    if (!liveTop || !evalEnabled) return;
    const chosen = pickFrom(liveCands, liveTop, evalFocus, focusCustom);
    if (!chosen) return;
    let val = chosen.val * (searchSide === 'w' ? 1 : -1);
    if (chosen.type === 'mate') {
      if (val === 0) val = searchSide === 'w' ? -999 : 999;
      updateBar(null, val);
    } else {
      updateBar(val, null);
    }
  }

  function publishSuggestion() {
    if (!searchFinal || !suggestEnabled || !searchTop || !searchTop.move) return;
    const sc = pickFrom(searchCands, searchTop, suggestFocus, suggestCustom);
    if (sc && sc.move) setSuggestion(searchFen, sc.move, searchSide, sc);
  }

  function publishAltSuggestion() {
    if (!suggestEnabled || !suggest2 || !altTop || !altTop.move || !altFen) return;
    const sc = pickFrom(altCands, altTop, suggestFocus, suggestCustom);
    if (sc && sc.move) setSuggestion2(altFen, sc.move, altSide);
  }

  function reconcileTop(cands, top, bestMove) {
    const cur = cands.get(1) || top;
    if (!cur || !cur.move) {
      const c = { type: 'cp', val: 0, move: bestMove, pv: [bestMove] };
      cands.set(1, c);
      return c;
    }
    if (cur.move === bestMove) return cur;
    let picked = null;
    for (const c of cands.values()) {
      if (c && c.move === bestMove) { picked = c; break; }
    }
    if (picked) {
      for (const [r, c] of [...cands]) if (c === picked) cands.delete(r);
      cands.set(1, picked);
      return picked;
    }
    const c = { ...cur, move: bestMove, pv: [bestMove, ...(cur.pv || []).filter((m) => m !== bestMove)] };
    cands.set(1, c);
    return c;
  }

  function finalizeMain() {
    if (searchFinal) return;
    searchCands = new Map(liveCands);
    searchTop = liveTop;
    searchFinal = true;
    publishSuggestion();
    updateKeyAction();
    armAutoMove();
  }

  function finalizeAlt() {
    if (altFinal || !suggestEnabled || !suggest2 || suggest2Depth === evalDepth) return;
    altCands = new Map(liveCands);
    altTop = liveTop;
    altFinal = true;
    altFen = searchFen;
    altSide = searchSide;
    publishAltSuggestion();
  }

  function captureDepth(d) {
    if (!lastFen || !d || searchFen !== lastFen || tbFen === lastFen) return;
    if (d === evalDepth) finalizeMain();
    if (d === suggest2Depth && d !== evalDepth) finalizeAlt();
  }

  function finishSearch(bestMove) {
    const bm = bestMove && bestMove !== '(none)' && bestMove !== '0000' ? bestMove : '';
    if (!bm) {
      liveCands.clear();
      liveTop = null;
      searchCands = new Map();
      searchTop = null;
      searchFinal = true;
      altCands = new Map();
      altTop = null;
      altFinal = false;
      altFen = '';
      clearAltSuggestion();
      clearSuggestion();
      updateKeyAction();
      return;
    }
    liveTop = reconcileTop(liveCands, liveTop, bm);
    publishEval();
    captureDepth(liveDepth);
    if (!searchFinal) finalizeMain();
    if (!altFinal) finalizeAlt();
  }

  function onEngineLine(line) {
    if (typeof line !== 'string') return;
    if (line === 'uciok') {
      engineReady = true;
      worker.postMessage('setoption name Hash value 32');
      worker.postMessage('ucinewgame');
      if (pendingFen && engineWanted()) startSearch();
      return;
    }
    if (line.startsWith('bestmove')) {
      searching = false;
      stopSent = false;
      if (lastFen && searchFen === lastFen && tbFen !== lastFen && !pendingFen) {
        finishSearch(line.split(/\s+/)[1] || '');
        armAutoMove();
      }
      if (pendingFen && engineWanted()) startSearch();
      return;
    }
    if (searching && line.startsWith('info ')) {
      if (searchFen !== lastFen || tbFen === lastFen) return;
      const m = / score (cp|mate) (-?\d+)/.exec(line);
      if (!m || / (lowerbound|upperbound)/.test(line)) return;
      const type = m[1], rawVal = parseInt(m[2], 10);
      const pvMatch = / pv (.+)$/.exec(line);
      const pv = pvMatch ? pvMatch[1].trim().split(/\s+/).filter(Boolean) : [];
      const mp = / multipv (\d+)/.exec(line);
      const rank = mp ? parseInt(mp[1], 10) : 1;
      const dm = / depth (\d+)/.exec(line);
      const depth = dm ? parseInt(dm[1], 10) : 0;
      if (depth < liveDepth) return;
      if (depth > liveDepth) {
        captureDepth(liveDepth);
        liveDepth = depth;
        liveCands = new Map();
        liveTop = null;
      }
      const prev = liveCands.get(rank);
      const cand = {
        type,
        val: rawVal,
        move: pv[0] || ((prev && prev.move) || ''),
        pv: pv.length ? pv : ((prev && prev.pv) || []),
      };
      liveCands.set(rank, cand);
      if (rank === 1) {
        liveTop = cand;
        publishEval();
      }
    }
  }

  function targetSearchDepth() {
    return suggestEnabled && suggest2 ? Math.max(evalDepth, suggest2Depth) : evalDepth;
  }

  function startSearch() {
    if (!pendingFen || !engineReady || !worker) return;
    searchFen = pendingFen;
    pendingFen = '';
    searchSide = searchFen.split(' ')[1] || 'w';
    searching = true;
    stopSent = false;
    tbFen = '';
    liveDepth = 0;
    liveCands = new Map();
    liveTop = null;
    searchCands = new Map();
    searchTop = null;
    searchFinal = false;
    altCands = new Map();
    altTop = null;
    altFinal = false;
    altFen = '';
    clearAltSuggestion();
    const eloOn = autoPlay && humanize && nerf;
    const need5 =
      (evalEnabled && evalFocus !== 'balanced') ||
      (suggestEnabled && suggestFocus !== 'balanced') ||
      (autoPlay && suggestFocus !== 'balanced') ||
      (Boolean(keyPending || keyPreview) && suggestFocus !== 'balanced');
    const multi = need5 ? 5 : (autoPlay && humanize ? 2 : 1);
    let go = 'go depth ' + targetSearchDepth();
    if (autoPlay && humanize && autoPlan && autoPlan.fen === searchFen) {
      const left = autoPlan.deadline - performance.now();
      const mtCap = Math.min(1200, 300 + 40 * evalDepth);
      go += ' movetime ' + Math.round(Math.max(80, Math.min(mtCap, left - 100)));
    }
    worker.postMessage('setoption name UCI_LimitStrength value ' + (eloOn ? 'true' : 'false'));
    if (eloOn) worker.postMessage('setoption name UCI_Elo value ' + nerfElo);
    worker.postMessage('setoption name MultiPV value ' + multi);
    worker.postMessage('position fen ' + (lastFen === searchFen && lastRawFen ? lastRawFen : searchFen));
    worker.postMessage(go);
  }

  function tbViable(fen) {
    if (autoPlay && humanize && nerf) return false;
    const parts = fen.split(' ');
    if (parts[2] && parts[2] !== '-') return false;
    const b64 = focusBoard(fen);
    return Boolean(b64) && pieceCount(b64) <= 7;
  }

  function tbMoveCand(m) {
    const move = { move: m.uci || '', pv: m.uci ? [m.uci] : [] };
    if (m.checkmate) return { ...move, type: 'mate', val: 1 };
    if (m.stalemate) return { ...move, type: 'cp', val: 0 };
    const dtm = typeof m.dtm === 'number' ? m.dtm : null;
    let type = 'cp', val = 0;
    if ((m.category === 'loss' || m.category === 'win') && dtm !== null) {
      type = 'mate';
      const moves = Math.max(1, Math.ceil((1 + Math.abs(dtm)) / 2));
      val = m.category === 'loss' ? moves : -moves;
    } else if (m.category === 'loss' || m.category === 'win') {
      const d = Math.abs(m.dtz || 0);
      val = m.category === 'loss' ? 10000 - d : -(10000 - d);
    }
    return { ...move, type, val };
  }

  function tbRootCand(data, bestMove) {
    const c = { move: bestMove || '', pv: bestMove ? [bestMove] : [] };
    if (data.stalemate) return { ...c, type: 'cp', val: 0 };
    if (data.checkmate) return { ...c, type: 'mate', val: -1 };
    const dtm = typeof data.dtm === 'number' ? data.dtm : null;
    if ((data.category === 'win' || data.category === 'loss') && dtm !== null) {
      const moves = Math.max(1, Math.ceil(Math.abs(dtm) / 2));
      return { ...c, type: 'mate', val: data.category === 'win' ? moves : -moves };
    }
    if (data.category === 'win' || data.category === 'loss') {
      const d = Math.abs(data.dtz || 0);
      return { ...c, type: 'cp', val: (data.category === 'win' ? 1 : -1) * Math.max(1, 10000 - d) };
    }
    return { ...c, type: 'cp', val: 0 };
  }

  function applyTablebase(fen, data, token) {
    if (token !== tbToken || fen !== lastFen) return;
    const side = fen.split(' ')[1] || 'w';
    searchFen = fen;
    searchSide = side;
    liveDepth = 99;
    searchCands = new Map();
    const moves = Array.isArray(data.moves) ? data.moves : [];
    for (let i = 0; i < Math.min(8, moves.length); i++) {
      const c = tbMoveCand(moves[i]);
      if (!c.move) continue;
      searchCands.set(i + 1, c);
    }
    searchTop = searchCands.get(1) || null;
    searchFinal = true;
    liveCands = new Map(searchCands);
    liveTop = searchTop;
    altCands = new Map();
    altTop = null;
    altFinal = false;
    altFen = '';
    clearAltSuggestion();
    const root = tbRootCand(data, searchTop ? searchTop.move : '');
    if (searchTop) {
      publishEval();
      publishSuggestion();
      updateKeyAction();
    } else {
      if (evalEnabled) {
        const val = root.val * (side === 'w' ? 1 : -1);
        if (root.type === 'mate') updateBar(null, val); else updateBar(val, null);
      }
      if (suggestEnabled) clearSuggestion();
    }
    armAutoMove();
  }

  function requestTablebase(fen, token) {
    const qfen = lastFen === fen && lastRawFen ? lastRawFen : fen;
    const url = 'https://tablebase.lichess.ovh/standard?fen=' + encodeURIComponent(qfen);
    gmRequest(url, 'text').then((txt) => {
      if (token !== tbToken || fen !== lastFen) return;
      const data = JSON.parse(txt);
      if (!data || data.category === 'unknown' || !Array.isArray(data.moves)) throw new Error('bad tablebase');
      applyTablebase(fen, data, token);
    }).catch(() => {
      if (token !== tbToken || fen !== lastFen) return;
      tbFen = '';
      pendingFen = fen;
      if (!engineReady || !worker) { ensureEngine(); return; }
      if (searching) return;
      startSearch();
    });
  }

  function teardownEngine() {
    cancelAutoMove();
    engineGen++;
    if (worker) {
      try { worker.terminate(); } catch (_) {}
      worker = null;
    }
    if (engineWasmUrl) {
      URL.revokeObjectURL(engineWasmUrl);
      engineWasmUrl = '';
    }
    if (engineCodeUrl) {
      URL.revokeObjectURL(engineCodeUrl);
      engineCodeUrl = '';
    }
    engineReady = false;
    engineLoading = false;
    searching = false;
    stopSent = false;
    tbToken++;
    tbFen = '';
    searchFen = '';
    pendingFen = '';
    searchCands = new Map();
    liveCands = new Map();
    liveTop = null;
    liveDepth = 0;
    searchTop = null;
    searchFinal = false;
    altCands = new Map();
    altTop = null;
    altFinal = false;
    altFen = '';
  }

  async function loadModelData(id) {
    const m = MODELS[id];
    if (m.bundled) {
      return { js: GM_getResourceText('stockfish'), wasmUrl: GM_getResourceURL('stockfish-wasm') };
    }
    const rec = await idbGet(id);
    if (!rec || typeof rec.js !== 'string' || !rec.wasm) return null;
    const wasmUrl = URL.createObjectURL(new Blob([rec.wasm], { type: 'application/wasm' }));
    return { js: rec.js, wasmUrl, revoke: wasmUrl };
  }

  async function ensureEngine() {
    if (worker || engineLoading) return;
    const gen = ++engineGen;
    const id = selectedModel;
    engineLoading = true;
    let data = null;
    try { data = await loadModelData(id); } catch (_) {}
    if (gen !== engineGen) {
      if (data && data.revoke) URL.revokeObjectURL(data.revoke);
      return;
    }
    engineLoading = false;
    if (!data) {
      if (id !== DEFAULT_MODEL) {
        selectedModel = DEFAULT_MODEL;
        GM_setValue('model', DEFAULT_MODEL);
        for (const k of modelRows.keys()) paintModel(k);
        refreshReady();
        ensureEngine();
      }
      return;
    }
    ready.add(id);
    paintModel(id);
    if (data.revoke) engineWasmUrl = data.revoke;
    const prelude =
      'const __w=' + JSON.stringify(data.wasmUrl) + ';' +
      'const __f=self.fetch.bind(self);' +
      'self.fetch=(i,n)=>__f(__w,n);' +
      'WebAssembly.instantiateStreaming=(s,i)=>Promise.resolve(s).then(r=>r.arrayBuffer()).then(b=>WebAssembly.instantiate(b,i));';
    const code = prelude + '\n' + data.js;
    engineCodeUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    worker = new Worker(engineCodeUrl);
    worker.onmessage = (e) => onEngineLine(e.data);
    worker.onerror = () => teardownEngine();
    worker.postMessage('uci');
  }

  function requestEval(fen) {
    clearAltSuggestion();
    altCands = new Map();
    altTop = null;
    altFinal = false;
    altFen = '';
    if (tbViable(fen)) {
      const token = ++tbToken;
      tbFen = fen;
      pendingFen = '';
      searchFen = fen;
      searchSide = fen.split(' ')[1] || 'w';
      liveDepth = 0;
      liveCands = new Map();
      liveTop = null;
      searchCands = new Map();
      searchTop = null;
      searchFinal = false;
      if (searching && !stopSent) {
        stopSent = true;
        worker.postMessage('stop');
      }
      requestTablebase(fen, token);
      return;
    }
    tbToken++;
    tbFen = '';
    pendingFen = fen;
    searchFinal = false;
    if (!engineReady || !worker) {
      ensureEngine();
      return;
    }
    if (searching) {
      if (!stopSent) {
        stopSent = true;
        worker.postMessage('stop');
      }
      return;
    }
    startSearch();
  }

  function refreshEval() {
    if (engineWanted() && lastFen) requestEval(lastFen);
  }

  function restartEval() {
    const fen = lastFen;
    teardownEngine();
    if (engineWanted() && fen) requestEval(fen);
  }

  function setEvalEnabled(on) {
    evalEnabled = Boolean(on);
    GM_setValue('evalBar', evalEnabled);
    if (rowEl) rowEl.setAttribute('aria-checked', String(evalEnabled));
    if (!evalEnabled) {
      if (evalWrap || layoutEl) destroyBar();
      if (!engineWanted()) teardownEngine();
    } else {
      refreshEval();
    }
    evalTick();
  }

  function evalTick() {
    if (!engineWanted() && !threatEnabled) {
      cancelAutoMove();
      if (evalWrap || layoutEl) destroyBar();
      clearSuggestion();
      clearThreats();
      resetKeyAction();
      lastFen = '';
      lastRawFen = '';
      return;
    }
    const board = findBoard();
    if (!board) {
      cancelAutoMove();
      if (evalWrap || layoutEl) destroyBar();
      clearSuggestion();
      clearThreats();
      resetKeyAction();
      lastFen = '';
      lastRawFen = '';
      return;
    }
    if (evalEnabled) {
      ensureBar(board);
      if (barEl) barEl.classList.toggle('flip', boardFlipped(board));
    } else if (evalWrap || layoutEl) {
      destroyBar();
    }
    const fen = readFen(board);
    if (!fen) {
      cancelAutoMove();
      clearSuggestion();
      clearThreats();
      resetKeyAction();
      lastFen = '';
      lastRawFen = '';
      return;
    }
    if (fen !== lastFen) {
      lastFen = fen;
      lastRawFen = rawFen(board) || fen;
      clearSuggestion();
      clearThreats();
      resetKeyAction();
      onFenChanged(fen);
      if (evalEnabled || suggestEnabled || autoPlan) requestEval(fen);
      if (threatEnabled) ensureThreats(board, fen);
      return;
    }
    if (threatEnabled) ensureThreats(board, fen);
    else clearThreats();
    if (autoPlay && !autoPlan) {
      const side = fen.split(' ')[1] || 'w';
      if (canAutoPlay(board, side)) {
        onFenChanged(fen);
        requestEval(fen);
        return;
      }
    }
    if (suggestEnabled || keyPreviewOn(fen)) ensureSuggestion(board, fen);
    else clearSuggestion();
  }

  setInterval(evalTick, 250);
  setInterval(() => { if (autoPlay) evalTick(); }, 80);
  if (autoPlay) ensureEngine();
