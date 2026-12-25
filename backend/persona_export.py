"""Multi-level personal context export to portable Markdown (`NAME.md`).

Pure renderer + read-path loader for MYGIST-1. No model is involved: stored
fields are rendered deterministically through a fixed template at one of four
nested levels (`minimal`, `standard`, `professional`, `full`).

Never exported at any level: `circle`, `profile.contact`, `profile.nationality`,
disabled sections, pack defaults, instance addresses/usernames/tokens, and any
value matching `secret_patterns`.
"""
from __future__ import annotations

import copy
import re
from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Any, Optional

import secret_patterns
import sections

LEVELS: tuple[str, ...] = ("minimal", "standard", "professional", "full")
CARD_SCHEMA = "mygist-card/v1"

MAX_VALUE_CHARS = 300
BUDGETS: dict[str, tuple[int, int]] = {
    "minimal": (2_000, 25),
    "standard": (4_000, 40),
}

NEVER_EXPORTED_SECTIONS: frozenset[str] = frozenset({"circle"})
NEVER_EXPORTED_PROFILE_FIELDS: frozenset[str] = frozenset({"contact", "nationality"})

# Storage/read-path metadata that must never appear in an exported document.
BOOKKEEPING_KEYS: frozenset[str] = frozenset({
    "id",
    "updated_at",
    "created_at",
    "timestamp",
    "added_date",
    "last_updated",
    "related",
    "_meta",
    "stale",
})

# Filename validation rules shared with settings_store.
EXPORT_FILENAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*\.md$")
MAX_EXPORT_FILENAME_LEN = 64
EXPORT_FILENAME_RULE_MSG = (
    "export_filename must be 1 to 64 characters long, end in .md, and use only "
    "letters, digits, hyphens, underscores, and dots (no slashes or '..')."
)

_LEADING_LIST_RE = re.compile(r"^([-+]|(\d+)\.)(?=\s|$)")

_TITLE_CANDIDATES = (
    "name",
    "title",
    "company",
    "institution",
    "topic",
    "idea",
    "mood",
    "item",
)

_FIELD_LABELS: dict[str, str] = {
    "degree_level": "Degree",
    "field_of_study": "Field of study",
    "start_year": "Start year",
    "end_year": "End year",
    "activities_involved": "Activities",
    "target_date": "Target date",
    "skill_level": "Skill level",
    "key_decisions": "Key decisions",
    "followup_items": "Follow-up items",
    "detail_level": "Detail level",
    "specs": "Details",
}


class CredentialLikeTextError(Exception):
    """Raised when an exported field matches a credential pattern.

    Carries only the field name -- never the matched text.
    """

    def __init__(self, field: str) -> None:
        self.field = field
        super().__init__(f"credential_like_text:{field}")


@dataclass(frozen=True)
class ExportResult:
    filename: str
    level: str
    text: str
    chars: int
    lines: int
    rendered_on: str
    empty: bool


# ---------------------------------------------------------------------------
# Filename validation and default derivation
# ---------------------------------------------------------------------------


def is_valid_export_filename(name: Any) -> bool:
    if not isinstance(name, str):
        return False
    if not (1 <= len(name) <= MAX_EXPORT_FILENAME_LEN):
        return False
    if ".." in name:
        return False
    return bool(EXPORT_FILENAME_RE.match(name))


def default_export_filename(profile: Optional[dict]) -> str:
    """First word of preferred_name (or name) in capitals + '.md', else MYGIST.md."""
    if not isinstance(profile, dict):
        return "MYGIST.md"
    raw = (profile.get("preferred_name") or "").strip() or (profile.get("name") or "").strip()
    if not raw:
        return "MYGIST.md"
    first_word = raw.split()[0]
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "", first_word)
    cleaned = re.sub(r"\.{2,}", ".", cleaned).strip("._-")
    if not cleaned:
        return "MYGIST.md"
    stem = cleaned[: MAX_EXPORT_FILENAME_LEN - 3].upper()
    candidate = f"{stem}.md"
    return candidate if is_valid_export_filename(candidate) else "MYGIST.md"


# ---------------------------------------------------------------------------
# Sanitization & secret scanning
# ---------------------------------------------------------------------------


def _collapse_ws(value: str) -> str:
    """Collapse line breaks to single spaces and trim outer whitespace."""
    return re.sub(r"[\r\n]+", " ", value).strip()


def _sanitize_inline(value: str) -> str:
    """Keep a value on one line and make Markdown/HTML markup inert."""
    s = _collapse_ws(value)
    if not s:
        return ""
    s = s.replace("\\", "\\\\")
    s = s.replace("<", "&lt;").replace(">", "&gt;")
    s = s.replace("`", "\\`")
    s = s.replace("|", "\\|")
    s = s.replace("#", "\\#")
    s = s.replace("~", "\\~")
    s = s.replace("*", "\\*")
    m = _LEADING_LIST_RE.match(s)
    if m:
        if m.group(2) is not None:
            s = f"{m.group(2)}\\.{s[m.end():]}"
        else:
            s = f"\\{m.group(1)}{s[1:]}"
    return s


def _check_secret_str(value: Any, field: str) -> None:
    if isinstance(value, str) and value and secret_patterns.match_secret(value):
        raise CredentialLikeTextError(field)


def _scan_for_secrets(obj: Any, field: str) -> None:
    if isinstance(obj, str):
        _check_secret_str(obj, field)
    elif isinstance(obj, list):
        for item in obj:
            _scan_for_secrets(item, field)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if k in BOOKKEEPING_KEYS:
                continue
            _scan_for_secrets(v, field)


def _format_date(d: date) -> str:
    return f"{d.day} {d.strftime('%B %Y')}"


def _default_locale() -> str:
    prefs_spec = sections.SECTION_REGISTRY.get("preferences")
    if prefs_spec is None:
        return "British English"
    return (
        prefs_spec.default.get("communication", {})
        .get("default", {})
        .get("locale", "")
    )


