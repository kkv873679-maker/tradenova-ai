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


def analyze_screenshot_offline(image_path: str, style: str = "Intraday", language: str = "Hinglish"):
    """Extract genuine green/red candle density and horizontal price congestion levels from a chart screenshot."""
    img = Image.open(image_path).convert("RGB")
    w, h = img.size
    arr = np.asarray(img, dtype=np.int16)

    # Crop central chart region (avoid top phone status bar & bottom toolbar)
    y0, y1 = int(h * 0.14), int(h * 0.84)
    x0, x1 = int(w * 0.05), int(w * 0.88)
    roi = arr[y0:y1, x0:x1]
    r, g, b = roi[:, :, 0], roi[:, :, 1], roi[:, :, 2]

    # Bullish green vs bearish red pixel masks (works across TradingView, Groww, Binance, Zerodha themes)
    bull_mask = (g > r + 24) & (g > b + 15) & (g > 75)
    bear_mask = (r > g + 24) & (r > b + 15) & (r > 75)

    rw = max(1, roi.shape[1])
    split = int(rw * 0.68)
    recent_bull = int(np.sum(bull_mask[:, split:]))
    recent_bear = int(np.sum(bear_mask[:, split:]))
    total_bull = int(np.sum(bull_mask))
    total_bear = int(np.sum(bear_mask))

    # Find horizontal congestion bands (Support/Resistance levels by candle pixel rows)
    activity = np.sum(bull_mask | bear_mask, axis=1).astype(np.float32)
    rh = max(1, len(activity))
    top_slice = int(np.argmax(activity[: max(1, rh // 2)]))
    bot_slice = max(1, rh // 2) + int(np.argmax(activity[max(1, rh // 2) :]))
    res_pct = round(0.14 + (top_slice / float(rh)) * 0.70, 2)
    sup_pct = round(0.14 + (bot_slice / float(rh)) * 0.70, 2)

    # Check vertical center of mass of candles on right side vs left side to infer slope
    ys = np.arange(rh, dtype=np.float32)[:, None]
    left_mass = (bull_mask | bear_mask)[:, : int(rw * 0.4)]
    right_mass = (bull_mask | bear_mask)[:, split:]
    left_y = float(np.sum(ys * left_mass) / max(1, np.sum(left_mass))) if np.sum(left_mass) else rh * 0.5
    right_y = float(np.sum(ys * right_mass) / max(1, np.sum(right_mass))) if np.sum(right_mass) else rh * 0.5

    slope_up = right_y < left_y - rh * 0.04
    slope_down = right_y > left_y + rh * 0.04

    if slope_up and recent_bull >= recent_bear:
        signal = "BUY (Bullish Bias)"
        trend = "Uptrend / Higher Lows"
        conf = 68
        entry_pct = round(max(0.22, min(0.76, right_y / float(rh) * 0.70 + 0.14)), 2)
        sl_pct = min(0.84, round(entry_pct + 0.10, 2))
        tp_pct = max(0.16, round(entry_pct - 0.18, 2))
    elif slope_down and recent_bear > recent_bull:
        signal = "SELL (Bearish Bias)"
        trend = "Downtrend / Lower Highs"
        conf = 68
        entry_pct = round(max(0.22, min(0.76, right_y / float(rh) * 0.70 + 0.14)), 2)
        sl_pct = max(0.16, round(entry_pct - 0.10, 2))
        tp_pct = min(0.84, round(entry_pct + 0.18, 2))
    else:
        signal = "WAIT (Consolidation)"
        trend = "Sideways / Range-Bound"
        conf = 52
        entry_pct = 0.50
        sl_pct = 0.65
        tp_pct = 0.30

    is_hi = "hind" in language.lower()
    explanation = (
        f"Offline Pixel Scanner ({style}): Chart ke right-side mein {recent_bull} green aur {recent_bear} red candle signals mile. "
        f"Current trend '{trend}' lag raha hai. Upper resistance zone ~{int(res_pct*100)}% height par aur Support ~{int(sup_pct*100)}% par dikhta hai. "
        "Exact numerical price values padhne aur deep pattern detection ke liye AI Settings mein apni GEMINI_API_KEY daalein!"
        if is_hi
        else f"Offline Vision ({style}): Detected {recent_bull} bullish vs {recent_bear} bearish pixels in recent price action. Trend appears '{trend}'. Add GEMINI_API_KEY in Settings for full price OCR & pattern recognition."
    )

    return {
        "ok": True,
        "engine": "offline-pixel-vision",
        "signal": signal,
        "confidence": conf,
        "trend": trend,
        "patterns": ["Green/Red Momentum Cluster", "Horizontal S/R Density Zone"],
        "entryZone": f"Visual Zone {int(entry_pct * 100)}% (Confirm Breakout Candle)",
        "stopLoss": "Nearest Swing Low/High ke just bahar",
        "takeProfit1": "Next Resistance / Support Zone (1:1.5)",
        "takeProfit2": "Extended Trend Target (1:2.5)",
        "riskReward": "1 : 2.0",
        "visualOverlay": {
            "entryY": entry_pct,
            "slY": sl_pct,
            "tpY": tp_pct,
            "resY": res_pct,
            "supY": sup_pct,
        },
        "checklist": [
            "1. Wait for current candle to CLOSE before entering (no FOMO mid-candle entry).",
            "2. Risk max 1%–2% of your total capital on this single trade.",
            "3. Always place Stop-Loss immediately after entry.",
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
