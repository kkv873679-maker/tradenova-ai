import { renderCandlestickChart, renderVisionOverlay } from './chartCanvas.js';
import {
  analyzeCandlesClient,
  analyzeChartScreenshot,
  askMentorQuestion,
  checkServerHealth,
  deltaApi,
  fetchMarketAndScan,
  generatePracticeCandlesClient,
  getLocalDeltaCreds,
  getLocalGeminiKey,
  journalAction,
  scanBestPerfectTrades,
} from './browserAi.js';
import { svgIcon } from './icons.js';

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'NIFTY50', 'BANKNIFTY', 'XAUUSD'];
const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'];

const state = {
  symbol: 'BTCUSDT',
  interval: '15m',
  candles: [],
  analysis: null,
  visionAnalysis: null,
  chatHistory: [],
  tvMode: false,
  autoRefresh: true,
  soundAlerts: true,
  lastAlertSig: '',
  pendingDeltaOrder: null,
  allTrades: [],
  balance: 1000000,
  aiProvider: 'auto',
  source: 'live-binance',
  uploadedBase64: '',
  uploadedImg: null,
  language: 'Hinglish',
};

function fmtPx(v) {
  const n = Number(v || 0);
  if (n >= 1000) return Number(n.toFixed(2));
  if (n >= 1) return Number(n.toFixed(3));
  return Number(n.toFixed(5));
}

function playChime(positive = true) {
  if (!state.soundAlerts) return;
  try {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    const c = new Ctor();
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(positive ? 660 : 280, c.currentTime);
    if (positive) osc.frequency.setValueAtTime(880, c.currentTime + 0.08);
    g.gain.setValueAtTime(0.06, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.22);
    osc.connect(g);
    g.connect(c.destination);
    osc.start();
    osc.stop(c.currentTime + 0.24);
  } catch {}
}

const els = {
  feedBadge: document.getElementById('feedBadge'),
  aiBadge: document.getElementById('aiBadge'),
  symbolStrip: document.getElementById('symbolStrip'),
  tfStrip: document.getElementById('tfStrip'),
  hudSymbol: document.getElementById('hudSymbol'),
  hudPrice: document.getElementById('hudPrice'),
  hudPattern: document.getElementById('hudPatternPill'),
  klineCanvas: document.getElementById('klineCanvas'),
  tradeKlineCanvas: document.getElementById('tradeKlineCanvas'),
  tradeHudSymbol: document.getElementById('tradeHudSymbol'),
  tradeHudPrice: document.getElementById('tradeHudPrice'),
  tradeScanVerdictBox: document.getElementById('tradeScanVerdictBox'),
  topDemoBal: document.getElementById('topDemoBal'),
  topTradeCnt: document.getElementById('topTradeCnt'),
  topLivePnl: document.getElementById('topLivePnl'),
  tradeCountBadge: document.getElementById('tradeCountBadge'),
  tradeOpenPnl: document.getElementById('tradeOpenPnl'),
  scanCard: document.getElementById('scanResultCard'),
  metricsGrid: document.getElementById('metricsGrid'),
  visionCanvas: document.getElementById('visionCanvas'),
  visionPreview: document.getElementById('visionPreviewCard'),
  visionResult: document.getElementById('visionResultBox'),
  visionChatCard: document.getElementById('visionChatCard'),
  visionChatThread: document.getElementById('visionChatThread'),
  mentorThread: document.getElementById('mentorThread'),
  paperBalance: document.getElementById('paperBalance'),
  paperStats: document.getElementById('paperStatsRow'),
  paperList: document.getElementById('paperTradesList'),
  toast: document.getElementById('toast'),
};

let toastTimer;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2600);
}

function renderMarketControls() {
  els.symbolStrip.innerHTML = '';
  SYMBOLS.forEach((sym) => {
    const b = document.createElement('button');
    b.className = `sym-chip${state.symbol === sym ? ' active' : ''}`;
    b.textContent = sym;
    b.onclick = () => { state.symbol = sym; runMarketScan(); };
    els.symbolStrip.appendChild(b);
  });

  els.tfStrip.innerHTML = '';
  TIMEFRAMES.forEach((tf) => {
    const b = document.createElement('button');
    b.className = `tf-chip${state.interval === tf ? ' active' : ''}`;
    b.textContent = tf;
    b.onclick = () => { state.interval = tf; runMarketScan(); };
    els.tfStrip.appendChild(b);
  });
}

function getLivePriceForTrade(tr) {
  const symMatch = tr.symbol === state.symbol || `${tr.symbol.replace(/USD$/, '')}USDT` === state.symbol || tr.symbol.replace(/USDT$/, 'USD') === state.symbol.replace(/USDT$/, 'USD');
  return symMatch && state.analysis ? Number(state.analysis.price) : Number(tr.entry);
}

function getOpenTradesForActiveSymbol() {
  const act = state.symbol.replace(/USDT$/, 'USD');
  return (state.allTrades || []).filter((t) => t.status === 'OPEN' && t.symbol.replace(/USDT$/, 'USD') === act);
}

