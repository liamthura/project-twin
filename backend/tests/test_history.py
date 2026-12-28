"""persona_history: every write reversible, and what a write displaced."""
import pytest

import db
import persona_store
import server


def _projects():
    return persona_store.load("projects")["projects"]


def test_a_first_write_has_no_previous_version(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "Ledger", "description": "A dashboard"})
    # There was nothing to displace, so nothing is kept. A history row here would
    # be a snapshot of the section's empty default, which restores to nothing.
    assert persona_store.history("projects") == []


def test_a_second_write_keeps_what_it_replaced(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "Ledger", "description": "A dashboard"})
    server.execute_modify("add", "project", {"name": "Twine", "description": "A parser"})

    versions = persona_store.history("projects")
    assert len(versions) == 1
    # The PREVIOUS state (one project), not the current one (two).
    assert versions[0]["entity_count"] == 1


def test_revert_restores_and_is_itself_reversible(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "Ledger", "description": "A dashboard"})
    server.execute_modify("add", "project", {"name": "Twine", "description": "A parser"})
    assert len(_projects()) == 2

    version = persona_store.history("projects")[0]
    assert persona_store.revert("projects", version["id"]) is True
    assert [p["name"] for p in _projects()] == ["Ledger"]

    # The revert went through save(), so the two-project state it displaced was
    # itself snapshotted -- undoing an undo needs no special path.
    newest = persona_store.history("projects")[0]
    assert newest["entity_count"] == 2
    assert persona_store.revert("projects", newest["id"]) is True
    assert [p["name"] for p in _projects()] == ["Ledger", "Twine"]


def test_revert_resyncs_the_search_index(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "Ledger", "description": "A dashboard"})
    server.execute_modify("add", "project", {"name": "Twine", "description": "A parser"})
    version = persona_store.history("projects")[0]
    persona_store.revert("projects", version["id"])

    with db.get_pool().connection() as conn:
        titles = {r["title"] for r in conn.execute(
            "select title from persona_search where user_id = %s and file_type = 'projects'",
            (db.current_user_id.get(),)).fetchall()}
    # Twine is gone from the persona, so it must be gone from the index too --
    # otherwise search returns a hit that get_entity cannot resolve.
    assert titles == {"Ledger"}


def test_revert_rejects_an_unknown_version(clean_database, as_user):
    assert persona_store.revert("projects", 999999) is False


def test_retention_prunes_the_oldest(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "P0", "description": "d"})
    for i in range(1, persona_store.HISTORY_KEEP + 3):
        server.execute_modify("add", "project", {"name": f"P{i}", "description": "d"})

    versions = persona_store.history("projects")
    assert len(versions) == persona_store.HISTORY_KEEP
    # Newest first, and the oldest survivor is not the very first version: the
    # earliest snapshots have been dropped.
    assert versions[0]["entity_count"] > versions[-1]["entity_count"]


def test_history_is_per_section(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "Ledger", "description": "A dashboard"})
    server.execute_modify("add", "project", {"name": "Twine", "description": "A parser"})
    assert len(persona_store.history("projects")) == 1
    assert persona_store.history("goals") == []


def test_written_by_records_the_client_when_there_is_one(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "Ledger", "description": "A dashboard"})
    token = db.current_client.set("Claude Code 1.2.3")
    try:
        server.execute_modify("add", "project", {"name": "Twine", "description": "A parser"})
    finally:
        db.current_client.reset(token)

    assert persona_store.history("projects")[0]["written_by"] == "Claude Code 1.2.3"


def test_written_by_is_empty_for_a_web_ui_write(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "Ledger", "description": "A dashboard"})
    server.execute_modify("add", "project", {"name": "Twine", "description": "A parser"})
    # No client bound: honest as None rather than guessed at.
    assert persona_store.history("projects")[0]["written_by"] is None


