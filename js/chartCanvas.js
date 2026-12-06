export function renderCandlestickChart(canvas, candles, analysis, openTrades = []) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = '#080b10';
  ctx.fillRect(0, 0, w, h);

  const visible = candles.slice(-64);
  if (!visible.length) return;
  const offset = candles.length - visible.length;

  let lo = Math.min(...visible.map((c) => c.l));
  let hi = Math.max(...visible.map((c) => c.h));
  if (analysis?.tradeSetup && analysis.direction !== 'NEUTRAL') {
    lo = Math.min(lo, analysis.tradeSetup.stopLoss, analysis.tradeSetup.takeProfit1);
    hi = Math.max(hi, analysis.tradeSetup.stopLoss, analysis.tradeSetup.takeProfit1);
  }
  (openTrades || []).forEach((tr) => {
    lo = Math.min(lo, Number(tr.entry), Number(tr.stopLoss || tr.entry));
    hi = Math.max(hi, Number(tr.entry), Number(tr.takeProfit || tr.entry));
  });
  const pad = Math.max(1e-9, (hi - lo) * 0.12);
  lo -= pad;
  hi += pad;

  const rightAxisW = 68;
  const plotW = w - rightAxisW;
  const plotH = h - 22;
  const toY = (p) => 10 + ((hi - p) / Math.max(1e-9, hi - lo)) * (plotH - 12);

  // Subtle horizontal grid
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  ctx.font = '11px monospace';
  ctx.fillStyle = '#737d8c';
  for (let i = 0; i <= 4; i++) {
    const p = lo + ((hi - lo) * i) / 4;
    const y = toY(p);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(plotW, y);
    ctx.stroke();
    ctx.fillText(p >= 100 ? p.toFixed(1) : p.toFixed(4), plotW + 6, y + 4);
  }

  // Smart Money Order Blocks (OB) & Untouched FVG Zones from Market Lab engine
  if (analysis?.smc) {
    (analysis.smc.orderBlocks || []).slice(-2).forEach((ob) => {
      const yTop = toY(ob.hi), yBot = toY(ob.lo);
      ctx.fillStyle = ob.dir === 'bull' ? 'rgba(14, 203, 129, 0.16)' : 'rgba(246, 70, 93, 0.16)';
      ctx.fillRect(plotW * 0.25, Math.min(yTop, yBot), plotW * 0.75, Math.max(5, Math.abs(yBot - yTop)));
      ctx.fillStyle = ob.dir === 'bull' ? '#0ecb81' : '#f6465d';
      ctx.font = 'bold 9px sans-serif';
      ctx.fillText(ob.dir === 'bull' ? 'OB+ DEMAND' : 'OB- SUPPLY', plotW * 0.26, Math.min(yTop, yBot) + 9);
    });
    (analysis.smc.fvgs || []).slice(-1).forEach((fvg) => {
      const yTop = toY(fvg.high), yBot = toY(fvg.low);
      ctx.fillStyle = 'rgba(0, 229, 255, 0.12)';
      ctx.fillRect(plotW * 0.45, Math.min(yTop, yBot), plotW * 0.55, Math.max(4, Math.abs(yBot - yTop)));
      ctx.fillStyle = '#00e5ff';
      ctx.font = 'bold 9px sans-serif';
      ctx.fillText('FVG', plotW * 0.46, Math.min(yTop, yBot) + 9);
    });
  }

  // Trade Setup TP/SL Shaded Position Zone
  if (analysis?.tradeSetup && analysis.direction !== 'NEUTRAL') {
    const yE = toY(analysis.tradeSetup.entry);
    const ySL = toY(analysis.tradeSetup.stopLoss);
    const yTP = toY(analysis.tradeSetup.takeProfit1);
    ctx.fillStyle = 'rgba(14, 203, 129, 0.10)';
    ctx.fillRect(plotW * 0.65, Math.min(yE, yTP), plotW * 0.35, Math.abs(yTP - yE));
    ctx.fillStyle = 'rgba(246, 70, 93, 0.10)';
    ctx.fillRect(plotW * 0.65, Math.min(yE, ySL), plotW * 0.35, Math.abs(ySL - yE));
  }

  // Support & Resistance Lines
  if (analysis?.metrics) {
    drawHLine(ctx, plotW, toY(analysis.metrics.support), '#0ecb81', 'SUP');
    drawHLine(ctx, plotW, toY(analysis.metrics.resistance), '#f6465d', 'RES');
  }

  // Candlesticks
  const step = plotW / visible.length;
  const bw = Math.max(3, step * 0.62);
  visible.forEach((c, idx) => {
    const cx = idx * step + step * 0.5;
    const bull = c.c >= c.o;
    const col = bull ? '#0ecb81' : '#f6465d';
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 1.4;

    ctx.beginPath();
    ctx.moveTo(cx, toY(c.h));
    ctx.lineTo(cx, toY(c.l));
    ctx.stroke();

    const yO = toY(c.o);
    const yC = toY(c.c);
    ctx.fillRect(cx - bw / 2, Math.min(yO, yC), bw, Math.max(2, Math.abs(yC - yO)));
  });

  // EMA 9 & 21 Curves + Auto Trendlines + Open Trade Markers
  if (analysis?.series?.ema9) {
    drawCurve(ctx, analysis.series.ema9.slice(offset), step, toY, '#00e5ff');
    drawCurve(ctx, analysis.series.ema21.slice(offset), step, toY, '#f0b90b');
  }
  drawAutoTrendlines(ctx, visible, step, toY);
  (openTrades || []).forEach((tr) => {
    const col = tr.direction === 'SHORT' ? '#f6465d' : '#00e676';
    drawHLine(ctx, plotW, toY(Number(tr.entry)), col, `MY ${tr.direction} $${tr.sizeUsd}`);
  });
  const lastC = visible[visible.length - 1];
  if (lastC) {
    const ly = toY(lastC.c);
    ctx.fillStyle = lastC.c >= lastC.o ? '#0ecb81' : '#f6465d';
    ctx.fillRect(plotW + 2, ly - 8, rightAxisW - 4, 16);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 10px monospace';
    ctx.fillText(lastC.c >= 100 ? lastC.c.toFixed(1) : lastC.c.toFixed(3), plotW + 5, ly + 4);
  }
}

