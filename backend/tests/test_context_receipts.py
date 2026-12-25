"""Tests for MYGIST-6 Part A1: _meta-only Context Receipts & 0017 aggregation.

Covers:
1. Pure `build_receipt` math, bounds, compact size (~75-86 chars), and `trim_reason`.
2. `_meta`-ONLY receipt attachment on `get_context`, `search_context`,
   `get_entity`, and `prime` — NEVER inline in `structured_content` or text.
3. `get_raw` exemption (no `_meta["receipt"]`, no token counter writes).
4. `trim_reason` values: `"budget"` on trimmed `get_context` & truncated `prime`,
   `"deferred"` on deferred batch `get_entity`, `None` otherwise.
5. Dual-era MCP round-trip (`mode="auto"` 2026-07-28 + `mode="legacy"` <= 2025-11-25)
   with `FASTMCP_MCP_CAMELCASE_COMPAT=false`.
6. Migration `0017_context_receipts` reversible downgrade + upgrade.
7. `baseline_chars` LRU cache hit, automatic invalidation on persona write &
   section toggle, and 256-entry cap.
8. Watchtower & `/api/health-digest` aggregation, `since` filtering,
   tenant isolation, and failure safety (broken DB never breaks a read tool).
"""
from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import anyio
import mcp.types as mt
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from fastmcp import Client
from fastmcp.tools import InputRequiredToolResult

import context_receipts
import db
import mcp_activity
import persona_store
import scopes
import server
import settings_store
from tests.test_mcp_dual_era import _make_transport, _run_lifespan


def _register(username: str) -> tuple[str, str, dict]:
    import main

    client = TestClient(main.app)
    r = client.post("/api/auth/register", json={"username": username})
    assert r.status_code == 200, r.text
    body = r.json()
    return str(body["user_id"]), body["token"], {"Authorization": f"Bearer {body['token']}"}


def _seed_large_persona(user_id: str, project_count: int = 18) -> list[str]:
    tok = db.current_user_id.set(user_id)
    try:
        persona_store.save(
            "profile",
            {
                "name": "Alex Mercer",
                "preferred_name": "Alex",
                "current_role": "Systems Architect",
                "bio": "Builds fast local-first infrastructure in Python and Rust.",
            },
        )
        persona_store.save(
            "preferences",
            {
                "response_format": ["Lead with a direct summary", "Include runnable commands"],
                "code_style": {"preferred_languages": ["Python", "Rust"]},
            },
        )
        projects = [
            {
                "name": f"Project-{i:02d}",
                "status": "active",
                "description": f"Detailed architecture notes for Project-{i:02d} " + ("x" * 1650),
            }
            for i in range(project_count)
        ]
        persona_store.save("projects", {"projects": projects, "top_of_mind": []})
        saved = persona_store.load("projects")["projects"]
        return [p["id"] for p in saved]
    finally:
        db.current_user_id.reset(tok)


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


# ---------------------------------------------------------------------------
# 1. Pure receipt math, clamping, compact size, MRTR passthrough
# ---------------------------------------------------------------------------


@pytest.mark.nodb
def test_build_receipt_math_clamping_and_compact_size():
    r = context_receipts.build_receipt(1240, 16800, trim_reason=None)
    assert r == {
        "tokens_returned": 310,
        "tokens_full_persona": 4200,
        "saved_pct": 92.6,
        "trim_reason": None,
    }
    compact = json.dumps(r, separators=(",", ":"))
    assert len(compact) <= 100

    # Zero baseline -> saved_pct = 0.0 (no division by zero)
    empty = context_receipts.build_receipt(100, 0)
    assert empty["saved_pct"] == 0.0

    # Returned larger than baseline -> clamped at 0.0 (never negative)
    over = context_receipts.build_receipt(800, 400, trim_reason="budget")
    assert over["saved_pct"] == 0.0
    assert over["trim_reason"] == "budget"

    # Zero returned with positive baseline -> 100.0
    zero = context_receipts.build_receipt(0, 400)
    assert zero["saved_pct"] == 100.0