def _is_pack_default(section_key: str, path: tuple[str, ...], value: str) -> bool:
    spec = sections.SECTION_REGISTRY.get(section_key)
    if spec is None:
        return False
    cur: Any = spec.default
    for part in path:
        if not isinstance(cur, dict) or part not in cur:
            return False
        cur = cur[part]
    return isinstance(cur, str) and value.strip() == cur.strip()


def _strip_excluded(data: dict, enabled_sections: set[str]) -> dict:
    """Remove disabled sections, `circle`, `profile.contact`, and `profile.nationality`."""
    cleaned: dict[str, Any] = {}
    for key, val in data.items():
        if key in NEVER_EXPORTED_SECTIONS:
            continue
        if key not in enabled_sections:
            continue
        if not isinstance(val, dict):
            continue
        if key == "profile":
            cleaned[key] = {
                fk: copy.deepcopy(fv)
                for fk, fv in val.items()
                if fk not in NEVER_EXPORTED_PROFILE_FIELDS
            }
        else:
            cleaned[key] = copy.deepcopy(val)
    return cleaned


# ---------------------------------------------------------------------------
# Small-level helpers (Minimal and Standard)
# ---------------------------------------------------------------------------


def _take_scalar(
    raw: Any,
    *,
    section_key: str,
    path: tuple[str, ...],
    field_name: str,
    label_for_omitted: str,
    long_omitted: list[str],
) -> Optional[str]:
    if not isinstance(raw, str):
        return None
    collapsed = _collapse_ws(raw)
    if not collapsed:
        return None
    if _is_pack_default(section_key, path, collapsed):
        return None
    _check_secret_str(raw, field_name)
    if len(collapsed) > MAX_VALUE_CHARS:
        long_omitted.append(f"{label_for_omitted} (1 over {MAX_VALUE_CHARS} characters)")
        return None
    return _sanitize_inline(collapsed)


def _take_list_strings(
    items: Any,
    *,
    limit: int,
    field_name: str,
) -> tuple[list[str], int]:
    """Keep up to `limit` non-empty strings <= 300 chars; return (kept, omitted_count)."""
    if not isinstance(items, list):
        return [], 0
    kept: list[str] = []
    omitted = 0
    for item in items:
        if not isinstance(item, str):
            continue
        collapsed = _collapse_ws(item)
        if not collapsed:
            continue
        _check_secret_str(item, field_name)
        if len(collapsed) > MAX_VALUE_CHARS:
            omitted += 1
            continue
        if len(kept) < limit:
            kept.append(_sanitize_inline(collapsed))
        else:
            omitted += 1
    return kept, omitted


def _join_with_more(items: list[str], omitted: int) -> str:
    joined = "; ".join(items)
    if omitted > 0:
        return f"{joined} (+{omitted} more)"
    return joined


def _end_sentence(text: str) -> str:
    if not text:
        return text
    if text[-1] in ".!?":
        return text
    return f"{text}."


# ---------------------------------------------------------------------------
# Larger-level helpers (Professional and Full)
# ---------------------------------------------------------------------------


def _label_for_key(key: str) -> str:
    if key in _FIELD_LABELS:
        return _FIELD_LABELS[key]
    return key.replace("_", " ").capitalize()


def _format_nested_dict(item: dict) -> str:
    # specs: {name, value}
    if "name" in item and "value" in item and len(item) <= 3:
        n = _sanitize_inline(str(item.get("name") or ""))
        v = _sanitize_inline(str(item.get("value") or ""))
        if n and v:
            return f"{n}: {v}"
        return n or v
    title = ""
    used: set[str] = set()
    for tk in ("name", "title"):
        if item.get(tk):
            title = _sanitize_inline(str(item[tk]))
            used.add(tk)
            break
    extras: list[str] = []
    for k, v in item.items():
        if k in used or k in BOOKKEEPING_KEYS or v in (None, "", [], {}):
            continue
        if isinstance(v, list):
            parts = [_sanitize_inline(str(x)) for x in v if isinstance(x, str) and x.strip()]
            if parts:
                extras.append(", ".join(parts))
        elif isinstance(v, str) and v.strip():
            extras.append(_sanitize_inline(v))
    if title and extras:
        return f"{title} ({'; '.join(extras)})"
    return title or "; ".join(extras)


def _format_field_value(val: Any) -> Optional[str]:
    if val is None or val == "" or val == [] or val == {}:
        return None
    if isinstance(val, bool):
        return "yes" if val else None
    if isinstance(val, (int, float)):
        return str(val)
    if isinstance(val, str):
        s = _sanitize_inline(val)
        return s or None
    if isinstance(val, list):
        parts: list[str] = []
        for el in val:
            if isinstance(el, str):
                s = _sanitize_inline(el)
                if s:
                    parts.append(s)
            elif isinstance(el, dict):
                s = _format_nested_dict(el)
                if s:
                    parts.append(s)
        return "; ".join(parts) if parts else None
    if isinstance(val, dict):
        s = _format_nested_dict(val)
        return s or None
    return _sanitize_inline(str(val)) or None


def _render_entry_list(
    heading: str,
    entries: Any,
    *,
    field_path: str,
    title_key: Optional[str] = None,
    field_order: Optional[tuple[str, ...]] = None,
) -> list[str]:
    if not isinstance(entries, list) or not entries:
        return []
    _scan_for_secrets(entries, field_path)
    lines: list[str] = []
    for entry in entries:
        if isinstance(entry, str):
            s = _sanitize_inline(entry)
            if s:
                lines.append(f"- {s}")
            continue
        if not isinstance(entry, dict):
            continue

        t_key: Optional[str] = None
        if title_key and entry.get(title_key):
            t_key = title_key
        else:
            for cand in _TITLE_CANDIDATES:
                if entry.get(cand):
                    t_key = cand
                    break

        title_text = _sanitize_inline(str(entry[t_key])) if t_key else ""
        if not title_text:
            continue

        lines.append(f"- **{title_text}**")
        keys: list[str] = []
        if field_order:
            for k in field_order:
                if k in entry and k != t_key and k not in BOOKKEEPING_KEYS:
                    keys.append(k)
        for k in entry:
            if k not in keys and k != t_key and k not in BOOKKEEPING_KEYS:
                keys.append(k)

        for k in keys:
            formatted = _format_field_value(entry.get(k))
            if formatted is not None:
                lines.append(f"  - {_label_for_key(k)}: {formatted}")

        if entry.get("stale") is True:
            lines.append("  - Note: this entry may be out of date.")

    if not lines:
        return []
    return [f"## {heading}", "", *lines]


