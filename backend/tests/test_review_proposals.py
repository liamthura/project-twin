"""Tests for MYGIST-13: MRTR input_required on review_proposals."""

import contextlib
import contextvars
import json
import logging

import anyio
import httpx
import httpx2
import pytest
from fastapi.testclient import TestClient
from fastmcp import Client, FastMCP
from fastmcp.client.elicitation import ElicitResult
from fastmcp.client.transports import StreamableHttpTransport
from fastmcp.exceptions import ToolError
from mcp.shared.exceptions import MCPError

import db
import mcp_activity
import persona_store
import proposal_resolution
import proposals_store as ps
import scopes
import server


@contextlib.asynccontextmanager
async def _run_lifespan(app):
    """Drive an ASGI app's lifespan protocol for StreamableHTTP /mcp tests."""
    startup_complete = anyio.Event()
    shutdown_requested = anyio.Event()
    shutdown_complete = anyio.Event()
    calls = {"n": 0}

    async def receive():
        calls["n"] += 1
        if calls["n"] == 1:
            return {"type": "lifespan.startup"}
        await shutdown_requested.wait()
        return {"type": "lifespan.shutdown"}

    async def send(message):
        if message["type"] == "lifespan.startup.complete":
            startup_complete.set()
        elif message["type"] in ("lifespan.shutdown.complete", "lifespan.shutdown.failed"):
            shutdown_complete.set()

    async with anyio.create_task_group() as tg:
        tg.start_soon(app, {"type": "lifespan"}, receive, send)
        await startup_complete.wait()
        try:
            yield
        finally:
            shutdown_requested.set()
            await shutdown_complete.wait()


def _make_transport(app, token: str):
    asgi = httpx2.ASGITransport(app=app)

    def http_client_factory(**kwargs):
        kwargs.pop("timeout", None)
        return httpx2.AsyncClient(
            transport=asgi, base_url="http://testserver", **kwargs
        )

    return StreamableHttpTransport(
        url="http://testserver/mcp",
        headers={"Authorization": f"Bearer {token}"},
        httpx_client_factory=http_client_factory,
    )


def _seed_user(username: str, token_scopes=None) -> tuple[str, str]:
    user_id, _ = db.create_user(username, password="correct horse battery")
    _, token = db.create_token(user_id, f"{username}-tok", token_scopes=token_scopes)
    ctx_tok = db.current_user_id.set(user_id)
    try:
        persona_store.save("profile", {"name": f"{username}-name"})
    finally:
        db.current_user_id.reset(ctx_tok)
    return user_id, token


def _seed_entity_proposal(name: str, *, client: str = "Cursor", level: str = "advanced") -> str:
    return ps.create(
        "entity",
        client=client,
        rationale=f"Uses {name} daily.",
        evidence=f"I work with {name} every day",
        action="add",
        entity="domain",
        identifier=name,
        data={"name": name, "level": level},
    )["id"]


def _seed_note_proposal(note: str = "Prefers concise summaries") -> str:
    return ps.create(
        "note",
        client="Cursor",
        rationale="Observed preference.",
        evidence="Keep it brief",
        note=note,
        section_hint="preferences",
    )["id"]


# ---------------------------------------------------------------------------
# 1. RequestStateSecurity unit & multi-instance tests (nodb)
# ---------------------------------------------------------------------------


@pytest.mark.nodb
def test_request_state_security_binds_current_user_id():
    sec = server.build_request_state_security("")
    assert sec.bind_principal is not None
    # Run in a fresh Context so an earlier sync test's ContextVar leak cannot
    # affect the LookupError fallback check.
    assert contextvars.Context().run(sec.bind_principal, None) is None

    tok = db.current_user_id.set("user-123")
    try:
        assert sec.bind_principal(None) == "user-123"
    finally:
        db.current_user_id.reset(tok)


@pytest.mark.nodb
def test_request_state_security_warns_when_unset_with_multiple_workers(caplog):
    with caplog.at_level(logging.WARNING, logger="server"):
        server.build_request_state_security("", web_concurrency="2")
    assert any("MCP_REQUEST_STATE_KEY" in rec.message for rec in caplog.records)

    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="server"):
        server.build_request_state_security("", web_concurrency="1")
    assert not caplog.records


