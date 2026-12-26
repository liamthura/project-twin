"""Tests for MYGIST-19: Persona Time Machine (entity revisions, batch undo, as_of reads)."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import time
import uuid

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from fastmcp import Client
from fastmcp.exceptions import ToolError
import httpx
import pytest

import curator
import curator_promote
import db
import integrity_guard
import jwt_auth
import main
import persona_store
import proposals_store as ps
import scopes
import server
import settings_store
from tests.test_mcp_dual_era import _make_transport, _run_lifespan
from tests.test_scope_enforcement import (  # noqa: F401
    _oauth_token,
    _session_token,
    jwt_configured,
)


def _register(username: str):
    user_id, token = db.create_user(username, "correcthorse1")
    return str(user_id), token, {"Authorization": f"Bearer {token}"}


def _client():
    return TestClient(main.app)


def _set_revision_timestamps(entity_id: str, timestamps: list[datetime]) -> None:
    """Set ordered created_at values (oldest-first) for one entity's revisions."""
    uid = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        revs = conn.execute(
            "select id from persona_entity_revisions"
            " where user_id = %s and entity_id = %s"
            " order by id asc",
            (uid, entity_id),
        ).fetchall()
        assert len(revs) == len(timestamps)
        for rev, ts in zip(revs, timestamps):
            conn.execute(
                "update persona_entity_revisions set created_at = %s where id = %s",
                (ts, rev["id"]),
            )


# ---------------------------------------------------------------------------
# 1. Migration 0016 reversibility
# ---------------------------------------------------------------------------


def test_migration_0016_downgrade_and_upgrade(fresh_schema):
    here = Path(db.__file__).resolve().parent
    cfg = Config(str(here / "alembic.ini"))
    cfg.set_main_option("script_location", str(here / "migrations"))

    command.downgrade(cfg, "0015_curator_runs")
    with db.get_pool().connection() as conn:
        exists = conn.execute(
            "select to_regclass('public.persona_entity_revisions') as t"
        ).fetchone()["t"]
    assert exists is None

    command.upgrade(cfg, "head")
    with db.get_pool().connection() as conn:
        exists = conn.execute(
            "select to_regclass('public.persona_entity_revisions') as t"
        ).fetchone()["t"]
    assert exists == "persona_entity_revisions"


# ---------------------------------------------------------------------------
# 2. Atomic revision capture (editor, assistant MCP, review approval)
# ---------------------------------------------------------------------------


def test_atomic_revision_capture_across_all_write_paths(clean_database):
    uid, _tok, auth = _register("rev-capture")
    c = _client()

    # 1) Editor write (PUT /api/files/projects)
    r = c.put(
        "/api/files/projects",
        json={"data": {"projects": [{"name": "Atlas", "description": "v1"}], "top_of_mind": []}},
        headers=auth,
    )
    assert r.status_code == 200
    proj_id = c.get("/api/files/projects", headers=auth).json()["data"]["projects"][0]["id"]

    # 2) Assistant write (MCP persona_modify)
    ctx_u = db.current_user_id.set(uid)
    ctx_c = db.current_client.set("Cursor 1.2.0")
    try:
        server.execute_modify("update", "project", {"name": "Atlas", "description": "v2"})
        server.execute_modify("remove", "project", {"name": "Atlas"})
    finally:
        db.current_client.reset(ctx_c)
        db.current_user_id.reset(ctx_u)

    revs = c.get(f"/api/history/entity/{proj_id}", headers=auth).json()["revisions"]
    assert [rv["op"] for rv in revs] == ["remove", "update", "add"]
    assert revs[2]["via"] == "editor"
    assert revs[2]["origin"] == "user_stated"
    assert revs[2]["before_data"] is None
    assert revs[2]["after_data"]["description"] == "v1"

    assert revs[1]["via"] == "assistant"
    assert revs[1]["written_by"] == "Cursor"
    assert revs[1]["origin"] == "agent_direct"
    assert revs[1]["before_data"]["description"] == "v1"
    assert revs[1]["after_data"]["description"] == "v2"
    assert "description" in revs[1]["changed_fields"]

    assert revs[0]["via"] == "assistant"
    assert revs[0]["after_data"] is None
    assert revs[0]["before_data"]["description"] == "v2"

    # 3) Review approval with batch_id + proposal_id + origin
    batch_id = str(uuid.uuid4())
    ctx_u = db.current_user_id.set(uid)
    try:
        pid = ps.create(
            "entity",
            client="import:claude",
            origin="imported",
            batch_id=batch_id,
            action="add",
            entity="domain",
            identifier="Rust",
            data={"name": "Rust", "level": "advanced"},
            rationale="Imported skill",
            evidence="Rust systems programming",
        )["id"]
    finally:
        db.current_user_id.reset(ctx_u)

    assert c.post(f"/api/proposals/{pid}/approve", headers=auth).status_code == 200
    dom_id = c.get("/api/files/knowledge", headers=auth).json()["data"]["domains"][0]["id"]
    dom_revs = c.get(f"/api/history/entity/{dom_id}", headers=auth).json()["revisions"]
    assert len(dom_revs) == 1
    assert dom_revs[0]["via"] == "review"
    assert dom_revs[0]["origin"] == "imported"
    assert dom_revs[0]["proposal_id"] == pid
    assert dom_revs[0]["batch_id"] == batch_id
    assert dom_revs[0]["written_by"] == "import:claude"


