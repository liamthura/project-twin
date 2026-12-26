"""MYGIST-33: deterministic Curator finding preview and promotion.

Curator findings are observations about existing persona entries. Turning one
into a practical edit is a deterministic, zero-egress operation: every
suggested value is derived only from the user's own live persona data, never
from proposal prose. The user reviews an editable diff before anything writes.
"""
from __future__ import annotations

import copy
import json
import re
from datetime import date

import curator
import integrity_guard
import persona_store
import proposal_resolution
import proposals_store
import search_index
import sections

OVERLONG_TARGET_CHARS = 1800
HARD_MAX_CHARS = 12000
TITLE_MAX_CHARS = 120
EXTRACT_ITEM_MAX_CHARS = 180
EXTRACT_ITEM_MAX_COUNT = 5

# Bookkeeping keys never accepted from a user edit payload.
BOOKKEEPING_KEYS = frozenset(
    {
        "id",
        "added_date",
        "timestamp",
        "last_updated",
        "updated_at",
        "created_at",
        "_meta",
        "stale",
    }
)
STRUCTURED_FIELDS = ("key_decisions", "followup_items")
ALL_MODES = frozenset(
    {
        "edit_entity",
        "remove_entity",
        "unlink_entity",
        "keep_entity",
        "merge_entities",
        "link_entities",
    }
)

_PREFIXED_ID_RE = re.compile(
    r"(?<![A-Za-z0-9_])(?:"
    + "|".join(
        re.escape(prefix)
        for prefix, _loc in sorted(
            search_index._PREFIXES, key=lambda kv: len(kv[0]), reverse=True
        )
    )
    + r")[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*"
)

_CHECK_RE = re.compile(
    r"Curator\s*\(\s*(passed_target_dates|gone_quiet|duplicates|dangling_links|field_hygiene)",
    re.IGNORECASE,
)


def _humanize(name: str) -> str:
    return str(name or "").replace("_", " ").strip().capitalize()


def _get(obj, key: str, default=None):
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


# ---------------------------------------------------------------------------
# Finding metadata: structured storage + deterministic legacy parser
# ---------------------------------------------------------------------------


def _extract_entity_ids(*texts: str) -> list[str]:
    found: list[str] = []
    seen: set[str] = set()
    for text in texts:
        for match in _PREFIXED_ID_RE.finditer(str(text or "")):
            eid = match.group(0)
            if eid in seen:
                continue
            if search_index.entity_location(eid) is None:
                continue
            seen.add(eid)
            found.append(eid)
    return found


def _location_for(
    eid: str | None, proposal: dict
) -> tuple[str | None, str | None]:
    if eid:
        loc = search_index.entity_location(eid)
        if loc:
            return loc
    hint = proposal.get("section_hint")
    if hint:
        spec = sections.SECTION_REGISTRY.get(hint)
        if spec and len(spec.id_lists) == 1:
            return hint, spec.id_lists[0][0]
    return None, None


def extract_finding_meta(proposal: dict) -> dict | None:
    """Return structured finding metadata, falling back to legacy templates.

    New runs store a `data` dict with `curator_check`; historical rows with
    `data = NULL` are parsed deterministically from Curator's fixed templates.
    """
    data = proposal.get("data")
    if isinstance(data, dict) and data.get("curator_check"):
        meta = dict(data)
        meta.setdefault("subkind", None)
        meta.setdefault("section", None)
        meta.setdefault("list_key", None)
        meta.setdefault("entity_ids", [])
        meta.setdefault("field_name", None)
        meta.setdefault("target_link_id", None)
        if not meta.get("section") or not meta.get("list_key"):
            first = (meta.get("entity_ids") or [None])[0]
            sec, lk = _location_for(first, proposal)
            meta["section"] = meta.get("section") or sec
            meta["list_key"] = meta.get("list_key") or lk
        return meta

    rationale = str(proposal.get("rationale") or "")
    evidence = str(proposal.get("evidence") or "")
    note = str(proposal.get("note") or "")

    m = _CHECK_RE.search(rationale)
    if m:
        check = m.group(1).lower()
    elif re.search(r'references missing related id|links to .* no longer exists', f"{evidence} {note}"):
        check = "dangling_links"
    elif re.search(r"is still active but its target date", note):
        check = "passed_target_dates"
    elif re.search(r"has not changed in \d+ days", note):
        check = "gone_quiet"
    elif re.search(r"duplicate|similar entries", note, re.IGNORECASE):
        check = "duplicates"
    elif re.search(r'overlong|blank title', f"{evidence} {note}", re.IGNORECASE):
        check = "field_hygiene"
    else:
        return None

    subkind = None
    field_name = None
    target_link_id = None
    entity_ids: list[str] = []

    if check == "field_hygiene":
        blank = re.search(r'Blank title field "([^"]+)"', evidence)
        if blank:
            subkind = "blank_title"
            field_name = blank.group(1)
        else:
            over = re.search(r'field "([^"]+)" is [\d,]+ chars', evidence)
            if not over:
                over = re.search(r'has an overlong "([^"]+)" field', note)
            if over:
                subkind = "overlong_field"
                field_name = over.group(1)
        entity_ids = _extract_entity_ids(evidence, note, rationale)
    elif check == "dangling_links":
        target_match = re.search(
            r"references missing related id\s+([^\s,;)\]\"']+)", evidence
        )
        if target_match:
            target_link_id = target_match.group(1).rstrip(".,;:)")
        holder_match = re.search(
            r"\(([A-Za-z0-9_]+)\)\s+references missing related id", evidence
        )
        if holder_match:
            entity_ids = [holder_match.group(1)]
        else:
            entity_ids = [
                eid
                for eid in _extract_entity_ids(evidence, note, rationale)
                if eid != target_link_id
            ]
        entity_ids = [eid for eid in entity_ids if search_index.entity_location(eid)]
    elif check == "duplicates":
        desc = ""
        kind_match = re.search(r"duplicates\s*·\s*([^)]+)", rationale, re.IGNORECASE)
        if kind_match:
            desc = kind_match.group(1).lower()
        else:
            desc = f"{note} {evidence}".lower()
        if "exact" in desc:
            subkind = "exact"
        elif "name" in desc or "possible duplicate name" in desc:
            subkind = "name_match"
        elif "semantic" in desc or "similar" in desc or "content" in desc:
            subkind = "semantic_corroborated"
        entity_ids = _extract_entity_ids(evidence, note, rationale)[:2]
    else:
        entity_ids = _extract_entity_ids(evidence, note, rationale)

    if check == "passed_target_dates":
        first = entity_ids[0] if entity_ids else None
        section, list_key = "goals", "goals"
        if first and search_index.entity_location(first):
            section, list_key = search_index.entity_location(first)
    elif check == "duplicates":
        first = entity_ids[0] if entity_ids else None
        section, list_key = _location_for(first, proposal)
    else:
        first = entity_ids[0] if entity_ids else None
        section, list_key = _location_for(first, proposal)

    return {
        "curator_check": check,
        "subkind": subkind,
        "section": section,
        "list_key": list_key,
        "entity_ids": entity_ids,
        "field_name": field_name,
        "target_link_id": target_link_id,
    }


# ---------------------------------------------------------------------------
# Manifest & entity helpers
# ---------------------------------------------------------------------------


