"""Persistence for proposals the user has not resolved yet.

A proposal is a claim an agent made about the user, not persona data. It lives
here until the user approves, rejects, or promotes it, and this module is the
only thing that touches the table. No MCP or HTTP concerns belong in here.
"""
import hashlib
import json
import logging
import re

import db

logger = logging.getLogger(__name__)

# Notes are bounded by a rolling window rather than a hard cap. A hard cap
# would block capture to punish the user's inaction -- silently, so nobody
# would notice for weeks. Losing an observation is worse than having fifty.
NOTE_WINDOW = 50
# ...but a runaway client must not grow the table without bound, so unseen
# rows are protected only up to here.
NOTE_BACKSTOP = 100

_TOMBSTONED = ("pending", "quarantined", "rejected", "promoted")

VALID_ORIGINS = frozenset({"user_stated", "imported", "agent_proposed", "curator"})
VALID_TRUST_LEVELS = frozenset({"trusted", "untrusted", "quarantined"})

_COLUMNS = (
    "id, kind, action, entity, data, note, section_hint, rationale, evidence,"
    " confidence, proposed_by, fingerprint, status, seen_count, seen_at,"
    " created_at, resolved_at, promoted_to,"
    " origin, trust_level, integrity_flags, batch_id"
)


def _row_dict(row: dict) -> dict:
    out = dict(row)
    out["id"] = str(out["id"])
    if out.get("batch_id") is not None:
        out["batch_id"] = str(out["batch_id"])
    if out.get("integrity_flags") is None:
        out["integrity_flags"] = []
    return out


def _normalise(value: str) -> str:
    """Lowercase, strip punctuation, collapse whitespace. Two phrasings of the
    same claim must hash alike or the tombstone leaks."""
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", "", (value or "").lower())).strip()


def fingerprint(kind: str, entity: str | None, identifier: str | None,
                note: str | None) -> str:
    if kind == "note":
        basis = f"note|{_normalise(note)}"
    else:
        basis = f"entity|{_normalise(entity)}|{_normalise(identifier)}"
    return hashlib.sha256(basis.encode()).hexdigest()


def create(kind, *, client, rationale, evidence=None, confidence=None,
           action=None, entity=None, identifier=None, data=None, note=None,
           section_hint=None, origin="agent_proposed", trust_level="untrusted",
           integrity_flags=None, status="pending", batch_id=None) -> dict:
    """Store a proposal, or report why it was not stored."""
    if origin not in VALID_ORIGINS:
        raise ValueError(f"invalid proposal origin: {origin!r}")
    if status not in ("pending", "quarantined"):
        raise ValueError(f"invalid initial proposal status: {status!r}")
    if status == "quarantined":
        trust_level = "quarantined"
    if trust_level not in VALID_TRUST_LEVELS:
        raise ValueError(f"invalid proposal trust_level: {trust_level!r}")

    user_id = db.current_user_id.get()
    fp = fingerprint(kind, entity, identifier, note)
    flags_payload = list(integrity_flags or [])

    with db.get_pool().connection() as conn:
        existing = conn.execute(
            "select id, status from persona_proposals"
            " where user_id = %s and fingerprint = %s and status = any(%s)",
            (user_id, fp, list(_TOMBSTONED)),
        ).fetchone()

        if existing and existing["status"] == "pending":
            # Three agents noticing the same thing is signal, not clutter.
            conn.execute(
                "update persona_proposals set seen_count = seen_count + 1"
                " where id = %s", (existing["id"],),
            )
            return {"result": "duplicate_pending", "id": str(existing["id"])}
        if existing and existing["status"] == "quarantined":
            conn.execute(
                "update persona_proposals set seen_count = seen_count + 1"
                " where id = %s", (existing["id"],),
            )
            return {"result": "duplicate_quarantined", "id": str(existing["id"])}
        if existing:
            return {"result": "previously_rejected", "id": None}

        row = conn.execute(
            "insert into persona_proposals"
            " (user_id, kind, action, entity, data, note, section_hint,"
            "  rationale, evidence, confidence, proposed_by, fingerprint,"
            "  status, origin, trust_level, integrity_flags, batch_id)"
            " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,"
            "         %s, %s, %s, %s, %s)"
            " returning id",
            (user_id, kind, action, entity,
             json.dumps(data) if data is not None else None,
             note, section_hint, rationale, evidence, confidence, client, fp,
             status, origin, trust_level, json.dumps(flags_payload), batch_id),
        ).fetchone()

    if kind == "note" and status == "pending" and batch_id is None:
        _evict(user_id)
    return {
        "result": "quarantined" if status == "quarantined" else "stored",
        "id": str(row["id"]),
    }


