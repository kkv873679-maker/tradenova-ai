import { analyzeCandlesClient, generatePracticeCandlesClient } from './engine.js';

const LS_KEY = 'tradenova_gemini_key';
const LS_JOURNAL = 'tradenova_paper_journal';
const isHttp = location.protocol === 'http:' || location.protocol === 'https:';
export let API_BASE = isHttp && location.port === '4700' ? '' : 'http://127.0.0.1:4700';
let serverOnline = false;

export function isServerOnline() { return serverOnline; }
export function getLocalGeminiKey() { try { return (localStorage.getItem(LS_KEY) || '').trim(); } catch { return ''; } }
export function setLocalGeminiKey(k) { try { localStorage.setItem(LS_KEY, String(k || '').trim()); } catch {} }

export async function checkServerHealth() {
  const candidates = [];
  if (isHttp) candidates.push('');
  if (location.protocol !== 'https:') candidates.push('http://127.0.0.1:4700');
  for (const base of new Set(candidates)) {
    try {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 700);
      const res = await fetch(`${base}/api/health`, { signal: ctrl.signal });
      clearTimeout(tm);
      const d = await res.json().catch(() => null);
      if (res.ok && d?.ok && d?.app === 'TradeNova AI') {
        API_BASE = base;
        serverOnline = true;
        return d;
      }
    } catch {}
  }
  serverOnline = false;
  return { ok: false, hasGeminiKey: Boolean(getLocalGeminiKey()) };
}