def _render_string_list_section(heading: str, items: Any, *, field_path: str) -> list[str]:
    if not isinstance(items, list) or not items:
        return []
    _scan_for_secrets(items, field_path)
    lines = [
        f"- {_sanitize_inline(x)}"
        for x in items
        if isinstance(x, str) and _collapse_ws(x)
    ]
    if not lines:
        return []
    return [f"## {heading}", "", *lines]


def _render_wellness(wellness: Any) -> list[str]:
    if not isinstance(wellness, dict):
        return []
    _scan_for_secrets(wellness, "lifestyle.wellness")
    lines: list[str] = []
    sleep = wellness.get("sleep")
    if isinstance(sleep, dict):
        for day_key, label in (("weekday", "Weekday sleep"), ("weekend", "Weekend sleep")):
            sub = sleep.get(day_key)
            if isinstance(sub, dict):
                bed = _sanitize_inline(str(sub.get("bedtime") or ""))
                wake = _sanitize_inline(str(sub.get("wakeup") or ""))
                if bed or wake:
                    parts = []
                    if bed:
                        parts.append(f"bedtime {bed}")
                    if wake:
                        parts.append(f"wakeup {wake}")
                    lines.append(f"- **{label}**: {', '.join(parts)}")
    peaks = wellness.get("energy_peaks")
    if isinstance(peaks, list):
        clean_peaks = [_sanitize_inline(x) for x in peaks if isinstance(x, str) and _collapse_ws(x)]
        if clean_peaks:
            lines.append(f"- **Energy peaks**: {'; '.join(clean_peaks)}")
    triggers = wellness.get("stress_triggers")
    if isinstance(triggers, list):
        clean_triggers = [_sanitize_inline(x) for x in triggers if isinstance(x, str) and _collapse_ws(x)]
        if clean_triggers:
            lines.append(f"- **Stress triggers**: {'; '.join(clean_triggers)}")
    if not lines:
        return []
    return ["## Wellness", "", *lines]


def _format_trimmed_line(trimmed: dict) -> Optional[str]:
    if not isinstance(trimmed, dict) or not trimmed:
        return None
    parts: list[str] = []
    for key, info in trimmed.items():
        if not isinstance(info, dict):
            continue
        shown = info.get("shown", 0)
        total = info.get("total", 0)
        detail = info.get("detail")
        more = info.get("more")
        desc = f"{shown} of {total} shown"
        if detail == "titles" and shown:
            desc += ", titles only"
        if more:
            desc += f"; {more}"
        parts.append(f"{key} ({desc})")
    if not parts:
        return None
    return f"Shortened to fit 32,000 characters: {'; '.join(parts)}."


# ---------------------------------------------------------------------------
# Core pure renderer
# ---------------------------------------------------------------------------


