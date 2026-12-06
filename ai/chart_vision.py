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
import numpy as np
from PIL import Image

MODEL_VISION = "gemini-3.8-flash"


def sanitize_err(err) -> str:
    msg = str(err or "")
    key = os.environ.get("GEMINI_API_KEY", "")
    if key and len(key) >= 8:
        msg = msg.replace(key, "[REDACTED_KEY]")
    msg = re.sub(r"AIza[0-9A-Za-z_\-]{25,}", "[REDACTED_KEY]", msg)
    msg = re.sub(r"AQ\.[0-9A-Za-z_\-]{18,}", "[REDACTED_KEY]", msg)
    return re.sub(r"\s+", " ", msg).strip()[:420]


def extract_candles_from_roi(bull_mask, bear_mask, rh: int, rw: int):
    """Reconstruct individual candlesticks left-to-right from green/red pixel masks."""
    col_bull = np.sum(bull_mask, axis=0)
    col_bear = np.sum(bear_mask, axis=0)
    active = (col_bull + col_bear) >= 3

    candles = []
    x = 0
    while x < rw:
        if not active[x]:
            x += 1
            continue
        x_start = x
        while x < rw and active[x] and (x - x_start) < max(6, rw // 25):
            x += 1
        seg_b = bull_mask[:, x_start:x]
        seg_r = bear_mask[:, x_start:x]
        b_cnt = int(np.sum(seg_b))
        r_cnt = int(np.sum(seg_r))
        is_bull = b_cnt >= r_cnt
        ys = np.where((seg_b | seg_r).any(axis=1))[0]
        if len(ys) == 0:
            continue
        top_y = float(ys[0])
        bot_y = float(ys[-1])
        # Normalized price (top=100, bottom=0)
        high_p = 100.0 * (1.0 - top_y / float(rh))
        low_p = 100.0 * (1.0 - bot_y / float(rh))
        mid_span = max(0.8, (high_p - low_p) * 0.65)
        mid_p = (high_p + low_p) * 0.5
        o_p = mid_p - mid_span * 0.5 if is_bull else mid_p + mid_span * 0.5
        c_p = mid_p + mid_span * 0.5 if is_bull else mid_p - mid_span * 0.5
        candles.append({
            "o": o_p,
            "h": high_p,
            "l": low_p,
            "c": c_p,
            "bull": is_bull,
            "top_frac": top_y / float(rh),
            "bot_frac": bot_y / float(rh),
            "span": high_p - low_p,
        })
    return candles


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

    recent = candles[-18:] if len(candles) >= 6 else candles
    flash_anomaly = any(c["span"] > 38.0 for c in candles)
    recent_high = max((c["h"] for c in recent), default=60.0)
    recent_low = min((c["l"] for c in recent), default=40.0)
    cur_c = candles[-1] if candles else {"c": 50.0, "o": 50.0, "h": 55.0, "l": 45.0, "bull": True, "top_frac": 0.45, "bot_frac": 0.55}
    prev_c = candles[-2] if len(candles) >= 2 else cur_c

    # Recent candle count bias & position inside range
    bull_recent = sum(1 for c in recent[-6:] if c["bull"])
    bear_recent = len(recent[-6:]) - bull_recent
    rng = max(5.0, recent_high - recent_low)
    pos_in_range = (cur_c["c"] - recent_low) / rng  # 1.0 = pressing Resistance, 0.0 = at Support

    patterns = []
    if flash_anomaly:
        patterns.append("Sudden Flash Crash / Spike (High Risk OTC/Volatility)")
    if prev_c["bull"] != cur_c["bull"] and (cur_c["span"] > prev_c["span"] * 1.1):
        patterns.append("Bullish Engulfing" if cur_c["bull"] else "Bearish Engulfing")
    if pos_in_range > 0.85:
        patterns.append("Testing Horizontal Resistance")
    elif pos_in_range < 0.18:
        patterns.append("Testing Horizontal Support")
    else:
        patterns.append("Mid-Range Momentum")

    res_pct = round(0.17 + (1.0 - recent_high / 100.0) * 0.60, 2)
    sup_pct = round(0.17 + (1.0 - recent_low / 100.0) * 0.60, 2)
    entry_pct = round(max(0.19, min(0.75, 0.17 + (1.0 - cur_c["c"] / 100.0) * 0.60)), 2)

    is_binary = "bin" in style.lower() or "1m" in style.lower()
    has_prior_ceiling = bear_recent >= 1 and any(c["h"] >= recent_high - rng * 0.14 for c in recent[:-2])
    if pos_in_range > 0.86 and cur_c["bull"] and has_prior_ceiling:
        signal = "WAIT ⏸ (At Resistance)" if is_binary else "WAIT (Resistance Test)"
        trend = "Bounce upar resistance (~top) ke bilkul paas"
        conf = 58
        sl_pct = min(0.79, round(entry_pct + 0.09, 2))
        tp_pct = max(0.18, round(entry_pct - 0.12, 2))
    elif cur_c["bull"] and bull_recent >= 4 and (not has_prior_ceiling or pos_in_range < 0.84):
        signal = "CALL ↗ (Up Bias)" if is_binary else "BUY (Bullish Bias)"
        trend = "Short-Term Uptrend / Momentum"
        conf = 71 if not flash_anomaly else 59
        sl_pct = min(0.79, round(entry_pct + 0.11, 2))
        tp_pct = max(0.18, round(entry_pct - 0.18, 2))
    elif (not cur_c["bull"]) and bear_recent >= 4 and pos_in_range > 0.18:
        signal = "PUT ↘ (Down Bias)" if is_binary else "SELL (Bearish Bias)"
        trend = "Short-Term Downtrend / Pressure"
        conf = 71 if not flash_anomaly else 59
        sl_pct = max(0.18, round(entry_pct - 0.11, 2))
        tp_pct = min(0.79, round(entry_pct + 0.18, 2))
    else:
        signal = "WAIT ⏸ (No Clear Setup)" if is_binary else "WAIT (Range-Bound)"
        trend = "Sideways Consolidation"
        conf = 54
        sl_pct = min(0.79, round(entry_pct + 0.10, 2))
        tp_pct = max(0.18, round(entry_pct - 0.12, 2))

    is_hi = "hi" in language.lower() or "hind" in language.lower()
    crash_note = (
        " ⚠️ Chart mein ek bahut bada flash crash/spike candle dikha (OTC trap risk high)."
        if flash_anomaly and is_hi
        else " ⚠️ Flash spike candle detected."
        if flash_anomaly
        else ""
    )
    explanation = (
        f"Pixel-to-Candle AI ({len(candles)} candles scanned, Micro-RSI {rsi_val}): "
        f"Recent 6 candles mein {bull_recent} Green / {bear_recent} Red hain aur price range ke {int(pos_in_range * 100)}% zone par hai.{crash_note} "
        + (
            "Price abhi upper Resistance ke paas pahuncha hai — bina breakout close ke entry na lein."
            if pos_in_range > 0.85
            else "Confirmation candle close + Stop-Loss/small demo bet ke saath hi entry dekhein."
        )
        if is_hi
        else f"Pixel-to-Candle AI ({len(candles)} candles, RSI {rsi_val}): {bull_recent} green vs {bear_recent} red recently.{crash_note}"
    )

    return {
        "ok": True,
        "engine": "pixel-candle-ai",
        "signal": signal,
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


def analyze_screenshot_gemini(image_path: str, style: str = "Intraday", language: str = "Hinglish", extra_note: str = ""):
    from google import genai
    from google.genai import types

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY not set")

    with open(image_path, "rb") as f:
        b64_data = base64.b64encode(f.read()).decode("ascii")
    mime = mimetypes.guess_type(image_path)[0] or "image/png"

    prompt = f"""You are TradeNova Pro Technical Analyst coaching a beginner trader in {language}.
Analyze this uploaded trading chart image for {style} trading. {extra_note}
Inspect visible candlesticks, trendlines, indicators (RSI/EMA/MACD/Volume if shown), price axis labels if readable, and market structure.

Return STRICT JSON only (no markdown code fences) with this exact schema:
{{
  "signal": "STRONG BUY | BUY | WAIT (NO TRADE) | SELL | STRONG SELL",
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
Note: visualOverlay Y values must be 0.12 (top of chart) to 0.85 (bottom of chart) matching vertical positions on the uploaded image. Be honest: if chart is choppy or unclear, recommend WAIT (NO TRADE)."""

    client = genai.Client(api_key=api_key, http_options=types.HttpOptions(api_version="v1beta", timeout=60000))
    res = client.interactions.create(
        model=MODEL_VISION,
        input=[
            {"type": "image", "data": b64_data, "mime_type": mime},
            {"type": "text", "text": prompt},
        ],
    )
    raw = (res.output_text or "").strip()
    m = re.search(r"\{[\s\S]*\}", raw)
    if not m:
        raise RuntimeError("Gemini returned unexpected non-JSON format")
    parsed = json.loads(m.group(0))
    return {"ok": True, "engine": MODEL_VISION, **parsed}


def cmd_test_key():
    from google import genai
    from google.genai import types
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is empty")
    client = genai.Client(api_key=api_key, http_options=types.HttpOptions(api_version="v1beta", timeout=30000))
    res = client.interactions.create(model=MODEL_VISION, input="Reply OK.")
    return {"ok": True, "model": MODEL_VISION, "reply": (res.output_text or "OK").strip()}


def cmd_mentor(question: str, context_json: str, language: str = "Hinglish"):
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if api_key:
        from google import genai
        from google.genai import types
        client = genai.Client(api_key=api_key, http_options=types.HttpOptions(api_version="v1beta", timeout=45000))
        res = client.interactions.create(
            model=MODEL_VISION,
            input=(
                f"You are TradeNova AI Beginner Trading Coach answering in simple, honest {language}. "
                "Never guarantee profits; focus on risk management, Stop-Loss, price action, and confirmation.\n"
                f"Active chart context: {context_json}\nQuestion: {question}"
            ),
        )
        return {"ok": True, "engine": MODEL_VISION, "answer": (res.output_text or "").strip()}

    # Offline Smart Beginner Mentor KB
    q = question.lower()
    if "stop" in q or "sl" in q:
        ans = "Stop-Loss (SL) hamesha nearest **Swing Low** (Buy mein) ya **Swing High** (Sell mein) ke thoda bahar lagayein — ATR (volatility) jitna buffer chhodein taaki fake wick se SL hit na ho. Per trade max **1% se 2% capital** risk karein."
    elif "breakout" in q or "fake" in q:
        ans = "Fake breakout se bachne ke liye 3 rules follow karein:\n1. Breakout candle Resistance/Support ke bahar **CLOSE** honi chahiye (sirf wick nahi).\n2. Volume average se high hona chahiye.\n3. Safest entry **Retest** par hoti hai jab price toote hue level ko touch karke wapas moode."
    elif "candle" in q or "pattern" in q:
        ans = "Beginners ke liye 4 sabse powerful candlesticks:\n1. **Hammer** (Support par bottom wick lambi -> Up reversal)\n2. **Shooting Star** (Resistance par top wick lambi -> Down reversal)\n3. **Bullish Engulfing** (Badi Green candle pichhli Red ko nigal le)\n4. **Inside Bar Breakout** (Consolidation ke baad fast move)."
    else:
        ans = "Beginner Golden Rule: **Trend + Level + Confirmation = Safe Trade**. Pehle Higher Timeframe (1h/4h) par trend dekhein, Support/Resistance mark karein, RSI extreme na ho check karein, aur **1:2 Risk-Reward** ke bina trade mat lein. Deep personalized Q&A ke liye Settings mein `GEMINI_API_KEY` save karein!"
    return {"ok": True, "engine": "offline-mentor", "answer": ans}


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("test-key")
    pa = sub.add_parser("analyze")
    pa.add_argument("--image", required=True)
    pa.add_argument("--style", default="Intraday")
    pa.add_argument("--language", default="Hinglish")
    pa.add_argument("--note", default="")
    pm = sub.add_parser("mentor")
    pm.add_argument("--question", required=True)
    pm.add_argument("--context", default="{}")
    pm.add_argument("--language", default="Hinglish")

    args = p.parse_args()
    try:
        if args.cmd == "test-key":
            out = cmd_test_key()
        elif args.cmd == "analyze":
            if os.environ.get("GEMINI_API_KEY", "").strip():
                try:
                    out = analyze_screenshot_gemini(args.image, args.style, args.language, args.note)
                except Exception as exc:
                    out = analyze_screenshot_offline(args.image, args.style, args.language)
                    out["warning"] = sanitize_err(exc)
            else:
                out = analyze_screenshot_offline(args.image, args.style, args.language)
        elif args.cmd == "mentor":
            out = cmd_mentor(args.question, args.context, args.language)
        print(json.dumps(out))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": sanitize_err(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