export async function apiJson(path, opts = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export async function fetchMarketAndScan(symbol = 'BTCUSDT', interval = '15m') {
  if (serverOnline) {
    return apiJson(`/api/market/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}`);
  }
  const crypto = new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT']);
  if (crypto.has(symbol)) {
    try {
      const r = await fetch(`https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=100`);
      if (r.ok) {
        const raw = await r.json();
        const candles = raw.map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
        return { source: 'live-binance', symbol, interval, candles, analysis: analyzeCandlesClient(candles, symbol, interval) };
      }
    } catch {}
  }
  const candles = generatePracticeCandlesClient(symbol, interval, 100);
  return { source: 'practice-simulator', symbol, interval, candles, analysis: analyzeCandlesClient(candles, symbol, interval) };
}

function extractRestText(data) {
  if (typeof data?.output_text === 'string') return data.output_text;
  const parts = [];
  (data?.steps || []).forEach((s) => {
    if (s.type === 'model_output') (s.content || []).forEach((c) => { if (c.type === 'text' && c.text) parts.push(c.text); });
  });
  return parts.join('\n').trim();
}

export async function testGeminiKey(keyOverride = '') {
  if (serverOnline) {
    return apiJson('/api/settings/test', { method: 'POST', body: JSON.stringify(keyOverride ? { geminiApiKey: keyOverride } : {}) });
  }
  const key = (keyOverride || getLocalGeminiKey()).trim();
  if (!key) throw new Error('Enter GEMINI_API_KEY first');
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' },
    body: JSON.stringify({ model: 'gemini-3.8-flash', input: [{ type: 'text', text: 'Reply OK.' }] }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error?.message || `Gemini HTTP ${res.status}`);
  return { ok: true, model: 'gemini-3.8-flash', reply: extractRestText(d) || 'OK' };
}

export async function analyzeChartScreenshot({ imageBase64, style, language, note, imgElement }) {
  if (serverOnline) {
    return apiJson('/api/vision/analyze', {
      method: 'POST',
      body: JSON.stringify({ imageBase64, style, language, note }),
    });
  }
  const key = getLocalGeminiKey();
  if (key) {
    const pureB64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
    const mime = (/^data:([^;]+);/.exec(imageBase64) || [])[1] || 'image/png';
    const prompt = `You are TradeNova Pro Analyst coaching a beginner in ${language} for ${style} trading. ${note || ''} Return STRICT JSON only: {"signal":"STRONG BUY|BUY|WAIT (NO TRADE)|SELL|STRONG SELL","directCall":"BUY / UPAR ↗|SELL / NEECHE ↘","directionBias":"UP|DOWN","upChance":65,"downChance":35,"confidence":75,"trend":"...","patterns":["..."],"entryZone":"...","stopLoss":"...","takeProfit1":"...","takeProfit2":"...","riskReward":"1 : 2.0","visualOverlay":{"entryY":0.5,"slY":0.62,"tpY":0.3,"resY":0.24,"supY":0.72},"checklist":["..."],"explanation":"..."}`;
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' },
      body: JSON.stringify({
        model: 'gemini-3.8-flash',
        input: [
          { type: 'image', data: pureB64, mime_type: mime },
          { type: 'text', text: prompt },
        ],
      }),
    });
    const d = await res.json().catch(() => ({}));
    const raw = extractRestText(d);
    const m = raw.match(/\{[\s\S]*\}/);
    if (res.ok && m) return { ok: true, engine: 'gemini-3.8-flash', ...JSON.parse(m[0]) };
  }

  // Browser Pixel-to-Candle Reconstructor Fallback (zero API key needed)
  const c = document.createElement('canvas');
  const rw = 220, rh = 160;
  c.width = rw; c.height = rh;
  const ctx = c.getContext('2d');
  ctx.drawImage(imgElement, 0, 0, rw, rh);
  const imgData = ctx.getImageData(0, 0, rw, rh).data;

  const y0 = Math.floor(rh * 0.17), y1 = Math.floor(rh * 0.77);
  const x0 = Math.floor(rw * 0.08), x1 = Math.floor(rw * 0.80);
  const roiH = Math.max(1, y1 - y0);

  const candles = [];
  let x = x0;
  while (x < x1) {
    let bCol = 0, rCol = 0;
    for (let y = y0; y < y1; y++) {
      const idx = (y * rw + x) * 4;
      const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
      if (g > r + 22 && g > b + 14 && g > 72) bCol++;
      else if (r > g + 22 && r > b + 14 && r > 72) rCol++;
    }
    if (bCol + rCol < 3) { x++; continue; }
    let bSum = 0, rSum = 0, topY = roiH, botY = 0;
    const xs = x;
    while (x < x1 && (x - xs) < 8) {
      let colAct = 0;
      for (let y = y0; y < y1; y++) {
        const idx = (y * rw + x) * 4;
        const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
        const isBullPx = g > r + 22 && g > b + 14 && g > 72;
        const isBearPx = r > g + 22 && r > b + 14 && r > 72;
        if (isBullPx) { bSum++; colAct++; topY = Math.min(topY, y - y0); botY = Math.max(botY, y - y0); }
        else if (isBearPx) { rSum++; colAct++; topY = Math.min(topY, y - y0); botY = Math.max(botY, y - y0); }
      }
      if (colAct < 2) break;
      x++;
    }
    if (topY <= botY) {
      const highP = 100 * (1 - topY / roiH);
      const lowP = 100 * (1 - botY / roiH);
      const midP = (highP + lowP) * 0.5;
      const bull = bSum >= rSum;
      candles.push({ o: midP, h: highP, l: lowP, c: bull ? midP + (highP - lowP) * 0.3 : midP - (highP - lowP) * 0.3, bull, span: highP - lowP });
    }
  }

  const recent = candles.slice(-16);
  const flashAnomaly = candles.some((k) => k.span > 38);
  const rHigh = Math.max(...recent.map((k) => k.h), 60);
  const rLow = Math.min(...recent.map((k) => k.l), 40);
  const cur = candles[candles.length - 1] || { c: 50, bull: true };
  const bullRecent = recent.slice(-6).filter((k) => k.bull).length;
  const bearRecent = Math.max(0, recent.slice(-6).length - bullRecent);
  const posInRange = (cur.c - rLow) / Math.max(5, rHigh - rLow);
  const isBin = /bin|1m/i.test(style || '');

  // Micro RSI
  let gains = 0, losses = 0;
  for (let i = Math.max(1, candles.length - 8); i < candles.length; i++) {
    const d = candles[i].c - candles[i - 1].c;
    if (d > 0) gains += d; else losses -= d;
  }
  const chartRsi = losses < 0.01 ? (gains > 0 ? 85 : 50) : Number((100 - 100 / (1 + gains / losses)).toFixed(1));

  let signal = isBin ? 'WAIT ⏸ (Sideways)' : 'WAIT (Range)';
  let conf = 55;
  const rng = Math.max(5, rHigh - rLow);
  const hasPriorCeiling = bearRecent >= 1 && recent.slice(0, -2).some((k) => k.h >= rHigh - rng * 0.14);
  if (posInRange > 0.86 && cur.bull && hasPriorCeiling) {
    signal = isBin ? 'WAIT ⏸ (At Resistance)' : 'WAIT (Resistance Test)';
    conf = 58;
  } else if (cur.bull && bullRecent >= 4 && (!hasPriorCeiling || posInRange < 0.84)) {
    signal = isBin ? 'CALL ↗ (Up Bias)' : 'BUY (Bullish Bias)';
    conf = flashAnomaly ? 59 : 71;
  } else if (!cur.bull && bearRecent >= 4 && posInRange > 0.18) {
    signal = isBin ? 'PUT ↘ (Down Bias)' : 'SELL (Bearish Bias)';
    conf = flashAnomaly ? 59 : 71;
  }

  const leanRaw = 50 + (cur.bull ? 10 : -10) + (bullRecent - bearRecent) * 4 + (chartRsi > 53 ? 6 : chartRsi < 47 ? -6 : 0) + (posInRange > 0.84 ? -5 : posInRange < 0.16 ? 5 : 0);
  const upChance = Math.max(18, Math.min(84, Math.round(leanRaw)));
  const downChance = 100 - upChance;
  const directionBias = upChance >= 50 ? 'UP' : 'DOWN';
  const directCall = directionBias === 'UP' ? 'BUY / UPAR ↗' : 'SELL / NEECHE ↘';

  const resY = Number((0.17 + (1 - rHigh / 100) * 0.6).toFixed(2));
  const supY = Number((0.17 + (1 - rLow / 100) * 0.6).toFixed(2));
  const entryY = Number(Math.max(0.19, Math.min(0.75, 0.17 + (1 - cur.c / 100) * 0.6)).toFixed(2));

  return {
    ok: true,
    engine: 'browser-pixel-candle-ai',
    signal,
    directCall,
    directionBias,
    upChance,
    downChance,
    confidence: conf,
    candlesExtracted: candles.length,
    chartRsi,
    flashAnomaly,
    trend: bullRecent >= bearRecent ? 'Short-Term Bullish Push' : 'Short-Term Bearish Pull',
    patterns: [flashAnomaly ? 'Flash Spike Warning' : 'Candle Pixel Structure', posInRange > 0.85 ? 'Resistance Touch' : 'Range Swing'],
    entryZone: posInRange > 0.85 ? 'Resistance breakout ya rejection close par' : 'Next candle confirmation open',
    stopLoss: isBin ? '1-Min Expiry Close' : 'Nearest Swing ke bahar',
    takeProfit1: isBin ? '1m-2m Direction Hold' : '1 : 1.5 Target',
    takeProfit2: '1 : 2.5 Target',
    riskReward: isBin ? 'Fixed Payout' : '1 : 2.0',
    visualOverlay: { entryY, slY: Math.min(0.79, entryY + 0.11), tpY: Math.max(0.18, entryY - 0.16), resY, supY },
    checklist: ['Resistance touch par turant entry na lein', 'Max 1%-2% risk rakhein', 'Full price OCR ke liye Connect tab mein Free Gemini Key daalein'],
    explanation: `Seedha Verdict: ${directionBias === 'UP' ? 'UPAR (BUY / CALL)' : 'NEECHE (SELL / PUT)'} (${upChance}% Upar vs ${downChance}% Neeche) | ${candles.length} candles, RSI ${chartRsi}. ${bullRecent} Green vs ${bearRecent} Red recent.${flashAnomaly ? ' ⚠️ Sudden sharp spike detected!' : ''}`,
  };
}