@pytest.mark.nodb
def test_request_state_security_key_rotation_ring():
    old_key = "a" * 32
    new_key = "b" * 32
    old_sec = server.build_request_state_security(old_key)
    ring_sec = server.build_request_state_security(f"{new_key}, {old_key}")

    sealed_by_old = old_sec.codec.seal(b"payload-1")
    assert ring_sec.codec.unseal(sealed_by_old) == b"payload-1"

    sealed_by_new = ring_sec.codec.seal(b"payload-2")
    assert ring_sec.codec.unseal(sealed_by_new) == b"payload-2"
    with pytest.raises(Exception):
        old_sec.codec.unseal(sealed_by_new)


@pytest.mark.nodb
@pytest.mark.anyio
async def test_shared_key_across_two_fastmcp_instances(monkeypatch):
    """Two FastMCP instances built with the same MCP_REQUEST_STATE_KEY unseal
    each other's request_state across MRTR rounds."""
    shared_key = "s" * 32
    store = {
        "p1": {
            "id": "p1",
            "kind": "entity",
            "action": "add",
            "entity": "domain",
            "data": {"name": "Datadog", "level": "advanced"},
            "rationale": "Uses Datadog",
            "evidence": "We monitor with Datadog",
            "proposed_by": "Cursor",
            "status": "pending",
        }
    }
    monkeypatch.setattr(ps, "get", lambda pid: store.get(pid))
    monkeypatch.setattr(ps, "list_pending", lambda kind, mark_seen=True: list(store.values()))
    monkeypatch.setattr(
        proposal_resolution,
        "approve_entity_proposal",
        lambda prop, override_data=None: (
            store[prop["id"]].__setitem__("status", "approved")
            or {"status": "approved", "result": "✅ Added Datadog", "section": "knowledge"}
        ),
    )

    def _build_instance():
        inst = FastMCP(
            "mygist",
            request_state_security=server.build_request_state_security(shared_key),
        )
        inst.add_tool(server.review_proposals)
        return inst.http_app()

    app1 = _build_instance()
    app2 = _build_instance()
    t1 = httpx2.ASGITransport(app=app1)
    t2 = httpx2.ASGITransport(app=app2)
    active = {"transport": t1}

    class _SwitchingTransport(httpx2.AsyncBaseTransport):
        async def handle_async_request(self, request):
            return await active["transport"].handle_async_request(request)

    def client_factory(**kwargs):
        kwargs.pop("timeout", None)
        return httpx2.AsyncClient(
            transport=_SwitchingTransport(), base_url="http://testserver", **kwargs
        )

    async def elicit(_msg, _rt, params, _ctx):
        assert params.requested_schema["properties"]["decision"]["enum"] == [
            "approve",
            "reject",
            "skip",
        ]
        active["transport"] = t2
        return {"decision": "approve"}

    tok = db.current_user_id.set("shared-key-user")
    try:
        async with _run_lifespan(app1), _run_lifespan(app2):
            transport = StreamableHttpTransport(
                url="http://testserver/mcp", httpx_client_factory=client_factory
            )
            async with Client(transport, mode="auto", elicitation_handler=elicit) as c:
                res = await c.call_tool("review_proposals", {})
    finally:
        db.current_user_id.reset(tok)

    assert not res.is_error
    assert "approved" in res.content[0].text
    assert store["p1"]["status"] == "approved"


# ---------------------------------------------------------------------------
# 2. In-memory MRTR & ActivityMiddleware unit tests (nodb)
# ---------------------------------------------------------------------------


