"""Tests for Prime bounded always-on context card (`MYGIST-PRIME.md`) — MYGIST-21."""
from __future__ import annotations

import copy
import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

import anyio
import jsonschema
import pytest
from fastapi.testclient import TestClient
from fastmcp import Client
from fastmcp.exceptions import ToolError

import db
import persona_export
import persona_prime
import persona_store
import proposals_store
import scopes
import secret_patterns
import server
import watchtower

FIXED_TS = datetime(2026, 12, 25, 0, 0, 0, tzinfo=timezone.utc)
ALL_ENABLED = {"profile", "preferences", "projects", "goals", "knowledge", "lifestyle", "circle"}

# Constructed dynamically so GitHub push protection does not flag synthetic fixtures.
SAMPLE_SECRETS = {
    "mygist_token": "mg" + "_" + "a" * 36,
    "github_token": "ghp" + "_" + "1234567890" + "a" * 26,
    "github_pat": "github" + "_pat_" + "1234567890" + "a" * 30,
    "openai_or_anthropic_key": "sk" + "-ant-api03-" + "1234567890" + "a" * 24,
    "stripe_key": "sk" + "_live_" + "1234567890" + "a" * 24,
    "slack_token": "xox" + "b-" + "1234567890-" + "123456789012-" + "a" * 16,
    "aws_access_key": "AKIA" + "IOSFODNN7EXAMPLE",
    "private_key_header": "-----BEGIN " + "RSA PRIVATE KEY-----",
}


def _rich_persona() -> dict:
    return {
        "profile": {
            "name": "Liam Fullname",
            "preferred_name": "Liam",
            "current_role": "Systems Engineer",
            "bio": "Building portable personal context tools in Manchester.",
            "nationality": "NATIONALITY_SHOULD_NEVER_APPEAR",
            "contact": {
                "emails": [{"address": "private-contact@example.com", "purpose": "personal"}],
                "links": [{"label": "Private", "url": "https://private-link.example.com"}],
            },
        },
        "preferences": {
            "communication": {
                "default": {
                    "tone": "Direct and concise",
                    "detail_level": "High-signal first",
                    "locale": "British English",  # pack default -> omitted
                }
            },
            "response_format": [
                "Use bullet points over long paragraphs",
                "Include runnable commands when proposing fixes",
            ],
            "code_style": {
                "preferred_languages": ["Python", "TypeScript"],
                "frameworks": ["FastAPI", "React"],
                "tools": ["Postgres", "pytest"],
            },
        },
        "projects": {
            "top_of_mind": [
                {"idea": "Ship Wave 3 Prime card", "note": "Keep bounded"},
                {"idea": "Audit MCP scope boundaries"},
            ],
            "projects": [
                {"name": "MyGist", "status": "active", "description": "Portable context"},
                {"name": "Archived Old Tool", "status": "archived", "description": "Hidden"},
                {"name": "Paused Experiment", "status": "paused", "description": "Hidden"},
            ],
        },
        "goals": {
            "goals": [
                {"title": "Launch MyGist v0.6", "status": "active"},
                {"title": "Completed Goal", "status": "achieved"},
                {"title": "Dropped Goal", "status": "dropped"},
            ]
        },
        "knowledge": {
            "domains": [
                {"name": "Distributed Systems", "level": "advanced"},
                {"name": "PostgreSQL", "level": "expert"},
            ]
        },
        "circle": {
            "connections": [
                {"name": "CIRCLE_SECRET_PERSON", "relationship": "partner"},
            ]
        },
    }


def _large_persona(count: int = 40) -> dict:
    data = _rich_persona()
    data["preferences"]["response_format"] = [
        f"Standing instruction rule number {i:02d} with concise guidance"
        for i in range(6)
    ]
    data["projects"]["top_of_mind"] = [
        {"idea": f"Top of mind item {i:02d} for exploration"} for i in range(count)
    ]
    data["projects"]["projects"] = [
        {"name": f"Active Project {i:02d}", "status": "active"} for i in range(count)
    ]
    data["goals"]["goals"] = [
        {"title": f"Active Goal {i:02d}", "status": "active"} for i in range(count)
    ]
    data["knowledge"]["domains"] = [
        {"name": f"Domain {i:02d}", "level": "advanced"} for i in range(count)
    ]
    return data


