"""Tests for multi-level persona export (NAME.md) — MYGIST-1."""
from datetime import date, datetime, timedelta, timezone

import anyio
import pytest
from fastapi.testclient import TestClient
from fastmcp import Client

import db
import embeddings
import main
import persona_export
import persona_store
import scopes
import search_index
import secret_patterns
import server
import settings_store


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

FIXED_DATE = date(2026, 12, 11)

ALL_LEVELS = ("minimal", "standard", "professional", "full")


def _session(fn, *, grant=(scopes.READ,), user=None):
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


def _client_and_auth(username: str = "export-user"):
    client = TestClient(main.app)
    r = client.post("/api/auth/register", json={"username": username})
    assert r.status_code == 200
    token = r.json()["token"]
    return client, {"Authorization": f"Bearer {token}"}


def _rich_persona() -> dict:
    """A persona with a unique marker value in every field of every section."""
    return {
        "profile": {
            "name": "Liam Fullname",
            "preferred_name": "Liam",
            "current_role": "MARKER_CURRENT_ROLE",
            "organisation": "MARKER_ORGANISATION",
            "location": "MARKER_LOCATION",
            "nationality": "MARKER_NATIONALITY_SECRET",
            "bio": "MARKER_BIO",
            "languages_spoken": [
                {"name": "MARKER_LANG_NAME", "fluency": "native"},
            ],
            "work_experience": [
                {
                    "company": "MARKER_WORK_COMPANY",
                    "role": "MARKER_WORK_ROLE",
                    "type": "Full-time",
                    "period": "2022 - 2026",
                    "location": "MARKER_WORK_LOC",
                    "description": "MARKER_WORK_DESC",
                    "skills": ["MARKER_WORK_SKILL"],
                    "highlights": ["MARKER_WORK_HIGHLIGHT"],
                }
            ],
            "education": [
                {
                    "institution": "MARKER_EDU_INSTITUTION",
                    "degree_level": "BSc",
                    "field_of_study": "MARKER_EDU_FIELD",
                    "start_year": "2018",
                    "end_year": "2022",
                    "status": "completed",
                    "highlights": ["MARKER_EDU_HIGHLIGHT"],
                    "coursework": [{"name": "MARKER_EDU_COURSE", "topics": ["MARKER_EDU_TOPIC"]}],
                    "clubs": [{"name": "MARKER_EDU_CLUB", "activities_involved": ["MARKER_EDU_ACTIVITY"]}],
                }
            ],
            "contact": {
                "emails": [{"address": "MARKER_CONTACT_EMAIL@example.com", "purpose": "work"}],
                "links": [{"label": "MARKER_CONTACT_LINK", "url": "https://marker-contact.example.com"}],
            },
        },
        "preferences": {
            "communication": {
                "default": {
                    "tone": "MARKER_TONE",
                    "detail_level": "MARKER_DETAIL_LEVEL",
                    "locale": "MARKER_LOCALE",
                },
                "mood_overrides": [
                    {
                        "mood": "MARKER_MOOD",
                        "tone": "MARKER_MOOD_TONE",
                        "detail_level": "MARKER_MOOD_DETAIL",
                    }
                ],
            },
            "response_format": ["MARKER_RF_1", "MARKER_RF_2"],
            "code_style": {
                "preferred_languages": ["MARKER_CODE_LANG"],
                "frameworks": ["MARKER_CODE_FRAMEWORK"],
                "tools": ["MARKER_CODE_TOOL"],
            },
            "likes_dislikes": [
                {"item": "MARKER_LIKE", "stance": "like"},
                {"item": "MARKER_DISLIKE", "stance": "dislike"},
            ],
            "learning_style": {
                "preferred": ["MARKER_LEARN_PREF"],
                "avoid": ["MARKER_LEARN_AVOID"],
            },
        },
        "projects": {
            "top_of_mind": [
                {"idea": "MARKER_TOM_IDEA", "note": "MARKER_TOM_NOTE"},
            ],
            "projects": [
                {
                    "name": "MARKER_PROJ_NAME",
                    "description": "MARKER_PROJ_DESC",
                    "notes": "MARKER_PROJ_NOTES",
                    "tags": ["MARKER_PROJ_TAG"],
                    "highlights": ["MARKER_PROJ_HIGHLIGHT"],
                    "status": "active",
                }
            ],
        },
        "goals": {
            "goals": [
                {
                    "title": "MARKER_GOAL_TITLE",
                    "type": "career",
                    "status": "active",
                    "target_date": "2027-01-01",
                    "why": "MARKER_GOAL_WHY",
                    "notes": "MARKER_GOAL_NOTES",
                }
            ],
        },
        "knowledge": {
            "domains": [
                {
                    "name": "MARKER_DOMAIN_NAME",
                    "level": "expert",
                    "notes": "MARKER_DOMAIN_NOTES",
                }
            ],
            "mental_tabs": [
                {
                    "title": "MARKER_TAB_TITLE",
                    "notes": "MARKER_TAB_NOTES",
                    "tags": ["MARKER_TAB_TAG"],
                    "status": "open",
                }
            ],
        },
        "lifestyle": {
            "hobbies": [
                {
                    "name": "MARKER_HOBBY_NAME",
                    "skill_level": "intermediate",
                    "status": "active",
                    "notes": "MARKER_HOBBY_NOTES",
                    "specifics": ["MARKER_HOBBY_SPEC"],
                }
            ],
            "interests": [
                {"name": "MARKER_INTEREST_NAME", "kind": "passion", "notes": "MARKER_INTEREST_NOTES"},
            ],
            "personality_traits": ["MARKER_TRAIT"],
            "values": ["MARKER_VALUE"],
            "wellness": {
                "sleep": {
                    "weekday": {"bedtime": "23:00", "wakeup": "07:00"},
                    "weekend": {"bedtime": "00:30", "wakeup": "09:00"},
                },
                "energy_peaks": ["MARKER_ENERGY_PEAK"],
                "stress_triggers": ["MARKER_STRESS_TRIGGER"],
            },
        },
        "learning_log": {
            "entries": [
                {
                    "topic": "MARKER_LEARN_TOPIC",
                    "details": "MARKER_LEARN_DETAILS",
                    "source": "article",
                    "tags": ["MARKER_LEARN_TAG"],
                    "key_decisions": ["MARKER_LEARN_DECISION"],
                    "followup_items": ["MARKER_LEARN_FOLLOWUP"],
                    "timestamp": "2026-12-10T10:00:00Z",
                }
            ],
        },
        "inventory": {
            "items": [
                {
                    "name": "MARKER_INVENTORY_NAME",
                    "category": "computer",
                    "status": "in_use",
                    "notes": "MARKER_INVENTORY_NOTES",
                    "specs": [{"name": "RAM", "value": "MARKER_INVENTORY_SPEC"}],
                }
            ],
        },
        "media": {
            "items": [
                {
                    "title": "MARKER_MEDIA_TITLE",
                    "kind": "book",
                    "status": "finished",
                    "reaction": "loved",
                    "notes": "MARKER_MEDIA_NOTES",
                    "tags": ["MARKER_MEDIA_TAG"],
                }
            ],
        },
        "aesthetics": {
            "styles": [
                {
                    "name": "MARKER_AESTHETIC_NAME",
                    "domain": "ui",
                    "stance": "love",
                    "primary": True,
                    "notes": "MARKER_AESTHETIC_NOTES",
                    "references": ["MARKER_AESTHETIC_REF"],
                }
            ],
        },
        "circle": {
            "connections": [
                {
                    "name": "MARKER_CIRCLE_PERSON",
                    "relationship": "sister",
                    "notes": "MARKER_CIRCLE_NOTES",
                }
            ],
        },
    }


