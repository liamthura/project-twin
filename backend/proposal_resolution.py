"""Shared proposal approval and rejection logic for REST and MCP.

Both main.py (`POST /api/proposals/{id}/approve`, `/reject`) and server.py
(`review_proposals`) resolve proposals through these helpers so provenance,
validation, and tombstone semantics cannot drift apart.
"""

from typing import Optional

import db
import integrity_guard
import proposals_store


def written_entity_id() -> Optional[str]:
    """The entity id the write that just ran added or changed, or None.

    Read from db.last_write, which persona_store.save() fills by diffing the
    section before and after -- so this works for every entity in every section
    without the write path having to return anything new.

    Only ever one id: an approve or a promote performs a single add or update.
    An update adds nothing and changes one entry, and without it an approved
    change had no "why" to show. Anything else means the diff saw something
    this cannot attribute, and None is the honest answer.
    """
    diff = db.last_write.get() or {}
    added = diff.get("added") or []
    if added:
        return added[0] if len(added) == 1 else None
    changed = list(diff.get("changed") or {})
    return changed[0] if len(changed) == 1 else None


def as_review(proposal: dict, write, *args):
    """Run a write as Review's, so the entry records the suggestion and the
    assistant behind it rather than "you, in the editor"."""
    token = db.current_proposal.set({
        "id": proposal["id"],
        "by": proposal["proposed_by"],
        "origin": proposal.get("origin") or "agent_proposed",
        "batch_id": proposal.get("batch_id"),
    })
    try:
        return write(*args)
    finally:
        db.current_proposal.reset(token)


def approve_entity_proposal(
    proposal: dict,
    override_data: dict | None = None,
    *,
    acknowledge_flags: bool = False,
    allow_quarantine_release: bool = False,
    audit_source: str = "review_ui",
) -> dict:
    """Apply an entity proposal via execute_modify and mark it approved.

    Re-scans the final payload (including any `override_data`) through
    Memory Integrity Guard before writing:
    - Any secret flag raises `SecretDetectedError` even if `acknowledge_flags=True`.
    - Quarantined or newly flagged proposals require `allow_quarantine_release=True`
      and `acknowledge_flags=True`, raising `QuarantineRequiresSessionError` or
      `QuarantineRequiresAckError` otherwise.
    - Raises `ValueError` if the proposal is not an entity proposal or if
      `execute_modify` rejects the write, leaving the proposal unchanged.
    """
    if proposal.get("kind") != "entity":
        raise ValueError("notes are promoted, not approved")

    data = (override_data if override_data else proposal.get("data")) or {}
    was_quarantined = proposal.get("status") == "quarantined"
    origin = proposal.get("origin") or "agent_proposed"

    scan = integrity_guard.scan_payload(
        data=data,
        entity=proposal.get("entity"),
        origin=origin,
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

    import server

    result = as_review(
        proposal,
        server.execute_modify,
        proposal["action"],
        proposal["entity"],
        data,
    )
    if result.startswith("❌"):
        raise ValueError(result)

    # The id, not the type. This is the only link back from a line in the
    # persona to the quote that justified it.
    allowed = ("pending", "quarantined") if was_quarantined else ("pending",)
    proposals_store.resolve(
        proposal["id"],
        "approved",
        promoted_to=written_entity_id(),
        allowed_statuses=allowed,
    )
    if was_quarantined:
        integrity_guard.record_audit_event(
            "proposal_released",
            audit_source,
            target_id=str(proposal["id"]),
            flags=proposal.get("integrity_flags") or scan.flags_as_dicts(),
            actor="user",
        )
    return {
        "status": "approved",
        "result": result,
        # Which section moved, so callers can link straight to it.
        "section": server._section_for_entity(proposal["entity"]),
    }


def reject_proposal(
    proposal_id: str,
    *,
    allow_quarantined: bool = False,
    audit_source: str = "review_ui",
) -> bool:
    """Reject a proposal (entity or note), tombstoning its fingerprint.

    By default only rejects `status='pending'` proposals so MCP callers cannot
    touch quarantined rows. Web Review passes `allow_quarantined=True` and logs
    `proposal_rejected` when a quarantined proposal is declined.
    """
    try:
        existing = proposals_store.get(proposal_id)
    except Exception:
        return False
    if existing is None:
        return False

    was_quarantined = existing.get("status") == "quarantined"
    if was_quarantined and not allow_quarantined:
        return False

    allowed = ("pending", "quarantined") if allow_quarantined else ("pending",)
    try:
        ok = proposals_store.resolve(
            proposal_id, "rejected", allowed_statuses=allowed
        )
    except Exception:
        return False

    if ok and was_quarantined:
        integrity_guard.record_audit_event(
            "proposal_rejected",
            audit_source,
            target_id=str(existing["id"]),
            flags=existing.get("integrity_flags") or [],
            actor="user",
        )
    return ok
