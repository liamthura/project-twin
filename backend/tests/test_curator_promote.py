"""MYGIST-33: Curator finding metadata, deterministic preview, and promotion."""
import json
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

import curator
import curator_promote
import db
import main
import persona_store
import proposals_store as ps
import server
from tests.test_scope_enforcement import _session_token, jwt_configured  # noqa: F401


def _client_auth(username="curator-promote"):
    c = TestClient(main.app)
    r = c.post("/api/auth/register", json={"username": username})
    assert r.status_code == 200, r.text
    body = r.json()
    db.current_user_id.set(body["user_id"])
    return c, body["user_id"], {"Authorization": f"Bearer {body['token']}"}, body["token"]


def _as(uid, fn):
    token = db.current_user_id.set(uid)
    try:
        return fn()
    finally:
        db.current_user_id.reset(token)


def _seed_learning_entry(uid, *, details=None, eid="learn_a1b2c3d4", topic="Homelab server selection"):
    if details is None:
        details = _long_homelab_details()
    _as(
        uid,
        lambda: persona_store.save(
            "learning_log",
            {
                "entries": [
                    {
                        "id": eid,
                        "topic": topic,
                        "details": details,
                        "source": "manual",
                        "tags": ["homelab"],
                        "timestamp": "2026-04-12T10:00:00",
                    }
                ]
            },
        ),
    )
    return eid, details


def _long_homelab_details() -> str:
    opening = (
        "Homelab server selection — buying compute in the 2026 DRAM shortage. "
        "We compared refurbished enterprise nodes against consumer mini PCs, "
        "weighed ECC RDIMM pricing, power draw, noise, and motherboard firmware "
        "support, and noted which vendors could actually ship before the next "
        "price increase. "
    )
    filler = (
        "This paragraph records the reasoning and the trade-offs we discussed "
        "for memory channels, storage redundancy, and idle power consumption. "
    )
    decisions = (
        "Decision: Chose refurbished enterprise nodes over consumer mini PCs "
        "for ECC memory and out-of-band management.\n"
        "Picked DDR5 ECC RDIMMs over DDR4 because the chosen board only "
        "accepts DDR5.\n"
    )
    followups = (
        "TODO: Benchmark power draw with a wall meter before ordering the "
        "second node.\n"
        "Next: Confirm the motherboard BIOS level supports the planned CPU "
        "stepping.\n"
    )
    text = opening + decisions + followups
    while len(text) < 3192:
        text += filler
    return text[:3192]


def _seed_curator_note(uid, meta, *, note="Curator finding", evidence="evidence", rationale="Curator finding", status="pending", integrity_flags=None, data=None, batch_id=None):
    def create():
        return ps.create(
            "note",
            client="curator",
            origin="curator",
            note=note,
            section_hint=meta.get("section") if meta else None,
            rationale=rationale,
            evidence=evidence,
            data=data if data is not None else meta,
            status=status,
            trust_level="quarantined" if status == "quarantined" else "untrusted",
            integrity_flags=integrity_flags,
            batch_id=batch_id,
        )

    return _as(uid, create)["id"]


def _legacy_homelab_proposal(uid, eid, details):
    evidence = (
        f'"Homelab server selection — buying compute in the 2026 DRAM shortage" '
        f'({eid}) field "details" is {len(details)} chars (limit 2000)'
    )
    note = (
        f'"Homelab server selection — buying compute in the 2026 DRAM shortage" '
        f'({eid}) has an overlong "details" field ({len(details):,} chars). '
        "Trim or split it to keep context lean?"
    )
    return _seed_curator_note(
        uid,
        None,
        note=note,
        evidence=evidence,
        rationale="Curator (field_hygiene): mechanical consistency finding in your persona.",
        data=None,
    )


def _pending_notes():
    return ps.list_pending("note", mark_seen=False)


# ---------------------------------------------------------------------------
# Task 1.3: structured metadata + legacy parser + deterministic condenser
# ---------------------------------------------------------------------------