def render_export(
    data: dict,
    *,
    level: str,
    enabled_sections: set[str],
    filename: str,
    rendered_on: Optional[date] = None,
    trimmed: Optional[dict] = None,
) -> ExportResult:
    """Render persona `data` to Markdown at `level`."""
    if level not in LEVELS:
        raise ValueError(f"Unknown export level '{level}'. Valid levels: {', '.join(LEVELS)}")

    day = rendered_on or datetime.now(timezone.utc).date()
    date_str = _format_date(day)
    clean = _strip_excluded(data, enabled_sections)

    profile = clean.get("profile") if isinstance(clean.get("profile"), dict) else {}
    prefs = clean.get("preferences") if isinstance(clean.get("preferences"), dict) else {}
    projects_sec = clean.get("projects") if isinstance(clean.get("projects"), dict) else {}

    long_omitted: list[str] = []

    # --- Minimal fields ---
    preferred_raw = profile.get("preferred_name")
    name_raw = profile.get("name")
    if isinstance(preferred_raw, str) and _collapse_ws(preferred_raw):
        display_name = _take_scalar(
            preferred_raw,
            section_key="profile",
            path=("preferred_name",),
            field_name="profile.preferred_name",
            label_for_omitted="call them",
            long_omitted=long_omitted,
        )
    else:
        display_name = _take_scalar(
            name_raw,
            section_key="profile",
            path=("name",),
            field_name="profile.name",
            label_for_omitted="call them",
            long_omitted=long_omitted,
        )

    role_val = _take_scalar(
        profile.get("current_role"),
        section_key="profile",
        path=("current_role",),
        field_name="profile.current_role",
        label_for_omitted="role",
        long_omitted=long_omitted,
    )
    bio_val = _take_scalar(
        profile.get("bio"),
        section_key="profile",
        path=("bio",),
        field_name="profile.bio",
        label_for_omitted="about",
        long_omitted=long_omitted,
    )

    comm_default = (
        prefs.get("communication", {}).get("default", {})
        if isinstance(prefs.get("communication"), dict)
        else {}
    )
    if not isinstance(comm_default, dict):
        comm_default = {}

    how_to_write: list[str] = []
    tone_val = _take_scalar(
        comm_default.get("tone"),
        section_key="preferences",
        path=("communication", "default", "tone"),
        field_name="preferences.communication.default.tone",
        label_for_omitted="tone",
        long_omitted=long_omitted,
    )
    if tone_val:
        how_to_write.append(tone_val)

    detail_val = _take_scalar(
        comm_default.get("detail_level"),
        section_key="preferences",
        path=("communication", "default", "detail_level"),
        field_name="preferences.communication.default.detail_level",
        label_for_omitted="detail level",
        long_omitted=long_omitted,
    )
    if detail_val:
        how_to_write.append(detail_val)

    locale_val = _take_scalar(
        comm_default.get("locale"),
        section_key="preferences",
        path=("communication", "default", "locale"),
        field_name="preferences.communication.default.locale",
        label_for_omitted="locale",
        long_omitted=long_omitted,
    )
    if locale_val:
        how_to_write.append(locale_val)

    rf_limit = 5 if level == "minimal" else 8
    rf_kept, rf_omitted = _take_list_strings(
        prefs.get("response_format"),
        limit=rf_limit,
        field_name="preferences.response_format",
    )
    if rf_kept:
        if rf_omitted > 0:
            rf_kept[-1] = f"{rf_kept[-1]} (+{rf_omitted} more)"
        how_to_write.extend(rf_kept)
    elif rf_omitted > 0:
        long_omitted.append(f"response format ({rf_omitted} over {MAX_VALUE_CHARS} characters)")

    # --- Standard fields ---
    based_in_val: Optional[str] = None
    stack_line: Optional[str] = None
    likes_dislikes_line: Optional[str] = None
    learning_line: Optional[str] = None
    on_their_mind_line: Optional[str] = None
    stack_omitted = 0
    likes_om = 0
    dislikes_om = 0
    lp_om = 0
    la_om = 0

    if level in ("standard", "professional", "full"):
        based_in_val = _take_scalar(
            profile.get("location"),
            section_key="profile",
            path=("location",),
            field_name="profile.location",
            label_for_omitted="based in",
            long_omitted=long_omitted,
        )

        code_style = prefs.get("code_style") if isinstance(prefs.get("code_style"), dict) else {}
        stack_items: list[str] = []
        stack_omitted = 0
        for subkey in ("preferred_languages", "frameworks", "tools"):
            k, o = _take_list_strings(
                code_style.get(subkey),
                limit=6,
                field_name=f"preferences.code_style.{subkey}",
            )
            stack_items.extend(k)
            stack_omitted += o
        if stack_items:
            stack_line = f"- **Stack**: {_end_sentence(_join_with_more(stack_items, stack_omitted))}"
        elif stack_omitted > 0:
            long_omitted.append(f"stack ({stack_omitted} over {MAX_VALUE_CHARS} characters)")

        raw_ld = prefs.get("likes_dislikes")
        if isinstance(raw_ld, list):
            likes_raw: list[str] = []
            dislikes_raw: list[str] = []
            for entry in raw_ld:
                if not isinstance(entry, dict):
                    continue
                item_text = entry.get("item")
                if not isinstance(item_text, str) or not _collapse_ws(item_text):
                    continue
                stance = (entry.get("stance") or "like").strip().lower()
                if stance == "dislike":
                    dislikes_raw.append(item_text)
                else:
                    likes_raw.append(item_text)
            likes_kept, likes_om = _take_list_strings(
                likes_raw, limit=6, field_name="preferences.likes_dislikes"
            )
            dislikes_kept, dislikes_om = _take_list_strings(
                dislikes_raw, limit=6, field_name="preferences.likes_dislikes"
            )
            ld_parts: list[str] = []
            if likes_kept:
                ld_parts.append(f"**Likes** {_end_sentence(_join_with_more(likes_kept, likes_om))}")
            if dislikes_kept:
                ld_parts.append(f"**Dislikes** {_end_sentence(_join_with_more(dislikes_kept, dislikes_om))}")
            if ld_parts:
                likes_dislikes_line = f"- {' '.join(ld_parts)}"
            elif likes_om + dislikes_om > 0:
                long_omitted.append(
                    f"likes and dislikes ({likes_om + dislikes_om} over {MAX_VALUE_CHARS} characters)"
                )

        ls = prefs.get("learning_style") if isinstance(prefs.get("learning_style"), dict) else {}
        lp_kept, lp_om = _take_list_strings(
            ls.get("preferred"), limit=4, field_name="preferences.learning_style.preferred"
        )
        la_kept, la_om = _take_list_strings(
            ls.get("avoid"), limit=4, field_name="preferences.learning_style.avoid"
        )
        learn_parts: list[str] = []
        if lp_kept:
            learn_parts.append(_end_sentence(_join_with_more(lp_kept, lp_om)))
        if la_kept:
            learn_parts.append(f"Not {_end_sentence(_join_with_more(la_kept, la_om))}")
        if learn_parts:
            learning_line = f"- **How they like to learn**: {' '.join(learn_parts)}"
        elif lp_om + la_om > 0:
            long_omitted.append(
                f"how they like to learn ({lp_om + la_om} over {MAX_VALUE_CHARS} characters)"
            )

        if "projects" in clean:
            raw_tom = projects_sec.get("top_of_mind")
            tom_ideas = [
                e.get("idea")
                for e in (raw_tom if isinstance(raw_tom, list) else [])
                if isinstance(e, dict) and isinstance(e.get("idea"), str)
            ]
            tom_kept, tom_om = _take_list_strings(
                tom_ideas, limit=3, field_name="projects.top_of_mind"
            )
            if tom_kept:
                on_their_mind_line = (
                    f"- **On their mind**: {_end_sentence(_join_with_more(tom_kept, tom_om))}"
                )
            elif tom_om > 0:
                long_omitted.append(
                    f"on their mind ({tom_om} over {MAX_VALUE_CHARS} characters)"
                )

    # --- Header & footer builders ---
    title_heading = f"# {display_name}" if display_name else "# Persona"
    possessive = f"{display_name}'s" if display_name else "this"
    header_lines = [
        f"<!-- MyGist export: {filename}, {level}, {date_str} -->",
        title_heading,
        "",
        (
            f"Written by MyGist on {date_str} from {possessive} persona, "
            f"at the {level} level. It is a copy, so it can be out of date."
        ),
    ]
    footer_line = (
        f"The rest of {possessive} persona is in MyGist. If the `mygist` MCP server "
        "is connected, `search_context` and `get_entity` read it, and `get_context` "
        "gives an overview. This copy does not need to be read again for what it "
        "already says."
    )

    # --- Assemble small-level document (with budget degradation for minimal/standard) ---
    slots: dict[str, Any] = {
        "call_them": f"- **Call them** {_end_sentence(display_name)}" if display_name else None,
        "role": f"- **Role**: {_end_sentence(role_val)}" if role_val else None,
        "about": f"- **About**: {bio_val}" if bio_val else None,
        "how_to_write": list(how_to_write),
        "based_in": f"- **Based in**: {_end_sentence(based_in_val)}" if based_in_val else None,
        "stack": stack_line,
        "likes_dislikes": likes_dislikes_line,
        "learning": learning_line,
        "on_their_mind": on_their_mind_line,
    }

    # --- Larger-level extra sections ---
    extra_blocks: list[list[str]] = []

    if level in ("professional", "full"):
        # Personal information extras (organisation, plus any >300-char scalar omitted above)
        pi_lines: list[str] = []
        org_raw = profile.get("organisation")
        if isinstance(org_raw, str) and _collapse_ws(org_raw):
            _check_secret_str(org_raw, "profile.organisation")
            pi_lines.append(f"- **Organisation**: {_sanitize_inline(org_raw)}")
        for raw_key, slot_key, label, fpath in (
            ("current_role", "role", "Role", "profile.current_role"),
            ("bio", "about", "About", "profile.bio"),
            ("location", "based_in", "Based in", "profile.location"),
        ):
            raw_v = profile.get(raw_key)
            if isinstance(raw_v, str) and len(_collapse_ws(raw_v)) > MAX_VALUE_CHARS and slots[slot_key] is None:
                _check_secret_str(raw_v, fpath)
                pi_lines.append(f"- **{label}**: {_sanitize_inline(raw_v)}")
        if pi_lines:
            extra_blocks.append(["## Personal information", "", *pi_lines])

        extra_blocks.append(
            _render_entry_list(
                "Languages",
                profile.get("languages_spoken"),
                field_path="profile.languages_spoken",
                title_key="name",
                field_order=("fluency",),
            )
        )
        extra_blocks.append(
            _render_entry_list(
                "Work experience",
                profile.get("work_experience"),
                field_path="profile.work_experience",
                title_key="company",
                field_order=("role", "type", "period", "location", "description", "skills", "highlights"),
            )
        )
        extra_blocks.append(
            _render_entry_list(
                "Education",
                profile.get("education"),
                field_path="profile.education",
                title_key="institution",
                field_order=(
                    "degree_level",
                    "field_of_study",
                    "start_year",
                    "end_year",
                    "status",
                    "highlights",
                    "coursework",
                    "clubs",
                ),
            )
        )

        knowledge_sec = clean.get("knowledge") if isinstance(clean.get("knowledge"), dict) else {}
        if knowledge_sec:
            extra_blocks.append(
                _render_entry_list(
                    "Skills & domains",
                    knowledge_sec.get("domains"),
                    field_path="knowledge.domains",
                    title_key="name",
                    field_order=("level", "notes", "references"),
                )
            )

        if projects_sec:
            extra_blocks.append(
                _render_entry_list(
                    "Projects",
                    projects_sec.get("projects"),
                    field_path="projects.projects",
                    title_key="name",
                    field_order=("status", "description", "notes", "tags", "highlights", "references"),
                )
            )
            extra_blocks.append(
                _render_entry_list(
                    "Top of mind",
                    projects_sec.get("top_of_mind"),
                    field_path="projects.top_of_mind",
                    title_key="idea",
                    field_order=("note",),
                )
            )

        goals_sec = clean.get("goals") if isinstance(clean.get("goals"), dict) else {}
        if goals_sec:
            extra_blocks.append(
                _render_entry_list(
                    "Goals",
                    goals_sec.get("goals"),
                    field_path="goals.goals",
                    title_key="title",
                    field_order=("type", "status", "target_date", "why", "notes"),
                )
            )

        inv_sec = clean.get("inventory") if isinstance(clean.get("inventory"), dict) else {}
        if inv_sec:
            extra_blocks.append(
                _render_entry_list(
                    "Inventory",
                    inv_sec.get("items"),
                    field_path="inventory.items",
                    title_key="name",
                    field_order=("category", "status", "notes", "specs"),
                )
            )

    if level == "full":
        # Full is never shortened: include any preference values that were capped
        # or omitted over 300 chars in the small-level summary above.
        pref_overflow: list[str] = []
        for subkey, label in (("tone", "Tone"), ("detail_level", "Detail level"), ("locale", "Locale")):
            raw_v = comm_default.get(subkey)
            if (
                isinstance(raw_v, str)
                and len(_collapse_ws(raw_v)) > MAX_VALUE_CHARS
                and not _is_pack_default("preferences", ("communication", "default", subkey), raw_v)
            ):
                _check_secret_str(raw_v, f"preferences.communication.default.{subkey}")
                pref_overflow.append(f"- **{label}**: {_sanitize_inline(raw_v)}")
        if rf_omitted > 0 and isinstance(prefs.get("response_format"), list):
            full_rf = [_sanitize_inline(x) for x in prefs["response_format"] if isinstance(x, str) and _collapse_ws(x)]
            if full_rf:
                pref_overflow.append(f"- **Response format**: {'; '.join(full_rf)}")
        if stack_omitted > 0 and isinstance(prefs.get("code_style"), dict):
            cs = prefs["code_style"]
            for subkey, label in (
                ("preferred_languages", "Preferred languages"),
                ("frameworks", "Frameworks"),
                ("tools", "Tools"),
            ):
                vals = [_sanitize_inline(x) for x in (cs.get(subkey) or []) if isinstance(x, str) and _collapse_ws(x)]
                if vals:
                    pref_overflow.append(f"- **{label}**: {'; '.join(vals)}")
        if isinstance(prefs.get("likes_dislikes"), list) and (likes_om + dislikes_om > 0):
            all_likes = [
                _sanitize_inline(e["item"])
                for e in prefs["likes_dislikes"]
                if isinstance(e, dict) and isinstance(e.get("item"), str) and _collapse_ws(e["item"]) and (e.get("stance") or "like").strip().lower() != "dislike"
            ]
            all_dislikes = [
                _sanitize_inline(e["item"])
                for e in prefs["likes_dislikes"]
                if isinstance(e, dict) and isinstance(e.get("item"), str) and _collapse_ws(e["item"]) and (e.get("stance") or "like").strip().lower() == "dislike"
            ]
            if all_likes:
                pref_overflow.append(f"- **Likes**: {'; '.join(all_likes)}")
            if all_dislikes:
                pref_overflow.append(f"- **Dislikes**: {'; '.join(all_dislikes)}")
        if isinstance(prefs.get("learning_style"), dict) and (lp_om + la_om > 0):
            ls_full = prefs["learning_style"]
            p_all = [_sanitize_inline(x) for x in (ls_full.get("preferred") or []) if isinstance(x, str) and _collapse_ws(x)]
            a_all = [_sanitize_inline(x) for x in (ls_full.get("avoid") or []) if isinstance(x, str) and _collapse_ws(x)]
            if p_all:
                pref_overflow.append(f"- **Preferred learning methods**: {'; '.join(p_all)}")
            if a_all:
                pref_overflow.append(f"- **Learning methods to avoid**: {'; '.join(a_all)}")
        if pref_overflow:
            extra_blocks.append(["## Additional preferences", "", *pref_overflow])

        comm = prefs.get("communication") if isinstance(prefs.get("communication"), dict) else {}
        extra_blocks.append(
            _render_entry_list(
                "When I'm feeling...",
                comm.get("mood_overrides"),
                field_path="preferences.communication.mood_overrides",
                title_key="mood",
                field_order=("tone", "detail_level"),
            )
        )

        lifestyle_sec = clean.get("lifestyle") if isinstance(clean.get("lifestyle"), dict) else {}
        if lifestyle_sec:
            extra_blocks.append(
                _render_entry_list(
                    "Hobbies & activities",
                    lifestyle_sec.get("hobbies"),
                    field_path="lifestyle.hobbies",
                    title_key="name",
                    field_order=("skill_level", "status", "notes", "specifics", "references"),
                )
            )
            extra_blocks.append(
                _render_entry_list(
                    "Interests",
                    lifestyle_sec.get("interests"),
                    field_path="lifestyle.interests",
                    title_key="name",
                    field_order=("kind", "notes"),
                )
            )
            extra_blocks.append(
                _render_string_list_section(
                    "Personality traits",
                    lifestyle_sec.get("personality_traits"),
                    field_path="lifestyle.personality_traits",
                )
            )
            extra_blocks.append(
                _render_string_list_section(
                    "Values",
                    lifestyle_sec.get("values"),
                    field_path="lifestyle.values",
                )
            )
            extra_blocks.append(_render_wellness(lifestyle_sec.get("wellness")))

        knowledge_sec = clean.get("knowledge") if isinstance(clean.get("knowledge"), dict) else {}
        if knowledge_sec:
            extra_blocks.append(
                _render_entry_list(
                    "Mental tabs",
                    knowledge_sec.get("mental_tabs"),
                    field_path="knowledge.mental_tabs",
                    title_key="title",
                    field_order=("status", "notes", "tags", "references"),
                )
            )

        ll_sec = clean.get("learning_log") if isinstance(clean.get("learning_log"), dict) else {}
        if ll_sec:
            extra_blocks.append(
                _render_entry_list(
                    "Learning log",
                    ll_sec.get("entries"),
                    field_path="learning_log.entries",
                    title_key="topic",
                    field_order=("details", "source", "tags", "key_decisions", "followup_items"),
                )
            )

        media_sec = clean.get("media") if isinstance(clean.get("media"), dict) else {}
        if media_sec:
            extra_blocks.append(
                _render_entry_list(
                    "Media",
                    media_sec.get("items"),
                    field_path="media.items",
                    title_key="title",
                    field_order=("kind", "status", "reaction", "url", "notes", "tags"),
                )
            )

        aes_sec = clean.get("aesthetics") if isinstance(clean.get("aesthetics"), dict) else {}
        if aes_sec:
            extra_blocks.append(
                _render_entry_list(
                    "Aesthetics",
                    aes_sec.get("styles"),
                    field_path="aesthetics.styles",
                    title_key="name",
                    field_order=("domain", "stance", "primary", "notes", "references"),
                )
            )

        # Any future/custom enabled pack not handled above (excluding never-exported sections)
        handled = {
            "profile",
            "preferences",
            "projects",
            "goals",
            "knowledge",
            "lifestyle",
            "learning_log",
            "inventory",
            "media",
            "aesthetics",
        }
        for pack_key, sec_val in clean.items():
            if pack_key in handled or not isinstance(sec_val, dict):
                continue
            pack_title = sections.PACK_META.get(pack_key, {}).get("title", pack_key.capitalize())
            for sub_key, sub_val in sec_val.items():
                if isinstance(sub_val, list) and sub_val:
                    extra_blocks.append(
                        _render_entry_list(
                            pack_title,
                            sub_val,
                            field_path=f"{pack_key}.{sub_key}",
                        )
                    )

    extra_blocks = [b for b in extra_blocks if b]

    def _assemble(cur_slots: dict[str, Any], dropped_names: list[str]) -> tuple[str, bool]:
        blocks: list[list[str]] = [header_lines]

        glance: list[str] = []
        for key in ("call_them", "role", "about"):
            if cur_slots[key]:
                glance.append(cur_slots[key])
        if cur_slots["how_to_write"]:
            glance.append("- **How to write for them**:")
            for sub in cur_slots["how_to_write"]:
                glance.append(f"  - {sub}")
        if glance:
            blocks.append(["## At a glance", "", *glance])

        working: list[str] = []
        for key in ("based_in", "stack", "likes_dislikes", "learning", "on_their_mind"):
            if cur_slots[key]:
                working.append(cur_slots[key])
        if working:
            blocks.append(["## Working with them", "", *working])

        blocks.extend(extra_blocks)

        has_content = bool(glance or working or extra_blocks)

        # Small-level omitted / budget-dropped note
        if level in BUDGETS:
            notes = list(dropped_names)
            for item in long_omitted:
                if item not in notes:
                    notes.append(item)
            if notes:
                blocks.append([f"Left out to keep this short: {', '.join(notes)}."])

        # Professional trimmed report from the read path
        if level == "professional" and trimmed:
            trimmed_line = _format_trimmed_line(trimmed)
            if trimmed_line:
                blocks.append([trimmed_line])

        blocks.append([footer_line])
        blocks.append([f"<!-- mygist-card:v1 level={level} exported={day.isoformat()} -->"])
        doc = "\n\n".join("\n".join(b) for b in blocks) + "\n"
        return doc, not has_content

    dropped: list[str] = []
    text, is_empty = _assemble(slots, dropped)

    if level in BUDGETS:
        max_chars, max_lines = BUDGETS[level]

        def _over_budget(doc: str) -> bool:
            return len(doc) > max_chars or len(doc.splitlines()) > max_lines

        drop_order: tuple[tuple[str, str], ...] = (
            ("on_their_mind", "on their mind"),
            ("learning", "how they like to learn"),
            ("about", "about"),
            ("likes_dislikes", "likes and dislikes"),
            ("stack", "stack"),
            ("based_in", "based in"),
            ("role", "role"),
        )
        for slot_key, human_name in drop_order:
            if not _over_budget(text):
                break
            if slots[slot_key] is not None:
                slots[slot_key] = None
                dropped.append(human_name)
                text, is_empty = _assemble(slots, dropped)

        # Step 8: drop lines under "How to write for them", longest first
        while _over_budget(text) and slots["how_to_write"]:
            longest_idx = max(
                range(len(slots["how_to_write"])),
                key=lambda i: len(slots["how_to_write"][i]),
            )
            slots["how_to_write"].pop(longest_idx)
            if "how to write for them" not in dropped:
                dropped.append("how to write for them")
            text, is_empty = _assemble(slots, dropped)

    # Final defense-in-depth scan on the rendered document itself.
    if secret_patterns.match_secret(text):
        raise CredentialLikeTextError("document")

    return ExportResult(
        filename=filename,
        level=level,
        text=text,
        chars=len(text),
        lines=len(text.splitlines()),
        rendered_on=day.isoformat(),
        empty=is_empty,
    )


