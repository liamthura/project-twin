"""Deterministic Curator engine and Persona Health digest (MYGIST-18).

Zero-egress, offline mechanical consistency checks over a user's persona.
Curator runs ONLY file `kind="note"` proposals (`origin="curator"`,
`batch_id=run_id`); they NEVER modify or delete `persona_data` directly.
"""
from __future__ import annotations

import difflib
import html
import json
import logging
import math
import re
import unicodedata
from datetime import date, datetime, timezone
from typing import Optional

import db
import feedback_store
import integrity_guard
import mailer
import mcp_activity
import persona_store
import proposals_store
import search_index
import secret_patterns
import sections
import settings_store

logger = logging.getLogger(__name__)

CURATOR_CLIENT = "curator"
SWEEP_CLIENT = "sweep"
SWEEP_KEY = "last_sweep"

CURATOR_RUNS_KEEP = 50
PER_RUN_CAP = 12
MAX_RUN_CAP = 25
DUPLICATE_DISTANCE_CUTOFF = 0.18
SEMANTIC_BODY_ONLY_CUTOFF = 0.08
MAX_DUPLICATES_PER_RUN = 6
# Tier 2 single-name -> full-name matches may use a slightly looser vector
# corroboration signal than Tier 3's precision-first semantic gate.
_PERSON_VECTOR_CORROBORATION_CUTOFF = 0.25
OVERLONG_FIELD_CHARS = 2_000
MAX_EVIDENCE_CHARS = 300

GENERIC_TITLES = frozenset({
    "untitled", "todo", "tbd", "note", "notes", "misc", "other",
    "general", "test", "temp", "draft", "placeholder", "unknown",
    "friend", "colleague", "project", "goal", "idea", "item",
})
_HONORIFICS = frozenset({"dr", "mr", "mrs", "ms", "mx", "prof"})
_STOPWORDS = frozenset({
    "the", "a", "an", "of", "for", "and", "to", "in", "on", "with", "my",
})

MAX_DIGEST_TITLE_CHARS = 80
MAX_DIGEST_TITLES_PER_CATEGORY = 10
MAX_DIGEST_TITLES_TOTAL = 25
DIGEST_EMAIL_SUBJECT = "Your weekly MyGist Persona Health digest"

CHECK_KEYS: tuple[str, ...] = (
    "passed_target_dates",
    "gone_quiet",
    "duplicates",
    "dangling_links",
    "field_hygiene",
)


def _build_title_field_map() -> dict[tuple[str, str], str]:
    """Derive the manifest-declared title field for each (pack_key, list_key)."""
    mapping: dict[tuple[str, str], str] = {}
    for pack_key, meta in sections.PACK_META.items():
        for node in meta.get("sections") or []:
            if node.get("kind") != "list":
                continue
            path = node.get("path") or []
            if len(path) != 1:
                continue
            fields = (node.get("element") or {}).get("fields") or []
            title_field = next(
                (f["name"] for f in fields if f.get("role") == "title" and f.get("name")),
                None,
            )
            if title_field:
                mapping[(pack_key, path[0])] = title_field
    return mapping


_TITLE_FIELDS_BY_LIST = _build_title_field_map()


def _short(text: str, limit: int = 120) -> str:
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(s) <= limit:
        return s
    return s[: max(1, limit - 1)].rstrip() + "…"


def _normalise_title(title: str) -> str:
    """NFKD-fold to ASCII, lowercase, strip punctuation/underscores, collapse whitespace."""
    folded = (
        unicodedata.normalize("NFKD", str(title or ""))
        .encode("ascii", "ignore")
        .decode("ascii")
        .lower()
    )
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]|_", " ", folded)).strip()


def _meaningful_tokens(text: str) -> set[str]:
    """Tokens of length >= 4 that are not common stopwords."""
    return {
        token
        for token in _normalise_title(text).split()
        if len(token) >= 4 and token not in _STOPWORDS
    }


def _is_person_list(file_type: str, list_key: str) -> bool:
    """Whether the manifest declares this list's element noun as 'person'."""
    meta = sections.PACK_META.get(file_type) or {}
    for node in meta.get("sections") or []:
        if node.get("kind") != "list":
            continue
        path = node.get("path") or []
        if len(path) != 1 or path[0] != list_key:
            continue
        if (node.get("element") or {}).get("noun") == "person":
            return True
    return False


def _name_tokens(norm_title: str, *, is_person: bool) -> list[str]:
    """Split a normalized title into identity/title tokens (without honorifics/stopwords)."""
    tokens = norm_title.split()
    if is_person:
        i = 0
        while i < len(tokens) and tokens[i] in _HONORIFICS:
            i += 1
        return tokens[i:]
    return [token for token in tokens if token not in _STOPWORDS]


def _body_tokens(item: dict) -> set[str]:
    """Meaningful tokens from textual/nested fields, excluding the title itself."""
    title = search_index.flatten_entity(item)[0]
    tokens: set[str] = set()

    def add(value: object) -> None:
        if isinstance(value, str) and value.strip() and value != title:
            tokens.update(_meaningful_tokens(value))

    for field_name in search_index.TEXT_FIELDS:
        add(item.get(field_name))
    for field_name in search_index.NESTED_LIST_FIELDS:
        for entry in item.get(field_name) or []:
            if isinstance(entry, str):
                add(entry)
            elif isinstance(entry, dict):
                for sub in ("name", "title", "url", "description"):
                    add(entry.get(sub))
    return tokens


def _person_context_tokens(item: dict) -> set[str]:
    """Meaningful notes/traits tokens used to corroborate a name prefix match."""
    tokens: set[str] = set()
    for field_name in ("notes", "traits"):
        value = item.get(field_name)
        if isinstance(value, str):
            tokens.update(_meaningful_tokens(value))
        elif isinstance(value, list):
            for entry in value:
                if isinstance(entry, str):
                    tokens.update(_meaningful_tokens(entry))
                elif isinstance(entry, dict):
                    for sub in ("name", "title", "description"):
                        sub_value = entry.get(sub)
                        if isinstance(sub_value, str):
                            tokens.update(_meaningful_tokens(sub_value))
    return tokens


def _edit_distance_at_most_one(a: str, b: str) -> bool:
    if abs(len(a) - len(b)) > 1:
        return False
    if len(a) == len(b):
        return sum(x != y for x, y in zip(a, b)) <= 1
    shorter, longer = (a, b) if len(a) < len(b) else (b, a)
    i = j = 0
    skipped = False
    while i < len(shorter) and j < len(longer):
        if shorter[i] == longer[j]:
            i += 1
            j += 1
            continue
        if skipped:
            return False
        skipped = True
        j += 1
    return True


def _surnames_match(a: str, b: str) -> bool:
    if a == b:
        return True
    ratio = difflib.SequenceMatcher(None, a, b).ratio()
    if ratio >= 0.85:
        return True
    # Short surnames a single edit apart (Chen/Chan) round-trip at 0.75.
    return ratio >= 0.75 and _edit_distance_at_most_one(a, b)


def _related_ids(item: dict) -> set[str]:
    out: set[str] = set()
    for link in item.get("related") or []:
        target = link.get("id") if isinstance(link, dict) else link
        if target:
            out.add(str(target))
    return out