def test_an_update_reports_what_it_replaced(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "Ledger", "description": "A dashboard"})
    out = server.persona_modify(
        "update", "project", {"name": "Ledger", "description": "A parser"})

    # The question the add-side advisory cannot answer: an update names its
    # target, so "resembles an existing entity" is trivially true of itself.
    assert "Replaced:" in out and "A dashboard" in out


def test_an_update_that_changes_nothing_says_nothing(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "Ledger", "description": "A dashboard"})
    out = server.persona_modify(
        "update", "project", {"name": "Ledger", "description": "A dashboard"})
    assert "Replaced:" not in out


def test_the_overwrite_note_covers_a_section_with_no_bespoke_branch(clean_database, as_user):
    """The diff is computed from the two section blobs in persona_store.save(),
    so it covers every entity in every section -- including generic pack
    entities the write path handles without a hand-written branch."""
    server.execute_modify("add", "connection", {"name": "Sam", "relationship": "friend"})
    out = server.persona_modify(
        "update", "connection", {"name": "Sam", "relationship": "colleague"})
    assert "Replaced:" in out and "friend" in out


def test_a_version_is_served_beside_the_current_section(clean_database, as_user):
    server.execute_modify("add", "project", {"name": "Ledger", "description": "A dashboard"})
    server.execute_modify("add", "project", {"name": "Twine", "description": "A parser"})
    found = persona_store.version("projects", persona_store.history("projects")[0]["id"])
    assert [p["name"] for p in found["version"]["projects"]] == ["Ledger"]
    assert [p["name"] for p in found["current"]["projects"]] == ["Ledger", "Twine"]
    assert persona_store.version("projects", 999999) is None


@pytest.mark.nodb
def test_summarize_section_diff_handles_list_singleton_strings_and_cap():
    before_proj = {
        "projects": [
            {"id": "project_1", "name": "Ledger", "description": "Old desc", "notes": "A"},
            {"id": "project_2", "name": "Retired", "description": "To remove"},
        ],
        "top_of_mind": [],
    }
    after_proj = {
        "projects": [
            {"id": "project_1", "name": "Ledger", "description": "New desc", "notes": "A"},
            {"id": "project_3", "name": "Twine", "description": "A parser"},
        ],
        "top_of_mind": [],
    }
    diff = persona_store._summarize_section_diff("projects", before_proj, after_proj)
    assert diff["added"] == 1
    assert diff["changed"] == 1
    assert diff["removed"] == 1
    assert diff["total"] == 3
    ops = {(it["op"], it["entry"], it["field"]): it for it in diff["items"]}
    assert ("added", "Twine", None) in ops
    assert ("removed", "Retired", None) in ops
    changed_item = ops[("changed", "Ledger", "Description")]
    assert changed_item["from"] == "Old desc"
    assert changed_item["to"] == "New desc"

    # Singleton fields + bare strings + list items in preferences
    before_pref = {
        "communication": {
            "default": {"tone": "Casual", "detail_level": "Brief", "locale": "British English"},
            "mood_overrides": [],
        },
        "response_format": ["Bullet points"],
        "likes_dislikes": [],
    }
    after_pref = {
        "communication": {
            "default": {
                "tone": "Direct and concise",
                "detail_level": "Brief",
                "locale": "British English",
            },
            "mood_overrides": [],
        },
        "response_format": ["Bullet points", "Code blocks for >3 lines"],
        "likes_dislikes": [{"id": "taste_1", "item": "Dark roast espresso", "stance": "like"}],
    }
    pref_diff = persona_store._summarize_section_diff("preferences", before_pref, after_pref)
    assert pref_diff["added"] == 2
    assert pref_diff["changed"] == 1
    assert pref_diff["removed"] == 0
    assert pref_diff["total"] == 3
    assert any(
        it["op"] == "changed"
        and it["entry"] is None
        and it["field"] == "Tone"
        and it["from"] == "Casual"
        and it["to"] == "Direct and concise"
        for it in pref_diff["items"]
    )
    assert any(
        it["op"] == "added" and it["entry"] == "Code blocks for >3 lines"
        for it in pref_diff["items"]
    )
    assert any(
        it["op"] == "added"
        and it["group"] == "Likes & dislikes"
        and it["entry"] == "Dark roast espresso"
        for it in pref_diff["items"]
    )

    # Cap at 12 items while preserving exact total counts
    many_after = {
        "projects": [
            {"id": f"project_{i}", "name": f"Proj {i}", "description": "d"}
            for i in range(15)
        ],
        "top_of_mind": [],
    }
    capped = persona_store._summarize_section_diff("projects", {"projects": [], "top_of_mind": []}, many_after)
    assert capped["added"] == 15
    assert capped["total"] == 15
    assert len(capped["items"]) == 12