def _find_list_node(section: str, list_key: str) -> dict | None:
    meta = sections.PACK_META.get(section)
    if not meta:
        return None

    def walk(nodes):
        for node in nodes or []:
            if (
                node.get("kind") == "list"
                and (node.get("path") or []) == [list_key]
            ):
                return node
            found = walk(node.get("sections") or [])
            if found:
                return found
        return None

    return walk(meta.get("sections") or [])


def _element_and_declared(
    section: str, list_key: str
) -> tuple[dict, dict[str, dict], list[dict]]:
    node = _find_list_node(section, list_key)
    element = (node or {}).get("element") or {}
    declared: dict[str, dict] = {}
    ordered: list[dict] = []
    for field in element.get("fields") or []:
        name = field.get("name")
        if not name:
            continue
        declared[name] = field
        ordered.append(field)
    return element, declared, ordered


def _is_editable_field(field: dict) -> bool:
    name = field.get("name")
    if not name or name in BOOKKEEPING_KEYS:
        return False
    if field.get("ui_only") or field.get("write_only"):
        return False
    return True


def _editable_fields(section: str, list_key: str) -> list[dict]:
    _element, _declared, ordered = _element_and_declared(section, list_key)
    return [field for field in ordered if _is_editable_field(field)]


def _title_field(element: dict, declared: dict[str, dict]) -> str:
    for field in declared.values():
        if field.get("role") == "title":
            return field["name"]
    return element.get("identifier") or "title"


def _entry_title(entry: dict) -> str:
    try:
        title = search_index.flatten_entity(entry)[0]
    except Exception:
        title = ""
    if title:
        return str(title)
    for key in ("title", "name", "topic", "item"):
        if isinstance(entry.get(key), str) and entry[key].strip():
            return entry[key]
    return str(entry.get("id") or "")


def _section_title(section: str) -> str:
    return (sections.PACK_META.get(section) or {}).get("title") or section


def _target_summary(
    proposal_id: str,
    section: str,
    list_key: str,
    entry: dict | None,
    eid: str,
    field_name: str | None = None,
) -> dict:
    element, _declared, _ordered = _element_and_declared(section, list_key)
    entity_type = element.get("entity") or list_key
    title = _entry_title(entry) if entry is not None else eid
    return {
        "section": section,
        "section_title": _section_title(section),
        "entity_type": entity_type,
        "entity": entity_type,
        "entity_id": eid,
        "id": eid,
        "title": title,
        "field_name": field_name,
    }


def _find_entry(blob: dict, list_key: str, eid: str) -> dict | None:
    for item in blob.get(list_key) or []:
        if isinstance(item, dict) and str(item.get("id")) == str(eid):
            return item
    return None


def _check_label(check: str, subkind: str | None) -> str:
    if check == "field_hygiene" and subkind == "overlong_field":
        return "Field hygiene · Overlong field"
    if check == "field_hygiene" and subkind == "blank_title":
        return "Field hygiene · Blank title"
    if check == "duplicates":
        suffix = {
            "exact": "Exact match",
            "name_match": "Name match",
            "semantic_corroborated": "Similar content",
        }.get(subkind or "")
        return f"Duplicates · {suffix}" if suffix else "Duplicates"
    return {
        "passed_target_dates": "Passed target dates",
        "gone_quiet": "Gone quiet",
        "dangling_links": "Dangling links",
        "field_hygiene": "Field hygiene",
    }.get(check, check)


def _field_entry(
    key: str,
    label: str,
    ftype: str,
    *,
    required: bool = False,
    recommended: int | None = None,
    values: list | None = None,
) -> dict:
    out = {
        "key": key,
        "label": label,
        "type": ftype,
        "required": bool(required),
    }
    if recommended is not None:
        out["recommended_max_chars"] = recommended
    if values is not None:
        out["values"] = list(values)
    return out


def _ui_type(fdef: dict) -> str:
    ftype = fdef.get("type") or "text"
    if ftype in ("longtext", "strings", "enum", "date", "text", "list"):
        return ftype
    return "text"


def _manifest_field_entry(
    name: str,
    fdef: dict,
    *,
    recommended: int | None = None,
) -> dict:
    ftype = _ui_type(fdef)
    if ftype == "longtext" and recommended is None:
        recommended = curator.OVERLONG_FIELD_CHARS
    return _field_entry(
        name,
        fdef.get("label") or _humanize(name),
        ftype,
        required=bool(fdef.get("required")),
        recommended=recommended,
        values=fdef.get("values") if ftype == "enum" else None,
    )


def _diff_entry(
    key: str,
    label: str,
    before,
    after,
    recommended: int | None = None,
) -> dict:
    out = {
        "field": key,
        "label": label,
        "before": copy.deepcopy(before),
        "after": copy.deepcopy(after),
    }
    if isinstance(before, str) and isinstance(after, str):
        out["before_chars"] = len(before)
        out["after_chars"] = len(after)
    if recommended is not None:
        out["recommended_max_chars"] = recommended
    return out


# ---------------------------------------------------------------------------
# Deterministic text condensation & extraction
# ---------------------------------------------------------------------------


def _normalize_text(raw: str) -> str:
    text = str(raw or "").replace("\r\n", "\n").replace("\r", "\n")
    lines = [re.sub(r"[ \t]+", " ", line).rstrip() for line in text.split("\n")]
    text = "\n".join(lines)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _trim_at_boundary(text: str, limit: int, *, prefer_sentence: bool = True) -> str:
    if len(text) <= limit:
        return text.strip()
    if limit <= 0:
        return ""
    slice_ = text[:limit]
    if prefer_sentence:
        last_sentence = -1
        for match in re.finditer(r"[.!?](?:[\"'”’)\]]+)", slice_):
            last_sentence = match.end()
        if last_sentence < 0:
            for match in re.finditer(r"[.!?]", slice_):
                last_sentence = match.end()
        if last_sentence >= max(1, int(limit * 0.35)):
            return slice_[:last_sentence].strip()
    # Word boundary: never split a word.
    if len(slice_) < len(text) and slice_[-1].isalnum() and text[limit].isalnum():
        cut = slice_[: max(slice_.rfind(" "), slice_.rfind("\n"))]
        if cut.strip():
            return cut.strip()
    cut = slice_[: max(slice_.rfind(" "), slice_.rfind("\n"))]
    if cut.strip():
        return cut.strip()
    return slice_.strip()


def _clean_item(text: str) -> str:
    item = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(item) > EXTRACT_ITEM_MAX_CHARS:
        item = _trim_at_boundary(item, EXTRACT_ITEM_MAX_CHARS, prefer_sentence=False)
    return item.strip()


_LABEL_PREFIX_RE = re.compile(
    r"^\s*(?:[-*•]\s*)?(?:decision\s*:\s*|todo\s*:\s*|follow(?:\s|-)?up\s*:\s*|next\s*:\s*)",
    re.IGNORECASE,
)


def _extract_decision_prefix(text: str) -> str:
    return _LABEL_PREFIX_RE.sub("", text, count=1).strip()