def _save_persona(data: dict) -> None:
    for ft, blob in data.items():
        persona_store.save(ft, blob)


def _content_lines(text: str) -> list[str]:
    """Body lines excluding the level-naming comment and intro line."""
    lines = text.splitlines()
    return [
        line
        for line in lines
        if not line.startswith("<!-- MyGist export:")
        and not line.startswith("<!-- mygist-card:v1 ")
        and not line.startswith("Written by MyGist on ")
    ]


# ---------------------------------------------------------------------------
# 1. What is in each level, and what is never exported
# ---------------------------------------------------------------------------


def test_never_exported_markers_absent_from_all_levels(as_user):
    settings_store.set_enabled_optins(["inventory", "media", "aesthetics"])
    settings_store.set_disabled_sections(["lifestyle"])
    _save_persona(_rich_persona())

    forbidden = [
        "MARKER_CIRCLE_PERSON",
        "MARKER_CIRCLE_NOTES",
        "MARKER_CONTACT_EMAIL",
        "MARKER_CONTACT_LINK",
        "marker-contact.example.com",
        "MARKER_NATIONALITY_SECRET",
        # Disabled section (lifestyle)
        "MARKER_HOBBY_NAME",
        "MARKER_INTEREST_NAME",
        "MARKER_TRAIT",
        "MARKER_VALUE",
        "MARKER_ENERGY_PEAK",
        "MARKER_STRESS_TRIGGER",
        # Never instance URL
        "https://mygist.",
    ]

    for level in ALL_LEVELS:
        result = persona_export.build_export(level, rendered_on=FIXED_DATE)
        for marker in forbidden:
            assert marker not in result.text, f"{marker} leaked into {level}"


