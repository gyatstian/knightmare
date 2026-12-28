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
  let searchCandDepth = 0;
  let searchTop = null;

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
      const bm = line.split(/\s+/)[1] || '';
      if (!bm || bm === '(none)' || bm === '0000') {
        searchTop = null;
        searchCands.clear();
        clearSuggestion();
      }
      armAutoMove();
      if (pendingFen && engineWanted()) startSearch();
      return;
    }
    if (searching && line.startsWith('info ')) {
      if (searchFen !== lastFen) return;
      const m = / score (cp|mate) (-?\d+)/.exec(line);
      if (!m || / (lowerbound|upperbound)/.test(line)) return;
      const type = m[1], rawVal = parseInt(m[2], 10);
      const pv = / pv (\S+)/.exec(line);
      const mp = / multipv (\d+)/.exec(line);
      const rank = mp ? parseInt(mp[1], 10) : 1;
      const dm = / depth (\d+)/.exec(line);
      const depth = dm ? parseInt(dm[1], 10) : 0;
      if (depth < searchCandDepth) return;
      if (depth > searchCandDepth) {
        searchCandDepth = depth;
        searchCands.clear();
      }
      const prev = searchCands.get(rank);
      const cand = { type, val: rawVal, move: pv ? pv[1] : ((prev && prev.move) || '') };
      searchCands.set(rank, cand);
      if (rank === 1) searchTop = cand;

      if (evalEnabled && (evalFocus !== 'balanced' || rank === 1)) {
        const chosen = evalFocus === 'balanced'
          ? searchTop
          : pickCandidate(searchCands, searchFen, searchSide, evalFocus, focusCustom);
        if (chosen) {
          let val = chosen.val * (searchSide === 'w' ? 1 : -1);
          if (chosen.type === 'mate') {
            if (val === 0) val = searchSide === 'w' ? -999 : 999;
            updateBar(null, val);
          } else {
            updateBar(val, null);
          }
        }
      }
      if (suggestEnabled && searchTop && searchTop.move && (suggestFocus !== 'balanced' || rank === 1)) {
        const sc = suggestFocus === 'balanced'
          ? searchTop
          : pickCandidate(searchCands, searchFen, searchSide, suggestFocus, suggestCustom);
        if (sc && sc.move) setSuggestion(searchFen, sc.move, searchSide);
      }
    }
  }

  function startSearch() {
    if (!pendingFen || !engineReady || !worker) return;
    searchFen = pendingFen;
    pendingFen = '';
    searchSide = searchFen.split(' ')[1] || 'w';
    searching = true;
    stopSent = false;
    searchCandDepth = 0;
    searchCands.clear();
    searchTop = null;
    const nerfSearch = autoPlay && humanize && nerf && autoPlan && autoPlan.fen === searchFen && autoPlan.nerf;
    const need5 = nerfSearch ||
      (evalEnabled && evalFocus !== 'balanced') ||
      (suggestEnabled && suggestFocus !== 'balanced') ||
      (autoPlay && suggestFocus !== 'balanced');
    const multi = need5 ? 5 : (autoPlay && humanize ? 2 : 1);
    let go = 'go depth ' + evalDepth;
    if (autoPlay && humanize && autoPlan && autoPlan.fen === searchFen) {
      const left = autoPlan.deadline - performance.now();
      const mtCap = nerfSearch ? 1200 : Math.min(1200, 300 + 40 * evalDepth);
      go += ' movetime ' + Math.round(Math.max(80, Math.min(mtCap, left - 100)));
    }
    worker.postMessage('setoption name MultiPV value ' + multi);
    worker.postMessage('position fen ' + searchFen);
    worker.postMessage(go);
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
    searchFen = '';
    pendingFen = '';
    searchCands.clear();
    searchCandDepth = 0;
    searchTop = null;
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
    pendingFen = fen;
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
    if (!engineWanted()) {
      cancelAutoMove();
      if (evalWrap || layoutEl) destroyBar();
      clearSuggestion();
      lastFen = '';
      return;
    }
    const board = findBoard();
    if (!board) {
      cancelAutoMove();
      if (evalWrap || layoutEl) destroyBar();
      clearSuggestion();
      lastFen = '';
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
      lastFen = '';
      return;
    }
    if (fen !== lastFen) {
      lastFen = fen;
      clearSuggestion();
      onFenChanged(fen);
      if (evalEnabled || suggestEnabled || autoPlan) requestEval(fen);
      return;
    }
    if (autoPlay && !autoPlan) {
      const side = fen.split(' ')[1] || 'w';
      if (canAutoPlay(board, side)) {
        onFenChanged(fen);
        requestEval(fen);
        return;
      }
    }
    if (suggestEnabled) ensureSuggestion(board, fen);
    else clearSuggestion();
  }

  setInterval(evalTick, 250);
  setInterval(() => { if (autoPlay) evalTick(); }, 80);
  if (autoPlay) ensureEngine();