def test_run_for_user_stores_structured_meta_for_every_finding_type(clean_database):
    c, uid, auth, _tok = _client_auth("meta-run")

    def seed():
        server.execute_modify(
            "add",
            "goal",
            {
                "title": "Overdue goal",
                "status": "active",
                "target_date": (date.today() - timedelta(days=3)).isoformat(),
            },
        )
        server.execute_modify("add", "project", {"name": "Quiet project", "description": "Old"})
        server.execute_modify("add", "project", {"name": "Duplicate", "description": "One"})
        server.execute_modify("add", "project", {"name": "duplicate!", "description": "Two"})
        server.execute_modify("add", "project", {"name": "Holder", "description": "Has link"})
        server.execute_modify("add", "project", {"name": "   ", "description": "Blank title"})
        server.execute_modify(
            "add",
            "learning_entry",
            {"topic": "Long entry", "details": "A long note. " * 300},
        )
        projects = persona_store.load("projects")
        holder = next(p for p in projects["projects"] if p["name"] == "Holder")
        holder["related"] = ["domain_deadbeef"]
        persona_store.save("projects", projects)
        quiet = next(p for p in projects["projects"] if p["name"] == "Quiet project")
        with db.get_pool().connection() as conn:
            conn.execute(
                "update persona_search set updated_at = now() - interval '200 days'"
                " where user_id = %s and entity_id = %s",
                (uid, quiet["id"]),
            )

    _as(uid, seed)
    result = _as(uid, lambda: curator.run_for_user(uid, cap=25))
    assert result["filed"] >= 6

    notes = _as(uid, _pending_notes)
    by_key = {}
    for note in notes:
        data = note.get("data")
        assert isinstance(data, dict), note
        by_key[(data["curator_check"], data.get("subkind"))] = data

    assert ("passed_target_dates", None) in by_key
    assert by_key[("passed_target_dates", None)]["list_key"] == "goals"
    assert ("gone_quiet", None) in by_key
    assert by_key[("gone_quiet", None)]["list_key"] == "projects"
    assert ("duplicates", "exact") in by_key
    assert len(by_key[("duplicates", "exact")]["entity_ids"]) == 2
    assert ("dangling_links", None) in by_key
    assert by_key[("dangling_links", None)]["target_link_id"] == "domain_deadbeef"
    assert ("field_hygiene", "blank_title") in by_key
    assert by_key[("field_hygiene", "blank_title")]["field_name"] == "name"
    assert ("field_hygiene", "overlong_field") in by_key
    overlong = by_key[("field_hygiene", "overlong_field")]
    assert overlong["section"] == "learning_log"
    assert overlong["list_key"] == "entries"
    assert overlong["field_name"] == "details"


def test_legacy_parser_handles_homelab_overlong_details_without_data(clean_database):
    c, uid, auth, _tok = _client_auth("legacy-homelab")
    eid, details = _seed_learning_entry(uid)
    assert len(details) == 3192
    pid = _legacy_homelab_proposal(uid, eid, details)
    proposal = _as(uid, lambda: ps.get(pid))
    assert proposal["data"] is None

    meta = curator_promote.extract_finding_meta(proposal)
    assert meta["curator_check"] == "field_hygiene"
    assert meta["subkind"] == "overlong_field"
    assert meta["section"] == "learning_log"
    assert meta["list_key"] == "entries"
    assert meta["entity_ids"] == [eid]
    assert meta["field_name"] == "details"

    preview = c.get(f"/api/proposals/{pid}/curator-preview", headers=auth)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["promote_mode"] == "edit_entity"
    assert body["stale_finding"] is False
    assert body["target"]["entity_id"] == eid
    assert body["target"]["section"] == "learning_log"
    assert body["target"]["section_title"] == "Learning log"
    assert body["diff"][0]["field"] == "details"
    assert body["diff"][0]["before_chars"] == 3192
    assert body["diff"][0]["after_chars"] <= 1800
    assert body["diff"][0]["recommended_max_chars"] == 2000
    suggested = body["suggested_values"]
    assert len(suggested["details"]) <= 1800
    assert "Chose refurbished enterprise nodes" in suggested["key_decisions"][0]
    assert any("Benchmark power draw" in item for item in suggested["followup_items"])
    assert "Curator" not in suggested["details"]
    # Ends at a clean sentence or word boundary, never mid-word.
    tail = suggested["details"][-1]
    assert tail in ".!?\"')]" or suggested["details"][-1].isalnum()
    assert not suggested["details"].endswith("  ")