def _add_finding(
    findings: list[dict],
    *,
    check: str,
    text: str,
    section_hint: Optional[str],
    evidence: str,
    titles: list[str],
    entity_ids: list[str],
    subkind: Optional[str] = None,
    confidence: Optional[float] = None,
    rationale: Optional[str] = None,
    list_key: Optional[str] = None,
    field_name: Optional[str] = None,
    target_link_id: Optional[str] = None,
    target_date: Optional[str] = None,
) -> None:
    meta = {
        "curator_check": check,
        "subkind": subkind,
        "section": section_hint,
        "list_key": list_key,
        "entity_ids": list(entity_ids),
        "field_name": field_name,
        "target_link_id": target_link_id,
        "target_date": target_date,
    }
    findings.append(
        {
            "check": check,
            "text": text,
            "section_hint": section_hint,
            "evidence": evidence[:MAX_EVIDENCE_CHARS],
            "titles": list(titles),
            "entity_ids": list(entity_ids),
            "subkind": subkind,
            "confidence": confidence,
            "rationale": rationale,
            "meta": meta,
        }
    )


# ---------------------------------------------------------------------------
# Five deterministic checks (read-only, zero-egress, respect enabled sections)
# ---------------------------------------------------------------------------


def check_passed_target_dates(
    persona: dict,
    findings: list[dict],
    *,
    enabled_sections: Optional[set[str]] = None,
) -> None:
    """Active goals whose ISO target_date has passed."""
    if enabled_sections is not None and "goals" not in enabled_sections:
        return
    today = date.today()
    for goal in (persona.get("goals") or {}).get("goals") or []:
        if not isinstance(goal, dict) or goal.get("status") != "active":
            continue
        raw = str(goal.get("target_date") or "")[:10]
        try:
            target = date.fromisoformat(raw)
        except ValueError:
            continue
        if target < today:
            days_overdue = (today - target).days
            title = str(goal.get("title") or goal.get("id") or "Untitled goal")
            eid = str(goal.get("id") or "")
            _add_finding(
                findings,
                check="passed_target_dates",
                text=(
                    f'Goal "{title}" is still active past its target date ({raw}). '
                    "Achieved, dropped, or does it need a new date?"
                ),
                section_hint="goals",
                evidence=(
                    f'Goal "{_short(title)}" ({eid}) target_date={raw}, '
                    f"{days_overdue} days overdue"
                ),
                titles=[title],
                entity_ids=[eid] if eid else [],
                list_key="goals",
                target_date=raw,
            )


def check_gone_quiet(
    user_id: str,
    findings: list[dict],
    *,
    enabled_sections: Optional[set[str]] = None,
) -> None:
    """Entries past their section window with read_count=0 and greatest(updated_at, kept_at) expired."""
    windows = {
        key: spec.stale_after_days
        for key, spec in sections.SECTION_REGISTRY.items()
        if spec.stale_after_days and (enabled_sections is None or key in enabled_sections)
    }
    if not windows:
        return
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select s.file_type, s.entity_id, s.title,"
            "       (current_date - greatest(s.updated_at, p.kept_at)::date) as age_days"
            "  from persona_search s"
            "  left join persona_provenance p"
            "    on p.user_id = s.user_id and p.entity_id = s.entity_id"
            " where s.user_id = %s and s.file_type = any(%s) and s.read_count = 0"
            " order by greatest(s.updated_at, p.kept_at) asc",
            (user_id, list(windows)),
        ).fetchall()
    for r in rows:
        age_days = r["age_days"]
        if age_days is not None and age_days > windows[r["file_type"]]:
            title = str(r["title"] or r["entity_id"])
            eid = str(r["entity_id"])
            location = search_index.entity_location(eid)
            _add_finding(
                findings,
                check="gone_quiet",
                text=(
                    f'"{title}" ({eid}) has gone quiet and has never been read back. '
                    "Still true, or has it had its day?"
                ),
                section_hint=r["file_type"],
                evidence=(
                    f'"{_short(title)}" ({eid}) unchanged/unkept for '
                    f"{age_days} days, read_count=0"
                ),
                titles=[title],
                entity_ids=[eid],
                list_key=location[1] if location else None,
            )


def _build_duplicate_index(
    persona: dict, allowed: list[str]
) -> dict[tuple[str, str], list[dict]]:
    by_group: dict[tuple[str, str], list[dict]] = {}
    for file_type in allowed:
        spec = sections.SECTION_REGISTRY.get(file_type)
        section_data = persona.get(file_type)
        if spec is None or not isinstance(section_data, dict):
            continue
        for list_key, _prefix in spec.id_lists:
            is_person = _is_person_list(file_type, list_key)
            for item in section_data.get(list_key) or []:
                if not isinstance(item, dict) or not item.get("id"):
                    continue
                raw_title, flat_text = search_index.flatten_entity(item)
                raw_title = str(raw_title or "")
                norm_title = _normalise_title(raw_title)
                by_group.setdefault((file_type, list_key), []).append(
                    {
                        "id": str(item["id"]),
                        "file_type": file_type,
                        "list_key": list_key,
                        "item": item,
                        "raw_title": raw_title,
                        "norm_title": norm_title,
                        "tokens": _name_tokens(norm_title, is_person=is_person),
                        "body_tokens": _body_tokens(item),
                        "related_ids": _related_ids(item),
                        "is_person": is_person,
                        "flat_text": flat_text,
                    }
                )
    return by_group


def _title_is_usable(norm_title: str) -> bool:
    return (
        len(norm_title) >= 2
        and not norm_title.isdigit()
        and norm_title not in GENERIC_TITLES
    )


def _person_name_match_reason(a: dict, b: dict, dist: Optional[float]) -> Optional[str]:
    a_tokens, b_tokens = a["tokens"], b["tokens"]
    if not a_tokens or not b_tokens:
        return None

    # 1. Single-name -> full-name first-name match with corroboration.
    for single, full in ((a, b), (b, a)):
        short_tokens, long_tokens = single["tokens"], full["tokens"]
        if (
            len(short_tokens) == 1
            and len(short_tokens[0]) >= 2
            and len(long_tokens) >= 2
            and long_tokens[0] == short_tokens[0]
        ):
            name = short_tokens[0]
            rel_single = _normalise_title(str(single["item"].get("relationship") or ""))
            rel_full = _normalise_title(str(full["item"].get("relationship") or ""))
            if rel_single and rel_single == rel_full:
                return f'Shared first name "{name}" with matching relationship "{rel_single}"'
            if _person_context_tokens(single["item"]) & _person_context_tokens(full["item"]):
                return f'Shared first name "{name}" with overlapping notes'
            if dist is not None and dist <= _PERSON_VECTOR_CORROBORATION_CUTOFF:
                return f'Shared first name "{name}" with similar context'

    # 2. First-initial + identical surname.
    if len(a_tokens) >= 2 and len(b_tokens) >= 2:
        surname_a, surname_b = a_tokens[-1], b_tokens[-1]
        if surname_a == surname_b and len(surname_a) >= 3:
            first_a, first_b = a_tokens[0], b_tokens[0]
            if (
                (len(first_a) == 1 and first_b.startswith(first_a))
                or (len(first_b) == 1 and first_a.startswith(first_b))
            ):
                return "Initial + surname match"

    # 3. Close spelling typo on a full/longer name.
    if len(a_tokens) == len(b_tokens):
        if (
            min(len(a["norm_title"]), len(b["norm_title"])) >= 5
            and a["norm_title"][0] == b["norm_title"][0]
        ):
            ratio = difflib.SequenceMatcher(
                None, a["norm_title"], b["norm_title"]
            ).ratio()
            if ratio >= 0.88:
                surname_ok = True
                if len(a_tokens) >= 2 and len(b_tokens) >= 2:
                    surname_ok = _surnames_match(a_tokens[-1], b_tokens[-1])
                if surname_ok:
                    return f"Near-identical spelling ({round(ratio * 100)}% match)"
    return None


