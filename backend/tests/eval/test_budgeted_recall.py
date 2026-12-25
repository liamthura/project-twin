"""Layer 1 — Offline Reproducible Budgeted Recall Benchmark (MYGIST-6).

Evaluates MyGist's deterministic retrieval paths over the 145-entry synthetic
`golden_persona.json` across three strict token budgets against the full-dump
`get_raw` baseline:
  - 600 tokens:  `prime(budget=600)` — identity + standing instructions recall
  - 2000 tokens: `get_context(scope="minimal")` + `search_context` -> `get_entity`
  - 4000 tokens: `get_context(scope=..., detail="titles")` + `get_entity`

Runs 100% offline with zero external API keys and zero network egress.
"""
from __future__ import annotations

import json

import anyio
import pytest
from fastmcp import Client

import context_receipts
import db
import persona_store
import scopes
import server
from tests.eval import benchmark, report


def _seed_golden_user(username: str = "eval-golden") -> str:
    user_id, _ = db.create_user(username, password="correct horse battery")
    uid = str(user_id)
    golden = benchmark.load_golden_persona()
    tok = db.current_user_id.set(uid)
    try:
        for file_type, blob in golden.items():
            persona_store.save(file_type, blob)
    finally:
        db.current_user_id.reset(tok)
    context_receipts.clear_baseline_cache()
    return uid


def _mcp_session(fn, *, user_id: str, grant=(scopes.READ,)):
    import main  # noqa: F401 - ensures ScopeMiddleware is attached to server.mcp

    async def _run():
        s_tok = scopes.current_scopes.set(scopes.expand(grant))
        u_tok = db.current_user_id.set(user_id)
        try:
            async with Client(server.mcp) as client:
                return await fn(client)
        finally:
            db.current_user_id.reset(u_tok)
            scopes.current_scopes.reset(s_tok)

    return anyio.run(_run)


def _assert_meta_only_receipt(res, tool_name: str) -> dict:
    assert not res.is_error, f"{tool_name} returned error"
    assert isinstance(res.meta, dict) and "receipt" in res.meta, (
        f"{tool_name} missing _meta['receipt']"
    )
    receipt = res.meta["receipt"]
    assert set(receipt.keys()) == {
        "tokens_returned",
        "tokens_full_persona",
        "saved_pct",
        "trim_reason",
    }
    # Receipts MUST live in _meta ONLY — never inline in structured_content or text.
    assert "receipt" not in (res.structured_content or {}), (
        f"{tool_name} leaked receipt inline into structured_content"
    )
    if res.content and hasattr(res.content[0], "text"):
        parsed = json.loads(res.content[0].text)
        assert "receipt" not in parsed, f"{tool_name} leaked receipt inline into text payload"
    return receipt


@pytest.mark.nodb
def test_golden_persona_fixture_shape_and_offline_report():
    """Golden persona has >= 120 entries, sensitive canaries, and a runnable Markdown report."""
    persona = benchmark.load_golden_persona()
    counts = benchmark.count_id_entries(persona)
    total = sum(counts.values())
    assert 120 <= total <= 200, f"expected 120-200 entries, got {total}"
    assert set(counts.keys()) >= {
        "profile",
        "preferences",
        "projects",
        "knowledge",
        "goals",
        "lifestyle",
        "learning_log",
        "circle",
    }

    raw_blob = json.dumps(persona, ensure_ascii=False)
    for canary in benchmark.SENSITIVE_CANARIES:
        assert canary in raw_blob

    offline = benchmark.evaluate_offline()
    for tier in offline["tiers"]:
        assert tier["recall_pct"] >= 80.0
        assert tier["avg_saved_pct"] >= 70.0
        assert tier["within_budget"] is True

    md = report.render_markdown_report(offline)
    assert "# MyGist Trustworthy Context Benchmark Report" in md
    assert "backend/tests/eval/golden_persona.json" in md
    assert "600 tok" in md and "2,000 tok" in md and "4,000 tok" in md
    assert "backend/tests/eval/test_trust_invariants.py" in md