def test_condenser_is_bounded_and_preserves_clean_boundaries():
    text = " ".join(f"Sentence number {i} explains a distinct decision factor." for i in range(120))
    condensed = curator_promote.condense_text(text, 1800)
    assert len(condensed) <= 1800
    assert condensed.endswith(".")
    assert "Sentence number 0" in condensed
    # Deterministic: same input produces identical output.
    assert curator_promote.condense_text(text, 1800) == condensed


# ---------------------------------------------------------------------------
# Task 1.4: preview & apply for every finding type
# ---------------------------------------------------------------------------


def test_overlong_preview_and_apply_preserves_id_untouched_fields_and_history(clean_database):
    c, uid, auth, _tok = _client_auth("promote-overlong")
    eid, details = _seed_learning_entry(uid)
    pid = _legacy_homelab_proposal(uid, eid, details)

    preview = c.get(f"/api/proposals/{pid}/curator-preview", headers=auth).json()
    suggested = preview["suggested_values"]
    # Mode-less curator promote is refused (never a junk add).
    r_legacy = c.post(
        f"/api/proposals/{pid}/promote",
        headers=auth,
        json={"entity": "learning_entry", "data": {"topic": "X", "details": "Y"}},
    )
    assert r_legacy.status_code == 400
    assert "curator" in r_legacy.json()["detail"].lower()

    # Unknown / bookkeeping fields are rejected.
    r_bad_key = c.post(
        f"/api/proposals/{pid}/promote",
        headers=auth,
        json={"mode": "edit_entity", "data": {"details": "short", "id": "hacked"}},
    )
    assert r_bad_key.status_code == 400

    r = c.post(
        f"/api/proposals/{pid}/promote",
        headers=auth,
        json={"mode": "edit_entity", "data": suggested},
    )
    assert r.status_code == 200, r.text
    result = r.json()
    assert result["status"] == "promoted"
    assert result["mode"] == "edit_entity"
    assert result["entity_id"] == eid
    assert result["section"] == "learning_log"

    entries = persona_store.load("learning_log")["entries"]
    # Never creates a duplicate entry.
    assert len(entries) == 1
    entry = entries[0]
    assert entry["id"] == eid
    assert entry["topic"] == "Homelab server selection"
    assert entry["source"] == "manual"
    assert entry["tags"] == ["homelab"]
    assert entry["timestamp"] == "2026-04-12T10:00:00"
    assert len(entry["details"]) <= 1800
    assert entry["key_decisions"][0].startswith("Chose ")
    assert len(entry["key_decisions"]) <= 5
    assert len(entry["followup_items"]) <= 5

    proposal = ps.get(pid)
    assert proposal["status"] == "promoted"
    assert proposal["promoted_to"] == eid
    with db.get_pool().connection() as conn:
        revs = conn.execute(
            "select op, via, origin, proposal_id, before_data, after_data"
            " from persona_entity_revisions"
            " where user_id = %s and entity_id = %s order by id desc",
            (uid, eid),
        ).fetchall()
    assert revs[0]["op"] == "update"
    assert revs[0]["via"] == "review"
    assert revs[0]["origin"] == "curator"
    assert str(revs[0]["proposal_id"]) == pid
    before_data = revs[0]["before_data"]
    after_data = revs[0]["after_data"]
    if isinstance(before_data, str):
        before_data = json.loads(before_data)
    if isinstance(after_data, str):
        after_data = json.loads(after_data)
    assert len(before_data["details"]) == 3192
    assert len(after_data["details"]) <= 1800

    # Tombstoned: a second promote fails cleanly with 404.
    r_again = c.post(
        f"/api/proposals/{pid}/promote",
        headers=auth,
        json={"mode": "edit_entity", "data": suggested},
    )
    assert r_again.status_code == 404


