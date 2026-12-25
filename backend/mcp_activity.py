"""Per-client MCP traffic counters. See migration 0008_mcp_activity for why.

Two rules govern everything here:

  Never break a call. Every write is wrapped, because a counter that can 500 a
  tool call is worse than no counter at all. A failure here is logged at debug
  and discarded.

  Never store content. Method names, tool names and the client's own label --
  nothing from arguments, and no persona data. This table is safe to read over
  someone's shoulder, which is what makes it safe to expose on /api/watchtower.
"""
import logging

import db

logger = logging.getLogger(__name__)

UNKNOWN_CLIENT = "unknown"


def client_label(context) -> str:
    """The client's self-reported "<name> <version>", or "unknown".

    Two sources, in this order, because one of them is empty at the one moment
    that matters most:

      the request itself -- on `initialize` the session has not stored
        client_params yet, since this request is what establishes them. Reading
        the message directly is what stops every connection being logged as
        "unknown", which is the row most worth being able to name: it is the
        one that says a client connected at all. Both shapes are checked
        because the middleware sees `initialize` as a whole InitializeRequest
        (clientInfo under `.params`) and a tool call as the bare params object.

      the session -- every request after that. Taken from the SDK's own stored
        params rather than tracked in a dict here, which would be a second copy
        that a restart or a second worker would silently disagree with.
    """
    message = getattr(context, "message", None)
    info = getattr(message, "client_info", None)
    if info is None:
        info = getattr(message, "clientInfo", None)
    if info is None:
        params = getattr(message, "params", None)
        info = getattr(params, "client_info", None)
        if info is None:
            info = getattr(params, "clientInfo", None)
    if info is None:
        try:
            client_params = context.fastmcp_context.session.client_params
            info = getattr(client_params, "client_info", None)
            if info is None:
                info = getattr(client_params, "clientInfo", None)
        except Exception:
            return UNKNOWN_CLIENT
    name = (getattr(info, "name", "") or "").strip()
    if not name:
        return UNKNOWN_CLIENT
    version = (getattr(info, "version", "") or "").strip()
    return f"{name} {version}".strip()


def record(client: str, method: str, tool: str = "") -> None:
    """Add one to (user, client, method, tool). Silent on any failure."""
    try:
        user_id = db.current_user_id.get()
    except LookupError:
        # No credential resolved yet -- nothing to attribute this to.
        return
    try:
        with db.get_pool().connection() as conn:
            conn.execute(
                """
                insert into mcp_activity
                    (user_id, client, method, tool, calls, first_seen, last_seen)
                values (%s, %s, %s, %s, 1, now(), now())
                on conflict (user_id, client, method, tool) do update
                  set calls = mcp_activity.calls + 1, last_seen = now()
                """,
                (user_id, client, method, tool),
            )
    except Exception as exc:  # pragma: no cover - defensive
        logger.debug("mcp_activity write failed: %s", exc)


def record_tokens(
    client: str,
    method: str,
    tool: str,
    tokens_returned: int,
    tokens_baseline: int,
) -> None:
    """Increment aggregate token counters for (user, client, method, tool).

    Does not increment `calls` (already counted by `record` on request entry).
    Silent on any failure and never stores persona content.
    """
    try:
        user_id = db.current_user_id.get()
    except LookupError:
        return
    returned = max(0, int(tokens_returned))
    baseline = max(0, int(tokens_baseline))
    try:
        with db.get_pool().connection() as conn:
            conn.execute(
                """
                insert into mcp_activity
                    (user_id, client, method, tool, calls,
                     tokens_returned_total, tokens_baseline_total,
                     first_seen, last_seen)
                values (%s, %s, %s, %s, 0, %s, %s, now(), now())
                on conflict (user_id, client, method, tool) do update
                  set tokens_returned_total =
                          mcp_activity.tokens_returned_total + excluded.tokens_returned_total,
                      tokens_baseline_total =
                          mcp_activity.tokens_baseline_total + excluded.tokens_baseline_total,
                      last_seen = now()
                """,
                (user_id, client, method, tool, returned, baseline),
            )
    except Exception as exc:  # pragma: no cover - defensive
        logger.debug("mcp_activity token write failed: %s", exc)


def token_totals(user_id) -> dict:
    """Aggregate returned/baseline token counters for one user."""
    with db.get_pool().connection() as conn:
        row = conn.execute(
            "select coalesce(sum(tokens_returned_total), 0) as returned,"
            "       coalesce(sum(tokens_baseline_total), 0) as baseline"
            "  from mcp_activity"
            " where user_id = %s",
            (user_id,),
        ).fetchone()
    returned = int(row["returned"]) if row else 0
    baseline = int(row["baseline"]) if row else 0
    saved_pct = (
        round(max(0.0, min(100.0, (1.0 - returned / baseline) * 100.0)), 1)
        if baseline > 0
        else 0.0
    )
    return {
        "tokens_returned_total": returned,
        "tokens_baseline_total": baseline,
        "saved_pct": saved_pct,
    }


def usage(user_id) -> list[dict]:
    """Every row for one user, busiest first. Powers GET /api/watchtower."""
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select client, method, tool, calls, first_seen, last_seen,"
            "       tokens_returned_total, tokens_baseline_total"
            " from mcp_activity where user_id = %s"
            " order by calls desc, client, method, tool",
            (user_id,),
        ).fetchall()
    return [
        {
            "client": r["client"],
            "method": r["method"],
            "tool": r["tool"] or None,
            "calls": r["calls"],
            "first_seen": r["first_seen"].isoformat(),
            "last_seen": r["last_seen"].isoformat(),
            "tokens_returned_total": int(r["tokens_returned_total"] or 0),
            "tokens_baseline_total": int(r["tokens_baseline_total"] or 0),
        }
        for r in rows
    ]


def register(mcp) -> None:
    """Attach the counter to a FastMCP server."""
    from fastmcp.server.middleware import Middleware

    class ActivityMiddleware(Middleware):
        async def on_request(self, context, call_next):
            # Recorded BEFORE dispatch, deliberately. The question this answers
            # is "did the client ask", and a tools/list that the server then
            # failed to serve is still a client that asked.
            #
            # Continuation rounds of an MRTR interaction (input_responses or
            # request_state present) belong to the same logical tool call and
            # are skipped so Watchtower counts one invocation per call.
            client = client_label(context)
            fc = getattr(context, "fastmcp_context", None)
            is_continuation = fc is not None and (
                getattr(fc, "input_responses", None) is not None
                or getattr(fc, "request_state", None) is not None
            )
            if not is_continuation:
                record(
                    client,
                    getattr(context, "method", "") or "",
                    getattr(getattr(context, "message", None), "name", "") or "",
                )
            # Published for persona_history's written_by. Set here because this
            # is already the one place that works the label out, and every MCP
            # request passes through it.
            db.current_client.set(client)
            return await call_next(context)

    mcp.add_middleware(ActivityMiddleware())
