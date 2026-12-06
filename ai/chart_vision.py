#!/usr/bin/env python3
"""
TradeNova AI Vision Worker:
1) Gemini 3.8 Flash / 3.1 Pro Multimodal Chart Screenshot Vision Analysis
2) Offline PIL + NumPy Chart Pixel Momentum & Horizontal Support/Resistance Scanner (zero-key fallback)
3) Interactive AI Beginner Trading Mentor Q&A
"""

import argparse
import base64
import json
import mimetypes
import os
import re
import sys
import urllib.request
import numpy as np
from PIL import Image

MODEL_VISION = "gemini-3.8-flash"
MODEL_OPENAI = "gpt-4o-mini"
MODEL_CLAUDE = "claude-sonnet-4-20250514"


def sanitize_err(err) -> str:
    msg = str(err or "")
    for env_k in ("GEMINI_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"):
        val = os.environ.get(env_k, "")
        if val and len(val) >= 8:
            msg = msg.replace(val, "[REDACTED_KEY]")
    msg = re.sub(r"AIza[0-9A-Za-z_\-]{25,}", "[REDACTED_KEY]", msg)
    msg = re.sub(r"sk-[A-Za-z0-9_\-]{18,}", "[REDACTED_KEY]", msg)
    msg = re.sub(r"AQ\.[0-9A-Za-z_\-]{18,}", "[REDACTED_KEY]", msg)
    return re.sub(r"\s+", " ", msg).strip()[:420]