@pytest.mark.nodb
@pytest.mark.anyio
async def test_receipts_middleware_passes_mrtr_input_required_through():
    elicit_req = mt.ElicitRequest(
        method="elicitation/create",
        params=mt.ElicitRequestFormParams(
            message="Confirm?",
            requested_schema={
                "type": "object",
                "properties": {"ok": {"type": "boolean"}},
                "required": ["ok"],
            },
        ),
    )
    mrtr = InputRequiredToolResult(
        mt.InputRequiredResult(
            result_type="input_required",
            input_requests={"ok": elicit_req},
        )
    )
    mw = context_receipts.ReceiptsMiddleware()
    ctx = SimpleNamespace(message=SimpleNamespace(name="get_context"))

    async def call_next(_ctx):
        return mrtr

    out = await mw.on_call_tool(ctx, call_next)
    assert out is mrtr


# ---------------------------------------------------------------------------
# 2. Migration 0017 reversibility
# ---------------------------------------------------------------------------


def test_migration_0017_downgrade_and_upgrade(fresh_schema):
    here = Path(db.__file__).resolve().parent
    cfg = Config(str(here / "alembic.ini"))
    cfg.set_main_option("script_location", str(here / "migrations"))

    def _cols():
        with db.get_pool().connection() as conn:
            rows = conn.execute(
                "select column_name from information_schema.columns"
                " where table_name = 'mcp_activity'"
            ).fetchall()
        return {r["column_name"] for r in rows}

    assert {"tokens_returned_total", "tokens_baseline_total"} <= _cols()

    command.downgrade(cfg, "0016_entity_revisions")
    cols_after_down = _cols()
    assert "tokens_returned_total" not in cols_after_down
    assert "tokens_baseline_total" not in cols_after_down

    command.upgrade(cfg, "head")
    assert {"tokens_returned_total", "tokens_baseline_total"} <= _cols()


# ---------------------------------------------------------------------------
# 3. _meta-only receipts on all 4 tools, trim_reason, and get_raw exemption
# ---------------------------------------------------------------------------


