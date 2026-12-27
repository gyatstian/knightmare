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