def extract_candles_from_roi(bull_mask, bear_mask, rh: int, rw: int):
    """Reconstruct candlesticks left-to-right separating Body (high density) vs Wicks (thin px)."""
    col_bull = np.sum(bull_mask, axis=0)
    col_bear = np.sum(bear_mask, axis=0)
    col_tot = col_bull + col_bear
    active = col_tot >= 2

    candles = []
    max_w = max(5, rw // 24)
    x = 0
    while x < rw:
        if not active[x]:
            x += 1
            continue
        x_start = x
        peak = int(col_tot[x])
        while x < rw and active[x] and (x - x_start) < max_w:
            if col_tot[x] > peak:
                peak = int(col_tot[x])
            # Split adjacent candles if density dips sharply to thin wick/gap
            if (x - x_start) >= 2 and col_tot[x] < max(2, peak * 0.28) and x + 1 < rw and col_tot[x + 1] >= col_tot[x]:
                x += 1
                break
            x += 1
        seg_b = bull_mask[:, x_start:x]
        seg_r = bear_mask[:, x_start:x]
        seg_w = max(1, x - x_start)
        b_cnt = int(np.sum(seg_b))
        r_cnt = int(np.sum(seg_r))
        is_bull = b_cnt >= r_cnt
        comb = seg_b | seg_r
        row_cnt = np.sum(comb, axis=1)
        ys = np.where(row_cnt > 0)[0]
        if len(ys) == 0:
            continue
        top_y, bot_y = float(ys[0]), float(ys[-1])
        high_p = 100.0 * (1.0 - top_y / float(rh))
        low_p = 100.0 * (1.0 - bot_y / float(rh))

        # Body = rows where >=45% of candle columns are lit (wicks are thinner)
        body_ys = np.where(row_cnt >= max(1, int(np.ceil(seg_w * 0.45))))[0]
        b_top_y = float(body_ys[0]) if len(body_ys) else top_y + (bot_y - top_y) * 0.18
        b_bot_y = float(body_ys[-1]) if len(body_ys) else bot_y - (bot_y - top_y) * 0.18
        b_high_p = 100.0 * (1.0 - b_top_y / float(rh))
        b_low_p = 100.0 * (1.0 - b_bot_y / float(rh))
        o_p = b_low_p if is_bull else b_high_p
        c_p = b_high_p if is_bull else b_low_p

        body_sz = max(0.3, abs(c_p - o_p))
        u_wick = max(0.0, high_p - max(o_p, c_p))
        l_wick = max(0.0, min(o_p, c_p) - low_p)
        candles.append({
            "o": o_p,
            "h": high_p,
            "l": low_p,
            "c": c_p,
            "bull": is_bull,
            "body": body_sz,
            "u_wick": u_wick,
            "l_wick": l_wick,
            "span": high_p - low_p,
        })
    return candles


def compute_ema_last(values, period: int) -> float:
    if not values:
        return 50.0
    k = 2.0 / (period + 1.0)
    ema = float(values[0])
    for v in values[1:]:
        ema = float(v) * k + ema * (1.0 - k)
    return ema


def compute_rsi_simple(closes, period=9):
    if len(closes) <= period:
        return 50.0
    gains, losses = [], []
    for i in range(1, len(closes)):
        d = closes[i] - closes[i - 1]
        gains.append(max(0.0, d))
        losses.append(max(0.0, -d))
    ag = sum(gains[-period:]) / float(period)
    al = sum(losses[-period:]) / float(period)
    if al < 1e-6:
        return 92.0 if ag > 0 else 50.0
    rs = ag / al
    return round(100.0 - 100.0 / (1.0 + rs), 1)


def analyze_screenshot_offline(image_path: str, style: str = "Intraday", language: str = "Hinglish"):
    """Pixel-to-Candle Reconstructor + Multi-Indicator Pattern & Flash-Crash Analyzer."""
    img = Image.open(image_path).convert("RGB")
    w, h = img.size
    arr = np.asarray(img, dtype=np.int16)

    # Crop central candlestick window (avoids left 49%/51% meter & bottom BUY/PUT buttons)
    y0, y1 = int(h * 0.17), int(h * 0.77)
    x0, x1 = int(w * 0.08), int(w * 0.80)
    roi = arr[y0:y1, x0:x1]
    rh, rw = max(1, roi.shape[0]), max(1, roi.shape[1])
    r, g, b = roi[:, :, 0], roi[:, :, 1], roi[:, :, 2]

    bull_mask = (g > r + 22) & (g > b + 14) & (g > 72)
    bear_mask = (r > g + 22) & (r > b + 14) & (r > 72)

    candles = extract_candles_from_roi(bull_mask, bear_mask, rh, rw)
    closes = [c["c"] for c in candles] if candles else [50.0, 50.0]
    rsi_val = compute_rsi_simple(closes, min(9, max(3, len(closes) // 3)))
    ema5 = compute_ema_last(closes, 5)
    ema13 = compute_ema_last(closes, 13)

    recent = candles[-18:] if len(candles) >= 6 else candles
    flash_anomaly = any(c["span"] > 38.0 for c in candles)
    recent_high = max((c["h"] for c in recent), default=60.0)
    recent_low = min((c["l"] for c in recent), default=40.0)
    cur_c = candles[-1] if candles else {"c": 50.0, "o": 50.0, "h": 55.0, "l": 45.0, "bull": True, "body": 2.0, "u_wick": 1.0, "l_wick": 1.0, "span": 10.0}
    prev_c = candles[-2] if len(candles) >= 2 else cur_c

    bull_recent = sum(1 for c in recent[-6:] if c["bull"])
    bear_recent = len(recent[-6:]) - bull_recent
    rng = max(5.0, recent_high - recent_low)
    pos_in_range = (cur_c["c"] - recent_low) / rng

    patterns = []
    pin_bull = cur_c["l_wick"] > cur_c["body"] * 1.4 and cur_c["u_wick"] < cur_c["body"] * 0.9
    pin_bear = cur_c["u_wick"] > cur_c["body"] * 1.4 and cur_c["l_wick"] < cur_c["body"] * 0.9
    if flash_anomaly:
        patterns.append("Sudden Flash Crash / Spike (OTC Trap Risk)")
    if pin_bull:
        patterns.append("Bullish Hammer / Lower Wick Rejection")
    elif pin_bear:
        patterns.append("Bearish Shooting Star / Upper Wick Rejection")
    if prev_c["bull"] != cur_c["bull"] and (cur_c["body"] > prev_c["body"] * 1.1):
        patterns.append("Bullish Engulfing" if cur_c["bull"] else "Bearish Engulfing")
    if pos_in_range > 0.85:
        patterns.append("Testing Horizontal Resistance")
    elif pos_in_range < 0.18:
        patterns.append("Testing Horizontal Support")
    else:
        patterns.append("EMA5 > EMA13 Uptrend" if ema5 >= ema13 else "EMA5 < EMA13 Downtrend")

    res_pct = round(0.17 + (1.0 - recent_high / 100.0) * 0.60, 2)
    sup_pct = round(0.17 + (1.0 - recent_low / 100.0) * 0.60, 2)
    entry_pct = round(max(0.19, min(0.75, 0.17 + (1.0 - cur_c["c"] / 100.0) * 0.60)), 2)

    # 4-Factor Pixel Confluence Model (EMA Cross + 3-Candle Impulse + Wick PinBar + RSI)
    score = 50.0
    score += 10.0 if (cur_c["c"] > ema5 and ema5 >= ema13) else (-10.0 if (cur_c["c"] < ema5 and ema5 <= ema13) else (4.0 if ema5 >= ema13 else -4.0))
    last3_bull = sum(1 for c in recent[-3:] if c["bull"])
    score += (last3_bull - (len(recent[-3:]) - last3_bull)) * 4.5 + (5.0 if cur_c["bull"] else -5.0)
    if rsi_val < 30:
        score += 9.0
    elif rsi_val > 72:
        score -= 9.0
    elif rsi_val > 53:
        score += 5.0
    elif rsi_val < 47:
        score -= 5.0
    if pin_bull:
        score += 8.0
    elif pin_bear:
        score -= 8.0
    has_prior_ceiling = bear_recent >= 1 and any(c["h"] >= recent_high - rng * 0.14 for c in recent[:-2])
    if pos_in_range > 0.86 and has_prior_ceiling:
        score -= 8.0
    elif pos_in_range < 0.16 and bull_recent >= 1:
        score += 8.0

    up_chance = max(16, min(86, int(round(score))))
    down_chance = 100 - up_chance
    dir_bias = "UP" if up_chance >= 50 else "DOWN"
    direct_call = "BUY / UPAR ↗" if dir_bias == "UP" else "SELL / NEECHE ↘"

    is_binary = "bin" in style.lower() or "1m" in style.lower()
    edge = abs(up_chance - 50)
    if edge >= 18:
        setup_grade = "STRONG SETUP"
        signal = ("STRONG CALL ↗" if dir_bias == "UP" else "STRONG PUT ↘") if is_binary else ("STRONG BUY" if dir_bias == "UP" else "STRONG SELL")
        trend = "Strong Bullish Impulse (EMA + Structure Aligned)" if dir_bias == "UP" else "Strong Bearish Pressure (EMA + Structure Aligned)"
    elif edge >= 8:
        setup_grade = "GOOD SETUP"
        signal = ("CALL ↗ (Next Candle)" if dir_bias == "UP" else "PUT ↘ (Next Candle)") if is_binary else ("BUY (Uptrend Lean)" if dir_bias == "UP" else "SELL (Downtrend Lean)")
        trend = "Moderate Bullish Continuation" if dir_bias == "UP" else "Moderate Bearish Pull"
    else:
        setup_grade = "CHOPPY • LOW BET ONLY"
        signal = ("CALL ↗ (Low Risk Only)" if dir_bias == "UP" else "PUT ↘ (Low Risk Only)") if is_binary else ("BUY (Weak Lean)" if dir_bias == "UP" else "SELL (Weak Lean)")
        trend = "Sideways / Mixed Candles — Tight Risk Zaroori"

    conf = max(51, min(84, 50 + edge * 2 - (7 if flash_anomaly else 0)))
    if dir_bias == "UP":
        sl_pct = min(0.79, round(entry_pct + 0.11, 2))
        tp_pct = max(0.18, round(entry_pct - 0.16, 2))
    else:
        sl_pct = max(0.18, round(entry_pct - 0.11, 2))
        tp_pct = min(0.79, round(entry_pct + 0.16, 2))

    is_hi = "hi" in language.lower() or "hind" in language.lower()
    crash_note = (
        " ⚠️ Chart mein ek bahut bada flash crash/spike candle dikha (OTC trap risk high)."
        if flash_anomaly and is_hi
        else " ⚠️ Flash spike candle detected."
        if flash_anomaly
        else ""
    )
    bias_txt = "UPAR (BUY / CALL)" if dir_bias == "UP" else "NEECHE (SELL / PUT)"
    ema_txt = "EMA5 > EMA13 (Up)" if ema5 >= ema13 else "EMA5 < EMA13 (Down)"
    explanation = (
        f"4-Engine Scan ({len(candles)} candles, {ema_txt}, RSI {rsi_val}): "
        f"Direct Lean {bias_txt} hai ({up_chance}% Upar vs {down_chance}% Neeche). "
        f"Recent 6 candles mein {bull_recent} Green / {bear_recent} Red hain.{crash_note} "
        + (
            "Setup strong hai — confirmation candle open par max 1%-2% risk ke saath trade lein."
            if edge >= 14
            else "Market range mein hai — sirf minimum risk (1% se kam) ya clean breakout close par trade lein."
        )
        if is_hi
        else f"4-Engine Scan ({len(candles)} candles, RSI {rsi_val}): {bias_txt} ({up_chance}% Up).{crash_note}"
    )

    return {
        "ok": True,
        "engine": "pixel-candle-ai-v2",
        "signal": signal,
        "setupGrade": setup_grade,
        "emaTrend": ema_txt,
        "directCall": direct_call,
        "directionBias": dir_bias,
        "upChance": up_chance,
        "downChance": down_chance,
        "confidence": conf,
        "trend": trend,
        "candlesExtracted": len(candles),
        "chartRsi": rsi_val,
        "flashAnomaly": flash_anomaly,
        "patterns": patterns,
        "entryZone": f"Resistance cross > {int(pos_in_range * 100)}% zone" if pos_in_range > 0.85 else "Next Candle Open on Confirmation",
        "stopLoss": "1-Min Expiry Close / Recent Swing outside" if is_binary else "Nearest Swing Low/High ke bahar",
        "takeProfit1": "1m-2m Momentum Continuation" if is_binary else "Next S/R Level (1:1.5)",
        "takeProfit2": "Extended Target (1:2.5)",
        "riskReward": "83% Fixed Payout" if is_binary else "1 : 2.0",
        "visualOverlay": {
            "entryY": entry_pct,
            "slY": sl_pct,
            "tpY": tp_pct,
            "resY": res_pct,
            "supY": sup_pct,
        },
        "checklist": [
            "1. Agar Resistance par green candle touch ho toh bina rejection/breakout trade mat lein.",
            "2. OTC / 1m charts mein sudden spike aa sakte hain — hamesha 1%–2% capital limit rakhein.",
            "3. Exact asset price aur multi-indicator AI reading ke liye Connect tab mein Free Gemini API Key add karein.",
        ],
        "explanation": explanation,
    }


def build_vision_prompt(style: str, language: str, extra_note: str) -> str:
    return f"""You are TradeNova Pro Technical Analyst coaching a beginner trader in {language}.
Analyze this uploaded trading chart image for {style} trading. {extra_note}
Inspect visible candlesticks, trendlines, indicators (RSI/EMA/MACD/Volume if shown), price axis labels if readable, and market structure.

Return STRICT JSON only (no markdown code fences) with this exact schema:
{{
  "signal": "STRONG BUY | BUY | CALL ↗ | PUT ↘ | SELL | STRONG SELL",
  "setupGrade": "STRONG SETUP | GOOD SETUP | CHOPPY • LOW BET ONLY",
  "directCall": "BUY / UPAR ↗ | SELL / NEECHE ↘",
  "directionBias": "UP | DOWN",
  "upChance": 65,
  "downChance": 35,
  "confidence": 75,
  "trend": "short market trend summary",
  "patterns": ["Pattern 1", "Pattern 2"],
  "entryZone": "specific price or candle confirmation rule",
  "stopLoss": "exact SL level or swing invalidation",
  "takeProfit1": "first realistic target level",
  "takeProfit2": "second target level",
  "riskReward": "1 : 2.0",
  "visualOverlay": {{
    "entryY": 0.50,
    "slY": 0.62,
    "tpY": 0.30,
    "resY": 0.25,
    "supY": 0.72
  }},
  "checklist": ["rule 1", "rule 2", "rule 3"],
  "explanation": "clear beginner-friendly explanation in {language} explaining why this setup exists and what invalidates it"
}}
Note: visualOverlay Y values must be 0.12 (top of chart) to 0.85 (bottom of chart). Give clear honest upChance/downChance probabilities summing to 100."""


def _read_b64(image_path: str):
    with open(image_path, "rb") as f:
        b64_data = base64.b64encode(f.read()).decode("ascii")
    mime = mimetypes.guess_type(image_path)[0] or "image/png"
    return b64_data, mime


def _parse_json_reply(raw: str, engine_name: str):
    m = re.search(r"\{[\s\S]*\}", raw or "")
    if not m:
        raise RuntimeError(f"{engine_name} returned non-JSON format")
    return {"ok": True, "engine": engine_name, **json.loads(m.group(0))}


def _http_post_json(url: str, headers: dict, body: dict, timeout: int = 45):
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), headers={"Content-Type": "application/json", **headers}, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def analyze_screenshot_gemini(image_path: str, style: str = "Intraday", language: str = "Hinglish", extra_note: str = ""):
    from google import genai
    from google.genai import types
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY not set")
    b64_data, mime = _read_b64(image_path)
    prompt = build_vision_prompt(style, language, extra_note)
    client = genai.Client(api_key=api_key, http_options=types.HttpOptions(api_version="v1beta", timeout=60000))
    res = client.interactions.create(
        model=MODEL_VISION,
        input=[{"type": "image", "data": b64_data, "mime_type": mime}, {"type": "text", "text": prompt}],
    )
    return _parse_json_reply(res.output_text or "", MODEL_VISION)


def analyze_screenshot_openai(image_path: str, style: str = "Intraday", language: str = "Hinglish", extra_note: str = ""):
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY not set")
    b64_data, mime = _read_b64(image_path)
    d = _http_post_json(
        "https://api.openai.com/v1/chat/completions",
        {"Authorization": f"Bearer {api_key}"},
        {
            "model": MODEL_OPENAI,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": build_vision_prompt(style, language, extra_note)},
                {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64_data}"}},
            ]}],
            "max_tokens": 900,
        },
    )
    return _parse_json_reply(d["choices"][0]["message"]["content"], MODEL_OPENAI)