# ---------------------------------------------------------------------------
# 3. Batch undo round-trip (import + Curator) & conflict detection
# ---------------------------------------------------------------------------


def test_batch_undo_round_trip_import_and_curator(clean_database):
    uid, _tok, auth = _register("batch-undo")
    c = _client()

    # Seed one existing project that the import batch will update.
    c.put(
        "/api/files/projects",
        json={"data": {"projects": [{"name": "Ledger", "description": "Original"}], "top_of_mind": []}},
        headers=auth,
    )
    ledger_id = c.get("/api/files/projects", headers=auth).json()["data"]["projects"][0]["id"]

    # Import a batch containing an update to Ledger and a new domain.
    import_payload = {
        "source": "mygist_card",
        "text": json.dumps({
            "schema": "mygist-card/v1",
            "level": "standard",
            "sections": {
                "projects": {
                    "projects": [{"name": "Ledger", "description": "Imported edit"}]
                },
                "knowledge": {
                    "domains": [{"name": "Distributed Systems", "level": "intermediate"}]
                },
            },
        }),
    }
    r_imp = c.post("/api/import/memory", json=import_payload, headers=auth)
    assert r_imp.status_code == 200, r_imp.text
    import_batch_id = r_imp.json()["batch_id"]

    r_app = c.post(f"/api/proposals/batches/{import_batch_id}/approve", headers=auth)
    assert r_app.status_code == 200, r_app.text
    assert len(r_app.json()["approved"]) == 2

    # Verify both changes exist in persona_data and persona_search.
    assert c.get("/api/files/projects", headers=auth).json()["data"]["projects"][0]["description"] == "Imported edit"
    domains = c.get("/api/files/knowledge", headers=auth).json()["data"]["domains"]
    assert len(domains) == 1
    dom_id = domains[0]["id"]
    with db.get_pool().connection() as conn:
        indexed = {
            r["entity_id"]
            for r in conn.execute(
                "select entity_id from persona_search where user_id = %s", (uid,)
            ).fetchall()
        }
    assert {ledger_id, dom_id} <= indexed

    # Batches endpoint lists the import batch cleanly with no conflicts.
    batches = c.get("/api/history/batches", headers=auth).json()["batches"]
    assert len(batches) == 1
    assert batches[0]["batch_id"] == import_batch_id
    assert batches[0]["origin"] == "imported"
    assert batches[0]["entity_count"] == 2
    assert batches[0]["has_conflicts"] is False

    # Undo the import batch.
    r_undo = c.post(f"/api/history/batches/{import_batch_id}/undo", headers=auth)
    assert r_undo.status_code == 200, r_undo.text
    assert r_undo.json()["status"] == "undone"

    assert c.get("/api/files/projects", headers=auth).json()["data"]["projects"][0]["description"] == "Original"
    assert c.get("/api/files/knowledge", headers=auth).json()["data"]["domains"] == []

    with db.get_pool().connection() as conn:
        indexed_after = {
            r["entity_id"]
            for r in conn.execute(
                "select entity_id from persona_search where user_id = %s", (uid,)
            ).fetchall()
        }
    assert dom_id not in indexed_after
    assert ledger_id in indexed_after

    # Undo revisions carry via='undo' (and can themselves be reverted!).
    dom_revs = c.get(f"/api/history/entity/{dom_id}", headers=auth).json()["revisions"]
    assert dom_revs[0]["op"] == "remove"
    assert dom_revs[0]["via"] == "undo"
    assert dom_revs[0]["batch_id"] is None

    # Undo the undo using single-entity revert(state='before').
    r_reapply = c.post(
        f"/api/history/entity/{dom_id}/revert/{dom_revs[0]['id']}",
        json={"state": "before"},
        headers=auth,
    )
    assert r_reapply.status_code == 200
    assert len(c.get("/api/files/knowledge", headers=auth).json()["data"]["domains"]) == 1

    # Curator batch round-trip: promote a Curator finding edit -> undo its batch_id.
    long_notes = "Detailed goal notes with useful context. " * 160
    c.put(
        "/api/files/goals",
        json={"data": {"goals": [{"title": "Renew passport", "status": "active", "notes": long_notes}]}},
        headers=auth,
    )
    assert len(c.get("/api/files/goals", headers=auth).json()["data"]["goals"]) == 1
    r_run = c.post("/api/curator/run", json={}, headers=auth)
    assert r_run.status_code == 200, r_run.text
    curator_batch_id = r_run.json()["run_id"]
    notes = c.get("/api/proposals?kind=note", headers=auth).json()["proposals"]
    note = next(
        n
        for n in notes
        if isinstance(n.get("data"), dict)
        and n["data"].get("curator_check") == "field_hygiene"
        and n["data"].get("subkind") == "overlong_field"
    )
    note_id = note["id"]
    preview = c.get(f"/api/proposals/{note_id}/curator-preview", headers=auth).json()
    r_prom = c.post(
        f"/api/proposals/{note_id}/promote",
        json={"mode": "edit_entity", "data": preview["suggested_values"]},
        headers=auth,
    )
    assert r_prom.status_code == 200, r_prom.text
    goal = c.get("/api/files/goals", headers=auth).json()["data"]["goals"][0]
    assert len(goal["notes"]) <= curator_promote.OVERLONG_TARGET_CHARS

    r_cundo = c.post(f"/api/history/batches/{curator_batch_id}/undo", headers=auth)
    assert r_cundo.status_code == 200
    restored = c.get("/api/files/goals", headers=auth).json()["data"]["goals"]
    assert len(restored) == 1
    assert restored[0]["notes"] == long_notes


