import { analyzeCandlesClient, generatePracticeCandlesClient } from './engine.js';
export { analyzeCandlesClient, generatePracticeCandlesClient };

const LS_KEY = 'tradenova_gemini_key';
const LS_PROVIDERS = 'tradenova_ai_providers';
const LS_DELTA = 'tradenova_delta_creds';
const LS_JOURNAL = 'tradenova_paper_journal';
const DEMO_START = 1000000;
const DELTA_BASES = {
  india: 'https://api.india.delta.exchange',
  global: 'https://api.delta.exchange',
  testnet: 'https://testnet-api.delta.exchange',
};
const locProto = typeof location !== 'undefined' ? location.protocol : '';
const locPort = typeof location !== 'undefined' ? location.port : '';
const locHost = typeof location !== 'undefined' ? location.hostname : '';
const isHttp = locProto === 'http:' || locProto === 'https:';
export let API_BASE = isHttp && locPort === '4700' ? '' : 'http://127.0.0.1:4700';
let serverOnline = false;

export function isServerOnline() { return serverOnline; }
export function getLocalGeminiKey() { try { return (localStorage.getItem(LS_KEY) || '').trim(); } catch { return ''; } }
export function setLocalGeminiKey(k) { try { localStorage.setItem(LS_KEY, String(k || '').trim()); } catch {} }
export function getLocalProviders() {
  try { return JSON.parse(localStorage.getItem(LS_PROVIDERS) || '{}') || {}; } catch { return {}; }
}
export function setLocalProviders(obj) {
  try { localStorage.setItem(LS_PROVIDERS, JSON.stringify({ ...getLocalProviders(), ...obj })); } catch {}
}
export function getLocalDeltaCreds() {
  try { return JSON.parse(localStorage.getItem(LS_DELTA) || '{}') || {}; } catch { return {}; }
}
export function setLocalDeltaCreds(obj) {
  const next = { env: 'india', ...getLocalDeltaCreds(), ...obj };
  try { localStorage.setItem(LS_DELTA, JSON.stringify(next)); } catch {}
  return next;
}