def analyze_screenshot_claude(image_path: str, style: str = "Intraday", language: str = "Hinglish", extra_note: str = ""):
    api_key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("ANTHROPIC_API_KEY not set")
    b64_data, mime = _read_b64(image_path)
    d = _http_post_json(
        "https://api.anthropic.com/v1/messages",
        {"x-api-key": api_key, "anthropic-version": "2023-06-01"},
        {
            "model": MODEL_CLAUDE,
            "max_tokens": 900,
            "messages": [{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": mime, "data": b64_data}},
                {"type": "text", "text": build_vision_prompt(style, language, extra_note)},
            ]}],
        },
    )
    txt = "".join(c.get("text", "") for c in d.get("content", []) if c.get("type") == "text")
    return _parse_json_reply(txt, MODEL_CLAUDE)


def cmd_test_key(provider: str = "auto"):
    prov = (provider or "auto").lower()
    gem_k = os.environ.get("GEMINI_API_KEY", "").strip()
    oai_k = os.environ.get("OPENAI_API_KEY", "").strip()
    cld_k = os.environ.get("ANTHROPIC_API_KEY", "").strip()

    if prov in ("auto", "gemini") and gem_k:
        from google import genai
        from google.genai import types
        client = genai.Client(api_key=gem_k, http_options=types.HttpOptions(api_version="v1beta", timeout=30000))
        res = client.interactions.create(model=MODEL_VISION, input="Reply OK.")
        return {"ok": True, "model": MODEL_VISION, "reply": (res.output_text or "OK").strip()}
    if prov in ("auto", "openai") and oai_k:
        d = _http_post_json("https://api.openai.com/v1/chat/completions", {"Authorization": f"Bearer {oai_k}"}, {"model": MODEL_OPENAI, "messages": [{"role": "user", "content": "Reply OK."}], "max_tokens": 10})
        return {"ok": True, "model": MODEL_OPENAI, "reply": d["choices"][0]["message"]["content"].strip()}
    if prov in ("auto", "claude") and cld_k:
        d = _http_post_json("https://api.anthropic.com/v1/messages", {"x-api-key": cld_k, "anthropic-version": "2023-06-01"}, {"model": MODEL_CLAUDE, "max_tokens": 10, "messages": [{"role": "user", "content": "Reply OK."}]})
        txt = "".join(c.get("text", "") for c in d.get("content", []) if c.get("type") == "text").strip()
        return {"ok": True, "model": MODEL_CLAUDE, "reply": txt or "OK"}
    raise RuntimeError("Enter a valid Gemini, OpenAI, or Claude API key first.")