@pytest.mark.nodb
@pytest.mark.anyio
async def test_mrtr_unit_batch_cancel_race_and_activity_skip(monkeypatch):
    """Verify MRTR state machine, ActivityMiddleware skipping continuation rounds,
    note reject-only enum, and legacy fallback without requiring Postgres."""
    proposals = {
        "e1": {
            "id": "e1",
            "kind": "entity",
            "action": "add",
            "entity": "domain",
            "data": {"name": "Rust", "level": "intermediate"},
            "rationale": "Uses Rust",
            "evidence": "Writing Rust services",
            "proposed_by": "Cursor",
            "status": "pending",
        },
        "e2": {
            "id": "e2",
            "kind": "entity",
            "action": "add",
            "entity": "domain",
            "data": {"name": "Go", "level": "advanced"},
            "rationale": "Uses Go",
            "evidence": "Writing Go services",
            "proposed_by": "Cursor",
            "status": "pending",
        },
        "e3": {
            "id": "e3",
            "kind": "entity",
            "action": "add",
            "entity": "domain",
            "data": {"name": "Zig", "level": "beginner"},
            "rationale": "Learning Zig",
            "evidence": "Trying Zig",
            "proposed_by": "Cursor",
            "status": "pending",
        },
        "n1": {
            "id": "n1",
            "kind": "note",
            "note": "Prefers short answers",
            "section_hint": "preferences",
            "rationale": "Said so",
            "evidence": "Keep it short",
            "proposed_by": "Cursor",
            "status": "pending",
        },
    }

    recorded_calls: list[tuple[str, str, str]] = []
    monkeypatch.setattr(
        mcp_activity,
        "record",
        lambda client, method, tool="": recorded_calls.append((client, method, tool)),
    )
    monkeypatch.setattr(ps, "get", lambda pid: proposals.get(pid))
    monkeypatch.setattr(
        ps,
        "list_pending",
        lambda kind, mark_seen=True: [
            p for p in proposals.values() if p["kind"] == kind and p["status"] == "pending"
        ],
    )
    monkeypatch.setattr(
        ps,
        "pending_counts",
        lambda: {
            "entity": sum(1 for p in proposals.values() if p["kind"] == "entity" and p["status"] == "pending"),
            "note": sum(1 for p in proposals.values() if p["kind"] == "note" and p["status"] == "pending"),
        },
    )

    def _fake_approve(prop, override_data=None):
        proposals[prop["id"]]["status"] = "approved"
        return {"status": "approved", "result": f"✅ Added {prop['data']['name']}", "section": "knowledge"}

    def _fake_reject(pid):
        if proposals.get(pid, {}).get("status") != "pending":
            return False
        proposals[pid]["status"] = "rejected"
        return True

    monkeypatch.setattr(proposal_resolution, "approve_entity_proposal", _fake_approve)
    monkeypatch.setattr(proposal_resolution, "reject_proposal", _fake_reject)

    inst = FastMCP(
        "mygist",
        request_state_security=server.build_request_state_security("u" * 32),
    )
    mcp_activity.register(inst)
    inst.add_tool(server.review_proposals)

    # Batch: approve e1, simulate external resolution of e2 mid-batch, skip e3
    seen_prompts: list[str] = []

    async def batch_handler(msg, _rt, params, _ctx):
        seen_prompts.append(msg)
        if len(seen_prompts) == 1:
            proposals["e2"]["status"] = "approved"  # resolved externally between round 1 and 2
            return {"decision": "approve"}
        return ElicitResult(action="decline")

    tok = db.current_user_id.set("u1")
    try:
        async with Client(inst, mode="auto", elicitation_handler=batch_handler) as c:
            res = await c.call_tool("review_proposals", {"limit": 5})
    finally:
        db.current_user_id.reset(tok)

    text = res.content[0].text
    assert "e1: approved (knowledge)" in text
    assert "e2: already_resolved" in text
    assert "e3: skipped" in text
    assert proposals["e1"]["status"] == "approved"
    assert proposals["e3"]["status"] == "pending"
    # ActivityMiddleware recorded 1 logical tools/call for review_proposals (skipped continuation rounds)
    tool_calls = [entry for entry in recorded_calls if entry[1] == "tools/call"]
    assert len(tool_calls) == 1
    assert tool_calls[0][2] == "review_proposals"

    # Note targeted by explicit proposal_id: enum omits "approve", mentions Review tab, reject works
    note_schemas = []

    async def note_handler(msg, _rt, params, _ctx):
        assert "Review tab" in msg
        note_schemas.append(params.requested_schema["properties"]["decision"]["enum"])
        return {"decision": "reject"}

    tok = db.current_user_id.set("u1")
    try:
        async with Client(inst, mode="auto", elicitation_handler=note_handler) as c:
            note_res = await c.call_tool("review_proposals", {"proposal_id": "n1"})
    finally:
        db.current_user_id.reset(tok)

    assert note_schemas == [["reject", "skip"]]
    assert "n1: rejected" in note_res.content[0].text
    assert proposals["n1"]["status"] == "rejected"

    # Legacy client returns read-only pending summary without mutating e3
    tok = db.current_user_id.set("u1")
    try:
        async with Client(inst, mode="legacy") as c:
            legacy_res = await c.call_tool("review_proposals", {})
    finally:
        db.current_user_id.reset(tok)

    assert not legacy_res.is_error
    legacy_text = legacy_res.content[0].text
    assert "e3" in legacy_text
    assert "Review tab" in legacy_text
    assert proposals["e3"]["status"] == "pending"


