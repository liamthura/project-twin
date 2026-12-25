"""MYGIST-16: Bring-Your-Memory import + MyGist Card interchange test suite.

Covers:
1. MyGist Card JSON (`GET /api/export/card`) & Markdown (`GET /api/export/persona`)
   round-trip into a clean user, batch approval, provenance `origin='imported'`,
   re-import `skipped_existing`, exclusions, and secret 422 refusal.
2. ChatGPT / Claude / Gemini pasted dumps: heading -> `section_hint` mapping,
   bullet splitting, conversational preamble/closing stripping, `evidence` <= 300 chars,
   and duplicate/rejected tombstone deduplication.
3. Per-import 100-proposal batch cap (`MAX_IMPORT_ITEMS = 100`) + `truncated` count,
   and exemption of batched imported notes from `_evict()`'s 50-note rolling window.
4. No-transcript-store invariant: `conversations.json` archive returns 400
   `transcript_archive_not_supported`; sentinel phrases outside extracted bullets
   never appear in any Postgres table.
5. Zip security: path traversal (`../evil.md`, `/etc/passwd`, backslash), symlink,
   `>50` files, `>5 MB` uncompressed, and `>50:1` zip-bomb ratio rejected with 400.
6. Batch approve/reject safety: `POST /api/proposals/batches/{batch_id}/approve`
   approves clean pending entity rows, strictly skips quarantined rows and note rows;
   `GET /api/export/card` never includes quarantined proposals.
7. Zero-egress default (`TYPESAFE_API_KEY` and `VOYAGE_API_KEY` unset, zero outbound
   HTTP calls) plus optional opt-in `auto_classify=True` with mocked routing/filling.
8. Multi-tenant isolation and scope enforcement.
"""
from __future__ import annotations

import io
import json
import stat
import uuid
import zipfile
from datetime import date

import httpx
import pytest
from fastapi.testclient import TestClient

import db
import integrity_guard
import main
import memory_import
import persona_export
import persona_store
import proposals_store as ps
import scopes
import search_index
import embeddings


FIXED_DATE = date(2026, 12, 24)


def _client() -> TestClient:
    return TestClient(main.app)


def _register(username: str) -> tuple[str, str, dict]:
    c = _client()
    r = c.post("/api/auth/register", json={"username": username})
    assert r.status_code == 200, r.text
    body = r.json()
    return body["user_id"], body["token"], {"Authorization": f"Bearer {body['token']}"}