export async function askMentorQuestion(question, context, language = 'Hinglish') {
  if (serverOnline) {
    return apiJson('/api/mentor/ask', { method: 'POST', body: JSON.stringify({ question, context, language }) });
  }
  const key = getLocalGeminiKey();
  if (key) {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' },
      body: JSON.stringify({
        model: 'gemini-3.8-flash',
        input: [{ type: 'text', text: `Reply concisely in honest ${language} as a trading mentor (never guarantee profit). Context: ${JSON.stringify(context)}. Question: ${question}` }],
      }),
    });
    const d = await res.json().catch(() => ({}));
    const txt = extractRestText(d);
    if (res.ok && txt) return { ok: true, engine: 'gemini-3.8-flash', answer: txt };
  }
  const vis = context?.vision || null;
  const scn = context?.scanner || context || {};
  const activeName = vis ? 'Uploaded Chart Screenshot' : (scn.symbol || 'Active Chart');
  const dCall = vis?.directCall || scn.directCall || 'BUY / UPAR ↗';
  const upCh = vis?.upChance ?? scn.upChance ?? 52;
  const dnCh = vis?.downChance ?? scn.downChance ?? (100 - upCh);
  const rsiVal = vis?.chartRsi ?? scn.rsi ?? 50;
  const q = question.toLowerCase();
  let answer;
  if (/^(hi|hello|hey|namaste|bhai)|kaise ho|kya haal/.test(q)) {
    answer = `Namaste! Main TradeNova AI hoon 👋. Abhi ${activeName} loaded hai (Verdict: ${dCall}, Upar ${upCh}% vs Neeche ${dnCh}%). Poochho: "Upar jayega ya neeche?" ya "Kitna paisa lagau?"`;
  } else if (/upar|niche|neeche|buy|sell|call|put|direction|karu|lu|batao/.test(q)) {
    answer = `${activeName} par abhi lean ${upCh >= 50 ? 'UPAR (BUY / CALL)' : 'NEECHE (SELL / PUT)'} ka hai (${upCh}% Upar vs ${dnCh}% Neeche, RSI ${rsiVal}). Next candle close confirm hone par chhote risk (1%-2%) se entry dekh sakte hain.${vis?.flashAnomaly ? ' ⚠️ OTC flash spike dikha hai — extra careful rahein!' : ''}`;
  } else if (/kitna|paisa|amount|capital|invest|lot|qty/.test(q)) {
    answer = 'Max 1%–2% Rule follow karein: ₹10,000 account par ek trade mein sirf ₹100–₹200 risk (ya 1m binary par ₹20–₹50). Loss recover karne ke liye kabhi double (Martingale) mat lagayein.';
  } else if (/stop|sl|loss/.test(q)) {
    answer = 'Stop-Loss (SL) hamesha swing low/high ke just bahar lagayein aur max 1%-2% risk per trade rakhein.';
  } else if (/breakout|fake/.test(q)) {
    answer = 'Fake breakout se bachne ke liye candle close + volume check karein, aur retest entry lein.';
  } else {
    answer = `${activeName}: ${dCall} (${upCh}% Upar / ${dnCh}% Neeche, RSI ${rsiVal}). Aap poochh sakte hain: "Upar jayega ya neeche?", "Kitna amount lagau?", ya "SL kahan rakhu?".`;
  }
  return { ok: true, engine: 'offline-mentor', answer };
}