export async function signDeltaHmacHex(secret, payload) {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey('raw', enc.encode(String(secret || '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(String(payload || '')));
  return Array.from(new Uint8Array(sigBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatDeltaError(raw) {
  const txt = String(raw || 'Delta Exchange error').trim();
  const low = txt.toLowerCase();
  if (low.includes('insufficient_margin') || low.includes('insufficient_balance')) {
    return 'Delta wallet balance 0 / kam hai — Live order ke liye Delta Exchange mein funds add karein ya "$1M Demo Account" mode chunein.';
  }
  if (low.includes('ip_blocked') || low.includes('ip_not_whitelisted') || low.includes('unauthorized_ip')) {
    return 'Delta API Key par aapka abhi ka IP whitelist nahi hai — Delta India API settings mein IP whitelist karein.';
  }
  if (low.includes('invalid_api_key') || low.includes('bad_signature') || low.includes('signature') || low.includes('api_key')) {
    return 'Delta API Key ya Secret galat/expired hai — Connect tab mein apni keys check karein.';
  }
  if (low.includes('bad_schema') || low.includes('validation')) {
    return `Delta order format invalid hai (${txt}).`;
  }
  if (low.includes('timeout') || low.includes('abort')) {
    return 'Delta Exchange server time-out ho gaya — dobara try karein.';
  }
  return txt;
}

async function deltaDirectRequest(method, apiPath, query = '', body = null) {
  const creds = getLocalDeltaCreds();
  const base = DELTA_BASES[creds.env] || DELTA_BASES.india;
  const q = query ? (query.startsWith('?') ? query : `?${query}`) : '';
  const bodyStr = body !== null && body !== undefined ? JSON.stringify(body) : '';
  const pathWithQuery = `${apiPath}${q}`;
  const url = `${base}${pathWithQuery}`;
  const isPrivate = !apiPath.startsWith('/v2/products') && !apiPath.startsWith('/v2/tickers') && !apiPath.startsWith('/v2/history');
  let apiKey = '', signature = '', timestamp = '';
  if (isPrivate) {
    if (!creds.apiKey || !creds.apiSecret) throw new Error('Connect tab mein apni Delta API Key aur Secret save karein.');
    apiKey = creds.apiKey.trim();
    timestamp = String(Math.floor(Date.now() / 1000));
    signature = await signDeltaHmacHex(creds.apiSecret.trim(), `${method.toUpperCase()}${timestamp}${pathWithQuery}${bodyStr}`);
  }
  let status = 0, data = {};
  if (typeof globalThis.TradeNovaNative?.deltaCall === 'function') {
    const raw = JSON.parse(globalThis.TradeNovaNative.deltaCall(url, method.toUpperCase(), apiKey, signature, timestamp, bodyStr));
    status = raw.status;
    try { data = JSON.parse(raw.body || '{}'); } catch {}
  } else {
    const headers = { Accept: 'application/json' };
    if (bodyStr) headers['Content-Type'] = 'application/json';
    if (isPrivate) { headers['api-key'] = apiKey; headers.timestamp = timestamp; headers.signature = signature; }
    const res = await fetch(url, { method: method.toUpperCase(), headers, body: bodyStr || undefined });
    status = res.status;
    data = await res.json().catch(() => ({}));
  }
  if (status < 200 || status >= 300 || data.success === false) {
    const rawCode = data?.error?.code || data?.error?.message || data?.message || `Delta HTTP ${status}`;
    throw new Error(formatDeltaError(rawCode));
  }
  return data.result !== undefined ? data.result : data;
}

export async function deltaApi(path, method = 'GET', body = null) {
  if (serverOnline) {
    return apiJson(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  }
  const creds = getLocalDeltaCreds();
  if (path === '/api/delta/account') {
    const [balances, orders] = await Promise.all([
      deltaDirectRequest('GET', '/v2/wallet/balances'),
      deltaDirectRequest('GET', '/v2/orders', '?state=open').catch(() => []),
    ]);
    return { ok: true, env: creds.env || 'india', balances: Array.isArray(balances) ? balances : [], openOrders: Array.isArray(orders) ? orders : [] };
  }
  if (path === '/api/delta/order' && body) {
    if (body.confirmed !== true) throw new Error('Explicit confirmation required.');
    const rawSym = String(body.symbol || 'BTCUSD').toUpperCase();
    const sym = rawSym.endsWith('USDT') ? `${rawSym.slice(0, -4)}USD` : rawSym;
    const prod = await deltaDirectRequest('GET', `/v2/products/${encodeURIComponent(sym)}`);
    if (!prod?.id) throw new Error(`Product ID not found for ${sym}`);
    const payload = {
      product_id: prod.id,
      size: Math.max(1, Math.round(Number(body.size || 1))),
      side: String(body.side || 'buy').toLowerCase(),
      order_type: body.orderType === 'limit_order' ? 'limit_order' : 'market_order',
      ...(body.orderType === 'limit_order' && body.limitPrice ? { limit_price: String(body.limitPrice) } : {}),
    };
    const order = await deltaDirectRequest('POST', '/v2/orders', '', payload);
    return { ok: true, order };
  }
  if (path === '/api/delta/cancel_all' && body) {
    if (body.confirmed !== true) throw new Error('Explicit confirmation required.');
    const open = await deltaDirectRequest('GET', '/v2/orders', '?state=open');
    const list = Array.isArray(open) ? open : [];
    if (!list.length) {
      return { ok: true, result: { cancelledCount: 0, skipped: true, message: 'Delta Exchange par koi open order nahi hai.' } };
    }
    const productIds = [...new Set(list.map((o) => Number(o.product_id)).filter((id) => Number.isFinite(id) && id > 0))];
    const results = [];
    if (productIds.length) {
      for (const pid of productIds) {
        results.push(await deltaDirectRequest('DELETE', '/v2/orders/all', `?product_id=${pid}`));
      }
    } else {
      results.push(await deltaDirectRequest('DELETE', '/v2/orders/all', ''));
    }
    return { ok: true, result: { cancelledCount: list.length, productIds, results } };
  }
  throw new Error(`Unsupported offline endpoint: ${path}`);
}

export async function checkServerHealth() {
  const candidates = [];
  if (isHttp && locHost !== 'tradenova.local') candidates.push('');
  if (locHost !== 'kkv873679-maker.github.io') candidates.push('http://127.0.0.1:4700');
  for (const base of new Set(candidates)) {
    try {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 450);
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

export async function scanBestPerfectTrades(interval = '15m') {
  if (serverOnline) {
    return apiJson(`/api/market/best?interval=${encodeURIComponent(interval)}`);
  }
  const syms = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT'];
  const settled = await Promise.allSettled(syms.map((s) => fetchMarketAndScan(s, interval)));
  const picks = [];
  settled.forEach((r) => {
    if (r.status !== 'fulfilled' || !r.value?.analysis) return;
    const d = r.value;
    const a = d.analysis;
    const btRate = a.backtest?.winRate ?? 50;
    const dirConv = Math.max(a.upChance || 50, a.downChance || 50);
    const perfectScore = Number(((a.direction !== 'NEUTRAL' ? 40 : 0) + dirConv + (a.criteriaPassed || 0) * 3 + (btRate - 50) * 0.2).toFixed(1));
    picks.push({
      symbol: d.symbol,
      interval: d.interval,
      source: d.source,
      price: a.price,
      signal: a.signal,
      directCall: a.directCall,
      direction: a.direction,
      confidence: a.confidence,
      upChance: a.upChance,
      downChance: a.downChance,
      criteriaPassed: a.criteriaPassed,
      criteriaTotal: a.criteriaTotal,
      measuredSetup: a.measuredSetup,
      backtest: a.backtest,
      tradeSetup: a.tradeSetup,
      perfectScore,
      candles: d.candles,
      analysis: a,
    });
  });
  picks.sort((a, b) => b.perfectScore - a.perfectScore);
  return {
    ok: true,
    interval,
    scannedCount: picks.length,
    best: picks[0] || null,
    picks: picks.slice(0, 4).map(({ candles, analysis, ...rest }) => rest),
  };
}

export async function fetchMarketAndScan(symbol = 'BTCUSDT', interval = '15m') {
  if (serverOnline) {
    return apiJson(`/api/market/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}`);
  }
  const sym = String(symbol || 'BTCUSDT').toUpperCase();
  const deltaPairs = new Set([
    'BTCUSD', 'BTCUSDT', 'ETHUSD', 'ETHUSDT', 'SOLUSD', 'SOLUSDT',
    'BNBUSD', 'BNBUSDT', 'XRPUSD', 'XRPUSDT', 'DOGEUSD', 'DOGEUSDT',
    'ADAUSD', 'ADAUSDT', 'AVAXUSD', 'AVAXUSDT',
  ]);
  if (deltaPairs.has(sym)) {
    const dSym = sym.endsWith('USDT') ? `${sym.slice(0, -4)}USD` : sym;
    const stepMap = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
    const step = stepMap[interval] || 900;
    const end = Math.floor(Date.now() / 1000) + 3600;
    const start = end - 100 * step - 3600;
    try {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 2400);
      const r = await fetch(`https://api.india.delta.exchange/v2/history/candles?resolution=${interval}&symbol=${dSym}&start=${start}&end=${end}`, { signal: ctrl.signal });
      clearTimeout(tm);
      if (r.ok) {
        const j = await r.json();
        const raw = j?.result || [];
        if (Array.isArray(raw) && raw.length >= 30) {
          const candles = raw.map((k) => ({ t: +k.time * 1000, o: +k.open, h: +k.high, l: +k.low, c: +k.close, v: +(k.volume || 0) })).sort((a, b) => a.t - b.t);
          return { source: 'live-delta', symbol, interval, candles, analysis: analyzeCandlesClient(candles, symbol, interval) };
        }
      }
    } catch {}
    try {
      const binSym = sym.endsWith('USDT') ? sym : `${sym.replace(/USD$/, '')}USDT`;
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 2000);
      const r = await fetch(`https://api.binance.com/api/v3/klines?symbol=${binSym}&interval=${interval}&limit=100`, { signal: ctrl.signal });
      clearTimeout(tm);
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
  return testActiveAiKey('gemini', { geminiApiKey: keyOverride });
}

export async function testActiveAiKey(provider = 'auto', keys = {}) {
  const prov = String(provider || 'auto').toLowerCase();
  if (serverOnline) {
    return apiJson('/api/settings/test', {
      method: 'POST',
      body: JSON.stringify({ aiProvider: prov, ...keys }),
    });
  }
  const lp = getLocalProviders();
  const gemK = (keys.geminiApiKey || getLocalGeminiKey()).trim();
  const oaiK = (keys.openaiApiKey || lp.openaiApiKey || '').trim();
  const cldK = (keys.claudeApiKey || lp.claudeApiKey || '').trim();

  if (prov === 'claude' || (prov === 'auto' && cldK)) {
    if (!cldK) throw new Error('Anthropic Claude API Key (sk-ant-...) pehle daalein');
    const { ok, status, d } = await aiPostJson('https://api.anthropic.com/v1/messages', { 'x-api-key': cldK, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, {
      model: 'claude-sonnet-4-20250514', max_tokens: 16, messages: [{ role: 'user', content: 'Reply OK.' }],
    });
    if (!ok) throw new Error(d?.error?.message || `Claude HTTP ${status}`);
    const txt = (d?.content || []).map((c) => c.text || '').join('').trim() || 'OK';
    return { ok: true, model: 'claude-sonnet-4-20250514', reply: txt };
  }
  if (prov === 'openai' || (prov === 'auto' && oaiK)) {
    if (!oaiK) throw new Error('OpenAI ChatGPT Key (sk-...) pehle daalein');
    const { ok, status, d } = await aiPostJson('https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${oaiK}` }, {
      model: 'gpt-4o-mini', max_tokens: 16, messages: [{ role: 'user', content: 'Reply OK.' }],
    });
    if (!ok) throw new Error(d?.error?.message || `OpenAI HTTP ${status}`);
    return { ok: true, model: 'gpt-4o-mini', reply: (d?.choices?.[0]?.message?.content || 'OK').trim() };
  }
  if (!gemK) throw new Error('Koi AI API Key daalein (ya Pixel-Candle AI free chalayein)');
  const { ok, status, d } = await aiPostJson('https://generativelanguage.googleapis.com/v1beta/interactions', { 'x-goog-api-key': gemK, 'Api-Revision': '2026-05-20' }, {
    model: 'gemini-3.8-flash', input: [{ type: 'text', text: 'Reply OK.' }],
  });
  if (!ok) throw new Error(d?.error?.message || `Gemini HTTP ${status}`);
  return { ok: true, model: 'gemini-3.8-flash', reply: extractRestText(d) || 'OK' };
}

async function aiPostJson(url, headers, bodyObj) {
  const bodyStr = JSON.stringify(bodyObj);
  if (typeof globalThis.TradeNovaNative?.aiPost === 'function') {
    const raw = JSON.parse(globalThis.TradeNovaNative.aiPost(url, JSON.stringify(headers), bodyStr));
    let d = {};
    try { d = JSON.parse(raw.body || '{}'); } catch {}
    return { ok: raw.status >= 200 && raw.status < 300, status: raw.status, d };
  }
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: bodyStr });
  const d = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, d };
}

export async function analyzeChartScreenshot({ imageBase64, style, language, note, provider = 'auto', imgElement }) {
  if (serverOnline) {
    return apiJson('/api/vision/analyze', {
      method: 'POST',
      body: JSON.stringify({ imageBase64, style, language, note, provider }),
    });
  }
  const lp = getLocalProviders();
  const prov = (provider || lp.aiProvider || 'auto').toLowerCase();
  const gemK = getLocalGeminiKey(), oaiK = (lp.openaiApiKey || '').trim(), cldK = (lp.claudeApiKey || '').trim();
  const pureB64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
  const mime = (/^data:([^;]+);/.exec(imageBase64) || [])[1] || 'image/png';
  const prompt = `You are TradeNova Pro Analyst coaching a beginner in ${language} for ${style} trading. ${note || ''} Return STRICT JSON only: {"signal":"STRONG BUY|BUY|CALL ↗|PUT ↘|SELL|STRONG SELL","setupGrade":"STRONG SETUP|GOOD SETUP|CHOPPY • LOW BET ONLY","directCall":"BUY / UPAR ↗|SELL / NEECHE ↘","directionBias":"UP|DOWN","upChance":65,"downChance":35,"confidence":75,"trend":"...","patterns":["..."],"entryZone":"...","stopLoss":"...","takeProfit1":"...","takeProfit2":"...","riskReward":"1 : 2.0","visualOverlay":{"entryY":0.5,"slY":0.62,"tpY":0.3,"resY":0.24,"supY":0.72},"checklist":["..."],"explanation":"..."}`;

  if (prov !== 'offline') {
    if ((prov === 'auto' || prov === 'claude') && cldK) {
      try {
        const { ok, d } = await aiPostJson('https://api.anthropic.com/v1/messages', { 'x-api-key': cldK, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, {
          model: 'claude-sonnet-4-20250514', max_tokens: 900,
          messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime, data: pureB64 } }, { type: 'text', text: prompt }] }],
        });
        const txt = (d?.content || []).map((c) => c.text || '').join('');
        const m = txt.match(/\{[\s\S]*\}/);
        if (ok && m) return { ok: true, engine: 'claude-sonnet-4-20250514', ...JSON.parse(m[0]) };
      } catch {}
    }
    if ((prov === 'auto' || prov === 'openai') && oaiK) {
      try {
        const { ok, d } = await aiPostJson('https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${oaiK}` }, {
          model: 'gpt-4o-mini', max_tokens: 900,
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:${mime};base64,${pureB64}` } }] }],
        });
        const txt = d?.choices?.[0]?.message?.content || '';
        const m = txt.match(/\{[\s\S]*\}/);
        if (ok && m) return { ok: true, engine: 'gpt-4o-mini', ...JSON.parse(m[0]) };
      } catch {}
    }
    if ((prov === 'auto' || prov === 'gemini') && gemK) {
      try {
        const { ok, d } = await aiPostJson('https://generativelanguage.googleapis.com/v1beta/interactions', { 'x-goog-api-key': gemK, 'Api-Revision': '2026-05-20' }, {
          model: 'gemini-3.8-flash', input: [{ type: 'image', data: pureB64, mime_type: mime }, { type: 'text', text: prompt }],
        });
        const raw = extractRestText(d);
        const m = raw.match(/\{[\s\S]*\}/);
        if (ok && m) return { ok: true, engine: 'gemini-3.8-flash', ...JSON.parse(m[0]) };
      } catch {}
    }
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
      const span = highP - lowP;
      const o = bull ? midP - span * 0.3 : midP + span * 0.3;
      const cVal = bull ? midP + span * 0.3 : midP - span * 0.3;
      candles.push({ o, h: highP, l: lowP, c: cVal, bull, span });
    }
  }

  const closes = candles.length ? candles.map((k) => k.c) : [50, 50];
  const emaFn = (arr, per) => { let e = arr[0], k = 2 / (per + 1); for (let i = 1; i < arr.length; i++) e = arr[i] * k + e * (1 - k); return e; };
  const ema5 = emaFn(closes, 5), ema13 = emaFn(closes, 13);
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

  // 4-Factor Pixel Confluence
  let leanRaw = 50;
  leanRaw += (cur.c > ema5 && ema5 >= ema13) ? 10 : (cur.c < ema5 && ema5 <= ema13) ? -10 : (ema5 >= ema13 ? 4 : -4);
  const last3 = recent.slice(-3);
  const b3 = last3.filter((k) => k.bull).length;
  leanRaw += (b3 - (last3.length - b3)) * 4.5 + (cur.bull ? 5 : -5);
  leanRaw += chartRsi < 30 ? 9 : chartRsi > 72 ? -9 : chartRsi > 53 ? 5 : chartRsi < 47 ? -5 : 0;
  const rng = Math.max(5, rHigh - rLow);
  const hasPriorCeiling = bearRecent >= 1 && recent.slice(0, -2).some((k) => k.h >= rHigh - rng * 0.14);
  if (posInRange > 0.86 && hasPriorCeiling) leanRaw -= 8;
  else if (posInRange < 0.16 && bullRecent >= 1) leanRaw += 8;

  const upChance = Math.max(16, Math.min(86, Math.round(leanRaw)));
  const downChance = 100 - upChance;
  const directionBias = upChance >= 50 ? 'UP' : 'DOWN';
  const directCall = directionBias === 'UP' ? 'BUY / UPAR ↗' : 'SELL / NEECHE ↘';

  const edge = Math.abs(upChance - 50);
  const setupGrade = edge >= 18 ? 'STRONG SETUP' : edge >= 8 ? 'GOOD SETUP' : 'CHOPPY • LOW BET ONLY';
  const signal = edge >= 18
    ? (isBin ? (directionBias === 'UP' ? 'STRONG CALL ↗' : 'STRONG PUT ↘') : (directionBias === 'UP' ? 'STRONG BUY' : 'STRONG SELL'))
    : edge >= 8
      ? (isBin ? (directionBias === 'UP' ? 'CALL ↗ (Next Candle)' : 'PUT ↘ (Next Candle)') : (directionBias === 'UP' ? 'BUY (Uptrend Lean)' : 'SELL (Downtrend Lean)'))
      : (isBin ? (directionBias === 'UP' ? 'CALL ↗ (Low Risk Only)' : 'PUT ↘ (Low Risk Only)') : (directionBias === 'UP' ? 'BUY (Weak Lean)' : 'SELL (Weak Lean)'));
  const conf = Math.max(51, Math.min(84, 50 + edge * 2 - (flashAnomaly ? 7 : 0)));
  const emaTrend = ema5 >= ema13 ? 'EMA5 > EMA13 (Up)' : 'EMA5 < EMA13 (Down)';

  const resY = Number((0.17 + (1 - rHigh / 100) * 0.6).toFixed(2));
  const supY = Number((0.17 + (1 - rLow / 100) * 0.6).toFixed(2));
  const entryY = Number(Math.max(0.19, Math.min(0.75, 0.17 + (1 - cur.c / 100) * 0.6)).toFixed(2));

  return {
    ok: true,
    engine: 'browser-pixel-ai-v2',
    signal,
    setupGrade,
    emaTrend,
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

export async function askMentorQuestion(question, context, language = 'Hinglish', provider = 'auto') {
  if (serverOnline) {
    return apiJson('/api/mentor/ask', { method: 'POST', body: JSON.stringify({ question, context, language, provider }) });
  }
  const lp = getLocalProviders();
  const prov = (provider || lp.aiProvider || 'auto').toLowerCase();
  const gemK = getLocalGeminiKey(), oaiK = (lp.openaiApiKey || '').trim(), cldK = (lp.claudeApiKey || '').trim();
  const promptTxt = `Reply concisely in honest ${language} as a trading mentor + Smart Money Concepts coach (never guarantee profit). Include BOS/CHoCH, Order Blocks, Entry, Stop-Loss & Risk if present in context.\nContext: ${JSON.stringify(context)}\nQuestion: ${question}`;

  if (prov !== 'offline') {
    if ((prov === 'auto' || prov === 'claude') && cldK) {
      try {
        const { ok, d } = await aiPostJson('https://api.anthropic.com/v1/messages', { 'x-api-key': cldK, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, {
          model: 'claude-sonnet-4-20250514', max_tokens: 550, messages: [{ role: 'user', content: promptTxt }],
        });
        const txt = (d?.content || []).map((c) => c.text || '').join('').trim();
        if (ok && txt) return { ok: true, engine: 'claude-sonnet-4-20250514', answer: txt };
      } catch {}
    }
    if ((prov === 'auto' || prov === 'openai') && oaiK) {
      try {
        const { ok, d } = await aiPostJson('https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${oaiK}` }, {
          model: 'gpt-4o-mini', max_tokens: 550, messages: [{ role: 'user', content: promptTxt }],
        });
        const txt = (d?.choices?.[0]?.message?.content || '').trim();
        if (ok && txt) return { ok: true, engine: 'gpt-4o-mini', answer: txt };
      } catch {}
    }
    if ((prov === 'auto' || prov === 'gemini') && gemK) {
      try {
        const { ok, d } = await aiPostJson('https://generativelanguage.googleapis.com/v1beta/interactions', { 'x-goog-api-key': gemK, 'Api-Revision': '2026-05-20' }, {
          model: 'gemini-3.8-flash', input: [{ type: 'text', text: promptTxt }],
        });
        const txt = extractRestText(d);
        if (ok && txt) return { ok: true, engine: 'gemini-3.8-flash', answer: txt };
      } catch {}
    }
  }
  const vis = context?.vision || null;
  const scn = context?.scanner || context || {};
  const activeName = vis ? 'Uploaded Chart Screenshot' : (scn.symbol || 'Active Chart');
  const dCall = vis?.directCall || scn.directCall || 'BUY / UPAR ↗';
  const upCh = vis?.upChance ?? scn.upChance ?? 52;
  const dnCh = vis?.downChance ?? scn.downChance ?? (100 - upCh);
  const rsiVal = vis?.chartRsi ?? scn.rsi ?? 50;
  const smcEv = scn?.smc?.lastEvent ? `${scn.smc.lastEvent.type} (${scn.smc.lastEvent.dir} @ ${scn.smc.lastEvent.level})` : 'Consolidation';
  const obTxt = (scn?.smc?.orderBlocks || []).slice(-1).map((o) => `${o.dir === 'bull' ? 'Demand OB+' : 'Supply OB-'} [${o.lo}-${o.hi}]`).join('') || 'Support/Resistance';
  const setup = scn?.tradeSetup || {};
  const q = question.toLowerCase();
  let answer;
  if (/^(hi|hello|hey|namaste|bhai)|kaise ho|kya haal/.test(q)) {
    answer = `Namaste! Main TradeNova Smart Money AI hoon 👋. Abhi ${activeName} par ${dCall} (${upCh}% Upar vs ${dnCh}% Neeche, SMC: ${smcEv}) active hai. Poochho: "Sabse best trade kya ho sakta hai?"`;
  } else if (/best|poora|pura|sabse|kya ho sakta|setup/.test(q)) {
    answer = `${activeName} — Sabse Best Safe Setup Plan:\n• Direction: ${dCall} (${upCh}% Upar / ${dnCh}% Neeche)\n• Smart Money Structure: ${smcEv} | Key Zone: ${obTxt}\n• Entry: ${setup.entry || 'Candle Close'} | SL: ${setup.stopLoss || 'Swing bahar'} | Target: ${setup.takeProfit1 || '1:1.5'} / ${setup.takeProfit2 || '1:2.5'}\n• Risk Rule: Max 1%–2% capital; zabardasti bina confirmation trade na lein!`;
  } else if (/upar|niche|neeche|buy|sell|call|put|direction|karu|lu|batao/.test(q)) {
    answer = `${activeName} par abhi lean ${upCh >= 50 ? 'UPAR (BUY / CALL)' : 'NEECHE (SELL / PUT)'} ka hai (${upCh}% Upar vs ${dnCh}% Neeche, RSI ${rsiVal}, SMC ${smcEv}). Next candle close + ${obTxt} confirm hone par max 1%-2% risk se trade lein.${vis?.flashAnomaly ? ' ⚠️ OTC flash spike dikha — extra careful rahein!' : ''}`;
  } else if (/kitna|paisa|amount|capital|invest|lot|qty/.test(q)) {
    answer = 'Max 1%–2% Rule follow karein: Demo $1M par $1,000–$5,000 test karein, aur real capital ka sirf 1%–2% risk lein. Loss recover karne ke liye kabhi Martingale (double) mat lagayein.';
  } else if (/stop|sl|loss/.test(q)) {
    answer = `Stop-Loss (SL) hamesha Order Block (${obTxt}) ya nearest swing low/high ke bahar lagayein (${setup.stopLoss || 'Swing outside'}).`;
  } else if (/breakout|fake|smc|order block|fvg/.test(q)) {
    answer = `Active Smart Money reading: ${smcEv}, ${obTxt}. Fake breakout se bachne ke liye candle close + Liquidity Sweep ke baad hi entry lein!`;
  } else {
    answer = `${activeName}: ${dCall} (${upCh}% Upar / ${dnCh}% Neeche, SMC: ${smcEv}, RSI ${rsiVal}). Poochhein: "Sabse best trade kya ho sakta hai?", "Upar jayega ya neeche?", ya Claude API Key Connect tab mein daalein!`;
  }
  return { ok: true, engine: 'smart-money-mentor', answer };
}

export async function journalAction(payload = null) {
  if (serverOnline) {
    if (!payload) return apiJson('/api/journal');
    return apiJson('/api/journal', { method: 'POST', body: JSON.stringify(payload) });
  }
  let j = { balance: DEMO_START, trades: [] };
  try {
    const raw = JSON.parse(localStorage.getItem(LS_JOURNAL) || 'null');
    if (raw) {
      j = raw;
      if (j.balance === 10000 && (!j.trades || !j.trades.length)) j.balance = DEMO_START;
    }
  } catch {}
  j.balance = Number.isFinite(Number(j.balance)) ? Math.max(0, Number(j.balance)) : DEMO_START;
  const closeRec = (tr, exitRaw, closeReason = '') => {
    const ex = Number(exitRaw || tr.entry);
    const lev = Math.min(25, Math.max(1, Number(tr.leverage || 1)));
    const pct = tr.direction === 'SHORT' ? (tr.entry - ex) / tr.entry : (ex - tr.entry) / tr.entry;
    const rawPnl = Number((tr.sizeUsd * lev * pct).toFixed(2));
    tr.pnl = Number.isFinite(rawPnl) ? rawPnl : 0;
    tr.exitPrice = ex;
    tr.status = 'CLOSED';
    if (closeReason) tr.closeReason = String(closeReason);
    if (tr.marginDeducted) {
      j.balance = Number((j.balance + Math.max(0, Number((tr.sizeUsd + tr.pnl).toFixed(2)))).toFixed(2));
    } else {
      j.balance = Math.max(0, Number((j.balance + tr.pnl).toFixed(2)));
    }
  };
  let closedCount = 0;
  if (payload?.action === 'open') {
    const sizeUsd = Number(payload.sizeUsd || 0);
    const entry = Number(payload.entry || 0);
    const leverage = Math.min(25, Math.max(1, Math.round(Number(payload.leverage || 1))));
    if (!Number.isFinite(sizeUsd) || sizeUsd <= 0) throw new Error('Trade amount $0 se bada daalein.');
    if (!Number.isFinite(entry) || entry <= 0) throw new Error('Valid entry price chahiye.');
    if (j.balance <= 0) throw new Error('Demo balance $0 hai — naya trade lagane ke liye "Reset $1M" dabaein.');
    if (sizeUsd > j.balance) throw new Error(`Trade amount ($${sizeUsd.toLocaleString('en-US')}) bache Demo balance ($${j.balance.toLocaleString('en-US')}) se zyada hai! "MAX" chip dabaein.`);
    j.balance = Number(Math.max(0, j.balance - sizeUsd).toFixed(2));
    j.trades.unshift({ id: `tr_${Date.now().toString(36)}`, ...payload, entry, sizeUsd, leverage, marginDeducted: true, status: 'OPEN', pnl: 0 });
  } else if (payload?.action === 'close') {
    const tr = j.trades.find((x) => x.id === payload.id && x.status === 'OPEN');
    if (tr) { closeRec(tr, payload.exitPrice, payload.closeReason || ''); closedCount = 1; }
  } else if (payload?.action === 'close_all') {
    const priceMap = payload.prices && typeof payload.prices === 'object' ? payload.prices : {};
    j.trades.forEach((tr) => {
      if (tr.status === 'OPEN') {
        closeRec(tr, priceMap[tr.symbol] || payload.exitPrice || tr.entry);
        closedCount++;
      }
    });
  } else if (payload?.action === 'reset_zero') {
    j = { balance: 0, trades: [] };
  } else if (payload?.action === 'reset') {
    const target = payload.balance !== undefined ? Number(payload.balance) : DEMO_START;
    j = { balance: Number.isFinite(target) ? Math.max(0, Number(target.toFixed(2))) : DEMO_START, trades: [] };
  }
  try { localStorage.setItem(LS_JOURNAL, JSON.stringify(j)); } catch {}
  return { ...j, closedCount };
}