@pytest.mark.nodb
def test_resolve_history_actor_all_roles():
    # Direct MCP write with version suffix
    assert persona_store._resolve_history_actor(
        "Gemini 1.0.0",
        [{"via": "assistant", "written_by": "Gemini", "origin": "agent_direct"}],
    ) == ("Gemini", "assistant", "assistant")
    # Web editor save
    assert persona_store._resolve_history_actor(
        None,
        [{"via": "editor", "written_by": "", "origin": "user_stated"}],
    ) == ("Web app", "web", "editor")
    # Review approval of assistant proposal
    assert persona_store._resolve_history_actor(
        None,
        [{"via": "review", "written_by": "Claude", "origin": "agent_proposed"}],
    ) == ("Claude", "assistant", "review")
    # Curator promotion
    assert persona_store._resolve_history_actor(
        None,
        [{"via": "review", "written_by": "", "origin": "curator"}],
    ) == ("Curator", "curator", "review")
    # Import batch approval
    assert persona_store._resolve_history_actor(
        None,
        [{"via": "review", "written_by": "import:claude", "origin": "imported"}],
    ) == ("Claude", "import", "review")
    # Legacy row without entity revisions
    assert persona_store._resolve_history_actor("Gemini 1.0.0", []) == ("Gemini", "assistant", "assistant")
    assert persona_store._resolve_history_actor("import:chatgpt", []) == ("Chatgpt", "import", "assistant")
    assert persona_store._resolve_history_actor(None, []) == ("Web app", "web", "editor")


def test_history_includes_change_summary_for_list_and_singleton_sections(clean_database, as_user):
    # Projects: add, update, add 14 more (verifies cap at 12), remove
    server.execute_modify("add", "project", {"name": "Ledger", "description": "Initial dashboard"})
    server.execute_modify("update", "project", {"name": "Ledger", "description": "Updated dashboard"})
    server.execute_modify("add", "project", {"name": "Twine", "description": "A parser"})
    server.execute_modify("remove", "project", {"name": "Twine"})

    proj_hist = persona_store.history("projects")
    assert len(proj_hist) == 3
    # Newest: remove Twine
    assert proj_hist[0]["change_summary"]["removed"] == 1
    assert proj_hist[0]["change_summary"]["total"] == 1
    assert proj_hist[0]["change_summary"]["items"][0]["op"] == "removed"
    assert proj_hist[0]["change_summary"]["items"][0]["entry"] == "Twine"
    # Middle: add Twine
    assert proj_hist[1]["change_summary"]["added"] == 1
    assert proj_hist[1]["change_summary"]["items"][0]["entry"] == "Twine"
    # Oldest: update Ledger description
    assert proj_hist[2]["change_summary"]["changed"] == 1
    changed = proj_hist[2]["change_summary"]["items"][0]
    assert changed["op"] == "changed"
    assert changed["entry"] == "Ledger"
    assert changed["field"] == "Description"
    assert changed["from"] == "Initial dashboard"
    assert changed["to"] == "Updated dashboard"

    # Bulk save adding 15 projects caps items at 12 while keeping exact total
    bulk = persona_store.load("projects")
    for i in range(15):
        bulk["projects"].append({"name": f"Bulk {i}", "description": "d"})
    persona_store.save("projects", bulk)
    latest_bulk = persona_store.history("projects")[0]["change_summary"]
    assert latest_bulk["added"] == 15
    assert latest_bulk["total"] == 15
    assert len(latest_bulk["items"]) == 12

    # Preferences: communication.default fields + response_format strings + likes_dislikes list
    pref = persona_store.load("preferences")
    pref["communication"]["default"]["tone"] = "Casual"
    pref["response_format"] = ["Bullet points"]
    persona_store.save("preferences", pref)

    pref2 = persona_store.load("preferences")
    pref2["communication"]["default"]["tone"] = "Direct and concise"
    pref2["response_format"] = ["Bullet points", "Short code snippets"]
    pref2["likes_dislikes"] = [{"item": "Dark roast espresso", "stance": "like"}]
    persona_store.save("preferences", pref2)

    pref_hist = persona_store.history("preferences")
    assert len(pref_hist) == 1
    summary = pref_hist[0]["change_summary"]
    assert summary["added"] == 2
    assert summary["changed"] == 1
    assert summary["removed"] == 0
    assert summary["total"] == 3
    assert any(
        it["op"] == "changed"
        and it["entry"] is None
        and it["field"] == "Tone"
        and it["from"] == "Casual"
        and it["to"] == "Direct and concise"
        for it in summary["items"]
    )
    assert any(
        it["op"] == "added" and it["entry"] == "Short code snippets"
        for it in summary["items"]
    )
    assert any(
        it["op"] == "added"
        and it["group"] == "Likes & dislikes"
        and it["entry"] == "Dark roast espresso"
        for it in summary["items"]
    )