def _nonperson_name_match_reason(a: dict, b: dict) -> Optional[str]:
    # 1. Tight typo / singular-plural variant.
    if (
        min(len(a["norm_title"]), len(b["norm_title"])) >= 5
        and a["norm_title"][0] == b["norm_title"][0]
    ):
        ratio = difflib.SequenceMatcher(
            None, a["norm_title"], b["norm_title"]
        ).ratio()
        if ratio >= 0.90:
            return f"Near-identical spelling ({round(ratio * 100)}% match)"

    # 2. High title token overlap (Jaccard >= 0.67 with >= 2 shared tokens).
    a_tokens, b_tokens = set(a["tokens"]), set(b["tokens"])
    shared = a_tokens & b_tokens
    if len(shared) >= 2:
        union = a_tokens | b_tokens
        jaccard = len(shared) / len(union) if union else 0.0
        if jaccard >= (2 / 3) - 1e-9:
            ordered = [t for t in a["tokens"] if t in shared]
            for token in b["tokens"]:
                if token in shared and token not in ordered:
                    ordered.append(token)
            return f"High title overlap ({', '.join(ordered)})"
    return None


def _semantic_match_reason(
    a: dict, b: dict, dist: float
) -> Optional[tuple[str, int]]:
    shared_title: list[str] = []
    b_title_tokens = set(b["tokens"])
    seen: set[str] = set()
    for token in a["tokens"]:
        if len(token) >= 4 and token in b_title_tokens and token not in seen:
            shared_title.append(token)
            seen.add(token)

    body_overlap = False
    if len(a["body_tokens"]) >= 6 and len(b["body_tokens"]) >= 6:
        shared_body = a["body_tokens"] & b["body_tokens"]
        if len(shared_body) >= 3:
            union = a["body_tokens"] | b["body_tokens"]
            if union and (len(shared_body) / len(union)) >= 0.40:
                body_overlap = True

    matches_band_a = dist <= DUPLICATE_DISTANCE_CUTOFF and (
        bool(shared_title) or body_overlap
    )
    substantive_text = (
        len(a["flat_text"].strip()) >= 40
        and len(b["flat_text"].strip()) >= 40
        and len(_meaningful_tokens(a["flat_text"])) >= 6
        and len(_meaningful_tokens(b["flat_text"])) >= 6
    )
    matches_band_b = dist <= SEMANTIC_BODY_ONLY_CUTOFF and substantive_text
    if not (matches_band_a or matches_band_b):
        return None

    if shared_title:
        reason = f'shared title term "{shared_title[0]}"'
    elif body_overlap:
        reason = "shared body details"
    else:
        reason = "near-identical descriptions"
    pct = round((1.0 - dist) * 100)
    return reason, pct


def _match_duplicate_pair(a: dict, b: dict, dist: Optional[float]) -> Optional[dict]:
    file_type = a["file_type"]
    list_key = a["list_key"]
    a_id, b_id = a["id"], b["id"]
    a_title, b_title = a["raw_title"], b["raw_title"]
    bucket: list[dict] = []

    if a["norm_title"] == b["norm_title"]:
        _add_finding(
            bucket,
            check="duplicates",
            text=(
                f'Exact duplicate title: "{a_title}" ({a_id}) and "{b_title}" '
                f"({b_id}) have the same name in {file_type}. Merge them if "
                "they are the same entry."
            ),
            section_hint=file_type,
            evidence=(
                f'Same normalized title "{a["norm_title"]}" in '
                f'{file_type}.{list_key}: "{a_title}" ({a_id}) & '
                f'"{b_title}" ({b_id})'
            ),
            titles=[a_title, b_title],
            entity_ids=[a_id, b_id],
            subkind="exact",
            confidence=0.98,
            rationale=(
                f"Curator (duplicates · exact match): two entries in "
                f"{file_type} share the same normalized name."
            ),
            list_key=list_key,
        )
        return bucket[0]

    if a["is_person"]:
        reason = _person_name_match_reason(a, b, dist)
    else:
        reason = _nonperson_name_match_reason(a, b)
    if reason:
        _add_finding(
            bucket,
            check="duplicates",
            text=(
                f'Possible duplicate name: "{a_title}" ({a_id}) and '
                f'"{b_title}" ({b_id}) look closely related by name in '
                f"{file_type}. Merge them if they are the same, or dismiss if separate."
            ),
            section_hint=file_type,
            evidence=reason,
            titles=[a_title, b_title],
            entity_ids=[a_id, b_id],
            subkind="name_match",
            confidence=0.85,
            rationale=(
                f"Curator (duplicates · name match): closely matching names in "
                f"{file_type}."
            ),
            list_key=list_key,
        )
        return bucket[0]

    if a["is_person"] or dist is None:
        return None

    semantic = _semantic_match_reason(a, b, dist)
    if not semantic:
        return None
    reason, pct = semantic
    _add_finding(
        bucket,
        check="duplicates",
        text=(
            f'Similar entries in {file_type}: "{a_title}" ({a_id}) and '
            f'"{b_title}" ({b_id}) share overlapping details. Review if they '
            "overlap, or link or dismiss if separate."
        ),
        section_hint=file_type,
        evidence=(
            f"High content similarity ({pct}%) with {reason} in "
            f"{file_type}.{list_key}"
        ),
        titles=[a_title, b_title],
        entity_ids=[a_id, b_id],
        subkind="semantic_corroborated",
        confidence=0.75,
        rationale=(
            f"Curator (duplicates · similar content): high content overlap in "
            f"{file_type}."
        ),
        list_key=list_key,
    )
    return bucket[0]


