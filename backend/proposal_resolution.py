"""Shared proposal approval and rejection logic for REST and MCP.

Both main.py (`POST /api/proposals/{id}/approve`, `/reject`) and server.py
(`review_proposals`) resolve proposals through these helpers so provenance,
validation, and tombstone semantics cannot drift apart.
"""

from typing import Optional

import db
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
    token = db.current_proposal.set({"id": proposal["id"], "by": proposal["proposed_by"]})
    try:
        return write(*args)
    finally:
        db.current_proposal.reset(token)


def approve_entity_proposal(proposal: dict, override_data: dict | None = None) -> dict:
    """Apply an entity proposal via execute_modify and mark it approved.

    Raises ValueError if the proposal is not an entity proposal or if
    execute_modify rejects the write (e.g. missing required fields or disabled
    section), leaving the proposal pending.
    """
    if proposal.get("kind") != "entity":
        raise ValueError("notes are promoted, not approved")

    import server

    data = (override_data if override_data else proposal.get("data")) or {}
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
    proposals_store.resolve(
        proposal["id"], "approved", promoted_to=written_entity_id()
    )
    return {
        "status": "approved",
        "result": result,
        # Which section moved, so callers can link straight to it.
        "section": server._section_for_entity(proposal["entity"]),
    }


def reject_proposal(proposal_id: str) -> bool:
    """Reject a pending proposal (entity or note), tombstoning its fingerprint.

    Returns True if a pending proposal for the current user was marked rejected,
    or False if it was missing, malformed, or already resolved.
    """
    try:
        return proposals_store.resolve(proposal_id, "rejected")
    except Exception:
        return False