def test_history_resolves_actor_and_role_for_direct_review_curator_import_and_web(clean_database, as_user):
    # Initial seed write (no history row yet)
    server.execute_modify("add", "project", {"name": "Seed", "description": "Initial"})

    # 1) Direct MCP write by Gemini 1.0.0
    tok = db.current_client.set("Gemini 1.0.0")
    try:
        server.execute_modify("add", "project", {"name": "DirectMCP", "description": "d"})
    finally:
        db.current_client.reset(tok)

    # 2) Web editor save
    server.execute_modify("add", "project", {"name": "WebEdit", "description": "d"})

    # 3) Review approval of assistant proposal (Claude)
    ptok = db.current_proposal.set({"id": None, "by": "Claude", "origin": "agent_proposed"})
    try:
        server.execute_modify("add", "project", {"name": "ReviewApproved", "description": "d"})
    finally:
        db.current_proposal.reset(ptok)

    # 4) Curator promotion
    ctok = db.current_proposal.set({"id": None, "by": "", "origin": "curator"})
    try:
        server.execute_modify("add", "project", {"name": "CuratorPromoted", "description": "d"})
    finally:
        db.current_proposal.reset(ctok)

    # 5) Import batch approval
    itok = db.current_proposal.set({"id": None, "by": "import:claude", "origin": "imported"})
    try:
        server.execute_modify("add", "project", {"name": "ImportApproved", "description": "d"})
    finally:
        db.current_proposal.reset(itok)

    versions = persona_store.history("projects")
    assert len(versions) == 5
    # Newest-first: Import, Curator, Review, Web, DirectMCP
    assert (versions[0]["actor"], versions[0]["actor_role"], versions[0]["via"]) == ("Claude", "import", "review")
    assert (versions[1]["actor"], versions[1]["actor_role"], versions[1]["via"]) == ("Curator", "curator", "review")
    assert (versions[2]["actor"], versions[2]["actor_role"], versions[2]["via"]) == ("Claude", "assistant", "review")
    assert (versions[3]["actor"], versions[3]["actor_role"], versions[3]["via"]) == ("Web app", "web", "editor")
    assert (versions[4]["actor"], versions[4]["actor_role"], versions[4]["via"]) == ("Gemini", "assistant", "assistant")
