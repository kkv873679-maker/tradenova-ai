'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  AI_DIR,
  JOURNAL_PATH,
  PUBLIC_DIR,
  UPLOADS_DIR,
  loadSettings,
  maskApiKey,
  saveSettings,
} = require('./src/config');
const { analyzeCandlesConfluence, generatePracticeCandles } = require('./src/indicators');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Filename',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        return reject(new Error('Payload too large'));
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const s = Buffer.concat(chunks).toString('utf8').trim();
        resolve(s ? JSON.parse(s) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function runPythonVision(args, apiKey = '') {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    if (apiKey) env.GEMINI_API_KEY = apiKey;
    const child = spawn('python3', [path.join(AI_DIR, 'chart_vision.py'), ...args], { env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      const last = stdout.trim().split('\n').filter(Boolean).pop() || '';
      let parsed = null;
      try { parsed = JSON.parse(last); } catch { parsed = null; }
      if (code === 0 && parsed && parsed.ok !== false) return resolve(parsed);
      reject(new Error((parsed && parsed.error) || stderr.trim().slice(-350) || `Worker failed (${code})`));
    });
  });
}

async function fetchLiveKlines(symbol = 'BTCUSDT', interval = '15m', limit = 120) {
  const sym = String(symbol || 'BTCUSDT').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const intv = ['1m', '5m', '15m', '1h', '4h', '1d'].includes(interval) ? interval : '15m';
  const cryptoPairs = new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT']);

  if (cryptoPairs.has(sym)) {
    try {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 3500);
      const url = `https://api.binance.com/api/v3/klines?symbol=${sym}&interval=${intv}&limit=${limit}`;
      const r = await fetch(url, { signal: ctrl.signal });
      clearTimeout(tm);
      if (r.ok) {
        const raw = await r.json();
        if (Array.isArray(raw) && raw.length >= 30) {
          const candles = raw.map((k) => ({
            t: Number(k[0]),
            o: Number(k[1]),
            h: Number(k[2]),
            l: Number(k[3]),
            c: Number(k[4]),
            v: Number(k[5]),
          }));
          return { source: 'live-binance', symbol: sym, interval: intv, candles };
        }
      }
    } catch {
      // Fallback cleanly to practice data when offline
    }
  }
  return {
    source: 'practice-simulator',
    symbol: sym,
    interval: intv,
    candles: generatePracticeCandles(sym, intv, limit),
  };
}

function readJournal() {
  try {
    if (fs.existsSync(JOURNAL_PATH)) {
      return JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf8'));
    }
  } catch {
    // ignore
  }
  return { balance: 10000, trades: [] };
}

function writeJournal(data) {
  fs.writeFileSync(JOURNAL_PATH, JSON.stringify(data, null, 2));
}