_DECISION_RE = re.compile(
    r"^\s*(?:[-*•]\s*)?(?:decision\s*:\s*|(?:chose|picked)\b)",
    re.IGNORECASE,
)
_FOLLOWUP_RE = re.compile(
    r"^\s*(?:[-*•]\s*)?(?:todo\s*:\s*|follow(?:\s|-)?up\s*:\s*|next\s*:\s*)",
    re.IGNORECASE,
)
_SENTENCE_SPLIT_RE = re.compile(
    r"(?<=[.!?])\s+(?=[A-Z0-9\"“'(\[])"
)


def _extract_structured_items(
    text: str,
    *,
    extract_decisions: bool = True,
    extract_followups: bool = True,
) -> tuple[str, list[str], list[str]]:
    """Pull explicit decision / follow-up sentences into structured lists.

    Returns `(remaining_text, key_decisions, followup_items)`.
    """
    decisions: list[str] = []
    followups: list[str] = []
    kept_lines: list[str] = []

    for line in text.split("\n"):
        if not line.strip():
            kept_lines.append("")
            continue
        sentences = [
            s.strip() for s in _SENTENCE_SPLIT_RE.split(line.strip()) if s.strip()
        ]
        remaining_sentences: list[str] = []
        for sentence in sentences or [line.strip()]:
            if extract_decisions and _DECISION_RE.match(sentence):
                if not _append_item(decisions, sentence, _DECISION_RE):
                    remaining_sentences.append(sentence)
            elif extract_followups and _FOLLOWUP_RE.match(sentence):
                if not _append_item(followups, sentence, _FOLLOWUP_RE):
                    remaining_sentences.append(sentence)
            else:
                remaining_sentences.append(sentence)
        if remaining_sentences:
            kept_lines.append(" ".join(remaining_sentences))

    remaining = re.sub(r"\n{3,}", "\n\n", "\n".join(kept_lines)).strip()
    return remaining, decisions[:EXTRACT_ITEM_MAX_COUNT], followups[:EXTRACT_ITEM_MAX_COUNT]


def _append_item(items: list[str], sentence: str, pattern: re.Pattern) -> bool:
    if len(items) >= EXTRACT_ITEM_MAX_COUNT:
        return False
    if pattern is not None and not pattern.match(sentence):
        return False
    cleaned = _clean_item(_extract_decision_prefix(sentence))
    if not cleaned:
        return False
    key = cleaned.lower()
    if any(existing.lower() == key for existing in items):
        return True
    items.append(cleaned)
    return True


def condense_text(raw: str, limit: int = OVERLONG_TARGET_CHARS) -> str:
    """Deterministically condense text to <= `limit` at clean boundaries."""
    text = _normalize_text(raw)
    if len(text) <= limit:
        return text
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    if not paragraphs:
        return ""

    units: list[tuple[str, str]] = []
    for p_idx, paragraph in enumerate(paragraphs):
        lines = [ln.strip() for ln in paragraph.split("\n") if ln.strip()]
        is_listy = any(
            re.match(r"^(?:[-*•]|\d+[.)])\s+", ln) for ln in lines
        ) or len(lines) > 1
        if is_listy:
            for l_idx, line in enumerate(lines):
                if p_idx == 0 and l_idx == 0:
                    sep = ""
                elif l_idx == 0 and p_idx > 0:
                    sep = "\n\n"
                else:
                    sep = "\n"
                units.append((sep, line))
        else:
            sentences = [
                s.strip() for s in _SENTENCE_SPLIT_RE.split(paragraph) if s.strip()
            ]
            for s_idx, sentence in enumerate(sentences):
                if p_idx == 0 and s_idx == 0:
                    sep = ""
                elif s_idx == 0 and p_idx > 0:
                    sep = "\n\n"
                else:
                    sep = " "
                units.append((sep, sentence))

    out = ""
    for sep, unit in units:
        joiner = sep if out else ""
        candidate = out + joiner + unit
        if len(candidate) <= limit:
            out = candidate
            continue
        remaining = limit - len(out) - len(joiner)
        if remaining > 20:
            chunk = _trim_at_boundary(unit, remaining, prefer_sentence=True)
            if chunk:
                out = out + joiner + chunk
        break
    return out.strip()[:limit]


def _condense_with_extraction(
    raw: str,
    declared: dict[str, dict],
    entry: dict,
) -> tuple[str, dict[str, list[str]]]:
    text = _normalize_text(raw)
    structured_targets = [
        name
        for name in STRUCTURED_FIELDS
        if name in declared and _is_editable_field(declared[name])
    ]
    extract_decisions = "key_decisions" in structured_targets and not (
        entry.get("key_decisions") or []
    )
    extract_followups = "followup_items" in structured_targets and not (
        entry.get("followup_items") or []
    )
    if not extract_decisions and not extract_followups:
        return condense_text(text, OVERLONG_TARGET_CHARS), {}
    remaining, decisions, followups = _extract_structured_items(
        text,
        extract_decisions=extract_decisions,
        extract_followups=extract_followups,
    )
    extracted: dict[str, list[str]] = {}
    if extract_decisions:
        extracted["key_decisions"] = decisions
    if extract_followups:
        extracted["followup_items"] = followups
    # Anything not extracted stays in the details body; condense it.
    moved_any = bool(decisions or followups)
    body = remaining if remaining or moved_any else text
    condensed = condense_text(body, OVERLONG_TARGET_CHARS)
    return condensed, extracted


def _derive_title(entry: dict, declared: dict[str, dict]) -> str:
    source = None
    for key in ("details", "notes", "description", "summary"):
        value = entry.get(key)
        if isinstance(value, str) and value.strip():
            source = value
            break
    if source is None:
        for field in declared.values():
            if field.get("type") != "longtext":
                continue
            value = entry.get(field["name"])
            if isinstance(value, str) and value.strip():
                source = value
                break
    if not source:
        return ""
    text = re.sub(r"```[\s\S]*?```", " ", source)
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"[#>*_`~]+", "", text)
    text = re.sub(r"^\s*[-+]\s*", "", text, flags=re.MULTILINE)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > TITLE_MAX_CHARS:
        cut = text[:TITLE_MAX_CHARS]
        space = cut.rfind(" ")
        if space > 0:
            cut = cut[:space]
        text = cut.rstrip(" ,.;:!?—-")
    return text[:TITLE_MAX_CHARS].strip()


# ---------------------------------------------------------------------------
# Merge helpers
# ---------------------------------------------------------------------------


def _has_value(value) -> bool:
    if value is None:
        return False
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, (list, dict)):
        return bool(value)
    return True


def _item_key(item):
    if isinstance(item, dict):
        if "id" in item:
            return ("id", str(item["id"]))
        return ("json", json.dumps(item, sort_keys=True, default=str))
    try:
        hash(item)
    except TypeError:
        return ("json", json.dumps(item, sort_keys=True, default=str))
    return ("val", item)


def _union_lists(primary, secondary) -> list:
    out = []
    seen = set()
    for source in (primary, secondary):
        if not isinstance(source, list):
            continue
        for item in source:
            key = _item_key(item)
            if key in seen:
                continue
            seen.add(key)
            out.append(copy.deepcopy(item))
    return out


def _merge_dicts(primary, secondary) -> dict:
    if not isinstance(primary, dict) and not isinstance(secondary, dict):
        return copy.deepcopy(primary if _has_value(primary) else secondary)
    out = copy.deepcopy(primary) if isinstance(primary, dict) else {}
    if isinstance(secondary, dict):
        for key, value in secondary.items():
            if key not in out or not _has_value(out.get(key)):
                out[key] = copy.deepcopy(value)
    return out