# Each row of section 2 tables — one test per row

@pytest.mark.nodb
def test_minimal_row_call_them_prefers_preferred_name_then_name():
    data = {"profile": {"name": "William Smith", "preferred_name": "Liam"}}
    res = persona_export.render_export(data, level="minimal", enabled_sections={"profile", "preferences"}, filename="LIAM.md", rendered_on=FIXED_DATE)
    assert "- **Call them** Liam." in res.text
    assert "William" not in res.text

    data2 = {"profile": {"name": "William Smith", "preferred_name": ""}}
    res2 = persona_export.render_export(data2, level="minimal", enabled_sections={"profile", "preferences"}, filename="WILLIAM.md", rendered_on=FIXED_DATE)
    assert "- **Call them** William Smith." in res2.text


@pytest.mark.nodb
def test_minimal_row_role():
    data = {"profile": {"current_role": "Backend developer at Acme"}}
    res = persona_export.render_export(data, level="minimal", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE)
    assert "- **Role**: Backend developer at Acme" in res.text


@pytest.mark.nodb
def test_minimal_row_about():
    data = {"profile": {"bio": "I build small tools for people who live in AI assistants."}}
    res = persona_export.render_export(data, level="minimal", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE)
    assert "- **About**: I build small tools for people who live in AI assistants." in res.text


@pytest.mark.nodb
def test_minimal_row_communication_default_and_response_format():
    data = {
        "preferences": {
            "communication": {
                "default": {
                    "tone": "Direct and dry",
                    "detail_level": "Short answers",
                    "locale": "American English",
                }
            },
            "response_format": [f"Rule {i}" for i in range(1, 8)],
        }
    }
    res = persona_export.render_export(data, level="minimal", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE)
    assert "- **How to write for them**:" in res.text
    assert "  - Direct and dry" in res.text
    assert "  - Short answers" in res.text
    assert "  - American English" in res.text
    for i in range(1, 6):
        assert f"Rule {i}" in res.text
    assert "Rule 6" not in res.text
    assert "Rule 7" not in res.text
    assert "+2 more" in res.text


@pytest.mark.nodb
def test_standard_row_based_in():
    data = {"profile": {"location": "Manchester"}}
    minimal = persona_export.render_export(data, level="minimal", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE)
    standard = persona_export.render_export(data, level="standard", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE)
    assert "Manchester" not in minimal.text
    assert "- **Based in**: Manchester" in standard.text


@pytest.mark.nodb
def test_standard_row_stack_caps_at_six_each():
    data = {
        "preferences": {
            "code_style": {
                "preferred_languages": [f"Lang{i}" for i in range(1, 9)],
                "frameworks": [f"Fw{i}" for i in range(1, 8)],
                "tools": ["Docker", "Postgres"],
            }
        }
    }
    res = persona_export.render_export(data, level="standard", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE)
    assert "- **Stack**:" in res.text
    assert "Lang6" in res.text and "Lang7" not in res.text
    assert "Fw6" in res.text and "Fw7" not in res.text
    assert "Docker" in res.text and "Postgres" in res.text
    assert "+3 more" in res.text


@pytest.mark.nodb
def test_standard_row_response_format_up_to_eight():
    data = {"preferences": {"response_format": [f"RF{i}" for i in range(1, 11)]}}
    res = persona_export.render_export(data, level="standard", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE)
    for i in range(1, 9):
        assert f"RF{i}" in res.text
    assert "RF9" not in res.text
    assert "+2 more" in res.text