# ---------------------------------------------------------------------------
# 3. Full Postgres + /mcp HTTP integration tests (MYGIST-13 criteria)
# ---------------------------------------------------------------------------


@pytest.mark.anyio
async def test_review_proposals_requires_persona_write_scope():
    """persona:read and persona:propose cannot see or call review_proposals;
    persona:write can."""
    import main

    _, ro_tok = _seed_user("rp-scope-ro", token_scopes=[scopes.READ])
    _, prop_tok = _seed_user("rp-scope-propose", token_scopes=[scopes.PROPOSE])
    _, rw_tok = _seed_user("rp-scope-write", token_scopes=[scopes.WRITE])

    async with _run_lifespan(main.app):
        for tok, required_msg in ((ro_tok, scopes.WRITE), (prop_tok, scopes.WRITE)):
            async with Client(_make_transport(main.app, tok), mode="auto") as client:
                names = {t.name for t in await client.list_tools()}
                assert "review_proposals" not in names
                with pytest.raises(ToolError) as err:
                    await client.call_tool("review_proposals", {})
                assert required_msg in str(err.value)

        async with Client(_make_transport(main.app, rw_tok), mode="auto") as client:
            names = {t.name for t in await client.list_tools()}
            assert "review_proposals" in names
            res = await client.call_tool("review_proposals", {})
            assert "No pending proposals" in res.content[0].text


@pytest.mark.anyio
async def test_mrtr_entity_approve_reject_and_tombstone_end_to_end():
    """Approving writes to persona_store with provenance; rejecting tombstones."""
    import main

    user_id, token = _seed_user("rp-approve-reject")
    tok = db.current_user_id.set(user_id)
    try:
        approve_id = _seed_entity_proposal("Datadog", client="Cursor", level="advanced")
        reject_id = _seed_entity_proposal("Kafka", client="Cursor", level="intermediate")
    finally:
        db.current_user_id.reset(tok)

    async def handler(msg, _rt, params, _ctx):
        assert params.requested_schema["properties"]["decision"]["enum"] == [
            "approve",
            "reject",
            "skip",
        ]
        return {"decision": "approve"} if "Datadog" in msg else {"decision": "reject"}

    async with _run_lifespan(main.app):
        async with Client(
            _make_transport(main.app, token), mode="auto", elicitation_handler=handler
        ) as client:
            res = await client.call_tool("review_proposals", {"limit": 5})
            assert not res.is_error
            text = res.content[0].text
            assert f"{approve_id}: approved" in text
            assert f"{reject_id}: rejected" in text

            # Re-proposing rejected entity returns previously_rejected
            repro = await client.call_tool(
                "propose_update",
                {
                    "client": "Cursor",
                    "proposals": [
                        {
                            "kind": "entity",
                            "action": "add",
                            "entity": "domain",
                            "data": {"name": "Kafka", "level": "intermediate"},
                            "rationale": "Uses Kafka",
                            "evidence": "Kafka streams",
                        }
                    ],
                },
            )
            repro_payload = json.loads(repro.content[0].text)
            assert repro_payload["results"][0]["result"] == "previously_rejected"

    tok = db.current_user_id.set(user_id)
    try:
        domains = persona_store.load("knowledge")["domains"]
        assert [d["name"] for d in domains] == ["Datadog"]
        domain_id = domains[0]["id"]

        approved_row = ps.get(approve_id)
        assert approved_row["status"] == "approved"
        assert approved_row["promoted_to"] == domain_id

        rejected_row = ps.get(reject_id)
        assert rejected_row["status"] == "rejected"

        prov = persona_store.provenance("knowledge")["entries"][domain_id]
        assert prov["added"]["via"] == "review"
        assert prov["added"]["by"] == "Cursor"
        assert prov["added"]["proposal_id"] == approve_id

        # Watchtower / ActivityMiddleware recorded a single logical call
        rows = mcp_activity.usage(user_id)
        review_rows = [r for r in rows if r["method"] == "tools/call" and r["tool"] == "review_proposals"]
        assert len(review_rows) == 1
        assert review_rows[0]["calls"] == 1
    finally:
        db.current_user_id.reset(tok)