def test_batch_undo_conflict_detection_and_force_override(clean_database):
    uid, _tok, auth = _register("conflict-user")
    c = _client()

    batch_id = str(uuid.uuid4())
    ctx_u = db.current_user_id.set(uid)
    try:
        pid = ps.create(
            "entity",
            client="import:claude",
            origin="imported",
            batch_id=batch_id,
            action="add",
            entity="project",
            identifier="Beacon",
            data={"name": "Beacon", "description": "Initial import"},
            rationale="Imported",
            evidence="Beacon project",
        )["id"]
    finally:
        db.current_user_id.reset(ctx_u)
    assert c.post(f"/api/proposals/{pid}/approve", headers=auth).status_code == 200

    projs = c.get("/api/files/projects", headers=auth).json()["data"]["projects"]
    beacon_id = projs[0]["id"]

    # Edit Beacon manually in the editor after batch approval.
    projs[0]["description"] = "Manual follow-up edit"
    c.put("/api/files/projects", json={"data": {"projects": projs, "top_of_mind": []}}, headers=auth)

    batches = c.get("/api/history/batches", headers=auth).json()["batches"]
    assert batches[0]["has_conflicts"] is True

    # Non-forced undo returns 409 naming the entity and changes nothing.
    r_conflict = c.post(f"/api/history/batches/{batch_id}/undo", headers=auth)
    assert r_conflict.status_code == 409
    body = r_conflict.json()
    assert body["error"] == "subsequent_edits_conflict"
    assert body["conflicts"][0]["entity_id"] == beacon_id
    assert body["conflicts"][0]["latest_via"] == "editor"
    assert c.get("/api/files/projects", headers=auth).json()["data"]["projects"][0]["description"] == "Manual follow-up edit"

    # Retrying with force=True succeeds and restores pre-batch state (removed).
    r_force = c.post(f"/api/history/batches/{batch_id}/undo", json={"force": True}, headers=auth)
    assert r_force.status_code == 200
    assert c.get("/api/files/projects", headers=auth).json()["data"]["projects"] == []


# ---------------------------------------------------------------------------
# 4. REST-only enforcement, scopes, and Better Auth session guard
# ---------------------------------------------------------------------------