def test_curator_preview_rejects_non_curator_and_unknown(clean_database):
    c, uid, auth, _tok = _client_auth("preview-guards")

    def seed():
        return ps.create(
            "note", client="Cursor", rationale="r", evidence="e", note="Plain note"
        )["id"]

    pid = _as(uid, seed)
    assert c.get(f"/api/proposals/{pid}/curator-preview", headers=auth).status_code == 400
    assert c.get(
        "/api/proposals/00000000-0000-0000-0000-000000000000/curator-preview",
        headers=auth,
    ).status_code == 404


def test_blank_title_preview_edit_and_remove(clean_database):
    c, uid, auth, _tok = _client_auth("blank-title")

    def seed():
        persona_store.save(
            "projects",
            {
                "projects": [
                    {
                        "id": "project_blank0001",
                        "name": "   ",
                        "description": "## Build a **garden** shed\nwith reclaimed timber",
                    },
                    {
                        "id": "project_blank0002",
                        "name": "",
                        "description": "Empty shell to remove",
                    },
                ],
                "top_of_mind": [],
            },
        )
        return curator.run_for_user(uid, cap=25)

    res = _as(uid, seed)
    assert res["filed"] == 2
    notes = _as(uid, _pending_notes)
    by_id = {}
    for n in notes:
        by_id[n["data"]["entity_ids"][0]] = n
    pid_edit = by_id["project_blank0001"]["id"]
    pid_remove = by_id["project_blank0002"]["id"]

    preview = c.get(f"/api/proposals/{pid_edit}/curator-preview", headers=auth).json()
    assert preview["promote_mode"] == "edit_entity"
    assert preview["can_remove"] is True
    suggested_title = preview["suggested_values"]["name"]
    assert suggested_title == "Build a garden shed with reclaimed timber"
    assert len(suggested_title) <= 120

    r = c.post(
        f"/api/proposals/{pid_edit}/promote",
        headers=auth,
        json={"mode": "edit_entity", "data": {"name": suggested_title}},
    )
    assert r.status_code == 200, r.text
    projects = persona_store.load("projects")["projects"]
    edited = next(p for p in projects if p["id"] == "project_blank0001")
    assert edited["name"] == suggested_title
    assert edited["description"] == "## Build a **garden** shed\nwith reclaimed timber"

    preview_remove = c.get(f"/api/proposals/{pid_remove}/curator-preview", headers=auth).json()
    assert preview_remove["can_remove"] is True
    r2 = c.post(
        f"/api/proposals/{pid_remove}/promote",
        headers=auth,
        json={"mode": "remove_entity"},
    )
    assert r2.status_code == 200, r2.text
    remaining_ids = [p["id"] for p in persona_store.load("projects")["projects"]]
    assert "project_blank0002" not in remaining_ids
    assert "project_blank0001" in remaining_ids