def test_budgeted_recall_across_600_2000_4000_vs_full_dump(clean_database):
    """Live MCP budgeted recall across 600, 2000, and 4000 token budgets vs get_raw."""
    user_id = _seed_golden_user("eval-recall-live")

    async def _run_benchmark(client: Client):
        # 0. Full-dump baseline via get_raw (exempt from _meta["receipt"])
        raw_res = await client.call_tool("get_raw", {"file": "all"})
        assert not raw_res.is_error
        assert not (raw_res.meta and "receipt" in raw_res.meta), (
            "get_raw must be exempt from _meta['receipt']"
        )
        raw_chars = context_receipts.compact_json_len(raw_res.structured_content)
        baseline_tokens = context_receipts.tokens_for_chars(raw_chars)
        assert baseline_tokens >= 8_000, f"expected large golden baseline, got {baseline_tokens}"

        # 1. Tier 600: prime(budget=600)
        prime_res = await client.call_tool("prime", {"budget": 600})
        prime_receipt = _assert_meta_only_receipt(prime_res, "prime")
        prime_text = prime_res.structured_content["text"]
        assert prime_receipt["tokens_returned"] <= 600
        assert prime_receipt["trim_reason"] == "budget"
        assert prime_receipt["saved_pct"] >= 85.0
        for canary in benchmark.SENSITIVE_CANARIES:
            assert canary not in prime_text, f"sensitive canary leaked into prime: {canary}"

        q600 = [q for q in benchmark.EVAL_QUESTIONS if q.tier_budget == 600]
        hits_600 = sum(
            1 for q in q600 if benchmark.answer_matches(prime_text, q.expected_substrings)
        )
        assert hits_600 / len(q600) >= 0.80, f"600-token recall too low: {hits_600}/{len(q600)}"

        # 2. Tier 2000: get_context(scope="minimal") + search_context -> get_entity
        min_res = await client.call_tool("get_context", {"scope": "minimal"})
        min_receipt = _assert_meta_only_receipt(min_res, "get_context")
        min_text = json.dumps(min_res.structured_content, ensure_ascii=False)

        q2000 = [q for q in benchmark.EVAL_QUESTIONS if q.tier_budget == 2000]
        hits_2000 = 0
        savings_2000: list[float] = []
        for q in q2000:
            search_args = {"query": q.search_query, "limit": 3}
            if q.search_section:
                search_args["sections"] = q.search_section
            s_res = await client.call_tool("search_context", search_args)
            s_receipt = _assert_meta_only_receipt(s_res, "search_context")
            assert s_receipt["trim_reason"] is None

            results = s_res.structured_content.get("results") or []
            assert results, f"search_context returned no hits for {q.id}"
            top_id = results[0]["entity_id"]

            e_res = await client.call_tool("get_entity", {"entity_id": top_id})
            e_receipt = _assert_meta_only_receipt(e_res, "get_entity")
            assert e_receipt["trim_reason"] is None

            total_tokens = (
                min_receipt["tokens_returned"]
                + s_receipt["tokens_returned"]
                + e_receipt["tokens_returned"]
            )
            assert total_tokens <= 2000, f"{q.id} exceeded 2000-token budget: {total_tokens}"
            saved_pct = round((1.0 - total_tokens / baseline_tokens) * 100.0, 1)
            savings_2000.append(saved_pct)

            haystack = min_text + "\n" + json.dumps(e_res.structured_content, ensure_ascii=False)
            if benchmark.answer_matches(haystack, q.expected_substrings):
                hits_2000 += 1

        assert hits_2000 / len(q2000) >= 0.85, f"2000-token recall too low: {hits_2000}/{len(q2000)}"
        assert sum(savings_2000) / len(savings_2000) >= 70.0, (
            f"2000-token avg savings < 70%: {savings_2000}"
        )

        # 3. Tier 4000: get_context(scope=<section>, detail="titles") + get_entity
        q4000 = [q for q in benchmark.EVAL_QUESTIONS if q.tier_budget == 4000]
        hits_4000 = 0
        savings_4000: list[float] = []
        for q in q4000:
            ctx_res = await client.call_tool(
                "get_context", {"scope": q.scope, "detail": "titles"}
            )
            ctx_receipt = _assert_meta_only_receipt(ctx_res, "get_context")

            # Locate target entity id from the returned titles index
            sec_data = (ctx_res.structured_content.get("context") or {}).get(q.scope) or {}
            hint = (q.target_title_hint or "").lower()
            target_id = None
            for val in sec_data.values():
                if isinstance(val, list):
                    for stub in val:
                        if isinstance(stub, dict) and hint in str(stub.get("title", "")).lower():
                            target_id = stub.get("id")
                            break
                if target_id:
                    break
            assert target_id, f"could not find '{q.target_title_hint}' in {q.scope} titles index"

            e_res = await client.call_tool("get_entity", {"entity_id": target_id})
            e_receipt = _assert_meta_only_receipt(e_res, "get_entity")

            total_tokens = ctx_receipt["tokens_returned"] + e_receipt["tokens_returned"]
            assert total_tokens <= 4000, f"{q.id} exceeded 4000-token budget: {total_tokens}"
            saved_pct = round((1.0 - total_tokens / baseline_tokens) * 100.0, 1)
            savings_4000.append(saved_pct)

            haystack = (
                json.dumps(ctx_res.structured_content, ensure_ascii=False)
                + "\n"
                + json.dumps(e_res.structured_content, ensure_ascii=False)
            )
            if benchmark.answer_matches(haystack, q.expected_substrings):
                hits_4000 += 1

        assert hits_4000 / len(q4000) >= 0.85, f"4000-token recall too low: {hits_4000}/{len(q4000)}"
        assert sum(savings_4000) / len(savings_4000) >= 70.0, (
            f"4000-token avg savings < 70%: {savings_4000}"
        )

    _mcp_session(_run_benchmark, user_id=user_id)
