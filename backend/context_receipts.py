"""_meta-only context receipts for MCP read tools (MYGIST-6).

Measures how many tokens a read tool returned versus the user's full enabled
persona baseline, attaches the compact receipt ONLY in MCP `_meta` (never
inline in the response payload or structured_content), and records numeric
totals in `mcp_activity`.

Rules:
  - Receipts live in `_meta["receipt"]` only, never inline in the tool payload.
  - `get_raw` is exempt because it is intentionally the full-dump export path.
  - Zero persona content stored, zero external telemetry, never breaks a call.
"""
from __future__ import annotations

import json
import logging
import math
from collections import OrderedDict
from typing import Any, Optional

from fastmcp.server.middleware import Middleware
from fastmcp.tools import InputRequiredToolResult

import db
import mcp_activity

logger = logging.getLogger(__name__)

# Read tools that attach a compact _meta["receipt"] and record token totals.
# `get_raw` is intentionally excluded (it is the full-dump baseline path).
RECEIPT_TOOLS: frozenset[str] = frozenset({
    "get_context",
    "search_context",
    "get_entity",
    "prime",
})

BASELINE_CACHE_MAX = 256

# Bounded per-process LRU cache keyed by (user_id, max_updated_at, row_count).
# Both persona sections and `_settings` live in `persona_data` and bump
# `updated_at` on every write, so any content edit or section toggle invalidates
# automatically with zero stale baselines.
_baseline_cache: OrderedDict[tuple[str, Any, int], int] = OrderedDict()


def clear_baseline_cache() -> None:
    """Clear the in-process baseline char cache (mainly for tests)."""
    _baseline_cache.clear()


def compact_json_len(obj: Any) -> int:
    """Length in chars of compact JSON matching what clients receive."""
    return len(json.dumps(obj, ensure_ascii=False, separators=(",", ":"), default=str))


def tokens_for_chars(chars: int) -> int:
    """Deterministic ~4 chars/token estimate matching persona_prime and curator."""
    return math.ceil(max(0, int(chars)) / 4)


def build_receipt(
    returned_chars: int,
    full_chars: int,
    trim_reason: Optional[str] = None,
) -> dict[str, Any]:
    """Build a compact (~75-char) context receipt dict for `_meta["receipt"]`."""
    tokens_returned = tokens_for_chars(returned_chars)
    tokens_full_persona = tokens_for_chars(full_chars)
    if tokens_full_persona > 0:
        raw_saved = (1.0 - (tokens_returned / tokens_full_persona)) * 100.0
        saved_pct = round(max(0.0, min(100.0, raw_saved)), 1)
    else:
        saved_pct = 0.0
    return {
        "tokens_returned": tokens_returned,
        "tokens_full_persona": tokens_full_persona,
        "saved_pct": saved_pct,
        "trim_reason": trim_reason,
    }


def baseline_chars(user_id: str) -> int:
    """Serialized char length of all enabled persona sections for `user_id`."""
    import persona_store
    import settings_store

    uid = str(user_id)
    with db.get_pool().connection() as conn:
        row = conn.execute(
            "select max(updated_at) as max_updated_at, count(*) as row_count"
            "  from persona_data"
            " where user_id = %s",
            (uid,),
        ).fetchone()
    max_updated_at = row["max_updated_at"] if row else None
    row_count = int(row["row_count"]) if row else 0
    cache_key = (uid, max_updated_at, row_count)

    cached = _baseline_cache.get(cache_key)
    if cached is not None:
        _baseline_cache.move_to_end(cache_key)
        return cached

    tok = db.current_user_id.set(uid)
    try:
        enabled = settings_store.enabled_sections()
        data = {ft: persona_store.load(ft) for ft in sorted(enabled)}
    finally:
        db.current_user_id.reset(tok)

    chars = compact_json_len(data)
    _baseline_cache[cache_key] = chars
    _baseline_cache.move_to_end(cache_key)
    while len(_baseline_cache) > BASELINE_CACHE_MAX:
        _baseline_cache.popitem(last=False)
    return chars


def _trim_reason(tool_name: str, payload: dict[str, Any]) -> Optional[str]:
    if tool_name == "get_context":
        return "budget" if payload.get("trimmed") else None
    if tool_name == "prime":
        return "budget" if payload.get("truncated") else None
    if tool_name == "get_entity":
        entities = payload.get("entities")
        if isinstance(entities, list) and any(
            isinstance(e, dict) and e.get("deferred") for e in entities
        ):
            return "deferred"
        return None
    return None


def _returned_chars(tool_name: str, payload: dict[str, Any]) -> int:
    if tool_name == "prime" and isinstance(payload.get("text"), str):
        return len(payload["text"])
    return compact_json_len(payload)


class ReceiptsMiddleware(Middleware):
    """Attach `_meta["receipt"]` to eligible read tool results and record totals.

    Never mutates `result.content` or `result.structured_content`: receipts
    travel strictly in MCP `_meta` so tool payloads stay clean for the model.
    """

    async def on_call_tool(self, context, call_next):
        result = await call_next(context)
        if isinstance(result, InputRequiredToolResult):
            return result
        if getattr(result, "is_error", False):
            return result

        tool_name = getattr(getattr(context, "message", None), "name", "") or ""
        if tool_name not in RECEIPT_TOOLS:
            return result

        payload = getattr(result, "structured_content", None)
        if not isinstance(payload, dict):
            return result

        try:
            user_id = db.current_user_id.get()
        except LookupError:
            return result

        try:
            full_chars = baseline_chars(user_id)
            ret_chars = _returned_chars(tool_name, payload)
            receipt = build_receipt(
                ret_chars,
                full_chars,
                trim_reason=_trim_reason(tool_name, payload),
            )
            existing_meta = getattr(result, "meta", None) or {}
            result.meta = {**existing_meta, "receipt": receipt}

            client = db.current_client.get() or mcp_activity.client_label(context)
            mcp_activity.record_tokens(
                client,
                "tools/call",
                tool_name,
                receipt["tokens_returned"],
                receipt["tokens_full_persona"],
            )
        except Exception as exc:  # pragma: no cover - defensive
            logger.debug("context_receipts failed: %s", exc)

        return result


def register(mcp) -> None:
    """Attach ReceiptsMiddleware to a FastMCP server (idempotent)."""
    if not any(isinstance(m, ReceiptsMiddleware) for m in mcp.middleware):
        mcp.add_middleware(ReceiptsMiddleware())