@pytest.mark.anyio
async def test_mrtr_note_reject_skip_and_cancel_mid_batch():
    """Targeted note offers reject/skip only; decline/skip/cancel leave pending."""
    import main

    user_id, token = _seed_user("rp-batch-cancel")
    tok = db.current_user_id.set(user_id)
    try:
        p1 = _seed_entity_proposal("Terraform")
        p2 = _seed_entity_proposal("Ansible")
        p3 = _seed_entity_proposal("Pulumi")
        note_id = _seed_note_proposal("Prefers dark mode")
    finally:
        db.current_user_id.reset(tok)

    # 3-proposal batch: accept+skip on first, decline on second -> leaves all pending;
    # actually approve first, cancel on second -> preserves first, leaves 2nd + 3rd pending.
    actions = iter([
        ElicitResult(action="accept", content={"decision": "approve"}),
        ElicitResult(action="cancel"),
    ])

    async def batch_handler(_msg, _rt, _params, _ctx):
        return next(actions)

    async with _run_lifespan(main.app):
        async with Client(
            _make_transport(main.app, token),
            mode="auto",
            elicitation_handler=batch_handler,
        ) as client:
            res = await client.call_tool("review_proposals", {"limit": 5})
            assert "approved" in res.content[0].text
            assert "cancelled" in res.content[0].text

        # Skip leaves remaining pending
        async def skip_handler(*_a):
            return ElicitResult(action="accept", content={"decision": "skip"})

        async with Client(
            _make_transport(main.app, token),
            mode="auto",
            elicitation_handler=skip_handler,
        ) as client:
            skip_res = await client.call_tool("review_proposals", {"limit": 2})
            assert "skipped" in skip_res.content[0].text

        # Targeted note offers reject/skip only and points to web Review tab
        seen_note_enum = []

        async def note_handler(msg, _rt, params, _ctx):
            assert "Review tab" in msg
            seen_note_enum.append(
                params.requested_schema["properties"]["decision"]["enum"]
            )
            return {"decision": "reject"}

        async with Client(
            _make_transport(main.app, token),
            mode="auto",
            elicitation_handler=note_handler,
        ) as client:
            note_res = await client.call_tool("review_proposals", {"proposal_id": note_id})
            assert f"{note_id}: rejected" in note_res.content[0].text

    assert seen_note_enum == [["reject", "skip"]]

    tok = db.current_user_id.set(user_id)
    try:
        # Exactly one of the 3 entity proposals was approved (newest-first order)
        statuses = {ps.get(pid)["status"] for pid in (p1, p2, p3)}
        assert statuses == {"approved", "pending"}
        assert sum(1 for pid in (p1, p2, p3) if ps.get(pid)["status"] == "approved") == 1
        assert ps.get(note_id)["status"] == "rejected"
    finally:
        db.current_user_id.reset(tok)