def _merge_longtext(primary: str, secondary: str) -> str:
    if not primary.strip():
        return secondary
    if not secondary.strip():
        return primary
    paragraphs: list[str] = []
    seen: set[str] = set()
    for text in (primary, secondary):
        for para in re.split(r"\n\s*\n", _normalize_text(text)):
            para = para.strip()
            if not para:
                continue
            key = re.sub(r"\s+", " ", para).strip()
            if key in seen:
                continue
            seen.add(key)
            paragraphs.append(para)
    combined = "\n\n".join(paragraphs)
    if len(combined) <= OVERLONG_TARGET_CHARS:
        return combined
    return condense_text(combined, OVERLONG_TARGET_CHARS)


def _merge_entities(
    primary: dict,
    secondary: dict,
    field_defs: dict[str, dict],
    field_names: list[str],
) -> dict:
    merged: dict = {}
    for name in field_names:
        fdef = field_defs.get(name) or {}
        pv = primary.get(name)
        sv = secondary.get(name)
        ftype = fdef.get("type")
        if (
            name == "related"
            or ftype in ("strings", "list")
            or isinstance(pv, list)
            or isinstance(sv, list)
        ):
            merged[name] = _union_lists(pv, sv)
        elif ftype == "longtext" or name in ("details", "notes", "description"):
            merged[name] = _merge_longtext(
                pv if isinstance(pv, str) else "",
                sv if isinstance(sv, str) else "",
            )
        elif isinstance(pv, dict) or isinstance(sv, dict):
            merged[name] = _merge_dicts(pv, sv)
        else:
            merged[name] = (
                copy.deepcopy(pv) if _has_value(pv) else copy.deepcopy(sv)
            )
    return merged


# ---------------------------------------------------------------------------
# Preview builders
# ---------------------------------------------------------------------------


def _evidence(proposal: dict, check: str, subkind: str | None, section: str) -> dict:
    return {
        "text": proposal.get("evidence") or proposal.get("note") or "",
        "rationale": proposal.get("rationale") or "",
        "check_label": _check_label(check, subkind),
        "source_link_section": section,
    }


def _integrity_block(
    proposal: dict, suggested_values: dict, entity_type: str
) -> tuple[list[dict], bool]:
    flags: list[dict] = []
    seen: set[tuple] = set()

    def add(flag: dict) -> None:
        key = (
            flag.get("category"),
            flag.get("rule"),
            flag.get("field"),
            flag.get("severity"),
        )
        if key in seen:
            return
        seen.add(key)
        flags.append(flag)

    for flag in proposal.get("integrity_flags") or []:
        if isinstance(flag, dict):
            add(flag)
    scan = integrity_guard.scan_payload(
        data=suggested_values, entity=entity_type, origin="curator"
    )
    if scan.verdict != "clean":
        for flag in scan.flags_as_dicts():
            add(flag)
    has_secret = any(f.get("category") == "secret" for f in flags)
    was_quarantined = proposal.get("status") == "quarantined"
    requires_ack = (bool(flags) or was_quarantined) and not has_secret
    return flags, requires_ack


def _finish_preview(
    proposal: dict,
    *,
    check: str,
    subkind: str | None,
    promote_mode: str,
    stale_finding: bool,
    stale_reason: str | None,
    target: dict,
    secondary: dict | None,
    current_values: dict,
    suggested_values: dict,
    fields: list[dict],
    diff: list[dict],
    can_remove: bool,
    entity_type: str,
) -> dict:
    flags, requires_ack = _integrity_block(proposal, suggested_values, entity_type)
    return {
        "proposal_id": str(proposal.get("id")),
        "check": check,
        "subkind": subkind,
        "promote_mode": promote_mode,
        "stale_finding": bool(stale_finding),
        "stale_reason": stale_reason,
        "target": target,
        "secondary": secondary,
        "current_values": current_values,
        "suggested_values": suggested_values,
        "fields": fields,
        "diff": diff,
        "evidence": _evidence(proposal, check, subkind, target.get("section") or ""),
        "can_remove": bool(can_remove),
        "integrity_flags": flags,
        "requires_acknowledgement": bool(requires_ack),
    }


def _preview_overlong(
    proposal, meta, section, list_key, element, declared
) -> dict:
    eid = meta["entity_ids"][0]
    field_name = meta.get("field_name") or "details"
    blob = persona_store.load(section)
    entry = _find_entry(blob, list_key, eid)
    entity_type = element.get("entity") or list_key
    target = _target_summary(
        str(proposal.get("id")), section, list_key, entry, eid, field_name
    )
    if entry is None:
        return _finish_preview(
            proposal,
            check="field_hygiene",
            subkind="overlong_field",
            promote_mode="edit_entity",
            stale_finding=True,
            stale_reason="This entry was already removed since Curator ran.",
            target=target,
            secondary=None,
            current_values={},
            suggested_values={},
            fields=[],
            diff=[],
            can_remove=False,
            entity_type=entity_type,
        )
    current_text = entry.get(field_name)
    if not isinstance(current_text, str):
        current_text = ""
    if len(current_text) <= curator.OVERLONG_FIELD_CHARS:
        return _finish_preview(
            proposal,
            check="field_hygiene",
            subkind="overlong_field",
            promote_mode="edit_entity",
            stale_finding=True,
            stale_reason=(
                f"This entry's {field_name} field is already under "
                f"{curator.OVERLONG_FIELD_CHARS:,} characters."
            ),
            target=target,
            secondary=None,
            current_values={field_name: current_text},
            suggested_values={},
            fields=[],
            diff=[],
            can_remove=False,
            entity_type=entity_type,
        )

    condensed, extracted = _condense_with_extraction(current_text, declared, entry)
    structured = [
        name
        for name in STRUCTURED_FIELDS
        if name in declared and _is_editable_field(declared[name])
    ]
    current_values: dict = {field_name: current_text}
    suggested_values: dict = {field_name: condensed}
    fields: list[dict] = []
    fdef = declared.get(field_name) or {
        "name": field_name,
        "label": _humanize(field_name),
        "type": "longtext",
        "required": False,
    }
    fields.append(
        _manifest_field_entry(
            field_name, fdef, recommended=curator.OVERLONG_FIELD_CHARS
        )
    )
    for name in structured:
        cur_list = entry.get(name)
        if not isinstance(cur_list, list):
            cur_list = []
        new_list = (
            extracted.get(name, cur_list)
            if not cur_list
            else cur_list
        )
        current_values[name] = copy.deepcopy(cur_list)
        suggested_values[name] = copy.deepcopy(new_list)
        fields.append(_manifest_field_entry(name, declared[name]))

    diff = [
        _diff_entry(
            field_name,
            fdef.get("label") or _humanize(field_name),
            current_text,
            condensed,
            recommended=curator.OVERLONG_FIELD_CHARS,
        )
    ]
    for name in structured:
        if suggested_values[name] != current_values[name]:
            diff.append(
                _diff_entry(
                    name,
                    declared[name].get("label") or _humanize(name),
                    current_values[name],
                    suggested_values[name],
                )
            )
    return _finish_preview(
        proposal,
        check="field_hygiene",
        subkind="overlong_field",
        promote_mode="edit_entity",
        stale_finding=False,
        stale_reason=None,
        target=target,
        secondary=None,
        current_values=current_values,
        suggested_values=suggested_values,
        fields=fields,
        diff=diff,
        can_remove=False,
        entity_type=entity_type,
    )


