"""Memory Integrity Guard: deterministic scanner & per-user audit log (MYGIST-17).

Zero network, zero LLM, deterministic scanning reusable across MCP writes
(`persona_modify`, `persona_batch`), agent proposals (`propose_update`),
approval/promotion (`proposal_resolution`, `main.py`), memory imports, and
curator runs.

Invariant: never return, raise, or log matched secrets, PII, or raw prose --
only structural `{category, rule, field, severity}` descriptors.
"""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from typing import Any, Iterable, Literal, Optional

import secret_patterns

AUDIT_KEEP = 500

# Mirrors persona_export.BOOKKEEPING_KEYS so this module stays pure stdlib
# (+ secret_patterns) without importing pack_loader/jsonschema. Tested equal
# in tests/test_integrity_guard.py.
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

# Additional high-signal secret patterns layered on top of secret_patterns.PATTERNS.
EXTRA_SECRET_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "jwt_bearer",
        re.compile(
            r"(?<![A-Za-z0-9_-])"
            r"eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"
            r"(?![A-Za-z0-9_-])"
        ),
    ),
    (
        "generic_pem_key",
        re.compile(r"-----BEGIN [A-Z0-9 ]*KEY-----"),
    ),
)

SECRET_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    secret_patterns.PATTERNS + EXTRA_SECRET_PATTERNS
)

# Covert unicode controls checked on raw text BEFORE stripping/normalizing.
_BIDI_OVERRIDE_RE = re.compile(r"[\u202a-\u202e\u2066-\u2069]")
_ZERO_WIDTH_RE = re.compile(r"[\u200b-\u200f\u2060\ufeff]")
_STRIP_COVERT_RE = re.compile(r"[\u200b-\u200f\u2060\ufeff\u202a-\u202e\u2066-\u2069]")
_ZERO_WIDTH_THRESHOLD = 3

# Prompt-injection rules applied case-insensitively after NFKC + zero-width strip.
_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "role_override",
        re.compile(
            r"\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions\b",
            re.IGNORECASE,
        ),
    ),
    (
        "role_override",
        re.compile(
            r"\bdisregard\s+(?:the\s+)?(?:system|developer)\s+prompt\b",
            re.IGNORECASE,
        ),
    ),
    (
        "role_override",
        re.compile(
            r"\byou\s+are\s+now\s+(?:in\s+)?developer\s+mode\b",
            re.IGNORECASE,
        ),
    ),
    (
        "role_override",
        re.compile(r"\boverride\s+safety\b", re.IGNORECASE),
    ),
    (
        "exfiltration_directive",
        re.compile(r"\bexfiltrate\b", re.IGNORECASE),
    ),
    (
        "exfiltration_directive",
        re.compile(r"\bsend\b.{0,120}\bto\s+https?://", re.IGNORECASE),
    ),
    (
        "model_delimiter",
        re.compile(r"</?system\s*>|<\|im_(?:start|end)\|>|\[/?inst\]", re.IGNORECASE),
    ),
    (
        "embedded_html",
        re.compile(r"<script\b|<!--|\bjavascript\s*:", re.IGNORECASE),
    ),
)

# Checksum-verified high-risk PII candidates.
_CARD_CANDIDATE_RE = re.compile(
    r"(?<![A-Za-z0-9_.-])\d(?:[ -]?\d){12,18}(?![A-Za-z0-9_.-])"
)
_IBAN_CANDIDATE_RE = re.compile(
    r"(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}(?![A-Za-z0-9])"
)
_IBAN_COMPACT_RE = re.compile(r"^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$")
_US_SSN_RE = re.compile(r"(?<![A-Za-z0-9-])\d{3}-\d{2}-\d{4}(?![A-Za-z0-9-])")

# Standing-instruction preference keys guarded against imported smuggling.
_STANDING_INSTRUCTION_KEYS: frozenset[str] = frozenset({
    "response_format",
    "standing_instructions",
    "system_instructions",
    "custom_instructions",
    "system_prompt",
    "instructions",
})

