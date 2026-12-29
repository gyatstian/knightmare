// ==UserScript==
// @name         Knightmare
// @namespace    knightmare
// @version      0.14.0
// @description  Chess.com QoL sidebar, evaluation bar, 7-piece tablebase, move suggestions, threat overlay and Elo-targeted humanized auto-play. Alt+H toggles, Space plays the proposed move.
// @match        https://www.chess.com/*
// @run-at       document-end
// @noframes
// @resource     stockfish https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-lite-single.js
// @resource     stockfish-wasm https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-lite-single.wasm
// @connect      unpkg.com
// @connect      tablebase.lichess.ovh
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
  const DEPTH_MIN = 1;
  const DEPTH_MAX = 245;

  function clampDepth(value, fallback) {
    const n = Math.round(Number(value));
    if (value === '' || value === null || value === undefined || !Number.isFinite(n)) return fallback;
    return Math.min(DEPTH_MAX, Math.max(DEPTH_MIN, n));
  }

  let evalEnabled = GM_getValue('evalBar', true);
  let suggestEnabled = GM_getValue('suggest', true);
  let threatEnabled = Boolean(GM_getValue('threats', false));
  let autoPlay = Boolean(GM_getValue('autoPlay', false));
  let humanize = Boolean(GM_getValue('humanize', true));
  let humanInput = Boolean(GM_getValue('humanInput', false));
  let autoSpeed = GM_getValue('autoSpeed', 'balanced');
  let nerf = Boolean(GM_getValue('nerf', false));
  let nerfElo = Math.round(Number(GM_getValue('nerfElo', 1600)) / 10) * 10;
  if (!Number.isFinite(nerfElo)) nerfElo = 1600;
  nerfElo = Math.min(3190, Math.max(1320, nerfElo));
  let selectedModel = GM_getValue('model', DEFAULT_MODEL);
  if (!MODELS[selectedModel]) selectedModel = DEFAULT_MODEL;
  let evalDepth = clampDepth(GM_getValue('depth', 16), 16);
  let suggest2 = Boolean(GM_getValue('suggest2', false));
  let suggest2Depth = clampDepth(GM_getValue('suggest2Depth', 8), 8);

  const HOTKEY_MODS = ['Ctrl', 'Alt', 'Shift', 'Meta'];
  const HOTKEY_MOD_CODES = new Set([
    'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight',
  ]);

  function hotkeyParts(spec) {
    if (typeof spec !== 'string' || !spec) return null;
    const parts = spec.split('+');
    const code = parts.pop();
    if (!code || HOTKEY_MOD_CODES.has(code)) return null;
    const mods = new Set();
    for (const m of parts) {
      if (!HOTKEY_MODS.includes(m) || mods.has(m)) return null;
      mods.add(m);
    }
    return { code, mods };
  }

  function hotkeyFromEvent(e) {
    if (!e.code || HOTKEY_MOD_CODES.has(e.code)) return '';
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Meta');
    mods.push(e.code);
    return mods.join('+');
  }

  function hotkeyLabel(spec) {
    const p = hotkeyParts(spec);
    if (!p) return '';
    const names = {
      Space: 'Space', Escape: 'Esc', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
      ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    };
    let key = names[p.code] || p.code;
    if (/^Key[A-Z]$/.test(key)) key = key.slice(3);
    else if (/^Digit[0-9]$/.test(key)) key = key.slice(5);
    else if (/^Numpad/.test(key)) key = 'Num' + key.slice(6);
    return [...HOTKEY_MODS.filter((m) => p.mods.has(m)), key].join('+');
  }

  function hotkeyMatches(e, spec) {
    const p = hotkeyParts(spec);
    if (!p || e.code !== p.code) return false;
    return Boolean(e.ctrlKey) === p.mods.has('Ctrl') &&
      Boolean(e.altKey) === p.mods.has('Alt') &&
      Boolean(e.shiftKey) === p.mods.has('Shift') &&
      Boolean(e.metaKey) === p.mods.has('Meta');
  }

  let moveHotkey = GM_getValue('moveHotkey', 'Space');
  if (!hotkeyParts(moveHotkey)) moveHotkey = 'Space';
  let keybindCapturing = false;

  function setMoveHotkey(spec) {
    if (!hotkeyParts(spec) || moveHotkey === spec) return;
    moveHotkey = spec;
    GM_setValue('moveHotkey', spec);
    paintHotkey();
  }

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

  function setDepth(value) {
    const n = clampDepth(value, evalDepth);
    if (depthInput) depthInput.value = String(n);
    if (n === evalDepth) return n;
    evalDepth = n;
    GM_setValue('depth', n);
    refreshEval();
    return n;
  }

  function setSuggest2(on) {
    suggest2 = Boolean(on);
    GM_setValue('suggest2', suggest2);
    if (suggest2RowEl) suggest2RowEl.setAttribute('aria-checked', String(suggest2));
    syncSuggestRows();
    if (!suggest2) clearAltSuggestion();
    if (suggestEnabled) refreshEval();
  }

  function setSuggest2Depth(value) {
    const n = clampDepth(value, suggest2Depth);
    if (suggest2DepthInput) suggest2DepthInput.value = String(n);
    if (n === suggest2Depth) return n;
    suggest2Depth = n;
    GM_setValue('suggest2Depth', n);
    if (suggestEnabled && suggest2) refreshEval();
    return n;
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
    .row[hidden], .opt[hidden] { display: none; }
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
    .pick.keybind { min-width: 96px; text-align: center; }
    .pick.keybind.wait { color: #81b64c; }
    .opt input[type="range"] { flex: 1; min-width: 0; margin: 0; accent-color: #81b64c; cursor: pointer; }
    .opt input[type="number"] {
      flex: none;
      width: 78px;
      height: 30px;
      padding: 0 8px;
      border: 0;
      border-radius: 6px;
      background: #32302e;
      color: #fff;
      font: 600 13px/1 "Chess Sans", -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      text-align: right;
      box-sizing: border-box;
    }
    .opt input[type="number"]:focus-visible { outline: 2px solid #81b64c; outline-offset: -2px; }
    .opt b {
      flex: none;
      width: 36px;
      text-align: right;
      font: 600 12px/1 "Chess Sans", -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-variant-numeric: tabular-nums;
    }

    .minfo {
      margin: 2px 12px 6px 16px;
      padding: 8px 10px;
      border-radius: 8px;
      background: #32302e;
      font-size: 12px;
      line-height: 1.4;
    }
    .minfo[hidden] { display: none; }
    .minfo .mline { display: flex; align-items: baseline; gap: 8px; }
    .minfo .mmove { font-weight: 700; }
    .minfo .mscore { margin-left: auto; font-weight: 700; font-variant-numeric: tabular-nums; color: #81b64c; }
    .minfo .mreason { margin-top: 2px; font-size: 11px; color: rgba(255, 255, 255, .55); }
    .minfo .mreason:empty { display: none; }
    .minfo .mpv {
      margin-top: 4px;
      font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace;
      color: rgba(255, 255, 255, .68);
      overflow-wrap: anywhere;
    }
    .minfo .mpv:empty { display: none; }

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
  let threatRowEl = null;
  let autoRowEl = null;
  let humanizeRowEl = null;
  let humanInputRowEl = null;
  let autoSpeedOpt = null;
  let autoSpeedSel = null;
  let nerfRowEl = null;
  let nerfEloOpt = null;
  let nerfEloSel = null;
  let nerfEloVal = null;
  let depthInput = null;
  let suggest2RowEl = null;
  let suggest2DepthOpt = null;
  let suggest2DepthInput = null;
  let moveInfoEl = null;
  let moveNameEl = null;
  let moveScoreEl = null;
  let moveReasonEl = null;
  let movePvEl = null;
  let moveInfo = null;
  let keybindBtnEl = null;
  let panelRoot = null;

  function syncSuggestRows() {
    if (suggest2RowEl) suggest2RowEl.hidden = !suggestEnabled;
    if (suggest2DepthOpt) suggest2DepthOpt.hidden = !suggestEnabled || !suggest2;
  }

  function buildPanel() {
    host = document.createElement('div');
    host.style.display = 'none';
    const root = host.attachShadow({ mode: 'closed' });
    panelRoot = root;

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
          <button class="row" type="button" role="switch" data-k="suggest2" aria-checked="${suggest2}">
            <span class="ico">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d="M4 19 14 9M8 9h6v6M19 4l-3 3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </span>
            <span class="lbl">Second arrow</span>
            <span class="sw" aria-hidden="true"></span>
          </button>
          <label class="opt suggest2-depth">
            <span class="lbl">Second depth</span>
            <input class="suggest2-depth-input" type="number" min="${DEPTH_MIN}" max="${DEPTH_MAX}" step="1" aria-label="Second arrow depth">
          </label>
          <button class="row" type="button" role="switch" data-k="threat" aria-checked="${threatEnabled}">
            <span class="ico">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/>
                <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
              </svg>
            </span>
            <span class="lbl">Threats</span>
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
          <div class="minfo" hidden>
            <div class="mline"><b class="mmove"></b><span class="mscore"></span></div>
            <div class="mreason"></div>
            <div class="mpv"></div>
          </div>
          <div class="opt">
            <span class="lbl">Move hotkey</span>
            <button class="pick keybind" type="button" aria-label="Move hotkey"></button>
          </div>
          <button class="row" type="button" role="switch" data-k="auto" aria-checked="${autoPlay}">
            <span class="ico">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d="M8 5.5v13l11-6.5z" fill="currentColor"/>
              </svg>
            </span>
            <span class="lbl">Auto-play</span>
            <span class="sw" aria-hidden="true"></span>
          </button>
          <button class="row" type="button" role="switch" data-k="humanize" aria-checked="${humanize}">
            <span class="ico">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/>
                <path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
              </svg>
            </span>
            <span class="lbl">Humanizer</span>
            <span class="sw" aria-hidden="true"></span>
          </button>
          <button class="row" type="button" role="switch" data-k="human-input" aria-checked="${humanInput}">
            <span class="ico">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <rect x="7" y="3" width="10" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2"/>
                <path d="M12 3v7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
              </svg>
            </span>
            <span class="lbl">Human input</span>
            <span class="sw" aria-hidden="true"></span>
          </button>
          <label class="opt auto-speed">
            <span class="lbl">Speed</span>
            <select class="pick auto-speed-sel" aria-label="Auto-play speed"></select>
          </label>
          <button class="row" type="button" role="switch" data-k="nerf" aria-checked="${nerf}">
            <span class="ico">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d="M12 4v13M7 12l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </span>
            <span class="lbl">Nerf yourself</span>
            <span class="sw" aria-hidden="true"></span>
          </button>
          <label class="opt nerf-elo">
            <span class="lbl">Target Elo</span>
            <input type="range" class="elo" min="1320" max="3190" step="10" aria-label="Target Elo">
            <b class="elo-val"></b>
          </label>
          <label class="opt">
            <span class="lbl">Depth</span>
            <input class="depth" type="number" min="${DEPTH_MIN}" max="${DEPTH_MAX}" step="1" aria-label="Depth">
          </label>
        </div>
      </aside>`;

    rowEl = root.querySelector('.row[data-k="eval"]');
    rowEl.addEventListener('click', () => setEvalEnabled(!evalEnabled));
    suggestRowEl = root.querySelector('.row[data-k="suggest"]');
    suggestRowEl.addEventListener('click', () => setSuggestEnabled(!suggestEnabled));
    suggest2RowEl = root.querySelector('.row[data-k="suggest2"]');
    suggest2RowEl.addEventListener('click', () => setSuggest2(!suggest2));
    suggest2DepthOpt = root.querySelector('.suggest2-depth');
    suggest2DepthInput = root.querySelector('.suggest2-depth-input');
    suggest2DepthInput.value = String(suggest2Depth);
    suggest2DepthInput.addEventListener('change', () => setSuggest2Depth(suggest2DepthInput.value));
    threatRowEl = root.querySelector('.row[data-k="threat"]');
    threatRowEl.addEventListener('click', () => setThreatEnabled(!threatEnabled));
    autoRowEl = root.querySelector('.row[data-k="auto"]');
    autoRowEl.addEventListener('click', () => setAutoPlay(!autoPlay));
    humanizeRowEl = root.querySelector('.row[data-k="humanize"]');
    humanizeRowEl.addEventListener('click', () => setHumanize(!humanize));
    humanInputRowEl = root.querySelector('.row[data-k="human-input"]');
    humanInputRowEl.addEventListener('click', () => setHumanInput(!humanInput));
    autoSpeedOpt = root.querySelector('.auto-speed');
    autoSpeedSel = root.querySelector('.auto-speed-sel');
    for (const [id, preset] of Object.entries(AUTO_SPEEDS)) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = preset.label;
      autoSpeedSel.appendChild(o);
    }
    autoSpeedSel.value = autoSpeed;
    autoSpeedSel.addEventListener('change', () => setAutoSpeed(autoSpeedSel.value));
    nerfRowEl = root.querySelector('.row[data-k="nerf"]');
    nerfRowEl.addEventListener('click', () => setNerf(!nerf));
    nerfEloOpt = root.querySelector('.nerf-elo');
    nerfEloSel = root.querySelector('.elo');
    nerfEloVal = root.querySelector('.elo-val');
    nerfEloSel.value = String(nerfElo);
    nerfEloVal.textContent = String(nerfElo);
    nerfEloSel.addEventListener('input', () => { nerfEloVal.textContent = nerfEloSel.value; });
    nerfEloSel.addEventListener('change', () => setNerfElo(nerfEloSel.value));
    syncAutoRows();
    syncSuggestRows();

    depthInput = root.querySelector('.depth');
    depthInput.value = String(evalDepth);
    depthInput.addEventListener('change', () => setDepth(depthInput.value));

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

    moveInfoEl = root.querySelector('.minfo');
    moveNameEl = root.querySelector('.mmove');
    moveScoreEl = root.querySelector('.mscore');
    moveReasonEl = root.querySelector('.mreason');
    movePvEl = root.querySelector('.mpv');
    paintMoveInfo();

    keybindBtnEl = root.querySelector('.keybind');
    paintHotkey();
    keybindBtnEl.addEventListener('click', () => {
      keybindCapturing = !keybindCapturing;
      paintHotkey();
    });
    root.addEventListener('pointerdown', (e) => {
      if (!keybindCapturing || e.composedPath().includes(keybindBtnEl)) return;
      keybindCapturing = false;
      paintHotkey();
    }, true);

    root.querySelector('.close').addEventListener('click', () => {
      open = false;
      host.style.display = 'none';
    });

    document.documentElement.appendChild(host);
  }

  function setMoveInfo(cand, fen, side) {
    if (!cand || !cand.move) {
      moveInfo = null;
      paintMoveInfo();
      return;
    }
    const reasons = [];
    const b64 = fen ? focusBoard(fen) : null;
    const feat = b64 && cand.move.length >= 4 ? focusFeatures(cand.move, b64, side, 0) : null;
    if (feat) {
      if (feat.isCastling) reasons.push('castles');
      if (feat.isSacrifice) reasons.push('sacrifice');
      else if (feat.isCapture && !feat.isQueenTrade && feat.capVal >= 3) reasons.push('wins piece');
      if (feat.givesCheck) reasons.push('check');
    }
    const pv = cand.pv && cand.pv.length ? cand.pv : [cand.move];
    moveInfo = {
      move: cand.move,
      score: moveScore(cand),
      reason: reasons.join(' · '),
      pv: pv.join(' '),
    };
    paintMoveInfo();
  }

  function moveScore(cand) {
    if (cand.type === 'mate') {
      return (cand.val > 0 ? '#' : '-#') + Math.abs(cand.val);
    }
    const ev = cand.val / 100;
    const abs = Math.abs(ev);
    const txt = abs >= 10 ? String(Math.round(abs)) : abs.toFixed(1);
    return (ev > 0 ? '+' : ev < 0 ? '-' : '') + txt;
  }

  function paintMoveInfo() {
    if (!moveInfoEl) return;
    moveInfoEl.hidden = !moveInfo;
    if (!moveInfo) return;
    moveNameEl.textContent = moveInfo.move;
    moveScoreEl.textContent = moveInfo.score;
    moveReasonEl.textContent = moveInfo.reason;
    movePvEl.textContent = moveInfo.pv;
  }

  function paintHotkey() {
    if (!keybindBtnEl) return;
    keybindBtnEl.classList.toggle('wait', keybindCapturing);
    keybindBtnEl.textContent = keybindCapturing ? 'Press keys…' : hotkeyLabel(moveHotkey);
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
    if (keybindCapturing) {
      if (e.repeat || e.isComposing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === 'Escape') {
        keybindCapturing = false;
        paintHotkey();
        return;
      }
      const spec = hotkeyFromEvent(e);
      if (!spec) return;
      keybindCapturing = false;
      setMoveHotkey(spec);
      paintHotkey();
      return;
    }
    if (e.code !== 'KeyH' || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    togglePanel();
  }, true);

  window.addEventListener('pointerdown', (e) => {
    if (!keybindCapturing) return;
    if (host && (e.target === host || host.contains(e.target))) return;
    keybindCapturing = false;
    paintHotkey();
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
  const SUGGEST2_TAG = 'knightmare-suggest2';
  const THREAT_TAG = 'knightmare-threat';
  let suggestBoard = null;
  let suggestFen = '';
  let suggestUci = '';
  let suggestSide = 'w';
  let suggestMark = null;
  let suggest2Board = null;
  let suggest2Fen = '';
  let suggest2Uci = '';
  let suggest2Side = 'w';
  let suggest2Mark = null;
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

  function isSuggestMark(m, uci, tag) {
    if (!m) return false;
    const t = tag || SUGGEST_TAG;
    if (m.tags && typeof m.tags.includes === 'function') {
      if (m.tags.includes(t)) return true;
      if (m.tags.includes(THREAT_TAG) || m.tags.includes(SUGGEST_TAG) || m.tags.includes(SUGGEST2_TAG)) return false;
    }
    const from = uci ? uci.slice(0, 2) : '';
    const to = uci ? uci.slice(2, 4) : '';
    return Boolean(from && to && m.type === 'arrow' && m.data && m.data.from === from && m.data.to === to);
  }

  function getSuggestMark(tag) {
    return tag === SUGGEST2_TAG ? suggest2Mark : suggestMark;
  }

  function setSuggestMark(tag, mark) {
    if (tag === SUGGEST2_TAG) suggest2Mark = mark;
    else suggestMark = mark;
  }

  function hasSuggestMark(mk, uci, tag) {
    if (!mk) return false;
    try {
      if (typeof mk.getAll === 'function') {
        return (mk.getAll() || []).some((m) => isSuggestMark(m, uci, tag));
      }
    } catch (_) {}
    return Boolean(getSuggestMark(tag));
  }

  function removeSuggestMarks(mk, uci, tag) {
    if (!mk) return;
    const t = tag || SUGGEST_TAG;
    try {
      if (typeof mk.getAll === 'function' && typeof mk.removeOne === 'function') {
        let found = false;
        for (const m of (mk.getAll() || [])) {
          if (isSuggestMark(m, uci, t)) {
            found = true;
            mk.removeOne(m.key ?? m);
          }
        }
        if (found) { setSuggestMark(t, null); return; }
      }
      const mark = getSuggestMark(t);
      if (mark && typeof mk.removeOne === 'function') {
        mk.removeOne(mark.key ?? mark);
        setSuggestMark(t, null);
      }
    } catch (_) {}
  }

  function markBoards() {
    const boards = [];
    for (const b of [suggestBoard, suggest2Board, findBoard()]) {
      if (b && !boards.includes(b)) boards.push(b);
    }
    return boards;
  }

  function clearPrimaryMarks() {
    if (!suggestBoard && !suggestUci && !suggestMark && !suggestFen) return;
    for (const b of markBoards()) {
      const game = getGame(b);
      if (game && game.markings) removeSuggestMarks(game.markings, suggestUci, SUGGEST_TAG);
    }
    suggestBoard = null;
    suggestFen = '';
    suggestUci = '';
    suggestSide = 'w';
    suggestMark = null;
  }

  function clearAltMarks() {
    if (!suggest2Board && !suggest2Uci && !suggest2Mark && !suggest2Fen) return;
    for (const b of markBoards()) {
      const game = getGame(b);
      if (game && game.markings) removeSuggestMarks(game.markings, suggest2Uci, SUGGEST2_TAG);
    }
    suggest2Board = null;
    suggest2Fen = '';
    suggest2Uci = '';
    suggest2Side = 'w';
    suggest2Mark = null;
  }

  function altShadowed() {
    return Boolean(suggestFen && suggestFen === suggest2Fen && suggestUci && suggestUci === suggest2Uci);
  }

  function clearSuggestionMarks() {
    clearPrimaryMarks();
    clearAltMarks();
  }

  function clearSuggestion() {
    clearSuggestionMarks();
    setMoveInfo(null);
  }

  function clearAltSuggestion() {
    clearAltMarks();
  }

  function drawArrow(board, uci, tag, color) {
    const game = getGame(board);
    const mk = game && game.markings;
    if (!mk || typeof mk.addOne !== 'function') return null;
    const data = { from: uci.slice(0, 2), to: uci.slice(2, 4) };
    if (color) data.color = color;
    try {
      return mk.addOne({ type: 'arrow', tags: ['Arrows', tag], data }) || null;
    } catch (_) {
      return null;
    }
  }

  function refreshAltMark(board) {
    if (!suggest2Uci || !suggest2Fen || !board || suggest2Board !== board) return;
    if (suggest2Fen !== readFen(board)) return;
    const game = getGame(board);
    const mk = game && game.markings;
    if (!mk || typeof mk.addOne !== 'function') return;
    if (altShadowed()) {
      if (hasSuggestMark(mk, suggest2Uci, SUGGEST2_TAG)) removeSuggestMarks(mk, suggest2Uci, SUGGEST2_TAG);
      suggest2Mark = null;
      return;
    }
    if (!hasSuggestMark(mk, suggest2Uci, SUGGEST2_TAG)) {
      suggest2Mark = drawArrow(board, suggest2Uci, SUGGEST2_TAG, '#4da3ff');
    }
  }

  function addSuggestion(board, fen, uci, side) {
    clearPrimaryMarks();
    suggestBoard = board;
    suggestFen = fen;
    suggestUci = uci;
    suggestSide = side;
    if (board) suggestMark = drawArrow(board, uci, SUGGEST_TAG);
    refreshAltMark(board);
  }

  function addSuggestion2(board, fen, uci, side) {
    clearAltMarks();
    suggest2Board = board;
    suggest2Fen = fen;
    suggest2Uci = uci;
    suggest2Side = side;
    refreshAltMark(board);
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
      refreshAltMark(board);
      return;
    }
    addSuggestion(board, fen, uci, side);
    setMoveInfo(info, fen, side);
  }

  function setSuggestion2(fen, uci, side) {
    if (!suggestEnabled || !suggest2 || !uci || uci.length < 4) {
      clearAltSuggestion();
      return;
    }
    const board = findBoard();
    if (!board || readFen(board) !== fen) return;
    if (!suggestForUser(board, side) || suggestBoardOver(board)) {
      clearAltSuggestion();
      return;
    }
    if (suggest2Fen === fen && suggest2Uci === uci && suggest2Board === board) {
      refreshAltMark(board);
      return;
    }
    addSuggestion2(board, fen, uci, side);
  }

  function ensureSuggestion(board, fen) {
    if (!suggestEnabled && !keyPreviewOn(fen)) {
      clearSuggestion();
      return;
    }
    if (!suggestUci && !suggest2Uci) return;
    if (keyPreviewOn(fen) && keyPreview.cand && (!suggestUci || suggestFen !== fen)) {
      showKeyPreview(board, fen, keyPreview.side, keyPreview.cand);
      return;
    }
    const over = suggestBoardOver(board);
    const game = getGame(board);
    const mk = game && game.markings;
    if (suggestUci && suggestFen) {
      if (fen !== suggestFen || !suggestForUser(board, suggestSide) || over) {
        clearSuggestion();
        if (keyPreviewOn(fen)) keyPreview = null;
        return;
      }
      if (suggestBoard !== board) {
        const uci = suggestUci, side = suggestSide;
        addSuggestion(board, fen, uci, side);
      } else if (mk && typeof mk.addOne === 'function' && !hasSuggestMark(mk, suggestUci, SUGGEST_TAG)) {
        const uci = suggestUci, side = suggestSide;
        clearPrimaryMarks();
        addSuggestion(board, fen, uci, side);
      }
    }
    if (suggestEnabled && suggest2Uci && suggest2Fen) {
      if (fen !== suggest2Fen || !suggestForUser(board, suggest2Side) || over) {
        clearAltSuggestion();
        return;
      }
      if (suggest2Board !== board) {
        const uci = suggest2Uci, side = suggest2Side;
        addSuggestion2(board, fen, uci, side);
      } else if (mk && typeof mk.addOne === 'function') refreshAltMark(board);
    }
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
    if (!searchFinal || !searchTop || !searchTop.move || searchFen !== fen) return null;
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
    syncSuggestRows();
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
})();