@pytest.mark.nodb
def test_standard_row_likes_and_dislikes_split_and_capped():
    data = {
        "preferences": {
            "likes_dislikes": (
                [{"item": f"Like{i}", "stance": "like"} for i in range(1, 8)]
                + [{"item": f"Dislike{i}", "stance": "dislike"} for i in range(1, 8)]
            )
        }
    }
    res = persona_export.render_export(data, level="standard", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE)
    assert "**Likes**" in res.text
    assert "**Dislikes**" in res.text
    assert "Like6" in res.text and "Like7" not in res.text
    assert "Dislike6" in res.text and "Dislike7" not in res.text


@pytest.mark.nodb
def test_standard_row_learning_style():
    data = {
        "preferences": {
            "learning_style": {
                "preferred": [f"Pref{i}" for i in range(1, 6)],
                "avoid": [f"Avoid{i}" for i in range(1, 6)],
            }
        }
    }
    res = persona_export.render_export(data, level="standard", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE)
    assert "- **How they like to learn**:" in res.text
    assert "Pref4" in res.text and "Pref5" not in res.text
    assert "Avoid4" in res.text and "Avoid5" not in res.text
    assert "Not " in res.text


@pytest.mark.nodb
def test_standard_row_on_their_mind():
    data = {
        "projects": {
            "top_of_mind": [{"idea": f"Idea{i}"} for i in range(1, 6)],
        }
    }
    res = persona_export.render_export(
        data, level="standard", enabled_sections={"profile", "preferences", "projects"}, filename="MYGIST.md", rendered_on=FIXED_DATE
    )
    assert "- **On their mind**:" in res.text
    assert "Idea3" in res.text and "Idea4" not in res.text
    assert "+2 more" in res.text


def test_minimal_and_standard_exclude_goals_work_education_professional_includes_them(as_user):
    settings_store.set_enabled_optins(["inventory"])
    _save_persona(_rich_persona())

    minimal = persona_export.build_export("minimal", rendered_on=FIXED_DATE).text
    standard = persona_export.build_export("standard", rendered_on=FIXED_DATE).text
    professional = persona_export.build_export("professional", rendered_on=FIXED_DATE).text

    for marker in ("MARKER_GOAL_TITLE", "MARKER_WORK_COMPANY", "MARKER_EDU_INSTITUTION"):
        assert marker not in minimal
        assert marker not in standard
        assert marker in professional

    for marker in (
        "MARKER_ORGANISATION",
        "MARKER_LANG_NAME",
        "MARKER_DOMAIN_NAME",
        "MARKER_PROJ_NAME",
        "MARKER_INVENTORY_NAME",
    ):
        assert marker in professional

    # Personal / Full-only markers absent from Professional
    for marker in (
        "MARKER_HOBBY_NAME",
        "MARKER_INTEREST_NAME",
        "MARKER_TRAIT",
        "MARKER_VALUE",
        "MARKER_ENERGY_PEAK",
        "MARKER_MOOD",
        "MARKER_TAB_TITLE",
        "MARKER_LEARN_TOPIC",
    ):
        assert marker not in professional


def test_full_includes_every_other_enabled_section(as_user):
    settings_store.set_enabled_optins(["inventory", "media", "aesthetics"])
    _save_persona(_rich_persona())

    full = persona_export.build_export("full", rendered_on=FIXED_DATE).text
    for marker in (
        "MARKER_HOBBY_NAME",
        "MARKER_INTEREST_NAME",
        "MARKER_TRAIT",
        "MARKER_VALUE",
        "MARKER_ENERGY_PEAK",
        "MARKER_STRESS_TRIGGER",
        "MARKER_MOOD",
        "MARKER_TAB_TITLE",
        "MARKER_LEARN_TOPIC",
        "MARKER_MEDIA_TITLE",
        "MARKER_AESTHETIC_NAME",
    ):
        assert marker in full


def test_every_line_of_each_level_is_in_the_level_above(as_user):
    settings_store.set_enabled_optins(["inventory", "media", "aesthetics"])
    _save_persona(_rich_persona())

    rendered = {
        level: persona_export.build_export(level, rendered_on=FIXED_DATE).text
        for level in ALL_LEVELS
    }
    for lower, upper in zip(ALL_LEVELS, ALL_LEVELS[1:]):
        upper_lines = set(_content_lines(rendered[upper]))
        for line in _content_lines(rendered[lower]):
            if not line.strip():
                continue
            assert line in upper_lines, (
                f"Line from {lower!r} missing in {upper!r}: {line!r}"
            )


