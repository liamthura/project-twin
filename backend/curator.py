"""Deterministic Curator engine and Persona Health digest (MYGIST-18).

Zero-egress, offline mechanical consistency checks over a user's persona.
Curator runs ONLY file `kind="note"` proposals (`origin="curator"`,
`batch_id=run_id`); they NEVER modify or delete `persona_data` directly.
"""
from __future__ import annotations

import html
import json
import logging
import math
import re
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
DUPLICATE_DISTANCE_CUTOFF = 0.4
OVERLONG_FIELD_CHARS = 2_000
MAX_EVIDENCE_CHARS = 300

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
    """Lowercase, strip punctuation, collapse whitespace for exact-title matching."""
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]|_", " ", (title or "").lower())).strip()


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
) -> None:
    findings.append(
        {
            "check": check,
            "text": text,
            "section_hint": section_hint,
            "evidence": evidence[:MAX_EVIDENCE_CHARS],
            "titles": list(titles),
            "entity_ids": list(entity_ids),
            "subkind": subkind,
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
                    f'Goal "{title}" is still active but its target '
                    f"date ({raw}) passed {days_overdue} days ago. "
                    "Achieved, dropped, or does it need a new date?"
                ),
                section_hint="goals",
                evidence=(
                    f'Goal "{_short(title)}" ({eid}) target_date={raw}, '
                    f"{days_overdue} days overdue"
                ),
                titles=[title],
                entity_ids=[eid] if eid else [],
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
            _add_finding(
                findings,
                check="gone_quiet",
                text=(
                    f'"{title}" ({eid}) has not changed in '
                    f"{age_days} days and has never been read back. Still "
                    "true, or has it had its day?"
                ),
                section_hint=r["file_type"],
                evidence=(
                    f'"{_short(title)}" ({eid}) unchanged/unkept for '
                    f"{age_days} days, read_count=0"
                ),
                titles=[title],
                entity_ids=[eid],
            )


def check_duplicates(
    user_id: str,
    persona: dict,
    findings: list[dict],
    *,
    enabled_sections: Optional[set[str]] = None,
) -> None:
    """Exact normalized-title duplicates within (file_type, list_key) plus optional pgvector near-duplicates."""
    allowed = (
        sorted(enabled_sections)
        if enabled_sections is not None
        else sorted(sections.SECTION_REGISTRY)
    )
    flagged_pairs: set[tuple[str, str, str]] = set()

    # (a) Exact normalized-title duplicate within the same (file_type, list_key) -- works FTS-only.
    for file_type in allowed:
        spec = sections.SECTION_REGISTRY.get(file_type)
        section_data = persona.get(file_type)
        if spec is None or not isinstance(section_data, dict):
            continue
        for list_key, _prefix in spec.id_lists:
            by_norm: dict[str, list[tuple[str, str]]] = {}
            for item in section_data.get(list_key) or []:
                if not isinstance(item, dict) or not item.get("id"):
                    continue
                raw_title = search_index.flatten_entity(item)[0]
                norm = _normalise_title(raw_title)
                if not norm:
                    continue
                by_norm.setdefault(norm, []).append((str(item["id"]), raw_title))
            for entries in by_norm.values():
                if len(entries) < 2:
                    continue
                entries.sort(key=lambda pair: pair[0])
                for i in range(len(entries)):
                    for j in range(i + 1, len(entries)):
                        a_id, a_title = entries[i]
                        b_id, b_title = entries[j]
                        pair_key = (file_type, min(a_id, b_id), max(a_id, b_id))
                        if pair_key in flagged_pairs:
                            continue
                        flagged_pairs.add(pair_key)
                        _add_finding(
                            findings,
                            check="duplicates",
                            text=(
                                f'"{a_title}" ({a_id}) and "{b_title}" '
                                f"({b_id}) look like the same thing. Merge them, or link "
                                "them if they are genuinely separate?"
                            ),
                            section_hint=file_type,
                            evidence=(
                                f"Exact title match in {file_type}.{list_key}: "
                                f'"{_short(a_title, 70)}" ({a_id}) & '
                                f'"{_short(b_title, 70)}" ({b_id})'
                            ),
                            titles=[a_title, b_title],
                            entity_ids=[a_id, b_id],
                            subkind="exact",
                        )

    # (b) pgvector semantic near-duplicates (skips pairs already flagged by exact title).
    if not db.VECTOR_AVAILABLE or not allowed:
        return
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select a.file_type, a.entity_id as a_id, a.title as a_title,"
            "       b.entity_id as b_id, b.title as b_title,"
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
            (user_id, allowed, DUPLICATE_DISTANCE_CUTOFF),
        ).fetchall()
    for r in rows:
        a_id, b_id = str(r["a_id"]), str(r["b_id"])
        pair_key = (r["file_type"], min(a_id, b_id), max(a_id, b_id))
        if pair_key in flagged_pairs:
            continue
        flagged_pairs.add(pair_key)
        a_title = str(r["a_title"] or a_id)
        b_title = str(r["b_title"] or b_id)
        dist = float(r["dist"])
        _add_finding(
            findings,
            check="duplicates",
            text=(
                f'"{a_title}" ({a_id}) and "{b_title}" '
                f"({b_id}) look like the same thing. Merge them, or link "
                "them if they are genuinely separate?"
            ),
            section_hint=r["file_type"],
            evidence=(
                f'Semantic near-duplicate (dist={dist:.3f}): '
                f'"{_short(a_title, 70)}" ({a_id}) & '
                f'"{_short(b_title, 70)}" ({b_id})'
            ),
            titles=[a_title, b_title],
            entity_ids=[a_id, b_id],
            subkind="semantic",
        )


