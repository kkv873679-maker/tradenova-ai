import { renderCandlestickChart, renderVisionOverlay } from './chartCanvas.js';
import {
  analyzeChartScreenshot,
  apiJson,
  askMentorQuestion,
  checkServerHealth,
  fetchMarketAndScan,
  getLocalGeminiKey,
  isServerOnline,
  journalAction,
  setLocalGeminiKey,
  testGeminiKey,
} from './browserAi.js';
import { svgIcon } from './icons.js';

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'NIFTY50', 'BANKNIFTY', 'XAUUSD'];
const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'];

const state = {
  symbol: 'BTCUSDT',
  interval: '15m',
  candles: [],
  analysis: null,
  visionAnalysis: null,
  chatHistory: [],
  source: 'live-binance',
  uploadedBase64: '',
  uploadedImg: null,
  language: 'Hinglish',
};

const els = {
  feedBadge: document.getElementById('feedBadge'),
  aiBadge: document.getElementById('aiBadge'),
  symbolStrip: document.getElementById('symbolStrip'),
  tfStrip: document.getElementById('tfStrip'),
  hudSymbol: document.getElementById('hudSymbol'),
  hudPrice: document.getElementById('hudPrice'),
  hudPattern: document.getElementById('hudPatternPill'),
  klineCanvas: document.getElementById('klineCanvas'),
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

async function runMarketScan() {
  renderMarketControls();
  els.hudSymbol.textContent = `${state.symbol} • ${state.interval}`;
  try {
    const res = await fetchMarketAndScan(state.symbol, state.interval);
    state.candles = res.candles || [];
    state.analysis = res.analysis;
    state.source = res.source;

    els.feedBadge.textContent = state.source === 'live-binance' ? 'LIVE DATA' : 'PRACTICE';
    els.feedBadge.className = `pill ${state.source === 'live-binance' ? 'live' : 'sim'}`;

    const a = state.analysis;
    els.hudPrice.textContent = String(a.price);
    els.hudPattern.textContent = a.patterns?.[0]?.name || `${a.confidence}% Conf`;
    renderCandlestickChart(els.klineCanvas, state.candles, a);
    renderSignalVerdict(a);

    // Pre-fill Risk Calculator cleanly from active setup
    document.getElementById('calcEntry').value = a.tradeSetup.entry;
    document.getElementById('calcSl').value = a.tradeSetup.stopLoss;
    updateCalc();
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
  els.scanCard.innerHTML = `
    ${buildDirectCallHtml(a)}
    <div class="signal-header">
      <span class="verdict-pill ${cls}">${a.signal}</span>
      <span class="conf-badge">Confluence <b>${a.confidence}%</b></span>
    </div>
    <div class="levels-grid">
      <div class="lvl-box"><small>Entry Price</small><strong>${a.tradeSetup.entry}</strong></div>
      <div class="lvl-box sl"><small>Stop-Loss (SL)</small><strong>${a.tradeSetup.stopLoss}</strong></div>
      <div class="lvl-box tp"><small>Target 1 (1:1.5)</small><strong>${a.tradeSetup.takeProfit1}</strong></div>
      <div class="lvl-box tp"><small>Target 2 (1:2.5)</small><strong>${a.tradeSetup.takeProfit2}</strong></div>
    </div>
    <ul class="reasons-list">${reasonsHtml}</ul>
    <div class="advice-banner">${a.beginnerAdvice}</div>
    <div class="form-row" style="margin-top:10px;">
      <button id="btnTakePaper" class="btn-primary" style="flex:1;">+ Paper Trade (${a.direction === 'NEUTRAL' ? (a.directionBias === 'DOWN' ? 'SHORT' : 'LONG') : a.direction})</button>
      <button id="btnAskScannerAi" class="btn-outline">💬 AI se Poochein</button>
    </div>
  `;

  document.getElementById('btnAskScannerAi').onclick = () => {
    document.querySelector('#bottomNav .nav-btn[data-tab="tabMentor"]').click();
    sendChatToAi(`${state.symbol} (${state.interval}) par upar jayega ya neeche? Buy karu ya Sell?`, els.mentorThread);
  };

  document.getElementById('btnTakePaper').onclick = async () => {
    await journalAction({
      action: 'open',
      symbol: state.symbol,
      direction: a.direction === 'SHORT' ? 'SHORT' : 'LONG',
      entry: a.tradeSetup.entry,
      stopLoss: a.tradeSetup.stopLoss,
      takeProfit: a.tradeSetup.takeProfit1,
      sizeUsd: 1000,
    });
    showToast('Paper Trade opened! Check Paper tab');
    renderPaperTab();
  };

  const m = a.metrics;
  els.metricsGrid.innerHTML = `
    <div class="metric-tile"><small>RSI (14) &amp; Volume</small><strong style="color:${m.rsi14 > 70 ? '#f6465d' : m.rsi14 < 30 ? '#0ecb81' : '#fff'}">${m.rsi14} • ${m.volRatio || 1}x Vol</strong></div>
    <div class="metric-tile"><small>MACD Histogram</small><strong style="color:${m.macdHist >= 0 ? '#0ecb81' : '#f6465d'}">${m.macdHist}</strong></div>
    <div class="metric-tile"><small>EMA 9 / 21</small><strong>${m.ema9} / ${m.ema21}</strong></div>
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
      </div>
    `;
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
      } : null,
      vision: state.visionAnalysis ? {
        signal: state.visionAnalysis.signal, directCall: state.visionAnalysis.directCall,
        upChance: state.visionAnalysis.upChance, downChance: state.visionAnalysis.downChance,
        chartRsi: state.visionAnalysis.chartRsi, flashAnomaly: state.visionAnalysis.flashAnomaly,
      } : null,
      history: state.chatHistory.slice(-6),
    };
    const res = await askMentorQuestion(q, ctx, state.language);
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

// TAB 4: PAPER TRADING JOURNAL
async function renderPaperTab() {
  const j = await journalAction();
  els.paperBalance.textContent = `$${Number(j.balance || 10000).toFixed(2)}`;
  const closed = (j.trades || []).filter((t) => t.status === 'CLOSED');
  const wins = closed.filter((t) => t.pnl > 0).length;
  const winRate = closed.length ? Math.round((wins / closed.length) * 100) : 0;

  els.paperStats.innerHTML = `
    <div class="metric-tile"><small>Total Trades</small><strong>${(j.trades || []).length}</strong></div>
    <div class="metric-tile"><small>Win Rate</small><strong>${winRate}% (${wins}/${closed.length})</strong></div>
  `;

  els.paperList.innerHTML = '';
  if (!j.trades?.length) {
    els.paperList.innerHTML = '<div class="card muted-txt">No paper trades yet. Scanner tab par "+ Take Paper Trade" dabakar bina paisa gawaye practice karein!</div>';
    return;
  }

  j.trades.forEach((tr) => {
    const row = document.createElement('div');
    row.className = 'trade-row';
    const livePx = tr.symbol === state.symbol && state.analysis ? state.analysis.price : tr.entry;
    row.innerHTML = `
      <div>
        <strong>${tr.symbol} • ${tr.direction}</strong>
        <div class="muted-txt">Entry ${tr.entry} | SL ${tr.stopLoss} | TP ${tr.takeProfit}</div>
      </div>
    `;
    if (tr.status === 'OPEN') {
      const clsBtn = document.createElement('button');
      clsBtn.className = 'btn-primary sm';
      clsBtn.textContent = 'Close Now';
      clsBtn.onclick = async () => {
        await journalAction({ action: 'close', id: tr.id, exitPrice: livePx });
        showToast('Paper trade closed');
        renderPaperTab();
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

document.getElementById('btnResetPaper').onclick = async () => {
  await journalAction({ action: 'reset' });
  showToast('Paper account reset to $10,000');
  renderPaperTab();
};

// TAB 5: SETTINGS & CONNECTORS
document.getElementById('btnSaveKey').onclick = async () => {
  const key = document.getElementById('inpGeminiKey').value.trim();
  const language = document.getElementById('inpLang').value;
  state.language = language;
  if (key) setLocalGeminiKey(key);
  if (isServerOnline()) {
    const r = await apiJson('/api/settings', { method: 'POST', body: JSON.stringify({ geminiApiKey: key || undefined, language }) });
    els.aiBadge.textContent = r.hasGeminiKey ? 'Gemini Pro Ready' : 'Keyless AI';
  } else {
    els.aiBadge.textContent = getLocalGeminiKey() ? 'Gemini Pro Ready' : 'Keyless AI';
  }
  document.getElementById('keyStatusMsg').textContent = 'Settings saved cleanly!';
  showToast('Saved!');
};

document.getElementById('btnTestKey').onclick = async () => {
  const msg = document.getElementById('keyStatusMsg');
  msg.textContent = 'Testing Gemini API Key...';
  try {
    const val = document.getElementById('inpGeminiKey').value.trim();
    if (val) setLocalGeminiKey(val);
    const res = await testGeminiKey(val);
    msg.textContent = `Connected! ${res.model} replied: ${res.reply}`;
    msg.style.color = '#0ecb81';
  } catch (err) {
    msg.textContent = err.message;
    msg.style.color = '#f6465d';
  }
};

document.getElementById('btnCopySignalJson').onclick = async () => {
  if (!state.analysis) return showToast('Run scan first');
  const payload = JSON.stringify({ symbol: state.symbol, interval: state.interval, signal: state.analysis.signal, ...state.analysis.tradeSetup }, null, 2);
  await navigator.clipboard?.writeText(payload).catch(() => {});
  showToast('Setup Webhook JSON copied!');
};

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

async function init() {
  document.getElementById('logoSlot').innerHTML = svgIcon('logo', 18);
  document.getElementById('uploadIcoSlot').innerHTML = svgIcon('upload', 26);
  document.querySelectorAll('.ico-slot[data-icon]').forEach((el) => {
    el.innerHTML = svgIcon(el.dataset.icon, 19);
  });

  const h = await checkServerHealth();
  if (h.hasGeminiKey || getLocalGeminiKey()) {
    els.aiBadge.textContent = 'Gemini Pro Ready';
    els.aiBadge.className = 'pill live';
  }
  updateCalc();
  appendChatBubble(els.mentorThread, 'ai', 'Namaste! Main TradeNova AI Coach hoon 👋. Poochhein: "Upar jayega ya neeche?", "Abhi Buy karu ya Sell?", ya koi bhi trading sawaal!');
  await runMarketScan();
}

init();