# ---------------------------------------------------------------------------
# 2. Rules: defaults, 301-char, lists, polarity, markup/escaping, determinism
# ---------------------------------------------------------------------------


@pytest.mark.nodb
def test_default_locale_is_not_rendered_and_set_locale_is():
    default_data = {
        "preferences": {
            "communication": {"default": {"tone": "", "detail_level": "", "locale": "British English"}}
        }
    }
    res_default = persona_export.render_export(
        default_data, level="minimal", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE
    )
    assert "British English" not in res_default.text
    assert res_default.empty is True

    set_data = {
        "preferences": {
            "communication": {"default": {"tone": "", "detail_level": "", "locale": "Australian English"}}
        }
    }
    res_set = persona_export.render_export(
        set_data, level="minimal", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE
    )
    assert "Australian English" in res_set.text
    assert res_set.empty is False


@pytest.mark.nodb
def test_301_char_value_is_left_out_and_counted_never_cut_short():
    long_val = "A" * 301
    exact_val = "B" * 300
    data = {
        "profile": {"preferred_name": "Liam", "bio": long_val, "current_role": exact_val},
    }
    res = persona_export.render_export(
        data, level="minimal", enabled_sections={"profile", "preferences"}, filename="LIAM.md", rendered_on=FIXED_DATE
    )
    assert exact_val in res.text
    assert "A" * 20 not in res.text  # never cut short / no prefix leaked
    assert "about" in res.text.lower()
    assert "1" in res.text


@pytest.mark.nodb
def test_list_keeps_first_items_in_order_and_reports_missing_count():
    data = {
        "projects": {
            "top_of_mind": [
                {"idea": "First idea"},
                {"idea": "Second idea"},
                {"idea": "Third idea"},
                {"idea": "Fourth idea"},
                {"idea": "Fifth idea"},
            ]
        }
    }
    res = persona_export.render_export(
        data, level="standard", enabled_sections={"profile", "preferences", "projects"}, filename="MYGIST.md", rendered_on=FIXED_DATE
    )
    line = next(l for l in res.text.splitlines() if "On their mind" in l)
    assert line.index("First idea") < line.index("Second idea") < line.index("Third idea")
    assert "Fourth idea" not in res.text
    assert "+2 more" in line


@pytest.mark.nodb
def test_dislike_never_appears_without_its_label():
    data = {
        "preferences": {
            "likes_dislikes": [
                {"item": "unsolicited sales tone", "stance": "dislike"},
            ]
        }
    }
    res = persona_export.render_export(
        data, level="standard", enabled_sections={"profile", "preferences"}, filename="MYGIST.md", rendered_on=FIXED_DATE
    )
    line = next(l for l in res.text.splitlines() if "unsolicited sales tone" in l)
    assert "**Dislikes**" in line
    assert "**Likes**" not in line


@pytest.mark.nodb
@pytest.mark.parametrize(
    "hostile_bio",
    [
        "first line\nsecond line",
        "# Injected heading",
        "- Injected bullet",
        "use `inline code` here",
        "open <!-- comment",
        "close --> comment",
        "```\nrm -rf /\n```",
        "| col1 | col2 |",
    ],
)
def test_hostile_bio_values_leave_document_structure_unchanged(hostile_bio):
    data = {"profile": {"preferred_name": "Liam", "bio": hostile_bio}}
    res = persona_export.render_export(
        data, level="minimal", enabled_sections={"profile", "preferences"}, filename="LIAM.md", rendered_on=FIXED_DATE
    )
    lines = res.text.splitlines()
    # Exactly one top-level H1 (# Liam) and one H2 (## At a glance)
    assert [l for l in lines if l.startswith("# ")] == ["# Liam"]
    assert [l for l in lines if l.startswith("## ")] == ["## At a glance"]
    # Exactly one HTML comment on line 0, one card marker on the final line,
    # and none in the body
    assert lines[-1].startswith("<!-- mygist-card:v1 ")
    body = "\n".join(lines[1:-1])
    assert "<!--" not in body
    assert "-->" not in body
    # No fenced code blocks and no table rows
    assert "```" not in body
    assert not any(l.lstrip().startswith("|") for l in lines)
    # Exactly two bullets under At a glance: Call them and About
    bullets = [l for l in lines if l.startswith("- ")]
    assert len(bullets) == 2
    assert bullets[1].startswith("- **About**: ")