def test_passed_target_dates_preview_stale_and_apply(clean_database):
    c, uid, auth, _tok = _client_auth("passed-dates")

    def seed():
        server.execute_modify(
            "add",
            "goal",
            {
                "title": "Overdue goal",
                "status": "active",
                "target_date": (date.today() - timedelta(days=10)).isoformat(),
            },
        )
        server.execute_modify(
            "add",
            "goal",
            {
                "title": "Second overdue",
                "status": "active",
                "target_date": (date.today() - timedelta(days=5)).isoformat(),
            },
        )
        return curator.run_for_user(uid, cap=25)

    _as(uid, seed)
    notes = _as(uid, _pending_notes)
    by_goal = {n["data"]["entity_ids"][0]: n for n in notes}
    goals = {g["title"]: g["id"] for g in persona_store.load("goals")["goals"]}
    first_pid = by_goal[goals["Overdue goal"]]["id"]
    second_pid = by_goal[goals["Second overdue"]]["id"]

    preview = c.get(f"/api/proposals/{first_pid}/curator-preview", headers=auth).json()
    assert preview["promote_mode"] == "edit_entity"
    assert preview["suggested_values"]["status"] == "achieved"
    status_field = next(f for f in preview["fields"] if f["key"] == "status")
    assert "achieved" in status_field["values"]
    assert "dropped" in status_field["values"]

    # Invalid status rejected.
    r_bad = c.post(
        f"/api/proposals/{first_pid}/promote",
        headers=auth,
        json={"mode": "edit_entity", "data": {"status": "abandoned"}},
    )
    assert r_bad.status_code == 400

    new_date = (date.today() + timedelta(days=30)).isoformat()
    r = c.post(
        f"/api/proposals/{first_pid}/promote",
        headers=auth,
        json={"mode": "edit_entity", "data": {"status": "achieved", "target_date": new_date}},
    )
    assert r.status_code == 200, r.text
    goal = next(
        g for g in persona_store.load("goals")["goals"] if g["id"] == goals["Overdue goal"]
    )
    assert goal["status"] == "achieved"
    assert goal["target_date"] == new_date

    # Mark the second goal achieved out of band -> preview detects stale.
    goals_blob = persona_store.load("goals")
    for g in goals_blob["goals"]:
        if g["title"] == "Second overdue":
            g["status"] = "achieved"
    persona_store.save("goals", goals_blob)
    stale = c.get(f"/api/proposals/{second_pid}/curator-preview", headers=auth).json()
    assert stale["stale_finding"] is True
    assert stale["stale_reason"]
    r_stale = c.post(
        f"/api/proposals/{second_pid}/promote",
        headers=auth,
        json={"mode": "edit_entity", "data": {"status": "achieved"}},
    )
    assert r_stale.status_code == 400


def test_dangling_links_preview_and_unlink(clean_database):
    c, uid, auth, _tok = _client_auth("dangling")

    def seed():
        persona_store.save(
            "projects",
            {
                "projects": [
                    {
                        "id": "project_link0001",
                        "name": "Holder project",
                        "description": "Has a broken link",
                        "related": ["domain_deadbeef", "domain_alive0001"],
                    }
                ],
                "top_of_mind": [],
            },
        )
        return curator.run_for_user(uid, cap=25)

    _as(uid, seed)
    notes = _as(uid, _pending_notes)
    dangling = [
        n
        for n in notes
        if n["data"]["curator_check"] == "dangling_links"
        and n["data"].get("target_link_id") == "domain_deadbeef"
    ]
    assert len(dangling) == 1
    pid = dangling[0]["id"]
    preview = c.get(f"/api/proposals/{pid}/curator-preview", headers=auth).json()
    assert preview["promote_mode"] == "unlink_entity"
    assert preview["current_values"]["related"] == [
        "domain_deadbeef",
        "domain_alive0001",
    ]
    assert preview["suggested_values"]["related"] == ["domain_alive0001"]
    assert preview["diff"][0]["field"] == "related"

    r = c.post(
        f"/api/proposals/{pid}/promote",
        headers=auth,
        json={"mode": "unlink_entity"},
    )
    assert r.status_code == 200, r.text
    project = persona_store.load("projects")["projects"][0]
    assert project["related"] == ["domain_alive0001"]
    assert project["id"] == "project_link0001"

    # Link is gone; preview is stale if somehow loaded from an old snapshot.
    stale_note = _seed_curator_note(
        uid,
        {
            "curator_check": "dangling_links",
            "subkind": None,
            "section": "projects",
            "list_key": "projects",
            "entity_ids": ["project_link0001"],
            "field_name": None,
            "target_link_id": "domain_deadbeef",
        },
        note="dangling link again",
        evidence='"Holder project" (project_link0001) references missing related id domain_deadbeef',
    )
    stale = c.get(f"/api/proposals/{stale_note}/curator-preview", headers=auth).json()
    assert stale["stale_finding"] is True