# ---------------------------------------------------------------------------
# Portable JSON Card renderer (`mygist-card/v1`, MYGIST-16)
# ---------------------------------------------------------------------------


def _clean_card_value(
    value: Any,
    *,
    section_key: str,
    path: tuple[str, ...],
    field_path: str,
) -> Any:
    """Recursively strip bookkeeping keys, pack defaults, and empty leaves; scan secrets."""
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return None
        if _is_pack_default(section_key, path, stripped):
            return None
        _check_secret_str(value, field_path)
        return value
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, list):
        cleaned_list = []
        for item in value:
            cleaned_item = _clean_card_value(
                item, section_key=section_key, path=path, field_path=field_path
            )
            if cleaned_item is not None:
                cleaned_list.append(cleaned_item)
        return cleaned_list or None
    if isinstance(value, dict):
        cleaned_dict: dict[str, Any] = {}
        for k, v in value.items():
            if k in BOOKKEEPING_KEYS:
                continue
            child_path = (*path, k)
            child_field = f"{field_path}.{k}" if path else f"{section_key}.{k}"
            cleaned_val = _clean_card_value(
                v, section_key=section_key, path=child_path, field_path=child_field
            )
            if cleaned_val is not None:
                cleaned_dict[k] = cleaned_val
        return cleaned_dict or None
    return None