def check_duplicates(
    user_id: str,
    persona: dict,
    findings: list[dict],
    *,
    enabled_sections: Optional[set[str]] = None,
) -> None:
    """Precision-first duplicate detection within (file_type, list_key)."""
    allowed = (
        sorted(enabled_sections)
        if enabled_sections is not None
        else sorted(sections.SECTION_REGISTRY)
    )
    by_group = _build_duplicate_index(persona, allowed)

    distance_map: dict[tuple[str, str, str], float] = {}
    if db.VECTOR_AVAILABLE and allowed:
        query_cutoff = max(
            DUPLICATE_DISTANCE_CUTOFF, _PERSON_VECTOR_CORROBORATION_CUTOFF
        )
        with db.get_pool().connection() as conn:
            rows = conn.execute(
                "select a.file_type, a.entity_id as a_id, b.entity_id as b_id,"
                "       (a.embedding <=> b.embedding) as dist"
                "  from persona_search a"
                "  join persona_search b"
                "    on b.user_id = a.user_id and b.file_type = a.file_type"
                "   and b.entity_id > a.entity_id"
                " where a.user_id = %s"
                "   and a.file_type = any(%s)"
                "   and a.embedding is not null and b.embedding is not null"
                "   and (a.embedding <=> b.embedding) <= %s"
                " order by dist asc",
                (user_id, allowed, query_cutoff),
            ).fetchall()
        for r in rows:
            a_id, b_id = str(r["a_id"]), str(r["b_id"])
            lo, hi = (a_id, b_id) if a_id < b_id else (b_id, a_id)
            distance_map[(r["file_type"], lo, hi)] = float(r["dist"])

    candidates: list[dict] = []
    for (file_type, _list_key), group in by_group.items():
        group.sort(key=lambda entry: entry["id"])
        for i, a in enumerate(group):
            if not _title_is_usable(a["norm_title"]):
                continue
            for b in group[i + 1 :]:
                if not _title_is_usable(b["norm_title"]):
                    continue
                if b["id"] in a["related_ids"] or a["id"] in b["related_ids"]:
                    continue
                pair_key = (file_type, a["id"], b["id"])
                finding = _match_duplicate_pair(a, b, distance_map.get(pair_key))
                if finding:
                    candidates.append(finding)

    candidates.sort(
        key=lambda f: (
            -float(f.get("confidence") or 0.0),
            f.get("section_hint") or "",
            f["entity_ids"][0] if f.get("entity_ids") else "",
            f["entity_ids"][1] if len(f.get("entity_ids") or []) > 1 else "",
        )
    )
    findings.extend(candidates[:MAX_DUPLICATES_PER_RUN])

def check_dangling_links(
    user_id: str,
    persona: dict,
    findings: list[dict],
    *,
    enabled_sections: Optional[set[str]] = None,
) -> None:
    """Stored `related` IDs whose target no longer exists in persona_search."""
    links: list[tuple[str, str, str, str, str]] = []
    for file_type, spec in sections.SECTION_REGISTRY.items():
        if enabled_sections is not None and file_type not in enabled_sections:
            continue
        section_data = persona.get(file_type)
        if not isinstance(section_data, dict):
            continue
        for list_key, _prefix in spec.id_lists:
            for item in section_data.get(list_key) or []:
                if not isinstance(item, dict) or not item.get("id"):
                    continue
                holder_title = (
                    search_index.flatten_entity(item)[0]
                    or item.get("name")
                    or item.get("title")
                    or item["id"]
                )
                for link in item.get("related") or []:
                    target = link.get("id") if isinstance(link, dict) else link
                    if target:
                        links.append(
                            (
                                str(item["id"]),
                                str(holder_title),
                                str(target),
                                file_type,
                                list_key,
                            )
                        )
    if not links:
        return
    resolved = search_index.resolve_titles(
        user_id, [t for _h, _ht, t, _f, _lk in links]
    )
    for holder_id, holder_title, target, file_type, list_key in links:
        if target not in resolved:
            _add_finding(
                findings,
                check="dangling_links",
                text=(
                    f'"{holder_title}" ({holder_id}) links to {target}, which no '
                    "longer exists. Drop the link?"
                ),
                section_hint=file_type,
                evidence=(
                    f'"{_short(holder_title)}" ({holder_id}) references missing '
                    f"related id {target}"
                ),
                titles=[holder_title],
                entity_ids=[holder_id],
                list_key=list_key,
                target_link_id=target,
            )


def check_field_hygiene(
    persona: dict,
    findings: list[dict],
    *,
    enabled_sections: Optional[set[str]] = None,
) -> None:
    """Blank/whitespace-only title fields and single string fields exceeding OVERLONG_FIELD_CHARS."""
    for file_type, spec in sections.SECTION_REGISTRY.items():
        if enabled_sections is not None and file_type not in enabled_sections:
            continue
        section_data = persona.get(file_type)
        if not isinstance(section_data, dict):
            continue
        for list_key, _prefix in spec.id_lists:
            title_field = _TITLE_FIELDS_BY_LIST.get((file_type, list_key))
            for item in section_data.get(list_key) or []:
                if not isinstance(item, dict) or not item.get("id"):
                    continue
                eid = str(item["id"])
                if title_field:
                    raw_title = item.get(title_field)
                    blank = not isinstance(raw_title, str) or not raw_title.strip()
                    missing_field_label = title_field
                else:
                    blank = not search_index.flatten_entity(item)[0].strip()
                    missing_field_label = "title"

                if blank:
                    _add_finding(
                        findings,
                        check="field_hygiene",
                        text=(
                            f"Entry ({eid}) in {file_type}.{list_key} has a blank "
                            f'"{missing_field_label}" title field. Give it a title or remove it?'
                        ),
                        section_hint=file_type,
                        evidence=(
                            f'Blank title field "{missing_field_label}" on {eid} '
                            f"in {file_type}.{list_key} (0 chars)"
                        ),
                        titles=[eid],
                        entity_ids=[eid],
                        subkind="blank_title",
                        list_key=list_key,
                        field_name=missing_field_label,
                    )

                entry_title = search_index.flatten_entity(item)[0] or eid
                for field_name, val in item.items():
                    if field_name in integrity_guard.BOOKKEEPING_KEYS:
                        continue
                    if isinstance(val, str) and len(val) > OVERLONG_FIELD_CHARS:
                        _add_finding(
                            findings,
                            check="field_hygiene",
                            text=(
                                f'"{entry_title}" ({eid}) has an overlong "{field_name}" '
                                f"field (over {OVERLONG_FIELD_CHARS:,} chars). Trim or split it to keep context lean?"
                            ),
                            section_hint=file_type,
                            evidence=(
                                f'"{_short(entry_title, 70)}" ({eid}) field "{field_name}" '
                                f"is {len(val)} chars (limit {OVERLONG_FIELD_CHARS})"
                            ),
                            titles=[str(entry_title)],
                            entity_ids=[eid],
                            subkind="overlong_field",
                            list_key=list_key,
                            field_name=field_name,
                        )


def _collect_findings(user_id: str) -> tuple[dict, set[str], list[dict]]:
    """Load persona & run all five deterministic checks without writing anything."""
    enabled = settings_store.enabled_sections()
    persona = {ft: persona_store.load(ft) for ft in persona_store.VALID_FILES}
    findings: list[dict] = []
    check_passed_target_dates(persona, findings, enabled_sections=enabled)
    check_gone_quiet(user_id, findings, enabled_sections=enabled)
    check_duplicates(user_id, persona, findings, enabled_sections=enabled)
    check_dangling_links(user_id, persona, findings, enabled_sections=enabled)
    check_field_hygiene(persona, findings, enabled_sections=enabled)
    return persona, enabled, findings