def _preview_blank_title(
    proposal, meta, section, list_key, element, declared
) -> dict:
    eid = meta["entity_ids"][0]
    title_field = meta.get("field_name") or _title_field(element, declared)
    blob = persona_store.load(section)
    entry = _find_entry(blob, list_key, eid)
    entity_type = element.get("entity") or list_key
    target = _target_summary(
        str(proposal.get("id")), section, list_key, entry, eid, title_field
    )
    if entry is None:
        return _finish_preview(
            proposal,
            check="field_hygiene",
            subkind="blank_title",
            promote_mode="edit_entity",
            stale_finding=True,
            stale_reason="This entry was already removed since Curator ran.",
            target=target,
            secondary=None,
            current_values={},
            suggested_values={},
            fields=[],
            diff=[],
            can_remove=True,
            entity_type=entity_type,
        )
    current_title = entry.get(title_field)
    if not isinstance(current_title, str):
        current_title = ""
    if current_title.strip():
        return _finish_preview(
            proposal,
            check="field_hygiene",
            subkind="blank_title",
            promote_mode="edit_entity",
            stale_finding=True,
            stale_reason="This entry already has a title.",
            target=target,
            secondary=None,
            current_values={title_field: current_title},
            suggested_values={},
            fields=[],
            diff=[],
            can_remove=True,
            entity_type=entity_type,
        )
    candidate = _derive_title(entry, declared)
    fdef = declared.get(title_field) or {
        "name": title_field,
        "label": _humanize(title_field),
        "type": "text",
        "required": True,
    }
    field = _manifest_field_entry(
        title_field, fdef, recommended=TITLE_MAX_CHARS
    )
    return _finish_preview(
        proposal,
        check="field_hygiene",
        subkind="blank_title",
        promote_mode="edit_entity",
        stale_finding=False,
        stale_reason=None,
        target=target,
        secondary=None,
        current_values={title_field: current_title},
        suggested_values={title_field: candidate},
        fields=[field],
        diff=[
            _diff_entry(
                title_field,
                fdef.get("label") or _humanize(title_field),
                current_title,
                candidate,
                recommended=TITLE_MAX_CHARS,
            )
        ],
        can_remove=True,
        entity_type=entity_type,
    )


def _preview_passed_target_dates(
    proposal, meta, section, list_key, element, declared
) -> dict:
    eid = meta["entity_ids"][0]
    blob = persona_store.load(section)
    entry = _find_entry(blob, list_key, eid)
    entity_type = element.get("entity") or list_key
    target = _target_summary(
        str(proposal.get("id")), section, list_key, entry, eid, "target_date"
    )
    if entry is None:
        return _finish_preview(
            proposal,
            check="passed_target_dates",
            subkind=None,
            promote_mode="edit_entity",
            stale_finding=True,
            stale_reason="This goal was already removed since Curator ran.",
            target=target,
            secondary=None,
            current_values={},
            suggested_values={},
            fields=[],
            diff=[],
            can_remove=False,
            entity_type=entity_type,
        )
    status = str(entry.get("status") or "active")
    raw_date = str(entry.get("target_date") or "")
    stale_reason = None
    if status != "active":
        stale_reason = "This goal is no longer active."
    else:
        try:
            target_day = date.fromisoformat(raw_date[:10])
        except ValueError:
            stale_reason = "This goal no longer has a valid due date to act on."
        else:
            if target_day >= date.today():
                stale_reason = "This goal's target date is no longer overdue."
    if stale_reason:
        return _finish_preview(
            proposal,
            check="passed_target_dates",
            subkind=None,
            promote_mode="edit_entity",
            stale_finding=True,
            stale_reason=stale_reason,
            target=target,
            secondary=None,
            current_values={"status": status, "target_date": raw_date},
            suggested_values={},
            fields=[],
            diff=[],
            can_remove=False,
            entity_type=entity_type,
        )
    notes = entry.get("notes") if isinstance(entry.get("notes"), str) else ""
    status_def = declared.get("status") or {
        "name": "status",
        "label": "Status",
        "type": "enum",
        "values": ["active", "achieved", "paused", "dropped"],
        "required": True,
    }
    date_def = declared.get("target_date") or {
        "name": "target_date",
        "label": "Target date",
        "type": "date",
    }
    notes_def = declared.get("notes") or {
        "name": "notes",
        "label": "Notes",
        "type": "longtext",
    }
    fields = [
        _manifest_field_entry("status", status_def),
        _manifest_field_entry("target_date", date_def),
        _manifest_field_entry("notes", notes_def),
    ]
    current_values = {"status": status, "target_date": raw_date, "notes": notes}
    suggested_values = {
        "status": "achieved",
        "target_date": raw_date,
        "notes": notes,
    }
    diff = []
    if suggested_values["status"] != status:
        diff.append(
            _diff_entry(
                "status",
                status_def.get("label") or "Status",
                status,
                "achieved",
            )
        )
    return _finish_preview(
        proposal,
        check="passed_target_dates",
        subkind=None,
        promote_mode="edit_entity",
        stale_finding=False,
        stale_reason=None,
        target=target,
        secondary=None,
        current_values=current_values,
        suggested_values=suggested_values,
        fields=fields,
        diff=diff,
        can_remove=False,
        entity_type=entity_type,
    )


def _link_id(link):
    return link.get("id") if isinstance(link, dict) else link


def _preview_dangling_links(
    proposal, meta, section, list_key, element, declared
) -> dict:
    eid = meta["entity_ids"][0]
    target_link_id = meta.get("target_link_id")
    blob = persona_store.load(section)
    entry = _find_entry(blob, list_key, eid)
    entity_type = element.get("entity") or list_key
    target = _target_summary(
        str(proposal.get("id")), section, list_key, entry, eid, "related"
    )
    if entry is None:
        return _finish_preview(
            proposal,
            check="dangling_links",
            subkind=None,
            promote_mode="unlink_entity",
            stale_finding=True,
            stale_reason="This entry was already removed since Curator ran.",
            target=target,
            secondary=None,
            current_values={},
            suggested_values={},
            fields=[],
            diff=[],
            can_remove=False,
            entity_type=entity_type,
        )
    related = entry.get("related") if isinstance(entry.get("related"), list) else []
    related_ids = [str(_link_id(link)) for link in related if _link_id(link)]
    if not target_link_id or str(target_link_id) not in related_ids:
        return _finish_preview(
            proposal,
            check="dangling_links",
            subkind=None,
            promote_mode="unlink_entity",
            stale_finding=True,
            stale_reason="This link is no longer present on the entry.",
            target=target,
            secondary=None,
            current_values={"related": copy.deepcopy(related)},
            suggested_values={},
            fields=[],
            diff=[],
            can_remove=False,
            entity_type=entity_type,
        )
    after = [
        copy.deepcopy(link)
        for link in related
        if str(_link_id(link)) != str(target_link_id)
    ]
    return _finish_preview(
        proposal,
        check="dangling_links",
        subkind=None,
        promote_mode="unlink_entity",
        stale_finding=False,
        stale_reason=None,
        target=target,
        secondary=None,
        current_values={"related": copy.deepcopy(related)},
        suggested_values={"related": after},
        fields=[_field_entry("related", "Related", "strings")],
        diff=[_diff_entry("related", "Related", related, after)],
        can_remove=False,
        entity_type=entity_type,
    )


