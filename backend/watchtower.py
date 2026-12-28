"""What is connected to an account, and what it has done: GET /api/watchtower.

The one place the app answers "is an assistant connected". Onboarding's live
status, the Getting started card and Review's empty state all read this, so
they cannot disagree, which they did while each worked it out in the browser.

Connected means a call was seen. A grant exists from the moment it is approved,
before its client calls, and the web app's own requests look like any other
signed-in traffic, so neither is evidence. mcp_activity is: only MCP requests
reach it. Its rows outlive a revoked token, which is why a connection also needs
a grant or a token that still exists.
"""
from datetime import datetime, timedelta, timezone

import db
import mcp_activity
import proposals_store

PROPOSE = frozenset({"persona:propose", "persona:write"})  # write implies propose (scopes.py)
READ_TOOLS = frozenset({"get_context", "search_context", "get_entity", "get_raw", "prime"})
_ACTIVE_WINDOW = timedelta(hours=24)
_STATUS_RANK = {"active": 0, "idle": 1, "expired": 2, "unused": 3}


def _bare(label):
    """'claude-code 2.0.14' -> 'claude-code': a client's own name without its version."""
    head, _, tail = (label or "").rpartition(" ")
    return head if head and tail[:1].isdigit() else (label or None)


def after(rows, since):
    """The rows with a call later than `since`, which is a last_seen this
    endpoint returned before: the server's own clock, so no skew. None is all."""
    return rows if not since else [r for r in rows if r["last_seen"] > since]


def summary(rows):
    calls = [r for r in rows if r["method"] == "tools/call"]
    tokens_returned = sum(int(r.get("tokens_returned_total") or 0) for r in rows)
    tokens_baseline = sum(int(r.get("tokens_baseline_total") or 0) for r in rows)
    saved_pct = (
        round(max(0.0, min(100.0, (1.0 - tokens_returned / tokens_baseline) * 100.0)), 1)
        if tokens_baseline > 0
        else 0.0
    )
    return {
        "called": bool(rows),
        "read": any(r["tool"] in READ_TOOLS for r in calls),
        "suggested": any(r["tool"] == "propose_update" for r in calls),
        "last_seen": max((r["last_seen"] for r in rows), default=None),
        "tokens_returned": tokens_returned,
        "tokens_baseline": tokens_baseline,
        "saved_pct": saved_pct,
    }


def connection(grants, tokens, rows):
    """`grants` and `tokens` newest first, as report() passes them."""
    total = len(grants) + len(tokens)
    if not total:
        return {"state": "none", "name": None, "kind": None, "can_propose": False, "total": 0}
    newest = max(rows, key=lambda r: r["last_seen"], default=None)
    name = ((grants[0]["name"] if grants else None)
            or (tokens[0]["label"] if tokens else None)
            or _bare(newest["client"] if newest else None))
    return {
        "state": "connected" if rows else "waiting",
        "name": name,
        "kind": "grant" if grants else "token",
        "can_propose": any(PROPOSE & set(c.get("scopes") or []) for c in [*grants, *tokens]),
        "total": total,
    }


def _parse_dt(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return None
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            return None
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    return None


def _iso(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    return str(value)


def clients(grants, tokens, grant_status=None, now=None):
    """Authoritative list of non-revoked connected credentials (OAuth grants + bearer tokens).

    Classifies and orders rows identically to AssistantsPanel.jsx:
    active -> idle -> expired -> unused, then newest last_used_at / created_at descending.
    """
    now_dt = _parse_dt(now) or datetime.now(timezone.utc)
    status_map = grant_status if isinstance(grant_status, dict) else {}
    entries = []

    for grant in grants or []:
        gid = grant.get("id")
        raw_client_id = grant.get("client_id") or grant.get("clientId")
        client_id = raw_client_id or gid
        gs = None
        if client_id is not None and str(client_id) in status_map:
            gs = status_map[str(client_id)]
        elif gid is not None and str(gid) in status_map:
            gs = status_map[str(gid)]

        has_active = bool(gs and gs.get("has_active_token"))
        last_used_raw = gs.get("last_token_at") if gs else None
        last_used_dt = _parse_dt(last_used_raw)
        recent = last_used_dt is not None and (now_dt - last_used_dt) <= _ACTIVE_WINDOW
        if has_active or recent:
            status = "active"
        elif last_used_dt is not None:
            status = "idle"
        else:
            status = "unused"

        created_raw = grant.get("created_at")
        created_dt = _parse_dt(created_raw)
        sort_dt = last_used_dt or created_dt
        sort_ts = sort_dt.timestamp() if sort_dt is not None else 0.0
        name = grant.get("name") or raw_client_id or "Connected assistant"

        entries.append(
            (
                {
                    "id": str(gid) if gid is not None else (str(client_id) if client_id is not None else None),
                    "client_id": str(client_id) if client_id is not None else None,
                    "name": str(name),
                    "kind": "oauth",
                    "status": status,
                    "scopes": list(grant.get("scopes") or []),
                    "last_used_at": _iso(last_used_raw),
                    "created_at": _iso(created_raw),
                },
                sort_ts,
            )
        )

    for tok in tokens or []:
        tid = tok.get("id")
        expires_dt = _parse_dt(tok.get("expires_at"))
        expired = expires_dt is not None and expires_dt <= now_dt
        last_used_raw = tok.get("last_used_at")
        last_used_dt = _parse_dt(last_used_raw)
        recent = last_used_dt is not None and (now_dt - last_used_dt) <= _ACTIVE_WINDOW
        if expired:
            status = "expired"
        elif recent:
            status = "active"
        elif last_used_dt is not None:
            status = "idle"
        else:
            status = "unused"

        created_raw = tok.get("created_at")
        created_dt = _parse_dt(created_raw)
        sort_dt = last_used_dt or created_dt
        sort_ts = sort_dt.timestamp() if sort_dt is not None else 0.0
        name = tok.get("label") or "Unnamed token"

        entries.append(
            (
                {
                    "id": str(tid) if tid is not None else None,
                    "client_id": str(tid) if tid is not None else None,
                    "name": str(name),
                    "kind": "token",
                    "status": status,
                    "scopes": list(tok.get("scopes") or []),
                    "last_used_at": _iso(last_used_raw),
                    "created_at": _iso(created_raw),
                },
                sort_ts,
            )
        )

    entries.sort(key=lambda item: (_STATUS_RANK.get(item[0]["status"], 9), -item[1]))
    return [item[0] for item in entries]


def report(user_id, since=None):
    """`since` narrows `assistant` to calls after it. Onboarding passes the last
    call it had seen when you chose an assistant, so "connected" and "reading"
    mean the one being connected now, not one that called last week."""
    rows = mcp_activity.usage(user_id)
    tokens = sorted(db.list_tokens(user_id), key=lambda t: t["created_at"], reverse=True)
    grants = db.list_grants(user_id)
    grant_status = db.list_grant_status(user_id)
    return {
        "activity": rows,
        "connection": connection(grants, tokens, rows),
        "grant_status": grant_status,
        "clients": clients(grants, tokens, grant_status),
        "assistant": summary(after(rows, since)),
        "pending": proposals_store.pending_counts(),
    }