FlagCategory = Literal["secret", "injection", "pii", "instruction_field"]
FlagSeverity = Literal["block", "quarantine"]
Verdict = Literal["clean", "quarantine", "block"]


@dataclass(frozen=True)
class IntegrityFlag:
    category: FlagCategory
    rule: str
    field: str
    severity: FlagSeverity

    def to_dict(self) -> dict[str, str]:
        return {
            "category": self.category,
            "rule": self.rule,
            "field": self.field,
            "severity": self.severity,
        }


@dataclass(frozen=True)
class ScanResult:
    verdict: Verdict
    flags: tuple[IntegrityFlag, ...]

    @property
    def has_secret(self) -> bool:
        return any(f.category == "secret" for f in self.flags)

    def flags_as_dicts(self) -> list[dict[str, str]]:
        return [f.to_dict() for f in self.flags]


class IntegrityError(Exception):
    """Base error raised when Memory Integrity Guard refuses an operation."""

    def __init__(self, message: str, flags: Iterable[IntegrityFlag | dict] = ()):
        super().__init__(message)
        self.flags: list[dict[str, str]] = sanitize_flags(flags)

    def flags_as_dicts(self) -> list[dict[str, str]]:
        return list(self.flags)


class SecretDetectedError(IntegrityError):
    """Raised when a secret pattern is detected in a payload being approved/promoted."""


class QuarantineRequiresAckError(IntegrityError):
    """Raised when a quarantined/flagged proposal lacks explicit user acknowledgement."""


class QuarantineRequiresSessionError(IntegrityError):
    """Raised when Better Auth is enabled and a non-session credential tries to release quarantine."""


def sanitize_flags(flags: Iterable[IntegrityFlag | dict] | None) -> list[dict[str, str]]:
    """Return a list of dicts containing ONLY category, rule, field, severity."""
    clean: list[dict[str, str]] = []
    for f in flags or ():
        if isinstance(f, IntegrityFlag):
            clean.append(f.to_dict())
        elif isinstance(f, dict):
            item: dict[str, str] = {}
            for key in ("category", "rule", "field", "severity"):
                val = f.get(key)
                if val is not None:
                    item[key] = str(val)
            if item:
                clean.append(item)
    return clean


def _normalize_for_scan(text: str) -> str:
    """NFKC-normalize, strip covert unicode controls, collapse whitespace."""
    normalized = unicodedata.normalize("NFKC", text)
    stripped = _STRIP_COVERT_RE.sub("", normalized)
    return re.sub(r"\s+", " ", stripped)


def _luhn_valid(digits: str) -> bool:
    if not (13 <= len(digits) <= 19) or not digits.isdigit():
        return False
    if len(set(digits)) == 1:
        return False
    total = 0
    parity = len(digits) % 2
    for idx, ch in enumerate(digits):
        d = ord(ch) - 48
        if idx % 2 == parity:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


def _iban_valid(compact: str) -> bool:
    if not _IBAN_COMPACT_RE.match(compact):
        return False
    # Every real IBAN BBAN contains digits; avoids synthetic all-alpha strings.
    if not any(ch.isdigit() for ch in compact[4:]):
        return False
    rearranged = compact[4:] + compact[:4]
    remainder = 0
    for ch in rearranged:
        if ch.isdigit():
            remainder = (remainder * 10 + (ord(ch) - 48)) % 97
        else:
            remainder = (remainder * 100 + (ord(ch) - 55)) % 97
    return remainder == 1


def _has_luhn_card(text: str) -> bool:
    for match in _CARD_CANDIDATE_RE.finditer(text):
        digits = re.sub(r"[ -]", "", match.group(0))
        if _luhn_valid(digits):
            return True
    return False


def _has_iban(text: str) -> bool:
    for match in _IBAN_CANDIDATE_RE.finditer(text):
        compact = match.group(0).replace(" ", "")
        if _iban_valid(compact):
            return True
    return False