def _evict(user_id: str) -> None:
    """Trim unbatched pending notes back to the window. Seen rows go first;
    unseen rows are only touched past the backstop. Imported batches with a
    `batch_id` are exempt (bounded by `MAX_IMPORT_ITEMS` at import time)."""
    with db.get_pool().connection() as conn:
        total = conn.execute(
            "select count(*) as n from persona_proposals"
            " where user_id = %s and kind = 'note' and status = 'pending'"
            "   and batch_id is null",
            (user_id,),
        ).fetchone()["n"]
        if total <= NOTE_WINDOW:
            return
        seen_only = total <= NOTE_BACKSTOP
        victims = conn.execute(
            "select id from persona_proposals"
            " where user_id = %s and kind = 'note' and status = 'pending'"
            "   and batch_id is null"
            + (" and seen_at is not null" if seen_only else "") +
            " order by (seen_at is null), seen_count asc, created_at asc"
            " limit %s",
            (user_id, total - NOTE_WINDOW),
        ).fetchall()
        for v in victims:
            row = conn.execute(
                "update persona_proposals set status = 'evicted', resolved_at = now()"
                " where id = %s"
                " returning seen_count, extract(epoch from now() - created_at) as age_s",
                (v["id"],),
            ).fetchone()
            # Nobody knows the real note rate yet. A month of these lines
            # answers whether NOTE_WINDOW is set anywhere near right.
            logger.info(
                "proposal evicted: id=%s seen_count=%s age_seconds=%.0f",
                v["id"], row["seen_count"], row["age_s"],
            )


def for_entity(entity_id: str) -> list[dict]:
    """Resolved proposals that produced one entity, newest first.

    The reverse of the write path: given a line in the persona, which agent
    proposed it, when, on what reasoning, and quoting what the user said. Only
    finds rows resolved after `promoted_to` began holding the entity id -- older
    rows recorded the entity TYPE and cannot be attributed to one entry.
    """
    if not entity_id:
        return []
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            f"select {_COLUMNS} from persona_proposals"
            " where user_id = %s and promoted_to = %s"
            " order by resolved_at desc nulls last, created_at desc",
            (db.current_user_id.get(), entity_id),
        ).fetchall()
    return [_row_dict(r) for r in rows]


def list_pending(kind: str, mark_seen: bool = True, batch_id: str | None = None) -> list[dict]:
    """Pending proposals of one kind, newest first.

    Marks them seen by default, which is what protects a row from eviction.
    Pass mark_seen=False to look without touching -- a pending-count badge
    must not quietly make its rows evictable just by rendering.
    """
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        if batch_id is not None:
            rows = conn.execute(
                f"select {_COLUMNS} from persona_proposals"
                " where user_id = %s and kind = %s and status = 'pending'"
                "   and batch_id = %s"
                " order by created_at desc",
                (user_id, kind, batch_id),
            ).fetchall()
            if rows and mark_seen:
                conn.execute(
                    "update persona_proposals set seen_at = now()"
                    " where user_id = %s and kind = %s and status = 'pending'"
                    "   and batch_id = %s and seen_at is null",
                    (user_id, kind, batch_id),
                )
        else:
            rows = conn.execute(
                f"select {_COLUMNS} from persona_proposals"
                " where user_id = %s and kind = %s and status = 'pending'"
                " order by created_at desc",
                (user_id, kind),
            ).fetchall()
            if rows and mark_seen:
                conn.execute(
                    "update persona_proposals set seen_at = now()"
                    " where user_id = %s and kind = %s and status = 'pending'"
                    "   and seen_at is null",
                    (user_id, kind),
                )
    return [_row_dict(r) for r in rows]