def check_dangling_links(
    user_id: str,
    persona: dict,
    findings: list[dict],
    *,
    enabled_sections: Optional[set[str]] = None,
) -> None:
    """Stored `related` IDs whose target no longer exists in persona_search."""
    links: list[tuple[str, str, str, str]] = []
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
                        links.append((str(item["id"]), str(holder_title), str(target), file_type))
    if not links:
        return
    resolved = search_index.resolve_titles(user_id, [t for _h, _ht, t, _f in links])
    for holder_id, holder_title, target, file_type in links:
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
                                f"field ({len(val):,} chars). Trim or split it to keep context lean?"
                            ),
                            section_hint=file_type,
                            evidence=(
                                f'"{_short(entry_title, 70)}" ({eid}) field "{field_name}" '
                                f"is {len(val)} chars (limit {OVERLONG_FIELD_CHARS})"
                            ),
                            titles=[str(entry_title)],
                            entity_ids=[eid],
                            subkind="overlong_field",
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
        _persona, _enabled, findings = _collect_findings(uid)
        checks_summary = _summarize_checks(findings)
        over_cap = max(0, len(findings) - effective_cap)

        if dry_run:
            return {
                "run_id": None,
                "user_id": uid,
                "trigger": trigger,
                "mode": "deterministic",
                "found": len(findings),
                "filed": 0,
                "suppressed": 0,
                "over_cap": over_cap,
                "checks_summary": checks_summary,
                "findings": [
                    {
                        "check": f["check"],
                        "text": f["text"],
                        "section_hint": f["section_hint"],
                        "evidence": f["evidence"],
                    }
                    for f in findings[:effective_cap]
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
        suppressed = 0
        for finding in findings[:effective_cap]:
            rationale = (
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
                suppressed += 1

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
                    len(findings),
                    filed,
                    suppressed,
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
            "examined": len(findings),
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
            "found": len(findings),
            "filed": filed,
            "suppressed": suppressed,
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


def _compute_digest_with_findings(user_id: str) -> tuple[dict, list[dict]]:
    import server

    uid = str(user_id)
    persona, enabled, findings = _collect_findings(uid)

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