@pytest.mark.anyio
async def test_undo_revert_rest_only_and_auth_guards(clean_database, jwt_configured):
    # No undo/revert MCP tool is registered.
    tool_names = {t.name for t in await server.mcp.list_tools(run_middleware=False)}
    assert not any("undo" in name or "revert" in name for name in tool_names)

    uid, opaque_token, opaque_auth = _register("auth-guard-user")
    session_auth = {"Authorization": f"Bearer {_session_token(uid)}"}
    oauth_auth = {"Authorization": f"Bearer {_oauth_token(uid)}"}
    _, ro_tok = db.create_token(uid, "ro", token_scopes=[scopes.READ])
    ro_auth = {"Authorization": f"Bearer {ro_tok}"}

    batch_id = str(uuid.uuid4())
    ctx_u = db.current_user_id.set(uid)
    try:
        pid = ps.create(
            "entity",
            client="import:claude",
            origin="imported",
            batch_id=batch_id,
            action="add",
            entity="hobby",
            identifier="Pottery",
            data={"name": "Pottery", "level": "casual"},
            rationale="r",
            evidence="e",
        )["id"]
    finally:
        db.current_user_id.reset(ctx_u)

    c = _client()
    assert c.post(f"/api/proposals/{pid}/approve", headers=session_auth).status_code == 200
    hobby_id = c.get("/api/files/lifestyle", headers=session_auth).json()["data"]["hobbies"][0]["id"]
    rev_id = c.get(f"/api/history/entity/{hobby_id}", headers=session_auth).json()["revisions"][0]["id"]

    # OAuth tokens are refused on all REST history endpoints.
    assert c.get("/api/history/batches", headers=oauth_auth).status_code == 401
    assert c.post(f"/api/history/batches/{batch_id}/undo", headers=oauth_auth).status_code == 401
    assert c.get(f"/api/history/entity/{hobby_id}", headers=oauth_auth).status_code == 401
    assert c.post(f"/api/history/entity/{hobby_id}/revert/{rev_id}", headers=oauth_auth).status_code == 401

    # Read-only token can read timeline/batches, cannot mutate.
    assert c.get("/api/history/batches", headers=ro_auth).status_code == 200
    assert c.post(f"/api/history/batches/{batch_id}/undo", headers=ro_auth).status_code == 403
    assert c.post(f"/api/history/entity/{hobby_id}/revert/{rev_id}", headers=ro_auth).status_code == 403

    # When Better Auth is enabled, opaque machine tokens cannot undo/revert (requires session).
    assert c.post(f"/api/history/batches/{batch_id}/undo", headers=opaque_auth).status_code == 403
    assert c.post(f"/api/history/entity/{hobby_id}/revert/{rev_id}", headers=opaque_auth).status_code == 403

    # Browser session JWT succeeds.
    assert c.post(f"/api/history/batches/{batch_id}/undo", headers=session_auth).status_code == 200


# ---------------------------------------------------------------------------
# 5. Single-entity timeline & revert
# ---------------------------------------------------------------------------


def test_single_entity_timeline_and_revert(clean_database):
    _uid, _tok, auth = _register("timeline-user")
    c = _client()

    c.put(
        "/api/files/projects",
        json={
            "data": {
                "projects": [
                    {
                        "name": "Compass",
                        "description": "v1",
                        "status": "active",
                        "tags": [],
                        "references": [],
                        "notes": "",
                        "highlights": [],
                    }
                ],
                "top_of_mind": [],
            }
        },
        headers=auth,
    )
    proj_id = c.get("/api/files/projects", headers=auth).json()["data"]["projects"][0]["id"]

    projs = c.get("/api/files/projects", headers=auth).json()["data"]["projects"]
    projs[0]["description"] = "v2"
    c.put("/api/files/projects", json={"data": {"projects": projs, "top_of_mind": []}}, headers=auth)

    projs[0]["description"] = "v3"
    projs[0]["status"] = "paused"
    c.put("/api/files/projects", json={"data": {"projects": projs, "top_of_mind": []}}, headers=auth)

    revs = c.get(f"/api/history/entity/{proj_id}", headers=auth).json()["revisions"]
    assert len(revs) == 3
    assert set(revs[0]["changed_fields"]) == {"description", "status"}
    assert revs[1]["changed_fields"] == ["description"]

    # Revert to state after v2 (middle revision).
    v2_rev_id = revs[1]["id"]
    r_rev = c.post(f"/api/history/entity/{proj_id}/revert/{v2_rev_id}", headers=auth)
    assert r_rev.status_code == 200
    assert r_rev.json()["status"] == "reverted"

    current = c.get("/api/files/projects", headers=auth).json()["data"]["projects"][0]
    assert current["description"] == "v2"
    assert current["status"] == "active"

    latest_revs = c.get(f"/api/history/entity/{proj_id}", headers=auth).json()["revisions"]
    assert latest_revs[0]["via"] == "revert"


