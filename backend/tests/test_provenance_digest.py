"""MYGIST-32: truthful provenance summary on GET /api/health-digest.

Covers mutually exclusive buckets summing to total_entities, historical
approved/promoted fallback via persona_proposals, excluded proposal states,
curator isolation, and disabled sections.
"""
from datetime import date
from fastapi.testclient import TestClient

import curator
import db
import main
import persona_store
import proposal_resolution
import proposals_store as ps
import server
import settings_store


def _digest():
    return curator.health_digest(db.current_user_id.get())


def _prov():
    return _digest()["provenance"]


def _assert_partition(p):
    assert (
        p["user_authored"]
        + p["assistant_approved"]
        + p["imported"]
        + p["curator_approved"]
        + p["agent_direct"]
        == p["total_entities"]
    )
    assert p["human_verified_entities"] == p["total_entities"] - p["agent_direct"]
    assert p["unverified_direct_writes"] == p["agent_direct"]


def _editor_add(entity, data):
    token = db.current_client.set("")
    try:
        result = server.execute_modify("add", entity, data)
    finally:
        db.current_client.reset(token)
    assert result.startswith("✅"), result


def _assistant_direct_add(entity, data):
    token = db.current_client.set("Claude Desktop 1.0")
    try:
        result = server.execute_modify("add", entity, data)
    finally:
        db.current_client.reset(token)
    assert result.startswith("✅"), result


def _approve_entity_proposal(action, entity, identifier, data, *, origin="agent_proposed"):
    pid = ps.create(
        "entity",
        client="Cursor",
        rationale="r",
        evidence="e",
        action=action,
        entity=entity,
        identifier=identifier,
        data=data,
        origin=origin,
    )["id"]
    proposal_resolution.approve_entity_proposal(
        ps.get(pid), audit_source="review_ui"
    )
    return pid


def _promote_note(note, entity, data):
    pid = ps.create(
        "note",
        client="Claude",
        rationale="r",
        evidence="e",
        note=note,
        origin="agent_proposed",
        section_hint=server._section_for_entity(entity),
    )["id"]
    proposal = ps.get(pid)
    result = proposal_resolution.as_review(
        proposal, server.execute_modify, "add", entity, data
    )
    assert result.startswith("✅"), result
    eid = proposal_resolution.written_entity_id()
    assert ps.resolve(pid, "promoted", promoted_to=eid)
    return pid, eid


def test_mixed_origins_produce_mutually_exclusive_buckets(clean_database, as_user):
    uid = db.current_user_id.get()

    _editor_add("project", {"name": "EditorLedger", "description": "Typed by me"})
    pid = _approve_entity_proposal(
        "add", "domain", "Datadog", {"name": "Datadog", "level": "advanced"}
    )
    assert ps.get(pid)["status"] == "approved"
    _, promoted_eid = _promote_note(
        "Wants recommendations first", "mental_tab", {"title": "Wants rec first"}
    )
    assert promoted_eid.startswith("tab_")
    _approve_entity_proposal(
        "add",
        "domain",
        "ImportedDomain",
        {"name": "ImportedDomain", "level": "beginner"},
        origin="imported",
    )
    _assistant_direct_add(
        "project", {"name": "DirectProject", "description": "Written by assistant"}
    )

    p = _prov()
    assert p["total_entities"] == 5
    assert p["user_authored"] == 1
    assert p["assistant_approved"] == 2  # approved entity + promoted note
    assert p["imported"] == 1
    assert p["curator_approved"] == 0
    assert p["agent_direct"] == 1
    assert p["assistant_approvals_total"] == 2
    assert p["human_verified_entities"] == 4
    assert p["unverified_direct_writes"] == 1
    _assert_partition(p)

    # The same summary is exposed on GET /api/health-digest.
    client = TestClient(main.app)
    _, token = db.create_token(uid, "prov-digest")
    body = client.get(
        "/api/health-digest", headers={"Authorization": f"Bearer {token}"}
    ).json()
    assert body["provenance"] == p


def test_historical_backfill_missing_or_kept_only_provenance_counts_once(
    clean_database, as_user
):
    uid = db.current_user_id.get()
    _editor_add("project", {"name": "NoProv", "description": "Legacy missing"})
    _editor_add("project", {"name": "KeptOnly", "description": "Legacy kept only"})
    projects = {p["name"]: p["id"] for p in persona_store.load("projects")["projects"]}
    missing_id = projects["NoProv"]
    kept_id = projects["KeptOnly"]

    # Entity A: no persona_provenance row at all.
    with db.get_pool().connection() as conn:
        conn.execute(
            "delete from persona_provenance where user_id = %s and entity_id = %s",
            (uid, missing_id),
        )
        conn.execute(
            "delete from persona_provenance where user_id = %s and entity_id = %s",
            (uid, kept_id),
        )
        conn.execute(
            "insert into persona_provenance (user_id, entity_id, kept_at)"
            " values (%s, %s, now())",
            (uid, kept_id),
        )

    for i, eid in enumerate((missing_id, kept_id)):
        pid = ps.create(
            "note",
            client="Cursor",
            rationale="legacy approval",
            evidence="e",
            note=f"Historical approval {i}",
            origin="agent_proposed",
        )["id"]
        with db.get_pool().connection() as conn:
            conn.execute(
                "update persona_proposals"
                " set status = 'promoted', resolved_at = now(), promoted_to = %s"
                " where id = %s",
                (eid, pid),
            )

    p = _prov()
    assert p["total_entities"] == 2
    assert p["assistant_approved"] == 2
    assert p["user_authored"] == 0
    assert p["assistant_approvals_total"] == 2
    assert p["unverified_direct_writes"] == 0
    _assert_partition(p)