def test_gone_quiet_keep_edit_and_remove_modes(clean_database):
    c, uid, auth, _tok = _client_auth("gone-quiet")

    def seed():
        for name in ("Keep me", "Edit me", "Remove me"):
            server.execute_modify(
                "add", "project", {"name": name, "description": f"Original {name}"}
            )
        projects = persona_store.load("projects")["projects"]
        with db.get_pool().connection() as conn:
            conn.execute(
                "update persona_search set updated_at = now() - interval '200 days'"
                " where user_id = %s",
                (uid,),
            )
        return projects, curator.run_for_user(uid, cap=25)

    projects, _res = _as(uid, seed)
    by_name = {p["name"]: p["id"] for p in projects}
    notes = _as(uid, _pending_notes)
    assert len(notes) == 3
    pid_for = {n["data"]["entity_ids"][0]: n["id"] for n in notes}

    # Keep as-is
    keep_pid = pid_for[by_name["Keep me"]]
    keep_preview = c.get(f"/api/proposals/{keep_pid}/curator-preview", headers=auth).json()
    assert keep_preview["promote_mode"] == "keep_or_edit"
    assert keep_preview["can_remove"] is True
    r_keep = c.post(
        f"/api/proposals/{keep_pid}/promote",
        headers=auth,
        json={"mode": "keep_entity"},
    )
    assert r_keep.status_code == 200, r_keep.text
    assert ps.get(keep_pid)["status"] == "promoted"

    # Edit
    edit_pid = pid_for[by_name["Edit me"]]
    edit_preview = c.get(f"/api/proposals/{edit_pid}/curator-preview", headers=auth).json()
    assert "description" in edit_preview["suggested_values"]
    r_edit = c.post(
        f"/api/proposals/{edit_pid}/promote",
        headers=auth,
        json={
            "mode": "edit_entity",
            "data": {"name": "Edit me", "description": "Updated description"},
        },
    )
    assert r_edit.status_code == 200, r_edit.text
    edited = next(
        p for p in persona_store.load("projects")["projects"] if p["id"] == by_name["Edit me"]
    )
    assert edited["description"] == "Updated description"

    # Remove
    remove_pid = pid_for[by_name["Remove me"]]
    r_remove = c.post(
        f"/api/proposals/{remove_pid}/promote",
        headers=auth,
        json={"mode": "remove_entity"},
    )
    assert r_remove.status_code == 200, r_remove.text
    remaining = [p["id"] for p in persona_store.load("projects")["projects"]]
    assert by_name["Remove me"] not in remaining


