"""Deterministic Options Chain, Max Pain, PCR, and Black-Scholes Greeks."""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Sequence


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def _norm_pdf(x: float) -> float:
    return math.exp(-0.5 * x * x) / math.sqrt(2.0 * math.pi)


def calculate_black_scholes_greeks(
    spot: float,
    strike: float,
    time_to_expiry_years: float,
    risk_free_rate: float,
    iv_decimal: float,
    option_type: str,
) -> Optional[Dict[str, float]]:
    if spot <= 0 or strike <= 0 or time_to_expiry_years <= 0 or iv_decimal <= 0:
        return None
    sqrt_t = math.sqrt(time_to_expiry_years)
    d1 = (math.log(spot / strike) + (risk_free_rate + 0.5 * iv_decimal * iv_decimal) * time_to_expiry_years) / (iv_decimal * sqrt_t)
    d2 = d1 - iv_decimal * sqrt_t
    pdf_d1 = _norm_pdf(d1)

    if option_type.upper() == "CE":
        delta = _norm_cdf(d1)
        theta_annual = -(spot * pdf_d1 * iv_decimal) / (2.0 * sqrt_t) - risk_free_rate * strike * math.exp(-risk_free_rate * time_to_expiry_years) * _norm_cdf(d2)
    else:
        delta = _norm_cdf(d1) - 1.0
        theta_annual = -(spot * pdf_d1 * iv_decimal) / (2.0 * sqrt_t) + risk_free_rate * strike * math.exp(-risk_free_rate * time_to_expiry_years) * _norm_cdf(-d2)

    gamma = pdf_d1 / (spot * iv_decimal * sqrt_t)
    vega = (spot * pdf_d1 * sqrt_t) / 100.0
    return {
        "delta": round(delta, 4),
        "gamma": round(gamma, 6),
        "theta_daily": round(theta_annual / 365.0, 4),
        "vega_pct": round(vega, 4),
    }


def calculate_max_pain(rows: Sequence[Dict[str, Any]]) -> Optional[float]:
    if not rows:
        return None
    min_pain = float("inf")
    max_pain_strike: Optional[float] = None
    for cand in rows:
        expiry_spot = float(cand["strike_price"])
        payout = 0.0
        for r in rows:
            strike = float(r["strike_price"])
            ce_oi = float(r.get("ce_oi") or 0)
            pe_oi = float(r.get("pe_oi") or 0)
            if expiry_spot > strike:
                payout += (expiry_spot - strike) * ce_oi
            elif expiry_spot < strike:
                payout += (strike - expiry_spot) * pe_oi
        if payout < min_pain:
            min_pain = payout
            max_pain_strike = expiry_spot
    return max_pain_strike


def analyze_option_chain(
    rows: Sequence[Dict[str, Any]], spot_price: Optional[float]
) -> Dict[str, Any]:
    if not rows:
        return {"ok": False, "pcr_oi": None, "max_pain": None, "atm_strike": None}
    total_ce_oi = sum(float(r.get("ce_oi") or 0) for r in rows)
    total_pe_oi = sum(float(r.get("pe_oi") or 0) for r in rows)
    pcr_oi = round(total_pe_oi / total_ce_oi, 4) if total_ce_oi > 0 else None
    atm = min(rows, key=lambda r: abs(float(r["strike_price"]) - spot_price))["strike_price"] if spot_price else None
    return {
        "ok": True,
        "spot_price": spot_price,
        "atm_strike": atm,
        "max_pain": calculate_max_pain(rows),
        "pcr_oi": pcr_oi,
        "total_ce_oi": int(total_ce_oi),
        "total_pe_oi": int(total_pe_oi),
    }