def _make_zip(entries: list[tuple[str, bytes, int | None]]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, content, mode in entries:
            info = zipfile.ZipInfo(name)
            info.compress_type = zipfile.ZIP_DEFLATED
            if mode is not None:
                info.external_attr = mode << 16
            zf.writestr(info, content)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# 1. Pure parser unit tests (nodb)
# ---------------------------------------------------------------------------


@pytest.mark.nodb
def test_parse_chatgpt_claude_gemini_headings_and_preamble():
    raw = (
        "Sure! Here is everything I remember about you from our conversations:\n\n"
        "## Profile\n"
        "- I am a staff backend engineer based in Manchester.\n"
        "* I studied computer science at Leeds.\n\n"
        "## Preferences\n"
        "• I prefer concise answers with code blocks.\n\n"
        "## Projects\n"
        "1. Building MyGist, a personal context MCP server.\n\n"
        "## Skills & Knowledge\n"
        "- Proficient in Python, FastAPI, and PostgreSQL.\n\n"
        "## Goals\n"
        "- Launch v0.6 before spring.\n\n"
        "## Lifestyle & Hobbies\n"
        "- I enjoy indoor bouldering on weekends.\n\n"
        "Let me know if you'd like me to update anything else!"
    )
    res = memory_import.parse_import(raw, source_label="Claude")
    assert res.format == "markdown"
    assert len(res.candidates) == 7
    assert all(c.kind == "note" for c in res.candidates)
    assert [c.section_hint for c in res.candidates] == [
        "profile",
        "profile",
        "preferences",
        "projects",
        "knowledge",
        "goals",
        "lifestyle",
    ]
    assert res.candidates[0].text == "I am a staff backend engineer based in Manchester."
    assert res.candidates[0].rationale == "Imported from Claude"
    joined = " ".join((c.text or "") + " " + c.evidence for c in res.candidates)
    assert "Sure! Here is everything I remember" not in joined
    assert "Let me know if you'd like" not in joined


@pytest.mark.nodb
def test_parse_truncates_evidence_at_300_chars():
    long_line = "- " + ("A" * 450)
    res = memory_import.parse_import(long_line, source_label="ChatGPT")
    assert len(res.candidates) == 1
    assert len(res.candidates[0].evidence) == 300


@pytest.mark.nodb
def test_parse_mygist_markdown_marker_and_entities():
    data = {
        "profile": {"preferred_name": "Liam", "current_role": "Engineer", "location": "Manchester"},
        "preferences": {
            "communication": {"default": {"tone": "Direct", "locale": "British English"}},
            "likes_dislikes": [
                {"item": "Dry humour", "stance": "like"},
                {"item": "Jargon", "stance": "dislike"},
            ],
        },
        "projects": {"top_of_mind": [{"idea": "Ship MYGIST-16"}]},
    }
    exported = persona_export.render_export(
        data,
        level="standard",
        enabled_sections={"profile", "preferences", "projects"},
        filename="LIAM.md",
        rendered_on=FIXED_DATE,
    )
    assert f"<!-- mygist-card:v1 level=standard exported={FIXED_DATE.isoformat()} -->" in exported.text

    res = memory_import.parse_import(exported.text, filename="LIAM.md", source_label="MyGist Card")
    assert res.format == "mygist_markdown"
    entities = {(c.entity, c.identifier): c for c in res.candidates if c.kind == "entity"}
    assert ("basic_info", "") in entities
    assert entities[("basic_info", "")].data["preferred_name"] == "Liam"
    assert entities[("basic_info", "")].data["location"] == "Manchester"
    assert ("like", "Dry humour") in entities
    assert ("dislike", "Jargon") in entities
    assert ("top_of_mind", "Ship MYGIST-16") in entities


@pytest.mark.nodb
def test_zip_security_rejects_traversal_symlink_count_size_and_bomb():
    # Path traversal ..
    z_dotdot = _make_zip([("../evil.md", b"- pwned", None)])
    with pytest.raises(memory_import.ImportValidationError) as exc:
        memory_import.parse_import(z_dotdot, filename="bad.zip")
    assert exc.value.code == "zip_path_traversal"

    # Absolute path
    z_abs = _make_zip([("/etc/passwd", b"root:x:0:0", None)])
    with pytest.raises(memory_import.ImportValidationError) as exc:
        memory_import.parse_import(z_abs, filename="abs.zip")
    assert exc.value.code == "zip_path_traversal"

    # Symlink
    z_sym = _make_zip([("link.md", b"/etc/passwd", stat.S_IFLNK | 0o777)])
    with pytest.raises(memory_import.ImportValidationError) as exc:
        memory_import.parse_import(z_sym, filename="sym.zip")
    assert exc.value.code == "zip_path_traversal"

    # > 50 files
    z_many = _make_zip([(f"f{i}.md", b"- fact", None) for i in range(51)])
    with pytest.raises(memory_import.ImportValidationError) as exc:
        memory_import.parse_import(z_many, filename="many.zip")
    assert exc.value.code == "zip_too_many_files"

    # > 5 MB uncompressed (kept < 2 MB compressed and <= 50:1 ratio per entry)
    import random
    rng = random.Random(42)
    chunk_entries = [
        (f"big_{i}.txt", rng.randbytes(40_000) + (b"x" * 1_100_000), None)
        for i in range(5)
    ]
    z_big = _make_zip(chunk_entries)
    assert len(z_big) < memory_import.MAX_BODY_BYTES
    with pytest.raises(memory_import.ImportValidationError) as exc:
        memory_import.parse_import(z_big, filename="big.zip")
    assert exc.value.code == "zip_too_large"

    # > 50:1 zip-bomb ratio (1 MB of zeros compresses to ~1 KB -> ~1000:1)
    z_bomb = _make_zip([("bomb.txt", b"0" * (1024 * 1024), None)])
    with pytest.raises(memory_import.ImportValidationError) as exc:
        memory_import.parse_import(z_bomb, filename="bomb.zip")
    assert exc.value.code == "zip_bomb"


# ---------------------------------------------------------------------------
# 2. MyGist Card JSON & Markdown round-trip (HTTP + DB)
# ---------------------------------------------------------------------------


def test_card_json_and_markdown_roundtrip_and_reimport_skips_existing(clean_database, monkeypatch):
    monkeypatch.setattr(embeddings, "get_provider", lambda: None)
    monkeypatch.setattr(search_index._EXECUTOR, "submit", lambda fn, *a, **kw: fn(*a, **kw))

    uid_a, _, auth_a = _register("card-author")
    tok_a = db.current_user_id.set(uid_a)
    try:
        persona_store.save(
            "profile",
            {
                "name": "Liam Author",
                "preferred_name": "Liam",
                "current_role": "Backend Engineer",
                "location": "Manchester",
                "nationality": "SECRET_NATIONALITY",
                "bio": "Builds personal context tooling.",
                "contact": {"emails": [{"address": "secret@example.com", "purpose": "work"}], "links": []},
            },
        )
        persona_store.save(
            "preferences",
            {
                "communication": {"default": {"tone": "Direct", "detail_level": "Concise", "locale": "British English"}},
                "code_style": {"preferred_languages": ["Python"], "frameworks": ["FastAPI"], "tools": ["Postgres"]},
                "likes_dislikes": [
                    {"item": "Dry humour", "stance": "like"},
                    {"item": "Jargon", "stance": "dislike"},
                ],
                "learning_style": {"preferred": ["Worked examples"], "avoid": ["Walls of text"]},
                "response_format": ["Code blocks over three lines"],
            },
        )
        persona_store.save(
            "projects",
            {
                "projects": [{"name": "MyGist", "description": "Context server", "status": "active"}],
                "top_of_mind": [{"idea": "Ship Phase 7"}],
            },
        )
        persona_store.save(
            "circle",
            {"connections": [{"name": "Hidden Friend", "relationship": "friend"}]},
        )
    finally:
        db.current_user_id.reset(tok_a)

    c = _client()
    r_card = c.get("/api/export/card?level=standard", headers=auth_a)
    assert r_card.status_code == 200, r_card.text
    card = r_card.json()
    assert card["schema"] == "mygist-card/v1"
    assert card["level"] == "standard"
    # Exclusions hold on JSON Card
    card_text = json.dumps(card)
    assert "circle" not in card["sections"]
    assert "Hidden Friend" not in card_text
    assert "SECRET_NATIONALITY" not in card_text
    assert "secret@example.com" not in card_text
    # Pack default British English stripped
    assert "locale" not in card["sections"]["preferences"]["communication"]["default"]
    # Bookkeeping stripped
    assert '"id"' not in card_text

    r_md = c.get("/api/export/persona?level=standard", headers=auth_a)
    assert r_md.status_code == 200
    assert "<!-- mygist-card:v1 level=standard exported=" in r_md.json()["text"]

    # Import Card JSON into a clean User B
    uid_b, _, auth_b = _register("card-recipient")
    r_imp = c.post(
        "/api/import/memory",
        json={"text": json.dumps(card), "source": "mygist_card"},
        headers=auth_b,
    )
    assert r_imp.status_code == 200, r_imp.text
    imp_body = r_imp.json()
    assert imp_body["format"] == "card_json"
    batch_id = imp_body["batch_id"]
    # `response_format` in Card triggers imported standing-instruction quarantine; all others clean pending
    assert imp_body["counts"]["quarantined"] == 1
    assert imp_body["counts"]["pending"] >= 8

    # Batch approve approves clean entity items and strictly skips quarantined `response_format`
    r_batch_app = c.post(f"/api/proposals/batches/{batch_id}/approve", headers=auth_b)
    assert r_batch_app.status_code == 200, r_batch_app.text
    app_body = r_batch_app.json()
    assert app_body["skipped_quarantined"] == 1
    assert len(app_body["approved"]) == imp_body["counts"]["pending"]
    assert app_body["failed"] == []

    # Verify User B's exported standard card matches User A's (minus quarantined response_format)
    r_card_b = c.get("/api/export/card?level=standard", headers=auth_b)
    assert r_card_b.status_code == 200
    card_b = r_card_b.json()
    assert card_b["sections"]["profile"] == card["sections"]["profile"]
    assert card_b["sections"]["projects"] == card["sections"]["projects"]
    assert card_b["sections"]["preferences"]["code_style"] == card["sections"]["preferences"]["code_style"]
    assert card_b["sections"]["preferences"]["learning_style"] == card["sections"]["preferences"]["learning_style"]
    assert "response_format" not in card_b["sections"]["preferences"]

    # Verify provenance origin == 'imported'
    r_prov = c.get("/api/provenance/projects", headers=auth_b)
    assert r_prov.status_code == 200
    entries = list(r_prov.json()["entries"].values())
    assert entries and all(e["origin"] == "imported" for e in entries)

    # Re-importing the exact same Card into User B skips existing items & duplicates quarantined
    r_reimp = c.post(
        "/api/import/memory",
        json={"text": json.dumps(card), "source": "mygist_card"},
        headers=auth_b,
    )
    assert r_reimp.status_code == 200
    re_counts = r_reimp.json()["counts"]
    assert re_counts["pending"] == 0
    assert re_counts["quarantined"] == 0
    assert re_counts["skipped_existing"] >= 8

    # Also verify NAME.md Markdown round-trip into a clean User C
    _, _, auth_c = _register("md-recipient")
    r_imp_md = c.post(
        "/api/import/memory",
        json={"text": r_md.json()["text"], "source": "mygist_card", "filename": "LIAM.md"},
        headers=auth_c,
    )
    assert r_imp_md.status_code == 200
    assert r_imp_md.json()["format"] == "mygist_markdown"
    assert r_imp_md.json()["counts"]["pending"] >= 5

    # Full-level Card JSON round-trip (projects, etc.) into clean User D
    r_card_full = c.get("/api/export/card?level=full", headers=auth_a)
    assert r_card_full.status_code == 200
    card_full = r_card_full.json()
    assert card_full["sections"]["projects"]["projects"][0]["name"] == "MyGist"
    _, _, auth_d = _register("full-card-recipient")
    r_imp_full = c.post(
        "/api/import/memory",
        json={"text": json.dumps(card_full), "source": "mygist_card"},
        headers=auth_d,
    )
    assert r_imp_full.status_code == 200
    r_app_full = c.post(
        f"/api/proposals/batches/{r_imp_full.json()['batch_id']}/approve",
        headers=auth_d,
    )
    assert r_app_full.status_code == 200
    assert r_app_full.json()["failed"] == []
    r_card_d = c.get("/api/export/card?level=full", headers=auth_d)
    assert r_card_d.status_code == 200
    assert r_card_d.json()["sections"]["projects"] == card_full["sections"]["projects"]


def test_export_card_refuses_secrets_with_422(clean_database):
    uid, _, auth = _register("card-secret")
    tok = db.current_user_id.set(uid)
    try:
        secret_val = "ghp_" + "1234567890abcdefghijklmnopQRSTUV"
        persona_store.save("profile", {"name": "Liam", "bio": f"key {secret_val}"})
    finally:
        db.current_user_id.reset(tok)

    r = _client().get("/api/export/card?level=minimal", headers=auth)
    assert r.status_code == 422
    assert r.json()["error"] == "credential_like_text"
    assert "ghp_" not in r.text


# ---------------------------------------------------------------------------
# 3. 100-proposal cap, truncated count, tombstones, and _evict exemption
# ---------------------------------------------------------------------------


def test_import_enforces_100_proposal_cap_and_reports_truncated(clean_database):
    uid, _, auth = _register("cap-user")
    lines = "\n".join(f"- Fact number {i:03d} about my workflow" for i in range(125))
    c = _client()
    r = c.post(
        "/api/import/memory",
        json={"text": lines, "source": "chatgpt"},
        headers=auth,
    )
    assert r.status_code == 200, r.text
    counts = r.json()["counts"]
    assert counts["pending"] == 100
    assert counts["truncated"] == 25

    # All 100 batched notes must survive (exempt from NOTE_WINDOW=50 eviction)
    r_list = c.get("/api/proposals?kind=note", headers=auth)
    assert r_list.status_code == 200
    assert len(r_list.json()["proposals"]) == 100

    # Re-importing same first 5 bullets hits duplicate_pending / previously_rejected tombstones
    first_id = r_list.json()["proposals"][0]["id"]
    first_note = r_list.json()["proposals"][0]["note"]
    second_note = r_list.json()["proposals"][1]["note"]
    assert c.post(f"/api/proposals/{first_id}/reject", headers=auth).status_code == 200

    r_re = c.post(
        "/api/import/memory",
        json={"text": f"- {first_note}\n- {second_note}", "source": "chatgpt"},
        headers=auth,
    )
    assert r_re.status_code == 200
    assert r_re.json()["counts"]["previously_rejected"] == 1
    assert r_re.json()["counts"]["duplicate_pending"] == 1
    assert r_re.json()["counts"]["pending"] == 0


# ---------------------------------------------------------------------------
# 4. No-transcript-store invariant & Zip upload API
# ---------------------------------------------------------------------------


def test_no_transcript_store_invariant_and_conversations_json_refusal(clean_database):
    uid, _, auth = _register("transcript-guard")
    c = _client()

    # Uploading zip with conversations.json -> 400 transcript_archive_not_supported
    z_transcript = _make_zip([("conversations.json", b'[{"title":"chat","mapping":{}}]', None)])
    r_zip = c.post(
        "/api/import/memory",
        files={"file": ("export.zip", z_transcript, "application/zip")},
        data={"source": "chatgpt"},
        headers=auth,
    )
    assert r_zip.status_code == 400
    assert r_zip.json()["error"] == "transcript_archive_not_supported"

    # Successful paste with sentinel phrases outside extracted bullets
    preamble_sentinel = "PREAMBLE_SENTINEL_998877"
    closing_sentinel = "CLOSING_SENTINEL_665544"
    paste = (
        f"Sure! Here is everything I remember ({preamble_sentinel}):\n"
        "## Preferences\n"
        "- Prefer TypeScript for frontend apps.\n"
        f"Let me know if you want changes ({closing_sentinel})."
    )
    r_ok = c.post(
        "/api/import/memory",
        json={"text": paste, "source": "claude"},
        headers=auth,
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["counts"]["pending"] == 1

    # Assert neither sentinel exists in any Postgres table
    with db.get_pool().connection() as conn:
        for table in (
            "persona_data",
            "persona_proposals",
            "persona_history",
            "persona_provenance",
            "persona_search",
            "integrity_audit_log",
        ):
            rows = conn.execute(f"select * from {table}").fetchall()
            blob = json.dumps(rows, default=str)
            assert preamble_sentinel not in blob, f"leaked into {table}"
            assert closing_sentinel not in blob, f"leaked into {table}"


def test_zip_upload_merges_md_txt_and_card_json(clean_database):
    _, _, auth = _register("zip-merge")
    card = {
        "schema": "mygist-card/v1",
        "level": "minimal",
        "sections": {"profile": {"preferred_name": "Ada"}},
    }
    z_bytes = _make_zip([
        ("notes.md", b"## Projects\n- Building a compiler.\n", None),
        ("extra.txt", b"Drinks black coffee.\n", None),
        ("card.json", json.dumps(card).encode("utf-8"), None),
        ("__MACOSX/._notes.md", b"garbage", None),
    ])
    r = _client().post(
        "/api/import/memory",
        files={"file": ("memories.zip", z_bytes, "application/zip")},
        data={"source": "claude"},
        headers=auth,
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["format"] == "zip"
    assert body["counts"]["pending"] == 3


# ---------------------------------------------------------------------------
# 5. Quarantine integration, batch endpoints, zero-egress, & tenant isolation
# ---------------------------------------------------------------------------


def test_quarantine_integration_card_invisibility_and_batch_safety(clean_database):
    _, _, auth = _register("quarantine-import")
    c = _client()

    secret_val = "sk_" + "live_" + "1234567890abcdefghijklmnop"
    card = {
        "schema": "mygist-card/v1",
        "level": "standard",
        "sections": {
            "profile": {"preferred_name": "Sam"},
            "preferences": {
                "likes_dislikes": [{"item": "Clean APIs", "stance": "like"}],
                "response_format": ["Always return JSON"],
            },
            "projects": {
                "projects": [
                    {
                        "name": "LeakyProj",
                        "description": f"Uses key {secret_val}",
                        "status": "active",
                    }
                ]
            },
        },
    }
    r_imp = c.post(
        "/api/import/memory",
        json={"text": json.dumps(card), "source": "mygist_card"},
        headers=auth,
    )
    assert r_imp.status_code == 200, r_imp.text
    body = r_imp.json()
    batch_id = body["batch_id"]
    assert body["counts"]["pending"] == 2  # basic_info + like
    assert body["counts"]["quarantined"] == 2  # response_format + LeakyProj

    # Quarantined rows never appear in GET /api/export/card or default GET /api/proposals
    r_card = c.get("/api/export/card?level=full", headers=auth)
    assert r_card.status_code == 200
    assert "LeakyProj" not in json.dumps(r_card.json())
    assert "Always return JSON" not in json.dumps(r_card.json())

    r_pending = c.get(f"/api/proposals?kind=entity&batch_id={batch_id}", headers=auth)
    assert len(r_pending.json()["proposals"]) == 2
    r_quar = c.get(f"/api/proposals?status=quarantined&batch_id={batch_id}", headers=auth)
    assert len(r_quar.json()["proposals"]) == 2
    # Secret must never be echoed in integrity_flags or audit log
    assert secret_val not in json.dumps([p["integrity_flags"] for p in r_quar.json()["proposals"]])

    r_audit = c.get("/api/integrity/audit", headers=auth)
    assert r_audit.status_code == 200
    events = r_audit.json()["events"]
    assert any(e["event_type"] == "import_completed" and e["target_id"] == batch_id for e in events)
    assert secret_val not in json.dumps(events)

    # Batch list reports open counts
    r_batches = c.get("/api/proposals/batches", headers=auth)
    assert r_batches.status_code == 200
    b_row = next(b for b in r_batches.json()["batches"] if b["batch_id"] == batch_id)
    assert b_row["pending_entity"] == 2
    assert b_row["quarantined"] == 2

    # Batch approve approves clean items and skips quarantined
    r_app = c.post(f"/api/proposals/batches/{batch_id}/approve", headers=auth)
    assert r_app.status_code == 200
    assert len(r_app.json()["approved"]) == 2
    assert r_app.json()["skipped_quarantined"] == 2

    # Quarantined rows remain quarantined until explicitly rejected or released
    r_quar_after = c.get(f"/api/proposals?status=quarantined&batch_id={batch_id}", headers=auth)
    assert len(r_quar_after.json()["proposals"]) == 2

    # Batch reject with include_quarantined=True clears them
    r_rej = c.post(
        f"/api/proposals/batches/{batch_id}/reject",
        json={"include_quarantined": True},
        headers=auth,
    )
    assert r_rej.status_code == 200
    assert r_rej.json()["rejected"] == 2


def test_zero_egress_default_and_opt_in_auto_classify(clean_database, monkeypatch):
    monkeypatch.delenv("TYPESAFE_API_KEY", raising=False)
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)

    async def fail_http(*args, **kwargs):
        raise AssertionError("No outbound HTTP call allowed when auto_classify=False")

    monkeypatch.setattr(httpx.AsyncClient, "post", fail_http)

    _, _, auth = _register("zero-egress")
    c = _client()
    r = c.post(
        "/api/import/memory",
        json={"text": "## Goals\n- Run a marathon in autumn.", "source": "gemini"},
        headers=auth,
    )
    assert r.status_code == 200
    assert r.json()["counts"]["pending"] == 1

    # Now opt-in with TYPESAFE_API_KEY set and mocked routing/filling
    monkeypatch.setenv("TYPESAFE_API_KEY", "test-typesafe-key")
    import routing
    import filling

    async def fake_suggest(obs, packs, client=None):
        return {
            "enabled": True,
            "suggestions": [{"section": "goals", "entity": "goal", "probability": 0.96}],
            "confident": True,
        }

    async def fake_fill(obs, target, client=None):
        return {
            "enabled": True,
            "values": {"title": "Run a marathon in autumn"},
            "confidence": {"title": 0.95},
        }

    monkeypatch.setattr(routing, "suggest", fake_suggest)
    monkeypatch.setattr(filling, "fill", fake_fill)

    r_cls = c.post(
        "/api/import/memory",
        json={
            "text": "## Goals\n- Run a marathon in autumn.",
            "source": "gemini",
            "auto_classify": True,
        },
        headers=auth,
    )
    assert r_cls.status_code == 200
    r_ent = c.get(f"/api/proposals?kind=entity&batch_id={r_cls.json()['batch_id']}", headers=auth)
    assert len(r_ent.json()["proposals"]) == 1
    assert r_ent.json()["proposals"][0]["entity"] == "goal"


def test_tenant_isolation_and_scope_enforcement_for_import_and_batches(clean_database):
    uid_a, _, auth_a = _register("tenant-a")
    uid_b, _, auth_b = _register("tenant-b")
    c = _client()

    r_imp = c.post(
        "/api/import/memory",
        json={"text": "## Goals\n- Learn Go.", "source": "claude"},
        headers=auth_a,
    )
    assert r_imp.status_code == 200
    batch_a = r_imp.json()["batch_id"]

    # Tenant B cannot see or mutate Tenant A's batch
    assert c.get("/api/proposals/batches", headers=auth_b).json()["batches"] == []
    r_b_app = c.post(f"/api/proposals/batches/{batch_a}/approve", headers=auth_b)
    assert r_b_app.status_code == 200
    assert r_b_app.json()["approved"] == []
    r_b_rej = c.post(f"/api/proposals/batches/{batch_a}/reject", headers=auth_b)
    assert r_b_rej.status_code == 200
    assert r_b_rej.json()["rejected"] == 0

    # Read-only token can call GET /api/export/card & /api/import/prompt,
    # but is refused 403 on POST /api/import/memory and batch mutations.
    _, read_tok = db.create_token(uid_a, "read-only", token_scopes=[scopes.READ])
    read_hdr = {"Authorization": f"Bearer {read_tok}"}
    assert c.get("/api/export/card", headers=read_hdr).status_code == 200
    assert c.get("/api/import/prompt", headers=read_hdr).status_code == 200
    assert c.post("/api/import/memory", json={"text": "- test"}, headers=read_hdr).status_code == 403
    assert c.post(f"/api/proposals/batches/{batch_a}/approve", headers=read_hdr).status_code == 403
