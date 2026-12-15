'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const tmpData = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'tradenova-test-'));
process.env.TRADENOVA_DATA_DIR = tmpData;

const { startServer } = require('../server');
const { analyzeCandlesConfluence, generatePracticeCandles } = require('../src/indicators');
const { formatDeltaError, normalizeDeltaSymbol, signDeltaRequest } = require('../src/deltaExchange');

let server;
let baseUrl;

test.before(async () => {
  server = await startServer(0);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((r) => server.close(r));
  fs.rmSync(tmpData, { recursive: true, force: true });
});

test('health, CSS no-store header, and confluence indicator math work cleanly', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.app, 'TradeNova AI');
  assert.equal(data.version, '1.1.13');

  const cssRes = await fetch(`${baseUrl}/css/app.css?v=1.1.13`);
  assert.equal(cssRes.status, 200);
  assert.ok(cssRes.headers.get('cache-control').includes('no-store'));

  // Settings tab must be removed from public/index.html per user request
  const htmlRes = await fetch(`${baseUrl}/`);
  const htmlTxt = await htmlRes.text();
  assert.equal(htmlTxt.includes('tabSettings'), false);
  assert.equal(htmlTxt.includes('data-icon="settings"'), false);

  // Browser engine.js runtime check (catches any ReferenceError in public/js/engine.js)
  const engSrc = require('node:fs').readFileSync(path.join(__dirname, '../public/js/engine.js'), 'utf8').replace(/^export\s+/gm, '') + '\nmodule.exports = { analyzeCandlesClient, generatePracticeCandlesClient };';
  const engMod = { exports: {} };
  new Function('module', 'exports', engSrc)(engMod, engMod.exports);
  const clRes = engMod.exports.analyzeCandlesClient(engMod.exports.generatePracticeCandlesClient('BTCUSDT', '15m', 90), 'BTCUSDT', '15m');
  assert.ok(clRes.price > 0 && ['BULLISH', 'BEARISH', 'NEUTRAL'].includes(clRes.smc.bias));
  assert.equal(clRes.criteriaBreakdown.length, 8);
  assert.equal(clRes.futureProjection.length, 5);
  assert.ok(clRes.measuredSetup.rrRatio > 0);
  const scanOut = analyzeCandlesConfluence(generatePracticeCandles('BTCUSDT', '15m', 120), 'BTCUSDT', '15m');
  assert.equal(scanOut.criteriaBreakdown.length, 8);
  assert.equal(scanOut.futureProjection.length, 5);
  assert.ok(typeof scanOut.backtest.winRate === 'number');

  // Best Trade multi-pair ranker endpoint
  const bestRes = await fetch(`${baseUrl}/api/market/best?interval=15m`);
  const bestJson = await bestRes.json();
  assert.equal(bestRes.status, 200);
  assert.equal(bestJson.ok, true);
  assert.ok(Array.isArray(bestJson.picks) && bestJson.picks.length >= 1);
  assert.ok(bestJson.best && bestJson.best.symbol);
  if (bestJson.picks.some((p) => p.direction !== 'NEUTRAL')) {
    assert.notEqual(bestJson.best.direction, 'NEUTRAL');
  }

  // Delta Exchange signature parity across Node Crypto and WebCrypto SubtleCrypto
  assert.equal(normalizeDeltaSymbol('BTCUSDT'), 'BTCUSD');
  const sig = signDeltaRequest('test-secret', 'GET', '1700000000', '/v2/wallet/balances', '');
  assert.equal(sig.length, 64);
  const enc = new TextEncoder();
  const wKey = await globalThis.crypto.subtle.importKey('raw', enc.encode('test-secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const wBuf = await globalThis.crypto.subtle.sign('HMAC', wKey, enc.encode('GET1700000000/v2/wallet/balances'));
  const webSig = Array.from(new Uint8Array(wBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(webSig, sig);

  const candles = generatePracticeCandles('BTCUSDT', '15m', 90);
  const analysis = analyzeCandlesConfluence(candles, 'BTCUSDT', '15m');
  assert.ok(['STRONG BUY', 'BUY', 'WAIT (NO TRADE)', 'SELL', 'STRONG SELL'].includes(analysis.signal));
  assert.ok(['STRONG SETUP', 'GOOD SETUP', 'CHOPPY • LOW RISK ONLY'].includes(analysis.setupGrade));
  assert.equal(typeof analysis.metrics.volRatio, 'number');
  assert.ok(/BUY|SELL/.test(analysis.directCall));
  assert.ok(analysis.smc && ['BULLISH', 'BEARISH', 'NEUTRAL'].includes(analysis.smc.bias));
  assert.ok(Array.isArray(analysis.smc.orderBlocks) && Array.isArray(analysis.smc.fvgs));
  assert.equal(analysis.upChance + analysis.downChance, 100);
  assert.ok(analysis.tradeSetup.stopLoss > 0 && analysis.tradeSetup.takeProfit1 > 0);
});

test('screenshot offline vision analyzer, mentor coach, and paper journal endpoints work', async () => {
  // Generate tiny valid PNG chart screenshot via Python PIL cleanly in memory
  const b64Img = execFileSync('python3', [
    '-c',
    'import io, base64; from PIL import Image, ImageDraw; img=Image.new("RGB",(240,180),(11,14,20)); d=ImageDraw.Draw(img); d.rectangle([40,100,60,140],fill=(14,203,129)); d.rectangle([80,80,100,120],fill=(14,203,129)); d.rectangle([120,55,140,95],fill=(14,203,129)); d.rectangle([160,35,180,75],fill=(14,203,129)); buf=io.BytesIO(); img.save(buf,format="PNG"); print("data:image/png;base64,"+base64.b64encode(buf.getvalue()).decode())',
  ]).toString().trim();

  const vis = await fetch(`${baseUrl}/api/vision/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: b64Img, style: 'Intraday', language: 'Hinglish' }),
  });
  const visData = await vis.json();
  assert.equal(vis.status, 200);
  assert.equal(visData.ok, true);
  assert.ok(visData.signal.includes('BUY'));

  const bin = await fetch(`${baseUrl}/api/vision/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: b64Img, style: 'Binary 1m', language: 'Hinglish' }),
  });
  const binData = await bin.json();
  assert.equal(bin.status, 200);
  assert.equal(binData.ok, true);
  assert.ok(binData.candlesExtracted >= 3);
  assert.equal(typeof binData.chartRsi, 'number');
  assert.equal(typeof binData.flashAnomaly, 'boolean');
  assert.ok(/CALL|PUT/.test(binData.signal));
  assert.ok(binData.setupGrade && !binData.signal.includes('NO CLEAR SETUP'));
  assert.ok(/BUY|SELL/.test(binData.directCall));
  assert.equal(binData.upChance + binData.downChance, 100);

  const mntChat = await fetch(`${baseUrl}/api/mentor/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'bhai upar jayega ya neeche buy karu?', context: { vision: binData } }),
  });
  const mntChatData = await mntChat.json();
  assert.equal(mntChat.status, 200);
  assert.ok(/UPAR|NEECHE/.test(mntChatData.answer));

  const mnt = await fetch(`${baseUrl}/api/mentor/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Stop-Loss kahan lagayein?' }),
  });
  const mntData = await mnt.json();
  assert.equal(mnt.status, 200);
  assert.ok(mntData.answer.length > 20);

  const openRes = await fetch(`${baseUrl}/api/journal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'open', symbol: 'BTCUSDT', direction: 'LONG', entry: 90000, stopLoss: 88000, takeProfit: 94000, sizeUsd: 1000 }),
  });
  const jData = await openRes.json();
  assert.equal(openRes.status, 200);
  assert.ok(jData.trades.length >= 1);
  assert.equal(jData.balance, 999000);

  await fetch(`${baseUrl}/api/journal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'open', symbol: 'ETHUSDT', direction: 'SHORT', entry: 3500, stopLoss: 3600, takeProfit: 3300, sizeUsd: 999000 }),
  });
  const afterAllIn = await (await fetch(`${baseUrl}/api/journal`)).json();
  assert.equal(afterAllIn.balance, 0);

  // Opening a trade when balance is 0 must reject with HTTP 400
  const zeroBlocked = await fetch(`${baseUrl}/api/journal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'open', symbol: 'BTCUSDT', direction: 'LONG', entry: 90000, sizeUsd: 100 }),
  });
  assert.equal(zeroBlocked.status, 400);

  const closeAllRes = await fetch(`${baseUrl}/api/journal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'close_all', prices: { BTCUSDT: 91800, ETHUSDT: 3430 } }),
  });
  const closeAllData = await closeAllRes.json();
  assert.equal(closeAllRes.status, 200);
  assert.equal(closeAllData.closedCount, 2);
  assert.equal(closeAllData.trades.filter((t) => t.status === 'OPEN').length, 0);
  assert.ok(closeAllData.balance > 1000000);

  // Excessive size > balance must reject with HTTP 400
  const overBal = await fetch(`${baseUrl}/api/journal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'open', symbol: 'BTCUSDT', direction: 'LONG', entry: 90000, sizeUsd: 1e35 }),
  });
  assert.equal(overBal.status, 400);

  // Direct Reset $0 clears trades and sets balance to 0
  const resetZeroRes = await fetch(`${baseUrl}/api/journal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'reset_zero' }),
  });
  const resetZeroData = await resetZeroRes.json();
  assert.equal(resetZeroRes.status, 200);
  assert.equal(resetZeroData.balance, 0);
  assert.equal(resetZeroData.trades.length, 0);

  const resetRes = await fetch(`${baseUrl}/api/journal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'reset' }),
  });
  const resetData = await resetRes.json();
  assert.equal(resetData.balance, 1000000);

  // Leverage + closeReason support check: $1000 at 5x with +2% price move = +$100 profit
  const levOpen = await (await fetch(`${baseUrl}/api/journal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'open', symbol: 'DOGEUSDT', direction: 'LONG', entry: 0.1, stopLoss: 0.095, takeProfit: 0.102, sizeUsd: 1000, leverage: 5 }),
  })).json();
  assert.equal(levOpen.balance, 999000);
  const levClose = await (await fetch(`${baseUrl}/api/journal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'close', id: levOpen.trades[0].id, exitPrice: 0.102, closeReason: '🎯 TP Hit' }),
  })).json();
  assert.equal(levClose.trades[0].pnl, 100);
  assert.equal(levClose.trades[0].closeReason, '🎯 TP Hit');
  assert.equal(levClose.balance, 1000100);

  await fetch(`${baseUrl}/api/journal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'reset' }),
  });

  // Live Delta Order & Cancel All safety guards require explicit confirmed === true
  const deltaBlocked = await fetch(`${baseUrl}/api/delta/order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: 'BTCUSD', side: 'buy', size: 1 }),
  });
  assert.equal(deltaBlocked.status, 400);

  const cancelAllBlocked = await fetch(`${baseUrl}/api/delta/cancel_all`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(cancelAllBlocked.status, 400);

  // Error-handling regression checks: upstream/validation errors must never return raw HTTP 500
  assert.match(formatDeltaError('insufficient_margin'), /wallet balance|Demo/i);

  const deltaBadKey = await fetch(`${baseUrl}/api/delta/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deltaEnv: 'india', deltaApiKey: 'badkey', deltaApiSecret: 'badsec' }),
  });
  const deltaBadJson = await deltaBadKey.json();
  assert.equal(deltaBadKey.status, 400);
  assert.equal(deltaBadJson.ok, false);
  assert.ok(deltaBadJson.error.length > 10);

  const visionBadImg = await fetch(`${baseUrl}/api/vision/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: 'data:image/png;base64,' + Buffer.from('not-a-valid-png-bytes-payload-for-test-only').toString('base64') }),
  });
  const visionBadJson = await visionBadImg.json();
  assert.equal(visionBadImg.status, 400);
  assert.equal(visionBadJson.ok, false);

  const badJsonRes = await fetch(`${baseUrl}/api/scan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{broken-json',
  });
  assert.equal(badJsonRes.status, 400);
});
