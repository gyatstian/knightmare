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