export async function journalAction(payload = null) {
  if (serverOnline) {
    if (!payload) return apiJson('/api/journal');
    return apiJson('/api/journal', { method: 'POST', body: JSON.stringify(payload) });
  }
  let j = { balance: 10000, trades: [] };
  try { j = JSON.parse(localStorage.getItem(LS_JOURNAL) || 'null') || j; } catch {}
  if (payload?.action === 'open') {
    j.trades.unshift({ id: `tr_${Date.now().toString(36)}`, ...payload, sizeUsd: payload.sizeUsd || 500, status: 'OPEN', pnl: 0 });
  } else if (payload?.action === 'close') {
    const tr = j.trades.find((x) => x.id === payload.id && x.status === 'OPEN');
    if (tr) {
      const ex = Number(payload.exitPrice || tr.entry);
      const pct = tr.direction === 'SHORT' ? (tr.entry - ex) / tr.entry : (ex - tr.entry) / tr.entry;
      tr.pnl = Number((tr.sizeUsd * pct).toFixed(2));
      tr.status = 'CLOSED';
      j.balance = Number((j.balance + tr.pnl).toFixed(2));
    }
  } else if (payload?.action === 'reset') {
    j = { balance: 10000, trades: [] };
  }
  try { localStorage.setItem(LS_JOURNAL, JSON.stringify(j)); } catch {}
  return j;
}