def list_quarantined(
    kind: str | None = None, batch_id: str | None = None
) -> list[dict]:
    """Quarantined proposals for explicit Review UI access, newest first.

    Never called from MCP or agent read paths; never touches `seen_at`.
    """
    user_id = db.current_user_id.get()
    clauses = ["user_id = %s", "status = 'quarantined'"]
    params: list = [user_id]
    if kind is not None:
        clauses.append("kind = %s")
        params.append(kind)
    if batch_id is not None:
        clauses.append("batch_id = %s")
        params.append(batch_id)
    where = " and ".join(clauses)
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            f"select {_COLUMNS} from persona_proposals"
            f" where {where}"
            " order by created_at desc",
            params,
        ).fetchall()
    return [_row_dict(r) for r in rows]


def pending_counts() -> dict:
    """How many proposals are waiting, per kind, plus quarantined count.

    Deliberately not list_pending(mark_seen=False) + len(): the sidebar dot
    polls this from every tab, and there is no reason to ship whole rows across
    the wire to render a dot. `total` stays the pending review count;
    `quarantined` drives a distinct Review badge.
    """
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select status, kind, count(*) as n from persona_proposals"
            " where user_id = %s and status in ('pending', 'quarantined')"
            " group by status, kind",
            (db.current_user_id.get(),),
        ).fetchall()
    counts = {"entity": 0, "note": 0, "quarantined": 0}
    for r in rows:
        if r["status"] == "quarantined":
            counts["quarantined"] += r["n"]
        else:
            counts[r["kind"]] = r["n"]
    counts["total"] = counts["entity"] + counts["note"]
    return counts


def list_batches() -> list[dict]:
    """Open proposal batches (with at least one pending or quarantined row), newest first."""
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select batch_id,"
            "       min(origin) as origin,"
            "       min(proposed_by) as proposed_by,"
            "       min(created_at) as created_at,"
            "       count(*) filter (where status = 'pending' and kind = 'entity') as pending_entity,"
            "       count(*) filter (where status = 'pending' and kind = 'note') as pending_note,"
            "       count(*) filter (where status = 'quarantined') as quarantined"
            "  from persona_proposals"
            " where user_id = %s"
            "   and batch_id is not null"
            "   and status in ('pending', 'quarantined')"
            " group by batch_id"
            " order by min(created_at) desc",
            (user_id,),
        ).fetchall()
    return [
        {
            "batch_id": str(r["batch_id"]),
            "origin": r["origin"],
            "proposed_by": r["proposed_by"],
            "created_at": r["created_at"].isoformat() if r["created_at"] else None,
            "pending_entity": int(r["pending_entity"] or 0),
            "pending_note": int(r["pending_note"] or 0),
            "quarantined": int(r["quarantined"] or 0),
        }
        for r in rows
    ]


def list_batch_proposals(batch_id: str) -> list[dict]:
    """All open (pending or quarantined) proposals belonging to one batch, oldest first."""
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            f"select {_COLUMNS} from persona_proposals"
            " where user_id = %s and batch_id = %s"
            "   and status in ('pending', 'quarantined')"
            " order by created_at asc",
            (user_id, batch_id),
        ).fetchall()
    return [_row_dict(r) for r in rows]


def get(proposal_id: str) -> dict | None:
    with db.get_pool().connection() as conn:
        row = conn.execute(
            f"select {_COLUMNS} from persona_proposals where user_id = %s and id = %s",
            (db.current_user_id.get(), proposal_id),
        ).fetchone()
    return _row_dict(row) if row else None


def resolve(
    proposal_id: str,
    status: str,
    promoted_to: str | None = None,
    *,
    allowed_statuses: tuple[str, ...] = ("pending",),
) -> bool:
    with db.get_pool().connection() as conn:
        row = conn.execute(
            "update persona_proposals"
            " set status = %s, resolved_at = now(), promoted_to = %s"
            " where user_id = %s and id = %s and status = any(%s)"
            " returning id",
            (
                status,
                promoted_to,
                db.current_user_id.get(),
                proposal_id,
                list(allowed_statuses),
            ),
        ).fetchone()
    return row is not None