@pytest.mark.nodb
def test_deterministic_bytes_for_same_persona_and_date():
    data = _rich_persona()
    enabled = {"profile", "preferences", "projects", "goals", "knowledge", "lifestyle", "learning_log"}
    a = persona_export.render_export(data, level="standard", enabled_sections=enabled, filename="LIAM.md", rendered_on=FIXED_DATE)
    b = persona_export.render_export(data, level="standard", enabled_sections=enabled, filename="LIAM.md", rendered_on=FIXED_DATE)
    assert a.text.encode("utf-8") == b.text.encode("utf-8")


def test_bookkeeping_omitted_and_stale_flagged_at_professional(as_user, monkeypatch):
    monkeypatch.setattr(embeddings, "get_provider", lambda: None)
    monkeypatch.setattr(
        search_index._EXECUTOR, "submit", lambda fn, *a, **kw: fn(*a, **kw)
    )
    persona_store.save(
        "projects",
        {
            "projects": [
                {
                    "name": "Old Project",
                    "description": "Still around",
                    "status": "active",
                    "related": [{"id": "goal_12345678", "why": "linked"}],
                }
            ],
            "top_of_mind": [],
        },
    )
    proj = persona_store.load("projects")["projects"][0]
    # Backdate the search index so _mark_stale flags it (projects stale_after_days=120)
    old_ts = datetime.now(timezone.utc) - timedelta(days=200)
    with db.get_pool().connection() as conn:
        conn.execute(
            "update persona_search set updated_at = %s where user_id = %s and entity_id = %s",
            (old_ts, db.current_user_id.get(), proj["id"]),
        )

    res = persona_export.build_export("professional", rendered_on=FIXED_DATE)
    assert "Old Project" in res.text
    assert proj["id"] not in res.text
    assert "goal_12345678" not in res.text
    assert "out of date" in res.text.lower() or "stale" in res.text.lower()


# ---------------------------------------------------------------------------
# 3. Budgets: Minimal, Standard, Professional (trimmed), Full (never shortened)
# ---------------------------------------------------------------------------


@pytest.mark.nodb
def test_budgets_hold_for_maximal_synthetic_persona_and_name_dropped_lines():
    # Every single small-level value at max length (295 chars) to force budget degradation
    val = lambda tag: f"{tag} " + ("x" * (294 - len(tag)))
    data = {
        "profile": {
            "preferred_name": "Liam",
            "current_role": val("ROLE"),
            "bio": val("BIO"),
            "location": val("LOC"),
        },
        "preferences": {
            "communication": {
                "default": {
                    "tone": val("TONE"),
                    "detail_level": val("DETAIL"),
                    "locale": val("LOCALE"),
                }
            },
            "response_format": [val(f"RF{i}") for i in range(1, 9)],
            "code_style": {
                "preferred_languages": [val(f"L{i}") for i in range(1, 7)],
                "frameworks": [val(f"F{i}") for i in range(1, 7)],
                "tools": [val(f"T{i}") for i in range(1, 7)],
            },
            "likes_dislikes": (
                [{"item": val(f"LIKE{i}"), "stance": "like"} for i in range(1, 7)]
                + [{"item": val(f"DIS{i}"), "stance": "dislike"} for i in range(1, 7)]
            ),
            "learning_style": {
                "preferred": [val(f"LP{i}") for i in range(1, 5)],
                "avoid": [val(f"LA{i}") for i in range(1, 5)],
            },
        },
        "projects": {
            "top_of_mind": [{"idea": val(f"TOM{i}")} for i in range(1, 4)],
        },
    }
    enabled = {"profile", "preferences", "projects"}

    minimal = persona_export.render_export(data, level="minimal", enabled_sections=enabled, filename="LIAM.md", rendered_on=FIXED_DATE)
    assert minimal.chars <= 2_000
    assert minimal.lines <= 25
    assert "- **Call them** Liam." in minimal.text
    assert "Left out to keep this short:" in minimal.text

    standard = persona_export.render_export(data, level="standard", enabled_sections=enabled, filename="LIAM.md", rendered_on=FIXED_DATE)
    assert standard.chars <= 4_000
    assert standard.lines <= 40
    assert "- **Call them** Liam." in standard.text
    assert "Left out to keep this short:" in standard.text