def _primary_text_field_names(declared: dict[str, dict]) -> list[str]:
    names: list[str] = []
    for field in declared.values():
        if not _is_editable_field(field):
            continue
        if field.get("type") == "longtext" or field.get("name") in (
            "details",
            "notes",
            "description",
            "summary",
            "content",
            "why",
        ):
            if field["name"] not in names:
                names.append(field["name"])
    return names


def _preview_gone_quiet(
    proposal, meta, section, list_key, element, declared
) -> dict:
    eid = meta["entity_ids"][0]
    blob = persona_store.load(section)
    entry = _find_entry(blob, list_key, eid)
    entity_type = element.get("entity") or list_key
    target = _target_summary(
        str(proposal.get("id")), section, list_key, entry, eid, None
    )
    if entry is None:
        return _finish_preview(
            proposal,
            check="gone_quiet",
            subkind=None,
            promote_mode="keep_or_edit",
            stale_finding=True,
            stale_reason="This entry was already removed since Curator ran.",
            target=target,
            secondary=None,
            current_values={},
            suggested_values={},
            fields=[],
            diff=[],
            can_remove=True,
            entity_type=entity_type,
        )
    title_field = _title_field(element, declared)
    field_names = []
    if title_field in declared:
        field_names.append(title_field)
    for name in _primary_text_field_names(declared):
        if name not in field_names:
            field_names.append(name)
    fields: list[dict] = []
    current_values: dict = {}
    suggested_values: dict = {}
    for name in field_names:
        fdef = declared.get(name) or {
            "name": name,
            "label": _humanize(name),
            "type": "text",
        }
        fields.append(_manifest_field_entry(name, fdef))
        value = entry.get(name)
        if _ui_type(fdef) in ("strings", "list"):
            value = copy.deepcopy(value) if isinstance(value, list) else []
        elif not isinstance(value, str):
            value = "" if value is None else str(value)
        current_values[name] = copy.deepcopy(value)
        suggested_values[name] = copy.deepcopy(value)
    return _finish_preview(
        proposal,
        check="gone_quiet",
        subkind=None,
        promote_mode="keep_or_edit",
        stale_finding=False,
        stale_reason=None,
        target=target,
        secondary=None,
        current_values=current_values,
        suggested_values=suggested_values,
        fields=fields,
        diff=[],
        can_remove=True,
        entity_type=entity_type,
    )


def _preview_duplicates(
    proposal, meta, section, list_key, element, declared, primary_entity_id=None
) -> dict:
    ids = [str(i) for i in meta.get("entity_ids") or []]
    primary_id = ids[0] if ids else None
    secondary_id = ids[1] if len(ids) > 1 else None
    if primary_entity_id and primary_entity_id in ids:
        primary_id = str(primary_entity_id)
        secondary_id = next((i for i in ids if i != primary_id), None)
    blob = persona_store.load(section)
    entity_type = element.get("entity") or list_key
    primary = _find_entry(blob, list_key, primary_id) if primary_id else None
    secondary = (
        _find_entry(blob, list_key, secondary_id) if secondary_id else None
    )
    target = _target_summary(
        str(proposal.get("id")), section, list_key, primary, primary_id or ""
    )
    secondary_summary = (
        _target_summary(
            str(proposal.get("id")),
            section,
            list_key,
            secondary,
            secondary_id or "",
        )
        if secondary_id
        else None
    )
    if secondary_summary is not None:
        secondary_summary = {
            "section": secondary_summary["section"],
            "section_title": secondary_summary["section_title"],
            "entity_type": secondary_summary["entity_type"],
            "entity": secondary_summary["entity"],
            "entity_id": secondary_summary["entity_id"],
            "id": secondary_summary["id"],
            "title": secondary_summary["title"],
        }
    stale_reason = None
    if primary is None or secondary is None:
        stale_reason = "One of these entries was already removed since Curator ran."
    elif len(ids) < 2:
        stale_reason = "This finding no longer identifies two entries to compare."
    if stale_reason:
        return _finish_preview(
            proposal,
            check="duplicates",
            subkind=meta.get("subkind"),
            promote_mode="merge_or_link",
            stale_finding=True,
            stale_reason=stale_reason,
            target=target,
            secondary=secondary_summary,
            current_values={},
            suggested_values={},
            fields=[],
            diff=[],
            can_remove=False,
            entity_type=entity_type,
        )

    editable = _editable_fields(section, list_key)
    field_defs: dict[str, dict] = {f["name"]: f for f in editable}
    field_names: list[str] = []
    for field in editable:
        name = field["name"]
        if name in primary or name in secondary:
            field_names.append(name)
    if ("related" in primary or "related" in secondary) and "related" not in field_names:
        field_names.append("related")
    if not field_names:
        for key in primary:
            if key not in BOOKKEEPING_KEYS and key in secondary:
                field_names.append(key)
    if "related" not in field_defs:
        field_defs["related"] = {"name": "related", "label": "Related", "type": "strings"}

    merged = _merge_entities(primary, secondary, field_defs, field_names)
    current_values: dict = {}
    suggested_values: dict = {}
    fields: list[dict] = []
    diff: list[dict] = []
    for name in field_names:
        fdef = field_defs.get(name) or {
            "name": name,
            "label": _humanize(name),
            "type": "text",
        }
        current = primary.get(name)
        if current is None:
            current = [] if _ui_type(fdef) in ("strings", "list") else ""
        suggested = merged.get(name)
        current_values[name] = copy.deepcopy(current)
        suggested_values[name] = copy.deepcopy(suggested)
        fields.append(_manifest_field_entry(name, fdef))
        if current != suggested:
            diff.append(
                _diff_entry(
                    name,
                    fdef.get("label") or _humanize(name),
                    current,
                    suggested,
                    recommended=(
                        curator.OVERLONG_FIELD_CHARS
                        if _ui_type(fdef) == "longtext"
                        else None
                    ),
                )
            )
    return _finish_preview(
        proposal,
        check="duplicates",
        subkind=meta.get("subkind"),
        promote_mode="merge_or_link",
        stale_finding=False,
        stale_reason=None,
        target=target,
        secondary=secondary_summary,
        current_values=current_values,
        suggested_values=suggested_values,
        fields=fields,
        diff=diff,
        can_remove=False,
        entity_type=entity_type,
    )