def test_rejected_pending_quarantined_evicted_and_deleted_are_never_counted(
    clean_database, as_user
):
    uid = db.current_user_id.get()
    _editor_add("project", {"name": "Live", "description": "Stays"})
    live_id = persona_store.load("projects")["projects"][0]["id"]
    _editor_add("project", {"name": "Gone", "description": "Removed"})
    server.execute_modify("remove", "project", {"name": "Gone"})

    # Every non-approved/promoted status, even if promoted_to points at a live id.
    for status in ("pending", "quarantined", "rejected", "evicted"):
        pid = ps.create(
            "note",
            client="Cursor",
            rationale="r",
            evidence="e",
            note=f"Proposal {status}",
            origin="agent_proposed",
        )["id"]
        if status == "quarantined":
            # ps.create requires quarantined status; create then force state.
            with db.get_pool().connection() as conn:
                conn.execute(
                    "update persona_proposals set status = 'quarantined',"
                    " promoted_to = %s where id = %s",
                    (live_id, pid),
                )
        else:
            with db.get_pool().connection() as conn:
                conn.execute(
                    "update persona_proposals set status = %s, promoted_to = %s"
                    " where id = %s",
                    (status, live_id, pid),
                )

    p = _prov()
    assert p["total_entities"] == 1
    assert p["user_authored"] == 1
    assert p["assistant_approved"] == 0
    assert p["assistant_approvals_total"] == 0
    assert p["human_verified_entities"] == 1
    _assert_partition(p)


def test_multiple_approved_updates_do_not_double_count_entities(
    clean_database, as_user
):
    _editor_add("project", {"name": "UserBase", "description": "Mine"})
    _approve_entity_proposal(
        "add", "domain", "AssistantBase", {"name": "AssistantBase", "level": "beginner"}
    )
    for level in ("advanced", "expert"):
        _approve_entity_proposal(
            "update",
            "domain",
            "AssistantBase",
            {"name": "AssistantBase", "level": level},
        )
    for desc in ("Assistant tweak one", "Assistant tweak two"):
        _approve_entity_proposal(
            "update",
            "project",
            "UserBase",
            {"name": "UserBase", "description": desc},
        )

    p = _prov()
    assert p["total_entities"] == 2
    assert p["assistant_approved"] == 1
    assert p["user_authored"] == 1
    # 1 add + 2 domain updates + 2 project updates, all approved assistant proposals.
    assert p["assistant_approvals_total"] == 5
    assert p["assistant_edited_user_entities"] == 1
    _assert_partition(p)


def test_curator_actions_never_inflate_assistant_approved(clean_database, as_user):
    _editor_add("project", {"name": "EditorEntry", "description": "Long text"})
    _approve_entity_proposal(
        "update",
        "project",
        "EditorEntry",
        {"name": "EditorEntry", "description": "Trimmed by curator"},
        origin="curator",
    )
    _approve_entity_proposal(
        "add",
        "domain",
        "CuratorMade",
        {"name": "CuratorMade", "level": "learning"},
        origin="curator",
    )
    ps.create(
        "note",
        client="curator",
        rationale="Curator (gone_quiet): ...",
        evidence="e",
        note="Curator finding note",
        origin="curator",
        section_hint="projects",
    )

    p = _prov()
    assert p["total_entities"] == 2
    assert p["assistant_approved"] == 0
    assert p["user_authored"] == 1
    assert p["curator_approved"] == 1
    assert p["assistant_approvals_total"] == 0
    assert p["assistant_edited_user_entities"] == 0
    _assert_partition(p)


def test_disabled_sections_excluded_from_totals(clean_database, as_user):
    _editor_add("project", {"name": "Visible", "description": "Shown"})
    _editor_add(
        "goal",
        {
            "title": "Hidden goal",
            "status": "active",
            "target_date": date.today().isoformat(),
        },
    )
    _approve_entity_proposal(
        "add",
        "domain",
        "AssistantVisible",
        {"name": "AssistantVisible", "level": "advanced"},
    )

    settings_store.set_disabled_sections(["goals"])
    p = _prov()
    assert p["total_entities"] == 2
    assert p["user_authored"] == 1
    assert p["assistant_approved"] == 1
    _assert_partition(p)

    settings_store.set_disabled_sections([])
    p2 = _prov()
    assert p2["total_entities"] == 3
    assert p2["user_authored"] == 2
    _assert_partition(p2)
