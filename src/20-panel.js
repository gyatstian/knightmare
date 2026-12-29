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
