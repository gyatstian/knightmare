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
