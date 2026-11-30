import asyncio
import sys
import unittest
from pathlib import Path

# Add backend/ to Python path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.analytics.indicators import (
    calculate_adx,
    calculate_atr,
    calculate_bollinger_bands,
    calculate_drawdown,
    calculate_ema,
    calculate_macd,
    calculate_obv,
    calculate_returns,
    calculate_rsi,
    calculate_sma,
    calculate_stochastic,
    calculate_volatility,
    calculate_vwap,
    identify_support_resistance,
)
from app.analytics.options import analyze_option_chain, calculate_black_scholes_greeks, calculate_max_pain
from app.analytics.risk import calculate_sharpe_ratio, calculate_var_cvar
from app.integrations.openrouter.gateway import (
    OPENROUTER_AUTO_MODEL,
    clamp_max_tokens,
    classify_task_for_auto_selection,
    execute_with_model_fallback,
    run_parallel_research,
)
from app.integrations.upstox.client import parse_upstox_candles, parse_upstox_quotes
from app.security.auth import MasterKeyManager, RateLimiter


def sample_candles(n: int = 60):
    out = []
    price = 1000.0
    for i in range(n):
        open_p = price
        close_p = round(open_p + (i % 5 - 1.5) * 4.2, 2)
        high_p = round(max(open_p, close_p) + 6.0, 2)
        low_p = round(min(open_p, close_p) - 5.0, 2)
        out.append({
            "time": f"2026-01-{(i % 28) + 1:02d}",
            "open": open_p,
            "high": high_p,
            "low": low_p,
            "close": close_p,
            "volume": 100000 + i * 1500,
        })
        price = close_p
    return out


