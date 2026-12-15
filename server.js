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
const { DEMO_START_BALANCE, applyJournalAction } = require('./src/journal');
const {
  cancelAllDeltaOrders,
  fetchDeltaCandles,
  fetchDeltaTicker,
  formatDeltaError,
  getDeltaAccount,
  normalizeDeltaSymbol,
  placeDeltaOrder,
} = require('./src/deltaExchange');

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
        const err = new Error('Payload too large');
        err.statusCode = 413;
        return reject(err);
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const s = Buffer.concat(chunks).toString('utf8').trim();
        resolve(s ? JSON.parse(s) : {});
      } catch {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function runPythonVision(args, creds = '') {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    if (typeof creds === 'string' && creds) {
      env.GEMINI_API_KEY = creds;
    } else if (creds && typeof creds === 'object') {
      if (creds.geminiApiKey) env.GEMINI_API_KEY = creds.geminiApiKey;
      if (creds.openaiApiKey) env.OPENAI_API_KEY = creds.openaiApiKey;
      if (creds.claudeApiKey) env.ANTHROPIC_API_KEY = creds.claudeApiKey;
    }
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
  const deltaPairs = new Set([
    'BTCUSD', 'BTCUSDT', 'ETHUSD', 'ETHUSDT', 'SOLUSD', 'SOLUSDT',
    'BNBUSD', 'BNBUSDT', 'XRPUSD', 'XRPUSDT', 'DOGEUSD', 'DOGEUSDT',
    'ADAUSD', 'ADAUSDT', 'AVAXUSD', 'AVAXUSDT',
  ]);

  if (deltaPairs.has(sym)) {
    try {
      const candles = await fetchDeltaCandles('india', sym, intv, limit);
      return { source: 'live-delta', symbol: sym, interval: intv, candles };
    } catch {
      // Fall back to Binance or offline practice candles
    }
    try {
      const binSym = sym.endsWith('USDT') ? sym : `${sym.replace(/USD$/, '')}USDT`;
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 2400);
      const url = `https://api.binance.com/api/v3/klines?symbol=${binSym}&interval=${intv}&limit=${limit}`;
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
      const parsed = JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf8'));
      if (parsed.balance === 10000 && (!parsed.trades || !parsed.trades.length)) {
        parsed.balance = DEMO_START_BALANCE;
      }
      return parsed;
    }
  } catch {
    // ignore
  }
  return { balance: DEMO_START_BALANCE, trades: [] };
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
      version: '1.1.13',
      hasGeminiKey: Boolean(s.geminiApiKey),
      hasOpenaiKey: Boolean(s.openaiApiKey),
      hasClaudeKey: Boolean(s.claudeApiKey),
      hasDeltaKey: Boolean(s.deltaApiKey && s.deltaApiSecret),
      aiProvider: s.aiProvider,
      deltaEnv: s.deltaEnv,
    });
  }

  if (pathname === '/api/settings' && req.method === 'GET') {
    const s = loadSettings();
    return sendJson(res, 200, {
      ok: true,
      hasGeminiKey: Boolean(s.geminiApiKey),
      maskedKey: maskApiKey(s.geminiApiKey),
      hasOpenaiKey: Boolean(s.openaiApiKey),
      maskedOpenaiKey: maskApiKey(s.openaiApiKey),
      hasClaudeKey: Boolean(s.claudeApiKey),
      maskedClaudeKey: maskApiKey(s.claudeApiKey),
      hasDeltaKey: Boolean(s.deltaApiKey && s.deltaApiSecret),
      maskedDeltaKey: maskApiKey(s.deltaApiKey),
      aiProvider: s.aiProvider,
      deltaEnv: s.deltaEnv,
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
      hasOpenaiKey: Boolean(saved.openaiApiKey),
      maskedOpenaiKey: maskApiKey(saved.openaiApiKey),
      hasClaudeKey: Boolean(saved.claudeApiKey),
      maskedClaudeKey: maskApiKey(saved.claudeApiKey),
      hasDeltaKey: Boolean(saved.deltaApiKey && saved.deltaApiSecret),
      maskedDeltaKey: maskApiKey(saved.deltaApiKey),
      aiProvider: saved.aiProvider,
      deltaEnv: saved.deltaEnv,
      defaultStyle: saved.defaultStyle,
      language: saved.language,
    });
  }

  const sendDeltaError = (err) => {
    const code = err?.statusCode === 502 || err?.statusCode === 504 ? err.statusCode : 400;
    return sendJson(res, code, { ok: false, error: formatDeltaError(err?.message || err) });
  };

  if (pathname === '/api/settings/test' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const s = loadSettings();
    const creds = {
      geminiApiKey: (body.geminiApiKey || s.geminiApiKey || '').trim(),
      openaiApiKey: (body.openaiApiKey || s.openaiApiKey || '').trim(),
      claudeApiKey: (body.claudeApiKey || s.claudeApiKey || '').trim(),
    };
    const prov = String(body.aiProvider || s.aiProvider || 'auto').toLowerCase();
    if (!creds.geminiApiKey && !creds.openaiApiKey && !creds.claudeApiKey) {
      return sendJson(res, 400, { ok: false, error: 'Enter a Gemini, OpenAI, or Claude API key first.' });
    }
    try {
      const out = await runPythonVision(['test-key', '--provider', prov], creds);
      return sendJson(res, 200, out);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/market/klines' && req.method === 'GET') {
    try {
      const sym = urlObj.searchParams.get('symbol') || 'BTCUSDT';
      const interval = urlObj.searchParams.get('interval') || '15m';
      const data = await fetchLiveKlines(sym, interval, 120);
      const analysis = analyzeCandlesConfluence(data.candles, data.symbol, data.interval);
      return sendJson(res, 200, { ok: true, ...data, analysis });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || 'Could not load market klines' });
    }
  }

  if (pathname === '/api/market/best' && req.method === 'GET') {
    try {
      const interval = urlObj.searchParams.get('interval') || '15m';
      const scanSyms = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT'];
      const settled = await Promise.allSettled(scanSyms.map((s) => fetchLiveKlines(s, interval, 120)));
      const picks = [];
      settled.forEach((resItem) => {
        if (resItem.status !== 'fulfilled') return;
        const d = resItem.value;
        const a = analyzeCandlesConfluence(d.candles, d.symbol, d.interval);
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
      const top = picks.slice(0, 4).map(({ candles, analysis, ...summary }) => summary);
      return sendJson(res, 200, {
        ok: true,
        interval,
        scannedCount: picks.length,
        best: picks[0] || null,
        picks: top,
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || 'Multi-pair scan failed' });
    }
  }

  if (pathname === '/api/scan' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const candles = Array.isArray(body.candles) ? body.candles : null;
      const sym = body.symbol || 'BTCUSDT';
      const interval = body.interval || '15m';
      const data = candles && candles.length >= 30
        ? { source: body.source || 'custom', symbol: sym, interval, candles }
        : await fetchLiveKlines(sym, interval, 120);
      const analysis = analyzeCandlesConfluence(data.candles, data.symbol, data.interval);
      return sendJson(res, 200, { ok: true, source: data.source, analysis });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || 'Scan failed' });
    }
  }

  if (pathname === '/api/vision/analyze' && req.method === 'POST') {
    const body = await readJsonBody(req, 12 * 1024 * 1024);
    const b64Raw = String(body.imageBase64 || '');
    const m = /^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/.exec(b64Raw);
    const pureB64 = m ? m[2] : b64Raw;
    const imgBuf = pureB64 ? Buffer.from(pureB64, 'base64') : Buffer.alloc(0);
    if (!pureB64 || imgBuf.length < 32) {
      return sendJson(res, 400, { ok: false, error: 'Valid PNG/JPEG chart screenshot upload karein.' });
    }
    const ext = m && m[1].includes('jpeg') ? '.jpg' : '.png';
    const tmpImg = path.join(UPLOADS_DIR, `chart_${Date.now().toString(36)}${ext}`);
    fs.writeFileSync(tmpImg, imgBuf);
    try {
      const s = loadSettings();
      const result = await runPythonVision(
        [
          'analyze',
          '--image', tmpImg,
          '--style', String(body.style || s.defaultStyle || 'Binary 1m'),
          '--language', String(body.language || s.language || 'Hinglish'),
          '--note', String(body.note || ''),
          '--provider', String(body.provider || s.aiProvider || 'auto'),
        ],
        s
      );
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: `Chart image read nahi ho payi: ${err.message}` });
    } finally {
      fs.rmSync(tmpImg, { force: true });
    }
  }

  if (pathname === '/api/mentor/ask' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const q = String(body.question || '').trim();
    if (!q) return sendJson(res, 400, { ok: false, error: 'Question required' });
    try {
      const s = loadSettings();
      const out = await runPythonVision(
        [
          'mentor',
          '--question', q,
          '--context', JSON.stringify(body.context || {}),
          '--language', String(body.language || s.language || 'Hinglish'),
          '--provider', String(body.provider || s.aiProvider || 'auto'),
        ],
        s
      );
      return sendJson(res, 200, out);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || 'AI Mentor error' });
    }
  }

  if (pathname === '/api/delta/ticker' && req.method === 'GET') {
    try {
      const sym = normalizeDeltaSymbol(urlObj.searchParams.get('symbol') || 'BTCUSD');
      const env = urlObj.searchParams.get('env') || loadSettings().deltaEnv || 'india';
      const ticker = await fetchDeltaTicker(env, sym);
      return sendJson(res, 200, { ok: true, symbol: sym, env, ticker });
    } catch (err) {
      return sendDeltaError(err);
    }
  }

  if (pathname === '/api/delta/account' && req.method === 'GET') {
    try {
      const s = loadSettings();
      const acc = await getDeltaAccount(s.deltaEnv, s.deltaApiKey, s.deltaApiSecret);
      return sendJson(res, 200, { ok: true, ...acc });
    } catch (err) {
      return sendDeltaError(err);
    }
  }

  if (pathname === '/api/delta/test' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const s = loadSettings();
      const env = body.deltaEnv || s.deltaEnv || 'india';
      const key = body.deltaApiKey || s.deltaApiKey;
      const sec = body.deltaApiSecret || s.deltaApiSecret;
      const acc = await getDeltaAccount(env, key, sec);
      return sendJson(res, 200, { ok: true, env, balanceCount: acc.balances.length, balances: acc.balances });
    } catch (err) {
      return sendDeltaError(err);
    }
  }

  if (pathname === '/api/delta/order' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      if (body.confirmed !== true) {
        return sendJson(res, 400, { ok: false, error: 'Explicit order confirmation required before placing live Delta order.' });
      }
      const s = loadSettings();
      const order = await placeDeltaOrder(body.deltaEnv || s.deltaEnv, s.deltaApiKey, s.deltaApiSecret, body);
      return sendJson(res, 200, { ok: true, order });
    } catch (err) {
      return sendDeltaError(err);
    }
  }

  if (pathname === '/api/delta/cancel_all' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      if (body.confirmed !== true) {
        return sendJson(res, 400, { ok: false, error: 'Explicit confirmation required before cancelling all open Delta orders.' });
      }
      const s = loadSettings();
      const resDelta = await cancelAllDeltaOrders(body.deltaEnv || s.deltaEnv, s.deltaApiKey, s.deltaApiSecret, body);
      return sendJson(res, 200, { ok: true, result: resDelta });
    } catch (err) {
      return sendDeltaError(err);
    }
  }

  if (pathname === '/api/journal' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, ...readJournal() });
  }

  if (pathname === '/api/journal' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const j = readJournal();
      const { closedCount } = applyJournalAction(j, body, DEMO_START_BALANCE);
      if (body.action !== 'close_all' || closedCount > 0) writeJournal(j);
      return sendJson(res, 200, { ok: true, closedCount, ...j });
    } catch (err) {
      return sendJson(res, Number(err?.statusCode) || 400, { ok: false, error: err?.message || 'Journal update failed' });
    }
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
      const code = Number(err?.statusCode) || 500;
      sendJson(res, code, { ok: false, error: err?.message || 'Server error' });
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
