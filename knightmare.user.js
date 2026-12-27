// ==UserScript==
// @name         Knightmare
// @namespace    knightmare
// @version      0.7.0
// @description  Chess.com QoL sidebar, evaluation bar and move suggestions. Alt+H to toggle.
// @match        https://www.chess.com/*
// @run-at       document-end
// @noframes
// @resource     stockfish https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-lite-single.js
// @resource     stockfish-wasm https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-lite-single.wasm
// @connect      unpkg.com
// @grant        GM_getResourceText
// @grant        GM_getResourceURL
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// ==/UserScript==

(() => {
  'use strict';

  const MODELS = {
    sf19lite: {
      name: 'Stockfish 19 Lite',
      size: '1.9 MB',
      bundled: true,
    },
    sf18lite: {
      name: 'Stockfish 18 Lite',
      size: '7.3 MB',
      jsUrl: 'https://unpkg.com/stockfish@18.0.8/bin/stockfish-18-lite-single.js',
      wasmUrl: 'https://unpkg.com/stockfish@18.0.8/bin/stockfish-18-lite-single.wasm',
      bytes: 7295411,
    },
    sf19full: {
      name: 'Stockfish 19 Full',
      size: '99 MB',
      jsUrl: 'https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-single.js',
      wasmUrl: 'https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-single.wasm',
      bytes: 99169054,
    },
  };
  const DEFAULT_MODEL = 'sf19lite';
  const DEPTHS = [12, 14, 16, 18, 20];

  let evalEnabled = GM_getValue('evalBar', true);
  let suggestEnabled = GM_getValue('suggest', true);
  let selectedModel = GM_getValue('model', DEFAULT_MODEL);
  if (!MODELS[selectedModel]) selectedModel = DEFAULT_MODEL;
  let evalDepth = Number(GM_getValue('depth', 16));
  if (!DEPTHS.includes(evalDepth)) evalDepth = 16;

  let listEl = null;
  let moreEl = null;
  let modelsExpanded = false;
  const modelRows = new Map();
  const downloads = new Map();
  const ready = new Set();
  let failedModel = '';

  /* ------------------------------------------------------------------ */
  /*  Engine models                                                      */
  /* ------------------------------------------------------------------ */

  function idbOpen() {
    return new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open('knightmare', 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => req.result.createObjectStore('models');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function idbRead(op) {
    return idbOpen().then((db) => new Promise((resolve, reject) => {
      const req = op(db.transaction('models', 'readonly').objectStore('models'));
      req.onsuccess = () => { db.close(); resolve(req.result); };
      req.onerror = () => { db.close(); reject(req.error); };
    }));
  }

  function idbPut(id, val) {
    return idbOpen().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction('models', 'readwrite');
      tx.objectStore('models').put(val, id);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    }));
  }

  const idbGet = (id) => idbRead((s) => s.get(id));
  const idbCount = (id) => idbRead((s) => s.count(id));

  function gmRequest(url, type, onProgress) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: type,
        onprogress: onProgress,
        onload: (r) => {
          if (r.status >= 200 && r.status < 300) resolve(type === 'text' ? (r.responseText || r.response) : r.response);
          else reject(new Error('HTTP ' + r.status));
        },
        onerror: () => reject(new Error('network')),
      });
    });
  }

  function isReady(id) {
    return Boolean(MODELS[id].bundled) || ready.has(id);
  }

  function paintModel(id) {
    const el = modelRows.get(id);
    if (!el) return;
    const m = MODELS[id];
    const d = downloads.get(id);
    el.row.classList.toggle('sel', id === selectedModel);
    el.row.classList.toggle('busy', Boolean(d));
    el.row.setAttribute('aria-checked', String(id === selectedModel));
    let text, cls = 'msub';
    if (d) {
      if (d.saving) {
        text = 'Saving…';
      } else {
        const pct = d.total > 0 ? Math.min(99, Math.floor(d.loaded / d.total * 100)) : 0;
        text = 'Downloading ' + pct + '%';
        el.fill.style.width = pct + '%';
      }
      el.bar.style.display = 'block';
    } else if (failedModel === id) {
      text = 'Download failed · Retry';
      cls += ' err';
      el.bar.style.display = 'none';
    } else if (isReady(id)) {
      text = m.bundled ? 'Bundled' : m.size + ' · Downloaded';
      el.bar.style.display = 'none';
    } else {
      text = 'Download · ' + m.size;
      cls += ' dl';
      el.bar.style.display = 'none';
    }
    el.sub.textContent = text;
    el.sub.className = cls;
  }

  function renderModels() {
    if (!listEl) return;
    modelRows.clear();
    for (const [id, m] of Object.entries(MODELS)) {
      const row = document.createElement('div');
      row.className = 'mrow';
      row.setAttribute('role', 'radio');
      row.tabIndex = 0;
      const dot = document.createElement('span');
      dot.className = 'mdot';
      const text = document.createElement('span');
      text.className = 'mtext';
      const name = document.createElement('span');
      name.className = 'mname';
      name.textContent = m.name;
      const sub = document.createElement('span');
      sub.className = 'msub';
      text.append(name, sub);
      const bar = document.createElement('span');
      bar.className = 'mbar';
      const fill = document.createElement('span');
      fill.className = 'mfill';
      bar.appendChild(fill);
      row.append(dot, text, bar);
      row.addEventListener('click', () => onModelClick(id));
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onModelClick(id);
        }
      });
      modelRows.set(id, { row, sub, bar, fill });
      paintModel(id);
    }
    syncModels();
  }

  function syncModels() {
    if (!listEl) return;
    listEl.textContent = '';
    for (const id of Object.keys(MODELS)) {
      if (!modelsExpanded && id !== selectedModel) continue;
      listEl.appendChild(modelRows.get(id).row);
    }
    moreEl.hidden = Object.keys(MODELS).length < 2;
    moreEl.textContent = modelsExpanded ? 'Show selected model' : 'Show all models';
    moreEl.setAttribute('aria-expanded', String(modelsExpanded));
  }

  async function refreshReady() {
    for (const [id, m] of Object.entries(MODELS)) {
      if (m.bundled) { ready.add(id); continue; }
      if (ready.has(id)) continue;
      try {
        if (await idbCount(id)) {
          ready.add(id);
          paintModel(id);
        }
      } catch (_) {}
    }
  }

  function onModelClick(id) {
    if (downloads.has(id)) return;
    if (isReady(id)) {
      selectModel(id);
      return;
    }
    if (failedModel === id) failedModel = '';
    downloadModel(id);
  }

  function selectModel(id) {
    if (selectedModel === id) return;
    selectedModel = id;
    GM_setValue('model', id);
    for (const k of modelRows.keys()) paintModel(k);
    if (!modelsExpanded) syncModels();
    restartEval();
  }

  async function downloadModel(id) {
    const m = MODELS[id];
    const st = { loaded: 0, total: m.bytes, saving: false };
    downloads.set(id, st);
    paintModel(id);
    try {
      const js = await gmRequest(m.jsUrl, 'text');
      const wasm = await gmRequest(m.wasmUrl, 'arraybuffer', (e) => {
        if (!e) return;
        if (e.lengthComputable && e.total) {
          st.total = e.total;
          st.loaded = e.loaded;
        } else if (e.loaded) {
          st.loaded = e.loaded;
        }
        paintModel(id);
      });
      if (typeof js !== 'string' || !wasm || typeof wasm.byteLength !== 'number') throw new Error('bad payload');
      st.saving = true;
      paintModel(id);
      await idbPut(id, { js, wasm });
      ready.add(id);
      downloads.delete(id);
      paintModel(id);
      selectModel(id);
    } catch (_) {
      downloads.delete(id);
      failedModel = id;
      paintModel(id);
    }
  }

  function setDepth(n) {
    evalDepth = n;
    GM_setValue('depth', n);
    refreshEval();
  }

  /* ------------------------------------------------------------------ */
  /*  Eval presets                                                       */
  /* ------------------------------------------------------------------ */

  const FOCUS_PRESETS = {
    balanced: { label: 'Balanced' },
    aggressive: { label: 'Aggressive', atk: 1.5, saf: -0.15, sim: -0.45, drop: 60, loss: 0.44 },
    tal: { label: 'Mikhail Tal', atk: 1.7, saf: -0.35, sim: -0.9, drop: 85, loss: 0.46 },
    brilliant: { label: 'Brilliant Hunter', atk: 1.2, saf: -0.15, sim: -0.6, drop: 85, loss: 0.46 },
    gambit: { label: 'Gambits', atk: 1.6, saf: -0.35, sim: -0.85, drop: 75, loss: 0.34 },
    traps: { label: 'Traps', atk: 1.45, saf: -0.25, sim: -0.8, drop: 80, loss: 0.42 },
    initiative: { label: 'Initiative', atk: 1.25, saf: -0.1, sim: -0.65, drop: 55, loss: 0.46 },
    safety: { label: 'King Safety', atk: -0.3, saf: 1.65, sim: 0.55, drop: 55, loss: 0.46 },
    conversion: { label: 'Conversion', atk: -0.25, saf: 0.75, sim: 1.75, drop: 50, loss: 0.42 },
    custom: { label: 'Custom…' },
  };

  const FOCUS_DEFAULTS = { atk: 50, saf: 50, sim: 50, tol: 35 };
  const validFocus = (v) => Object.prototype.hasOwnProperty.call(FOCUS_PRESETS, v);

  function readFocusCustom(prefix) {
    const out = {};
    for (const k of Object.keys(FOCUS_DEFAULTS)) {
      const n = Number(GM_getValue(prefix + k, FOCUS_DEFAULTS[k]));
      out[k] = Number.isFinite(n) ? Math.min(100, Math.max(k === 'tol' ? 10 : 0, n)) : FOCUS_DEFAULTS[k];
    }
    return out;
  }

  let evalFocus = GM_getValue('evalFocus', 'balanced');
  if (!validFocus(evalFocus)) evalFocus = 'balanced';
  let suggestFocus = GM_getValue('suggestFocus', 'balanced');
  if (!validFocus(suggestFocus)) suggestFocus = 'balanced';
  const focusCustom = readFocusCustom('evalFocus_');
  const suggestCustom = readFocusCustom('suggestFocus_');

  function setEvalFocus(value) {
    if (!validFocus(value) || evalFocus === value) return;
    evalFocus = value;
    GM_setValue('evalFocus', value);
    refreshEval();
  }

  function setSuggestFocus(value) {
    if (!validFocus(value) || suggestFocus === value) return;
    suggestFocus = value;
    GM_setValue('suggestFocus', value);
    refreshEval();
  }

  function setFocusCustom(k, n) {
    if (!Object.prototype.hasOwnProperty.call(focusCustom, k)) return;
    focusCustom[k] = n;
    GM_setValue('evalFocus_' + k, n);
  }

  function setSuggestCustom(k, n) {
    if (!Object.prototype.hasOwnProperty.call(suggestCustom, k)) return;
    suggestCustom[k] = n;
    GM_setValue('suggestFocus_' + k, n);
  }

  const FOCUS_PVAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const FOCUS_VALSEE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

  function focusBoard(fen) {
    const rows = fen.split(' ')[0].split('/');
    if (rows.length !== 8) return null;
    const out = [];
    for (const row of rows) {
      for (const ch of row) {
        if (ch >= '1' && ch <= '8') for (let i = 0; i < +ch; i++) out.push('.');
        else out.push(ch);
      }
    }
    return out.length === 64 ? out : null;
  }

  function focusAttacked(b, idx, byWhite) {
    const r = Math.floor(idx / 8), f = idx % 8;
    const at = (rr, ff) => (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) ? b[rr * 8 + ff] : '.';
    const own = (ch) => ch !== '.' && (byWhite ? ch === ch.toUpperCase() : ch === ch.toLowerCase());
    const pawn = byWhite ? 'P' : 'p';
    const pr = byWhite ? r + 1 : r - 1;
    if (at(pr, f - 1) === pawn || at(pr, f + 1) === pawn) return true;
    const knight = byWhite ? 'N' : 'n';
    for (const [dr, df] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
      if (at(r + dr, f + df) === knight) return true;
    }
    const king = byWhite ? 'K' : 'k';
    for (let dr = -1; dr <= 1; dr++) for (let df = -1; df <= 1; df++) {
      if ((dr || df) && at(r + dr, f + df) === king) return true;
    }
    for (const [dr, df] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      let rr = r + dr, ff = f + df;
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        const ch = b[rr * 8 + ff];
        if (ch !== '.') {
          if (own(ch) && (ch.toLowerCase() === 'r' || ch.toLowerCase() === 'q')) return true;
          break;
        }
        rr += dr; ff += df;
      }
    }
    for (const [dr, df] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
      let rr = r + dr, ff = f + df;
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        const ch = b[rr * 8 + ff];
        if (ch !== '.') {
          if (own(ch) && (ch.toLowerCase() === 'b' || ch.toLowerCase() === 'q')) return true;
          break;
        }
        rr += dr; ff += df;
      }
    }
    return false;
  }

  function focusKingExposed(b, white) {
    const k = b.indexOf(white ? 'K' : 'k');
    if (k < 0) return 0;
    const kr = Math.floor(k / 8), kf = k % 8;
    let n = 0;
    for (let dr = -1; dr <= 1; dr++) for (let df = -1; df <= 1; df++) {
      const rr = kr + dr, ff = kf + df;
      if (rr >= 0 && rr < 8 && ff >= 0 && ff < 8 && focusAttacked(b, rr * 8 + ff, !white)) n++;
    }
    return n;
  }

  function focusLeastAttacker(b, idx, byWhite) {
    const r = Math.floor(idx / 8), f = idx % 8;
    const mine = (ch) => ch !== '.' && (byWhite ? ch === ch.toUpperCase() : ch === ch.toLowerCase());
    const found = [];
    const add = (rr, ff, ok) => {
      if (rr < 0 || rr > 7 || ff < 0 || ff > 7) return;
      const ch = b[rr * 8 + ff];
      if (!mine(ch)) return;
      const p = ch.toLowerCase();
      if (ok(p)) found.push({ idx: rr * 8 + ff, piece: p });
    };
    const pr = byWhite ? r + 1 : r - 1;
    add(pr, f - 1, p => p === 'p');
    add(pr, f + 1, p => p === 'p');
    for (const [dr, df] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
      add(r + dr, f + df, p => p === 'n');
    }
    for (let dr = -1; dr <= 1; dr++) for (let df = -1; df <= 1; df++) {
      if (dr || df) add(r + dr, f + df, p => p === 'k');
    }
    for (const [dr, df] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      let rr = r + dr, ff = f + df;
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        const ch = b[rr * 8 + ff];
        if (ch !== '.') { add(rr, ff, p => p === 'r' || p === 'q'); break; }
        rr += dr; ff += df;
      }
    }
    for (const [dr, df] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
      let rr = r + dr, ff = f + df;
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        const ch = b[rr * 8 + ff];
        if (ch !== '.') { add(rr, ff, p => p === 'b' || p === 'q'); break; }
        rr += dr; ff += df;
      }
    }
    if (!found.length) return null;
    let best = found[0];
    for (const a of found) {
      if ((FOCUS_VALSEE[a.piece] || 0) < (FOCUS_VALSEE[best.piece] || 0)) best = a;
    }
    return best;
  }

  function focusSeeCapture(b, idx, byWhite) {
    if (!b || idx < 0 || idx > 63 || b[idx] === '.') return 0;
    const sim = b.slice();
    const gains = [];
    let sideW = byWhite;
    let targetVal = FOCUS_VALSEE[sim[idx].toLowerCase()] || 0;
    for (let ply = 0; ply < 16; ply++) {
      const atk = focusLeastAttacker(sim, idx, sideW);
      if (!atk) break;
      gains.push(targetVal);
      if (atk.piece === 'k') {
        sim[idx] = sideW ? 'K' : 'k';
        sim[atk.idx] = '.';
        if (focusAttacked(sim, idx, !sideW)) { gains.pop(); break; }
        targetVal = 100;
        sideW = !sideW;
        continue;
      }
      targetVal = FOCUS_VALSEE[atk.piece] || 0;
      sim[idx] = sim[atk.idx];
      sim[atk.idx] = '.';
      sideW = !sideW;
    }
    if (!gains.length) return 0;
    for (let i = gains.length - 2; i >= 0; i--) gains[i] = Math.max(0, gains[i] - gains[i + 1]);
    return gains[0];
  }

  let focusCacheFen = '', focusCache = null, focusFeatFen = '', focusFeatMap = new Map();
  function focusPosition(fen, side) {
    if (fen !== focusCacheFen) {
      focusCacheFen = fen;
      const b64 = focusBoard(fen);
      focusCache = b64 ? { b64, exposed: focusKingExposed(b64, side === 'w') } : null;
    }
    return focusCache;
  }

  function focusScore(c) {
    if (c.type === 'cp') return c.val;
    return c.val > 0 ? 100000 - c.val : -100000 + Math.abs(c.val);
  }

  function focusFeatures(uci, b64, side, exposed) {
    const ff = uci.charCodeAt(0) - 97, fr = 8 - parseInt(uci[1], 10);
    const tf = uci.charCodeAt(2) - 97, tr = 8 - parseInt(uci[3], 10);
    const fi = fr * 8 + ff, ti = tr * 8 + tf;
    const raw = b64[fi], piece = raw.toLowerCase();
    if (!piece || piece === '.') return null;
    const capRaw = b64[ti], cap = capRaw.toLowerCase();
    const white = side === 'w';
    const isEP = piece === 'p' && ff !== tf && capRaw === '.';
    const isCapture = capRaw !== '.' || isEP;
    const isCastling = piece === 'k' && Math.abs(tf - ff) === 2;
    const next = b64.slice();
    next[ti] = uci.length > 4 ? (white ? uci[4].toUpperCase() : uci[4].toLowerCase()) : raw;
    next[fi] = '.';
    if (isEP) next[fr * 8 + tf] = '.';
    if (isCastling) {
      if (tf === 6) { next[tr * 8 + 5] = next[tr * 8 + 7]; next[tr * 8 + 7] = '.'; }
      else { next[tr * 8 + 3] = next[tr * 8]; next[tr * 8] = '.'; }
    }
    const ek = next.indexOf(white ? 'k' : 'K');
    const givesCheck = ek >= 0 && focusAttacked(next, ek, white);
    const destAttacked = focusAttacked(next, ti, !white);
    const capVal = isEP ? 1 : (FOCUS_PVAL[cap] || 0);
    const enemyGain = piece === 'k' ? 0 : focusSeeCapture(next, ti, !white);
    const isSacrifice = enemyGain > capVal;
    const isRetreat = (piece === 'q' || piece === 'b' || piece === 'n') && !isCapture && (white ? tr > fr : tr < fr);
    const isForward = white ? tr < fr : tr > fr;
    const isQueenTrade = piece === 'q' && cap === 'q';
    const nearEnemyKing = ek >= 0 && piece !== 'k' && !isSacrifice &&
      Math.abs(tr - Math.floor(ek / 8)) + Math.abs(tf - (ek % 8)) <= 3;
    const isKingActiveEnd = piece === 'k' && tf >= 2 && tf <= 5 && tr >= 2 && tr <= 5;
    const isEndgamePawnPush = piece === 'p' && (white ? tr <= 2 : tr >= 5);
    const escapesAttack = piece !== 'k' && focusSeeCapture(b64, fi, !white) > 0 && enemyGain === 0;
    const isEdgePawn = piece === 'p' && !isCapture && (tf === 0 || tf === 7) && Math.abs(tr - fr) === 1;
    const isCentralPawn = piece === 'p' && tf >= 2 && tf <= 5 && isForward;
    const isCenterDev = (piece === 'n' || piece === 'b') && tf >= 2 && tf <= 5 &&
      (white ? (fr === 7 && tr <= 5) : (fr === 0 && tr >= 2));
    const centerDist = (f, r) => Math.abs(f - 3.5) + Math.abs(r - 3.5);
    const isQuietKing = piece === 'k' && !isCastling && !isCapture;

    let score = 0;
    if (isCastling) score += 28;
    if (isCenterDev) score += 18;
    if (centerDist(tf, tr) < centerDist(ff, fr) && !isRetreat && piece !== 'k' && piece !== 'r') score += 10;
    if (isForward && (piece === 'n' || piece === 'b' || piece === 'q')) score += 8;
    if (givesCheck) score += 12;
    if (isEdgePawn) score -= 22;
    if (isCentralPawn) score += 10;
    if (isQuietKing && !isKingActiveEnd) score -= 24;
    if (isCapture && enemyGain === 0) score += 26 + capVal * 4;
    else if (isCapture && !isSacrifice) score += 10 + capVal * 2;

    return {
      piece, capVal, isCapture, isCastling, givesCheck, isSacrifice, isRetreat, isForward,
      isQueenTrade, nearEnemyKing, isKingActiveEnd, isEndgamePawnPush, escapesAttack, score,
      tf, kingExpDelta: exposed - focusKingExposed(next, white),
    };
  }

  function focusWeights(preset, custom) {
    if (preset === 'custom') {
      return {
        atk: (custom.atk - 50) / 22,
        saf: (custom.saf - 50) / 22,
        sim: (custom.sim - 50) / 22,
        drop: Math.max(10, Math.min(100, custom.tol)),
        loss: 0.44,
      };
    }
    return FOCUS_PRESETS[preset];
  }

  function pickCandidate(cands, fen, side, preset, custom) {
    const top = cands.get(1);
    if (!top || !top.move) return top || null;
    if (preset === 'balanced' || cands.size <= 1 || top.type === 'mate') return top;
    const pos = focusPosition(fen, side);
    if (!pos) return top;
    const w = focusWeights(preset, custom);
    const topScore = focusScore(top);
    const maxDrop = preset === 'conversion' ? (topScore >= 250 ? 75 : 50) : w.drop;
    const list = [];
    for (const p of cands.values()) {
      if (!p || !p.move || (p.type === 'mate' && p.val < 0)) continue;
      const sc = focusScore(p);
      if (topScore - sc > maxDrop) continue;
      if (topScore >= 180 && sc < 90) continue;
      list.push(p);
    }
    if (list.length <= 1) return top;
    const parts = fen.split(' ');
    const ply = ((parseInt(parts[5], 10) || 1) - 1) * 2 + (side === 'b' ? 1 : 0);
    const attackPreset = preset === 'aggressive' || preset === 'tal' || preset === 'brilliant' ||
      preset === 'gambit' || preset === 'traps' || preset === 'initiative';
    if (fen !== focusFeatFen) { focusFeatFen = fen; focusFeatMap.clear(); }
    let best = top, bestUtil = -Infinity;
    for (const p of list) {
      let f = focusFeatMap.get(p.move);
      if (f === undefined) {
        f = focusFeatures(p.move, pos.b64, side, pos.exposed);
        focusFeatMap.set(p.move, f);
      }
      if (!f) continue;
      if (p !== top) {
        if (attackPreset) {
          if (!(f.givesCheck || f.isSacrifice || f.nearEnemyKing || (f.isCapture && !f.isQueenTrade) ||
            (preset === 'gambit' && ply <= 12 && f.piece === 'p' && !f.isCapture && f.tf >= 1 && f.tf <= 5))) continue;
        } else if (preset === 'safety') {
          if (!(f.isCastling || f.escapesAttack || f.isRetreat || (f.isQueenTrade && pos.exposed >= 2))) continue;
        } else if (preset === 'conversion') {
          if (!(f.isQueenTrade || (f.isCapture && f.capVal >= 3) || f.isEndgamePawnPush || f.isKingActiveEnd)) continue;
        }
      }
      let atk = 0, saf = 0, sim = 0;
      if (f.givesCheck) atk += preset === 'gambit' ? 28 : 24;
      if (f.isSacrifice && f.piece !== 'p') atk += preset === 'gambit' ? 68 : 26;
      else if (f.isSacrifice && f.piece === 'p') atk += preset === 'gambit' ? 44 : 14;
      if (preset === 'gambit' && ply <= 12 && f.piece === 'p' && !f.isCapture && f.tf >= 1 && f.tf <= 5) atk += 14;
      if (f.nearEnemyKing) atk += 20;
      if (f.isCapture && !f.isQueenTrade) atk += 12;
      if (f.isForward && f.piece !== 'k' && f.piece !== 'p') atk += 8;
      if (f.isEndgamePawnPush || f.score >= 16) atk += 8;

      if (f.isCastling) saf += 42;
      if (f.kingExpDelta > 0) saf += f.kingExpDelta * 18;
      if (f.escapesAttack) saf += 28;
      if (f.isRetreat) saf += 16;
      if (f.isQueenTrade && pos.exposed >= 2) saf += 22;
      if (f.isSacrifice) saf -= 28;
      if (f.piece === 'p' && f.score < 0) saf -= 20;

      if (f.isQueenTrade) sim += 40;
      else if (f.isCapture && f.capVal >= 3) sim += 26;
      else if (f.isCapture) sim += 16;
      if (f.isEndgamePawnPush || f.isKingActiveEnd) sim += 20;
      if (f.isSacrifice) sim -= 20;

      let extra = 0;
      if (preset === 'brilliant' && f.isSacrifice && f.piece !== 'p' && !f.isQueenTrade && focusScore(p) >= -50) extra += 120;
      const util = w.atk * atk + w.saf * saf + w.sim * sim + extra - Math.max(0, topScore - focusScore(p)) * w.loss;
      if (util > bestUtil) { bestUtil = util; best = p; }
    }
    return best;
  }

  const panelCss = `
    .panel {
      all: initial;
      position: fixed;
      inset: 0 auto 0 0;
      z-index: 2147483647;
      display: flex;
      flex-direction: column;
      width: 240px;
      max-width: 80vw;
      background: #262522;
      color: #fff;
      color-scheme: dark;
      font: 15px/1.4 "Chess Sans", -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      user-select: none;
      -webkit-user-select: none;
      box-sizing: border-box;
    }
    .panel *, .panel *::before, .panel *::after { box-sizing: border-box; }

    .head {
      display: flex;
      align-items: center;
      flex: none;
      height: 60px;
      padding: 0 10px 0 16px;
    }
    .name {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 19px;
      font-weight: 700;
      letter-spacing: -.01em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .mark {
      color: #81b64c;
      font-size: 24px;
      line-height: 1;
    }

    .close {
      all: unset;
      flex: none;
      display: grid;
      place-items: center;
      width: 32px;
      height: 32px;
      border-radius: 8px;
      color: rgba(255, 255, 255, .72);
      font-size: 21px;
      line-height: 1;
      cursor: pointer;
    }
    .close:hover { background: #32302e; color: #fff; }
    .close:active { background: #3d3a36; }
    .close:focus-visible { outline: 2px solid #81b64c; outline-offset: -2px; }

    .body {
      flex: 1;
      min-height: 0;
      padding: 4px 0 12px;
      overflow: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: rgba(255, 255, 255, .16) transparent;
      user-select: text;
      -webkit-user-select: text;
    }

    .row {
      all: unset;
      display: flex;
      align-items: center;
      gap: 12px;
      box-sizing: border-box;
      width: calc(100% - 16px);
      height: 44px;
      margin: 2px 8px;
      padding: 0 12px;
      border-radius: 8px;
      cursor: pointer;
    }
    .row:hover { background: #32302e; }
    .row:active { background: #3d3a36; }
    .row:focus-visible { outline: 2px solid #81b64c; outline-offset: -2px; }
    .row .ico {
      flex: none;
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      color: #81b64c;
    }
    .row[aria-checked="false"] .ico { color: rgba(255, 255, 255, .55); }
    .row .lbl {
      flex: 1;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .row .sw {
      flex: none;
      position: relative;
      width: 36px;
      height: 20px;
      border-radius: 999px;
      background: #4b4744;
      transition: background .15s;
    }
    .row .sw::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: #b5b0ab;
      transition: transform .15s, background .15s;
    }
    .row[aria-checked="true"] .sw { background: #81b64c; }
    .row[aria-checked="true"] .sw::after { transform: translateX(16px); background: #fff; }

    .opt {
      display: flex;
      align-items: center;
      gap: 12px;
      height: 40px;
      margin: 2px 8px;
      padding: 0 12px 0 16px;
    }
    .opt .lbl {
      flex: 1;
      min-width: 0;
      font-size: 14px;
      color: rgba(255, 255, 255, .92);
    }
    .pick {
      flex: none;
      max-width: 132px;
      height: 30px;
      padding: 0 6px;
      border: 0;
      border-radius: 6px;
      background: #32302e;
      color: #fff;
      font: 600 13px/1 "Chess Sans", -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      cursor: pointer;
    }
    .pick:hover { background: #3d3a36; }
    .pick:focus-visible { outline: 2px solid #81b64c; outline-offset: -2px; }

    .fcustom { padding: 2px 8px 4px; }
    .fcustom[hidden] { display: none; }
    .frow {
      display: flex;
      align-items: center;
      gap: 8px;
      height: 30px;
      padding: 0 8px;
      font-size: 12px;
      color: rgba(255, 255, 255, .72);
    }
    .frow span { flex: none; width: 58px; }
    .frow input { flex: 1; min-width: 0; margin: 0; accent-color: #81b64c; cursor: pointer; }
    .frow b { flex: none; width: 24px; text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; color: #fff; }

    .mhead {
      padding: 10px 16px 2px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: .06em;
      text-transform: uppercase;
      color: rgba(255, 255, 255, .45);
    }
    .models {
      --mrow: 50px;
      max-height: calc(3 * var(--mrow) + 8px);
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: rgba(255, 255, 255, .16) transparent;
    }
    .mrow {
      position: relative;
      display: flex;
      align-items: center;
      gap: 10px;
      width: calc(100% - 16px);
      height: var(--mrow);
      margin: 2px 8px;
      padding: 7px 12px;
      border-radius: 8px;
      box-sizing: border-box;
      overflow: hidden;
      cursor: pointer;
    }
    .mrow:hover { background: #32302e; }
    .mrow:active { background: #3d3a36; }
    .mrow:focus-visible { outline: 2px solid #81b64c; outline-offset: -2px; }
    .mrow.busy { cursor: default; }
    .mrow.busy:hover, .mrow.busy:active { background: transparent; }
    .mdot {
      flex: none;
      display: grid;
      place-items: center;
      width: 16px;
      height: 16px;
      border: 2px solid rgba(255, 255, 255, .3);
      border-radius: 50%;
      box-sizing: border-box;
    }
    .mdot::after {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #81b64c;
      opacity: 0;
    }
    .mrow.sel .mdot { border-color: #81b64c; }
    .mrow.sel .mdot::after { opacity: 1; }
    .mtext {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }
    .mname {
      font-size: 13.5px;
      line-height: 1.3;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .msub {
      font-size: 11.5px;
      line-height: 1.35;
      color: rgba(255, 255, 255, .48);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .msub.dl { color: #81b64c; font-weight: 600; }
    .msub.err { color: #e0645b; }
    .mbar {
      position: absolute;
      left: 12px;
      right: 12px;
      bottom: 4px;
      height: 2px;
      border-radius: 1px;
      background: #3d3a36;
      overflow: hidden;
      display: none;
    }
    .mfill {
      display: block;
      height: 100%;
      width: 0;
      background: #81b64c;
    }
    .more {
      all: unset;
      display: block;
      width: calc(100% - 16px);
      box-sizing: border-box;
      margin: 2px 8px;
      padding: 6px 12px;
      border-radius: 8px;
      font: 600 12px/1.4 "Chess Sans", -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #81b64c;
      cursor: pointer;
    }
    .more[hidden] { display: none; }
    .more:hover { background: #32302e; }
    .more:active { background: #3d3a36; }
    .more:focus-visible { outline: 2px solid #81b64c; outline-offset: -2px; }
  `;

  let host = null;
  let open = false;
  let rowEl = null;
  let suggestRowEl = null;
  let depthSel = null;

  function buildPanel() {
    host = document.createElement('div');
    host.style.display = 'none';
    const root = host.attachShadow({ mode: 'closed' });

    const sheet = new CSSStyleSheet();
    sheet.replaceSync(panelCss);
    root.adoptedStyleSheets = [sheet];

    root.innerHTML = `
      <aside class="panel" aria-label="Knightmare">
        <div class="head">
          <div class="name"><span class="mark">♞</span>Knightmare</div>
          <button class="close" type="button" aria-label="Hide" title="Alt+H">×</button>
        </div>
        <div class="body">
          <div class="mhead">Model</div>
          <div class="models" role="radiogroup" aria-label="Model"></div>
          <button class="more" type="button" aria-expanded="false">Show all models</button>
          <button class="row" type="button" role="switch" data-k="eval" aria-checked="${evalEnabled}">
            <span class="ico">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <rect x="7" y="3" width="10" height="18" rx="2" fill="currentColor" opacity=".28"/>
                <rect x="7" y="12" width="10" height="9" rx="2" fill="currentColor"/>
              </svg>
            </span>
            <span class="lbl">Evaluation bar</span>
            <span class="sw" aria-hidden="true"></span>
          </button>
          <label class="opt">
            <span class="lbl">Eval preset</span>
            <select class="pick focus" aria-label="Eval preset"></select>
          </label>
          <div class="fcustom eval-custom" hidden>
            <label class="frow" data-k="atk"><span>Attack</span><input type="range" min="0" max="100" step="5"><b></b></label>
            <label class="frow" data-k="saf"><span>Safety</span><input type="range" min="0" max="100" step="5"><b></b></label>
            <label class="frow" data-k="sim"><span>Simplify</span><input type="range" min="0" max="100" step="5"><b></b></label>
            <label class="frow" data-k="tol"><span>Max risk</span><input type="range" min="10" max="100" step="5"><b></b></label>
          </div>
          <button class="row" type="button" role="switch" data-k="suggest" aria-checked="${suggestEnabled}">
            <span class="ico">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d="M6 18 18 6M10 6h8v8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </span>
            <span class="lbl">Move suggestion</span>
            <span class="sw" aria-hidden="true"></span>
          </button>
          <label class="opt">
            <span class="lbl">Move preset</span>
            <select class="pick suggest-focus" aria-label="Move preset"></select>
          </label>
          <div class="fcustom suggest-custom" hidden>
            <label class="frow" data-k="atk"><span>Attack</span><input type="range" min="0" max="100" step="5"><b></b></label>
            <label class="frow" data-k="saf"><span>Safety</span><input type="range" min="0" max="100" step="5"><b></b></label>
            <label class="frow" data-k="sim"><span>Simplify</span><input type="range" min="0" max="100" step="5"><b></b></label>
            <label class="frow" data-k="tol"><span>Max risk</span><input type="range" min="10" max="100" step="5"><b></b></label>
          </div>
          <label class="opt">
            <span class="lbl">Depth</span>
            <select class="pick depth" aria-label="Depth"></select>
          </label>
        </div>
      </aside>`;

    rowEl = root.querySelector('.row[data-k="eval"]');
    rowEl.addEventListener('click', () => setEvalEnabled(!evalEnabled));
    suggestRowEl = root.querySelector('.row[data-k="suggest"]');
    suggestRowEl.addEventListener('click', () => setSuggestEnabled(!suggestEnabled));

    depthSel = root.querySelector('.depth');
    for (const d of DEPTHS) {
      const o = document.createElement('option');
      o.value = o.textContent = String(d);
      depthSel.appendChild(o);
    }
    depthSel.value = String(evalDepth);
    depthSel.addEventListener('change', () => {
      const n = Number(depthSel.value);
      if (DEPTHS.includes(n)) setDepth(n);
    });

    const bindPreset = (selCls, boxCls, getPreset, setPreset, getCustom, setCustom) => {
      const sel = root.querySelector(selCls);
      for (const [id, preset] of Object.entries(FOCUS_PRESETS)) {
        const o = document.createElement('option');
        o.value = id;
        o.textContent = preset.label;
        sel.appendChild(o);
      }
      sel.value = getPreset();
      const box = root.querySelector(boxCls);
      const sync = () => { box.hidden = getPreset() !== 'custom'; };
      sel.addEventListener('change', () => {
        setPreset(sel.value);
        sync();
      });
      for (const row of box.querySelectorAll('.frow')) {
        const k = row.dataset.k;
        const input = row.querySelector('input');
        const out = row.querySelector('b');
        input.value = String(getCustom()[k]);
        out.textContent = input.value;
        input.addEventListener('input', () => {
          setCustom(k, Number(input.value));
          out.textContent = input.value;
        });
        input.addEventListener('change', () => {
          if (getPreset() === 'custom') refreshEval();
        });
      }
      sync();
    };
    bindPreset('.focus', '.eval-custom', () => evalFocus, setEvalFocus, () => focusCustom, setFocusCustom);
    bindPreset('.suggest-focus', '.suggest-custom', () => suggestFocus, setSuggestFocus, () => suggestCustom, setSuggestCustom);

    moreEl = root.querySelector('.more');
    moreEl.addEventListener('click', () => {
      modelsExpanded = !modelsExpanded;
      syncModels();
    });

    listEl = root.querySelector('.models');
    renderModels();
    refreshReady();

    root.querySelector('.close').addEventListener('click', () => {
      open = false;
      host.style.display = 'none';
    });

    document.documentElement.appendChild(host);
  }

  function togglePanel() {
    open = !open;
    if (open) {
      if (!host) buildPanel();
      host.style.display = 'contents';
    } else if (host) {
      host.style.display = 'none';
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyH' || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    togglePanel();
  }, true);

  /* ------------------------------------------------------------------ */
  /*  Evaluation bar                                                     */
  /* ------------------------------------------------------------------ */

  const evalCss = `
    .bar {
      position: relative;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #262421;
      font: 800 9px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
      letter-spacing: -.04em;
      user-select: none;
      -webkit-user-select: none;
    }
    .white {
      position: absolute;
      inset: 0;
      background: #fff;
      transform: translate3d(0, 50%, 0);
      transition: transform .3s cubic-bezier(.16, 1, .3, 1);
      will-change: transform;
    }
    .score {
      position: absolute;
      left: 0;
      right: 0;
      z-index: 1;
      text-align: center;
      pointer-events: none;
      white-space: nowrap;
    }
    .score.dark { bottom: 6px; color: #262421; }
    .score.light { top: 6px; color: #fff; }
    .bar.flip { transform: scaleY(-1); }
    .bar.flip .score { transform: scaleY(-1); }
    @media (max-width: 960px) {
      .bar { font-size: 7px; }
      .score.dark { bottom: 4px; }
      .score.light { top: 4px; }
    }
  `;

  const pageCss = `
    .board-layout-chessboard.kd-eval {
      display: grid !important;
      width: 100% !important;
      max-width: 100% !important;
      height: var(--kd-eval-h, auto) !important;
      min-height: 0 !important;
      grid-template-columns: [evaluation] 28px [pieces] 0 [board] minmax(0, 1fr) [board-controls] var(--boardControlsWidth, auto) !important;
      grid-template-rows: auto !important;
      column-gap: 0 !important;
      align-items: start !important;
      align-content: start !important;
      justify-items: start !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      padding-left: 0 !important;
      padding-right: 0 !important;
      box-sizing: border-box !important;
      overflow: hidden !important;
    }
    .board-layout-chessboard.kd-eval > chess-board,
    .board-layout-chessboard.kd-eval > wc-chess-board,
    .board-layout-chessboard.kd-eval > :not(.kd-eval-wrap):not(#board-layout-evaluation):not(#board-layout-pieces):not(#board-layout-controls):not(.board-layout-controls) {
      grid-column: board !important;
      grid-row: 1 !important;
      width: 100% !important;
      max-width: 100% !important;
      height: auto !important;
      aspect-ratio: 1 / 1 !important;
      margin: 0 !important;
      justify-self: start !important;
      align-self: start !important;
      min-width: 0 !important;
      overflow: hidden !important;
    }
    .board-layout-chessboard.kd-eval #board-layout-evaluation,
    .board-layout-chessboard.kd-eval .board-layout-evaluation { display: none !important; }
    .board-layout-chessboard.kd-eval > .kd-eval-wrap {
      grid-column: evaluation !important;
      grid-row: 1 !important;
      display: flex !important;
      align-self: start !important;
      width: 22px !important;
      height: var(--kd-eval-h, 100%) !important;
      margin: 0 6px 0 0 !important;
      position: relative !important;
      z-index: 50 !important;
    }
    .board-layout-chessboard.kd-eval > #board-layout-controls,
    .board-layout-chessboard.kd-eval > .board-layout-controls {
      align-self: start !important;
      height: var(--kd-eval-h, auto) !important;
      max-height: var(--kd-eval-h, none) !important;
    }
    @media (max-width: 960px) {
      .board-layout-chessboard.kd-eval {
        grid-template-columns: [evaluation] 16px [pieces] 0 [board] minmax(0, 1fr) [board-controls] var(--boardControlsWidth, auto) !important;
      }
      .board-layout-chessboard.kd-eval > .kd-eval-wrap {
        width: 12px !important;
        margin: 0 4px 0 0 !important;
      }
    }
  `;

  let pageSheet = null;
  let evalWrap = null;
  let evalRoot = null;
  let barEl = null;
  let whiteEl = null;
  let scoreEl = null;
  let layoutEl = null;
  let layoutBoard = null;
  let resizeObs = null;

  let lastFen = '';

  function unwrap(el) {
    try { return el && (el.wrappedJSObject || el); } catch (_) { return el; }
  }

  function getGame(board) {
    const b = unwrap(board);
    return (b && b.game) || null;
  }

  function readFen(board) {
    const game = getGame(board);
    if (!game) return '';
    let raw = '';
    try {
      if (typeof game.getFEN === 'function') raw = game.getFEN();
      else if (typeof game.fen === 'string') raw = game.fen;
    } catch (_) {}
    if (!raw || typeof raw !== 'string') return '';
    const parts = raw.trim().split(/\s+/);
    if (parts.length < 4) return '';
    if (parts[3] !== '-') parts[3] = parts[3].toLowerCase();
    return parts.slice(0, 4).join(' ') + ' 0 1';
  }

  function findBoard() {
    return document.querySelector('wc-chess-board#board-primary, chess-board#board-primary, wc-chess-board, chess-board');
  }

  function boardFlipped(board) {
    if (board.classList.contains('flipped')) return true;
    const game = getGame(board);
    try {
      const pa = game && game.getPlayingAs && game.getPlayingAs();
      if (pa === 2 || pa === 'b' || pa === 'black') return true;
    } catch (_) {}
    return false;
  }

  function ensurePageSheet() {
    if (!pageSheet) {
      pageSheet = new CSSStyleSheet();
      pageSheet.replaceSync(pageCss);
    }
    if (!document.adoptedStyleSheets.includes(pageSheet)) {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, pageSheet];
    }
  }

  function syncBarHeight(board) {
    const h = board.offsetHeight;
    if (h > 0 && layoutEl) layoutEl.style.setProperty('--kd-eval-h', h + 'px');
  }

  function ensureBar(board) {
    const layout = board.closest('.board-layout-chessboard');
    if (!layout) return false;
    if (evalWrap && layoutEl === layout && evalWrap.isConnected) {
      syncBarHeight(board);
      return true;
    }
    destroyBar();
    layoutEl = layout;
    layoutBoard = board;
    ensurePageSheet();
    layout.classList.add('kd-eval');

    evalWrap = document.createElement('div');
    evalWrap.className = 'kd-eval-wrap';
    evalRoot = evalWrap.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(evalCss);
    evalRoot.adoptedStyleSheets = [sheet];
    evalRoot.innerHTML = `<div class="bar"><div class="white"></div><span class="score dark">0.0</span></div>`;
    barEl = evalRoot.querySelector('.bar');
    whiteEl = evalRoot.querySelector('.white');
    scoreEl = evalRoot.querySelector('.score');

    layout.prepend(evalWrap);
    syncBarHeight(board);
    resizeObs = new ResizeObserver(() => {
      if (layoutBoard && layoutBoard.isConnected) syncBarHeight(layoutBoard);
    });
    resizeObs.observe(board);
    updateBar(0, null);
    barEl.classList.toggle('flip', boardFlipped(board));
    return true;
  }

  function destroyBar() {
    if (resizeObs) { resizeObs.disconnect(); resizeObs = null; }
    if (layoutEl) {
      layoutEl.classList.remove('kd-eval');
      layoutEl.style.removeProperty('--kd-eval-h');
    }
    if (evalWrap) evalWrap.remove();
    if (pageSheet && document.adoptedStyleSheets.includes(pageSheet)) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== pageSheet);
    }
    evalWrap = null;
    evalRoot = null;
    barEl = null;
    whiteEl = null;
    scoreEl = null;
    layoutEl = null;
    layoutBoard = null;
  }

  function formatEval(cp, mate) {
    if (mate !== null) {
      const m = Math.abs(mate);
      return m >= 999 ? 'M0' : 'M' + m;
    }
    const ev = cp / 100;
    let txt = Math.abs(ev) >= 10 ? String(Math.round(ev)) : ev.toFixed(1);
    if (ev > 0 && txt !== '0.0') txt = '+' + txt;
    return txt;
  }

  function updateBar(cp, mate) {
    if (!barEl) return;
    let pct = 50;
    if (mate !== null) {
      pct = mate > 0 ? 5 : 95;
    } else if (cp !== null) {
      pct = 50 - (Math.atan(cp / 250) / (Math.PI / 2)) * 50;
      pct = Math.max(5, Math.min(95, pct));
    }
    whiteEl.style.transform = `translate3d(0, ${pct.toFixed(2)}%, 0)`;
    scoreEl.textContent = formatEval(cp, mate);
    scoreEl.className = 'score ' + (pct <= 50 ? 'dark' : 'light');
  }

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
      if (!evalEnabled) teardownEngine();
    } else {
      refreshEval();
    }
    evalTick();
  }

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
      if (pendingFen && (evalEnabled || suggestEnabled)) startSearch();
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
      if (pendingFen && (evalEnabled || suggestEnabled)) startSearch();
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
    const multi = (evalEnabled && evalFocus !== 'balanced') || (suggestEnabled && suggestFocus !== 'balanced') ? 5 : 1;
    worker.postMessage('setoption name MultiPV value ' + multi);
    worker.postMessage('position fen ' + searchFen);
    worker.postMessage('go depth ' + evalDepth);
  }

  function teardownEngine() {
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
    if ((evalEnabled || suggestEnabled) && lastFen) requestEval(lastFen);
  }

  function restartEval() {
    const fen = lastFen;
    teardownEngine();
    if ((evalEnabled || suggestEnabled) && fen) requestEval(fen);
  }

  function setEvalEnabled(on) {
    evalEnabled = Boolean(on);
    GM_setValue('evalBar', evalEnabled);
    if (rowEl) rowEl.setAttribute('aria-checked', String(evalEnabled));
    if (!evalEnabled) {
      if (evalWrap || layoutEl) destroyBar();
      if (!suggestEnabled) teardownEngine();
    } else {
      refreshEval();
    }
    evalTick();
  }

  function evalTick() {
    if (!evalEnabled && !suggestEnabled) {
      if (evalWrap || layoutEl) destroyBar();
      clearSuggestion();
      lastFen = '';
      return;
    }
    const board = findBoard();
    if (!board) {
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
      clearSuggestion();
      lastFen = '';
      return;
    }
    if (fen !== lastFen) {
      lastFen = fen;
      clearSuggestion();
      requestEval(fen);
      return;
    }
    if (suggestEnabled) ensureSuggestion(board, fen);
    else clearSuggestion();
  }

  setInterval(evalTick, 250);
})();