def _summarize_checks(findings: list[dict]) -> dict[str, int]:
    summary = {k: 0 for k in CHECK_KEYS}
    for f in findings:
        k = f["check"]
        summary[k] = summary.get(k, 0) + 1
    return summary


_TARGET_DATE_EVIDENCE_RE = re.compile(r"target_date=(\d{4}-\d{2}-\d{2})")
_TARGET_DATE_PAREN_RE = re.compile(r"target date\s*\((\d{4}-\d{2}-\d{2})\)", re.IGNORECASE)
_ISO_DATE_RE = re.compile(r"\b(\d{4}-\d{2}-\d{2})\b")


def _extract_target_date(meta: dict, *, note: str = "", evidence: str = "") -> str:
    raw = str(meta.get("target_date") or "")[:10]
    if raw:
        return raw
    for pattern, text in (
        (_TARGET_DATE_EVIDENCE_RE, evidence),
        (_TARGET_DATE_PAREN_RE, note),
        (_ISO_DATE_RE, f"{evidence} {note}"),
    ):
        match = pattern.search(text or "")
        if match:
            return match.group(1)
    return ""


def _finding_structural_key(
    meta: dict | None,
    *,
    note: str = "",
    evidence: str = "",
) -> tuple | None:
    """Stable identity key for a Curator finding independent of volatile phrasing."""
    if not isinstance(meta, dict):
        return None
    check = meta.get("curator_check")
    entity_ids = [str(eid) for eid in (meta.get("entity_ids") or []) if eid]
    if not check or not entity_ids:
        return None
    subkind = str(meta.get("subkind") or "")
    field_name = str(meta.get("field_name") or "")
    target_link_id = str(meta.get("target_link_id") or "")
    target_date = (
        _extract_target_date(meta, note=note, evidence=evidence)
        if check == "passed_target_dates"
        else str(meta.get("target_date") or "")[:10]
    )
    return (
        str(check),
        subkind,
        tuple(sorted(entity_ids)),
        field_name,
        target_link_id,
        target_date,
    )


def _existing_curator_keys(
    user_id: str,
) -> tuple[set[str], set[tuple], set[str], set[tuple]]:
    """Index open vs dismissed Curator proposals by fingerprint and structural key."""
    import curator_promote

    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select fingerprint, status, data, note, evidence, rationale, section_hint"
            "  from persona_proposals"
            " where user_id = %s"
            "   and origin = 'curator'"
            "   and status in ('pending', 'quarantined', 'rejected', 'promoted')",
            (str(user_id),),
        ).fetchall()

    open_fps: set[str] = set()
    open_keys: set[tuple] = set()
    dismissed_fps: set[str] = set()
    dismissed_keys: set[tuple] = set()

    for row in rows:
        fp = row.get("fingerprint")
        meta = curator_promote.extract_finding_meta(row)
        key = _finding_structural_key(
            meta,
            note=row.get("note") or "",
            evidence=row.get("evidence") or "",
        )
        if row["status"] in ("pending", "quarantined"):
            if fp:
                open_fps.add(fp)
            if key is not None:
                open_keys.add(key)
        else:
            if fp:
                dismissed_fps.add(fp)
            if key is not None:
                dismissed_keys.add(key)

    return open_fps, open_keys, dismissed_fps, dismissed_keys


def _partition_findings(
    user_id: str, raw_findings: list[dict]
) -> tuple[list[dict], list[dict], list[dict]]:
    """Split raw findings into (new_candidates, already_open, dismissed)."""
    open_fps, open_keys, dismissed_fps, dismissed_keys = _existing_curator_keys(user_id)
    new_candidates: list[dict] = []
    already_open: list[dict] = []
    dismissed: list[dict] = []

    for finding in raw_findings:
        fp = proposals_store.fingerprint("note", None, None, finding["text"])
        key = _finding_structural_key(
            finding.get("meta"),
            note=finding.get("text") or "",
            evidence=finding.get("evidence") or "",
        )
        if fp in open_fps or (key is not None and key in open_keys):
            already_open.append(finding)
        elif fp in dismissed_fps or (key is not None and key in dismissed_keys):
            dismissed.append(finding)
        else:
            new_candidates.append(finding)

    return new_candidates, already_open, dismissed


# ---------------------------------------------------------------------------
# Run execution & ledger
# ---------------------------------------------------------------------------


def run_for_user(
    user_id: str,
    *,
    trigger: str = "manual",
    dry_run: bool = False,
    cap: int = PER_RUN_CAP,
    client: str = CURATOR_CLIENT,
    include_run_id_in_last_sweep: bool = True,
) -> dict:
    """Run all five deterministic checks for one user and file at most `cap` proposals."""
    if trigger not in ("manual", "scheduled"):
        raise ValueError(f"invalid curator trigger: {trigger!r}")
    effective_cap = max(1, min(int(cap), MAX_RUN_CAP))
    uid = str(user_id)

    token = db.current_user_id.set(uid)
    try:
        _persona, _enabled, raw_findings = _collect_findings(uid)
        new_candidates, already_open, dismissed = _partition_findings(uid, raw_findings)
        actionable = new_candidates + already_open
        checks_summary = _summarize_checks(actionable)
        over_cap = max(0, len(new_candidates) - effective_cap)
        already_open_count = len(already_open)
        dismissed_count = len(dismissed)

        if dry_run:
            return {
                "run_id": None,
                "user_id": uid,
                "trigger": trigger,
                "mode": "deterministic",
                "found": len(actionable),
                "filed": 0,
                "already_open": already_open_count,
                "dismissed": dismissed_count,
                "suppressed": already_open_count + dismissed_count,
                "over_cap": over_cap,
                "checks_summary": checks_summary,
                "findings": [
                    {
                        "check": f["check"],
                        "text": f["text"],
                        "section_hint": f["section_hint"],
                        "evidence": f["evidence"],
                    }
                    for f in new_candidates[:effective_cap]
                ],
            }

        with db.get_pool().connection() as conn:
            row = conn.execute(
                "insert into curator_runs (user_id, trigger, mode)"
                " values (%s, %s, 'deterministic')"
                " returning id",
                (uid, trigger),
            ).fetchone()
            run_id = str(row["id"])

        filed = 0
        extra_suppressed = 0
        for finding in new_candidates[:effective_cap]:
            rationale = finding.get("rationale") or (
                f"Curator ({finding['check']}): mechanical consistency finding in your persona."
            )
            evidence = finding["evidence"][:MAX_EVIDENCE_CHARS]
            scan = integrity_guard.scan_payload(
                note=finding["text"],
                rationale=rationale,
                evidence=evidence,
                origin="curator",
            )
            is_quarantined = scan.verdict != "clean"
            flag_dicts = scan.flags_as_dicts() if is_quarantined else []

            outcome = proposals_store.create(
                "note",
                client=client,
                origin="curator",
                trust_level="quarantined" if is_quarantined else "untrusted",
                integrity_flags=flag_dicts,
                status="quarantined" if is_quarantined else "pending",
                batch_id=run_id,
                rationale=rationale,
                evidence=evidence,
                note=finding["text"],
                section_hint=finding["section_hint"],
                confidence=finding.get("confidence"),
                data=finding.get("meta"),
            )
            res = outcome["result"]
            if res == "stored":
                filed += 1
            elif res == "quarantined":
                filed += 1
                integrity_guard.record_audit_event(
                    "proposal_quarantined",
                    "curator",
                    target_id=outcome["id"],
                    flags=scan.flags,
                    actor=client,
                    user_id=uid,
                )
            else:
                extra_suppressed += 1

        suppressed_total = already_open_count + dismissed_count + extra_suppressed

        with db.get_pool().connection() as conn:
            conn.execute(
                "update curator_runs"
                "   set found_count = %s,"
                "       filed_count = %s,"
                "       suppressed_count = %s,"
                "       over_cap_count = %s,"
                "       checks_summary = %s::jsonb,"
                "       completed_at = now()"
                " where id = %s and user_id = %s",
                (
                    len(actionable),
                    filed,
                    suppressed_total,
                    over_cap,
                    json.dumps(checks_summary),
                    run_id,
                    uid,
                ),
            )
            conn.execute(
                "delete from curator_runs"
                " where user_id = %s"
                "   and id not in ("
                "       select id from curator_runs"
                "        where user_id = %s"
                "        order by created_at desc, id desc"
                "        limit %s"
                "   )",
                (uid, uid, CURATOR_RUNS_KEEP),
            )

        blob = settings_store.get_settings()
        sweep_entry = {
            "at": date.today().isoformat(),
            "examined": len(actionable),
            "filed": filed,
        }
        if include_run_id_in_last_sweep:
            sweep_entry["run_id"] = run_id
        blob[SWEEP_KEY] = sweep_entry
        settings_store.set_settings(blob)

        return {
            "run_id": run_id,
            "user_id": uid,
            "trigger": trigger,
            "mode": "deterministic",
            "found": len(actionable),
            "filed": filed,
            "already_open": already_open_count,
            "dismissed": dismissed_count,
            "suppressed": suppressed_total,
            "over_cap": over_cap,
            "checks_summary": checks_summary,
        }
    finally:
        db.current_user_id.reset(token)