function serveStaticFile(res, filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return false;
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store, must-revalidate',
    'Access-Control-Allow-Origin': '*',
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

async function handleApi(req, res, pathname, urlObj) {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});

  if (pathname === '/api/health' && req.method === 'GET') {
    const s = loadSettings();
    return sendJson(res, 200, {
      ok: true,
      app: 'TradeNova AI',
      version: '1.0.0',
      hasGeminiKey: Boolean(s.geminiApiKey),
    });
  }

  if (pathname === '/api/settings' && req.method === 'GET') {
    const s = loadSettings();
    return sendJson(res, 200, {
      hasGeminiKey: Boolean(s.geminiApiKey),
      maskedKey: maskApiKey(s.geminiApiKey),
      defaultStyle: s.defaultStyle,
      language: s.language,
    });
  }

  if (pathname === '/api/settings' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const saved = saveSettings(body);
    return sendJson(res, 200, {
      ok: true,
      hasGeminiKey: Boolean(saved.geminiApiKey),
      maskedKey: maskApiKey(saved.geminiApiKey),
      defaultStyle: saved.defaultStyle,
      language: saved.language,
    });
  }

  if (pathname === '/api/settings/test' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const s = loadSettings();
    const key = (body.geminiApiKey || s.geminiApiKey || '').trim();
    if (!key) return sendJson(res, 400, { ok: false, error: 'Enter a GEMINI_API_KEY first.' });
    try {
      const out = await runPythonVision(['test-key'], key);
      return sendJson(res, 200, out);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/market/klines' && req.method === 'GET') {
    const sym = urlObj.searchParams.get('symbol') || 'BTCUSDT';
    const interval = urlObj.searchParams.get('interval') || '15m';
    const data = await fetchLiveKlines(sym, interval, 120);
    const analysis = analyzeCandlesConfluence(data.candles, data.symbol, data.interval);
    return sendJson(res, 200, { ok: true, ...data, analysis });
  }

  if (pathname === '/api/scan' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const candles = Array.isArray(body.candles) ? body.candles : null;
    const sym = body.symbol || 'BTCUSDT';
    const interval = body.interval || '15m';
    const data = candles && candles.length >= 30
      ? { source: body.source || 'custom', symbol: sym, interval, candles }
      : await fetchLiveKlines(sym, interval, 120);
    const analysis = analyzeCandlesConfluence(data.candles, data.symbol, data.interval);
    return sendJson(res, 200, { ok: true, source: data.source, analysis });
  }

  if (pathname === '/api/vision/analyze' && req.method === 'POST') {
    const body = await readJsonBody(req, 12 * 1024 * 1024);
    const b64Raw = String(body.imageBase64 || '');
    const m = /^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/.exec(b64Raw);
    const pureB64 = m ? m[2] : b64Raw;
    if (!pureB64) return sendJson(res, 400, { error: 'Screenshot image is required' });
    const ext = m && m[1].includes('jpeg') ? '.jpg' : '.png';
    const tmpImg = path.join(UPLOADS_DIR, `chart_${Date.now().toString(36)}${ext}`);
    fs.writeFileSync(tmpImg, Buffer.from(pureB64, 'base64'));
    try {
      const s = loadSettings();
      const result = await runPythonVision(
        [
          'analyze',
          '--image', tmpImg,
          '--style', String(body.style || s.defaultStyle || 'Intraday'),
          '--language', String(body.language || s.language || 'Hinglish'),
          '--note', String(body.note || ''),
        ],
        s.geminiApiKey
      );
      return sendJson(res, 200, result);
    } finally {
      fs.rmSync(tmpImg, { force: true });
    }
  }

  if (pathname === '/api/mentor/ask' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const q = String(body.question || '').trim();
    if (!q) return sendJson(res, 400, { error: 'Question required' });
    const s = loadSettings();
    const out = await runPythonVision(
      [
        'mentor',
        '--question', q,
        '--context', JSON.stringify(body.context || {}),
        '--language', String(body.language || s.language || 'Hinglish'),
      ],
      s.geminiApiKey
    );
    return sendJson(res, 200, out);
  }

  if (pathname === '/api/journal' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, ...readJournal() });
  }

  if (pathname === '/api/journal' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const j = readJournal();
    if (body.action === 'open') {
      const trade = {
        id: `tr_${Date.now().toString(36)}`,
        symbol: body.symbol,
        direction: body.direction || 'LONG',
        entry: Number(body.entry),
        stopLoss: Number(body.stopLoss),
        takeProfit: Number(body.takeProfit),
        sizeUsd: Number(body.sizeUsd || 500),
        status: 'OPEN',
        pnl: 0,
        createdAt: new Date().toISOString(),
      };
      j.trades.unshift(trade);
      writeJournal(j);
    } else if (body.action === 'close') {
      const tr = j.trades.find((x) => x.id === body.id && x.status === 'OPEN');
      if (tr) {
        const exitPrice = Number(body.exitPrice || tr.entry);
        const pct = tr.direction === 'SHORT'
          ? (tr.entry - exitPrice) / tr.entry
          : (exitPrice - tr.entry) / tr.entry;
        tr.pnl = Number((tr.sizeUsd * pct).toFixed(2));
        tr.exitPrice = exitPrice;
        tr.status = 'CLOSED';
        tr.closedAt = new Date().toISOString();
        j.balance = Number((j.balance + tr.pnl).toFixed(2));
        writeJournal(j);
      }
    } else if (body.action === 'reset') {
      j.balance = 10000;
      j.trades = [];
      writeJournal(j);
    }
    return sendJson(res, 200, { ok: true, ...j });
  }

  return sendJson(res, 404, { error: `Unknown endpoint: ${pathname}` });
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://localhost');
      const pathname = urlObj.pathname;
      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, pathname, urlObj);
        return;
      }
      const cleanRel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.replace(/^\/+/, ''));
      const resolved = path.resolve(PUBLIC_DIR, cleanRel);
      if (resolved.startsWith(PUBLIC_DIR) && serveStaticFile(res, resolved)) return;
      if (serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'))) return;
      res.writeHead(404);
      res.end('Not found');
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Server error' });
    }
  });
}

async function startServer(port = Number(process.env.PORT || 4700)) {
  const server = createServer();
  return new Promise((resolve) => {
    server.listen(port, '0.0.0.0', () => {
      console.log(`TradeNova AI running at http://127.0.0.1:${server.address().port}`);
      resolve(server);
    });
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { createServer, startServer };