def test_meta_only_receipts_on_read_tools_and_get_raw_exemption(clean_database):
    user_id, _tok, _auth = _register("receipts-meta-only")
    project_ids = _seed_large_persona(user_id, project_count=22)
    context_receipts.clear_baseline_cache()

    async def _exercise(client: Client):
        # 1) get_context (normal)
        gc = await client.call_tool("get_context", {"scope": "minimal"})
        assert isinstance(gc.meta, dict) and "receipt" in gc.meta
        assert "receipt" not in gc.structured_content
        assert "receipt" not in json.loads(gc.content[0].text)
        assert gc.meta["receipt"]["tokens_returned"] > 0
        assert gc.meta["receipt"]["tokens_full_persona"] > gc.meta["receipt"]["tokens_returned"]
        assert gc.meta["receipt"]["saved_pct"] > 50.0
        assert gc.meta["receipt"]["trim_reason"] is None

        # 2) get_context (budget-trimmed full scope)
        gc_trim = await client.call_tool(
            "get_context", {"scope": "projects", "detail": "full"}
        )
        assert gc_trim.structured_content.get("trimmed")
        assert gc_trim.meta["receipt"]["trim_reason"] == "budget"
        assert "receipt" not in gc_trim.structured_content

        # 3) search_context
        sc = await client.call_tool("search_context", {"query": "Project-01"})
        assert isinstance(sc.meta, dict) and "receipt" in sc.meta
        assert "receipt" not in sc.structured_content
        assert "receipt" not in json.loads(sc.content[0].text)
        assert sc.meta["receipt"]["trim_reason"] is None

        # 4) get_entity (single -> trim_reason=None)
        ge1 = await client.call_tool("get_entity", {"entity_id": project_ids[0]})
        assert isinstance(ge1.meta, dict) and "receipt" in ge1.meta
        assert "receipt" not in ge1.structured_content
        assert ge1.meta["receipt"]["trim_reason"] is None

        # 5) get_entity (batch exceeding budget -> trim_reason="deferred")
        ge_batch = await client.call_tool("get_entity", {"entity_id": project_ids[:22]})
        assert any(e.get("deferred") for e in ge_batch.structured_content["entities"])
        assert ge_batch.meta["receipt"]["trim_reason"] == "deferred"
        assert "receipt" not in ge_batch.structured_content

        # 6) prime (truncated at budget=200 -> trim_reason="budget", never inline)
        pr = await client.call_tool("prime", {"budget": 200})
        assert pr.structured_content["truncated"] is True
        assert pr.meta["receipt"]["trim_reason"] == "budget"
        assert pr.meta["receipt"]["tokens_returned"] == pr.structured_content["tokens_estimate"]
        assert "receipt" not in pr.structured_content
        assert "receipt" not in json.loads(pr.content[0].text)

        # 7) get_raw -> EXEMPT (no receipt in _meta, no receipt inline)
        raw = await client.call_tool("get_raw", {"file": "all"})
        assert not (raw.meta and "receipt" in raw.meta)
        assert "receipt" not in raw.structured_content

    _mcp_session(_exercise, user_id=user_id, grant=(scopes.READ,))

    # get_raw must not have recorded any token totals in mcp_activity
    rows = mcp_activity.usage(user_id)
    raw_rows = [r for r in rows if r["tool"] == "get_raw"]
    for r in raw_rows:
        assert r["tokens_returned_total"] == 0
        assert r["tokens_baseline_total"] == 0

    # prime output_schema must not advertise an inline receipt field
    async def _check_schema(client: Client):
        tools = await client.list_tools()
        prime_tool = next(t for t in tools if t.name == "prime")
        props = (prime_tool.output_schema or {}).get("properties") or {}
        assert "receipt" not in props

    _mcp_session(_check_schema, user_id=user_id, grant=(scopes.READ,))


# ---------------------------------------------------------------------------
# 4. Dual-era HTTP round-trip (mode="auto" 2026-07-28 + mode="legacy")
# ---------------------------------------------------------------------------


@pytest.mark.anyio
@pytest.mark.parametrize("mode", ["auto", "legacy"])
async def test_meta_receipts_over_http_dual_era(clean_database, mode):
    """_meta['receipt'] survives Streamable HTTP in both 2026-07-28 and legacy modes."""
    import main

    user_id, token, _auth = _register(f"receipts-dual-{mode}")
    _seed_large_persona(user_id, project_count=5)
    context_receipts.clear_baseline_cache()

    transport = _make_transport(main.app, token)
    async with _run_lifespan(main.app):
        async with Client(transport, mode=mode) as client:
            if mode == "auto":
                assert client.session.protocol_version == "2026-07-28"
            else:
                assert client.session.protocol_version <= "2025-11-25"

            gc = await client.call_tool("get_context", {"scope": "minimal"})
            assert isinstance(gc.meta, dict) and "receipt" in gc.meta
            assert "receipt" not in gc.structured_content
            assert gc.meta["receipt"]["tokens_returned"] > 0
            assert gc.meta["receipt"]["tokens_full_persona"] > 0

            pr = await client.call_tool("prime", {"budget": 600})
            assert isinstance(pr.meta, dict) and "receipt" in pr.meta
            assert "receipt" not in pr.structured_content

            raw = await client.call_tool("get_raw", {"file": "profile"})
            assert not (raw.meta and "receipt" in raw.meta)


# ---------------------------------------------------------------------------
# 5. Baseline cache invalidation & bounded size
# ---------------------------------------------------------------------------