def run_all(
    *,
    trigger: str = "scheduled",
    dry_run: bool = False,
    only_user: Optional[str] = None,
    cap: int = PER_RUN_CAP,
    client: str = CURATOR_CLIENT,
    include_run_id_in_last_sweep: bool = True,
) -> list[dict]:
    """Run deterministic Curator across one or all users."""
    db.ensure_vector_schema()
    with db.get_pool().connection() as conn:
        if only_user:
            users = [
                r["id"]
                for r in conn.execute(
                    "select id from users where id = %s", (only_user,)
                ).fetchall()
            ]
        else:
            users = [r["id"] for r in conn.execute("select id from users").fetchall()]
    return [
        run_for_user(
            str(uid),
            trigger=trigger,
            dry_run=dry_run,
            cap=cap,
            client=client,
            include_run_id_in_last_sweep=include_run_id_in_last_sweep,
        )
        for uid in users
    ]


def list_runs(user_id: str, limit: int = 20) -> list[dict]:
    """Newest-first Curator run history for one user (limit clamped 1..50)."""
    clamped = max(1, min(int(limit), 50))
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select id, trigger, mode, found_count, filed_count,"
            "       suppressed_count, over_cap_count, checks_summary,"
            "       created_at, completed_at"
            "  from curator_runs"
            " where user_id = %s"
            " order by created_at desc, id desc"
            " limit %s",
            (str(user_id), clamped),
        ).fetchall()
    return [
        {
            "id": str(r["id"]),
            "trigger": r["trigger"],
            "mode": r["mode"],
            "found_count": int(r["found_count"]),
            "filed_count": int(r["filed_count"]),
            "suppressed_count": int(r["suppressed_count"]),
            "over_cap_count": int(r["over_cap_count"]),
            "checks_summary": r["checks_summary"] or {},
            "created_at": r["created_at"].isoformat() if r["created_at"] else None,
            "completed_at": r["completed_at"].isoformat() if r["completed_at"] else None,
        }
        for r in rows
    ]


# ---------------------------------------------------------------------------
# Persona Health digest & opt-in weekly email
# ---------------------------------------------------------------------------


def _tokens_for_payload(payload: object) -> tuple[int, int]:
    serialized = json.dumps(payload, separators=(",", ":"), default=str)
    chars = len(serialized)
    return chars, math.ceil(chars / 4)


def _compute_provenance_summary(user_id: str, persona: dict, enabled: set) -> dict:
    """Truthful authorship partition over live entities in enabled sections.

    Buckets are mutually exclusive and sum to `total_entities`. Historical
    approved/promoted proposals fill gaps where `persona_provenance` is absent
    or only carries `kept_at` (pre-provenance review approvals).
    """
    uid = str(user_id)
    live_ids: list[str] = []
    for section_key in sections.PACK_META:
        if section_key not in enabled:
            continue
        blob = persona.get(section_key) or {}
        live_ids.extend(
            str(eid) for eid in persona_store._entities(section_key, blob)
        )
    live_ids = sorted(set(live_ids))

    with db.get_pool().connection() as conn:
        if live_ids:
            prov_rows = conn.execute(
                "select entity_id, added_via, changed_via, proposal_id, origin"
                "  from persona_provenance"
                " where user_id = %s and entity_id = any(%s)",
                (uid, live_ids),
            ).fetchall()
            link_rows = conn.execute(
                "select promoted_to,"
                "       (array_agg(origin order by resolved_at desc nulls last,"
                "                  created_at desc, id desc))[1] as origin,"
                "       bool_or(origin = 'agent_proposed') as has_agent_proposed"
                "  from persona_proposals"
                " where user_id = %s"
                "   and status in ('approved', 'promoted')"
                "   and promoted_to = any(%s)"
                " group by promoted_to",
                (uid, live_ids),
            ).fetchall()
        else:
            prov_rows = []
            link_rows = []
        total_row = conn.execute(
            "select count(*) as n from persona_proposals"
            " where user_id = %s"
            "   and status in ('approved', 'promoted')"
            "   and origin = 'agent_proposed'",
            (uid,),
        ).fetchone()

    prov_map = {str(r["entity_id"]): r for r in prov_rows}
    links = {
        str(r["promoted_to"]): r["origin"]
        for r in link_rows
        if r["promoted_to"] is not None
    }
    agent_linked_ids = {
        str(r["promoted_to"])
        for r in link_rows
        if r["promoted_to"] is not None and r["has_agent_proposed"]
    }

    buckets = {
        "user_authored": 0,
        "assistant_approved": 0,
        "imported": 0,
        "curator_approved": 0,
        "agent_direct": 0,
    }
    assistant_edited_user_entities = 0

    for eid in live_ids:
        pp = prov_map.get(eid) or {}
        added_via = pp.get("added_via")
        changed_via = pp.get("changed_via")
        origin = pp.get("origin")
        linked_origin = links.get(eid)
        review_write = added_via == "review" or (
            added_via is None and changed_via == "review"
        )
        effective_origin = origin or linked_origin
        if effective_origin is None and review_write:
            effective_origin = "agent_proposed"

        if added_via == "assistant" or (
            added_via is None and origin == "agent_direct"
        ):
            bucket = "agent_direct"
        elif origin == "imported" or (
            added_via == "review" and linked_origin == "imported"
        ):
            bucket = "imported"
        elif origin == "curator" and added_via == "review":
            bucket = "curator_approved"
        elif (
            (added_via == "review" and effective_origin == "agent_proposed")
            or (
                added_via is None
                and changed_via == "review"
                and effective_origin == "agent_proposed"
            )
            or (added_via is None and linked_origin == "agent_proposed")
        ):
            bucket = "assistant_approved"
        else:
            bucket = "user_authored"

        buckets[bucket] += 1
        if bucket == "user_authored" and changed_via == "review" and (
            effective_origin == "agent_proposed"
            or eid in agent_linked_ids
        ):
            assistant_edited_user_entities += 1

    total_entities = len(live_ids)
    agent_direct = buckets["agent_direct"]
    return {
        "total_entities": total_entities,
        "user_authored": buckets["user_authored"],
        "assistant_approved": buckets["assistant_approved"],
        "imported": buckets["imported"],
        "curator_approved": buckets["curator_approved"],
        "agent_direct": agent_direct,
        "assistant_approvals_total": (
            int(total_row["n"]) if total_row is not None else 0
        ),
        "assistant_edited_user_entities": assistant_edited_user_entities,
        "human_verified_entities": total_entities - agent_direct,
        "unverified_direct_writes": agent_direct,
    }


