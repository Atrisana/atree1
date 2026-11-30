"""Dual-Key Parallel OpenRouter AI Gateway with Task-Aware Auto Selection & Strict 2,000-Token Limit."""
from __future__ import annotations

import asyncio
import json
from typing import Any, Awaitable, Callable, Dict, List, Optional

HARD_OUTPUT_TOKEN_LIMIT = 2000
OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions"
OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"
OPENROUTER_AUTO_MODEL = "openrouter/auto"

DEFAULT_MODEL_REGISTRY: Dict[str, str] = {
    "simple": "openai/gpt-4o-mini",
    "interpret": "anthropic/claude-3.5-sonnet",
    "complex": "deepseek/deepseek-r1",
    "synthesis": "anthropic/claude-3.5-sonnet",
}

COMPLEX_SIGNALS = (
    "compare",
    "versus",
    "vs",
    "option",
    "greeks",
    "volatility",
    "drawdown",
    "sharpe",
    "sortino",
    "risk",
    "scenario",
    "valuation",
    "macro",
    "contradiction",
    "portfolio",
    "allocation",
    "strategy",
)

SIMPLE_SIGNALS = (
    "what is",
    "define",
    "price of",
    "latest price",
    "symbol",
    "sector",
    "summary of",
    "list",
)


def clamp_max_tokens(requested: Optional[int]) -> int:
    if requested is None or requested <= 0:
        return HARD_OUTPUT_TOKEN_LIMIT
    return min(int(requested), HARD_OUTPUT_TOKEN_LIMIT)


def _unique_chain(items: List[str]) -> List[str]:
    seen = set()
    out: List[str] = []
    for item in items:
        if item and item not in seen:
            seen.add(item)
            out.append(item)
    return out


def classify_task_for_auto_selection(
    question: str,
    category: str = "",
    verified_data_context: Optional[Dict[str, Any]] = None,
    requested_mode: str = "auto",
    global_mode: str = "task_aware",
    registry: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    models = {**DEFAULT_MODEL_REGISTRY, **(registry or {})}
    if requested_mode == "openrouter_auto" or (requested_mode == "auto" and global_mode == "openrouter_auto"):
        return {
            "strategy": "openrouter_native_auto",
            "selected_tier": "openrouter_auto",
            "worker_model": OPENROUTER_AUTO_MODEL,
            "synthesis_model": OPENROUTER_AUTO_MODEL,
            "fallback_chain": _unique_chain([OPENROUTER_AUTO_MODEL, models["interpret"], models["simple"]]),
            "reason": "Delegated routing to OpenRouter native openrouter/auto meta-router.",
        }

    if requested_mode == "simple":
        return {
            "strategy": "manual_simple",
            "selected_tier": "simple",
            "worker_model": models["simple"],
            "synthesis_model": models["interpret"],
            "fallback_chain": _unique_chain([models["simple"], OPENROUTER_AUTO_MODEL, models["interpret"]]),
            "reason": "User explicitly requested economical Simple tier.",
        }

    if requested_mode == "deep":
        return {
            "strategy": "manual_deep",
            "selected_tier": "complex",
            "worker_model": models["complex"],
            "synthesis_model": models["synthesis"],
            "fallback_chain": _unique_chain([models["complex"], models["interpret"], OPENROUTER_AUTO_MODEL, models["simple"]]),
            "reason": "User explicitly requested Deep advanced reasoning tier.",
        }

    if requested_mode == "standard" or global_mode == "manual":
        return {
            "strategy": "manual_registry" if global_mode == "manual" else "manual_standard",
            "selected_tier": "interpret",
            "worker_model": models["interpret"],
            "synthesis_model": models["synthesis"],
            "fallback_chain": _unique_chain([models["interpret"], OPENROUTER_AUTO_MODEL, models["simple"]]),
            "reason": "Using configured Interpret tier.",
        }

    q_lower = question.lower()
    cat_lower = category.lower()
    ctx_size = len(json.dumps(verified_data_context or {}))

    if any(kw in q_lower or kw in cat_lower for kw in COMPLEX_SIGNALS) or len(q_lower) > 220 or ctx_size > 2600:
        return {
            "strategy": "task_aware_auto",
            "selected_tier": "complex",
            "worker_model": models["complex"],
            "synthesis_model": models["synthesis"],
            "fallback_chain": _unique_chain([models["complex"], models["interpret"], OPENROUTER_AUTO_MODEL, models["simple"]]),
            "reason": "Auto-selected Complex reasoning tier based on multi-factor/risk/derivatives query complexity.",
        }

    if any(kw in q_lower for kw in SIMPLE_SIGNALS) and len(q_lower) < 95 and ctx_size < 1200:
        return {
            "strategy": "task_aware_auto",
            "selected_tier": "simple",
            "worker_model": models["simple"],
            "synthesis_model": models["interpret"],
            "fallback_chain": _unique_chain([models["simple"], OPENROUTER_AUTO_MODEL, models["interpret"]]),
            "reason": "Auto-selected Simple economical tier for concise factual extraction.",
        }

    return {
        "strategy": "task_aware_auto",
        "selected_tier": "interpret",
        "worker_model": models["interpret"],
        "synthesis_model": models["synthesis"],
        "fallback_chain": _unique_chain([models["interpret"], OPENROUTER_AUTO_MODEL, models["simple"]]),
        "reason": "Auto-selected Interpret tier for balanced financial and technical analysis.",
    }


async def execute_with_model_fallback(
    model_candidates: List[str],
    call_fn: Callable[[str, int], Awaitable[Dict[str, Any]]],
    requested_tokens: int = HARD_OUTPUT_TOKEN_LIMIT,
) -> Dict[str, Any]:
    enforced_tokens = clamp_max_tokens(requested_tokens)
    last_res: Optional[Dict[str, Any]] = None
    for model_id in _unique_chain(model_candidates):
        res = await call_fn(model_id, enforced_tokens)
        last_res = res
        if res.get("ok"):
            return res
        if "401" in str(res.get("error", "")):
            return res
    return last_res or {
        "ok": False,
        "max_tokens_enforced": enforced_tokens,
        "error": "No OpenRouter model candidates succeeded.",
    }


async def run_parallel_research(
    key_1: str,
    key_2: str,
    worker_a_fn: Callable[[str, int], Awaitable[Dict[str, Any]]],
    worker_b_fn: Callable[[str, int], Awaitable[Dict[str, Any]]],
    requested_tokens: int = 2000,
) -> Dict[str, Any]:
    enforced_tokens = clamp_max_tokens(requested_tokens)
    slot_a_key = key_1 or key_2
    slot_b_key = key_2 or key_1

    res_a, res_b = await asyncio.gather(
        worker_a_fn(slot_a_key, enforced_tokens),
        worker_b_fn(slot_b_key, enforced_tokens),
        return_exceptions=True,
    )

    if isinstance(res_a, Exception) and not isinstance(res_b, Exception) and key_2:
        res_a = await worker_a_fn(key_2, enforced_tokens)
    elif isinstance(res_b, Exception) and not isinstance(res_a, Exception) and key_1:
        res_b = await worker_b_fn(key_1, enforced_tokens)

    return {
        "max_tokens_enforced": enforced_tokens,
        "worker_a": {"ok": False, "error": str(res_a)} if isinstance(res_a, Exception) else res_a,
        "worker_b": {"ok": False, "error": str(res_b)} if isinstance(res_b, Exception) else res_b,
    }