def _session(fn, *, grant=(scopes.READ,), user=None):
    import main  # noqa: F401 - attaches ScopeMiddleware to server.mcp

    async def run():
        scopes.current_scopes.set(scopes.expand(grant))
        tok = db.current_user_id.set(str(user)) if user is not None else None
        try:
            async with Client(server.mcp) as client:
                return await fn(client)
        finally:
            if tok is not None:
                db.current_user_id.reset(tok)

    return anyio.run(run)


def _client_and_auth(username: str = "prime-user"):
    import main

    client = TestClient(main.app)
    r = client.post("/api/auth/register", json={"username": username})
    assert r.status_code == 200
    token = r.json()["token"]
    return client, {"Authorization": f"Bearer {token}"}


# ---------------------------------------------------------------------------
# 1. Pure renderer: budgets, clamping, truncation priority, determinism
# ---------------------------------------------------------------------------


@pytest.mark.nodb
@pytest.mark.parametrize(
    "requested,expected_budget",
    [(50, 200), (200, 200), (600, 600), (4000, 4000), (9999, 4000)],
)
def test_budget_clamping_and_hard_caps(requested, expected_budget):
    res = persona_prime.render_prime(
        _large_persona(60),
        enabled_sections=ALL_ENABLED,
        budget=requested,
        generated_at=FIXED_TS,
    )
    assert res.budget == expected_budget
    assert res.tokens_estimate == math.ceil(len(res.text) / 4)
    assert res.tokens_estimate <= res.budget
    assert len(res.text) <= 25_000
    # Header and MCP pointer footer always stay intact.
    assert res.text.startswith("# Liam — MyGist Prime\n")
    assert f"Generated: 2026-12-25T00:00:00Z | Version: {res.persona_version}" in res.text
    assert "get_context" in res.text
    assert "search_context" in res.text
    assert "get_entity" in res.text
    assert "propose_update" in res.text


@pytest.mark.nodb
def test_truncation_flag_and_strict_section_priority():
    small = persona_prime.render_prime(
        _rich_persona(),
        enabled_sections=ALL_ENABLED,
        budget=600,
        generated_at=FIXED_TS,
    )
    assert small.truncated is False
    assert "## Standing instructions" in small.text
    assert "## Top of mind" in small.text
    assert "## Active projects" in small.text
    assert "## Active goals" in small.text
    assert "## Knowledge" in small.text

    tight = persona_prime.render_prime(
        _large_persona(40),
        enabled_sections=ALL_ENABLED,
        budget=200,
        generated_at=FIXED_TS,
    )
    assert tight.truncated is True
    assert tight.tokens_estimate <= 200
    # Standing instructions outrank active titles when tight.
    assert "## Standing instructions" in tight.text
    assert "## Knowledge" not in tight.text


@pytest.mark.nodb
def test_persona_version_is_deterministic_and_tracks_included_fields():
    data = _rich_persona()
    r1 = persona_prime.render_prime(
        data,
        enabled_sections=ALL_ENABLED,
        budget=600,
        generated_at=FIXED_TS,
    )
    r2 = persona_prime.render_prime(
        data,
        enabled_sections=ALL_ENABLED,
        budget=600,
        generated_at=FIXED_TS + timedelta(hours=5),
    )
    assert r1.persona_version == r2.persona_version
    assert len(r1.persona_version) == 12

    # Changing an included field changes persona_version.
    updated = copy.deepcopy(data)
    updated["projects"]["projects"][0]["status"] = "idea"
    r3 = persona_prime.render_prime(
        updated,
        enabled_sections=ALL_ENABLED,
        budget=600,
        generated_at=FIXED_TS,
    )
    assert r3.persona_version != r1.persona_version

    # Changing excluded fields does not change persona_version.
    excluded_changed = copy.deepcopy(data)
    excluded_changed["circle"]["connections"].append({"name": "ANOTHER_SECRET"})
    excluded_changed["profile"]["contact"]["emails"][0]["address"] = "other@example.com"
    excluded_changed["profile"]["nationality"] = "DIFFERENT"
    excluded_changed["projects"]["projects"].append({"name": "Paused", "status": "paused"})
    r4 = persona_prime.render_prime(
        excluded_changed,
        enabled_sections=ALL_ENABLED,
        budget=600,
        generated_at=FIXED_TS,
    )
    assert r4.persona_version == r1.persona_version


