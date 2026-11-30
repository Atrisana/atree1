"""Modular Read-Only Upstox v2/v3 Client for FastAPI Backend."""
from __future__ import annotations

from typing import Any, Dict, List


UPSTOX_BASE_URL = "https://api.upstox.com"


def parse_upstox_quotes(payload: Dict[str, Any], requested_keys: List[str]) -> List[Dict[str, Any]]:
    data = payload.get("data") or {}
    results: List[Dict[str, Any]] = []
    for key in requested_keys:
        entry = data.get(key) or data.get(key.replace("|", ":"))
        if not entry or "last_price" not in entry:
            results.append({"instrument_key": key, "last_price": None, "data_status": "UNAVAILABLE"})
            continue
        ohlc = entry.get("ohlc") or {}
        last_price = float(entry["last_price"])
        prev_close = float(ohlc["close"]) if ohlc.get("close") is not None else None
        net_change = entry.get("net_change")
        if net_change is None and prev_close is not None:
            net_change = round(last_price - prev_close, 2)
        change_pct = round((float(net_change) / prev_close) * 100.0, 2) if prev_close and net_change is not None else None
        results.append(
            {
                "instrument_key": key,
                "last_price": last_price,
                "prev_close": prev_close,
                "change_abs": net_change,
                "change_pct": change_pct,
                "volume": entry.get("volume"),
                "data_status": "LIVE",
                "exchange_timestamp": entry.get("timestamp"),
            }
        )
    return results


def parse_upstox_candles(payload: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = (payload.get("data") or {}).get("candles") or []
    candles = []
    for row in raw:
        if len(row) >= 6:
            candles.append(
                {
                    "time": str(row[0])[:10],
                    "open": float(row[1]),
                    "high": float(row[2]),
                    "low": float(row[3]),
                    "close": float(row[4]),
                    "volume": int(row[5] or 0),
                }
            )
    candles.sort(key=lambda c: c["time"])
    return candles
