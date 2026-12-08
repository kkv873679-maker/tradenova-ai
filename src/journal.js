'use strict';

const DEMO_START_BALANCE = 1000000;

function makeBadReq(msg) {
  const err = new Error(msg);
  err.statusCode = 400;
  return err;
}

/**
 * Mutate paper trading journal state in-place with strict margin deduction & zero-floor safety.
 * @param {{ balance: number, trades: Array }} journal
 * @param {object} body
 * @param {number} defaultBalance
 * @returns {{ closedCount: number }}
 */
function applyJournalAction(journal, body = {}, defaultBalance = DEMO_START_BALANCE) {
  if (!Array.isArray(journal.trades)) journal.trades = [];
  journal.balance = Number.isFinite(Number(journal.balance)) ? Math.max(0, Number(journal.balance)) : defaultBalance;

  const closeTradeObj = (tr, exitPriceRaw, closeReason = '') => {
    const exitPrice = Number(exitPriceRaw || tr.entry);
    const lev = Math.min(25, Math.max(1, Number(tr.leverage || 1)));
    const pct = tr.direction === 'SHORT' ? (tr.entry - exitPrice) / tr.entry : (exitPrice - tr.entry) / tr.entry;
    const rawPnl = Number((tr.sizeUsd * lev * pct).toFixed(2));
    tr.pnl = Number.isFinite(rawPnl) ? rawPnl : 0;
    tr.exitPrice = exitPrice;
    tr.status = 'CLOSED';
    if (closeReason) tr.closeReason = String(closeReason);
    tr.closedAt = new Date().toISOString();
    if (tr.marginDeducted) {
      const returned = Math.max(0, Number((tr.sizeUsd + tr.pnl).toFixed(2)));
      journal.balance = Number((journal.balance + returned).toFixed(2));
    } else {
      journal.balance = Math.max(0, Number((journal.balance + tr.pnl).toFixed(2)));
    }
    return tr.pnl;
  };

  let closedCount = 0;
  const action = String(body.action || '');

  if (action === 'open') {
    const sizeUsd = Number(body.sizeUsd || 0);
    const entry = Number(body.entry || 0);
    const leverage = Math.min(25, Math.max(1, Math.round(Number(body.leverage || 1))));
    if (!Number.isFinite(sizeUsd) || sizeUsd <= 0) {
      throw makeBadReq('Trade amount $0 se bada daalein.');
    }
    if (!Number.isFinite(entry) || entry <= 0) {
      throw makeBadReq('Valid entry price chahiye.');
    }
    if (journal.balance <= 0) {
      throw makeBadReq('Demo balance $0 hai — naya trade lagane ke liye "Reset $1M" dabaein.');
    }
    if (sizeUsd > journal.balance) {
      throw makeBadReq(`Trade amount ($${sizeUsd.toLocaleString('en-US')}) bache Demo balance ($${journal.balance.toLocaleString('en-US')}) se zyada hai! Kam size daalein ya "MAX" chip dabaein.`);
    }
    journal.balance = Number(Math.max(0, journal.balance - sizeUsd).toFixed(2));
    journal.trades.unshift({
      id: `tr_${Date.now().toString(36)}`,
      symbol: body.symbol,
      direction: body.direction || 'LONG',
      entry,
      stopLoss: Number(body.stopLoss || 0),
      takeProfit: Number(body.takeProfit || 0),
      sizeUsd,
      leverage,
      marginDeducted: true,
      status: 'OPEN',
      pnl: 0,
      createdAt: new Date().toISOString(),
    });
  } else if (action === 'close') {
    const tr = journal.trades.find((x) => x.id === body.id && x.status === 'OPEN');
    if (tr) {
      closeTradeObj(tr, body.exitPrice, body.closeReason || '');
      closedCount = 1;
    }
  } else if (action === 'close_all') {
    const priceMap = body.prices && typeof body.prices === 'object' ? body.prices : {};
    journal.trades.forEach((tr) => {
      if (tr.status === 'OPEN') {
        const px = priceMap[tr.symbol] || body.exitPrice || tr.entry;
        closeTradeObj(tr, px);
        closedCount++;
      }
    });
  } else if (action === 'reset_zero') {
    journal.balance = 0;
    journal.trades = [];
  } else if (action === 'reset') {
    const targetBal = body.balance !== undefined ? Number(body.balance) : defaultBalance;
    journal.balance = Number.isFinite(targetBal) ? Math.max(0, Number(targetBal.toFixed(2))) : defaultBalance;
    journal.trades = [];
  } else {
    throw makeBadReq('Invalid journal action.');
  }

  return { closedCount };
}

module.exports = {
  DEMO_START_BALANCE,
  applyJournalAction,
};