function syncHeaderPortfolioStrip() {
  const trades = state.allTrades || [];
  const open = trades.filter((t) => t.status === 'OPEN');
  let openPnl = 0;
  open.forEach((tr) => {
    const px = getLivePriceForTrade(tr);
    const lev = Math.min(25, Math.max(1, Number(tr.leverage || 1)));
    const pct = tr.direction === 'SHORT' ? (tr.entry - px) / tr.entry : (px - tr.entry) / tr.entry;
    openPnl += Number(tr.sizeUsd || 1000) * lev * pct;
  });
  const balNum = Number(state.balance ?? 1000000);
  const balFmt = `$${balNum.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  const pnlTxt = `${openPnl >= 0 ? '+' : ''}$${openPnl.toFixed(2)}`;
  const pnlCol = openPnl >= 0 ? '#0ecb81' : '#f6465d';
  if (els.topDemoBal) {
    els.topDemoBal.textContent = balFmt;
    els.topDemoBal.style.color = balNum > 0 ? '#0ecb81' : '#f6465d';
  }
  if (els.topTradeCnt) els.topTradeCnt.textContent = `${trades.length} (${open.length} Open)`;
  if (els.topLivePnl) { els.topLivePnl.textContent = pnlTxt; els.topLivePnl.style.color = pnlCol; }
  if (els.tradeCountBadge) els.tradeCountBadge.textContent = `${trades.length} (${open.length} Open)`;
  if (els.tradeOpenPnl) { els.tradeOpenPnl.textContent = pnlTxt; els.tradeOpenPnl.style.color = pnlCol; }
  const btnScanAll = document.getElementById('btnScanCloseAll');
  if (btnScanAll) {
    btnScanAll.classList.toggle('hidden', open.length === 0);
    btnScanAll.textContent = `⚡ Ek Saath Close All (${open.length} Open • ${pnlTxt})`;
  }
  const btnCloseAll = document.getElementById('btnCloseAllTrades');
  if (btnCloseAll) {
    btnCloseAll.textContent = `⚡ Close All (${open.length})`;
    btnCloseAll.disabled = open.length === 0;
    btnCloseAll.style.opacity = open.length === 0 ? '0.45' : '1';
  }
}

function drawBothCharts() {
  if (!state.candles.length || !state.analysis) return;
  const openForSym = getOpenTradesForActiveSymbol();
  renderCandlestickChart(els.klineCanvas, state.candles, state.analysis, openForSym);
  if (els.tradeKlineCanvas) renderCandlestickChart(els.tradeKlineCanvas, state.candles, state.analysis, openForSym);
}

async function runMarketScan() {
  renderMarketControls();
  els.hudSymbol.textContent = `${state.symbol} • ${state.interval}`;
  if (els.tradeHudSymbol) els.tradeHudSymbol.textContent = `${state.symbol} • ${state.interval}`;
  try {
    const res = await fetchMarketAndScan(state.symbol, state.interval);
    state.candles = res.candles || [];
    state.analysis = res.analysis;
    state.source = res.source;

    const isLive = state.source === 'live-delta' || state.source === 'live-binance';
    els.feedBadge.textContent = state.source === 'live-delta' ? 'LIVE DELTA' : isLive ? 'LIVE DATA' : 'PRACTICE';
    els.feedBadge.className = `pill ${isLive ? 'live' : 'sim'}`;

    const a = state.analysis;
    els.hudPrice.textContent = String(a.price);
    if (els.tradeHudPrice) els.tradeHudPrice.textContent = String(a.price);
    els.hudPattern.textContent = a.patterns?.[0]?.name || `${a.confidence}% Conf`;
    drawBothCharts();
    renderSignalVerdict(a);
    syncHeaderPortfolioStrip();

    // Pre-fill Risk Calculator & Trade Ticket cleanly from active setup
    document.getElementById('calcEntry').value = a.tradeSetup.entry;
    document.getElementById('calcSl').value = a.tradeSetup.stopLoss;
    document.getElementById('trEntry').value = a.tradeSetup.entry;
    document.getElementById('trSl').value = a.tradeSetup.stopLoss;
    const tpEl = document.getElementById('trTp');
    if (tpEl) tpEl.value = a.tradeSetup.takeProfit1;
    if (state.tvMode) loadTradingViewWidget();
    updateCalc();

    await checkAutoSlTp(state.symbol, Number(a.price));
    const sigKey = `${state.symbol}:${state.interval}:${a.signal}`;
    if (/STRONG/i.test(String(a.signal || '')) && state.lastAlertSig !== sigKey) {
      state.lastAlertSig = sigKey;
      playChime(true);
    }
  } catch (err) {
    showToast(err.message);
  }
}

function buildDirectCallHtml(data) {
  const up = Math.max(5, Math.min(95, Number(data.upChance ?? (/SELL|PUT|NEECHE|DOWN/i.test(String(data.directCall || data.signal)) ? 38 : 62))));
  const dn = 100 - up;
  const isUp = data.directionBias ? data.directionBias === 'UP' : up >= 50;
  const grade = data.setupGrade || (/WAIT|CHOPPY|LOW/i.test(String(data.signal || '')) ? 'CHOPPY • LOW BET ONLY' : 'GOOD SETUP');
  const title = isUp ? '🟢 UPAR JAYEGA (BUY / CALL ↗)' : '🔴 NEECHE JAYEGA (SELL / PUT ↘)';
  const sub = grade.includes('STRONG')
    ? '🔥 Strong Trend + EMA Setup (Max 1%–2% Risk)'
    : grade.includes('GOOD')
      ? '✅ Balanced Setup — Confirmation par Entry'
      : '⚠️ Range / Choppy Market — Sirf Minimum Risk';
  return `
    <div class="direct-call-banner ${isUp ? 'up' : 'down'}">
      <div><strong>${title}</strong><small>${sub}</small></div>
      <div style="text-align:right;"><b style="font-size:18px;">${isUp ? up : dn}%</b><small style="display:block;">${grade.split(' ')[0]}</small></div>
    </div>
    <div class="prob-meter">
      <div class="prob-labels"><span style="color:#0ecb81;">Upar ${up}%</span><span style="color:#f6465d;">Neeche ${dn}%</span></div>
      <div class="prob-bar"><div class="prob-bar-up" style="width:${up}%"></div></div>
    </div>
  `;
}

function renderSignalVerdict(a) {
  const cls = a.direction === 'LONG' ? 'buy' : a.direction === 'SHORT' ? 'sell' : 'wait';
  const reasonsHtml = (a.reasonsHi || []).map((r) => `<li>${r}</li>`).join('');
  const criteriaHtml = (a.criteriaBreakdown || []).map((c) => `
    <span style="display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:700;padding:3px 7px;border-radius:99px;border:1px solid ${c.passed ? 'rgba(14,203,129,0.5)' : 'rgba(255,255,255,0.12)'};background:${c.passed ? 'rgba(14,203,129,0.13)' : 'rgba(255,255,255,0.04)'};color:${c.passed ? '#0ecb81' : '#8a97ad'};">${c.passed ? '✓' : '•'} ${c.name}</span>
  `).join('');
  const ms = a.measuredSetup || {};
  const bt = a.backtest || { wins: 0, total: 0, winRate: 50 };
  const futLast = a.futureProjection?.length ? a.futureProjection[a.futureProjection.length - 1].c : null;
  els.scanCard.innerHTML = `
    ${buildDirectCallHtml(a)}
    <div class="signal-header">
      <span class="verdict-pill ${cls}">${a.signal}</span>
      <span class="conf-badge">Criteria <b>${a.criteriaPassed ?? 0}/${a.criteriaTotal ?? 8}</b> • Conf <b>${a.confidence}%</b></span>
    </div>
    <div class="levels-grid">
      <div class="lvl-box"><small>Entry Price</small><strong>${a.tradeSetup.entry}</strong></div>
      <div class="lvl-box sl"><small>Stop-Loss (-${ms.riskPct ?? '--'}%)</small><strong>${a.tradeSetup.stopLoss}</strong></div>
      <div class="lvl-box tp"><small>Target 1 (+${ms.reward1Pct ?? '--'}%)</small><strong>${a.tradeSetup.takeProfit1}</strong></div>
      <div class="lvl-box tp"><small>Target 2 (+${ms.reward2Pct ?? '--'}%)</small><strong>${a.tradeSetup.takeProfit2}</strong></div>
    </div>
    <div style="margin:8px 0;padding:8px;border-radius:10px;background:rgba(0,229,255,0.08);border:1px solid rgba(0,229,255,0.28);font-size:11px;">
      <strong>📏 Trade Measure &amp; Future Path:</strong> Risk <b>-${ms.riskPct ?? '--'}%</b> vs Reward <b>+${ms.reward2Pct ?? '--'}%</b> (R:R <b>${a.tradeSetup.riskReward}</b>)
      ${futLast ? ` • 🔮 +5 Candle Est: <b>${futLast}</b>` : ''}
      <div style="color:#8a97ad;margin-top:3px;">📊 Past Candles Test: ${bt.total > 0 ? `${bt.wins}/${bt.total} setups hit target (${bt.winRate}%)` : 'Sampling trend...'} • <em>Est. only, no 100% guarantee</em></div>
    </div>
    ${criteriaHtml ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px;">${criteriaHtml}</div>` : ''}
    <ul class="reasons-list">${reasonsHtml}</ul>
    <div class="advice-banner">${a.beginnerAdvice}</div>
    <div class="form-row" style="margin-top:10px;">
      <button id="btnScanQuickBuy" class="btn-buy" style="flex:1;">🟢 BUY $1k</button>
      <button id="btnScanQuickSell" class="btn-sell" style="flex:1;">🔴 SELL $1k</button>
    </div>
    <div class="form-row" style="margin-top:7px;">
      <button id="btnTakePaper" class="btn-primary" style="flex:1;">⚡ Open Trade $1M / Delta</button>
      <button id="btnAskScannerAi" class="btn-outline">💬 Ask AI</button>
    </div>
  `;
  if (els.tradeScanVerdictBox) els.tradeScanVerdictBox.innerHTML = buildDirectCallHtml(a);

  document.getElementById('btnScanQuickBuy').onclick = () => quickScannerDemoTrade('LONG', a);
  document.getElementById('btnScanQuickSell').onclick = () => quickScannerDemoTrade('SHORT', a);
  document.getElementById('btnAskScannerAi').onclick = () => {
    document.querySelector('#bottomNav .nav-btn[data-tab="tabMentor"]').click();
    sendChatToAi(`${state.symbol} (${state.interval}) par sabse best trade kya ho sakta hai?`, els.mentorThread);
  };

  document.getElementById('btnTakePaper').onclick = () => {
    const trSym = document.getElementById('trSymbol');
    if ([...trSym.options].some((o) => o.value === state.symbol)) trSym.value = state.symbol;
    document.getElementById('trEntry').value = a.tradeSetup.entry;
    document.getElementById('trSl').value = a.tradeSetup.stopLoss;
    document.querySelector('#bottomNav .nav-btn[data-tab="tabPaper"]').click();
    showToast(`${state.symbol} Chart + Ticket ready!`);
  };

  const m = a.metrics;
  const smcEv = a.smc?.lastEvent ? `${a.smc.lastEvent.type} ${a.smc.lastEvent.dir.toUpperCase()}` : 'Range';
  const obCnt = a.smc?.orderBlocks?.length || 0;
  els.metricsGrid.innerHTML = `
    <div class="metric-tile"><small>Smart Money (SMC)</small><strong style="color:${a.smc?.bias === 'BULLISH' ? '#0ecb81' : a.smc?.bias === 'BEARISH' ? '#f6465d' : '#f0b90b'}">${smcEv} • ${obCnt} OB</strong></div>
    <div class="metric-tile"><small>RSI (14) &amp; Volume</small><strong style="color:${m.rsi14 > 70 ? '#f6465d' : m.rsi14 < 30 ? '#0ecb81' : '#fff'}">${m.rsi14} • ${m.volRatio || 1}x Vol</strong></div>
    <div class="metric-tile"><small>MACD &amp; EMA 9/21</small><strong style="color:${m.macdHist >= 0 ? '#0ecb81' : '#f6465d'}">${m.macdHist} • ${m.ema9}</strong></div>
    <div class="metric-tile"><small>Support / Resistance</small><strong>${m.support} / ${m.resistance}</strong></div>
  `;
}

// TAB 2: CHART SCREENSHOT AI VISION
document.getElementById('chartFileInput').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    state.uploadedBase64 = reader.result;
    const img = new Image();
    img.onload = () => {
      state.uploadedImg = img;
      els.visionPreview.classList.remove('hidden');
      renderVisionOverlay(els.visionCanvas, img, null);
    };
    img.src = state.uploadedBase64;
  };
  reader.readAsDataURL(file);
});

document.getElementById('btnAnalyzeShot').onclick = async () => {
  if (!state.uploadedBase64) return showToast('Pehle chart screenshot upload karein!');
  els.visionResult.innerHTML = `<div class="card">Analyzing candlesticks, Support/Resistance &amp; patterns...</div>`;
  try {
    const res = await analyzeChartScreenshot({
      imageBase64: state.uploadedBase64,
      style: document.getElementById('visionStyle').value,
      language: state.language,
      note: document.getElementById('visionNote').value.trim(),
      provider: state.aiProvider,
      imgElement: state.uploadedImg,
    });
    renderVisionOverlay(els.visionCanvas, state.uploadedImg, res.visualOverlay);
    state.visionAnalysis = res;
    const sig = String(res.signal || 'WAIT');
    const cls = /BUY|CALL/i.test(sig) ? 'buy' : /SELL|PUT/i.test(sig) ? 'sell' : 'wait';
    const metaBadges = [
      res.candlesExtracted ? `<div class="metric-tile"><small>Candles Scanned</small><strong>${res.candlesExtracted}</strong></div>` : '',
      res.chartRsi ? `<div class="metric-tile"><small>Micro-RSI</small><strong>${res.chartRsi}</strong></div>` : '',
      res.emaTrend ? `<div class="metric-tile"><small>EMA Structure</small><strong>${res.emaTrend}</strong></div>` : '',
      res.setupGrade ? `<div class="metric-tile"><small>Setup Grade</small><strong>${res.setupGrade}</strong></div>` : '',
    ].filter(Boolean).join('');
    els.visionResult.innerHTML = `
      <div class="signal-card">
        ${buildDirectCallHtml(res)}
        <div class="signal-header">
          <span class="verdict-pill ${cls}">${sig}</span>
          <span class="conf-badge">${res.engine} • <b>${res.confidence || 65}%</b></span>
        </div>
        ${metaBadges ? `<div class="metrics-grid" style="margin-bottom:8px;">${metaBadges}</div>` : ''}
        <div class="levels-grid">
          <div class="lvl-box"><small>Entry Zone</small><strong>${res.entryZone}</strong></div>
          <div class="lvl-box sl"><small>Stop-Loss / Invalidation</small><strong>${res.stopLoss}</strong></div>
          <div class="lvl-box tp"><small>Target / Expiry</small><strong>${res.takeProfit1}</strong></div>
          <div class="lvl-box tp"><small>Risk / Payout</small><strong>${res.riskReward || '1 : 2'}</strong></div>
        </div>
        <div class="advice-banner">${res.explanation}</div>
        <ul class="reasons-list">${(res.checklist || []).map((c) => `<li>${c}</li>`).join('')}</ul>
        <button id="btnVisionTrade" class="btn-primary" style="width:100%;margin-top:8px;">⚡ Trade This Chart Setup ($1M Demo)</button>
      </div>
    `;
    document.getElementById('btnVisionTrade').onclick = () => {
      const ePx = parseFloat(String(res.entryZone || '').replace(/[^0-9.]/g, '')) || Number(state.analysis?.price || 94000);
      const sPx = parseFloat(String(res.stopLoss || '').replace(/[^0-9.]/g, '')) || fmtPx(ePx * 0.985);
      const tPx = parseFloat(String(res.takeProfit1 || '').replace(/[^0-9.]/g, '')) || fmtPx(ePx * 1.03);
      document.getElementById('trEntry').value = ePx;
      document.getElementById('trSl').value = sPx;
      const tpEl = document.getElementById('trTp');
      if (tpEl) tpEl.value = tPx;
      document.querySelector('#bottomNav .nav-btn[data-tab="tabPaper"]').click();
      showToast('Vision Setup Trade Ticket mein load ho gaya!');
    };
    els.visionChatCard.classList.remove('hidden');
    els.visionChatThread.innerHTML = '';
    appendChatBubble(els.visionChatThread, 'ai', `Chart scan complete! Abhi lean: ${res.directCall || sig} (${res.upChance ?? 55}% Upar vs ${res.downChance ?? 45}% Neeche). Is chart par kuch bhi poochhein!`);
  } catch (err) {
    els.visionResult.innerHTML = `<div class="card" style="color:#f6465d;">Error: ${err.message}</div>`;
  }
};

// TAB 3: RISK CALCULATOR & AI MENTOR
function updateCalc() {
  const cap = Number(document.getElementById('calcCap').value || 0);
  const riskPct = Number(document.getElementById('calcRisk').value || 1);
  const entry = Number(document.getElementById('calcEntry').value || 0);
  const sl = Number(document.getElementById('calcSl').value || 0);
  const maxLoss = (cap * riskPct) / 100;
  const dist = Math.abs(entry - sl);
  const qty = dist > 0 ? maxLoss / dist : 0;
  document.getElementById('calcOutput').innerHTML = `
    <span>Max Safe Loss: <b style="color:#f6465d;">${maxLoss.toFixed(2)}</b></span>
    <span>Exact Qty / Units: <b style="color:#0ecb81;">${qty >= 1 ? qty.toFixed(2) : qty.toFixed(4)}</b></span>
  `;
}
['calcCap', 'calcRisk', 'calcEntry', 'calcSl'].forEach((id) => {
  document.getElementById(id).addEventListener('input', updateCalc);
});

function appendChatBubble(threadEl, role, text) {
  const b = document.createElement('div');
  b.className = `msg-bubble ${role}`;
  b.textContent = text;
  threadEl.appendChild(b);
  threadEl.scrollTop = threadEl.scrollHeight;
  return b;
}

async function sendChatToAi(qText, threadEl = els.mentorThread) {
  const q = qText.trim();
  if (!q) return;
  appendChatBubble(threadEl, 'user', q);
  const aMsg = appendChatBubble(threadEl, 'ai', 'Soch raha hoon...');

  try {
    const ctx = {
      scanner: state.analysis ? {
        symbol: state.symbol, interval: state.interval, price: state.analysis.price,
        signal: state.analysis.signal, directCall: state.analysis.directCall,
        upChance: state.analysis.upChance, downChance: state.analysis.downChance,
        rsi: state.analysis.metrics.rsi14,
        smc: state.analysis.smc || null,
        tradeSetup: state.analysis.tradeSetup || null,
      } : null,
      vision: state.visionAnalysis ? {
        signal: state.visionAnalysis.signal, directCall: state.visionAnalysis.directCall,
        upChance: state.visionAnalysis.upChance, downChance: state.visionAnalysis.downChance,
        chartRsi: state.visionAnalysis.chartRsi, flashAnomaly: state.visionAnalysis.flashAnomaly,
      } : null,
      history: state.chatHistory.slice(-6),
    };
    const res = await askMentorQuestion(q, ctx, state.language, state.aiProvider);
    aMsg.textContent = res.answer;
    state.chatHistory.push({ q, a: res.answer });
  } catch (err) {
    aMsg.textContent = `Error: ${err.message}`;
  }
  threadEl.scrollTop = threadEl.scrollHeight;
}

function bindChatControls(inputId, btnId, quickSelector, threadEl) {
  const inp = document.getElementById(inputId);
  const send = () => { const t = inp.value; inp.value = ''; sendChatToAi(t, threadEl); };
  document.getElementById(btnId).onclick = send;
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  document.querySelectorAll(quickSelector).forEach((btn) => { btn.onclick = () => sendChatToAi(btn.textContent, threadEl); });
}
bindChatControls('mentorInput', 'btnSendMentor', '#quickQRow .q-chip', els.mentorThread);
bindChatControls('visionChatInput', 'btnSendVisionChat', '#visionQuickRow .q-chip', els.visionChatThread);

// TradingView Live Widget Toggle inside Scanner
function loadTradingViewWidget() {
  const frame = document.getElementById('tvWidgetFrame');
  const tvSymMap = { NIFTY50: 'NSE:NIFTY', BANKNIFTY: 'NSE:BANKNIFTY', XAUUSD: 'OANDA:XAUUSD' };
  const tvSym = tvSymMap[state.symbol] || `BINANCE:${state.symbol}`;
  const tvIntMap = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };
  const tvInt = tvIntMap[state.interval] || '15';
  frame.src = `https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(tvSym)}&interval=${tvInt}&hidesidetoolbar=0&theme=dark&style=1&timezone=Asia%2FKolkata`;
}

document.getElementById('btnModePro').onclick = () => {
  state.tvMode = false;
  document.getElementById('btnModePro').classList.add('active');
  document.getElementById('btnModeTv').classList.remove('active');
  els.klineCanvas.classList.remove('hidden');
  document.getElementById('proLegend').classList.remove('hidden');
  document.getElementById('tvWidgetFrame').classList.add('hidden');
};

document.getElementById('btnModeTv').onclick = () => {
  state.tvMode = true;
  document.getElementById('btnModeTv').classList.add('active');
  document.getElementById('btnModePro').classList.remove('active');
  els.klineCanvas.classList.add('hidden');
  document.getElementById('proLegend').classList.add('hidden');
  document.getElementById('tvWidgetFrame').classList.remove('hidden');
  loadTradingViewWidget();
};

async function checkAutoSlTp(sym, livePx) {
  if (!Number.isFinite(livePx) || livePx <= 0 || !state.allTrades?.length) return;
  const actNorm = sym.replace(/USDT$/, 'USD');
  const openMatches = state.allTrades.filter((t) => t.status === 'OPEN' && t.symbol.replace(/USDT$/, 'USD') === actNorm);
  let touched = false;
  for (const tr of openMatches) {
    const isBuy = tr.direction !== 'SHORT';
    const sl = Number(tr.stopLoss || 0);
    const tp = Number(tr.takeProfit || 0);
    const hitTp = tp > 0 && (isBuy ? livePx >= tp : livePx <= tp);
    const hitSl = sl > 0 && (isBuy ? livePx <= sl : livePx >= sl);
    if (hitTp || hitSl) {
      try {
        const px = hitTp ? tp : sl;
        const reason = hitTp ? '🎯 TP Hit' : '🛑 SL Hit';
        await journalAction({ action: 'close', id: tr.id, exitPrice: px, closeReason: reason });
        playChime(hitTp);
        showToast(`${reason}! ${tr.symbol} @ ${px}`);
        touched = true;
      } catch {}
    }
  }
  if (touched) await renderPaperTab();
}

async function quickScannerDemoTrade(direction, a) {
  try {
    const curBal = Number(state.balance ?? 0);
    const sz = curBal > 0 ? Math.min(1000, curBal) : 1000;
    await journalAction({
      action: 'open',
      symbol: state.symbol,
      direction,
      entry: a.tradeSetup.entry,
      stopLoss: direction === 'LONG' ? a.tradeSetup.stopLoss : fmtPx(a.price * 1.015),
      takeProfit: direction === 'LONG' ? a.tradeSetup.takeProfit1 : fmtPx(a.price * 0.975),
      sizeUsd: sz,
      leverage: Number(document.getElementById('trLeverage')?.value || 1),
    });
    showToast(`$${sz.toLocaleString('en-US')} ${direction} opened on ${state.symbol}!`);
    await renderPaperTab();
  } catch (err) {
    showToast(err.message);
  }
}

// TAB 4: $1M DEMO TRADING & DELTA EXCHANGE EXECUTION
async function renderPaperTab() {
  const j = await journalAction();
  const bal = Number(j.balance ?? 1000000);
  state.balance = bal;
  state.allTrades = j.trades || [];
  els.paperBalance.textContent = `$${bal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  syncHeaderPortfolioStrip();
  drawBothCharts();
  const closed = state.allTrades.filter((t) => t.status === 'CLOSED');
  const wins = closed.filter((t) => t.pnl > 0).length;
  const winRate = closed.length ? Math.round((wins / closed.length) * 100) : 0;

  els.paperStats.innerHTML = `
    <div class="metric-tile"><small>Total Trades</small><strong>${state.allTrades.length} (${state.allTrades.filter((t) => t.status === 'OPEN').length} Open)</strong></div>
    <div class="metric-tile"><small>Win Rate</small><strong>${winRate}% (${wins}/${closed.length})</strong></div>
  `;

  els.paperList.innerHTML = '';
  if (!state.allTrades.length) {
    els.paperList.innerHTML = '<div class="card muted-txt">No trades yet. Upar chart scan karke BUY ya SELL button dabakar apna $1,000,000 Demo trade lagayein!</div>';
    return;
  }

  state.allTrades.forEach((tr) => {
    const row = document.createElement('div');
    row.className = 'trade-row';
    const isBuy = tr.direction !== 'SHORT';
    row.style.borderLeft = `3px solid ${isBuy ? '#0ecb81' : '#f6465d'}`;
    const livePx = getLivePriceForTrade(tr);
    const lev = Math.min(25, Math.max(1, Number(tr.leverage || 1)));
    const livePct = isBuy ? (livePx - tr.entry) / tr.entry : (tr.entry - livePx) / tr.entry;
    const liveUsdPnl = Number(((tr.sizeUsd || 1000) * lev * livePct).toFixed(2));
    const timeTxt = tr.createdAt ? new Date(tr.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    const levBadge = lev > 1 ? ` • <span style="color:#f0b90b;">${lev}x</span>` : '';
    const reasonTag = tr.closeReason ? ` • ${tr.closeReason}` : '';
    row.innerHTML = `
      <div style="flex:1;">
        <strong>${isBuy ? '🟢 BUY' : '🔴 SELL'} ${tr.symbol} • $${tr.sizeUsd}${levBadge} <small style="color:#8a97ad;">(${tr.status}${reasonTag}${timeTxt ? ' ' + timeTxt : ''})</small></strong>
        <div class="muted-txt">Entry: <b>${tr.entry}</b> | Live: <b>${livePx}</b></div>
        <div class="muted-txt">SL: ${tr.stopLoss} | Target: ${tr.takeProfit}</div>
        ${tr.status === 'OPEN' ? `<div style="font-size:12px;font-weight:800;margin-top:2px;color:${liveUsdPnl >= 0 ? '#0ecb81' : '#f6465d'};">Live P&L: ${liveUsdPnl >= 0 ? '+' : ''}$${liveUsdPnl}</div>` : ''}
      </div>
    `;
    if (tr.status === 'OPEN') {
      const clsBtn = document.createElement('button');
      clsBtn.className = 'btn-primary sm';
      clsBtn.textContent = 'Close @ Live';
      clsBtn.onclick = async () => {
        try {
          await journalAction({ action: 'close', id: tr.id, exitPrice: livePx });
          showToast('Demo trade closed!');
          renderPaperTab();
        } catch (err) {
          showToast(err.message);
        }
      };
      row.appendChild(clsBtn);
    } else {
      const resBadge = document.createElement('strong');
      resBadge.style.color = tr.pnl >= 0 ? '#0ecb81' : '#f6465d';
      resBadge.textContent = `${tr.pnl >= 0 ? '+' : ''}$${tr.pnl}`;
      row.appendChild(resBadge);
    }
    els.paperList.appendChild(row);
  });
}

document.getElementById('scanAcctBar').onclick = () => document.querySelector('#bottomNav .nav-btn[data-tab="tabPaper"]').click();
document.getElementById('btnTradeScanAi').onclick = async () => {
  await runMarketScan();
  if (state.analysis) showToast(`${state.symbol}: ${state.analysis.directCall}`);
};
document.getElementById('trSymbol').onchange = (e) => {
  state.symbol = e.target.value;
  runMarketScan();
};
document.querySelectorAll('#trQuickSizes .q-chip').forEach((btn) => {
  btn.onclick = () => {
    const val = btn.dataset.sz === 'MAX' ? Math.max(0, Number(state.balance ?? 0)) : btn.dataset.sz;
    document.getElementById('trSize').value = val;
  };
});

document.getElementById('trAccountMode').onchange = (e) => {
  const isDelta = e.target.value === 'delta';
  document.getElementById('tradeModeBadge').textContent = isDelta ? '⚡ Delta Exchange Live' : '$1M Demo Mode';
  document.getElementById('deltaConfirmBox').classList.add('hidden');
};

async function submitInAppOrder(side) {
  const mode = document.getElementById('trAccountMode').value;
  const symbol = document.getElementById('trSymbol').value;
  const orderType = document.getElementById('trOrderType').value;
  const leverage = Math.min(25, Math.max(1, Number(document.getElementById('trLeverage')?.value || 1)));
  const size = Number(document.getElementById('trSize').value || 0);
  const entry = Number(document.getElementById('trEntry').value || state.analysis?.price || 94000);
  const sl = Number(document.getElementById('trSl').value || fmtPx(side === 'buy' ? entry * 0.985 : entry * 1.015));
  const dist = Math.max(entry * 0.005, Math.abs(entry - sl));
  const autoTp = fmtPx(side === 'buy' ? entry + dist * 2 : Math.max(entry * 0.05, entry - dist * 2));
  const tp = Number(document.getElementById('trTp')?.value || autoTp);

  if (mode === 'demo') {
    try {
      const res = await journalAction({
        action: 'open',
        symbol,
        direction: side === 'buy' ? 'LONG' : 'SHORT',
        entry,
        stopLoss: sl,
        takeProfit: tp,
        sizeUsd: size,
        leverage,
      });
      showToast(`Demo ${side.toUpperCase()} ($${size.toLocaleString('en-US')} • ${leverage}x) open! Bacha Paisa: $${Number(res.balance ?? 0).toLocaleString('en-US')}`);
      renderPaperTab();
    } catch (err) {
      showToast(err.message);
    }
    return;
  }

  state.pendingDeltaOrder = { symbol, side, size, orderType, limitPrice: orderType === 'limit_order' ? entry : undefined, confirmed: true };
  document.getElementById('deltaConfirmText').textContent = `Confirm LIVE Delta Order: ${side.toUpperCase()} ${size} ${symbol} (${orderType === 'market_order' ? 'Market' : `Limit @ ${entry}`})?`;
  document.getElementById('deltaConfirmBox').classList.remove('hidden');
}

document.getElementById('btnPlaceBuy').onclick = () => submitInAppOrder('buy');
document.getElementById('btnPlaceSell').onclick = () => submitInAppOrder('sell');
document.getElementById('btnCancelAllDelta').onclick = () => {
  state.pendingDeltaOrder = { action: 'cancel_all', confirmed: true };
  document.getElementById('deltaConfirmText').textContent = 'Confirm: Delta Exchange ke sabhi Open Orders ek saath cancel karein?';
  document.getElementById('deltaConfirmBox').classList.remove('hidden');
};
document.getElementById('btnCancelDeltaOrder').onclick = () => {
  state.pendingDeltaOrder = null;
  document.getElementById('deltaConfirmBox').classList.add('hidden');
};
document.getElementById('btnConfirmDeltaOrder').onclick = async () => {
  if (!state.pendingDeltaOrder) return;
  const box = document.getElementById('deltaLiveBox');
  const isCancelAll = state.pendingDeltaOrder.action === 'cancel_all';
  box.textContent = isCancelAll ? 'Cancelling all Delta open orders...' : 'Placing order on Delta Exchange...';
  try {
    const endpoint = isCancelAll ? '/api/delta/cancel_all' : '/api/delta/order';
    const res = await deltaApi(endpoint, 'POST', state.pendingDeltaOrder);
    document.getElementById('deltaConfirmBox').classList.add('hidden');
    state.pendingDeltaOrder = null;
    box.style.color = '#0ecb81';
    if (isCancelAll) {
      box.textContent = res.result?.message || (res.result?.cancelledCount === 0 ? 'Delta Exchange par koi open order nahi hai.' : 'Sabhi open Delta orders cancel ho gaye!');
      showToast(res.result?.cancelledCount === 0 ? 'Koi open Delta order nahi tha' : 'Sabhi Delta Open Orders Cancelled!');
    } else {
      box.textContent = `Delta Order Placed! ID: ${res.order?.id || 'OK'} • Status: ${res.order?.state || 'submitted'}`;
      showToast('Delta Live Order Placed!');
    }
  } catch (err) {
    box.style.color = '#f6465d';
    box.textContent = `Delta Error: ${err.message}`;
  }
};

async function closeAllOpenDemoTrades() {
  const open = (state.allTrades || []).filter((t) => t.status === 'OPEN');
  if (!open.length) return showToast('Koi open trade nahi hai.');
  try {
    const prices = {};
    open.forEach((tr) => { prices[tr.symbol] = getLivePriceForTrade(tr); });
    const prevBal = Number(state.balance ?? 1000000);
    const res = await journalAction({ action: 'close_all', prices });
    const diff = Number((Number(res.balance ?? prevBal) - prevBal).toFixed(2));
    showToast(`${res.closedCount || open.length} trades ek saath close! P&L: ${diff >= 0 ? '+' : ''}$${diff}`);
    await renderPaperTab();
  } catch (err) {
    showToast(`Close All failed: ${err.message}`);
  }
}
document.getElementById('btnScanCloseAll').onclick = closeAllOpenDemoTrades;
document.getElementById('btnCloseAllTrades').onclick = closeAllOpenDemoTrades;

document.getElementById('btnResetZero').onclick = async () => {
  try {
    await journalAction({ action: 'reset_zero' });
    showToast('Demo balance $0 kar diya gaya!');
    renderPaperTab();
  } catch (err) {
    showToast(`Reset $0 failed: ${err.message}`);
  }
};

document.getElementById('btnResetPaper').onclick = async () => {
  try {
    await journalAction({ action: 'reset' });
    showToast('Demo account reset to $1,000,000!');
    renderPaperTab();
  } catch (err) {
    showToast(`Reset failed: ${err.message}`);
  }
};

// DELTA BACKGROUND SYNC & SCANNER AUTO-REFRESH (SETTINGS TAB REMOVED PER USER)
async function syncDeltaAccountView() {
  const liveBox = document.getElementById('deltaLiveBox');
  if (!liveBox) return;
  try {
    const acc = await deltaApi('/api/delta/account', 'GET');
    const balTxt = (acc.balances || []).map((b) => `${b.asset_symbol || b.asset_id}: ${Number(b.available_balance || 0).toFixed(4)}`).join(' | ') || '0 USD';
    liveBox.textContent = `Delta (${acc.env}) Wallet: ${balTxt} • Open Orders: ${(acc.openOrders || []).length}`;
  } catch (err) {
    liveBox.textContent = `Auto SL/TP Monitor Active • ${err.message}`;
  }
}

let autoRefreshTimer = null;
function syncAutoRefreshLoop() {
  clearInterval(autoRefreshTimer);
  if (state.autoRefresh) {
    autoRefreshTimer = setInterval(() => { runMarketScan(); }, 10000);
  }
}

document.getElementById('btnAutoRefresh')?.addEventListener('click', (e) => {
  state.autoRefresh = !state.autoRefresh;
  e.currentTarget.classList.toggle('active', state.autoRefresh);
  e.currentTarget.textContent = state.autoRefresh ? '⏱ 10s' : '⏱ OFF';
  syncAutoRefreshLoop();
  showToast(state.autoRefresh ? 'Auto-Refresh ON (every 10s)' : 'Auto-Refresh OFF');
});

document.getElementById('btnSoundAlert')?.addEventListener('click', (e) => {
  state.soundAlerts = !state.soundAlerts;
  e.currentTarget.classList.toggle('active', state.soundAlerts);
  e.currentTarget.textContent = state.soundAlerts ? '🔔' : '🔕';
  if (state.soundAlerts) playChime(true);
});

// Navigation Tabs
document.querySelectorAll('#bottomNav .nav-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('#bottomNav .nav-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const target = btn.dataset.tab;
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('hidden', p.id !== target));
    if (target === 'tabPaper') renderPaperTab();
  };
});