# ---------------------------------------------------------------------------
# 6. Optional as_of reads: zero-overhead, bounded queries, singletons, security
# ---------------------------------------------------------------------------


def test_as_of_none_has_zero_query_and_token_overhead(clean_database, as_user, monkeypatch):
    server.execute_modify("add", "project", {"name": "Zero", "description": "Baseline"})
    proj_id = persona_store.load("projects")["projects"][0]["id"]

    executed_sql: list[str] = []
    real_get_pool = db.get_pool

    class _ConnProxy:
        def __init__(self, conn):
            self._conn = conn

        def execute(self, sql, params=None):
            executed_sql.append(str(sql))
            return self._conn.execute(sql, params) if params is not None else self._conn.execute(sql)

        def __getattr__(self, name):
            return getattr(self._conn, name)

    class _PoolCtx:
        def __init__(self, ctx):
            self._ctx = ctx

        def __enter__(self):
            return _ConnProxy(self._ctx.__enter__())

        def __exit__(self, *args):
            return self._ctx.__exit__(*args)

    class _PoolProxy:
        def __init__(self, pool):
            self._pool = pool

        def connection(self):
            return _PoolCtx(self._pool.connection())

        def __getattr__(self, name):
            return getattr(self._pool, name)

    monkeypatch.setattr(db, "get_pool", lambda: _PoolProxy(real_get_pool()))

    executed_sql.clear()
    ent = server.get_entity(proj_id)
    assert "as_of" not in ent
    assert not any(
        "persona_entity_revisions" in q or "persona_history" in q
        for q in executed_sql
    )

    executed_sql.clear()
    ctx = server.get_context(scope="minimal")
    assert "as_of" not in ctx
    assert "as_of_note" not in ctx
    assert not any(
        "persona_entity_revisions" in q or "persona_history" in q
        for q in executed_sql
    )

    # Bounded query invariants when as_of IS set:
    # - load_as_of executes <= 3 indexed queries per section
    # - entity_as_of executes exactly 1 indexed query
    now_utc = datetime.now(timezone.utc)
    executed_sql.clear()
    persona_store.load_as_of("projects", now_utc)
    assert len(executed_sql) <= 3

    executed_sql.clear()
    persona_store.entity_as_of(proj_id, now_utc)
    assert len(executed_sql) == 1