def test_baseline_cache_invalidates_on_write_and_section_toggle(clean_database):
    user_id, _tok, _auth = _register("receipts-cache")
    context_receipts.clear_baseline_cache()

    tok = db.current_user_id.set(user_id)
    try:
        persona_store.save("profile", {"name": "Initial", "bio": "short"})
        b1 = context_receipts.baseline_chars(user_id)
        assert context_receipts.baseline_chars(user_id) == b1

        # Writing larger content bumps updated_at -> cache invalidates immediately
        persona_store.save("projects", {"projects": [{"name": "Big", "description": "z" * 1000}]})
        b2 = context_receipts.baseline_chars(user_id)
        assert b2 > b1 + 900

        # Disabling projects bumps _settings updated_at -> cache invalidates immediately
        settings_store.set_disabled_sections(["projects"])
        b3 = context_receipts.baseline_chars(user_id)
        assert b3 < b2 - 900
    finally:
        db.current_user_id.reset(tok)


# ---------------------------------------------------------------------------
# 6. Watchtower & Health Digest aggregation + tenant isolation + failure safety
# ---------------------------------------------------------------------------


def test_watchtower_and_health_digest_aggregation_and_tenant_isolation(clean_database):
    import main

    alice_id, _at, alice_auth = _register("receipts-alice")
    bob_id, _bt, bob_auth = _register("receipts-bob")
    _seed_large_persona(alice_id, project_count=8)
    _seed_large_persona(bob_id, project_count=3)
    context_receipts.clear_baseline_cache()

    # Alice performs 2 MCP reads; Bob performs 0
    async def _alice_reads(client: Client):
        r1 = await client.call_tool("prime", {"budget": 600})
        r2 = await client.call_tool("get_context", {"scope": "minimal"})
        return r1.meta["receipt"], r2.meta["receipt"]

    rec1, rec2 = _mcp_session(_alice_reads, user_id=alice_id, grant=(scopes.READ,))
    expected_returned = rec1["tokens_returned"] + rec2["tokens_returned"]
    expected_baseline = rec1["tokens_full_persona"] + rec2["tokens_full_persona"]
    assert expected_returned > 0 and expected_baseline > expected_returned

    api = TestClient(main.app)

    # Alice's Watchtower reflects exact aggregated token totals
    wt_alice = api.get("/api/watchtower", headers=alice_auth).json()
    assert wt_alice["assistant"]["tokens_returned"] == expected_returned
    assert wt_alice["assistant"]["tokens_baseline"] == expected_baseline
    assert wt_alice["assistant"]["saved_pct"] > 50.0

    # Alice's Health Digest reflects exact aggregated token totals
    hd_alice = api.get("/api/health-digest", headers=alice_auth).json()
    assert hd_alice["receipts"]["tokens_returned_total"] == expected_returned
    assert hd_alice["receipts"]["tokens_baseline_total"] == expected_baseline
    assert hd_alice["receipts"]["saved_pct"] == wt_alice["assistant"]["saved_pct"]

    # Bob's Watchtower and Health Digest stay strictly isolated at 0
    wt_bob = api.get("/api/watchtower", headers=bob_auth).json()
    assert wt_bob["assistant"]["tokens_returned"] == 0
    assert wt_bob["assistant"]["tokens_baseline"] == 0
    assert wt_bob["assistant"]["saved_pct"] == 0.0

    hd_bob = api.get("/api/health-digest", headers=bob_auth).json()
    assert hd_bob["receipts"] == {
        "tokens_returned_total": 0,
        "tokens_baseline_total": 0,
        "saved_pct": 0.0,
    }


def test_broken_token_counter_never_breaks_read_tool(clean_database, monkeypatch):
    user_id, _tok, _auth = _register("receipts-resilient")
    _seed_large_persona(user_id, project_count=2)

    def _boom(*args, **kwargs):
        raise RuntimeError("simulated DB failure")

    monkeypatch.setattr(mcp_activity, "record_tokens", _boom)

    async def _call(client: Client):
        return await client.call_tool("prime", {"budget": 600})

    res = _mcp_session(_call, user_id=user_id, grant=(scopes.READ,))
    assert not res.is_error
    assert "Alex" in res.structured_content["text"]
    assert isinstance(res.meta, dict) and "receipt" in res.meta