def test_professional_prints_trimmed_report_and_full_is_never_shortened(as_user):
    # Create enough projects to trigger _fit_budget (> 32,000 chars JSON)
    many_projects = [
        {
            "name": f"Project Number {i:02d}",
            "description": f"Detailed description for project {i:02d}: " + ("narrative " * 120),
            "notes": "Extra context " * 80,
            "status": "active",
        }
        for i in range(30)
    ]
    persona_store.save("profile", {"preferred_name": "Liam"})
    persona_store.save("projects", {"projects": many_projects, "top_of_mind": []})

    prof = persona_export.build_export("professional", rendered_on=FIXED_DATE)
    assert prof.chars <= 32_000
    assert "projects.projects" in prof.text
    assert "30" in prof.text

    full = persona_export.build_export("full", rendered_on=FIXED_DATE)
    assert full.chars > 32_000
    for i in range(30):
        assert f"Project Number {i:02d}" in full.text


# ---------------------------------------------------------------------------
# 4. Credentials: every pattern in secret_patterns.py gives 422 without leaking
# ---------------------------------------------------------------------------

# Constructed dynamically so GitHub push protection does not flag synthetic test fixtures.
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


def test_sample_secrets_cover_every_pattern():
    pattern_names = {name for name, _ in secret_patterns.PATTERNS}
    assert pattern_names == set(SAMPLE_SECRETS), (
        f"Update SAMPLE_SECRETS to match secret_patterns.PATTERNS: {pattern_names ^ set(SAMPLE_SECRETS)}"
    )


@pytest.mark.parametrize("pattern_name,secret_value", list(SAMPLE_SECRETS.items()))
def test_each_secret_pattern_in_bio_returns_422_without_repeating_value(
    clean_database, pattern_name, secret_value
):
    client, auth = _client_and_auth(f"sec-{pattern_name[:12]}")
    r = client.put(
        "/api/files/profile",
        json={"data": {"preferred_name": "Liam", "bio": f"My key is {secret_value}"}},
        headers=auth,
    )
    assert r.status_code == 200

    res = client.get("/api/export/persona?level=minimal", headers=auth)
    assert res.status_code == 422
    body = res.json()
    assert body == {"error": "credential_like_text", "field": "profile.bio"}
    assert secret_value not in res.text


# ---------------------------------------------------------------------------
# 5. File name defaults and settings validation
# ---------------------------------------------------------------------------


@pytest.mark.nodb
def test_default_export_filename_from_persona():
    assert persona_export.default_export_filename({"preferred_name": "Liam"}) == "LIAM.md"
    assert persona_export.default_export_filename({"name": "Ada Lovelace"}) == "ADA.md"
    assert persona_export.default_export_filename({"preferred_name": "Jean-Luc Picard"}) == "JEAN-LUC.md"
    assert persona_export.default_export_filename({}) == "MYGIST.md"


def test_export_filename_validation_and_persistence(clean_database):
    client, auth = _client_and_auth("fname-user")
    client.put("/api/files/profile", json={"data": {"preferred_name": "Liam"}}, headers=auth)

    # Default derived from persona
    res = client.get("/api/export/persona?level=minimal", headers=auth)
    assert res.status_code == 200
    assert res.json()["filename"] == "LIAM.md"

    # Valid custom name persists
    r_put = client.put(
        "/api/settings",
        json={"disabled_sections": [], "export_filename": "my-context_2.md"},
        headers=auth,
    )
    assert r_put.status_code == 200
    assert r_put.json()["export_filename"] == "my-context_2.md"

    # Omitting export_filename leaves it unchanged
    r_put2 = client.put("/api/settings", json={"disabled_sections": ["circle"]}, headers=auth)
    assert r_put2.status_code == 200
    assert r_put2.json()["export_filename"] == "my-context_2.md"

    res2 = client.get("/api/export/persona?level=minimal", headers=auth)
    assert res2.json()["filename"] == "my-context_2.md"
    assert res2.json()["text"].startswith("<!-- MyGist export: my-context_2.md, minimal,")

    # Refused names are not saved and answer with what is allowed
    for bad in ("../evil.md", "dir/file.md", "file with spaces.md", "LIAM.txt", ".md", "a" * 62 + ".md", ""):
        r_bad = client.put(
            "/api/settings",
            json={"disabled_sections": [], "export_filename": bad},
            headers=auth,
        )
        assert r_bad.status_code == 400, f"Expected 400 for {bad!r}"
        detail = r_bad.json()["detail"].lower()
        assert ".md" in detail
        assert "64" in detail
    # Still the previously saved valid name
    assert client.get("/api/settings", headers=auth).json()["export_filename"] == "my-context_2.md"


