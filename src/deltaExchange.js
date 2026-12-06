'use strict';

const crypto = require('node:crypto');

const DELTA_ENV_BASE = {
  india: 'https://api.india.delta.exchange',
  global: 'https://api.delta.exchange',
  testnet: 'https://testnet-api.delta.exchange',
};

const PRODUCT_CACHE = new Map();

function getDeltaBase(env = 'india') {
  return DELTA_ENV_BASE[String(env || 'india').toLowerCase()] || DELTA_ENV_BASE.india;
}

function normalizeDeltaSymbol(symbol = 'BTCUSDT') {
  const s = String(symbol || 'BTCUSD').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.endsWith('USDT')) return `${s.slice(0, -4)}USD`;
  if (s === 'NIFTY50' || s === 'BANKNIFTY' || s === 'XAUUSD') return 'BTCUSD';
  return s || 'BTCUSD';
}

function signDeltaRequest(apiSecret, method, timestamp, pathWithQuery, bodyStr = '') {
  const payload = `${String(method).toUpperCase()}${timestamp}${pathWithQuery}${bodyStr}`;
  return crypto.createHmac('sha256', String(apiSecret || '')).update(payload).digest('hex');
}

async function deltaRequest(env, method, apiPath, { query = '', body = null, apiKey = '', apiSecret = '' } = {}) {
  const base = getDeltaBase(env);
  const q = query ? (query.startsWith('?') ? query : `?${query}`) : '';
  const bodyStr = body ? JSON.stringify(body) : '';
  const pathWithQuery = `${apiPath}${q}`;
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'TradeNova-AI/1.1.3',
  };

  if (bodyStr) headers['Content-Type'] = 'application/json';
  if (apiKey && apiSecret) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    headers['api-key'] = apiKey.trim();
    headers.timestamp = timestamp;
    headers.signature = signDeltaRequest(apiSecret.trim(), method, timestamp, pathWithQuery, bodyStr);
  }

  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(`${base}${pathWithQuery}`, {
      method: method.toUpperCase(),
      headers,
      body: bodyStr || undefined,
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      const msg = data?.error?.code || data?.error?.message || data?.message || `Delta HTTP ${res.status}`;
      throw new Error(String(msg));
    }
    return data.result !== undefined ? data.result : data;
  } finally {
    clearTimeout(tm);
  }
}

async function fetchDeltaTicker(env = 'india', symbol = 'BTCUSD') {
  const sym = normalizeDeltaSymbol(symbol);
  return deltaRequest(env, 'GET', `/v2/tickers/${encodeURIComponent(sym)}`);
}

async function fetchDeltaCandles(env = 'india', symbol = 'BTCUSD', interval = '15m', limit = 120) {
  const sym = normalizeDeltaSymbol(symbol);
  const resSecMap = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
  const stepSec = resSecMap[interval] || 900;
  const endSec = Math.floor(Date.now() / 1000) + 3600;
  const startSec = endSec - limit * stepSec - 3600;
  const query = `?resolution=${encodeURIComponent(interval)}&symbol=${encodeURIComponent(sym)}&start=${startSec}&end=${endSec}`;
  const raw = await deltaRequest(env, 'GET', '/v2/history/candles', { query });
  if (!Array.isArray(raw) || raw.length < 30) throw new Error(`Insufficient Delta candles for ${sym}`);
  return raw
    .map((k) => ({
      t: Number(k.time) * 1000,
      o: Number(k.open),
      h: Number(k.high),
      l: Number(k.low),
      c: Number(k.close),
      v: Number(k.volume || 0),
    }))
    .sort((a, b) => a.t - b.t)
    .slice(-limit);
}

async function getDeltaProductId(env = 'india', symbol = 'BTCUSD') {
  const sym = normalizeDeltaSymbol(symbol);
  const key = `${env}:${sym}`;
  if (PRODUCT_CACHE.has(key)) return PRODUCT_CACHE.get(key);
  const prod = await deltaRequest(env, 'GET', `/v2/products/${encodeURIComponent(sym)}`);
  if (!prod?.id) throw new Error(`Product ID not found for ${sym}`);
  PRODUCT_CACHE.set(key, prod.id);
  return prod.id;
}

async function getDeltaAccount(env, apiKey, apiSecret) {
  if (!apiKey || !apiSecret) throw new Error('Delta API Key aur Secret dono daalein.');
  const [balances, orders] = await Promise.all([
    deltaRequest(env, 'GET', '/v2/wallet/balances', { apiKey, apiSecret }),
    deltaRequest(env, 'GET', '/v2/orders', { query: '?state=open', apiKey, apiSecret }).catch(() => []),
  ]);
  return { env, balances: Array.isArray(balances) ? balances : [], openOrders: Array.isArray(orders) ? orders : [] };
}

async function placeDeltaOrder(env, apiKey, apiSecret, opts) {
  if (!apiKey || !apiSecret) throw new Error('Delta API Key aur Secret Connect tab mein save karein.');
  const side = String(opts.side || '').toLowerCase();
  if (!['buy', 'sell'].includes(side)) throw new Error('Order side buy ya sell hona chahiye.');
  const size = Math.max(1, Math.round(Number(opts.size || 1)));
  const productId = await getDeltaProductId(env, opts.symbol || 'BTCUSD');
  const orderType = opts.orderType === 'limit_order' ? 'limit_order' : 'market_order';
  const payload = { product_id: productId, size, side, order_type: orderType };
  if (orderType === 'limit_order' && opts.limitPrice) {
    payload.limit_price = String(opts.limitPrice);
  }
  return deltaRequest(env, 'POST', '/v2/orders', { body: payload, apiKey, apiSecret });
}

async function cancelAllDeltaOrders(env, apiKey, apiSecret) {
  if (!apiKey || !apiSecret) throw new Error('Delta API Key aur Secret Connect tab mein save karein.');
  return deltaRequest(env, 'DELETE', '/v2/orders/all', { apiKey, apiSecret });
}

module.exports = {
  DELTA_ENV_BASE,
  getDeltaBase,
  normalizeDeltaSymbol,
  signDeltaRequest,
  fetchDeltaTicker,
  fetchDeltaCandles,
  getDeltaProductId,
  getDeltaAccount,
  placeDeltaOrder,
  cancelAllDeltaOrders,
};