def _pick_card_fields(
    source: dict,
    keys: tuple[str, ...],
    *,
    section_key: str,
    base_path: tuple[str, ...] = (),
) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k in keys:
        if k not in source:
            continue
        path = (*base_path, k)
        field_path = ".".join((section_key, *path))
        cleaned = _clean_card_value(
            source[k], section_key=section_key, path=path, field_path=field_path
        )
        if cleaned is not None:
            out[k] = cleaned
    return out


def render_card(
    data: dict,
    *,
    level: str,
    enabled_sections: set[str],
    rendered_on: Optional[date] = None,
) -> dict[str, Any]:
    """Render persona `data` as a portable `mygist-card/v1` JSON object at `level`."""
    if level not in LEVELS:
        raise ValueError(f"Unknown export level '{level}'. Valid levels: {', '.join(LEVELS)}")

    import json

    day = rendered_on or datetime.now(timezone.utc).date()
    exported_at = (
        f"{rendered_on.isoformat()}T00:00:00Z"
        if rendered_on is not None
        else datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    )
    clean = _strip_excluded(data, enabled_sections)
    sections_out: dict[str, Any] = {}

    if level in ("minimal", "standard"):
        profile = clean.get("profile") if isinstance(clean.get("profile"), dict) else {}
        profile_keys = ("name", "preferred_name", "current_role", "bio")
        if level == "standard":
            profile_keys = (*profile_keys, "location")
        p_out = _pick_card_fields(profile, profile_keys, section_key="profile")
        if p_out:
            sections_out["profile"] = p_out

        prefs = clean.get("preferences") if isinstance(clean.get("preferences"), dict) else {}
        pref_out: dict[str, Any] = {}
        comm = prefs.get("communication") if isinstance(prefs.get("communication"), dict) else {}
        comm_default = comm.get("default") if isinstance(comm.get("default"), dict) else {}
        cd_out = _pick_card_fields(
            comm_default,
            ("tone", "detail_level", "locale"),
            section_key="preferences",
            base_path=("communication", "default"),
        )
        if cd_out:
            pref_out["communication"] = {"default": cd_out}
        rf_out = _clean_card_value(
            prefs.get("response_format"),
            section_key="preferences",
            path=("response_format",),
            field_path="preferences.response_format",
        )
        if rf_out is not None:
            pref_out["response_format"] = rf_out

        if level == "standard":
            cs = prefs.get("code_style") if isinstance(prefs.get("code_style"), dict) else {}
            cs_out = _pick_card_fields(
                cs,
                ("preferred_languages", "frameworks", "tools"),
                section_key="preferences",
                base_path=("code_style",),
            )
            if cs_out:
                pref_out["code_style"] = cs_out
            ld_out = _clean_card_value(
                prefs.get("likes_dislikes"),
                section_key="preferences",
                path=("likes_dislikes",),
                field_path="preferences.likes_dislikes",
            )
            if ld_out is not None:
                pref_out["likes_dislikes"] = ld_out
            ls = prefs.get("learning_style") if isinstance(prefs.get("learning_style"), dict) else {}
            ls_out = _pick_card_fields(
                ls,
                ("preferred", "avoid"),
                section_key="preferences",
                base_path=("learning_style",),
            )
            if ls_out:
                pref_out["learning_style"] = ls_out

        if pref_out:
            sections_out["preferences"] = pref_out

        if level == "standard" and "projects" in clean:
            proj = clean.get("projects") if isinstance(clean.get("projects"), dict) else {}
            tom_out = _clean_card_value(
                proj.get("top_of_mind"),
                section_key="projects",
                path=("top_of_mind",),
                field_path="projects.top_of_mind",
            )
            if tom_out is not None:
                sections_out["projects"] = {"top_of_mind": tom_out}
    elif level == "professional":
        for sec_key, sec_val in clean.items():
            if not isinstance(sec_val, dict):
                continue
            spec = sections.SECTION_REGISTRY.get(sec_key)
            allowed_keys: list[str] = []
            if spec and spec.context_fields.get("professional"):
                allowed_keys.extend(spec.context_fields["professional"])
            for ak in sections.ALWAYS_ON.get(sec_key, []):
                if ak not in allowed_keys:
                    allowed_keys.append(ak)
            if not allowed_keys:
                continue
            if sec_key == "profile":
                allowed_keys = [k for k in allowed_keys if k not in NEVER_EXPORTED_PROFILE_FIELDS]
            picked = _pick_card_fields(sec_val, tuple(allowed_keys), section_key=sec_key)
            if picked:
                sections_out[sec_key] = picked
    else:  # full
        for sec_key, sec_val in clean.items():
            if not isinstance(sec_val, dict):
                continue
            cleaned_sec = _clean_card_value(
                sec_val, section_key=sec_key, path=(), field_path=sec_key
            )
            if cleaned_sec:
                sections_out[sec_key] = cleaned_sec

    payload = {
        "schema": CARD_SCHEMA,
        "exported_at": exported_at,
        "level": level,
        "sections": sections_out,
    }
    if secret_patterns.match_secret(json.dumps(payload)):
        raise CredentialLikeTextError("document")
    return payload


