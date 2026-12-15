'use strict';

function emaSeries(values, period) {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out = new Array(values.length);
  let prev = values[0];
  out[0] = prev;
  for (let i = 1; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function rsiSeries(closes, period = 14) {
  const out = new Array(closes.length).fill(50);
  if (closes.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function macdCalc(closes) {
  const e12 = emaSeries(closes, 12);
  const e26 = emaSeries(closes, 26);
  const macdLine = closes.map((_, i) => e12[i] - e26[i]);
  const sigLine = emaSeries(macdLine, 9);
  const hist = macdLine.map((v, i) => v - sigLine[i]);
  return { macdLine, sigLine, hist };
}

function bollingerCalc(closes, period = 20, mult = 2) {
  const upper = new Array(closes.length).fill(null);
  const mid = new Array(closes.length).fill(null);
  const lower = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += closes[j];
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (closes[j] - mean) ** 2;
    const sd = Math.sqrt(sq / period);
    mid[i] = mean;
    upper[i] = mean + mult * sd;
    lower[i] = mean - mult * sd;
  }
  return { upper, mid, lower };
}

function atrLast(candles, period = 14) {
  if (candles.length < 2) return (candles[0]?.h - candles[0]?.l) || 1;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const pc = candles[i - 1].c;
    trs.push(Math.max(c.h - c.l, Math.abs(c.h - pc), Math.abs(c.l - pc)));
  }
  const slice = trs.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);
}

function detectPatterns(candles) {
  const patterns = [];
  if (candles.length < 3) return patterns;
  const c1 = candles[candles.length - 1];
  const c2 = candles[candles.length - 2];
  const c3 = candles[candles.length - 3];

  const b1 = Math.abs(c1.c - c1.o);
  const r1 = Math.max(1e-9, c1.h - c1.l);
  const uw1 = c1.h - Math.max(c1.o, c1.c);
  const lw1 = Math.min(c1.o, c1.c) - c1.l;

  const b2 = Math.abs(c2.c - c2.o);

  if (b1 / r1 < 0.14) patterns.push({ name: 'Doji Indecision', bias: 'neutral' });
  if (lw1 > b1 * 2.1 && uw1 < b1 * 0.7 && c1.c >= c1.o) patterns.push({ name: 'Bullish Hammer', bias: 'bull' });
  if (uw1 > b1 * 2.1 && lw1 < b1 * 0.7 && c1.c <= c1.o) patterns.push({ name: 'Bearish Shooting Star', bias: 'bear' });

  if (c2.c < c2.o && c1.c > c1.o && c1.c >= c2.o && c1.o <= c2.c) {
    patterns.push({ name: 'Bullish Engulfing', bias: 'bull' });
  }
  if (c2.c > c2.o && c1.c < c1.o && c1.c <= c2.o && c1.o >= c2.c) {
    patterns.push({ name: 'Bearish Engulfing', bias: 'bear' });
  }
  if (c3.c < c3.o && Math.abs(c2.c - c2.o) < b2 * 1.1 && c1.c > c1.o && c1.c > (c3.o + c3.c) / 2 && b1 > r1 * 0.45) {
    patterns.push({ name: 'Morning Star Reversal', bias: 'bull' });
  }
  if (c3.c > c3.o && c2.c > c2.o && c1.c > c1.o && c1.c > c2.c && c2.c > c3.c) {
    patterns.push({ name: 'Three White Soldiers', bias: 'bull' });
  }
  if (c3.c < c3.o && c2.c < c2.o && c1.c < c1.o && c1.c < c2.c && c2.c < c3.c) {
    patterns.push({ name: 'Three Black Crows', bias: 'bear' });
  }
  return patterns;
}

function detectSupportResistance(candles) {
  const recent = candles.slice(-80);
  const highs = [];
  const lows = [];
  for (let i = 2; i < recent.length - 2; i++) {
    const cur = recent[i];
    if (cur.h >= recent[i - 1].h && cur.h >= recent[i - 2].h && cur.h >= recent[i + 1].h && cur.h >= recent[i + 2].h) {
      highs.push(cur.h);
    }
    if (cur.l <= recent[i - 1].l && cur.l <= recent[i - 2].l && cur.l <= recent[i + 1].l && cur.l <= recent[i + 2].l) {
      lows.push(cur.l);
    }
  }
  const price = candles[candles.length - 1]?.c || 0;
  const above = highs.filter((x) => x > price * 1.001).sort((a, b) => a - b);
  const below = lows.filter((x) => x < price * 0.999).sort((a, b) => b - a);
  const nearestRes = above[0] || Math.max(...recent.map((c) => c.h));
  const nearestSup = below[0] || Math.min(...recent.map((c) => c.l));
  return { nearestRes, nearestSup, swingHighs: highs.slice(-4), swingLows: lows.slice(-4) };
}

function analyzeSmartMoney(candles, fmtFn) {
  const n = 2;
  const events = [];
  let trend = 0;
  let lastHi = null;
  let lastLo = null;
  let usedHiIdx = -1;
  let usedLoIdx = -1;

  for (let i = n * 2; i < candles.length; i++) {
    const p = i - n;
    let isHi = true, isLo = true;
    for (let k = p - n; k <= p + n; k++) {
      if (candles[k].h > candles[p].h) isHi = false;
      if (candles[k].l < candles[p].l) isLo = false;
    }
    if (isHi) lastHi = { idx: p, price: candles[p].h };
    if (isLo) lastLo = { idx: p, price: candles[p].l };
    const c = candles[i].c;
    if (lastHi && c > lastHi.price && usedHiIdx !== lastHi.idx) {
      events.push({ i, type: trend < 0 ? 'CHoCH' : 'BOS', dir: 'bull', level: fmtFn(lastHi.price) });
      trend = 1;
      usedHiIdx = lastHi.idx;
    } else if (lastLo && c < lastLo.price && usedLoIdx !== lastLo.idx) {
      events.push({ i, type: trend > 0 ? 'CHoCH' : 'BOS', dir: 'bear', level: fmtFn(lastLo.price) });
      trend = -1;
      usedLoIdx = lastLo.idx;
    }
  }

  // Active unbroken Order Blocks (last opposite candle before BOS/CHoCH)
  const orderBlocks = [];
  events.slice(-8).forEach((ev) => {
    const isBull = ev.dir === 'bull';
    for (let m = ev.i - 1; m >= Math.max(0, ev.i - 14); m--) {
      if (isBull ? candles[m].c < candles[m].o : candles[m].c > candles[m].o) {
        const lo = candles[m].l, hi = candles[m].h;
        let broken = false;
        for (let f = ev.i + 1; f < candles.length; f++) {
          if (isBull ? candles[f].c < lo : candles[f].c > hi) { broken = true; break; }
        }
        if (!broken) orderBlocks.push({ dir: isBull ? 'bull' : 'bear', lo: fmtFn(lo), hi: fmtFn(hi), label: `${ev.type} OB` });
        break;
      }
    }
  });

  // Untouched / Unfilled 3-candle FVG
  const fvgs = [];
  for (let i = Math.max(2, candles.length - 36); i < candles.length; i++) {
    const a = candles[i - 2], c = candles[i];
    if (c.l > a.h) {
      const filled = candles.slice(i + 1).some((x) => x.l <= a.h);
      if (!filled) fvgs.push({ type: 'Bullish FVG', dir: 'bull', low: fmtFn(a.h), high: fmtFn(c.l), idx: i - 1 });
    } else if (c.h < a.l) {
      const filled = candles.slice(i + 1).some((x) => x.h >= a.l);
      if (!filled) fvgs.push({ type: 'Bearish FVG', dir: 'bear', low: fmtFn(c.h), high: fmtFn(a.l), idx: i - 1 });
    }
  }

  // Liquidity Sweep in last 6 bars vs preceding 24 bars
  const prevSlice = candles.slice(-30, -6);
  const recentBars = candles.slice(-6);
  let sweep = null;
  if (prevSlice.length >= 6) {
    const prevHi = Math.max(...prevSlice.map((x) => x.h));
    const prevLo = Math.min(...prevSlice.map((x) => x.l));
    const recHi = Math.max(...recentBars.map((x) => x.h));
    const recLo = Math.min(...recentBars.map((x) => x.l));
    const curClose = candles[candles.length - 1].c;
    if (recHi > prevHi && curClose < prevHi) sweep = { dir: 'bear', label: `Bearish Liquidity Sweep (> ${fmtFn(prevHi)})` };
    else if (recLo < prevLo && curClose > prevLo) sweep = { dir: 'bull', label: `Bullish Liquidity Sweep (< ${fmtFn(prevLo)})` };
  }

  return {
    bias: trend > 0 ? 'BULLISH' : trend < 0 ? 'BEARISH' : 'NEUTRAL',
    lastEvent: events.length ? events[events.length - 1] : null,
    orderBlocks: orderBlocks.slice(-3),
    fvgs: fvgs.slice(-3),
    sweep,
  };
}

function fmtPrice(v) {
  const n = Number(v || 0);
  if (n >= 1000) return Number(n.toFixed(2));
  if (n >= 1) return Number(n.toFixed(3));
  return Number(n.toFixed(5));
}

function analyzeCandlesConfluence(candles, symbol = 'BTCUSDT', interval = '15m') {
  if (!Array.isArray(candles) || candles.length < 30) {
    throw new Error('At least 30 candles are required for multi-indicator confluence.');
  }
  const closes = candles.map((c) => Number(c.c));
  const last = candles[candles.length - 1];
  const price = last.c;

  const ema9 = emaSeries(closes, 9);
  const ema21 = emaSeries(closes, 21);
  const ema50 = emaSeries(closes, 50);
  const rsi = rsiSeries(closes, 14);
  const macd = macdCalc(closes);
  const bb = bollingerCalc(closes, 20, 2);
  const atr = atrLast(candles, 14);
  const patterns = detectPatterns(candles);
  const sr = detectSupportResistance(candles);
  const smc = analyzeSmartMoney(candles, fmtPrice);
  const fvgs = smc.fvgs;

  const e9 = ema9[ema9.length - 1];
  const e21 = ema21[ema21.length - 1];
  const e50 = ema50[ema50.length - 1];
  const rsiNow = rsi[rsi.length - 1];
  const histNow = macd.hist[macd.hist.length - 1];
  const histPrev = macd.hist[macd.hist.length - 2] || 0;
  const bbUp = bb.upper[bb.upper.length - 1];
  const bbLo = bb.lower[bb.lower.length - 1];

  let score = 50; // > 50 Bullish, < 50 Bearish
  const reasonsHi = [];
  const reasonsEn = [];

  // 1. EMA Trend Alignment
  if (price > e9 && e9 > e21 && e21 > e50) {
    score += 18;
    reasonsHi.push('EMA 9 > 21 > 50 Golden Uptrend active hai — buyers control mein hain.');
    reasonsEn.push('Bullish EMA 9/21/50 stack aligned upward.');
  } else if (price < e9 && e9 < e21 && e21 < e50) {
    score -= 18;
    reasonsHi.push('EMA 9 < 21 < 50 Bearish Downtrend active hai — sellers control mein hain.');
    reasonsEn.push('Bearish EMA 9/21/50 stack aligned downward.');
  } else if (price > e21) {
    score += 8;
    reasonsHi.push('Price EMA 21 ke upar hold kar raha hai.');
  } else {
    score -= 8;
    reasonsHi.push('Price EMA 21 ke neeche trade kar raha hai.');
  }

  // 2. RSI Momentum
  if (rsiNow < 32) {
    score += 12;
    reasonsHi.push(`RSI Oversold (${rsiNow.toFixed(1)}) zone mein hai — bounce ki sambhavna hai.`);
  } else if (rsiNow > 70) {
    score -= 12;
    reasonsHi.push(`RSI Overbought (${rsiNow.toFixed(1)}) zone mein hai — profit booking aa sakti hai.`);
  } else if (rsiNow > 52) {
    score += 6;
    reasonsHi.push(`RSI healthy bullish momentum (${rsiNow.toFixed(1)}) dikha raha hai.`);
  } else if (rsiNow < 48) {
    score -= 6;
    reasonsHi.push(`RSI weak momentum (${rsiNow.toFixed(1)}) dikha raha hai.`);
  }

  // 3. MACD Histogram
  if (histNow > 0 && histNow > histPrev) {
    score += 10;
    reasonsHi.push('MACD Histogram green aur rising hai (momentum badh raha hai).');
  } else if (histNow < 0 && histNow < histPrev) {
    score -= 10;
    reasonsHi.push('MACD Histogram red aur falling hai (downside pressure badh raha hai).');
  }

  // 4. Candlestick & SMC Weight
  patterns.forEach((p) => {
    if (p.bias === 'bull') {
      score += 9;
      reasonsHi.push(`Candlestick Pattern "${p.name}" bana hai (bullish signal).`);
    } else if (p.bias === 'bear') {
      score -= 9;
      reasonsHi.push(`Candlestick Pattern "${p.name}" bana hai (bearish signal).`);
    }
  });

  // 5. Volume Surge & VWAP Session Bias
  const recentVols = candles.slice(-21, -1).map((c) => Number(c.v || 0));
  const avgVol = recentVols.reduce((a, b) => a + b, 0) / Math.max(1, recentVols.length);
  const lastVol = Number(last.v || 0);
  const volRatio = avgVol > 0 ? Number((lastVol / avgVol).toFixed(2)) : 1.0;
  if (volRatio >= 1.3) {
    if (last.c > last.o) {
      score += 5;
      reasonsHi.push(`High Volume (${volRatio}x avg) ke saath Green buying push dikha.`);
    } else if (last.c < last.o) {
      score -= 5;
      reasonsHi.push(`High Volume (${volRatio}x avg) ke saath Red selling pressure dikha.`);
    }
  }
  const vSlice = candles.slice(-40);
  let pv = 0, vv = 0;
  vSlice.forEach((c) => { const tp = (c.h + c.l + c.c) / 3; const v = Number(c.v || 1); pv += tp * v; vv += v; });
  const vwap = vv > 0 ? pv / vv : price;
  score += price >= vwap ? 4 : -4;

  // 6. Smart Money (BOS/CHoCH, Order Block, Sweep)
  if (smc.lastEvent) {
    if (smc.lastEvent.dir === 'bull') {
      score += 7;
      reasonsHi.push(`Smart Money ${smc.lastEvent.type} Bullish breakout (${smc.lastEvent.level}) confirm hua.`);
    } else {
      score -= 7;
      reasonsHi.push(`Smart Money ${smc.lastEvent.type} Bearish break (${smc.lastEvent.level}) bana hai.`);
    }
  }
  if (smc.sweep) {
    score += smc.sweep.dir === 'bull' ? 8 : -8;
    reasonsHi.push(`${smc.sweep.label} — smart money trap/reversal sign.`);
  }
  const nearOb = smc.orderBlocks.find((ob) => price >= ob.lo - atr * 0.6 && price <= ob.hi + atr * 0.6);
  if (nearOb) {
    score += nearOb.dir === 'bull' ? 6 : -6;
    reasonsHi.push(`Price active ${nearOb.dir === 'bull' ? 'Demand' : 'Supply'} Order Block (${nearOb.lo}-${nearOb.hi}) ke andar hai.`);
  }

  // 7. Proximity to Support / Resistance
  if (Math.abs(price - sr.nearestSup) <= atr * 1.1) {
    score += 6;
    reasonsHi.push(`Price major Support (${fmtPrice(sr.nearestSup)}) ke bilkul paas hai.`);
  }
  if (Math.abs(sr.nearestRes - price) <= atr * 1.1) {
    score -= 6;
    reasonsHi.push(`Price major Resistance (${fmtPrice(sr.nearestRes)}) se takra raha hai.`);
  }

  score = Math.max(5, Math.min(96, Math.round(score)));
  const isBull = score >= 60;
  const isBear = score <= 40;
  const signal =
    score >= 74 ? 'STRONG BUY' : isBull ? 'BUY' : score <= 26 ? 'STRONG SELL' : isBear ? 'SELL' : 'WAIT (NO TRADE)';
  const setupGrade =
    score >= 74 || score <= 26 ? 'STRONG SETUP' : isBull || isBear ? 'GOOD SETUP' : 'CHOPPY • LOW RISK ONLY';
  const confidence = isBull ? score : isBear ? 100 - score : Math.max(40, 100 - Math.abs(score - 50) * 2);
  const upChance = score === 50 ? (rsiNow >= 50 || last.c >= last.o ? 52 : 48) : score;
  const downChance = 100 - upChance;
  const directionBias = upChance >= 50 ? 'UP' : 'DOWN';
  const directCall = directionBias === 'UP' ? 'BUY / UPAR ↗' : 'SELL / NEECHE ↘';

  let sl, tp1, tp2;
  if (isBear) {
    sl = Math.max(price + atr * 1.6, Math.min(sr.nearestRes + atr * 0.4, price + atr * 2.8));
    const risk = Math.max(atr * 0.8, sl - price);
    tp1 = price - risk * 1.5;
    tp2 = price - risk * 2.5;
  } else {
    sl = Math.min(price - atr * 1.6, Math.max(sr.nearestSup - atr * 0.4, price - atr * 2.8));
    const risk = Math.max(atr * 0.8, price - sl);
    tp1 = price + risk * 1.5;
    tp2 = price + risk * 2.5;
  }

  const targetDir = directionBias === 'UP' ? 'bull' : 'bear';
  const riskPct = Number(((Math.abs(price - sl) / Math.max(1e-9, price)) * 100).toFixed(2));
  const reward1Pct = Number(((Math.abs(tp1 - price) / Math.max(1e-9, price)) * 100).toFixed(2));
  const reward2Pct = Number(((Math.abs(tp2 - price) / Math.max(1e-9, price)) * 100).toFixed(2));
  const rrNum = riskPct > 0 ? Number((reward2Pct / riskPct).toFixed(2)) : 2.5;

  // Simulated Historical Criteria Backtest on loaded candles (honest past-candle hit check)
  let btWins = 0, btTotal = 0;
  for (let i = 28; i < candles.length - 10; i += 4) {
    const bullBias = ema9[i] > ema21[i] && rsi[i] < 72;
    const bearBias = ema9[i] < ema21[i] && rsi[i] > 28;
    const matchDir = targetDir === 'bull' ? bullBias : bearBias;
    if (!matchDir) continue;
    btTotal += 1;
    const eP = candles[i].c;
    const stepAtr = Math.max(eP * 0.004, atr);
    const tSl = targetDir === 'bull' ? eP - stepAtr * 1.5 : eP + stepAtr * 1.5;
    const tTp = targetDir === 'bull' ? eP + stepAtr * 2.0 : eP - stepAtr * 2.0;
    for (let j = i + 1; j <= i + 10; j++) {
      if (targetDir === 'bull') {
        if (candles[j].l <= tSl) break;
        if (candles[j].h >= tTp) { btWins += 1; break; }
      } else {
        if (candles[j].h >= tSl) break;
        if (candles[j].l <= tTp) { btWins += 1; break; }
      }
    }
  }
  const btWinRate = btTotal > 0 ? Math.round((btWins / btTotal) * 100) : 50;

  const criteriaBreakdown = [
    { name: 'EMA 9/21 Trend', passed: targetDir === 'bull' ? e9 >= e21 : e9 <= e21 },
    { name: 'EMA 50 / VWAP', passed: targetDir === 'bull' ? (price >= e50 || price >= vwap) : (price <= e50 || price <= vwap) },
    { name: 'RSI Momentum', passed: targetDir === 'bull' ? (rsiNow >= 45 && rsiNow <= 70) || rsiNow < 32 : (rsiNow <= 55 && rsiNow >= 30) || rsiNow > 70 },
    { name: 'MACD Histogram', passed: targetDir === 'bull' ? histNow >= histPrev : histNow <= histPrev },
    { name: 'SMC BOS/CHoCH', passed: smc.lastEvent ? smc.lastEvent.dir === targetDir : false },
    { name: 'OB / FVG Support', passed: nearOb ? nearOb.dir === targetDir : fvgs.some((f) => f.dir === targetDir) },
    { name: 'Volume / Candle', passed: volRatio >= 0.85 || patterns.some((p) => p.bias === targetDir) },
    { name: 'R:R >= 1:2.0', passed: rrNum >= 2.0 },
  ];
  const criteriaPassed = criteriaBreakdown.filter((c) => c.passed).length;

  // Projected 5 future ghost candles (illustrative trajectory toward target / support)
  const futureProjection = [];
  const biasStrength = (upChance - 50) / 50;
  const slopeStep = biasStrength * atr * 0.45 + (e9 - (ema9[ema9.length - 4] || e9)) * 0.15;
  let projP = price;
  for (let k = 1; k <= 5; k++) {
    const wave = Math.sin(k * 1.4) * atr * 0.18;
    const o = projP;
    const c = Math.max(sl * 0.995, Math.min(tp2 * 1.005, o + slopeStep + wave));
    const h = Math.max(o, c) + atr * 0.28;
    const l = Math.min(o, c) - atr * 0.28;
    futureProjection.push({ step: k, o: fmtPrice(o), h: fmtPrice(h), l: fmtPrice(l), c: fmtPrice(c) });
    projP = c;
  }

  return {
    symbol,
    interval,
    price: fmtPrice(price),
    signal,
    setupGrade,
    directCall,
    directionBias,
    upChance,
    downChance,
    direction: isBull ? 'LONG' : isBear ? 'SHORT' : 'NEUTRAL',
    confidence,
    rawScore: score,
    metrics: {
      ema9: fmtPrice(e9),
      ema21: fmtPrice(e21),
      ema50: fmtPrice(e50),
      vwap: fmtPrice(vwap),
      volRatio,
      rsi14: Number(rsiNow.toFixed(1)),
      macdHist: Number(histNow.toFixed(4)),
      atr14: fmtPrice(atr),
      bbUpper: fmtPrice(bbUp),
      bbLower: fmtPrice(bbLo),
      support: fmtPrice(sr.nearestSup),
      resistance: fmtPrice(sr.nearestRes),
    },
    patterns,
    fvgs,
    smc,
    criteriaBreakdown,
    criteriaPassed,
    criteriaTotal: criteriaBreakdown.length,
    measuredSetup: { riskPct, reward1Pct, reward2Pct, rrRatio: rrNum },
    backtest: { wins: btWins, total: btTotal, winRate: btWinRate },
    futureProjection,
    series: { ema9, ema21, ema50, bbUpper: bb.upper, bbLower: bb.lower, rsi },
    tradeSetup: {
      entry: fmtPrice(price),
      stopLoss: fmtPrice(sl),
      takeProfit1: fmtPrice(tp1),
      takeProfit2: fmtPrice(tp2),
      riskReward: `1 : ${rrNum}`,
    },
    reasonsHi,
    reasonsEn,
    beginnerAdvice:
      signal === 'WAIT (NO TRADE)'
        ? 'Abhi market clear nahi hai (Sideways/Choppy). Beginner rule: Zabardasti trade na lein, breakout ya Support/Resistance confirmation ka wait karein.'
        : `Candle close confirm hone dein. Stop-Loss (${fmtPrice(sl)}) bina bhule lagayein aur total capital ka sirf 1%-2% hi risk karein.`,
  };
}

function generatePracticeCandles(symbol = 'NIFTY50', interval = '15m', count = 120) {
  const baseMap = {
    NIFTY50: 24350,
    BANKNIFTY: 52400,
    XAUUSD: 2650,
    EURUSD: 1.084,
    BTCUSDT: 94200,
    ETHUSDT: 3480,
    SOLUSDT: 218,
    BNBUSDT: 615,
    XRPUSDT: 0.79,
    DOGEUSDT: 0.048,
    ADAUSDT: 0.13,
    AVAXUSDT: 5.6,
  };
  let price = baseMap[symbol] || 1000;
  const vol = price * 0.0028;
  const stepSecMap = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
  const stepMs = (stepSecMap[interval] || 900) * 1000;
  const now = Date.now();
  let seed = (symbol.charCodeAt(0) * 97 + interval.charCodeAt(0) * 31) % 997;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const out = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 14) * vol * 0.55;
    const delta = (rand() - 0.47) * vol + wave;
    const o = price;
    const c = Math.max(price * 0.5, o + delta);
    const wickU = rand() * vol * 0.65;
    const wickL = rand() * vol * 0.65;
    const h = Math.max(o, c) + wickU;
    const l = Math.min(o, c) - wickL;
    price = c;
    out.push({
      t: now - (count - i) * stepMs,
      o: fmtPrice(o),
      h: fmtPrice(h),
      l: fmtPrice(l),
      c: fmtPrice(c),
      v: Math.round(120 + rand() * 880),
    });
  }
  return out;
}

module.exports = {
  analyzeCandlesConfluence,
  generatePracticeCandles,
};