@pytest.mark.nodb
def test_exclusions_sanitization_and_bio_cap():
    data = _rich_persona()
    data["profile"]["bio"] = "Line1\nLine2 with <script>alert(1)</script> " + ("x" * 250)
    data["profile"]["current_role"] = "Engineer"
    res = persona_prime.render_prime(
        data,
        enabled_sections={"profile", "preferences", "projects"},  # goals + knowledge disabled
        budget=600,
        generated_at=FIXED_TS,
    )
    # Never includes circle, contact, nationality, disabled sections, pack defaults, inactive items.
    assert "CIRCLE_SECRET_PERSON" not in res.text
    assert "private-contact@example.com" not in res.text
    assert "private-link.example.com" not in res.text
    assert "NATIONALITY_SHOULD_NEVER_APPEAR" not in res.text
    assert "British English" not in res.text
    assert "Archived Old Tool" not in res.text
    assert "Paused Experiment" not in res.text
    assert "Launch MyGist v0.6" not in res.text
    assert "Distributed Systems" not in res.text
    # Bio + role sanitized to 1 line and capped <= 200 chars.
    lines = res.text.splitlines()
    summary_line = lines[2]
    assert len(summary_line) <= 200
    assert "&lt;script&gt;" in summary_line
    assert "<script>" not in res.text


@pytest.mark.nodb
def test_empty_persona_renders_cleanly():
    res = persona_prime.render_prime({}, enabled_sections=ALL_ENABLED, generated_at=FIXED_TS)
    assert res.text.startswith("# MyGist Prime\n")
    assert res.truncated is False
    assert res.tokens_estimate <= res.budget
    assert "get_context" in res.text


@pytest.mark.nodb
@pytest.mark.parametrize("pattern_name,secret_value", list(SAMPLE_SECRETS.items()))
def test_pure_renderer_refuses_every_secret_pattern_without_echoing(pattern_name, secret_value):
    data = _rich_persona()
    data["profile"]["bio"] = f"Secret token {secret_value}"
    with pytest.raises(persona_export.CredentialLikeTextError) as excinfo:
        persona_prime.render_prime(data, enabled_sections=ALL_ENABLED, generated_at=FIXED_TS)
    assert excinfo.value.field == "profile.bio"
    assert secret_value not in str(excinfo.value)


@pytest.mark.nodb
def test_secret_in_excluded_fields_does_not_block_or_leak():
    data = _rich_persona()
    secret = SAMPLE_SECRETS["github_token"]
    data["circle"]["connections"][0]["name"] = secret
    data["profile"]["contact"]["emails"][0]["address"] = secret
    data["profile"]["nationality"] = secret
    res = persona_prime.render_prime(data, enabled_sections=ALL_ENABLED, generated_at=FIXED_TS)
    assert secret not in res.text


# ---------------------------------------------------------------------------
# 2. HTTP route, MCP tool, scopes, quarantine, secret refusal, tenant isolation
# ---------------------------------------------------------------------------