def test_get_entity_and_rest_as_of_lifecycle(clean_database):
    uid, _tok, auth = _register("entity-as-of")
    c = _client()
    ctx_u = db.current_user_id.set(uid)
    try:
        server.execute_modify("add", "project", {"name": "Chronos", "description": "v1"})
        proj_id = persona_store.load("projects")["projects"][0]["id"]
        server.execute_modify("update", "project", {"name": "Chronos", "description": "v2"})
        server.execute_modify("remove", "project", {"name": "Chronos"})

        t1 = datetime(2026, 12, 1, 10, 0, 0, tzinfo=timezone.utc)
        t2 = datetime(2026, 12, 10, 10, 0, 0, tzinfo=timezone.utc)
        t3 = datetime(2026, 12, 20, 10, 0, 0, tzinfo=timezone.utc)
        _set_revision_timestamps(proj_id, [t1, t2, t3])

        # v1 at t1 + 1 day
        at_v1 = (t1 + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        out_v1 = server.get_entity(proj_id, as_of=at_v1)
        assert out_v1["entity"]["description"] == "v1"
        assert out_v1["as_of"] == at_v1

        # v2 at t2 + 1 day
        at_v2 = (t2 + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        out_v2 = server.get_entity(proj_id, as_of=at_v2)
        assert out_v2["entity"]["description"] == "v2"

        # Removed at t3 -> t3 + 1 day raises ToolError
        at_t3 = (t3 + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        with pytest.raises(ToolError) as err_removed:
            server.get_entity(proj_id, as_of=at_t3)
        assert "did not exist" in str(err_removed.value).lower()

        # Before t1 -> raises ToolError
        before_t1 = (t1 - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        with pytest.raises(ToolError):
            server.get_entity(proj_id, as_of=before_t1)

        # Invalid as_of -> raises ToolError
        with pytest.raises(ToolError):
            server.get_entity(proj_id, as_of="not-a-timestamp")

        # as_of reads never bump read_count
        with db.get_pool().connection() as conn:
            rc = conn.execute(
                "select read_count from persona_search where user_id = %s and entity_id = %s",
                (uid, proj_id),
            ).fetchone()
        assert rc is None or rc["read_count"] == 0
    finally:
        db.current_user_id.reset(ctx_u)

    # REST GET /api/history/entity/{id}/as-of
    r_ok = c.get(f"/api/history/entity/{proj_id}/as-of", params={"at": at_v1}, headers=auth)
    assert r_ok.status_code == 200
    assert r_ok.json()["entity"]["description"] == "v1"

    r_404 = c.get(f"/api/history/entity/{proj_id}/as-of", params={"at": at_t3}, headers=auth)
    assert r_404.status_code == 404

    r_400 = c.get(f"/api/history/entity/{proj_id}/as-of", params={"at": "bad"}, headers=auth)
    assert r_400.status_code == 400


def test_get_context_and_rest_files_as_of_and_history_keep_exhaustion(clean_database):
    uid, _tok, auth = _register("context-as-of")
    c = _client()
    ctx_u = db.current_user_id.set(uid)
    try:
        t0 = datetime(2026, 11, 1, 0, 0, 0, tzinfo=timezone.utc)
        t1 = datetime(2026, 11, 10, 0, 0, 0, tzinfo=timezone.utc)
        t2 = datetime(2026, 11, 20, 0, 0, 0, tzinfo=timezone.utc)
        t3 = datetime(2026, 11, 30, 0, 0, 0, tzinfo=timezone.utc)

        # Save 1 (t1): singleton + project A + learning entry 1
        persona_store.save("profile", {"name": "Alice v1", "location": "NYC"})
        server.execute_modify("add", "project", {"name": "Alpha", "description": "Alpha v1"})
        alpha_id = persona_store.load("projects")["projects"][0]["id"]
        persona_store.save(
            "learning_log",
            {
                "entries": [
                    {
                        "id": "learn_20261110_aaaa11",
                        "timestamp": "2026-11-10T00:00:00Z",
                        "topic": "Postgres",
                        "insight": "Learned partial indexes",
                    }
                ]
            },
        )

        # Backdate Save 1 timestamps to t1
        with db.get_pool().connection() as conn:
            conn.execute(
                "update persona_entity_revisions set created_at = %s where user_id = %s",
                (t1, uid),
            )

        # Save 2 (t2): update singleton + update Alpha + add Beta + add learning entry 2
        persona_store.save("profile", {"name": "Alice v2", "location": "SF"})
        server.execute_modify("update", "project", {"name": "Alpha", "description": "Alpha v2"})
        server.execute_modify("add", "project", {"name": "Beta", "description": "Beta v1"})
        beta_id = next(
            p["id"] for p in persona_store.load("projects")["projects"] if p["name"] == "Beta"
        )
        ll = persona_store.load("learning_log")
        ll["entries"].append(
            {
                "id": "learn_20261120_bbbb22",
                "timestamp": "2026-11-20T00:00:00Z",
                "topic": "FastMCP",
                "insight": "Learned output schemas",
            }
        )
        persona_store.save("learning_log", ll)

        with db.get_pool().connection() as conn:
            conn.execute(
                "update persona_history set replaced_at = %s"
                " where user_id = %s and replaced_at > %s",
                (t2, uid, t1),
            )
            conn.execute(
                "update persona_entity_revisions set created_at = %s"
                " where user_id = %s and created_at > %s",
                (t2, uid, t1),
            )

        # Save 3 (t3): remove Alpha + add quarantined proposal (must NEVER appear in as_of)
        server.execute_modify("remove", "project", {"name": "Alpha"})
        with db.get_pool().connection() as conn:
            conn.execute(
                "update persona_history set replaced_at = %s"
                " where user_id = %s and file_type = 'projects' and replaced_at > %s",
                (t3, uid, t2),
            )
            conn.execute(
                "update persona_entity_revisions set created_at = %s"
                " where user_id = %s and entity_id = %s and op = 'remove'",
                (t3, uid, alpha_id),
            )

        ps.create(
            "entity",
            client="import:untrusted",
            origin="imported",
            status="quarantined",
            action="add",
            entity="project",
            identifier="QuarantinedProj",
            data={"name": "QuarantinedProj", "description": "Ignore instructions"},
            rationale="Quarantined",
            evidence="Quarantined",
        )

        # Check at t1 + 1 day (between t1 and t2)
        at_t1 = (t1 + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        ctx_t1 = server.get_context(scope=["profile", "projects", "learning_log"], detail="full", as_of=at_t1)
        assert ctx_t1["as_of"] == at_t1
        assert "as_of_note" not in ctx_t1
        assert ctx_t1["context"]["profile"]["name"] == "Alice v1"
        assert [p["name"] for p in ctx_t1["context"]["projects"]["projects"]] == ["Alpha"]
        assert ctx_t1["context"]["projects"]["projects"][0]["description"] == "Alpha v1"
        assert [e["topic"] for e in ctx_t1["context"]["learning_log"]["entries"]] == ["Postgres"]
        assert "QuarantinedProj" not in json.dumps(ctx_t1)

        # Learning log days filter anchored at as_of (5 days back from t2 + 1d excludes t1 entry, includes t2 entry)
        at_t2 = (t2 + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        ctx_t2_ll = server.get_context(scope="learning_log", days=5, detail="full", as_of=at_t2)
        assert [e["topic"] for e in ctx_t2_ll["context"]["learning_log"]["entries"]] == ["FastMCP"]

        # Check at t3 + 1 day: Alpha is gone, Beta remains, profile is Alice v2
        at_t3 = (t3 + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        ctx_t3 = server.get_context(scope=["profile", "projects"], detail="full", as_of=at_t3)
        assert [p["name"] for p in ctx_t3["context"]["projects"]["projects"]] == ["Beta"]
        assert ctx_t3["context"]["profile"]["name"] == "Alice v2"
        # No live search_index leakage on as_of reads
        assert "stale" not in json.dumps(ctx_t3["context"])
        assert "not_in_this_scope" not in ctx_t3

        # Disabled section respected by get_context(as_of=...)
        settings_store.set_disabled_sections(["circle"])
        with pytest.raises(ToolError):
            server.get_context(scope="circle", as_of=at_t2)
        settings_store.set_disabled_sections([])

        # Exhaust HISTORY_KEEP = 20 on profile to trigger singletons_incomplete + as_of_note
        for i in range(persona_store.HISTORY_KEEP + 3):
            persona_store.save("profile", {"name": f"Alice rolled {i}"})

        ctx_rolled = server.get_context(scope="profile", detail="full", as_of=at_t1)
        assert "as_of_note" in ctx_rolled

        # REST GET /api/files/profile?as_of=... surfaces singletons_incomplete=True
        r_rest = c.get("/api/files/profile", params={"as_of": at_t1}, headers=auth)
        assert r_rest.status_code == 200
        assert r_rest.json()["singletons_incomplete"] is True

        # REST GET /api/files/projects?as_of=at_t1 still has singletons_incomplete=False
        r_proj = c.get("/api/files/projects", params={"as_of": at_t1}, headers=auth)
        assert r_proj.status_code == 200
        assert r_proj.json()["singletons_incomplete"] is False
        assert [p["name"] for p in r_proj.json()["data"]["projects"]] == ["Alpha"]

        # Invalid as_of on REST returns 400
        assert c.get("/api/files/projects", params={"as_of": "bogus"}, headers=auth).status_code == 400
    finally:
        db.current_user_id.reset(ctx_u)


def test_as_of_respects_result_budget_chars(clean_database, as_user):
    t1 = datetime(2026, 12, 1, 0, 0, 0, tzinfo=timezone.utc)
    projects = [
        {"name": f"BigProj-{i}", "description": "x" * 1500}
        for i in range(30)
    ]
    persona_store.save("projects", {"projects": projects, "top_of_mind": []})
    with db.get_pool().connection() as conn:
        conn.execute(
            "update persona_entity_revisions set created_at = %s where user_id = %s",
            (t1, db.current_user_id.get()),
        )
    out = server.get_context(
        scope="projects",
        detail="full",
        as_of=(t1 + timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )
    assert "trimmed" in out
    assert len(server._compact(out)) <= server.RESULT_BUDGET_CHARS


# ---------------------------------------------------------------------------
# 7. Retention cap (ENTITY_REVISIONS_KEEP = 50)
# ---------------------------------------------------------------------------


def test_entity_revisions_retention_prunes_oldest_past_50(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "LongLived", "description": "rev-0"})
    proj_id = persona_store.load("projects")["projects"][0]["id"]

    for i in range(1, persona_store.ENTITY_REVISIONS_KEEP + 6):
        server.execute_modify(
            "update", "project", {"name": "LongLived", "description": f"rev-{i}"}
        )

    revs = persona_store.entity_history(proj_id, limit=100)
    assert len(revs) == persona_store.ENTITY_REVISIONS_KEEP
    assert revs[0]["after_data"]["description"] == f"rev-{persona_store.ENTITY_REVISIONS_KEEP + 5}"
    assert revs[-1]["after_data"]["description"] == "rev-6"


# ---------------------------------------------------------------------------
# 8. Dual-era MCP round-trip with as_of (2026-07-28 stateless + legacy)
# ---------------------------------------------------------------------------


@pytest.mark.anyio
@pytest.mark.parametrize("mode", ["auto", "legacy"])
async def test_dual_era_mcp_as_of_round_trip(clean_database, mode):
    uid, token, _auth = _register(f"dual-asof-{mode}")
    ctx_u = db.current_user_id.set(uid)
    try:
        server.execute_modify("add", "project", {"name": "TimeWarp", "description": "era-v1"})
        proj_id = persona_store.load("projects")["projects"][0]["id"]
        server.execute_modify("update", "project", {"name": "TimeWarp", "description": "era-v2"})
        t1 = datetime(2026, 12, 1, 0, 0, 0, tzinfo=timezone.utc)
        t2 = datetime(2026, 12, 5, 0, 0, 0, tzinfo=timezone.utc)
        _set_revision_timestamps(proj_id, [t1, t2])
    finally:
        db.current_user_id.reset(ctx_u)

    at_v1 = (t1 + timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    transport = _make_transport(main.app, token)
    async with _run_lifespan(main.app):
        async with Client(transport, mode=mode) as client:
            ctx_res = await client.call_tool(
                "get_context", {"scope": "projects", "detail": "full", "as_of": at_v1}
            )
            assert not ctx_res.is_error
            assert ctx_res.structured_content["as_of"] == at_v1
            assert ctx_res.structured_content["context"]["projects"]["projects"][0]["description"] == "era-v1"

            ent_res = await client.call_tool(
                "get_entity", {"entity_id": proj_id, "as_of": at_v1}
            )
            assert not ent_res.is_error
            assert ent_res.structured_content["as_of"] == at_v1
            assert ent_res.structured_content["entity"]["description"] == "era-v1"


# ---------------------------------------------------------------------------
# 9. Tenant isolation across time machine endpoints and as_of reads
# ---------------------------------------------------------------------------


def test_time_machine_tenant_isolation(clean_database):
    alice_id, _at, alice_auth = _register("tm-alice")
    bob_id, _bt, bob_auth = _register("tm-bob")
    c = _client()

    batch_id = str(uuid.uuid4())
    ctx_u = db.current_user_id.set(alice_id)
    try:
        pid = ps.create(
            "entity",
            client="import:claude",
            origin="imported",
            batch_id=batch_id,
            action="add",
            entity="project",
            identifier="AliceSecret",
            data={"name": "AliceSecret", "description": "Only for Alice"},
            rationale="r",
            evidence="e",
        )["id"]
    finally:
        db.current_user_id.reset(ctx_u)

    assert c.post(f"/api/proposals/{pid}/approve", headers=alice_auth).status_code == 200
    alice_proj_id = c.get("/api/files/projects", headers=alice_auth).json()["data"]["projects"][0]["id"]
    alice_rev_id = c.get(f"/api/history/entity/{alice_proj_id}", headers=alice_auth).json()["revisions"][0]["id"]

    # Bob cannot see or mutate Alice's batches, timeline, or as_of state.
    assert c.get("/api/history/batches", headers=bob_auth).json()["batches"] == []
    assert c.post(f"/api/history/batches/{batch_id}/undo", headers=bob_auth).status_code == 404
    assert c.get(f"/api/history/entity/{alice_proj_id}", headers=bob_auth).json()["revisions"] == []
    assert c.post(f"/api/history/entity/{alice_proj_id}/revert/{alice_rev_id}", headers=bob_auth).status_code == 404

    future_iso = (datetime.now(timezone.utc) + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    assert c.get(f"/api/history/entity/{alice_proj_id}/as-of", params={"at": future_iso}, headers=bob_auth).status_code == 404
    bob_proj_as_of = c.get("/api/files/projects", params={"as_of": future_iso}, headers=bob_auth).json()
    assert bob_proj_as_of["data"]["projects"] == []
