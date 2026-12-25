"""Bring-Your-Memory deterministic import parsers (MYGIST-16).

Pure, zero-egress adapters converting user-supplied pastes, Markdown/text dumps,
MyGist Cards (`mygist-card/v1` JSON or `NAME.md` Markdown), and `.zip` archives
into candidate proposals (`ImportCandidate`).

Invariants:
- Never persists raw input or transcripts; caller discards input after parsing.
- Zero external network/LLM calls in `parse_import()`; optional opt-in
  classification via `routing.py` / `filling.py` runs only in
  `classify_candidates()` when `TYPESAFE_API_KEY` is set AND `auto_classify=True`.
- Strict zip-bomb, file-count, total-size, symlink, and path-traversal checks
  before reading archive entries.
"""
from __future__ import annotations

import asyncio
import io
import json
import ntpath
import posixpath
import re
import stat
import zipfile
from dataclasses import dataclass
from typing import Any, Literal, Optional

import integrity_guard
import sections

MAX_BODY_BYTES = 2 * 1024 * 1024  # 2 MB
MAX_ZIP_FILES = 50
MAX_ZIP_UNCOMPRESSED_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_ZIP_RATIO = 50
MAX_EVIDENCE_CHARS = 300
MAX_IMPORT_ITEMS = 100

VALID_SOURCES: frozenset[str] = frozenset({
    "chatgpt",
    "claude",
    "gemini",
    "mygist_card",
    "other",
})

EXPORT_PROMPT_TEXT = (
    "List every durable fact you have saved about me — grouped under "
    "## Profile, ## Preferences, ## Projects, ## Skills & Knowledge, "
    "## Goals, and ## Lifestyle & Hobbies — as concise first-person bullet points. "
    "Exclude passwords, API keys, payment details, and private contact details of other people."
)

EXPORT_PROMPT_INSTRUCTIONS = (
    "Paste this prompt into ChatGPT, Claude, or Gemini, then copy the response "
    "and paste or upload it here. Nothing is added to your persona until you "
    "review and approve each item."
)

_SOURCE_LABELS: dict[str, str] = {
    "chatgpt": "ChatGPT",
    "claude": "Claude",
    "gemini": "Gemini",
    "mygist_card": "MyGist Card",
    "other": "import",
}