class TestAFBackend(unittest.TestCase):
    def test_technical_indicators(self):
        candles = sample_candles(65)
        closes = [c["close"] for c in candles]

        sma = calculate_sma(closes, 20)
        self.assertIsNone(sma[18])
        self.assertIsNotNone(sma[19])

        ema = calculate_ema(closes, 20)
        self.assertIsNotNone(ema[-1])

        rsi = calculate_rsi(closes, 14)
        self.assertTrue(0 <= rsi[-1] <= 100)

        macd = calculate_macd(closes)
        self.assertIsNotNone(macd["macd_line"][-1])
        self.assertIsNotNone(macd["signal_line"][-1])

        bb = calculate_bollinger_bands(closes, 20, 2.0)
        self.assertGreater(bb["upper"][-1], bb["middle"][-1])
        self.assertGreater(bb["middle"][-1], bb["lower"][-1])

        vwap = calculate_vwap(candles)
        self.assertGreater(vwap[-1], 0)

        atr = calculate_atr(candles, 14)
        self.assertGreater(atr[-1], 0)

        adx = calculate_adx(candles, 14)
        self.assertGreaterEqual(adx["adx"][-1], 0)

        stoch = calculate_stochastic(candles, 14, 3)
        self.assertTrue(0 <= stoch["k"][-1] <= 100)

        obv = calculate_obv(candles)
        self.assertEqual(len(obv), len(candles))

        sr = identify_support_resistance(candles, 3)
        self.assertIn("support", sr)
        self.assertIn("resistance", sr)

        rets = calculate_returns(closes)
        vol = calculate_volatility(rets)
        self.assertGreater(vol, 0)

        dd = calculate_drawdown(closes)
        self.assertLessEqual(dd["max_drawdown_pct"], 0)

    def test_options_and_risk(self):
        chain = [
            {"strike_price": 24000, "ce_oi": 120000, "pe_oi": 280000},
            {"strike_price": 24200, "ce_oi": 180000, "pe_oi": 310000},
            {"strike_price": 24400, "ce_oi": 350000, "pe_oi": 160000},
        ]
        self.assertEqual(calculate_max_pain(chain), 24200.0)
        summary = analyze_option_chain(chain, 24215.0)
        self.assertTrue(summary["ok"])
        self.assertGreater(summary["pcr_oi"], 1.0)

        greeks = calculate_black_scholes_greeks(24200, 24200, 7 / 365, 0.068, 0.14, "CE")
        self.assertIsNotNone(greeks)
        self.assertTrue(0.4 < greeks["delta"] < 0.7)

        rets = [0.01, -0.005, 0.012, -0.008, 0.004, 0.007, -0.011, 0.009, 0.002, -0.006, 0.015]
        self.assertIsNotNone(calculate_sharpe_ratio(rets))
        var_res = calculate_var_cvar(rets, 0.95)
        self.assertLess(var_res["cvar_pct"], 0)

    def test_security_and_rate_limiter(self):
        km = MasterKeyManager()
        h = km.hash_key("AF-Master-Key-2026!")
        self.assertTrue(km.verify_key("AF-Master-Key-2026!", h))
        self.assertFalse(km.verify_key("Wrong-Key", h))

        rl = RateLimiter(max_attempts=3, window_sec=60)
        for _ in range(2):
            locked, _ = rl.record_failure("10.0.0.5")
            self.assertFalse(locked)
        locked, _ = rl.record_failure("10.0.0.5")
        self.assertTrue(locked)
        allowed, retry = rl.check_allowed("10.0.0.5")
        self.assertFalse(allowed)
        self.assertGreater(retry, 0)

    def test_upstox_parsers(self):
        quotes = parse_upstox_quotes(
            {"data": {"NSE_EQ:RELIANCE": {"last_price": 2950.0, "ohlc": {"close": 2920.0}, "volume": 120000}}},
            ["NSE_EQ|RELIANCE", "NSE_EQ|MISSING"],
        )
        self.assertEqual(quotes[0]["data_status"], "LIVE")
        self.assertEqual(quotes[1]["data_status"], "UNAVAILABLE")

        candles = parse_upstox_candles(
            {"data": {"candles": [["2026-11-28T00:00:00", 100, 105, 99, 104, 5000]]}}
        )
        self.assertEqual(len(candles), 1)
        self.assertEqual(candles[0]["close"], 104.0)

    def test_openrouter_token_ceiling_and_parallel_failover(self):
        self.assertEqual(clamp_max_tokens(9999), 2000)
        self.assertEqual(clamp_max_tokens(1500), 1500)

        async def worker_a(key: str, max_tok: int):
            return {"ok": True, "key": key, "max_tokens": max_tok}

        async def worker_b(key: str, max_tok: int):
            if key == "bad-key-2":
                raise RuntimeError("Simulated Key 2 rate limit")
            return {"ok": True, "key": key, "max_tokens": max_tok}

        res = asyncio.run(run_parallel_research("good-key-1", "bad-key-2", worker_a, worker_b, 4000))
        self.assertEqual(res["max_tokens_enforced"], 2000)
        self.assertTrue(res["worker_a"]["ok"])
        self.assertTrue(res["worker_b"]["ok"])
        self.assertEqual(res["worker_b"]["key"], "good-key-1")

        simple_sel = classify_task_for_auto_selection("What is the latest price of TCS?", "Market", {"symbol": "TCS"})
        self.assertEqual(simple_sel["selected_tier"], "simple")

        complex_sel = classify_task_for_auto_selection(
            "Compare Nifty Bank options volatility skew and drawdown", "Options", {"symbol": "NIFTY BANK"}
        )
        self.assertEqual(complex_sel["selected_tier"], "complex")
        self.assertIn(OPENROUTER_AUTO_MODEL, complex_sel["fallback_chain"])

        native_sel = classify_task_for_auto_selection("Macro view", "Macro", {}, requested_mode="openrouter_auto")
        self.assertEqual(native_sel["worker_model"], OPENROUTER_AUTO_MODEL)

        tried = []

        async def mock_model_call(model_id: str, max_tok: int):
            tried.append((model_id, max_tok))
            if model_id == "deepseek/deepseek-r1":
                return {"ok": False, "error": "404 model unavailable"}
            return {"ok": True, "model": model_id, "max_tokens": max_tok}

        fb = asyncio.run(
            execute_with_model_fallback(["deepseek/deepseek-r1", OPENROUTER_AUTO_MODEL], mock_model_call, 9999)
        )
        self.assertTrue(fb["ok"])
        self.assertEqual(fb["model"], OPENROUTER_AUTO_MODEL)
        self.assertEqual(tried[0], ("deepseek/deepseek-r1", 2000))
        self.assertEqual(tried[1], (OPENROUTER_AUTO_MODEL, 2000))


if __name__ == "__main__":
    unittest.main()