document.getElementById('btnRunScan').onclick = runMarketScan;

document.getElementById('btnFindBest')?.addEventListener('click', async () => {
  const box = document.getElementById('bestPicksBox');
  const btn = document.getElementById('btnFindBest');
  if (!box || !btn) return;
  btn.disabled = true;
  btn.textContent = 'Scanning 8 pairs + measuring criteria...';
  box.classList.remove('hidden');
  box.innerHTML = '<div class="muted-txt">Sabhi pairs (BTC, ETH, SOL, BNB, XRP, DOGE, ADA, AVAX) par criteria, R:R aur past candles check ho rahe hain...</div>';
  try {
    const res = await scanBestPerfectTrades(state.interval);
    const picks = res.picks || [];
    if (!picks.length) {
      box.innerHTML = '<div class="muted-txt">No live setups found right now.</div>';
      return;
    }
    box.innerHTML = `
      <div class="card-head">
        <strong>🏆 Top Ranked Setups (${state.interval})</strong>
        <small>${res.scannedCount || picks.length} Pairs Measured</small>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${picks.map((p, idx) => {
          const isUp = p.direction !== 'SHORT';
          const col = isUp ? '#0ecb81' : '#f6465d';
          return `
            <button type="button" class="trade-row pick-load-btn" data-sym="${p.symbol}" style="text-align:left;cursor:pointer;border:1px solid rgba(255,255,255,0.08);border-left:3px solid ${col};">
              <div style="flex:1;">
                <strong>#${idx + 1} ${p.symbol} • <span style="color:${col};">${p.directCall}</span></strong>
                <div class="muted-txt">Criteria: <b>${p.criteriaPassed}/${p.criteriaTotal}</b> • Conf: <b>${p.confidence}%</b> • R:R <b>${p.tradeSetup?.riskReward || '1:2.5'}</b> • Backtest: <b>${p.backtest?.winRate ?? 50}%</b></div>
                <div class="muted-txt">Entry ${p.price} | SL ${p.tradeSetup?.stopLoss} (-${p.measuredSetup?.riskPct ?? '--'}%) | TP1 ${p.tradeSetup?.takeProfit1} (+${p.measuredSetup?.reward1Pct ?? '--'}%)</div>
              </div>
              <span class="verdict-pill ${isUp ? 'buy' : 'sell'}">${idx === 0 ? 'BEST' : 'LOAD'}</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
    box.querySelectorAll('.pick-load-btn').forEach((b) => {
      b.onclick = () => {
        state.symbol = b.dataset.sym;
        runMarketScan();
      };
    });
    if (picks[0]) {
      state.symbol = picks[0].symbol;
      await runMarketScan();
      playChime(true);
      showToast(`🏆 Best Setup: ${picks[0].symbol} (${picks[0].criteriaPassed}/${picks[0].criteriaTotal} Criteria • ${picks[0].confidence}%)`);
    }
  } catch (err) {
    box.innerHTML = `<div class="muted-txt" style="color:#f6465d;">Scan error: ${err.message}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = '🏆 Auto-Find Perfect Trade (Scan All 8 Pairs + Future Path)';
  }
});

async function init() {
  document.getElementById('logoSlot').innerHTML = svgIcon('logo', 18);
  document.getElementById('uploadIcoSlot').innerHTML = svgIcon('upload', 26);
  document.querySelectorAll('.ico-slot[data-icon]').forEach((el) => {
    el.innerHTML = svgIcon(el.dataset.icon, 19);
  });

  renderMarketControls();
  try {
    const bootCandles = generatePracticeCandlesClient(state.symbol, state.interval, 90);
    state.candles = bootCandles;
    state.analysis = analyzeCandlesClient(bootCandles, state.symbol, state.interval);
    els.hudSymbol.textContent = `${state.symbol} • ${state.interval}`;
    els.hudPrice.textContent = String(state.analysis.price);
    drawBothCharts();
    renderSignalVerdict(state.analysis);
  } catch (e) {
    showToast(`Init chart note: ${e.message}`);
  }

  const h = await checkServerHealth();
  if (h.aiProvider) state.aiProvider = h.aiProvider;
  if (h.hasGeminiKey || h.hasOpenaiKey || h.hasClaudeKey || getLocalGeminiKey()) {
    els.aiBadge.textContent = `${(state.aiProvider || 'Pro').toUpperCase()} AI`;
    els.aiBadge.className = 'pill live';
  }
  const localDelta = getLocalDeltaCreds();
  if (h.hasDeltaKey || (localDelta.apiKey && localDelta.apiSecret)) syncDeltaAccountView().catch(() => {});
  updateCalc();
  appendChatBubble(els.mentorThread, 'ai', 'Namaste! Main TradeNova AI Coach hoon 👋. Poochhein: "Upar jayega ya neeche?", "Abhi Buy karu ya Sell?", ya koi bhi trading sawaal!');
  await renderPaperTab();
  await runMarketScan();
  syncAutoRefreshLoop();
}

init();