class ImportValidationError(Exception):
    """Raised when an import payload is invalid, unsafe, or unsupported."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class ImportCandidate:
    kind: Literal["entity", "note"]
    rationale: str
    evidence: str
    action: Optional[str] = None
    entity: Optional[str] = None
    data: Optional[dict[str, Any]] = None
    identifier: Optional[str] = None
    text: Optional[str] = None
    section_hint: Optional[str] = None


@dataclass(frozen=True)
class ParseResult:
    format: str
    candidates: tuple[ImportCandidate, ...]


def source_display_label(source: str) -> str:
    return _SOURCE_LABELS.get(source, "import")


def _truncate_evidence(text: str, limit: int = MAX_EVIDENCE_CHARS) -> str:
    collapsed = re.sub(r"\s+", " ", (text or "").strip())
    if len(collapsed) <= limit:
        return collapsed
    return collapsed[: limit - 1].rstrip() + "…"


def _strip_bookkeeping(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {
            k: _strip_bookkeeping(v)
            for k, v in obj.items()
            if k not in integrity_guard.BOOKKEEPING_KEYS
        }
    if isinstance(obj, list):
        return [_strip_bookkeeping(v) for v in obj]
    return obj


# ---------------------------------------------------------------------------
# Heading alias mapping -> MyGist section keys
# ---------------------------------------------------------------------------

_HEADING_SECTION_ALIASES: dict[str, str] = {
    "profile": "profile",
    "about": "profile",
    "about me": "profile",
    "identity": "profile",
    "personal": "profile",
    "personal information": "profile",
    "work": "profile",
    "work experience": "profile",
    "career": "profile",
    "background": "profile",
    "education": "profile",
    "languages": "profile",
    "at a glance": "profile",
    "preferences": "preferences",
    "style": "preferences",
    "communication": "preferences",
    "communication style": "preferences",
    "coding": "preferences",
    "code style": "preferences",
    "likes": "preferences",
    "dislikes": "preferences",
    "likes & dislikes": "preferences",
    "likes and dislikes": "preferences",
    "learning style": "preferences",
    "response format": "preferences",
    "additional preferences": "preferences",
    "when i'm feeling": "preferences",
    "working with them": "preferences",
    "projects": "projects",
    "project": "projects",
    "side projects": "projects",
    "active work": "projects",
    "top of mind": "projects",
    "skills": "knowledge",
    "skills & knowledge": "knowledge",
    "skills and knowledge": "knowledge",
    "skills & domains": "knowledge",
    "skills and domains": "knowledge",
    "knowledge": "knowledge",
    "tech": "knowledge",
    "tech stack": "knowledge",
    "domains": "knowledge",
    "mental tabs": "knowledge",
    "expertise": "knowledge",
    "goals": "goals",
    "goal": "goals",
    "objectives": "goals",
    "aspirations": "goals",
    "lifestyle": "lifestyle",
    "lifestyle & hobbies": "lifestyle",
    "lifestyle and hobbies": "lifestyle",
    "hobbies": "lifestyle",
    "hobbies & activities": "lifestyle",
    "interests": "lifestyle",
    "routines": "lifestyle",
    "wellness": "lifestyle",
    "personality": "lifestyle",
    "personality traits": "lifestyle",
    "values": "lifestyle",
    "learning log": "learning_log",
    "learning": "learning_log",
    "inventory": "inventory",
    "gear": "inventory",
    "equipment": "inventory",
    "media": "media",
    "books": "media",
    "movies": "media",
    "aesthetics": "aesthetics",
    "circle": "circle",
}


def map_heading_to_section(heading: str) -> Optional[str]:
    """Deterministically map a Markdown heading to a registered section key."""
    cleaned = re.sub(r"[*_`:]+", "", (heading or "").strip()).rstrip(".!?").lower()
    cleaned = re.sub(r"\s+", " ", cleaned)
    if not cleaned:
        return None
    if cleaned in _HEADING_SECTION_ALIASES:
        sec = _HEADING_SECTION_ALIASES[cleaned]
        return sec if sec in sections.SECTION_REGISTRY else None
    if cleaned in sections.SECTION_REGISTRY:
        return cleaned
    # Substring fallback on ordered keywords
    for alias, sec in _HEADING_SECTION_ALIASES.items():
        if len(alias) >= 4 and re.search(rf"\b{re.escape(alias)}\b", cleaned):
            return sec if sec in sections.SECTION_REGISTRY else None
    return None


# ---------------------------------------------------------------------------
# Adapter A: MyGist Card JSON (`mygist-card/v1`)
# ---------------------------------------------------------------------------


def _normalize_card_section(sec_key: str, raw_val: Any) -> Optional[dict[str, Any]]:
    if isinstance(raw_val, dict):
        return raw_val
    if isinstance(raw_val, list):
        spec = sections.SECTION_REGISTRY.get(sec_key)
        if spec and spec.id_lists:
            return {spec.id_lists[0][0]: raw_val}
    return None


def _extract_from_path(root: dict[str, Any], path: list[str]) -> Any:
    cur: Any = root
    for step in path:
        if not isinstance(cur, dict) or step not in cur:
            return None
        cur = cur[step]
    return cur


def _entry_identifier(entity: str, entry: dict[str, Any], schema_spec: dict[str, Any]) -> str:
    ident_key = schema_spec.get("identifier")
    if not ident_key:
        return ""
    val = entry.get(ident_key)
    if isinstance(val, str) and val.strip():
        return val.strip()
    if entity == "top_of_mind":
        for alt in ("idea", "item", "name", "title"):
            v = entry.get(alt)
            if isinstance(v, str) and v.strip():
                return v.strip()
    return ""


def _parse_card_json(doc: dict[str, Any]) -> ParseResult:
    if doc.get("schema") != "mygist-card/v1":
        raise ImportValidationError("invalid_card", "Card schema must be 'mygist-card/v1'.")
    raw_sections = doc.get("sections")
    if not isinstance(raw_sections, dict):
        raise ImportValidationError("invalid_card", "Card 'sections' must be an object.")

    import server

    level = str(doc.get("level") or "standard")
    evidence = _truncate_evidence(f"Imported from MyGist Card ({level})")
    rationale = "Imported from MyGist Card"
    candidates: list[ImportCandidate] = []

    def emit_entity(action: str, entity: str, data: dict[str, Any], identifier: str = "") -> None:
        cleaned = _strip_bookkeeping(data)
        if not cleaned:
            return
        candidates.append(
            ImportCandidate(
                kind="entity",
                action=action,
                entity=entity,
                data=cleaned,
                identifier=identifier,
                rationale=rationale,
                evidence=evidence,
            )
        )

    for sec_key, raw_sec in raw_sections.items():
        if sec_key not in sections.SECTION_REGISTRY:
            continue
        sec_val = _normalize_card_section(sec_key, raw_sec)
        if sec_val is None:
            continue
        sec_val = _strip_bookkeeping(sec_val)

        if sec_key == "profile":
            basic_fields = (
                "name",
                "preferred_name",
                "current_role",
                "organisation",
                "location",
                "nationality",
                "bio",
            )
            basic_data = {
                k: sec_val[k].strip()
                for k in basic_fields
                if isinstance(sec_val.get(k), str) and sec_val[k].strip()
            }
            if basic_data:
                emit_entity("update", "basic_info", basic_data)

            for list_key, entity_name, ident_key in (
                ("languages_spoken", "language", "name"),
                ("work_experience", "work_experience", "company"),
                ("education", "education", "institution"),
            ):
                for item in sec_val.get(list_key) or []:
                    if isinstance(item, dict) and str(item.get(ident_key) or "").strip():
                        emit_entity("add", entity_name, item, str(item[ident_key]).strip())

            contact = sec_val.get("contact")
            if isinstance(contact, dict):
                for item in contact.get("emails") or []:
                    if isinstance(item, dict) and str(item.get("address") or "").strip():
                        emit_entity("add", "email", item, str(item["address"]).strip())
                for item in contact.get("links") or []:
                    if isinstance(item, dict) and str(item.get("label") or "").strip():
                        emit_entity("add", "link", item, str(item["label"]).strip())
            continue

        if sec_key == "preferences":
            comm = sec_val.get("communication")
            if isinstance(comm, dict):
                cd = comm.get("default")
                if isinstance(cd, dict):
                    cd_data = {
                        k: cd[k].strip()
                        for k in ("tone", "detail_level", "locale")
                        if isinstance(cd.get(k), str) and cd[k].strip()
                    }
                    if cd_data:
                        emit_entity("update", "communication_default", cd_data)
                for item in comm.get("mood_overrides") or []:
                    if isinstance(item, dict) and str(item.get("mood") or "").strip():
                        emit_entity("add", "mood_override", item, str(item["mood"]).strip())

            for s in sec_val.get("response_format") or []:
                if isinstance(s, str) and s.strip():
                    emit_entity("add", "response_format", {"item": s.strip()}, s.strip())

            ls = sec_val.get("learning_style")
            if isinstance(ls, dict):
                for s in ls.get("preferred") or []:
                    if isinstance(s, str) and s.strip():
                        emit_entity("add", "learning_method", {"item": s.strip()}, s.strip())
                for s in ls.get("avoid") or []:
                    if isinstance(s, str) and s.strip():
                        emit_entity("add", "learning_dislike", {"item": s.strip()}, s.strip())

            for item in sec_val.get("likes_dislikes") or []:
                if isinstance(item, dict) and str(item.get("item") or "").strip():
                    stance = str(item.get("stance") or "like").strip().lower()
                    ent = "dislike" if stance == "dislike" else "like"
                    emit_entity(
                        "add",
                        ent,
                        {"item": str(item["item"]).strip(), "stance": ent},
                        str(item["item"]).strip(),
                    )

            cs = sec_val.get("code_style")
            if isinstance(cs, dict):
                for subkey, ent in (
                    ("preferred_languages", "preferred_language"),
                    ("frameworks", "framework"),
                    ("tools", "dev_tool"),
                ):
                    for s in cs.get(subkey) or []:
                        if isinstance(s, str) and s.strip():
                            emit_entity("add", ent, {"item": s.strip()}, s.strip())
            continue

        if sec_key == "lifestyle":
            for list_key, ent, ident_key in (
                ("hobbies", "hobby", "name"),
                ("interests", "interest", "name"),
            ):
                for item in sec_val.get(list_key) or []:
                    if isinstance(item, dict) and str(item.get(ident_key) or "").strip():
                        emit_entity("add", ent, item, str(item[ident_key]).strip())

            for s in sec_val.get("personality_traits") or []:
                if isinstance(s, str) and s.strip():
                    emit_entity("add", "personality_trait", {"trait": s.strip()}, s.strip())
            for s in sec_val.get("values") or []:
                if isinstance(s, str) and s.strip():
                    emit_entity("add", "value", {"value": s.strip()}, s.strip())

            wellness = sec_val.get("wellness")
            if isinstance(wellness, dict):
                sleep = wellness.get("sleep")
                if isinstance(sleep, dict):
                    for day_type in ("weekday", "weekend"):
                        sub = sleep.get(day_type)
                        if isinstance(sub, dict):
                            sdata = {"day_type": day_type}
                            for sk in ("bedtime", "wakeup"):
                                if isinstance(sub.get(sk), str) and sub[sk].strip():
                                    sdata[sk] = sub[sk].strip()
                            if len(sdata) > 1:
                                emit_entity("update", "sleep", sdata, day_type)
                for s in wellness.get("energy_peaks") or []:
                    if isinstance(s, str) and s.strip():
                        emit_entity("add", "energy_peak", {"peak": s.strip()}, s.strip())
                for s in wellness.get("stress_triggers") or []:
                    if isinstance(s, str) and s.strip():
                        emit_entity("add", "stress_trigger", {"trigger": s.strip()}, s.strip())
            continue

        if sec_key == "learning_log":
            for item in sec_val.get("entries") or []:
                if isinstance(item, dict) and str(item.get("topic") or "").strip():
                    emit_entity("add", "learning_entry", item, str(item["topic"]).strip())
            continue

        # Generic manifest-driven walk for projects, goals, knowledge, inventory,
        # media, aesthetics, circle (if explicitly present), and custom packs.
        targets = server.WRITE_TARGETS.get(sec_key, {})
        sec_schemas = server.ENTITY_SCHEMA.get(sec_key, {})
        seen_paths: set[tuple[str, tuple[str, ...]]] = set()
        for ent_name, target in targets.items():
            if target.get("parent") is not None:
                continue
            path_key = (target["kind"], tuple(target["path"]))
            if path_key in seen_paths:
                continue
            seen_paths.add(path_key)

            val = _extract_from_path(sec_val, target["path"])
            if val is None:
                continue
            schema_spec = sec_schemas.get(ent_name, {})
            if target["kind"] == "rows" and isinstance(val, list):
                for item in val:
                    if not isinstance(item, dict):
                        continue
                    ident_val = _entry_identifier(ent_name, item, schema_spec)
                    if not ident_val:
                        continue
                    row_payload = dict(item)
                    if ent_name == "top_of_mind" and "idea" in row_payload and "item" not in row_payload:
                        row_payload["item"] = row_payload.pop("idea")
                    emit_entity("add", ent_name, row_payload, ident_val)
            elif target["kind"] == "strings" and isinstance(val, list):
                ident_key = target["identifier"]
                for s in val:
                    if isinstance(s, str) and s.strip():
                        emit_entity("add", ent_name, {ident_key: s.strip()}, s.strip())
            elif target["kind"] == "singleton" and isinstance(val, dict) and val:
                emit_entity("update", ent_name, val)

    return ParseResult(format="card_json", candidates=tuple(candidates))


# ---------------------------------------------------------------------------
# Adapter B: MyGist Markdown Card (`NAME.md`)
# ---------------------------------------------------------------------------

_MYGIST_MD_MARKER_RE = re.compile(
    r"<!--\s*(?:mygist-card:v1|MyGist export:)\b", re.IGNORECASE
)
_MYGIST_MD_HEADINGS = frozenset({
    "at a glance",
    "working with them",
    "personal information",
    "languages",
    "work experience",
    "education",
    "skills & domains",
    "projects",
    "top of mind",
    "goals",
    "inventory",
    "additional preferences",
    "when i'm feeling...",
    "hobbies & activities",
    "interests",
    "personality traits",
    "values",
    "wellness",
    "mental tabs",
    "learning log",
    "media",
    "aesthetics",
})


def _unescape_inline(value: str) -> str:
    """Reverse persona_export._sanitize_inline escaping."""
    s = (value or "").strip()
    s = s.replace("&lt;", "<").replace("&gt;", ">")
    # Unescape backslash-escaped Markdown punctuation from _sanitize_inline
    out: list[str] = []
    i = 0
    while i < len(s):
        if s[i] == "\\" and i + 1 < len(s) and s[i + 1] in "\\`*|#~-+.":
            out.append(s[i + 1])
            i += 2
        else:
            out.append(s[i])
            i += 1
    return "".join(out).strip()


def _strip_more_suffix(value: str) -> str:
    return re.sub(r"\s*\(\+\d+\s+more\)$", "", value.strip())


def _strip_trailing_period(value: str) -> str:
    s = value.strip()
    if s.endswith(".") and not s.endswith(".."):
        return s[:-1].strip()
    return s


def _split_semicolon_items(raw: str) -> list[str]:
    cleaned = _strip_more_suffix(_strip_trailing_period(raw))
    return [
        _strip_more_suffix(_unescape_inline(part))
        for part in cleaned.split(";")
        if part.strip()
    ]


def _looks_like_mygist_markdown(text: str) -> bool:
    if _MYGIST_MD_MARKER_RE.search(text):
        return True
    has_h1 = bool(re.search(r"^#\s+\S+", text, re.MULTILINE))
    if not has_h1:
        return False
    h2s = {m.group(1).strip().lower() for m in re.finditer(r"^##\s+(.+?)\s*$", text, re.MULTILINE)}
    return bool(h2s & {"at a glance", "working with them", "skills & domains", "mental tabs"})


def _parse_mygist_markdown(text: str, source_label: str) -> ParseResult:
    rationale = f"Imported from {source_label}"
    candidates: list[ImportCandidate] = []
    basic_info: dict[str, str] = {}
    comm_default: dict[str, str] = {}

    lines = text.splitlines()
    current_h2: Optional[str] = None
    i = 0

    def add_entity(action: str, entity: str, data: dict[str, Any], evidence: str, identifier: str = "") -> None:
        candidates.append(
            ImportCandidate(
                kind="entity",
                action=action,
                entity=entity,
                data=data,
                identifier=identifier,
                rationale=rationale,
                evidence=_truncate_evidence(evidence),
            )
        )

    def add_note(note_text: str, section_hint: Optional[str], evidence: str) -> None:
        cleaned = note_text.strip()
        if not cleaned:
            return
        candidates.append(
            ImportCandidate(
                kind="note",
                text=cleaned,
                section_hint=section_hint,
                rationale=rationale,
                evidence=_truncate_evidence(evidence),
            )
        )

    def collect_entry_blocks(start_idx: int) -> tuple[list[tuple[str, dict[str, str], str]], int]:
        """Parse `- **Title**` + indented `  - Key: Value` blocks under an H2."""
        entries: list[tuple[str, dict[str, str], str]] = []
        idx = start_idx
        while idx < len(lines):
            line = lines[idx]
            if line.startswith("## ") or line.startswith("# "):
                break
            stripped = line.strip()
            if not stripped or stripped.startswith("<!--"):
                idx += 1
                continue
            if stripped.startswith("The rest of ") or stripped.startswith("Left out to ") or stripped.startswith("Shortened to fit "):
                idx += 1
                continue
            m_title = re.match(r"^-\s+\*\*(.+?)\*\*\s*$", line)
            if m_title:
                title = _unescape_inline(m_title.group(1))
                subfields: dict[str, str] = {}
                raw_parts = [stripped]
                idx += 1
                while idx < len(lines) and (lines[idx].startswith("  - ") or not lines[idx].strip()):
                    subline = lines[idx]
                    if not subline.strip():
                        idx += 1
                        continue
                    raw_parts.append(subline.strip())
                    m_sub = re.match(r"^\s+-\s+([^:]+):\s*(.*)$", subline)
                    if m_sub:
                        k = m_sub.group(1).strip().lower()
                        v = _unescape_inline(m_sub.group(2))
                        if k != "note" or v != "this entry may be out of date.":
                            subfields[k] = v
                    idx += 1
                entries.append((title, subfields, " ".join(raw_parts)))
                continue
            # Plain bullet fallback (e.g., string-list item in entry block)
            if line.startswith("- "):
                entries.append((_unescape_inline(line[2:]), {}, stripped))
            idx += 1
        return entries, idx

    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if not stripped or stripped.startswith("<!--"):
            i += 1
            continue
        if stripped.startswith("# "):
            i += 1
            continue
        if stripped.startswith("Written by MyGist on ") or stripped.startswith("The rest of ") or stripped.startswith("Left out to ") or stripped.startswith("Shortened to fit "):
            i += 1
            continue
        if stripped.startswith("## "):
            current_h2 = stripped[3:].strip().lower()
            i += 1
            continue

        if current_h2 == "at a glance":
            if stripped.startswith("- **Call them** "):
                val = _strip_trailing_period(_unescape_inline(stripped[len("- **Call them** "):]))
                if val:
                    basic_info.setdefault("preferred_name", val)
                i += 1
                continue
            if stripped.startswith("- **Role**: "):
                val = _strip_trailing_period(_unescape_inline(stripped[len("- **Role**: "):]))
                if val:
                    basic_info.setdefault("current_role", val)
                i += 1
                continue
            if stripped.startswith("- **About**: "):
                val = _unescape_inline(stripped[len("- **About**: "):])
                if val:
                    basic_info.setdefault("bio", val)
                i += 1
                continue
            if stripped == "- **How to write for them**:":
                i += 1
                while i < len(lines) and (lines[i].startswith("  - ") or not lines[i].strip()):
                    sub = lines[i].strip()
                    if sub.startswith("- "):
                        val = _strip_more_suffix(_unescape_inline(sub[2:]))
                        if val:
                            add_note(val, "preferences", sub)
                    i += 1
                continue

        elif current_h2 == "working with them":
            if stripped.startswith("- **Based in**: "):
                val = _strip_trailing_period(_unescape_inline(stripped[len("- **Based in**: "):]))
                if val:
                    basic_info.setdefault("location", val)
                i += 1
                continue
            if stripped.startswith("- **Stack**: "):
                val = _strip_more_suffix(_strip_trailing_period(_unescape_inline(stripped[len("- **Stack**: "):])))
                if val:
                    add_note(f"Tech stack: {val}", "preferences", stripped)
                i += 1
                continue
            if stripped.startswith("- **Likes** ") or stripped.startswith("- **Dislikes** "):
                body = stripped[2:].strip()
                m_likes = re.search(r"\*\*Likes\*\*\s+(.+?)(?=\s+\*\*Dislikes\*\*|$)", body)
                m_dislikes = re.search(r"\*\*Dislikes\*\*\s+(.+)$", body)
                if m_likes:
                    for item in _split_semicolon_items(m_likes.group(1)):
                        add_entity("add", "like", {"item": item, "stance": "like"}, stripped, item)
                if m_dislikes:
                    for item in _split_semicolon_items(m_dislikes.group(1)):
                        add_entity("add", "dislike", {"item": item, "stance": "dislike"}, stripped, item)
                i += 1
                continue
            if stripped.startswith("- **How they like to learn**: "):
                val = _unescape_inline(stripped[len("- **How they like to learn**: "):])
                if val:
                    add_note(f"Learning style: {val}", "preferences", stripped)
                i += 1
                continue
            if stripped.startswith("- **On their mind**: "):
                raw_tom = stripped[len("- **On their mind**: "):]
                for item in _split_semicolon_items(raw_tom):
                    add_entity("add", "top_of_mind", {"item": item}, stripped, item)
                i += 1
                continue

        elif current_h2 == "personal information":
            m_kv = re.match(r"^-\s+\*\*(Organisation|Role|About|Based in)\*\*:\s*(.+)$", stripped)
            if m_kv:
                key_map = {
                    "Organisation": "organisation",
                    "Role": "current_role",
                    "About": "bio",
                    "Based in": "location",
                }
                val = _unescape_inline(m_kv.group(2))
                if val:
                    basic_info.setdefault(key_map[m_kv.group(1)], val)
                i += 1
                continue

        elif current_h2 == "additional preferences":
            m_kv = re.match(r"^-\s+\*\*([^*]+)\*\*:\s*(.+)$", stripped)
            if m_kv:
                label = m_kv.group(1).strip()
                raw_v = m_kv.group(2).strip()
                if label in ("Tone", "Detail level", "Locale"):
                    comm_default[label.lower().replace(" ", "_")] = _unescape_inline(raw_v)
                else:
                    ent_map = {
                        "Response format": ("response_format", "item"),
                        "Preferred languages": ("preferred_language", "item"),
                        "Frameworks": ("framework", "item"),
                        "Tools": ("dev_tool", "item"),
                        "Likes": ("like", "item"),
                        "Dislikes": ("dislike", "item"),
                        "Preferred learning methods": ("learning_method", "item"),
                        "Learning methods to avoid": ("learning_dislike", "item"),
                    }
                    if label in ent_map:
                        ent_name, id_key = ent_map[label]
                        for item in _split_semicolon_items(raw_v):
                            payload = {id_key: item}
                            if ent_name in ("like", "dislike"):
                                payload["stance"] = ent_name
                            add_entity("add", ent_name, payload, stripped, item)
                i += 1
                continue

        elif current_h2 == "wellness":
            m_sleep = re.match(r"^-\s+\*\*(Weekday|Weekend) sleep\*\*:\s*(.+)$", stripped)
            if m_sleep:
                day_type = m_sleep.group(1).lower()
                rest = m_sleep.group(2)
                sdata: dict[str, str] = {"day_type": day_type}
                m_bed = re.search(r"bedtime\s+([^,]+)", rest)
                m_wake = re.search(r"wakeup\s+([^,]+)", rest)
                if m_bed:
                    sdata["bedtime"] = _unescape_inline(m_bed.group(1))
                if m_wake:
                    sdata["wakeup"] = _unescape_inline(m_wake.group(1))
                if len(sdata) > 1:
                    add_entity("update", "sleep", sdata, stripped, day_type)
                i += 1
                continue
            m_ep = re.match(r"^-\s+\*\*(Energy peaks|Stress triggers)\*\*:\s*(.+)$", stripped)
            if m_ep:
                ent_name = "energy_peak" if m_ep.group(1) == "Energy peaks" else "stress_trigger"
                id_key = "peak" if ent_name == "energy_peak" else "trigger"
                for item in _split_semicolon_items(m_ep.group(2)):
                    add_entity("add", ent_name, {id_key: item}, stripped, item)
                i += 1
                continue

        elif current_h2 in ("personality traits", "values") and line.startswith("- "):
            ent_name = "personality_trait" if current_h2 == "personality traits" else "value"
            id_key = "trait" if ent_name == "personality_trait" else "value"
            val = _unescape_inline(line[2:])
            if val:
                add_entity("add", ent_name, {id_key: val}, stripped, val)
            i += 1
            continue

        elif current_h2 in (
            "languages",
            "work experience",
            "education",
            "skills & domains",
            "projects",
            "top of mind",
            "goals",
            "inventory",
            "when i'm feeling...",
            "hobbies & activities",
            "interests",
            "mental tabs",
            "learning log",
            "media",
            "aesthetics",
        ):
            entries, i = collect_entry_blocks(i)
            for title, sub, ev in entries:
                if current_h2 == "languages":
                    data = {"name": title, "fluency": sub.get("fluency") or "conversational"}
                    add_entity("add", "language", data, ev, title)
                elif current_h2 == "work experience":
                    if all(sub.get(k) for k in ("role", "type", "period")):
                        data = {
                            "company": title,
                            "role": sub["role"],
                            "type": sub["type"],
                            "period": sub["period"],
                        }
                        for opt in ("location", "description"):
                            if sub.get(opt):
                                data[opt] = sub[opt]
                        add_entity("add", "work_experience", data, ev, title)
                    else:
                        summary = "; ".join(f"{k}: {v}" for k, v in sub.items() if v)
                        add_note(f"{title} ({summary})" if summary else title, "profile", ev)
                elif current_h2 == "education":
                    data = {"institution": title}
                    for src_k, dst_k in (
                        ("degree", "degree_level"),
                        ("field of study", "field_of_study"),
                        ("start year", "start_year"),
                        ("end year", "end_year"),
                        ("status", "status"),
                    ):
                        if sub.get(src_k):
                            data[dst_k] = sub[src_k]
                    add_entity("add", "education", data, ev, title)
                elif current_h2 == "skills & domains":
                    data = {"name": title}
                    if sub.get("level"):
                        data["level"] = sub["level"]
                    if sub.get("notes"):
                        data["notes"] = sub["notes"]
                    add_entity("add", "domain", data, ev, title)
                elif current_h2 == "projects":
                    if sub.get("description"):
                        data = {"name": title, "description": sub["description"]}
                        if sub.get("status"):
                            data["status"] = sub["status"]
                        if sub.get("notes"):
                            data["notes"] = sub["notes"]
                        if sub.get("tags"):
                            data["tags"] = [t.strip() for t in sub["tags"].split(";") if t.strip()]
                        add_entity("add", "project", data, ev, title)
                    else:
                        add_note(title, "projects", ev)
                elif current_h2 == "top of mind":
                    data = {"item": title}
                    if sub.get("note"):
                        data["note"] = sub["note"]
                    add_entity("add", "top_of_mind", data, ev, title)
                elif current_h2 == "goals":
                    data = {"title": title}
                    for src_k, dst_k in (
                        ("type", "type"),
                        ("status", "status"),
                        ("target date", "target_date"),
                        ("why", "why"),
                        ("notes", "notes"),
                    ):
                        if sub.get(src_k):
                            data[dst_k] = sub[src_k]
                    add_entity("add", "goal", data, ev, title)
                elif current_h2 == "inventory":
                    data = {"name": title}
                    for k in ("category", "status", "notes"):
                        if sub.get(k):
                            data[k] = sub[k]
                    add_entity("add", "inventory_item", data, ev, title)
                elif current_h2 == "when i'm feeling...":
                    data = {"mood": title}
                    if sub.get("tone"):
                        data["tone"] = sub["tone"]
                    if sub.get("detail level"):
                        data["detail_level"] = sub["detail level"]
                    add_entity("add", "mood_override", data, ev, title)
                elif current_h2 == "hobbies & activities":
                    data = {"name": title}
                    if sub.get("skill level"):
                        data["skill_level"] = sub["skill level"]
                    if sub.get("status"):
                        data["status"] = sub["status"]
                    if sub.get("notes"):
                        data["notes"] = sub["notes"]
                    add_entity("add", "hobby", data, ev, title)
                elif current_h2 == "interests":
                    data = {"name": title}
                    if sub.get("kind"):
                        data["kind"] = sub["kind"]
                    if sub.get("notes"):
                        data["notes"] = sub["notes"]
                    add_entity("add", "interest", data, ev, title)
                elif current_h2 == "mental tabs":
                    data = {"title": title}
                    if sub.get("status"):
                        data["status"] = sub["status"]
                    if sub.get("notes"):
                        data["notes"] = sub["notes"]
                    add_entity("add", "mental_tab", data, ev, title)
                elif current_h2 == "learning log":
                    if sub.get("details"):
                        data = {"topic": title, "details": sub["details"]}
                        if sub.get("source"):
                            data["source"] = sub["source"]
                        add_entity("add", "learning_entry", data, ev, title)
                    else:
                        add_note(title, "learning_log", ev)
                elif current_h2 == "media":
                    data = {"title": title}
                    for k in ("kind", "status", "reaction", "url", "notes"):
                        if sub.get(k):
                            data[k] = sub[k]
                    add_entity("add", "media_item", data, ev, title)
                elif current_h2 == "aesthetics":
                    data = {"name": title}
                    for k in ("domain", "stance", "notes"):
                        if sub.get(k):
                            data[k] = sub[k]
                    add_entity("add", "aesthetic", data, ev, title)
            continue

        # Fallback: unrecognised line or heading under MyGist markdown
        if line.startswith("- "):
            val = _unescape_inline(line[2:])
            hint = map_heading_to_section(current_h2 or "")
            if val:
                add_note(val, hint, stripped)
        i += 1

    if basic_info:
        candidates.insert(
            0,
            ImportCandidate(
                kind="entity",
                action="update",
                entity="basic_info",
                data=basic_info,
                identifier="",
                rationale=rationale,
                evidence=_truncate_evidence("Imported from MyGist Markdown Card"),
            ),
        )
    if comm_default:
        candidates.append(
            ImportCandidate(
                kind="entity",
                action="update",
                entity="communication_default",
                data=comm_default,
                identifier="",
                rationale=rationale,
                evidence=_truncate_evidence("Imported from MyGist Markdown Card"),
            )
        )

    return ParseResult(format="mygist_markdown", candidates=tuple(candidates))


# ---------------------------------------------------------------------------
# Adapter C: Markdown / Text dumps (ChatGPT / Claude / Gemini)
# ---------------------------------------------------------------------------

_PREAMBLE_RE = re.compile(
    r"^(?:"
    r"sure[,!.\s]|"
    r"certainly[,!.\s]|"
    r"of course[,!.\s]|"
    r"here(?:'s| is| are)\s+(?:everything|all|a summary|what i (?:know|remember|have saved)|the (?:durable )?facts|your saved memories)|"
    r"below is\s+(?:everything|a summary|what)|"
    r"based on (?:our|your|my)\s+(?:conversations|memory|saved memories)|"
    r"i remember the following|"
    r"let me know if\b|"
    r"would you like me to\b|"
    r"is there anything else\b|"
    r"i hope this helps\b|"
    r"feel free to\b|"
    r"if you(?:'d| would) like to (?:update|add|edit|change)\b"
    r")",
    re.IGNORECASE,
)

_BULLET_RE = re.compile(r"^\s*(?:[-*•+]|\d+[.)])\s+(.+)$")
_HEADING_RE = re.compile(r"^\s*#{1,6}\s+(.+?)\s*#*\s*$")
_BOLD_HEADING_RE = re.compile(r"^\s*\*\*([^*]{2,60})\*\*:?\s*$")
_DIVIDER_RE = re.compile(r"^\s*(?:[-*_]{3,}|```.*)$")


def _clean_claim_text(raw: str) -> str:
    s = re.sub(r"\s+", " ", raw).strip()
    # Unwrap bold field prefixes like "**Role:** Engineer" -> "Role: Engineer"
    s = re.sub(r"\*\*([^*]+)\*\*", r"\1", s)
    return s.strip()


def _parse_markdown_or_text(text: str, source_label: str) -> ParseResult:
    rationale = f"Imported from {source_label}"
    current_section: Optional[str] = None
    candidates: list[ImportCandidate] = []
    saw_markdown_syntax = False

    raw_lines = text.splitlines()
    # Strip trailing conversational closings first
    while raw_lines and (
        not raw_lines[-1].strip() or _PREAMBLE_RE.search(raw_lines[-1].strip())
    ):
        raw_lines.pop()

    # Strip leading conversational preambles
    start_idx = 0
    while start_idx < len(raw_lines):
        s = raw_lines[start_idx].strip()
        if not s or _PREAMBLE_RE.search(s):
            start_idx += 1
            continue
        break

    for line in raw_lines[start_idx:]:
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith("<!--") or _DIVIDER_RE.match(stripped):
            continue
        if _PREAMBLE_RE.search(stripped) and not _BULLET_RE.match(line):
            continue

        m_head = _HEADING_RE.match(line)
        if m_head:
            saw_markdown_syntax = True
            mapped = map_heading_to_section(m_head.group(1))
            if mapped is not None:
                current_section = mapped
            continue

        m_bold_head = _BOLD_HEADING_RE.match(line)
        if m_bold_head and map_heading_to_section(m_bold_head.group(1)) is not None:
            saw_markdown_syntax = True
            current_section = map_heading_to_section(m_bold_head.group(1))
            continue

        m_bullet = _BULLET_RE.match(line)
        if m_bullet:
            saw_markdown_syntax = True
            verbatim = m_bullet.group(1).strip()
        else:
            verbatim = stripped

        claim = _clean_claim_text(verbatim)
        if not claim:
            continue

        candidates.append(
            ImportCandidate(
                kind="note",
                text=claim,
                section_hint=current_section,
                rationale=rationale,
                evidence=_truncate_evidence(verbatim),
            )
        )

    fmt = "markdown" if saw_markdown_syntax else "text"
    return ParseResult(format=fmt, candidates=tuple(candidates))


# ---------------------------------------------------------------------------
# Adapter D: Zip archives
# ---------------------------------------------------------------------------


def _is_unsafe_zip_entry(info: zipfile.ZipInfo) -> bool:
    name = info.filename
    if not name or "\\" in name or name.startswith("/"):
        return True
    if ntpath.splitdrive(name)[0]:
        return True
    parts = posixpath.normpath(name).split("/")
    if any(p == ".." for p in parts) or ".." in name.split("/"):
        return True
    mode = info.external_attr >> 16
    if mode and stat.S_ISLNK(mode):
        return True
    return False


def _parse_zip(raw_bytes: bytes, source_label: str) -> ParseResult:
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw_bytes), "r")
    except zipfile.BadZipFile as exc:
        raise ImportValidationError("invalid_zip", "Uploaded file is not a valid zip archive.") from exc

    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_ZIP_FILES:
            raise ImportValidationError(
                "zip_too_many_files",
                f"Zip archive contains {len(infos)} entries (max {MAX_ZIP_FILES}).",
            )

        total_header_uncompressed = 0
        supported_entries: list[zipfile.ZipInfo] = []
        has_conversations_json = False

        for info in infos:
            if _is_unsafe_zip_entry(info):
                raise ImportValidationError(
                    "zip_path_traversal",
                    f"Unsafe zip entry path or symlink: {info.filename!r}",
                )
            if info.is_dir():
                continue

            if info.file_size < 0:
                raise ImportValidationError("invalid_zip", "Invalid zip entry size.")
            total_header_uncompressed += info.file_size
            if total_header_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
                raise ImportValidationError(
                    "zip_too_large",
                    "Zip archive exceeds 5 MB uncompressed size limit.",
                )
            if info.compress_size > 0 and (info.file_size / info.compress_size) > MAX_ZIP_RATIO:
                raise ImportValidationError(
                    "zip_bomb",
                    "Zip archive compression ratio exceeds 50:1 limit.",
                )
            if info.compress_size == 0 and info.file_size > 0 and info.compress_type != zipfile.ZIP_STORED:
                raise ImportValidationError(
                    "zip_bomb",
                    "Suspicious compressed zip entry.",
                )

            norm = info.filename.lstrip("./")
            base = posixpath.basename(norm)
            if norm.startswith("__MACOSX/") or base.startswith("._"):
                continue

            lower_base = base.lower()
            if lower_base == "conversations.json":
                has_conversations_json = True
                continue
            if lower_base.endswith((".md", ".txt", ".json")):
                supported_entries.append(info)

        if has_conversations_json and not any(
            posixpath.basename(i.filename).lower().endswith((".md", ".txt"))
            for i in supported_entries
        ):
            raise ImportValidationError(
                "transcript_archive_not_supported",
                "MyGist imports memory summaries, not raw conversation transcripts "
                "(conversations.json). Use the copyable export prompt in ChatGPT/Claude "
                "and paste or upload the memory summary instead.",
            )

        all_candidates: list[ImportCandidate] = []
        actual_total_bytes = 0
        for info in supported_entries:
            with zf.open(info, "r") as fh:
                entry_bytes = fh.read(MAX_ZIP_UNCOMPRESSED_BYTES - actual_total_bytes + 1)
            actual_total_bytes += len(entry_bytes)
            if actual_total_bytes > MAX_ZIP_UNCOMPRESSED_BYTES:
                raise ImportValidationError(
                    "zip_too_large",
                    "Zip archive exceeds 5 MB uncompressed size limit.",
                )
            if info.compress_size > 0 and (len(entry_bytes) / info.compress_size) > MAX_ZIP_RATIO:
                raise ImportValidationError(
                    "zip_bomb",
                    "Zip archive compression ratio exceeds 50:1 limit.",
                )
            entry_text = entry_bytes.decode("utf-8-sig", errors="replace")
            if not entry_text.strip():
                continue
            if info.filename.lower().endswith(".json"):
                try:
                    parsed = json.loads(entry_text)
                except json.JSONDecodeError:
                    continue
                if isinstance(parsed, dict) and parsed.get("schema") == "mygist-card/v1":
                    all_candidates.extend(_parse_card_json(parsed).candidates)
                continue
            sub_res = parse_import(
                entry_text,
                filename=info.filename,
                format="auto",
                source_label=source_label,
            )
            all_candidates.extend(sub_res.candidates)

    return ParseResult(format="zip", candidates=tuple(all_candidates))


# ---------------------------------------------------------------------------
# Unified entrypoint + optional opt-in classification
# ---------------------------------------------------------------------------


def parse_import(
    raw_bytes_or_text: bytes | str,
    *,
    filename: Optional[str] = None,
    format: str = "auto",
    source_label: str = "other",
) -> ParseResult:
    """Parse untrusted memory paste, Markdown, MyGist Card, or zip into candidates."""
    if isinstance(raw_bytes_or_text, (bytes, bytearray)):
        raw_bytes = bytes(raw_bytes_or_text)
        if len(raw_bytes) > MAX_BODY_BYTES:
            raise ImportValidationError(
                "payload_too_large",
                "Import payload exceeds the 2 MB limit.",
            )
        if not raw_bytes:
            raise ImportValidationError("empty_input", "Import payload is empty.")
        is_zip = format == "zip" or (filename or "").lower().endswith(".zip") or zipfile.is_zipfile(io.BytesIO(raw_bytes))
        if is_zip:
            return _parse_zip(raw_bytes, source_label)
        text = raw_bytes.decode("utf-8-sig", errors="replace")
    else:
        text = str(raw_bytes_or_text or "")
        if len(text.encode("utf-8")) > MAX_BODY_BYTES:
            raise ImportValidationError(
                "payload_too_large",
                "Import payload exceeds the 2 MB limit.",
            )

    if not text.strip():
        raise ImportValidationError("empty_input", "Import payload is empty.")

    if format not in ("auto", "card_json", "mygist_markdown", "markdown", "text", "zip"):
        raise ImportValidationError("unsupported_format", f"Unknown format: {format}")

    lower_name = (filename or "").lower()
    stripped = text.lstrip()

    if format == "card_json" or (
        format == "auto" and (stripped.startswith("{") or stripped.startswith("[") or lower_name.endswith(".json"))
    ):
        try:
            obj = json.loads(text)
        except json.JSONDecodeError as exc:
            if format == "card_json" or lower_name.endswith(".json"):
                raise ImportValidationError("invalid_json", "Uploaded .json file is not valid JSON.") from exc
        else:
            if isinstance(obj, dict) and obj.get("schema") == "mygist-card/v1":
                return _parse_card_json(obj)
            if lower_name == "conversations.json" or (
                isinstance(obj, list)
                and obj
                and isinstance(obj[0], dict)
                and ("mapping" in obj[0] or "chat_messages" in obj[0])
            ):
                raise ImportValidationError(
                    "transcript_archive_not_supported",
                    "MyGist imports memory summaries, not raw conversation transcripts. "
                    "Use the copyable export prompt and paste the summary instead.",
                )
            if format == "card_json" or lower_name.endswith(".json"):
                raise ImportValidationError(
                    "invalid_card",
                    "JSON import requires schema 'mygist-card/v1'.",
                )

    if format == "mygist_markdown" or (format == "auto" and _looks_like_mygist_markdown(text)):
        return _parse_mygist_markdown(text, source_label)

    res = _parse_markdown_or_text(text, source_label)
    if format in ("markdown", "text"):
        return ParseResult(format=format, candidates=res.candidates)
    return res


async def classify_candidates(
    candidates: list[ImportCandidate] | tuple[ImportCandidate, ...],
    packs: list[dict],
    *,
    enabled: bool = False,
) -> list[ImportCandidate]:
    """Optionally upgrade `note` candidates via `routing.suggest` + `filling.fill`.

    Strict zero-egress default: returns `list(candidates)` untouched unless
    `enabled=True` AND `routing.enabled()` (`TYPESAFE_API_KEY` configured).
    Bounded concurrency (5 parallel, 5s timeout each) with silent fallback to
    the original `note` candidate on any miss or error.
    """
    import routing

    if not enabled or not routing.enabled():
        return list(candidates)

    import httpx
    import filling
    import server

    sem = asyncio.Semaphore(5)

    def _find_target(sec: str, ent: str) -> Optional[dict]:
        pack = next((p for p in packs if p.get("key") == sec), None)
        if not pack:
            return None
        return next((t for t in pack.get("promotable") or [] if t.get("entity") == ent), None)

    async def _classify_one(cand: ImportCandidate, client: httpx.AsyncClient) -> ImportCandidate:
        if cand.kind != "note" or not cand.text:
            return cand
        obs = {
            "note": cand.text,
            "rationale": cand.rationale,
            "evidence": cand.evidence,
        }
        async with sem:
            try:
                routed = await asyncio.wait_for(
                    routing.suggest(obs, packs, client=client),
                    timeout=routing.TIMEOUT_S,
                )
            except Exception:
                return cand
            if not routed.get("confident") or not routed.get("suggestions"):
                return cand
            first = routed["suggestions"][0]
            target = _find_target(first["section"], first["entity"])
            if not target:
                return cand
            try:
                filled = await asyncio.wait_for(
                    filling.fill(obs, target, client=client),
                    timeout=routing.TIMEOUT_S,
                )
            except Exception:
                return cand

            values = dict((filled or {}).get("values") or {})
            ident_field = next((f["key"] for f in target.get("fields") or [] if f.get("identifier")), None)
            if not ident_field:
                return cand
            if not str(values.get(ident_field) or "").strip():
                values[ident_field] = cand.text

            proposal_dict = {
                "kind": "entity",
                "action": "add",
                "entity": first["entity"],
                "data": values,
                "rationale": cand.rationale,
                "evidence": cand.evidence,
            }
            kwargs, err = server._validate_proposal(proposal_dict)
            if err or not kwargs:
                return cand
            return ImportCandidate(
                kind="entity",
                action=kwargs["action"],
                entity=kwargs["entity"],
                data=kwargs["data"],
                identifier=kwargs.get("identifier") or "",
                rationale=kwargs["rationale"],
                evidence=kwargs["evidence"],
            )

    async with httpx.AsyncClient(timeout=routing.TIMEOUT_S) as client:
        return list(await asyncio.gather(*(_classify_one(c, client) for c in candidates)))
