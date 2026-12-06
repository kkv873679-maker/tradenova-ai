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
    const prompt = `You are TradeNova Pro Analyst coaching a beginner in ${language} for ${style} trading. ${note || ''} Return STRICT JSON only: {"signal":"STRONG BUY|BUY|WAIT (NO TRADE)|SELL|STRONG SELL","confidence":75,"trend":"...","patterns":["..."],"entryZone":"...","stopLoss":"...","takeProfit1":"...","takeProfit2":"...","riskReward":"1 : 2.0","visualOverlay":{"entryY":0.5,"slY":0.62,"tpY":0.3,"resY":0.24,"supY":0.72},"checklist":["..."],"explanation":"..."}`;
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

  // Browser Offline Pixel Vision Fallback
  const c = document.createElement('canvas');
  c.width = 160; c.height = 120;
  const ctx = c.getContext('2d');
  ctx.drawImage(imgElement, 0, 0, 160, 120);
  const px = ctx.getImageData(0, 16, 140, 86).data;
  let bull = 0, bear = 0;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    if (g > r + 24 && g > b + 15 && g > 70) bull++;
    else if (r > g + 24 && r > b + 15 && r > 70) bear++;
  }
  const signal = bull > bear * 1.15 ? 'BUY (Bullish Bias)' : bear > bull * 1.15 ? 'SELL (Bearish Bias)' : 'WAIT (Consolidation)';
  return {
    ok: true,
    engine: 'browser-pixel-vision',
    signal,
    confidence: bull === bear ? 50 : 66,
    trend: bull >= bear ? 'Green Candle Dominance' : 'Red Candle Dominance',
    patterns: ['Pixel Momentum Scan', 'Visual Zone Mapping'],
    entryZone: 'Breakout candle close ke baad entry karein',
    stopLoss: 'Nearest Swing Low/High ke bahar',
    takeProfit1: '1 : 1.5 Target',
    takeProfit2: '1 : 2.5 Target',
    riskReward: '1 : 2.0',
    visualOverlay: { entryY: 0.5, slY: bull >= bear ? 0.64 : 0.36, tpY: bull >= bear ? 0.28 : 0.72, resY: 0.22, supY: 0.76 },
    checklist: ['Candle close ka wait karein', '1%-2% se zyada risk na lein', 'Stop-Loss zaroor lagayein'],
    explanation: `Offline Browser Scanner: ${bull} green vs ${bear} red candle pixels detect hue. Exact chart price levels & candlestick patterns padhne ke liye Connect tab mein GEMINI_API_KEY daalein.`,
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
        input: [{ type: 'text', text: `Reply concisely in honest ${language} as a trading mentor (no fake guarantees). Context: ${JSON.stringify(context)}. Question: ${question}` }],
      }),
    });
    const d = await res.json().catch(() => ({}));
    const txt = extractRestText(d);
    if (res.ok && txt) return { ok: true, engine: 'gemini-3.8-flash', answer: txt };
  }
  const q = question.toLowerCase();
  const answer = q.includes('stop') || q.includes('sl')
    ? 'Stop-Loss (SL) hamesha swing low/high ke just bahar lagayein. Max 1%-2% risk per trade rakhein.'
    : q.includes('breakout')
      ? 'Fake breakout se bachne ke liye candle close + volume check karein, aur retest entry lein.'
      : 'Rule: Higher timeframe trend dekhein, Support/Resistance mark karein, aur 1:2 Risk-Reward ke saath paper trade se practice karein.';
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