# ---------------------------------------------------------------------------
# Read-path entrypoint (uses current_user_id from db.py)
# ---------------------------------------------------------------------------


def _load_for_level(level: str) -> tuple[dict, set[str], Optional[dict]]:
    if level not in LEVELS:
        raise ValueError(f"Unknown export level '{level}'. Valid levels: {', '.join(LEVELS)}")

    import persona_store
    import server
    import settings_store

    enabled = settings_store.enabled_sections()
    trimmed: Optional[dict] = None

    if level in ("minimal", "standard"):
        needed = ["profile", "preferences"]
        if level == "standard" and "projects" in enabled:
            needed.append("projects")
        data = {ft: persona_store.load(ft) for ft in needed if ft in enabled}
    elif level == "professional":
        payload = server.get_scoped_context(scope="professional", detail="full")
        if "error" in payload:
            raise RuntimeError(payload["error"])
        data = payload.get("context") or {}
        trimmed = payload.get("trimmed")
    else:  # full
        data = {
            ft: persona_store.load(ft)
            for ft in persona_store.VALID_FILES
            if ft in enabled and ft not in NEVER_EXPORTED_SECTIONS
        }
        data = server._strip_related(data)
        data = server._mark_stale(data)

    return data, enabled, trimmed


def resolve_export_filename(profile: Optional[dict] = None) -> str:
    """Return the user's saved export_filename, or derive one from their profile."""
    import persona_store
    import settings_store

    saved = settings_store.get_export_filename()
    if saved:
        return saved
    if profile is None:
        profile = persona_store.load("profile")
    return default_export_filename(profile)


def build_export(level: str, *, rendered_on: Optional[date] = None) -> ExportResult:
    """Load the current user's persona from the store/read path and render it."""
    data, enabled, trimmed = _load_for_level(level)
    filename = resolve_export_filename(data.get("profile"))
    return render_export(
        data,
        level=level,
        enabled_sections=enabled,
        filename=filename,
        rendered_on=rendered_on,
        trimmed=trimmed,
    )


def build_card(level: str, *, rendered_on: Optional[date] = None) -> dict[str, Any]:
    """Load the current user's persona and render a `mygist-card/v1` JSON Card."""
    data, enabled, _ = _load_for_level(level)
    return render_card(
        data,
        level=level,
        enabled_sections=enabled,
        rendered_on=rendered_on,
    )