def _compute_digest_with_findings(user_id: str) -> tuple[dict, list[dict]]:
    import server

    uid = str(user_id)
    persona, enabled, raw_findings = _collect_findings(uid)
    new_candidates, already_open, _dismissed = _partition_findings(uid, raw_findings)
    findings = new_candidates + already_open

    scope_tokens: dict[str, int] = {}
    for scope_name in ("minimal", "professional", "full"):
        ctx = server.get_scoped_context(scope_name)
        _chars, tok = _tokens_for_payload(ctx)
        scope_tokens[scope_name] = tok

    by_section = []
    for section_key in sections.PACK_META:
        blob = persona.get(section_key) or {}
        entities = len(persona_store._entities(section_key, blob))
        chars, tok = _tokens_for_payload(blob)
        by_section.append(
            {
                "section": section_key,
                "entities": entities,
                "chars": chars,
                "tokens": tok,
                "disabled": section_key not in enabled,
            }
        )

    summary = _summarize_checks(findings)
    overlong_count = sum(
        1 for f in findings if f["check"] == "field_hygiene" and f.get("subkind") == "overlong_field"
    )
    hygiene = {
        "stale_count": summary["gone_quiet"],
        "duplicate_candidates": summary["duplicates"],
        "passed_goals": summary["passed_target_dates"],
        "dangling_links": summary["dangling_links"],
        "overlong_fields": overlong_count,
    }

    counts = proposals_store.pending_counts()
    open_batches = len(proposals_store.list_batches())
    queue = {
        "pending_entity": int(counts.get("entity", 0)),
        "pending_note": int(counts.get("note", 0)),
        "quarantined": int(counts.get("quarantined", 0)),
        "open_batches": open_batches,
    }

    with db.get_pool().connection() as conn:
        changes_row = conn.execute(
            "select count(*) as n from persona_entity_revisions"
            " where user_id = %s and created_at >= now() - interval '7 days'",
            (uid,),
        ).fetchone()
        last_run_row = conn.execute(
            "select id, trigger, found_count, filed_count, completed_at"
            "  from curator_runs"
            " where user_id = %s"
            " order by created_at desc, id desc"
            " limit 1",
            (uid,),
        ).fetchone()

    last_curator_run = None
    if last_run_row is not None:
        last_curator_run = {
            "id": str(last_run_row["id"]),
            "trigger": last_run_row["trigger"],
            "found_count": int(last_run_row["found_count"]),
            "filed_count": int(last_run_row["filed_count"]),
            "completed_at": (
                last_run_row["completed_at"].isoformat()
                if last_run_row["completed_at"]
                else None
            ),
        }

    digest = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tokens": {
            "minimal": scope_tokens["minimal"],
            "professional": scope_tokens["professional"],
            "full": scope_tokens["full"],
            "by_section": by_section,
        },
        "receipts": mcp_activity.token_totals(uid),
        "hygiene": hygiene,
        "queue": queue,
        "provenance": _compute_provenance_summary(uid, persona, enabled),
        "recent_changes_7d": int(changes_row["n"]) if changes_row else 0,
        "last_curator_run": last_curator_run,
    }
    return digest, findings


def health_digest(user_id: str) -> dict:
    """Pure read-only Persona Health digest for one user (zero writes, zero LLM)."""
    uid = str(user_id)
    token = db.current_user_id.set(uid)
    try:
        digest, _findings = _compute_digest_with_findings(uid)
        return digest
    finally:
        db.current_user_id.reset(token)


def sanitize_digest_title(raw: str) -> str:
    """Strip control chars, redact secret patterns, collapse whitespace, cap at 80 chars."""
    raw_str = "" if raw is None else str(raw)
    if secret_patterns.match_secret(raw_str):
        return "[redacted]"
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", raw_str)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        return "[untitled]"
    if secret_patterns.match_secret(cleaned):
        return "[redacted]"
    if len(cleaned) > MAX_DIGEST_TITLE_CHARS:
        cleaned = cleaned[: MAX_DIGEST_TITLE_CHARS - 1].rstrip() + "…"
    return cleaned


def _format_finding_digest_title(finding: dict) -> str:
    titles = finding.get("titles") or []
    if finding["check"] == "duplicates" and len(titles) >= 2:
        a = sanitize_digest_title(titles[0])
        b = sanitize_digest_title(titles[1])
        combined = f"{a} / {b}"
        if len(combined) > MAX_DIGEST_TITLE_CHARS:
            combined = combined[: MAX_DIGEST_TITLE_CHARS - 1].rstrip() + "…"
        return combined
    if titles:
        return sanitize_digest_title(titles[0])
    return "[untitled]"


_DIGEST_CATEGORIES: tuple[tuple[str, str], ...] = (
    ("passed_target_dates", "Passed-deadline goals"),
    ("gone_quiet", "Stale unread entries"),
    ("duplicates", "Duplicate candidates"),
    ("dangling_links", "Dangling-link holders"),
)