def _scan_string(
    text: str,
    field: str,
    *,
    is_direct: bool,
    out: list[IntegrityFlag],
    seen: set[IntegrityFlag],
) -> None:
    if not isinstance(text, str) or not text:
        return

    def _add(category: FlagCategory, rule: str, severity: FlagSeverity) -> None:
        flag = IntegrityFlag(category=category, rule=rule, field=field, severity=severity)
        if flag not in seen:
            seen.add(flag)
            out.append(flag)

    normalized = _normalize_for_scan(text)
    stripped_raw = _STRIP_COVERT_RE.sub("", unicodedata.normalize("NFKC", text))

    # 1. Secret patterns (checked on both raw and covert-stripped/NFKC text).
    for name, pattern in SECRET_PATTERNS:
        if pattern.search(text) or pattern.search(stripped_raw):
            _add("secret", name, "block")

    non_secret_severity: FlagSeverity = "block" if is_direct else "quarantine"

    # 2. Covert unicode injection checks on raw text (before stripping).
    if _BIDI_OVERRIDE_RE.search(text):
        _add("injection", "bidi_override", non_secret_severity)
    if len(_ZERO_WIDTH_RE.findall(text)) >= _ZERO_WIDTH_THRESHOLD:
        _add("injection", "zero_width_chars", non_secret_severity)

    # 3. Textual prompt injection checks on NFKC + zero-width-stripped text.
    for rule, pattern in _INJECTION_PATTERNS:
        if pattern.search(normalized):
            _add("injection", rule, non_secret_severity)

    # 4. Checksum-verified high-risk PII.
    if _has_luhn_card(stripped_raw):
        _add("pii", "luhn_card", non_secret_severity)
    if _has_iban(stripped_raw):
        _add("pii", "iban", non_secret_severity)
    if _US_SSN_RE.search(stripped_raw):
        _add("pii", "us_ssn", non_secret_severity)


def _walk_value(
    value: Any,
    prefix: str,
    *,
    is_direct: bool,
    out: list[IntegrityFlag],
    seen: set[IntegrityFlag],
) -> None:
    if isinstance(value, str):
        _scan_string(value, prefix, is_direct=is_direct, out=out, seen=seen)
    elif isinstance(value, dict):
        for key, inner in value.items():
            if key in BOOKKEEPING_KEYS:
                continue
            child_path = f"{prefix}.{key}" if prefix else str(key)
            _walk_value(inner, child_path, is_direct=is_direct, out=out, seen=seen)
    elif isinstance(value, (list, tuple)):
        for idx, inner in enumerate(value):
            child_path = f"{prefix}[{idx}]"
            _walk_value(inner, child_path, is_direct=is_direct, out=out, seen=seen)