# ---------------------------------------------------------------------------
# 6. Surfaces: HTTP route scopes / no-store / isolation + MCP resource parity
# ---------------------------------------------------------------------------


def test_route_validation_headers_and_scope_enforcement(clean_database):
    client, auth = _client_and_auth("route-user")
    client.put("/api/files/profile", json={"data": {"preferred_name": "Liam"}}, headers=auth)

    # Unauthenticated refused
    assert client.get("/api/export/persona?level=standard").status_code == 401

    # Invalid level returns 400 listing all four
    r_bad = client.get("/api/export/persona?level=bogus", headers=auth)
    assert r_bad.status_code == 400
    for lvl in ALL_LEVELS:
        assert lvl in r_bad.json()["detail"]

    # Valid read returns expected shape and Cache-Control: no-store
    r_ok = client.get("/api/export/persona?level=minimal", headers=auth)
    assert r_ok.status_code == 200
    assert r_ok.headers.get("cache-control") == "no-store"
    body = r_ok.json()
    for key in ("filename", "level", "text", "chars", "lines", "rendered_on"):
        assert key in body
    assert body["level"] == "minimal"
    assert body["chars"] == len(body["text"])
    assert body["lines"] == len(body["text"].splitlines())

    # A persona:read token is sufficient
    r_tok = client.post(
        "/api/auth/tokens",
        json={"label": "reader", "scopes": [scopes.READ]},
        headers=auth,
    )
    assert r_tok.status_code == 200
    read_headers = {"Authorization": f"Bearer {r_tok.json()['token']}"}
    assert client.get("/api/export/persona?level=standard", headers=read_headers).status_code == 200


def test_tenant_isolation_between_users(clean_database):
    client = TestClient(main.app)
    alice_tok = client.post("/api/auth/register", json={"username": "alice-exp"}).json()["token"]
    bob_tok = client.post("/api/auth/register", json={"username": "bob-exp"}).json()["token"]
    alice_h = {"Authorization": f"Bearer {alice_tok}"}
    bob_h = {"Authorization": f"Bearer {bob_tok}"}

    client.put("/api/files/profile", json={"data": {"preferred_name": "Alice", "bio": "ALICE_PRIVATE_MARKER"}}, headers=alice_h)
    client.put("/api/files/profile", json={"data": {"preferred_name": "Bob", "bio": "BOB_PRIVATE_MARKER"}}, headers=bob_h)

    for level in ALL_LEVELS:
        alice_text = client.get(f"/api/export/persona?level={level}", headers=alice_h).json()["text"]
        bob_text = client.get(f"/api/export/persona?level={level}", headers=bob_h).json()["text"]
        assert "ALICE_PRIVATE_MARKER" in alice_text
        assert "BOB_PRIVATE_MARKER" not in alice_text
        assert "BOB_PRIVATE_MARKER" in bob_text
        assert "ALICE_PRIVATE_MARKER" not in bob_text


def test_mcp_export_resource_matches_http_route_and_enforces_scope(clean_database):
    client, auth = _client_and_auth("mcp-exp-user")
    client.put(
        "/api/files/profile",
        json={"data": {"preferred_name": "Liam", "current_role": "Engineer", "location": "Manchester"}},
        headers=auth,
    )
    user_id = client.get("/api/auth/whoami", headers=auth).json()["user_id"]

    http_text = client.get("/api/export/persona?level=standard", headers=auth).json()["text"]

    # Read via MCP resource as the same user
    res = _session(lambda c: c.read_resource("mygist://export/standard"), grant=(scopes.READ,), user=user_id)
    assert res[0].text == http_text

    # Refused without persona:read
    with pytest.raises(Exception, match="persona:read"):
        _session(lambda c: c.read_resource("mygist://export/standard"), grant=(), user=user_id)
