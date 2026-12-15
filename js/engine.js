export function emaSeries(values, period) {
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

export function rsiSeries(closes, period = 14) {
  const out = new Array(closes.length).fill(50);
  if (closes.length <= period) return out;
  let ag = 0, al = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) ag += d; else al -= d;
  }
  ag /= period; al /= period;
  out[period] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  return out;
}

function fmtPrice(v) {
  const n = Number(v || 0);
  if (n >= 1000) return Number(n.toFixed(2));
  if (n >= 1) return Number(n.toFixed(3));
  return Number(n.toFixed(5));
}

export function analyzeCandlesClient(candles, symbol = 'BTCUSDT', interval = '15m') {
  const closes = candles.map((c) => Number(c.c));
  const price = closes[closes.length - 1];
  const ema9 = emaSeries(closes, 9);
  const ema21 = emaSeries(closes, 21);
  const ema50 = emaSeries(closes, 50);
  const rsi = rsiSeries(closes, 14);
  const e12 = emaSeries(closes, 12);
  const e26 = emaSeries(closes, 26);
  const macdLine = closes.map((_, i) => e12[i] - e26[i]);
  const sigLine = emaSeries(macdLine, 9);
  const hist = macdLine.map((v, i) => v - sigLine[i]);

  let trSum = 0;
  for (let i = Math.max(1, candles.length - 14); i < candles.length; i++) {
    const c = candles[i], pc = candles[i - 1].c;
    trSum += Math.max(c.h - c.l, Math.abs(c.h - pc), Math.abs(c.l - pc));
  }
  const atr = trSum / 14;

  const recent = candles.slice(-70);
  const highs = [], lows = [];
  for (let i = 2; i < recent.length - 2; i++) {
    const cur = recent[i];
    if (cur.h >= recent[i - 1].h && cur.h >= recent[i + 1].h) highs.push(cur.h);
    if (cur.l <= recent[i - 1].l && cur.l <= recent[i + 1].l) lows.push(cur.l);
  }
  const nearestRes = highs.filter((x) => x > price * 1.001).sort((a, b) => a - b)[0] || Math.max(...recent.map((c) => c.h));
  const nearestSup = lows.filter((x) => x < price * 0.999).sort((a, b) => b - a)[0] || Math.min(...recent.map((c) => c.l));

  const patterns = [];
  const c1 = candles[candles.length - 1], c2 = candles[candles.length - 2];
  const last = c1;
  const b1 = Math.abs(c1.c - c1.o), r1 = Math.max(1e-9, c1.h - c1.l);
  if (b1 / r1 < 0.14) patterns.push({ name: 'Doji Indecision', bias: 'neutral' });
  if ((Math.min(c1.o, c1.c) - c1.l) > b1 * 2 && c1.c >= c1.o) patterns.push({ name: 'Bullish Hammer', bias: 'bull' });
  if ((c1.h - Math.max(c1.o, c1.c)) > b1 * 2 && c1.c <= c1.o) patterns.push({ name: 'Shooting Star', bias: 'bear' });
  if (c2.c < c2.o && c1.c > c1.o && c1.c >= c2.o) patterns.push({ name: 'Bullish Engulfing', bias: 'bull' });
  if (c2.c > c2.o && c1.c < c1.o && c1.c <= c2.o) patterns.push({ name: 'Bearish Engulfing', bias: 'bear' });

  const e9 = ema9[ema9.length - 1], e21 = ema21[ema21.length - 1], e50 = ema50[ema50.length - 1];
  const rsiNow = rsi[rsi.length - 1];
  const histNow = hist[hist.length - 1], histPrev = hist[hist.length - 2] || 0;

  let score = 50;
  const reasonsHi = [];
  if (price > e9 && e9 > e21 && e21 > e50) { score += 18; reasonsHi.push('EMA 9 > 21 > 50 Golden Uptrend active hai.'); }
  else if (price < e9 && e9 < e21 && e21 < e50) { score -= 18; reasonsHi.push('EMA 9 < 21 < 50 Downtrend pressure hai.'); }
  else if (price > e21) { score += 8; reasonsHi.push('Price EMA 21 ke upar hold kar raha hai.'); }
  else { score -= 8; reasonsHi.push('Price EMA 21 ke neeche trade kar raha hai.'); }

  if (rsiNow < 32) { score += 12; reasonsHi.push(`RSI Oversold (${rsiNow.toFixed(1)}) bounce zone.`); }
  else if (rsiNow > 70) { score -= 12; reasonsHi.push(`RSI Overbought (${rsiNow.toFixed(1)}) pullback risk.`); }
  else if (rsiNow > 52) { score += 6; reasonsHi.push(`RSI bullish momentum (${rsiNow.toFixed(1)}).`); }
  else if (rsiNow < 48) { score -= 6; reasonsHi.push(`RSI bearish weakness (${rsiNow.toFixed(1)}).`); }

  if (histNow > 0 && histNow > histPrev) { score += 10; reasonsHi.push('MACD Histogram bullish bar bana raha hai.'); }
  else if (histNow < 0 && histNow < histPrev) { score -= 10; reasonsHi.push('MACD Histogram bearish bar bana raha hai.'); }

  patterns.forEach((p) => {
    if (p.bias === 'bull') { score += 9; reasonsHi.push(`Pattern "${p.name}" bullish signal de raha hai.`); }
    else if (p.bias === 'bear') { score -= 9; reasonsHi.push(`Pattern "${p.name}" bearish signal de raha hai.`); }
  });

  const lastVol = Number(last.v || 0);
  const avgVol = candles.slice(-21, -1).reduce((a, c) => a + Number(c.v || 0), 0) / 20;
  const volRatio = avgVol > 0 ? Number((lastVol / avgVol).toFixed(2)) : 1.0;
  if (volRatio >= 1.3) score += last.c >= last.o ? 5 : -5;

  // Smart Money Concepts (BOS/CHoCH + Order Blocks + Untouched FVG + Liquidity Sweep)
  const smEvents = [];
  let smTrend = 0, lastHi = null, lastLo = null, usedHi = -1, usedLo = -1;
  for (let i = 4; i < candles.length; i++) {
    const p = i - 2;
    if (candles[p].h >= candles[p - 1].h && candles[p].h >= candles[p - 2].h && candles[p].h >= candles[p + 1].h && candles[p].h >= candles[p + 2].h) lastHi = { idx: p, price: candles[p].h };
    if (candles[p].l <= candles[p - 1].l && candles[p].l <= candles[p - 2].l && candles[p].l <= candles[p + 1].l && candles[p].l <= candles[p + 2].l) lastLo = { idx: p, price: candles[p].l };
    const c = candles[i].c;
    if (lastHi && c > lastHi.price && usedHi !== lastHi.idx) { smEvents.push({ i, type: smTrend < 0 ? 'CHoCH' : 'BOS', dir: 'bull', level: fmtPrice(lastHi.price) }); smTrend = 1; usedHi = lastHi.idx; }
    else if (lastLo && c < lastLo.price && usedLo !== lastLo.idx) { smEvents.push({ i, type: smTrend > 0 ? 'CHoCH' : 'BOS', dir: 'bear', level: fmtPrice(lastLo.price) }); smTrend = -1; usedLo = lastLo.idx; }
  }
  const orderBlocks = [];
  smEvents.slice(-8).forEach((ev) => {
    const isB = ev.dir === 'bull';
    for (let m = ev.i - 1; m >= Math.max(0, ev.i - 14); m--) {
      if (isB ? candles[m].c < candles[m].o : candles[m].c > candles[m].o) {
        const lo = candles[m].l, hi = candles[m].h;
        if (!candles.slice(ev.i + 1).some((x) => (isB ? x.c < lo : x.c > hi))) {
          orderBlocks.push({ dir: isB ? 'bull' : 'bear', lo: fmtPrice(lo), hi: fmtPrice(hi), label: `${ev.type} OB` });
        }
        break;
      }
    }
  });
  const fvgs = [];
  for (let i = Math.max(2, candles.length - 32); i < candles.length; i++) {
    const a = candles[i - 2], c = candles[i];
    if (c.l > a.h && !candles.slice(i + 1).some((x) => x.l <= a.h)) fvgs.push({ type: 'Bullish FVG', dir: 'bull', low: fmtPrice(a.h), high: fmtPrice(c.l) });
    else if (c.h < a.l && !candles.slice(i + 1).some((x) => x.h >= a.l)) fvgs.push({ type: 'Bearish FVG', dir: 'bear', low: fmtPrice(c.h), high: fmtPrice(a.l) });
  }
  const lastEvent = smEvents[smEvents.length - 1] || null;
  if (lastEvent) {
    score += lastEvent.dir === 'bull' ? 7 : -7;
    reasonsHi.push(`Smart Money ${lastEvent.type} (${lastEvent.dir === 'bull' ? 'Bullish' : 'Bearish'} @ ${lastEvent.level}) bana.`);
  }
  const smc = { bias: smTrend > 0 ? 'BULLISH' : smTrend < 0 ? 'BEARISH' : 'NEUTRAL', lastEvent, orderBlocks: orderBlocks.slice(-3), fvgs: fvgs.slice(-3) };

  score = Math.max(5, Math.min(96, Math.round(score)));
  const isBull = score >= 60, isBear = score <= 40;
  const signal = score >= 74 ? 'STRONG BUY' : isBull ? 'BUY' : score <= 26 ? 'STRONG SELL' : isBear ? 'SELL' : 'WAIT (NO TRADE)';
  const setupGrade = score >= 74 || score <= 26 ? 'STRONG SETUP' : isBull || isBear ? 'GOOD SETUP' : 'CHOPPY • LOW RISK ONLY';
  const confidence = isBull ? score : isBear ? 100 - score : Math.max(40, 100 - Math.abs(score - 50) * 2);
  const upChance = score === 50 ? (rsiNow >= 50 || last.c >= last.o ? 52 : 48) : score;
  const downChance = 100 - upChance;
  const directionBias = upChance >= 50 ? 'UP' : 'DOWN';
  const directCall = directionBias === 'UP' ? 'BUY / UPAR ↗' : 'SELL / NEECHE ↘';

  let sl, tp1, tp2;
  if (isBear) {
    sl = Math.max(price + atr * 1.6, Math.min(nearestRes + atr * 0.4, price + atr * 2.8));
    const r = Math.max(atr * 0.8, sl - price);
    tp1 = price - r * 1.5; tp2 = price - r * 2.5;
  } else {
    sl = Math.min(price - atr * 1.6, Math.max(nearestSup - atr * 0.4, price - atr * 2.8));
    const r = Math.max(atr * 0.8, price - sl);
    tp1 = price + r * 1.5; tp2 = price + r * 2.5;
  }

  const targetDir = directionBias === 'UP' ? 'bull' : 'bear';
  const riskPct = Number(((Math.abs(price - sl) / Math.max(1e-9, price)) * 100).toFixed(2));
  const reward1Pct = Number(((Math.abs(tp1 - price) / Math.max(1e-9, price)) * 100).toFixed(2));
  const reward2Pct = Number(((Math.abs(tp2 - price) / Math.max(1e-9, price)) * 100).toFixed(2));
  const rrNum = riskPct > 0 ? Number((reward2Pct / riskPct).toFixed(2)) : 2.5;

  let btWins = 0, btTotal = 0;
  for (let i = 28; i < candles.length - 10; i += 4) {
    const matchDir = targetDir === 'bull' ? (ema9[i] > ema21[i] && rsi[i] < 72) : (ema9[i] < ema21[i] && rsi[i] > 28);
    if (!matchDir) continue;
    btTotal += 1;
    const eP = candles[i].c, sAtr = Math.max(eP * 0.004, atr);
    const tSl = targetDir === 'bull' ? eP - sAtr * 1.5 : eP + sAtr * 1.5;
    const tTp = targetDir === 'bull' ? eP + sAtr * 2.0 : eP - sAtr * 2.0;
    for (let j = i + 1; j <= i + 10; j++) {
      if (targetDir === 'bull') { if (candles[j].l <= tSl) break; if (candles[j].h >= tTp) { btWins += 1; break; } }
      else { if (candles[j].h >= tSl) break; if (candles[j].l <= tTp) { btWins += 1; break; } }
    }
  }
  const btWinRate = btTotal > 0 ? Math.round((btWins / btTotal) * 100) : 50;

  const criteriaBreakdown = [
    { name: 'EMA 9/21 Trend', passed: targetDir === 'bull' ? e9 >= e21 : e9 <= e21 },
    { name: 'EMA 50 Bias', passed: targetDir === 'bull' ? price >= e50 : price <= e50 },
    { name: 'RSI Momentum', passed: targetDir === 'bull' ? (rsiNow >= 45 && rsiNow <= 70) || rsiNow < 32 : (rsiNow <= 55 && rsiNow >= 30) || rsiNow > 70 },
    { name: 'MACD Histogram', passed: targetDir === 'bull' ? histNow >= histPrev : histNow <= histPrev },
    { name: 'SMC BOS/CHoCH', passed: lastEvent ? lastEvent.dir === targetDir : false },
    { name: 'OB / FVG Zone', passed: orderBlocks.some((o) => o.dir === targetDir) || fvgs.some((f) => f.dir === targetDir) },
    { name: 'Volume / Candle', passed: volRatio >= 0.85 || patterns.some((p) => p.bias === targetDir) },
    { name: 'R:R >= 1:2.0', passed: rrNum >= 2.0 },
  ];
  const criteriaPassed = criteriaBreakdown.filter((c) => c.passed).length;

  const futureProjection = [];
  const slopeStep = ((upChance - 50) / 50) * atr * 0.45 + (e9 - (ema9[ema9.length - 4] || e9)) * 0.15;
  let projP = price;
  for (let k = 1; k <= 5; k++) {
    const o = projP;
    const c = Math.max(sl * 0.995, Math.min(tp2 * 1.005, o + slopeStep + Math.sin(k * 1.4) * atr * 0.18));
    futureProjection.push({ step: k, o: fmtPrice(o), h: fmtPrice(Math.max(o, c) + atr * 0.28), l: fmtPrice(Math.min(o, c) - atr * 0.28), c: fmtPrice(c) });
    projP = c;
  }

  return {
    symbol, interval, price: fmtPrice(price), signal, setupGrade,
    directCall, directionBias, upChance, downChance,
    direction: isBull ? 'LONG' : isBear ? 'SHORT' : 'NEUTRAL',
    confidence,
    metrics: { ema9: fmtPrice(e9), ema21: fmtPrice(e21), ema50: fmtPrice(e50), volRatio, rsi14: Number(rsiNow.toFixed(1)), macdHist: Number(histNow.toFixed(4)), atr14: fmtPrice(atr), support: fmtPrice(nearestSup), resistance: fmtPrice(nearestRes) },
    patterns,
    smc,
    criteriaBreakdown,
    criteriaPassed,
    criteriaTotal: criteriaBreakdown.length,
    measuredSetup: { riskPct, reward1Pct, reward2Pct, rrRatio: rrNum },
    backtest: { wins: btWins, total: btTotal, winRate: btWinRate },
    futureProjection,
    series: { ema9, ema21, ema50 },
    tradeSetup: { entry: fmtPrice(price), stopLoss: fmtPrice(sl), takeProfit1: fmtPrice(tp1), takeProfit2: fmtPrice(tp2), riskReward: `1 : ${rrNum}` },
    reasonsHi,
    beginnerAdvice: signal === 'WAIT (NO TRADE)' ? 'Market sideways hai. Confirmation candle ka wait karein, zabardasti trade na lein.' : `Stop-Loss (${fmtPrice(sl)}) zaroor lagayein aur total capital ka sirf 1%-2% risk lein.`,
  };
}

export function generatePracticeCandlesClient(symbol = 'NIFTY50', interval = '15m', count = 100) {
  const bases = { NIFTY50: 24350, BANKNIFTY: 52400, XAUUSD: 2650, BTCUSDT: 94200, ETHUSDT: 3480, SOLUSDT: 218, BNBUSDT: 615, XRPUSDT: 0.79, DOGEUSDT: 0.048, ADAUSDT: 0.13, AVAXUSDT: 5.6 };
  let p = bases[symbol] || 1000;
  const vol = p * 0.0028;
  const out = [];
  let seed = (symbol.charCodeAt(0) * 97 + interval.charCodeAt(0) * 31) % 997;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    const o = p, c = Math.max(p * 0.5, o + (rnd() - 0.47) * vol + Math.sin(i / 13) * vol * 0.5);
    const h = Math.max(o, c) + rnd() * vol * 0.6, l = Math.min(o, c) - rnd() * vol * 0.6;
    p = c;
    out.push({ t: now - (count - i) * 900000, o: fmtPrice(o), h: fmtPrice(h), l: fmtPrice(l), c: fmtPrice(c), v: Math.round(200 + rnd() * 600) });
  }
  return out;
}