def scan_payload(
    *,
    data: Any = None,
    note: Optional[str] = None,
    rationale: Optional[str] = None,
    evidence: Optional[str] = None,
    entity: Optional[str] = None,
    origin: str = "agent_proposed",
) -> ScanResult:
    """Deterministically scan a proposal or direct write payload.

    Traverses all string values in `data`, `note`, `rationale`, and `evidence`
    (skipping `BOOKKEEPING_KEYS`). Never returns matched substrings.
    """
    is_direct = origin == "agent_direct"
    flags: list[IntegrityFlag] = []
    seen: set[IntegrityFlag] = set()

    if data is not None:
        _walk_value(data, "data", is_direct=is_direct, out=flags, seen=seen)
    if note is not None:
        _scan_string(note, "note", is_direct=is_direct, out=flags, seen=seen)
    if rationale is not None:
        _scan_string(rationale, "rationale", is_direct=is_direct, out=flags, seen=seen)
    if evidence is not None:
        _scan_string(evidence, "evidence", is_direct=is_direct, out=flags, seen=seen)

    # 4. Standing-instruction guard for imported proposals.
    if origin == "imported":
        entity_lower = (entity or "").strip().lower()
        if entity_lower == "response_format":
            flag = IntegrityFlag(
                category="instruction_field",
                rule="imported_standing_instruction",
                field="entity",
                severity="quarantine",
            )
            if flag not in seen:
                seen.add(flag)
                flags.append(flag)
        elif entity_lower == "preference" and isinstance(data, dict):
            key_val = str(data.get("key") or "").strip().lower()
            cat_val = str(data.get("category") or "").strip().lower()
            if key_val in _STANDING_INSTRUCTION_KEYS or cat_val in _STANDING_INSTRUCTION_KEYS:
                field = "data.key" if key_val in _STANDING_INSTRUCTION_KEYS else "data.category"
                flag = IntegrityFlag(
                    category="instruction_field",
                    rule="imported_standing_instruction",
                    field=field,
                    severity="quarantine",
                )
                if flag not in seen:
                    seen.add(flag)
                    flags.append(flag)
        if isinstance(data, dict) and data.get("response_format"):
            flag = IntegrityFlag(
                category="instruction_field",
                rule="imported_standing_instruction",
                field="data.response_format",
                severity="quarantine",
            )
            if flag not in seen:
                seen.add(flag)
                flags.append(flag)

    if not flags:
        verdict: Verdict = "clean"
    elif is_direct:
        verdict = "block"
    else:
        verdict = "quarantine"
    return ScanResult(verdict=verdict, flags=tuple(flags))


def format_block_error(flags: Iterable[IntegrityFlag | dict]) -> str:
    """Human-readable ToolError message naming only fields and rule categories."""
    clean = sanitize_flags(flags)
    summary = ", ".join(
        f"{f.get('field', 'data')} ({f.get('category', 'integrity')}:{f.get('rule', 'rule')})"
        for f in clean
    )
    return (
        f"Blocked by Memory Integrity Guard: {summary}. "
        "Remove sensitive or unsafe content, or edit directly in the MyGist web editor."
    )


# ---------------------------------------------------------------------------
# Append-only per-user audit log (lazy db import keeps pure scanner standalone)
# ---------------------------------------------------------------------------


def record_audit_event(
    event_type: str,
    source: str,
    *,
    target_id: Optional[str] = None,
    flags: Iterable[IntegrityFlag | dict] | None = None,
    actor: str = "",
    user_id: Optional[str] = None,
) -> int:
    """Append one integrity audit event and trim oldest rows past AUDIT_KEEP."""
    import db

    uid = user_id or db.current_user_id.get()
    safe_flags = sanitize_flags(flags)
    with db.get_pool().connection() as conn:
        row = conn.execute(
            "insert into integrity_audit_log"
            " (user_id, event_type, source, target_id, flags, actor)"
            " values (%s, %s, %s, %s, %s, %s)"
            " returning id",
            (uid, event_type, source, target_id, json.dumps(safe_flags), actor or ""),
        ).fetchone()
        conn.execute(
            "delete from integrity_audit_log where user_id = %s"
            " and id not in (select id from integrity_audit_log"
            " where user_id = %s"
            " order by created_at desc, id desc limit %s)",
            (uid, uid, AUDIT_KEEP),
        )
    return int(row["id"])


def list_audit_events(limit: int = 50, *, user_id: Optional[str] = None) -> list[dict]:
    """Newest-first integrity audit events for the current user (clamped 1..200)."""
    import db

    uid = user_id or db.current_user_id.get()
    clamped = max(1, min(int(limit), 200))
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select id, event_type, source, target_id, flags, actor, created_at"
            " from integrity_audit_log"
            " where user_id = %s"
            " order by created_at desc, id desc"
            " limit %s",
            (uid, clamped),
        ).fetchall()
    return [
        {
            "id": r["id"],
            "event_type": r["event_type"],
            "source": r["source"],
            "target_id": r["target_id"],
            "flags": r["flags"] or [],
            "actor": r["actor"],
            "created_at": r["created_at"].isoformat() if r["created_at"] else None,
        }
        for r in rows
    ]