def test_duplicates_preview_merge_atomic_and_link(clean_database):
    c, uid, auth, _tok = _client_auth("dupes")

    def seed():
        persona_store.save(
            "projects",
            {
                "projects": [
                    {
                        "id": "project_dupe0001",
                        "name": "Ledger",
                        "description": "A JavaScript dashboard.\n\nShared paragraph.",
                        "tags": ["dashboard", "finance"],
                        "related": ["domain_shared01"],
                    },
                    {
                        "id": "project_dupe0002",
                        "name": "ledger!",
                        "description": "A JavaScript dashboard.\n\nExtra detail from second copy.",
                        "tags": ["finance", "legacy"],
                        "related": ["domain_shared01", "domain_other01"],
                    },
                ],
                "top_of_mind": [],
            },
        )
        return curator.run_for_user(uid, cap=25)

    _as(uid, seed)
    notes = _as(uid, _pending_notes)
    dupes = [n for n in notes if n["data"]["curator_check"] == "duplicates"]
    assert len(dupes) == 1
    pid = dupes[0]["id"]
    preview = c.get(f"/api/proposals/{pid}/curator-preview", headers=auth).json()
    assert preview["promote_mode"] == "merge_or_link"
    assert preview["target"]["entity_id"] == "project_dupe0001"
    assert preview["secondary"]["entity_id"] == "project_dupe0002"
    merged = preview["suggested_values"]
    assert merged["name"] == "Ledger"
    assert merged["tags"] == ["dashboard", "finance", "legacy"]
    assert merged["related"] == ["domain_shared01", "domain_other01"]
    assert "Extra detail from second copy." in merged["description"]
    assert merged["description"].count("A JavaScript dashboard.") == 1

    r = c.post(
        f"/api/proposals/{pid}/promote",
        headers=auth,
        json={
            "mode": "merge_entities",
            "entity_id": "project_dupe0001",
            "secondary_entity_id": "project_dupe0002",
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["entity_id"] == "project_dupe0001"
    projects = persona_store.load("projects")["projects"]
    assert len(projects) == 1
    assert projects[0]["id"] == "project_dupe0001"
    assert projects[0]["tags"] == ["dashboard", "finance", "legacy"]
    assert projects[0]["related"] == ["domain_shared01", "domain_other01"]
    assert "Extra detail from second copy." in projects[0]["description"]

    with db.get_pool().connection() as conn:
        revs = conn.execute(
            "select entity_id, op, via, origin, proposal_id::text as proposal_id"
            " from persona_entity_revisions"
            " where user_id = %s and proposal_id = %s order by id",
            (uid, pid),
        ).fetchall()
    ops = {r["entity_id"]: r["op"] for r in revs}
    assert ops == {
        "project_dupe0001": "update",
        "project_dupe0002": "remove",
    }
    assert all(r["via"] == "review" and r["origin"] == "curator" for r in revs)


def test_duplicates_swap_primary_preview_and_merge_preserves_swapped_scalars(
    clean_database,
):
    c, uid, auth, _tok = _client_auth("dupes-swap")

    def seed():
        persona_store.save(
            "projects",
            {
                "projects": [
                    {
                        "id": "project_swap0001",
                        "name": "Ledger",
                        "description": "First copy details.",
                        "tags": ["finance"],
                    },
                    {
                        "id": "project_swap0002",
                        "name": "ledger!",
                        "description": "Second copy details.",
                        "tags": ["legacy"],
                    },
                ],
                "top_of_mind": [],
            },
        )
        return curator.run_for_user(uid, cap=25)

    _as(uid, seed)
    notes = _as(uid, _pending_notes)
    dupes = [n for n in notes if n["data"]["curator_check"] == "duplicates"]
    assert len(dupes) == 1
    pid = dupes[0]["id"]

    swapped = c.get(
        f"/api/proposals/{pid}/curator-preview",
        params={"primary_entity_id": "project_swap0002"},
        headers=auth,
    ).json()
    assert swapped["target"]["entity_id"] == "project_swap0002"
    assert swapped["secondary"]["entity_id"] == "project_swap0001"
    assert swapped["suggested_values"]["name"] == "ledger!"
    assert swapped["suggested_values"]["description"].startswith("Second copy details.")

    r = c.post(
        f"/api/proposals/{pid}/promote",
        headers=auth,
        json={
            "mode": "merge_entities",
            "entity_id": "project_swap0002",
            "secondary_entity_id": "project_swap0001",
            "data": swapped["suggested_values"],
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["entity_id"] == "project_swap0002"
    projects = persona_store.load("projects")["projects"]
    assert len(projects) == 1
    assert projects[0]["id"] == "project_swap0002"
    assert projects[0]["name"] == "ledger!"
    assert "First copy details." in projects[0]["description"]
    assert "Second copy details." in projects[0]["description"]


def test_duplicates_link_keeps_both_entries(clean_database):
    c, uid, auth, _tok = _client_auth("dupes-link")

    def seed():
        persona_store.save(
            "projects",
            {
                "projects": [
                    {"id": "project_linkd001", "name": "Trip", "description": "Plan A"},
                    {"id": "project_linkd002", "name": "Trip.", "description": "Plan B"},
                ],
                "top_of_mind": [],
            },
        )
        return curator.run_for_user(uid, cap=25)

    _as(uid, seed)
    notes = _as(uid, _pending_notes)
    dupes = [n for n in notes if n["data"]["curator_check"] == "duplicates"]
    assert len(dupes) == 1
    pid = dupes[0]["id"]
    r = c.post(
        f"/api/proposals/{pid}/promote",
        headers=auth,
        json={
            "mode": "link_entities",
            "entity_id": "project_linkd001",
            "secondary_entity_id": "project_linkd002",
        },
    )
    assert r.status_code == 200, r.text
    projects = {p["id"]: p for p in persona_store.load("projects")["projects"]}
    assert len(projects) == 2
    assert "project_linkd002" in projects["project_linkd001"]["related"]


def test_stale_overlong_preview_and_dismiss(clean_database):
    c, uid, auth, _tok = _client_auth("stale-overlong")
    eid, details = _seed_learning_entry(uid)
    pid = _legacy_homelab_proposal(uid, eid, details)

    def shorten():
        blob = persona_store.load("learning_log")
        blob["entries"][0]["details"] = "Short enough now."
        persona_store.save("learning_log", blob)

    _as(uid, shorten)
    preview = c.get(f"/api/proposals/{pid}/curator-preview", headers=auth).json()
    assert preview["stale_finding"] is True
    assert "under 2,000 characters" in preview["stale_reason"]
    r_apply = c.post(
        f"/api/proposals/{pid}/promote",
        headers=auth,
        json={"mode": "edit_entity", "data": preview.get("suggested_values") or {"details": "x"}},
    )
    assert r_apply.status_code == 400
    r_dismiss = c.post(f"/api/proposals/{pid}/reject", headers=auth)
    assert r_dismiss.status_code == 200


def test_secret_in_edit_is_hard_422_and_quarantine_requires_session_and_ack(
    clean_database, jwt_configured
):
    c, uid, auth, opaque_token = _client_auth("security")
    eid, details = _seed_learning_entry(uid)
    meta = {
        "curator_check": "field_hygiene",
        "subkind": "overlong_field",
        "section": "learning_log",
        "list_key": "entries",
        "entity_ids": [eid],
        "field_name": "details",
        "target_link_id": None,
    }
    pid = _seed_curator_note(
        uid,
        meta,
        note="overlong details",
        evidence=f'"Homelab" ({eid}) field "details" is {len(details)} chars (limit 2000)',
    )
    secret = "AKIA" + "IOSFODNN7EXAMPLE"
    r_secret = c.post(
        f"/api/proposals/{pid}/promote",
        headers=auth,
        json={
            "mode": "edit_entity",
            "data": {"details": f"Short details with {secret} inside."},
            "acknowledge_flags": True,
        },
    )
    assert r_secret.status_code == 422
    assert r_secret.json()["error"] == "secret_must_be_removed"
    assert secret not in r_secret.text
    assert ps.get(pid)["status"] == "pending"

    flags = [
        {
            "category": "injection",
            "rule": "role_override",
            "field": "note",
            "severity": "quarantine",
        }
    ]
    q_pid = _seed_curator_note(
        uid,
        meta,
        note="quarantined overlong details",
        evidence=f'"Homelab" ({eid}) field "details" is {len(details)} chars (limit 2000)',
        status="quarantined",
        integrity_flags=flags,
    )
    preview = c.get(f"/api/proposals/{q_pid}/curator-preview", headers=auth)
    assert preview.status_code == 200
    assert preview.json()["requires_acknowledgement"] is True
    assert preview.json()["integrity_flags"]

    # Opaque machine token cannot release quarantine (403), even with ack.
    r_403 = c.post(
        f"/api/proposals/{q_pid}/promote",
        headers={"Authorization": f"Bearer {opaque_token}"},
        json={"mode": "edit_entity", "data": {"details": "Short details."}, "acknowledge_flags": True},
    )
    assert r_403.status_code == 403

    session_auth = {"Authorization": f"Bearer {_session_token(uid)}"}
    # Browser session without acknowledgment -> 409.
    r_409 = c.post(
        f"/api/proposals/{q_pid}/promote",
        headers=session_auth,
        json={"mode": "edit_entity", "data": {"details": "Short details."}},
    )
    assert r_409.status_code == 409
    assert r_409.json()["error"] == "quarantine_requires_acknowledgement"

    # Browser session with acknowledgment -> 200 and audit release recorded.
    r_ok = c.post(
        f"/api/proposals/{q_pid}/promote",
        headers=session_auth,
        json={
            "mode": "edit_entity",
            "data": {"details": "Short details."},
            "acknowledge_flags": True,
        },
    )
    assert r_ok.status_code == 200, r_ok.text
    audit = c.get("/api/integrity/audit", headers=session_auth).json()["events"]
    assert any(e["event_type"] == "proposal_released" for e in audit)