def cmd_mentor(question: str, context_json: str, language: str = "Hinglish", provider: str = "auto"):
    prompt_txt = (
        f"You are TradeNova AI Beginner Trading Coach answering in simple, honest {language}. "
        "Never guarantee profits; focus on risk management, Stop-Loss, price action, and confirmation.\n"
        f"Active chart context: {context_json}\nQuestion: {question}"
    )
    gem_k = os.environ.get("GEMINI_API_KEY", "").strip()
    oai_k = os.environ.get("OPENAI_API_KEY", "").strip()
    cld_k = os.environ.get("ANTHROPIC_API_KEY", "").strip()

    if provider in ("auto", "gemini") and gem_k:
        from google import genai
        from google.genai import types
        client = genai.Client(api_key=gem_k, http_options=types.HttpOptions(api_version="v1beta", timeout=45000))
        res = client.interactions.create(model=MODEL_VISION, input=prompt_txt)
        return {"ok": True, "engine": MODEL_VISION, "answer": (res.output_text or "").strip()}
    if provider in ("auto", "openai") and oai_k:
        d = _http_post_json("https://api.openai.com/v1/chat/completions", {"Authorization": f"Bearer {oai_k}"}, {"model": MODEL_OPENAI, "messages": [{"role": "user", "content": prompt_txt}], "max_tokens": 500})
        return {"ok": True, "engine": MODEL_OPENAI, "answer": d["choices"][0]["message"]["content"].strip()}
    if provider in ("auto", "claude") and cld_k:
        d = _http_post_json("https://api.anthropic.com/v1/messages", {"x-api-key": cld_k, "anthropic-version": "2023-06-01"}, {"model": MODEL_CLAUDE, "max_tokens": 500, "messages": [{"role": "user", "content": prompt_txt}]})
        txt = "".join(c.get("text", "") for c in d.get("content", []) if c.get("type") == "text").strip()
        return {"ok": True, "engine": MODEL_CLAUDE, "answer": txt}

    # Offline Smart Context-Aware Beginner Mentor KB
    try:
        ctx = json.loads(context_json or "{}")
    except Exception:
        ctx = {}
    vis = ctx.get("vision") or {}
    scn = ctx.get("scanner") or ctx
    q = question.lower()
    active_name = "Uploaded Chart Screenshot" if vis else scn.get("symbol", "Active Chart")
    d_call = vis.get("directCall") or scn.get("directCall") or "WAIT"
    up_ch = vis.get("upChance") or scn.get("upChance") or 52
    dn_ch = vis.get("downChance") or scn.get("downChance") or (100 - int(up_ch))
    sig_val = vis.get("signal") or scn.get("signal") or "WAIT"
    rsi_val = vis.get("chartRsi") or scn.get("rsi") or 50
    flash_warn = " ⚠️ Is chart mein ek bada OTC flash-spike bhi dikha hai, isliye risk zyada hai." if vis.get("flashAnomaly") else ""
    smc = scn.get("smc") or {}
    smc_ev = smc.get("lastEvent") or {}
    smc_txt = f"{smc_ev.get('type', 'Range')} ({smc_ev.get('dir', '')} @ {smc_ev.get('level', '--')})" if smc_ev else "Consolidation"
    obs = smc.get("orderBlocks") or []
    ob_txt = f"{'Demand OB+' if obs[-1].get('dir')=='bull' else 'Supply OB-'} [{obs[-1].get('lo')}-{obs[-1].get('hi')}]" if obs else "Support/Resistance"
    setup = scn.get("tradeSetup") or {}

    if any(w in q for w in ["hi", "hello", "hey", "namaste", "kaise", "bhai", "haal"]):
        ans = (
            f"Namaste! Main TradeNova Smart Money AI hoon 👋. Abhi mere paas **{active_name}** ka data loaded hai "
            f"(Verdict: **{d_call}**, Upar {up_ch}% vs Neeche {dn_ch}%, SMC: {smc_txt}). "
            "Poochh sakte hain: *'Sabse best trade kya ho sakta hai?'*, *'Abhi buy karu ya sell?'*, *'Kitna paisa lagau?'*!"
        )
    elif any(w in q for w in ["best", "poora", "pura", "sabse", "kya ho sakta", "setup"]):
        ans = (
            f"**{active_name} — Sabse Best Safe Setup Breakdown:**\n"
            f"• **Direction:** {d_call} ({up_ch}% Upar / {dn_ch}% Neeche)\n"
            f"• **Smart Money (SMC):** {smc_txt} | Active Zone: {ob_txt}\n"
            f"• **Entry:** {setup.get('entry', 'Confirmation Close')} | **SL:** {setup.get('stopLoss', 'Swing ke bahar')} | **Targets:** {setup.get('takeProfit1', '1:1.5')} / {setup.get('takeProfit2', '1:2.5')}\n"
            f"• **Safety Rule:** Max **1%–2% risk** per trade; {flash_warn or 'candle close confirm hone par hi entry lein.'}"
        )
    elif any(w in q for w in ["upar", "niche", "neeche", "up", "down", "buy", "sell", "call", "put", "trade", "karu", "lu", "batao", "direction"]):
        lean_word = "UPAR (BUY / CALL)" if int(up_ch) >= 50 else "NEECHE (SELL / PUT)"
        ans = (
            f"**{active_name}** ka seedha AI hisaab: Abhi lean **{lean_word}** ki taraf hai — **{up_ch}% Upar vs {dn_ch}% Neeche** "
            f"(Status: {sig_val}, RSI: {rsi_val}).{flash_warn}\n\n"
            f"👉 **Kya karein:** Agar aap entry le rahe hain toh next candle confirmation dekhein, chhota lot/amount lagayein (max 1%-2% capital), aur Stop-Loss zaroor lagayein. Agar market flat/WAIT zone mein hai toh zabardasti bada paisa na lagayein!"
        )
    elif any(w in q for w in ["kitna", "paisa", "amount", "capital", "money", "lot", "qty", "invest"]):
        ans = (
            "Beginners ke liye **1%–2% Rule** best hai:\n"
            "• Agar aapka capital ₹10,000 hai, toh ek trade par ₹100–₹200 se zyada risk na lein (1m binary mein ₹20–₹50 per trade theek hai).\n"
            "• Kabhi bhi loss recover karne ke liye double amount (Martingale) mat lagayein — 3 loss ke baad break lein!"
        )
    elif any(w in q for w in ["otc", "binary", "1m", "quotex", "olymp", "binomo", "formula"]):
        ans = (
            "OTC (Weekend/Broker) aur 1-minute binary charts mein broker/liquidity volatility se achanak bade crash ya spike candle aa sakte hain. "
            "Pehle Paper/Demo mode mein practice karein, strong Support/Resistance par hi trade dekhein, aur kabhi bhi poore balance ka >2% ek click mein mat lagayein."
        )
    elif any(w in q for w in ["stop", "sl", "loss"]):
        ans = "Stop-Loss (SL) hamesha nearest **Swing Low** (Buy mein) ya **Swing High** (Sell mein) ke thoda bahar lagayein — taaki fake wick se SL hit na ho. Per trade max **1% se 2% capital** risk karein."
    elif any(w in q for w in ["breakout", "fake", "resistance", "support"]):
        ans = "Fake breakout se bachne ke liye 3 rules follow karein:\n1. Breakout candle Resistance/Support ke bahar **CLOSE** honi chahiye (sirf wick nahi).\n2. Momentum strong hona chahiye.\n3. Safest entry **Retest** par hoti hai jab price level ko chhookar wapas moode."
    elif any(w in q for w in ["candle", "pattern", "rsi", "macd"]):
        ans = (
            f"Abhi active RSI **{rsi_val}** hai (<30 oversold bounce zone, >70 overbought drop zone).\n"
            "Beginners ke liye best patterns: **Hammer** (Support par upar), **Shooting Star** (Resistance par neeche), aur **Engulfing** candle close."
        )
    elif any(w in q for w in ["thanks", "thank", "shukriya", "ok", "theek", "good", "nice"]):
        ans = f"Welcome! Jab bhi naya chart scan karein ya live price dekhna ho, bas poochh lena — main {active_name} par nazar rakhe hoon. Trade safe!"
    else:
        ans = (
            f"Aapka sawaal suna! Abhi **{active_name}** par reading **{d_call}** ({up_ch}% Upar / {dn_ch}% Neeche, RSI {rsi_val}) chal rahi hai.{flash_warn} "
            "Aap mujhse directly poochh sakte hain: *'Buy karu ya Sell?'*, *'Kitna invest karu?'*, *'SL kahan rakhu?'*, ya full AI chat ke liye Connect tab mein Free Gemini Key add karein."
        )
    return {"ok": True, "engine": "offline-mentor", "answer": ans}


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    pt = sub.add_parser("test-key")
    pt.add_argument("--provider", default="auto")
    pa = sub.add_parser("analyze")
    pa.add_argument("--image", required=True)
    pa.add_argument("--style", default="Binary 1m")
    pa.add_argument("--language", default="Hinglish")
    pa.add_argument("--note", default="")
    pa.add_argument("--provider", default="auto")
    pm = sub.add_parser("mentor")
    pm.add_argument("--question", required=True)
    pm.add_argument("--context", default="{}")
    pm.add_argument("--language", default="Hinglish")
    pm.add_argument("--provider", default="auto")

    args = p.parse_args()
    try:
        if args.cmd == "test-key":
            out = cmd_test_key(getattr(args, "provider", "auto"))
        elif args.cmd == "analyze":
            prov = (args.provider or "auto").lower()
            runners = [
                ("gemini", os.environ.get("GEMINI_API_KEY", "").strip(), analyze_screenshot_gemini),
                ("openai", os.environ.get("OPENAI_API_KEY", "").strip(), analyze_screenshot_openai),
                ("claude", os.environ.get("ANTHROPIC_API_KEY", "").strip(), analyze_screenshot_claude),
            ]
            out = None
            last_err = ""
            if prov != "offline":
                for name, has_k, fn in runners:
                    if not has_k or (prov != "auto" and prov != name):
                        continue
                    try:
                        out = fn(args.image, args.style, args.language, args.note)
                        break
                    except Exception as exc:
                        last_err = sanitize_err(exc)
            if out is None:
                out = analyze_screenshot_offline(args.image, args.style, args.language)
                if last_err:
                    out["warning"] = last_err
        elif args.cmd == "mentor":
            out = cmd_mentor(args.question, args.context, args.language, getattr(args, "provider", "auto"))
        print(json.dumps(out))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": sanitize_err(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