def test_http_route_auth_headers_clamping_and_secret_refusal(clean_database):
    client, auth = _client_and_auth("prime-http")
    client.put(
        "/api/files/profile",
        json={"data": {"preferred_name": "Liam", "bio": "Platform builder"}},
        headers=auth,
    )

    assert client.get("/api/export/prime").status_code == 401

    # persona:read token is sufficient
    r_tok = client.post(
        "/api/auth/tokens",
        json={"label": "reader", "scopes": [scopes.READ]},
        headers=auth,
    )
    assert r_tok.status_code == 200
    read_h = {"Authorization": f"Bearer {r_tok.json()['token']}"}

    r_ok = client.get("/api/export/prime?budget=10", headers=read_h)
    assert r_ok.status_code == 200
    assert r_ok.headers.get("cache-control") == "no-store"
    body = r_ok.json()
    assert body["filename"] == "MYGIST-PRIME.md"
    assert body["budget"] == 200
    assert body["tokens_estimate"] <= 200
    assert "Platform builder" in body["text"]
    assert len(body["persona_version"]) == 12
    assert body["generated_at"].endswith("Z")

    # Secret in bio -> 422 without echoing secret
    secret = SAMPLE_SECRETS["stripe_key"]
    client.put(
        "/api/files/profile",
        json={"data": {"preferred_name": "Liam", "bio": f"Key {secret}"}},
        headers=auth,
    )
    r_sec = client.get("/api/export/prime", headers=read_h)
    assert r_sec.status_code == 422
    assert r_sec.json() == {"error": "credential_like_text", "field": "profile.bio"}
    assert secret not in r_sec.text


def test_quarantined_pending_and_rejected_proposals_never_leak(clean_database):
    client, auth = _client_and_auth("prime-quarantine")
    client.put(
        "/api/files/profile",
        json={"data": {"preferred_name": "Liam", "bio": "APPROVED_BIO"}},
        headers=auth,
    )
    user_id = client.get("/api/auth/whoami", headers=auth).json()["user_id"]

    tok = db.current_user_id.set(user_id)
    try:
        proposals_store.create(
            "note",
            client="test",
            note="PENDING_PROPOSAL_SHOULD_NOT_LEAK",
            section_hint="preferences",
            rationale="r",
            evidence="e",
            status="pending",
        )
        proposals_store.create(
            "note",
            client="test",
            note="QUARANTINED_POISON_SHOULD_NOT_LEAK",
            section_hint="preferences",
            rationale="r",
            evidence="e",
            origin="imported",
            status="quarantined",
            integrity_flags=[{"category": "injection", "rule": "test", "field": "note", "severity": "quarantine"}],
        )
        rej = proposals_store.create(
            "note",
            client="test",
            note="REJECTED_PROPOSAL_SHOULD_NOT_LEAK",
            section_hint="preferences",
            rationale="r",
            evidence="e",
            status="pending",
        )
        assert proposals_store.resolve(rej["id"], "rejected") is True
    finally:
        db.current_user_id.reset(tok)

    http_text = client.get("/api/export/prime", headers=auth).json()["text"]
    mcp_res = _session(lambda c: c.call_tool("prime", {}), grant=(scopes.READ,), user=user_id)
    mcp_text = mcp_res.structured_content["text"]

    for text in (http_text, mcp_text):
        assert "APPROVED_BIO" in text
        assert "PENDING_PROPOSAL_SHOULD_NOT_LEAK" not in text
        assert "QUARANTINED_POISON_SHOULD_NOT_LEAK" not in text
        assert "REJECTED_PROPOSAL_SHOULD_NOT_LEAK" not in text