def build_preview(proposal: dict, *, primary_entity_id: str | None = None) -> dict:
    """Build the read-only, zero-egress preview for one Curator finding."""
    meta = extract_finding_meta(proposal)
    if not meta or not meta.get("entity_ids"):
        raise ValueError("curator finding could not be mapped to a persona entry")
    check = meta.get("curator_check") or ""
    subkind = meta.get("subkind")
    section = meta.get("section")
    list_key = meta.get("list_key")
    first_id = str(meta["entity_ids"][0]) if meta.get("entity_ids") else None
    if not section or not list_key:
        section, list_key = _location_for(first_id, proposal)
    if not section or not list_key or section not in sections.PACK_META:
        raise ValueError("curator finding points at an unknown section")
    element, declared, _ordered = _element_and_declared(section, list_key)

    if check == "field_hygiene" and subkind == "overlong_field":
        return _preview_overlong(
            proposal, meta, section, list_key, element, declared
        )
    if check == "field_hygiene" and subkind == "blank_title":
        return _preview_blank_title(
            proposal, meta, section, list_key, element, declared
        )
    if check == "passed_target_dates":
        return _preview_passed_target_dates(
            proposal, meta, section, list_key, element, declared
        )
    if check == "dangling_links":
        return _preview_dangling_links(
            proposal, meta, section, list_key, element, declared
        )
    if check == "gone_quiet":
        return _preview_gone_quiet(
            proposal, meta, section, list_key, element, declared
        )
    if check == "duplicates":
        return _preview_duplicates(
            proposal,
            meta,
            section,
            list_key,
            element,
            declared,
            primary_entity_id=primary_entity_id,
        )
    raise ValueError("unsupported curator finding type")


# ---------------------------------------------------------------------------
# Apply
# ---------------------------------------------------------------------------


def _validate_string_list(value, name: str) -> None:
    if not isinstance(value, list):
        raise ValueError(f"field '{name}' must be a list of strings")
    for item in value:
        if not isinstance(item, str):
            raise ValueError(f"field '{name}' must be a list of strings")
        if len(item) > HARD_MAX_CHARS:
            raise ValueError(
                f"field '{name}' item exceeds {HARD_MAX_CHARS} characters"
            )


def _validate_value(name: str, value, fdef: dict) -> None:
    ftype = fdef.get("type")
    if ftype == "strings":
        _validate_string_list(value, name)
        return
    if ftype == "list":
        if not isinstance(value, list):
            raise ValueError(f"field '{name}' must be a list")
        serialized = json.dumps(value, default=str)
        if len(serialized) > HARD_MAX_CHARS * 4:
            raise ValueError(f"field '{name}' is too large")
        return
    if ftype == "enum":
        values = fdef.get("values") or []
        if not isinstance(value, str):
            raise ValueError(f"field '{name}' must be a string")
        if values and value not in values:
            raise ValueError(
                f"invalid value for '{name}': must be one of {', '.join(values)}"
            )
        if len(value) > HARD_MAX_CHARS:
            raise ValueError(f"field '{name}' exceeds {HARD_MAX_CHARS} characters")
        return
    if ftype == "date":
        if not isinstance(value, str):
            raise ValueError(f"field '{name}' must be an ISO date string")
        if value:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
                raise ValueError(f"field '{name}' must be YYYY-MM-DD")
            try:
                date.fromisoformat(value)
            except ValueError:
                raise ValueError(f"field '{name}' is not a valid date")
        return
    if isinstance(value, str):
        if len(value) > HARD_MAX_CHARS:
            raise ValueError(
                f"field '{name}' exceeds {HARD_MAX_CHARS} characters"
            )
        return
    if ftype in ("longtext", "text", None):
        raise ValueError(f"field '{name}' must be a string")
    # Unknown scalar type: bound strings nested in containers.
    serialized = json.dumps(value, default=str)
    if len(serialized) > HARD_MAX_CHARS * 4:
        raise ValueError(f"field '{name}' is too large")


def _validate_patch(
    patch, allowed_names: set[str], declared: dict[str, dict]
) -> dict:
    if not isinstance(patch, dict):
        raise ValueError("data must be an object")
    if not patch:
        raise ValueError("no fields to update")
    clean: dict = {}
    for key, value in patch.items():
        if key in BOOKKEEPING_KEYS:
            raise ValueError(f"field '{key}' is not editable")
        if key not in allowed_names:
            raise ValueError(f"field '{key}' is not editable")
        fdef = declared.get(key) or {
            "name": key,
            "label": _humanize(key),
            "type": "text",
        }
        _validate_value(key, value, fdef)
        clean[key] = copy.deepcopy(value)
    return clean


def _check_integrity(
    proposal: dict,
    data,
    entity_type: str,
    allow_quarantine_release: bool,
    acknowledge_flags: bool,
) -> tuple[bool, list[dict]]:
    was_quarantined = proposal.get("status") == "quarantined"
    scan = integrity_guard.scan_payload(
        data=data, entity=entity_type, origin="curator"
    )
    if scan.has_secret:
        raise integrity_guard.SecretDetectedError(
            "secret_must_be_removed", scan.flags
        )
    if was_quarantined or scan.verdict != "clean":
        effective_flags = (
            proposal.get("integrity_flags") or scan.flags_as_dicts()
            if was_quarantined
            else scan.flags_as_dicts()
        )
        if not allow_quarantine_release:
            raise integrity_guard.QuarantineRequiresSessionError(
                "sign in to MyGist in a browser to release a quarantined proposal",
                effective_flags,
            )
        if not acknowledge_flags:
            raise integrity_guard.QuarantineRequiresAckError(
                "quarantine_requires_acknowledgement",
                effective_flags,
            )
    return was_quarantined, scan.flags_as_dicts()


def _finish_apply(
    proposal: dict,
    *,
    mode: str,
    section: str,
    primary_id: str,
    result: str,
    was_quarantined: bool,
    scan_flags: list[dict],
    audit_source: str = "review_ui",
) -> dict:
    allowed = ("pending", "quarantined") if was_quarantined else ("pending",)
    if not proposals_store.resolve(
        proposal["id"],
        "promoted",
        promoted_to=primary_id,
        allowed_statuses=allowed,
    ):
        raise ValueError("proposal could not be resolved")
    if was_quarantined:
        integrity_guard.record_audit_event(
            "proposal_released",
            audit_source,
            target_id=str(proposal["id"]),
            flags=proposal.get("integrity_flags") or scan_flags,
            actor="user",
        )
    return {
        "status": "promoted",
        "mode": mode,
        "entity_id": primary_id,
        "section": section,
        "result": result,
    }


