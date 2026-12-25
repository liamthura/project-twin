"""Bounded always-on Prime context card (`MYGIST-PRIME.md`) — MYGIST-21.

Pure deterministic renderer + read-path loader. Zero LLM, zero network.
Produces a compact starting card (default <=600 tokens, hard max 25 KB) with
explicit staleness stamps (`generated_at` + `persona_version`) and MCP pointers
for deeper retrieval.

Exclusions match MYGIST-1 (`persona_export`): never includes `circle`,
`profile.contact`, `profile.nationality`, disabled sections, pack defaults,
`BOOKKEEPING_KEYS`, or pending/quarantined proposals. Never writes into any
repository `AGENTS.md` or `CLAUDE.md`.
"""
from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional

import persona_export
import secret_patterns

PRIME_FILENAME = "MYGIST-PRIME.md"
DEFAULT_BUDGET = 600
MIN_BUDGET = 200
MAX_BUDGET = 4000
MAX_CHARS = 25_000

MAX_DISPLAY_NAME_CHARS = 80
MAX_BIO_CHARS = 200
MAX_LINE_CHARS = 220

PRIME_SECTIONS: tuple[str, ...] = (
    "profile",
    "preferences",
    "projects",
    "goals",
    "knowledge",
)

# Mirrors server.INACTIVE_STATUSES so Prime hides paused/archived/closed/
# dropped/achieved items without importing server.py at module import time.
_INACTIVE_STATUSES: frozenset[str] = frozenset({
    "paused",
    "archived",
    "inactive",
    "closed",
    "dropped",
    "achieved",
})

_VERSION_PLACEHOLDER = "0" * 12

_FOOTER_LINES: tuple[str, str] = (
    "*This card is a bounded summary. Call MyGist `get_context`, `search_context`, "
    "or `get_entity` for full details.*",
    "*Call `propose_update` when you infer something durable.*",
)


@dataclass(frozen=True)
class PrimeResult:
    text: str
    tokens_estimate: int
    budget: int
    truncated: bool
    generated_at: str
    persona_version: str


def clamp_budget(budget: int) -> int:
    """Clamp requested token budget to [MIN_BUDGET, MAX_BUDGET]."""
    return max(MIN_BUDGET, min(MAX_BUDGET, int(budget)))


def _truncate_clean(text: str, max_len: int) -> tuple[str, bool]:
    """Truncate `text` to at most `max_len` chars without dangling escapes."""
    if len(text) <= max_len:
        return text, False
    if max_len <= 3:
        return text[:max_len], True
    cut = text[: max_len - 3].rstrip()
    while cut.endswith("\\"):
        cut = cut[:-1]
    return f"{cut}...", True


def _clean_scalar(
    raw: Any,
    *,
    section_key: str,
    path: tuple[str, ...],
    field_name: str,
) -> Optional[str]:
    if not isinstance(raw, str):
        return None
    collapsed = persona_export._collapse_ws(raw)
    if not collapsed:
        return None
    if persona_export._is_pack_default(section_key, path, collapsed):
        return None
    persona_export._check_secret_str(raw, field_name)
    return persona_export._sanitize_inline(collapsed)


def _clean_string_list(items: Any, *, field_name: str) -> list[str]:
    if not isinstance(items, list):
        return []
    persona_export._scan_for_secrets(items, field_name)
    out: list[str] = []
    for item in items:
        if not isinstance(item, str):
            continue
        collapsed = persona_export._collapse_ws(item)
        if collapsed:
            out.append(persona_export._sanitize_inline(collapsed))
    return out


def _format_bullet(text: str) -> tuple[str, bool]:
    line = f"- {text}"
    return _truncate_clean(line, MAX_LINE_CHARS)


