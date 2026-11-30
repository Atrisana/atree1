"""Deterministic Technical Analysis Engine for AF Intelligence.

Zero AI involvement for numerical indicators. Validates missing data,
insufficient candles, zero division, and invalid intervals.
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Sequence


def _validate_period(period: int, name: str) -> None:
    if not isinstance(period, int) or period <= 0:
        raise ValueError(f"{name} period must be a positive integer.")


def calculate_sma(values: Sequence[float], period: int) -> List[Optional[float]]:
    _validate_period(period, "SMA")
    n = len(values)
    result: List[Optional[float]] = [None] * n
    if n < period:
        return result
    running = 0.0
    for i, val in enumerate(values):
        running += float(val)
        if i >= period:
            running -= float(values[i - period])
        if i >= period - 1:
            result[i] = round(running / period, 4)
    return result


def calculate_ema(values: Sequence[float], period: int) -> List[Optional[float]]:
    _validate_period(period, "EMA")
    n = len(values)
    result: List[Optional[float]] = [None] * n
    if n < period:
        return result
    k = 2.0 / (period + 1)
    prev = sum(float(v) for v in values[:period]) / period
    result[period - 1] = round(prev, 4)
    for i in range(period, n):
        prev = float(values[i]) * k + prev * (1.0 - k)
        result[i] = round(prev, 4)
    return result


def calculate_rsi(closes: Sequence[float], period: int = 14) -> List[Optional[float]]:
    _validate_period(period, "RSI")
    n = len(closes)
    result: List[Optional[float]] = [None] * n
    if n <= period:
        return result

    gains = 0.0
    losses = 0.0
    for i in range(1, period + 1):
        diff = float(closes[i]) - float(closes[i - 1])
        if diff >= 0:
            gains += diff
        else:
            losses += abs(diff)

    avg_gain = gains / period
    avg_loss = losses / period

    def _rsi(ag: float, al: float) -> float:
        if ag == 0.0 and al == 0.0:
            return 50.0
        if al == 0.0:
            return 100.0
        rs = ag / al
        return round(100.0 - (100.0 / (1.0 + rs)), 4)

    result[period] = _rsi(avg_gain, avg_loss)
    for i in range(period + 1, n):
        diff = float(closes[i]) - float(closes[i - 1])
        gain = diff if diff > 0 else 0.0
        loss = abs(diff) if diff < 0 else 0.0
        avg_gain = (avg_gain * (period - 1) + gain) / period
        avg_loss = (avg_loss * (period - 1) + loss) / period
        result[i] = _rsi(avg_gain, avg_loss)
    return result


def calculate_macd(
    closes: Sequence[float], fast: int = 12, slow: int = 26, signal: int = 9
) -> Dict[str, List[Optional[float]]]:
    fast_ema = calculate_ema(closes, fast)
    slow_ema = calculate_ema(closes, slow)
    n = len(closes)
    macd_line: List[Optional[float]] = [
        round(f - s, 4) if f is not None and s is not None else None
        for f, s in zip(fast_ema, slow_ema)
    ]

    valid_vals = [v for v in macd_line if v is not None]
    valid_idx = [i for i, v in enumerate(macd_line) if v is not None]
    sig_line: List[Optional[float]] = [None] * n
    hist_line: List[Optional[float]] = [None] * n

    sig_ema = calculate_ema(valid_vals, signal)
    for j, sv in enumerate(sig_ema):
        orig = valid_idx[j]
        if sv is not None and macd_line[orig] is not None:
            sig_line[orig] = sv
            hist_line[orig] = round(macd_line[orig] - sv, 4)  # type: ignore[operator]

    return {"macd_line": macd_line, "signal_line": sig_line, "histogram": hist_line}


def calculate_bollinger_bands(
    closes: Sequence[float], period: int = 20, std_mult: float = 2.0
) -> Dict[str, List[Optional[float]]]:
    middle = calculate_sma(closes, period)
    n = len(closes)
    upper: List[Optional[float]] = [None] * n
    lower: List[Optional[float]] = [None] * n
    for i in range(period - 1, n):
        m = middle[i]
        if m is None:
            continue
        window = [float(x) for x in closes[i - period + 1 : i + 1]]
        var = sum((x - m) ** 2 for x in window) / period
        sd = math.sqrt(var)
        upper[i] = round(m + std_mult * sd, 4)
        lower[i] = round(m - std_mult * sd, 4)
    return {"upper": upper, "middle": middle, "lower": lower}


def calculate_vwap(candles: Sequence[Dict[str, Any]]) -> List[Optional[float]]:
    cum_pv = 0.0
    cum_vol = 0.0
    out: List[Optional[float]] = []
    for c in candles:
        tp = (float(c["high"]) + float(c["low"]) + float(c["close"])) / 3.0
        vol = float(c.get("volume", 0) or 0)
        cum_pv += tp * vol
        cum_vol += vol
        out.append(round(cum_pv / cum_vol, 4) if cum_vol > 0 else None)
    return out


def calculate_atr(candles: Sequence[Dict[str, Any]], period: int = 14) -> List[Optional[float]]:
    _validate_period(period, "ATR")
    n = len(candles)
    out: List[Optional[float]] = [None] * n
    if n <= period:
        return out
    trs = [float(candles[0]["high"]) - float(candles[0]["low"])]
    for i in range(1, n):
        pc = float(candles[i - 1]["close"])
        h = float(candles[i]["high"])
        l = float(candles[i]["low"])
        trs.append(max(h - l, abs(h - pc), abs(l - pc)))
    atr = sum(trs[1 : period + 1]) / period
    out[period] = round(atr, 4)
    for i in range(period + 1, n):
        atr = (atr * (period - 1) + trs[i]) / period
        out[i] = round(atr, 4)
    return out


def calculate_adx(candles: Sequence[Dict[str, Any]], period: int = 14) -> Dict[str, List[Optional[float]]]:
    _validate_period(period, "ADX")
    n = len(candles)
    adx: List[Optional[float]] = [None] * n
    plus_di: List[Optional[float]] = [None] * n
    minus_di: List[Optional[float]] = [None] * n
    if n <= period * 2:
        return {"adx": adx, "plus_di": plus_di, "minus_di": minus_di}

    tr_list = [0.0]
    pdm_list = [0.0]
    mdm_list = [0.0]
    for i in range(1, n):
        up = float(candles[i]["high"]) - float(candles[i - 1]["high"])
        down = float(candles[i - 1]["low"]) - float(candles[i]["low"])
        pdm_list.append(up if up > down and up > 0 else 0.0)
        mdm_list.append(down if down > up and down > 0 else 0.0)
        pc = float(candles[i - 1]["close"])
        tr_list.append(
            max(
                float(candles[i]["high"]) - float(candles[i]["low"]),
                abs(float(candles[i]["high"]) - pc),
                abs(float(candles[i]["low"]) - pc),
            )
        )

    s_tr = sum(tr_list[1 : period + 1])
    s_pdm = sum(pdm_list[1 : period + 1])
    s_mdm = sum(mdm_list[1 : period + 1])
    dx_list: List[Optional[float]] = [None] * n

    for i in range(period, n):
        if i > period:
            s_tr = s_tr - s_tr / period + tr_list[i]
            s_pdm = s_pdm - s_pdm / period + pdm_list[i]
            s_mdm = s_mdm - s_mdm / period + mdm_list[i]
        if s_tr == 0:
            continue
        pdi = (s_pdm / s_tr) * 100.0
        mdi = (s_mdm / s_tr) * 100.0
        plus_di[i] = round(pdi, 4)
        minus_di[i] = round(mdi, 4)
        di_sum = pdi + mdi
        dx_list[i] = 0.0 if di_sum == 0 else (abs(pdi - mdi) / di_sum) * 100.0

    first_idx = period * 2 - 1
    seed = [x for x in dx_list[period : first_idx + 1] if x is not None]
    if len(seed) == period:
        prev = sum(seed) / period
        adx[first_idx] = round(prev, 4)
        for i in range(first_idx + 1, n):
            dx = dx_list[i]
            if dx is not None:
                prev = (prev * (period - 1) + dx) / period
                adx[i] = round(prev, 4)
    return {"adx": adx, "plus_di": plus_di, "minus_di": minus_di}


def calculate_stochastic(
    candles: Sequence[Dict[str, Any]], k_period: int = 14, d_period: int = 3
) -> Dict[str, List[Optional[float]]]:
    _validate_period(k_period, "Stochastic K")
    _validate_period(d_period, "Stochastic D")
    n = len(candles)
    k_vals: List[Optional[float]] = [None] * n
    d_vals: List[Optional[float]] = [None] * n
    if n < k_period:
        return {"k": k_vals, "d": d_vals}
    for i in range(k_period - 1, n):
        window = candles[i - k_period + 1 : i + 1]
        hh = max(float(c["high"]) for c in window)
        ll = min(float(c["low"]) for c in window)
        rng = hh - ll
        k_vals[i] = 50.0 if rng == 0 else round(((float(candles[i]["close"]) - ll) / rng) * 100.0, 4)
    for i in range(k_period - 1 + d_period - 1, n):
        win = [k_vals[j] for j in range(i - d_period + 1, i + 1) if k_vals[j] is not None]
        if len(win) == d_period:
            d_vals[i] = round(sum(win) / d_period, 4)  # type: ignore[arg-type]
    return {"k": k_vals, "d": d_vals}


def calculate_obv(candles: Sequence[Dict[str, Any]]) -> List[int]:
    if not candles:
        return []
    obv = [int(candles[0].get("volume", 0) or 0)]
    for i in range(1, len(candles)):
        vol = int(candles[i].get("volume", 0) or 0)
        if float(candles[i]["close"]) > float(candles[i - 1]["close"]):
            obv.append(obv[-1] + vol)
        elif float(candles[i]["close"]) < float(candles[i - 1]["close"]):
            obv.append(obv[-1] - vol)
        else:
            obv.append(obv[-1])
    return obv


def identify_support_resistance(candles: Sequence[Dict[str, Any]], pivot_window: int = 3) -> Dict[str, List[float]]:
    n = len(candles)
    if n < pivot_window * 2 + 1:
        return {"support": [], "resistance": []}
    supports: List[float] = []
    resistances: List[float] = []
    for i in range(pivot_window, n - pivot_window):
        is_low = all(float(candles[j]["low"]) > float(candles[i]["low"]) for j in range(i - pivot_window, i + pivot_window + 1) if j != i)
        is_high = all(float(candles[j]["high"]) < float(candles[i]["high"]) for j in range(i - pivot_window, i + pivot_window + 1) if j != i)
        if is_low:
            supports.append(round(float(candles[i]["low"]), 2))
        if is_high:
            resistances.append(round(float(candles[i]["high"]), 2))
    return {"support": supports[-4:], "resistance": resistances[-4:]}


def calculate_returns(closes: Sequence[float]) -> List[float]:
    returns: List[float] = []
    for i in range(1, len(closes)):
        prev = float(closes[i - 1])
        if prev > 0:
            returns.append((float(closes[i]) - prev) / prev)
    return returns


def calculate_volatility(returns: Sequence[float], periods_per_year: int = 252) -> Optional[float]:
    if len(returns) < 2:
        return None
    mean = sum(returns) / len(returns)
    var = sum((r - mean) ** 2 for r in returns) / (len(returns) - 1)
    return round(math.sqrt(var) * math.sqrt(periods_per_year) * 100.0, 4)


def calculate_drawdown(closes: Sequence[float]) -> Dict[str, Any]:
    if not closes:
        return {"max_drawdown_pct": None, "drawdown_series": []}
    peak = float(closes[0])
    max_dd = 0.0
    series: List[float] = []
    for p in closes:
        fp = float(p)
        if fp > peak:
            peak = fp
        dd = ((fp - peak) / peak) * 100.0 if peak > 0 else 0.0
        series.append(round(dd, 4))
        if dd < max_dd:
            max_dd = dd
    return {"max_drawdown_pct": round(max_dd, 4), "drawdown_series": series}