def apply_promotion(
    proposal: dict,
    body,
    *,
    allow_quarantine_release: bool,
    audit_source: str = "review_ui",
) -> dict:
    """Apply a reviewed Curator finding edit atomically to live persona data."""
    mode = _get(body, "mode", None)
    if mode not in ALL_MODES:
        raise ValueError("invalid curator promote mode")
    meta = extract_finding_meta(proposal)
    if not meta:
        raise ValueError("curator finding could not be mapped to a persona entry")
    check = meta.get("curator_check") or ""
    subkind = meta.get("subkind")
    preview = build_preview(proposal)
    if preview.get("stale_finding"):
        raise ValueError(preview.get("stale_reason") or "finding is stale")

    section = preview["target"]["section"]
    list_key = meta.get("list_key")
    if not list_key:
        _sec, list_key = _location_for(preview["target"]["entity_id"], proposal)
    element, declared, _ordered = _element_and_declared(section, list_key)
    entity_type = element.get("entity") or list_key
    target_id = preview["target"]["entity_id"]
    body_entity_id = _get(body, "entity_id", None)
    body_secondary_id = _get(body, "secondary_entity_id", None)
    data = _get(body, "data", None)
    acknowledge = bool(_get(body, "acknowledge_flags", False))

    blob = persona_store.load(section)
    entry = _find_entry(blob, list_key, target_id)

    if check == "duplicates":
        allowed_modes = {"merge_entities", "link_entities"}
        if mode not in allowed_modes:
            raise ValueError("duplicates support merge_entities or link_entities")
        ids = [str(i) for i in meta.get("entity_ids") or []]
        primary_id = str(body_entity_id) if body_entity_id else target_id
        if primary_id not in ids:
            raise ValueError("entity_id is not one of this finding's entries")
        other_id = next((i for i in ids if i != primary_id), None)
        secondary_id = (
            str(body_secondary_id) if body_secondary_id else other_id
        )
        if secondary_id not in ids or secondary_id == primary_id:
            raise ValueError("secondary_entity_id must be the other entry")
        primary = _find_entry(blob, list_key, primary_id)
        secondary = _find_entry(blob, list_key, secondary_id)
        if primary is None or secondary is None:
            raise ValueError("one of these entries no longer exists")
        if mode == "link_entities":
            data_scan = data if isinstance(data, dict) else None
            was_q, scan_flags = _check_integrity(
                proposal, data_scan, entity_type, allow_quarantine_release, acknowledge
            )
            import server

            result = proposal_resolution.as_review(
                proposal,
                server.execute_modify,
                "link",
                "link",
                {"entity_id": primary_id, "related": [secondary_id]},
            )
            if result.startswith("❌"):
                raise ValueError(result)
            return _finish_apply(
                proposal,
                mode=mode,
                section=section,
                primary_id=primary_id,
                result=result,
                was_quarantined=was_q,
                scan_flags=scan_flags,
                audit_source=audit_source,
            )

        editable = _editable_fields(section, list_key)
        field_defs: dict[str, dict] = {f["name"]: f for f in editable}
        field_defs.setdefault(
            "related", {"name": "related", "label": "Related", "type": "strings"}
        )
        field_names = list(preview["suggested_values"].keys())
        merged = _merge_entities(primary, secondary, field_defs, field_names)
        allowed_names = set(field_defs.keys()) | {"related"}
        if data is not None:
            clean = _validate_patch(data, allowed_names, field_defs)
            merged.update(clean)
        # Remove secondary and update primary in one save -> one revision batch.
        primary.update(merged)
        rows = blob.get(list_key) or []
        blob[list_key] = [
            item
            for item in rows
            if not (isinstance(item, dict) and str(item.get("id")) == secondary_id)
        ]
        was_q, scan_flags = _check_integrity(
            proposal, merged, entity_type, allow_quarantine_release, acknowledge
        )
        proposal_resolution.as_review(proposal, persona_store.save, section, blob)
        return _finish_apply(
            proposal,
            mode=mode,
            section=section,
            primary_id=primary_id,
            result=(
                f"✅ Merged {_entry_title(secondary)} into {_entry_title(primary)}"
            ),
            was_quarantined=was_q,
            scan_flags=scan_flags,
            audit_source=audit_source,
        )

    if check == "field_hygiene" and subkind == "overlong_field":
        allowed_modes = {"edit_entity"}
        field_name = meta.get("field_name") or "details"
        allowed_names = {field_name} | {
            name
            for name in STRUCTURED_FIELDS
            if name in declared and _is_editable_field(declared[name])
        }
    elif check == "field_hygiene" and subkind == "blank_title":
        allowed_modes = {"edit_entity", "remove_entity"}
        field_name = meta.get("field_name") or _title_field(element, declared)
        allowed_names = {field_name}
    elif check == "passed_target_dates":
        allowed_modes = {"edit_entity"}
        allowed_names = {"status", "target_date", "notes"}
    elif check == "dangling_links":
        allowed_modes = {"unlink_entity"}
        allowed_names = set()
    elif check == "gone_quiet":
        allowed_modes = {"keep_entity", "edit_entity", "remove_entity"}
        allowed_names = {
            field["name"] for field in _editable_fields(section, list_key)
        } | set(preview["suggested_values"].keys())
    else:
        raise ValueError("unsupported curator finding type")

    if mode not in allowed_modes:
        raise ValueError(f"mode '{mode}' is not valid for this curator finding")
    if entry is None:
        raise ValueError("target entry no longer exists")
    if body_entity_id and str(body_entity_id) != str(target_id):
        raise ValueError("entity_id does not match this curator finding")

    if check == "dangling_links":
        was_q, scan_flags = _check_integrity(
            proposal, None, entity_type, allow_quarantine_release, acknowledge
        )
        import server

        result = proposal_resolution.as_review(
            proposal,
            server.execute_modify,
            "unlink",
            "link",
            {
                "entity_id": target_id,
                "related": [str(meta.get("target_link_id"))],
            },
        )
        if result.startswith("❌"):
            raise ValueError(result)
        return _finish_apply(
            proposal,
            mode=mode,
            section=section,
            primary_id=target_id,
            result=result,
            was_quarantined=was_q,
            scan_flags=scan_flags,
            audit_source=audit_source,
        )

    if mode == "remove_entity":
        was_q, scan_flags = _check_integrity(
            proposal, None, entity_type, allow_quarantine_release, acknowledge
        )
        rows = blob.get(list_key) or []
        blob[list_key] = [
            item
            for item in rows
            if not (isinstance(item, dict) and str(item.get("id")) == str(target_id))
        ]
        proposal_resolution.as_review(proposal, persona_store.save, section, blob)
        return _finish_apply(
            proposal,
            mode=mode,
            section=section,
            primary_id=target_id,
            result=f"✅ Removed {_entry_title(entry)}",
            was_quarantined=was_q,
            scan_flags=scan_flags,
            audit_source=audit_source,
        )

    if mode == "keep_entity":
        if check != "gone_quiet":
            raise ValueError("keep_entity is only valid for gone_quiet findings")
        was_q, scan_flags = _check_integrity(
            proposal, None, entity_type, allow_quarantine_release, acknowledge
        )
        if not persona_store.keep(target_id):
            raise ValueError("target entry no longer exists")
        return _finish_apply(
            proposal,
            mode=mode,
            section=section,
            primary_id=target_id,
            result="✅ Kept entry as-is",
            was_quarantined=was_q,
            scan_flags=scan_flags,
            audit_source=audit_source,
        )

    # edit_entity
    if data is not None:
        clean = _validate_patch(data, allowed_names, declared)
    else:
        suggested = preview.get("suggested_values") or {}
        clean = _validate_patch(suggested, allowed_names, declared)
    if check == "passed_target_dates":
        clean = dict(clean)
        if "status" in clean:
            status_def = declared.get("status") or {
                "type": "enum",
                "values": ["active", "achieved", "paused", "dropped"],
            }
            _validate_value("status", clean["status"], status_def)
        if "target_date" in clean:
            _validate_value(
                "target_date",
                clean["target_date"],
                declared.get("target_date") or {"type": "date"},
            )
    was_q, scan_flags = _check_integrity(
        proposal, clean, entity_type, allow_quarantine_release, acknowledge
    )
    entry.update(clean)
    proposal_resolution.as_review(proposal, persona_store.save, section, blob)
    changed = ", ".join(sorted(clean.keys()))
    return _finish_apply(
        proposal,
        mode=mode,
        section=section,
        primary_id=target_id,
        result=f"✅ Updated {_entry_title(entry)} ({changed})",
        was_quarantined=was_q,
        scan_flags=scan_flags,
        audit_source=audit_source,
    )