def _extract_candidates(clean: dict) -> dict[str, Any]:
    """Extract and secret-scan all eligible Prime fields in priority order."""
    profile = clean.get("profile") if isinstance(clean.get("profile"), dict) else {}
    prefs = clean.get("preferences") if isinstance(clean.get("preferences"), dict) else {}
    projects_sec = clean.get("projects") if isinstance(clean.get("projects"), dict) else {}
    goals_sec = clean.get("goals") if isinstance(clean.get("goals"), dict) else {}
    knowledge_sec = clean.get("knowledge") if isinstance(clean.get("knowledge"), dict) else {}

    # 1. Header fields
    preferred_name = _clean_scalar(
        profile.get("preferred_name"),
        section_key="profile",
        path=("preferred_name",),
        field_name="profile.preferred_name",
    )
    full_name = _clean_scalar(
        profile.get("name"),
        section_key="profile",
        path=("name",),
        field_name="profile.name",
    )
    display_name_raw = preferred_name or full_name or ""
    display_name, _ = _truncate_clean(display_name_raw, MAX_DISPLAY_NAME_CHARS)

    role_val = _clean_scalar(
        profile.get("current_role"),
        section_key="profile",
        path=("current_role",),
        field_name="profile.current_role",
    )
    bio_val = _clean_scalar(
        profile.get("bio"),
        section_key="profile",
        path=("bio",),
        field_name="profile.bio",
    )
    if role_val and bio_val:
        summary_raw = f"{role_val} — {bio_val}"
    else:
        summary_raw = role_val or bio_val or ""
    summary_line, _ = _truncate_clean(summary_raw, MAX_BIO_CHARS) if summary_raw else ("", False)

    # 2. Standing instructions (preferences.response_format + core communication / code_style)
    standing: list[tuple[str, str, bool]] = []
    for rf in _clean_string_list(
        prefs.get("response_format"), field_name="preferences.response_format"
    ):
        line, was_capped = _format_bullet(rf)
        standing.append((line, rf, was_capped))

    comm = prefs.get("communication") if isinstance(prefs.get("communication"), dict) else {}
    comm_default = comm.get("default") if isinstance(comm.get("default"), dict) else {}
    for key, label in (("tone", "Tone"), ("detail_level", "Detail level"), ("locale", "Locale")):
        val = _clean_scalar(
            comm_default.get(key),
            section_key="preferences",
            path=("communication", "default", key),
            field_name=f"preferences.communication.default.{key}",
        )
        if val:
            line, was_capped = _format_bullet(f"{label}: {val}")
            standing.append((line, f"{key}:{val}", was_capped))

    code_style = prefs.get("code_style") if isinstance(prefs.get("code_style"), dict) else {}
    for key, label in (
        ("preferred_languages", "Languages"),
        ("frameworks", "Frameworks"),
        ("tools", "Tools"),
    ):
        vals = _clean_string_list(
            code_style.get(key), field_name=f"preferences.code_style.{key}"
        )
        if vals:
            joined = ", ".join(vals)
            line, was_capped = _format_bullet(f"{label}: {joined}")
            standing.append((line, f"{key}:{joined}", was_capped))

    # 3. Active titles index
    top_of_mind: list[tuple[str, str, bool]] = []
    raw_tom = projects_sec.get("top_of_mind")
    if isinstance(raw_tom, list):
        persona_export._scan_for_secrets(raw_tom, "projects.top_of_mind")
        for entry in raw_tom:
            if not isinstance(entry, dict):
                continue
            raw_idea = entry.get("idea") or entry.get("item")
            if isinstance(raw_idea, str):
                collapsed = persona_export._collapse_ws(raw_idea)
                if collapsed:
                    safe = persona_export._sanitize_inline(collapsed)
                    line, was_capped = _format_bullet(safe)
                    top_of_mind.append((line, safe, was_capped))

    active_projects: list[tuple[str, str, bool]] = []
    raw_projects = projects_sec.get("projects")
    if isinstance(raw_projects, list):
        persona_export._scan_for_secrets(raw_projects, "projects.projects")
        for entry in raw_projects:
            if not isinstance(entry, dict):
                continue
            status_raw = entry.get("status")
            status_norm = (
                status_raw.strip().lower()
                if isinstance(status_raw, str) and status_raw.strip()
                else "active"
            )
            if status_norm in _INACTIVE_STATUSES:
                continue
            raw_name = entry.get("name")
            if isinstance(raw_name, str):
                collapsed = persona_export._collapse_ws(raw_name)
                if collapsed:
                    safe_name = persona_export._sanitize_inline(collapsed)
                    safe_status = persona_export._sanitize_inline(status_norm)
                    line, was_capped = _format_bullet(f"{safe_name} ({safe_status})")
                    active_projects.append((line, f"{safe_name}|{safe_status}", was_capped))

    active_goals: list[tuple[str, str, bool]] = []
    raw_goals = goals_sec.get("goals")
    if isinstance(raw_goals, list):
        persona_export._scan_for_secrets(raw_goals, "goals.goals")
        for entry in raw_goals:
            if not isinstance(entry, dict):
                continue
            status_raw = entry.get("status")
            status_norm = (
                status_raw.strip().lower()
                if isinstance(status_raw, str) and status_raw.strip()
                else "active"
            )
            if status_norm in _INACTIVE_STATUSES:
                continue
            raw_title = entry.get("title")
            if isinstance(raw_title, str):
                collapsed = persona_export._collapse_ws(raw_title)
                if collapsed:
                    safe_title = persona_export._sanitize_inline(collapsed)
                    line, was_capped = _format_bullet(safe_title)
                    active_goals.append((line, safe_title, was_capped))

    knowledge_domains: list[tuple[str, str, bool]] = []
    raw_domains = knowledge_sec.get("domains")
    if isinstance(raw_domains, list):
        persona_export._scan_for_secrets(raw_domains, "knowledge.domains")
        for entry in raw_domains:
            if not isinstance(entry, dict):
                continue
            raw_name = entry.get("name")
            if not isinstance(raw_name, str):
                continue
            collapsed = persona_export._collapse_ws(raw_name)
            if not collapsed:
                continue
            safe_name = persona_export._sanitize_inline(collapsed)
            raw_level = entry.get("level")
            if isinstance(raw_level, str) and raw_level.strip():
                safe_level = persona_export._sanitize_inline(
                    persona_export._collapse_ws(raw_level)
                )
                label = f"{safe_name} ({safe_level})"
                canon = f"{safe_name}|{safe_level}"
            else:
                label = safe_name
                canon = safe_name
            line, was_capped = _format_bullet(label)
            knowledge_domains.append((line, canon, was_capped))

    return {
        "display_name": display_name,
        "summary_line": summary_line,
        "standing_instructions": standing,
        "top_of_mind": top_of_mind,
        "projects": active_projects,
        "goals": active_goals,
        "knowledge": knowledge_domains,
    }


