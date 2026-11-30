"""Deterministic Portfolio Risk Analytics Engine."""
from __future__ import annotations

import math
from typing import Dict, Optional, Sequence


def calculate_sharpe_ratio(
    returns: Sequence[float], risk_free_rate_annual: float = 0.068, periods_per_year: int = 252
) -> Optional[float]:
    if len(returns) < 5:
        return None
    rf_period = risk_free_rate_annual / periods_per_year
    excess = [r - rf_period for r in returns]
    mean_ex = sum(excess) / len(excess)
    sd = math.sqrt(sum((x - mean_ex) ** 2 for x in excess) / (len(excess) - 1))
    if sd == 0:
        return None
    return round((mean_ex / sd) * math.sqrt(periods_per_year), 4)


def calculate_var_cvar(returns: Sequence[float], confidence: float = 0.95) -> Dict[str, Optional[float]]:
    if len(returns) < 10:
        return {"var_pct": None, "cvar_pct": None}
    sorted_r = sorted(returns)
    idx = max(0, int((1.0 - confidence) * len(sorted_r)))
    var_val = sorted_r[idx]
    tail = sorted_r[: max(1, idx + 1)]
    cvar_val = sum(tail) / len(tail)
    return {"var_pct": round(var_val * 100.0, 4), "cvar_pct": round(cvar_val * 100.0, 4)}