@pytest.mark.anyio
async def test_mrtr_race_safe_with_rest_api_between_rounds():
    """Resolving a proposal via POST /api/proposals/{id}/approve between round 1
    and round 2 reports already_resolved without double-writing."""
    import main

    user_id, token = _seed_user("rp-race")
    tok = db.current_user_id.set(user_id)
    try:
        pid = _seed_entity_proposal("ClickHouse")
    finally:
        db.current_user_id.reset(tok)

    api_transport = httpx.ASGITransport(app=main.app)

    async def race_handler(_msg, _rt, _params, _ctx):
        # User clicks Approve in the web Review tab while MRTR form is open
        async with httpx.AsyncClient(
            transport=api_transport, base_url="http://testserver"
        ) as api:
            r = await api.post(
                f"/api/proposals/{pid}/approve",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert r.status_code == 200
        return {"decision": "approve"}

    async with _run_lifespan(main.app):
        async with Client(
            _make_transport(main.app, token),
            mode="auto",
            elicitation_handler=race_handler,
        ) as client:
            res = await client.call_tool("review_proposals", {"proposal_id": pid})

    assert f"{pid}: already_resolved" in res.content[0].text
    tok = db.current_user_id.set(user_id)
    try:
        domains = persona_store.load("knowledge")["domains"]
        assert [d["name"] for d in domains] == ["ClickHouse"]
    finally:
        db.current_user_id.reset(tok)


@pytest.mark.anyio
async def test_mrtr_cross_user_request_state_replay_rejected():
    """A requestState minted for user A is rejected when echoed under user B's
    bearer token (bind_principal)."""
    import main

    alice_id, alice_token = _seed_user("rp-replay-alice")
    bob_id, bob_token = _seed_user("rp-replay-bob")

    tok = db.current_user_id.set(alice_id)
    try:
        alice_pid = _seed_entity_proposal("Prometheus")
    finally:
        db.current_user_id.reset(tok)

    active_token = {"value": alice_token}

    class _TokenSwitchingTransport(httpx2.AsyncBaseTransport):
        def __init__(self, app):
            self._inner = httpx2.ASGITransport(app=app)

        async def handle_async_request(self, request):
            request.headers["authorization"] = f"Bearer {active_token['value']}"
            return await self._inner.handle_async_request(request)

    switcher = _TokenSwitchingTransport(main.app)

    def factory(**kwargs):
        kwargs.pop("timeout", None)
        return httpx2.AsyncClient(
            transport=switcher, base_url="http://testserver", **kwargs
        )

    async def replay_as_bob(_msg, _rt, _params, _ctx):
        active_token["value"] = bob_token
        return {"decision": "approve"}

    async with _run_lifespan(main.app):
        transport = StreamableHttpTransport(
            url="http://testserver/mcp",
            headers={"Authorization": f"Bearer {alice_token}"},
            httpx_client_factory=factory,
        )
        async with Client(
            transport, mode="auto", elicitation_handler=replay_as_bob
        ) as client:
            with pytest.raises(MCPError) as excinfo:
                await client.call_tool("review_proposals", {"proposal_id": alice_pid})
            assert "Invalid or expired requestState" in str(excinfo.value)

    tok = db.current_user_id.set(alice_id)
    try:
        assert ps.get(alice_pid)["status"] == "pending"
        assert persona_store.load("knowledge").get("domains", []) == []
    finally:
        db.current_user_id.reset(tok)
    tok = db.current_user_id.set(bob_id)
    try:
        assert persona_store.load("knowledge").get("domains", []) == []
    finally:
        db.current_user_id.reset(tok)


@pytest.mark.anyio
async def test_legacy_client_gets_readonly_summary_pointing_to_review_tab():
    """mode='legacy' returns a read-only summary + web Review guidance without
    raising an era error or mutating proposals."""
    import main

    user_id, token = _seed_user("rp-legacy")
    tok = db.current_user_id.set(user_id)
    try:
        pid = _seed_entity_proposal("Grafana")
    finally:
        db.current_user_id.reset(tok)

    async with _run_lifespan(main.app):
        async with Client(_make_transport(main.app, token), mode="legacy") as client:
            res = await client.call_tool("review_proposals", {})

    assert not res.is_error
    text = res.content[0].text
    assert "Grafana" in text
    assert "Review tab" in text
    tok = db.current_user_id.set(user_id)
    try:
        assert ps.get(pid)["status"] == "pending"
    finally:
        db.current_user_id.reset(tok)


def test_shared_helper_parity_with_rest_endpoints(clean_database):
    """POST /api/proposals/{id}/approve and /reject delegate to proposal_resolution
    and preserve REST contract + provenance."""
    import main

    client = TestClient(main.app)
    token = client.post("/api/auth/register", json={"username": "rp-parity"}).json()["token"]
    auth = {"Authorization": f"Bearer {token}"}
    user_id = client.get("/api/auth/whoami", headers=auth).json()["user_id"]

    tok = db.current_user_id.set(user_id)
    try:
        p_approve = _seed_entity_proposal("Temporal")
        p_reject = _seed_entity_proposal("Airflow")
    finally:
        db.current_user_id.reset(tok)

    r_ok = client.post(f"/api/proposals/{p_approve}/approve", headers=auth)
    assert r_ok.status_code == 200
    assert r_ok.json()["status"] == "approved"
    assert r_ok.json()["section"] == "knowledge"

    r_rej = client.post(f"/api/proposals/{p_reject}/reject", headers=auth)
    assert r_rej.status_code == 200
    assert r_rej.json() == {"status": "rejected", "section": None}
    assert client.post(f"/api/proposals/{p_reject}/reject", headers=auth).status_code == 404