def test_tenant_isolation_between_users(clean_database):
    import main

    client = TestClient(main.app)
    alice_tok = client.post("/api/auth/register", json={"username": "alice-prime"}).json()["token"]
    bob_tok = client.post("/api/auth/register", json={"username": "bob-prime"}).json()["token"]
    alice_h = {"Authorization": f"Bearer {alice_tok}"}
    bob_h = {"Authorization": f"Bearer {bob_tok}"}

    client.put(
        "/api/files/profile",
        json={"data": {"preferred_name": "Alice", "bio": "ALICE_PRIME_SECRET"}},
        headers=alice_h,
    )
    client.put(
        "/api/files/profile",
        json={"data": {"preferred_name": "Bob", "bio": "BOB_PRIME_SECRET"}},
        headers=bob_h,
    )

    alice_http = client.get("/api/export/prime", headers=alice_h).json()["text"]
    bob_http = client.get("/api/export/prime", headers=bob_h).json()["text"]
    assert "ALICE_PRIME_SECRET" in alice_http and "BOB_PRIME_SECRET" not in alice_http
    assert "BOB_PRIME_SECRET" in bob_http and "ALICE_PRIME_SECRET" not in bob_http

    alice_id = client.get("/api/auth/whoami", headers=alice_h).json()["user_id"]
    bob_id = client.get("/api/auth/whoami", headers=bob_h).json()["user_id"]
    alice_mcp = _session(lambda c: c.call_tool("prime", {}), grant=(scopes.READ,), user=alice_id).structured_content["text"]
    bob_mcp = _session(lambda c: c.call_tool("prime", {}), grant=(scopes.READ,), user=bob_id).structured_content["text"]
    assert "ALICE_PRIME_SECRET" in alice_mcp and "BOB_PRIME_SECRET" not in alice_mcp
    assert "BOB_PRIME_SECRET" in bob_mcp and "ALICE_PRIME_SECRET" not in bob_mcp


def test_mcp_prime_tool_scopes_schema_and_secret_refusal(clean_database):
    client, auth = _client_and_auth("prime-mcp")
    client.put(
        "/api/files/profile",
        json={"data": {"preferred_name": "Liam", "bio": "Writes clean Python"}},
        headers=auth,
    )
    user_id = client.get("/api/auth/whoami", headers=auth).json()["user_id"]

    # Read scope sees and can call prime; result validates against output_schema.
    tools = _session(lambda c: c.list_tools(), grant=(scopes.READ,), user=user_id)
    prime_tool = next(t for t in tools if t.name == "prime")
    res = _session(lambda c: c.call_tool("prime", {"budget": 600}), grant=(scopes.READ,), user=user_id)
    assert not res.is_error
    payload = res.structured_content
    jsonschema.validate(payload, prime_tool.output_schema)
    assert json.loads(res.content[0].text) == payload
    assert "Writes clean Python" in payload["text"]

    # Empty grant cannot call prime.
    with pytest.raises(ToolError):
        _session(lambda c: c.call_tool("prime", {}), grant=(), user=user_id)

    # Secret match raises ToolError without echoing the secret.
    secret = SAMPLE_SECRETS["aws_access_key"]
    client.put(
        "/api/files/profile",
        json={"data": {"preferred_name": "Liam", "bio": f"AWS {secret}"}},
        headers=auth,
    )
    with pytest.raises(ToolError) as excinfo:
        _session(lambda c: c.call_tool("prime", {}), grant=(scopes.READ,), user=user_id)
    assert "profile.bio" in str(excinfo.value)
    assert secret not in str(excinfo.value)


def test_prime_never_writes_repo_instruction_files(clean_database):
    repo_root = Path(__file__).resolve().parent.parent.parent
    agents_md = repo_root / "AGENTS.md"
    claude_md = repo_root / "CLAUDE.md"
    agents_before = agents_md.read_text() if agents_md.exists() else None
    claude_before = claude_md.read_text() if claude_md.exists() else None

    client, auth = _client_and_auth("prime-no-repo-write")
    client.put(
        "/api/files/profile",
        json={"data": {"preferred_name": "Liam", "bio": "NO_REPO_POLLUTION"}},
        headers=auth,
    )
    user_id = client.get("/api/auth/whoami", headers=auth).json()["user_id"]
    client.get("/api/export/prime", headers=auth)
    _session(lambda c: c.call_tool("prime", {}), grant=(scopes.READ,), user=user_id)

    assert (agents_md.read_text() if agents_md.exists() else None) == agents_before
    assert (claude_md.read_text() if claude_md.exists() else None) == claude_before


@pytest.mark.nodb
def test_watchtower_counts_prime_as_read():
    row = {
        "client": "claude-code 2.0.14",
        "method": "tools/call",
        "tool": "prime",
        "calls": 1,
        "first_seen": "2026-12-25T00:00:00+00:00",
        "last_seen": "2026-12-25T00:00:00+00:00",
    }
    assert watchtower.summary([row])["read"] is True