def render_prime(
    data: dict,
    *,
    enabled_sections: set[str],
    budget: int = DEFAULT_BUDGET,
    generated_at: Optional[datetime] = None,
) -> PrimeResult:
    """Render persona `data` to a bounded `MYGIST-PRIME.md` card."""
    clamped_budget = clamp_budget(budget)
    budget_chars = min(clamped_budget * 4, MAX_CHARS)

    dt = (generated_at or datetime.now(timezone.utc)).astimezone(timezone.utc)
    generated_at_str = dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    clean = persona_export._strip_excluded(data, enabled_sections)
    extracted = _extract_candidates(clean)

    display_name: str = extracted["display_name"]
    summary_line: str = extracted["summary_line"]

    title_line = f"# {display_name} — MyGist Prime" if display_name else "# MyGist Prime"
    meta_line = f"Generated: {generated_at_str} | Version: {_VERSION_PLACEHOLDER}"
    footer_text = "\n".join(_FOOTER_LINES)

    def _header_text(summary: str) -> str:
        lines = [title_line, meta_line]
        if summary:
            lines.append(summary)
        return "\n".join(lines)

    header_text = _header_text(summary_line)
    # Reserve header + "\n\n" + footer + "\n" before allocating body budget.
    base_overhead = len(header_text) + 2 + len(footer_text) + 1
    if base_overhead > budget_chars and summary_line:
        shrink_to = max(0, len(summary_line) - (base_overhead - budget_chars) - 1)
        summary_line = _truncate_clean(summary_line, shrink_to)[0] if shrink_to > 3 else ""
        header_text = _header_text(summary_line)
        base_overhead = len(header_text) + 2 + len(footer_text) + 1

    remaining = max(0, budget_chars - base_overhead)

    sections_order: tuple[tuple[str, str, list[tuple[str, str, bool]]], ...] = (
        ("standing_instructions", "Standing instructions", extracted["standing_instructions"]),
        ("top_of_mind", "Top of mind", extracted["top_of_mind"]),
        ("projects", "Active projects", extracted["projects"]),
        ("goals", "Active goals", extracted["goals"]),
        ("knowledge", "Knowledge", extracted["knowledge"]),
    )

    body_blocks: list[str] = []
    included_items: dict[str, list[str]] = {
        key: [] for key, _, _ in sections_order
    }
    truncated = False
    stop_filling = False

    for key, heading, items in sections_order:
        if not items:
            continue
        if stop_filling:
            truncated = True
            continue

        heading_line = f"## {heading}"
        # Adding a non-empty block adds "\n\n" (2 chars) + heading_line + ("\n" + item)...
        first_line, first_canon, first_capped = items[0]
        min_cost = 2 + len(heading_line) + 1 + len(first_line)
        if min_cost > remaining:
            truncated = True
            stop_filling = True
            continue

        block_lines = [heading_line, first_line]
        remaining -= min_cost
        included_items[key].append(first_canon)
        if first_capped:
            truncated = True

        for line, canon, was_capped in items[1:]:
            item_cost = 1 + len(line)
            if item_cost > remaining:
                truncated = True
                stop_filling = True
                break
            block_lines.append(line)
            remaining -= item_cost
            included_items[key].append(canon)
            if was_capped:
                truncated = True

        body_blocks.append("\n".join(block_lines))

    canonical_inputs = {
        "display_name": display_name or None,
        "summary": summary_line or None,
        **included_items,
    }
    canonical_json = json.dumps(
        canonical_inputs,
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )
    persona_version = hashlib.sha256(canonical_json.encode("utf-8")).hexdigest()[:12]

    header_final = header_text.replace(_VERSION_PLACEHOLDER, persona_version, 1)
    if body_blocks:
        text = f"{header_final}\n\n" + "\n\n".join(body_blocks) + f"\n\n{footer_text}\n"
    else:
        text = f"{header_final}\n\n{footer_text}\n"

    if secret_patterns.match_secret(text):
        raise persona_export.CredentialLikeTextError("document")

    return PrimeResult(
        text=text,
        tokens_estimate=math.ceil(len(text) / 4),
        budget=clamped_budget,
        truncated=truncated,
        generated_at=generated_at_str,
        persona_version=persona_version,
    )


def build_prime(
    budget: int = DEFAULT_BUDGET,
    *,
    generated_at: Optional[datetime] = None,
) -> PrimeResult:
    """Load the current user's live approved persona data and render Prime."""
    import persona_store
    import settings_store

    enabled = settings_store.enabled_sections()
    data = {
        ft: persona_store.load(ft)
        for ft in PRIME_SECTIONS
        if ft in enabled and ft not in persona_export.NEVER_EXPORTED_SECTIONS
    }
    return render_prime(
        data,
        enabled_sections=enabled,
        budget=budget,
        generated_at=generated_at,
    )