function drawAutoTrendlines(ctx, candles, step, toY) {
  if (candles.length < 18) return;
  const hiPts = [], loPts = [];
  for (let i = 2; i < candles.length - 2; i++) {
    if (candles[i].h >= candles[i - 1].h && candles[i].h >= candles[i + 1].h) hiPts.push({ i, v: candles[i].h });
    if (candles[i].l <= candles[i - 1].l && candles[i].l <= candles[i + 1].l) loPts.push({ i, v: candles[i].l });
  }
  const drawSpan = (pts, color) => {
    if (pts.length < 2) return;
    const a = pts[0], b = pts[pts.length - 1];
    if (b.i === a.i) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(a.i * step + step * 0.5, toY(a.v));
    ctx.lineTo(b.i * step + step * 0.5, toY(b.v));
    ctx.stroke();
    ctx.restore();
  };
  drawSpan(hiPts.slice(-3), 'rgba(246, 70, 93, 0.55)');
  drawSpan(loPts.slice(-3), 'rgba(14, 203, 129, 0.55)');
}

function drawHLine(ctx, w, y, color, label) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(w, y);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = 'bold 10px sans-serif';
  ctx.fillText(label, 6, y - 4);
  ctx.restore();
}

function drawCurve(ctx, arr, step, toY, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  arr.forEach((v, i) => {
    const x = i * step + step * 0.5;
    const y = toY(v);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();
}

export function renderVisionOverlay(canvas, img, overlay) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#080b10';
  ctx.fillRect(0, 0, w, h);

  if (img) {
    const sc = Math.min(w / img.width, h / img.height);
    const dw = img.width * sc;
    const dh = img.height * sc;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
  if (!overlay) return;

  const lines = [
    { key: 'resY', color: '#f6465d', label: 'RES' },
    { key: 'supY', color: '#0ecb81', label: 'SUP' },
    { key: 'tpY', color: '#0ecb81', label: 'TARGET TP' },
    { key: 'entryY', color: '#2962ff', label: 'ENTRY' },
    { key: 'slY', color: '#f6465d', label: 'STOP LOSS' },
  ];

  const yMap = {};
  lines.forEach((ln) => {
    const r = Number(overlay[ln.key]);
    if (Number.isFinite(r)) yMap[ln.key] = Math.max(18, Math.min(h - 18, r * h));
  });
  if (yMap.entryY && yMap.tpY) {
    ctx.fillStyle = 'rgba(14, 203, 129, 0.14)';
    ctx.fillRect(14, Math.min(yMap.entryY, yMap.tpY), w - 28, Math.abs(yMap.tpY - yMap.entryY));
  }
  if (yMap.entryY && yMap.slY) {
    ctx.fillStyle = 'rgba(246, 70, 93, 0.14)';
    ctx.fillRect(14, Math.min(yMap.entryY, yMap.slY), w - 28, Math.abs(yMap.slY - yMap.entryY));
  }

  lines.forEach((ln) => {
    const y = yMap[ln.key];
    if (y === undefined) return;
    ctx.save();
    ctx.strokeStyle = ln.color;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(12, y);
    ctx.lineTo(w - 12, y);
    ctx.stroke();
    const bw = 78;
    ctx.fillStyle = ln.color;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(w - bw - 14, y - 9, bw, 18, 5) : ctx.rect(w - bw - 14, y - 9, bw, 18);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(ln.label, w - bw / 2 - 14, y + 3);
    ctx.restore();
  });
}