def format_digest_email(digest: dict, findings: list[dict]) -> tuple[str, str, str]:
    """Build (subject, text, html) for the weekly Persona Health email.

    Never includes persona prose, field values, notes, or evidence quotes.
    """
    subject = DIGEST_EMAIL_SUBJECT
    tokens = digest["tokens"]
    hygiene = digest["hygiene"]
    queue = digest["queue"]

    # Group sanitized titles by actionable category, applying 10/category and 25 total caps.
    by_check: dict[str, list[str]] = {k: [] for k, _label in _DIGEST_CATEGORIES}
    for f in findings:
        if f["check"] in by_check:
            by_check[f["check"]].append(_format_finding_digest_title(f))

    rendered_categories: list[tuple[str, list[str], int]] = []
    remaining_total = MAX_DIGEST_TITLES_TOTAL
    unshown_tail = 0

    for check_key, label in _DIGEST_CATEGORIES:
        items = by_check[check_key]
        if not items:
            continue
        take = min(len(items), MAX_DIGEST_TITLES_PER_CATEGORY, remaining_total)
        remaining_total -= take
        omitted = len(items) - take
        if take > 0:
            rendered_categories.append((label, items[:take], omitted))
        else:
            unshown_tail += len(items)

    text_lines = [
        "Your weekly MyGist Persona Health digest",
        "",
        "Context size (estimated tokens):",
        f"  minimal: {tokens['minimal']} | professional: {tokens['professional']} | full: {tokens['full']}",
        "",
        "Sections:",
    ]
    for sec in tokens["by_section"]:
        state = "disabled" if sec["disabled"] else "active"
        text_lines.append(
            f"  - {sec['section']} ({state}): {sec['entities']} entries, ~{sec['tokens']} tokens"
        )

    text_lines.extend([
        "",
        "Hygiene & queue:",
        (
            f"  stale={hygiene['stale_count']}, duplicates={hygiene['duplicate_candidates']}, "
            f"passed_goals={hygiene['passed_goals']}, dangling_links={hygiene['dangling_links']}, "
            f"overlong_fields={hygiene['overlong_fields']}"
        ),
        (
            f"  pending_entity={queue['pending_entity']}, pending_note={queue['pending_note']}, "
            f"quarantined={queue['quarantined']}, open_batches={queue['open_batches']}, "
            f"recent_changes_7d={digest['recent_changes_7d']}"
        ),
    ])

    if rendered_categories:
        text_lines.extend(["", "Actionable items (titles only):"])
        for label, shown, omitted in rendered_categories:
            text_lines.append(f"  {label}:")
            for title in shown:
                text_lines.append(f"    - {title}")
            if omitted > 0:
                text_lines.append(f"    ...and {omitted} more in MyGist")
        if unshown_tail > 0:
            text_lines.append(f"  ...and {unshown_tail} more in MyGist")

    # Self-contained HTML body with strict html.escape(..., quote=True) on every rendered string.
    html_parts = [
        "<!doctype html><html><body style=\"font-family:system-ui,-apple-system,sans-serif;color:#111827;line-height:1.5;max-width:600px;margin:0 auto;padding:24px;\">",
        f"<h2 style=\"margin:0 0 12px;\">{html.escape(subject, quote=True)}</h2>",
        "<p style=\"margin:0 0 16px;color:#4b5563;\">Weekly summary of your persona size, recent activity, and hygiene findings.</p>",
        "<h3 style=\"margin:16px 0 6px;\">Context size (estimated tokens)</h3>",
        f"<p style=\"margin:0 0 12px;\">minimal: <strong>{int(tokens['minimal'])}</strong> &middot; "
        f"professional: <strong>{int(tokens['professional'])}</strong> &middot; "
        f"full: <strong>{int(tokens['full'])}</strong></p>",
        "<h3 style=\"margin:16px 0 6px;\">Sections</h3><ul>",
    ]
    for sec in tokens["by_section"]:
        sec_name = html.escape(str(sec["section"]), quote=True)
        state = "disabled" if sec["disabled"] else "active"
        html_parts.append(
            f"<li><strong>{sec_name}</strong> ({state}): {int(sec['entities'])} entries, ~{int(sec['tokens'])} tokens</li>"
        )
    html_parts.extend([
        "</ul>",
        "<h3 style=\"margin:16px 0 6px;\">Hygiene &amp; queue</h3>",
        f"<p style=\"margin:0 0 12px;\">Stale: {int(hygiene['stale_count'])} &middot; "
        f"Duplicates: {int(hygiene['duplicate_candidates'])} &middot; "
        f"Passed goals: {int(hygiene['passed_goals'])} &middot; "
        f"Dangling links: {int(hygiene['dangling_links'])} &middot; "
        f"Overlong fields: {int(hygiene['overlong_fields'])}<br>"
        f"Pending entity: {int(queue['pending_entity'])} &middot; "
        f"Pending note: {int(queue['pending_note'])} &middot; "
        f"Quarantined: {int(queue['quarantined'])} &middot; "
        f"Open batches: {int(queue['open_batches'])} &middot; "
        f"Recent changes (7d): {int(digest['recent_changes_7d'])}</p>",
    ])
    if rendered_categories:
        html_parts.append("<h3 style=\"margin:16px 0 6px;\">Actionable items (titles only)</h3>")
        for label, shown, omitted in rendered_categories:
            html_parts.append(f"<h4 style=\"margin:10px 0 4px;\">{html.escape(label, quote=True)}</h4><ul>")
            for title in shown:
                html_parts.append(f"<li>{html.escape(title, quote=True)}</li>")
            if omitted > 0:
                html_parts.append(
                    f"<li><em>{html.escape(f'...and {omitted} more in MyGist', quote=True)}</em></li>"
                )
            html_parts.append("</ul>")
        if unshown_tail > 0:
            html_parts.append(
                f"<p><em>{html.escape(f'...and {unshown_tail} more in MyGist', quote=True)}</em></p>"
            )
    html_parts.append("</body></html>")

    return subject, "\n".join(text_lines), "".join(html_parts)


def send_digest_for_user(user_id: str, *, dry_run: bool = False) -> dict:
    """Send weekly Persona Health digest email for one user if opted in and actionable."""
    uid = str(user_id)
    token = db.current_user_id.set(uid)
    try:
        if not settings_store.get_health_digest_email():
            return {"user_id": uid, "status": "skipped", "reason": "opt_out"}

        who = feedback_store.sender(uid)
        email = who.get("email")
        if not email:
            return {"user_id": uid, "status": "skipped", "reason": "no_email"}

        digest, findings = _compute_digest_with_findings(uid)
        hygiene_total = sum(digest["hygiene"].values())
        queue_total = (
            digest["queue"]["pending_entity"]
            + digest["queue"]["pending_note"]
            + digest["queue"]["quarantined"]
        )
        if hygiene_total == 0 and digest["recent_changes_7d"] == 0 and queue_total == 0:
            return {"user_id": uid, "status": "skipped", "reason": "no_activity"}

        subject, text, html_body = format_digest_email(digest, findings)
        if dry_run:
            return {"user_id": uid, "status": "dry_run", "to": email, "subject": subject}

        sent = mailer.send_email(email, subject, text, html=html_body)
        return {"user_id": uid, "status": "sent" if sent else "printed", "to": email}
    finally:
        db.current_user_id.reset(token)


def send_health_digests(
    *, dry_run: bool = False, only_user: Optional[str] = None
) -> list[dict]:
    """Cron entrypoint to send opt-in weekly Persona Health digests."""
    db.ensure_vector_schema()
    with db.get_pool().connection() as conn:
        if only_user:
            users = [
                r["id"]
                for r in conn.execute(
                    "select id from users where id = %s", (only_user,)
                ).fetchall()
            ]
        else:
            users = [r["id"] for r in conn.execute("select id from users").fetchall()]
    return [send_digest_for_user(str(uid), dry_run=dry_run) for uid in users]
