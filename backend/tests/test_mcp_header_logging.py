"""Tests for MYGIST-14: Datadog Mcp-Method / Mcp-Name header logging on /mcp."""

import contextlib
import json
import logging
import sys
from types import SimpleNamespace

import anyio
import httpx2
import pytest
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from starlette.requests import Request
from starlette.responses import PlainTextResponse

import db
import main
import persona_store
import server


class _FakeSpan:
    def __init__(self):
        self.tags: dict[str, str] = {}

    def set_tag(self, key: str, value: str) -> None:
        self.tags[key] = value


class _FakeTracer:
    def __init__(self, root_span=None, active_span=None):
        self._root = root_span
        self._active = active_span

    def current_root_span(self):
        return self._root

    def current_span(self):
        return self._active


@contextlib.asynccontextmanager
async def _run_lifespan(app):
    startup_complete = anyio.Event()
    shutdown_requested = anyio.Event()
    shutdown_complete = anyio.Event()
    calls = {"n": 0}

    async def receive():
        calls["n"] += 1
        if calls["n"] == 1:
            return {"type": "lifespan.startup"}
        await shutdown_requested.wait()
        return {"type": "lifespan.shutdown"}

    async def send(message):
        if message["type"] == "lifespan.startup.complete":
            startup_complete.set()
        elif message["type"] in ("lifespan.shutdown.complete", "lifespan.shutdown.failed"):
            shutdown_complete.set()

    async with anyio.create_task_group() as tg:
        tg.start_soon(app, {"type": "lifespan"}, receive, send)
        await startup_complete.wait()
        try:
            yield
        finally:
            shutdown_requested.set()
            await shutdown_complete.wait()


def _make_transport(app, token: str):
    asgi = httpx2.ASGITransport(app=app)

    def http_client_factory(**kwargs):
        kwargs.pop("timeout", None)
        return httpx2.AsyncClient(
            transport=asgi, base_url="http://testserver", **kwargs
        )

    return StreamableHttpTransport(
        url="http://testserver/mcp",
        headers={"Authorization": f"Bearer {token}"},
        httpx_client_factory=http_client_factory,
    )


def _make_request(path: str, method: str = "POST", headers=None, body: bytes = b"") -> Request:
    raw_headers = [
        (k.lower().encode("latin-1"), v.encode("latin-1"))
        for k, v in (headers or [])
    ]
    scope = {
        "type": "http",
        "method": method,
        "path": path,
        "headers": raw_headers,
        "query_string": b"",
    }

    async def receive():
        return {"type": "http.request", "body": body, "more_body": False}

    return Request(scope, receive)


# ---------------------------------------------------------------------------
# Unit tests (no database needed)
# ---------------------------------------------------------------------------


@pytest.mark.nodb
def test_sanitize_mcp_header_handles_missing_control_chars_and_bounds():
    assert main._sanitize_mcp_header(None, 64) is None
    assert main._sanitize_mcp_header("", 64) is None
    assert main._sanitize_mcp_header("   \r\n\t  ", 64) is None

    assert main._sanitize_mcp_header("tools/call", 64) == "tools/call"
    assert main._sanitize_mcp_header("  get_context  ", 128) == "get_context"
    assert (
        main._sanitize_mcp_header("mygist://section/projects", 128)
        == "mygist://section/projects"
    )

    # Control characters (log-injection attempt) and non-ASCII stripped.
    cleaned = main._sanitize_mcp_header("tools/call\r\nINFO forged=1\x1b[31m", 64)
    assert cleaned == "tools/callINFO forged=1[31m"
    assert "\r" not in cleaned and "\n" not in cleaned and "\x1b" not in cleaned

    # Query strings / fragments stripped from URI-shaped values.
    assert (
        main._sanitize_mcp_header("mygist://entity/ent_1?token=secret#frag", 128)
        == "mygist://entity/ent_1"
    )
    assert main._sanitize_mcp_header("?only=query", 128) is None

    # URL userinfo redacted.
    assert (
        main._sanitize_mcp_header("https://alice:hunter2@example.com/item", 128)
        == "https://[redacted]@example.com/item"
    )

    # Length bounding.
    assert len(main._sanitize_mcp_header("m" * 200, main._MCP_METHOD_MAX_LEN)) == 64
    assert len(main._sanitize_mcp_header("n" * 300, main._MCP_NAME_MAX_LEN)) == 128


@pytest.mark.nodb
@pytest.mark.parametrize(
    "secret_value",
    [
        "mg_abcdefghijklmnopqrstuvwxyz012345",
        "sk-ant-api03-1234567890abcdefghij",
        "ghp_1234567890abcdefghijklmnop",
        "Bearer abcdefgh12345678",
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.sig12345678",
    ],
)
def test_sanitize_mcp_header_redacts_secret_like_values(secret_value):
    assert main._sanitize_mcp_header(secret_value, 128) == "[redacted]"


@pytest.mark.nodb
def test_tag_mcp_span_noop_when_ddtrace_absent(monkeypatch):
    monkeypatch.delitem(sys.modules, "ddtrace", raising=False)
    main._tag_mcp_span({"mcp.method": "tools/call", "mcp.name": "get_context"})
    assert "ddtrace" not in sys.modules


@pytest.mark.nodb
def test_tag_mcp_span_sets_tags_on_root_or_current_span(monkeypatch):
    root = _FakeSpan()
    monkeypatch.setitem(sys.modules, "ddtrace", SimpleNamespace(tracer=_FakeTracer(root_span=root)))
    main._tag_mcp_span({"mcp.method": "tools/call", "mcp.name": "get_context"})
    assert root.tags == {"mcp.method": "tools/call", "mcp.name": "get_context"}

    active = _FakeSpan()
    monkeypatch.setitem(
        sys.modules,
        "ddtrace",
        SimpleNamespace(tracer=_FakeTracer(root_span=None, active_span=active)),
    )
    main._tag_mcp_span({"mcp.method": "tools/list"})
    assert active.tags == {"mcp.method": "tools/list"}


# ---------------------------------------------------------------------------
# auth_middleware unit/integration tests
# ---------------------------------------------------------------------------


@pytest.mark.anyio
async def test_auth_middleware_logs_and_tags_mcp_headers(as_user, caplog, monkeypatch):
    user_id = db.current_user_id.get()
    _, token = db.create_token(user_id, "hdr-log-tok")

    span = _FakeSpan()
    monkeypatch.setitem(sys.modules, "ddtrace", SimpleNamespace(tracer=_FakeTracer(root_span=span)))

    req = _make_request(
        "/mcp",
        headers=[
            ("Authorization", f"Bearer {token}"),
            ("Mcp-Method", "tools/call"),
            ("Mcp-Name", "get_context"),
        ],
    )

    async def call_next(_request):
        return PlainTextResponse("ok")

    with caplog.at_level(logging.INFO, logger=main.__name__):
        resp = await main.auth_middleware(req, call_next)

    assert resp.status_code == 200
    assert span.tags == {"mcp.method": "tools/call", "mcp.name": "get_context"}

    mcp_records = [r for r in caplog.records if getattr(r, "mcp.method", None)]
    assert len(mcp_records) == 1
    rec = mcp_records[0]
    assert rec.levelno == logging.INFO
    assert rec.__dict__["mcp.method"] == "tools/call"
    assert rec.__dict__["mcp.name"] == "get_context"

    formatted = json.loads(server.JsonFormatter().format(rec))
    assert formatted["mcp.method"] == "tools/call"
    assert formatted["mcp.name"] == "get_context"


@pytest.mark.anyio
async def test_auth_middleware_handles_missing_mcp_name_and_missing_headers(
    as_user, caplog, monkeypatch
):
    user_id = db.current_user_id.get()
    _, token = db.create_token(user_id, "hdr-missing-tok")

    span = _FakeSpan()
    monkeypatch.setitem(sys.modules, "ddtrace", SimpleNamespace(tracer=_FakeTracer(root_span=span)))

    async def call_next(_request):
        return PlainTextResponse("ok")

    # 1. Mcp-Method only (e.g. tools/list)
    req_method_only = _make_request(
        "/mcp",
        headers=[
            ("Authorization", f"Bearer {token}"),
            ("Mcp-Method", "tools/list"),
        ],
    )
    with caplog.at_level(logging.INFO, logger=main.__name__):
        resp = await main.auth_middleware(req_method_only, call_next)
    assert resp.status_code == 200
    assert span.tags == {"mcp.method": "tools/list"}
    assert len(caplog.records) == 1
    assert caplog.records[0].__dict__["mcp.method"] == "tools/list"
    assert "mcp.name" not in caplog.records[0].__dict__

    # 2. Neither header present (e.g. legacy MCP client)
    caplog.clear()
    span2 = _FakeSpan()
    monkeypatch.setitem(sys.modules, "ddtrace", SimpleNamespace(tracer=_FakeTracer(root_span=span2)))
    req_none = _make_request(
        "/mcp",
        headers=[("Authorization", f"Bearer {token}")],
    )
    with caplog.at_level(logging.INFO, logger=main.__name__):
        resp = await main.auth_middleware(req_none, call_next)
    assert resp.status_code == 200
    assert span2.tags == {}
    assert caplog.records == []


@pytest.mark.anyio
async def test_auth_middleware_ignores_mcp_headers_on_non_mcp_paths(
    as_user, caplog, monkeypatch
):
    user_id = db.current_user_id.get()
    _, token = db.create_token(user_id, "non-mcp-tok")

    span = _FakeSpan()
    monkeypatch.setitem(sys.modules, "ddtrace", SimpleNamespace(tracer=_FakeTracer(root_span=span)))

    async def call_next(_request):
        return PlainTextResponse("ok")

    for path in ("/api/files", "/health"):
        req = _make_request(
            path,
            method="GET",
            headers=[
                ("Authorization", f"Bearer {token}"),
                ("Mcp-Method", "tools/call"),
                ("Mcp-Name", "get_context"),
            ],
        )
        with caplog.at_level(logging.INFO, logger=main.__name__):
            resp = await main.auth_middleware(req, call_next)
        assert resp.status_code == 200

    assert span.tags == {}
    assert caplog.records == []


@pytest.mark.anyio
async def test_auth_middleware_never_logs_bodies_tokens_params_or_persona(
    as_user, caplog, monkeypatch
):
    user_id = db.current_user_id.get()
    _, token = db.create_token(user_id, "privacy-tok")

    span = _FakeSpan()
    monkeypatch.setitem(sys.modules, "ddtrace", SimpleNamespace(tracer=_FakeTracer(root_span=span)))

    body_secret = "PERSONA_PRIVATE_SECRET_999"
    param_secret = "PARAM_SECRET_888"
    body = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": "search_context", "arguments": {"query": body_secret}},
        }
    ).encode("utf-8")

    req = _make_request(
        "/mcp",
        headers=[
            ("Authorization", f"Bearer {token}"),
            ("Mcp-Method", "tools/call"),
            ("Mcp-Name", "search_context"),
            ("Mcp-Param-Query", param_secret),
        ],
        body=body,
    )

    async def call_next(_request):
        return PlainTextResponse(json.dumps({"persona": "RESPONSE_PERSONA_SECRET_777"}))

    with caplog.at_level(logging.DEBUG, logger=main.__name__):
        resp = await main.auth_middleware(req, call_next)

    assert resp.status_code == 200
    assert span.tags == {"mcp.method": "tools/call", "mcp.name": "search_context"}

    rendered = "\n".join(
        [caplog.text]
        + [server.JsonFormatter().format(r) for r in caplog.records]
    )
    assert "tools/call" in rendered
    assert "search_context" in rendered
    for forbidden in (token, body_secret, param_secret, "RESPONSE_PERSONA_SECRET_777"):
        assert forbidden not in rendered
        assert forbidden not in str(span.tags)


# ---------------------------------------------------------------------------
# End-to-end 2026-07-28 client integration test against /mcp
# ---------------------------------------------------------------------------


@pytest.mark.anyio
async def test_mcp_2026_07_28_end_to_end_header_logging(caplog, monkeypatch):
    user_id, _ = db.create_user("hdr-e2e", password="correct horse battery")
    _, token = db.create_token(user_id, "hdr-e2e-tok")
    ctx_tok = db.current_user_id.set(user_id)
    try:
        persona_store.save("profile", {"name": "HeaderLogSecretPersonaName"})
        persona_store.save("projects", {"projects": [{"name": "HeaderLogProject"}]})
    finally:
        db.current_user_id.reset(ctx_tok)

    captured_tags: list[dict[str, str]] = []

    class _RecordingSpan:
        def set_tag(self, key: str, value: str) -> None:
            if not captured_tags or key == "mcp.method":
                captured_tags.append({key: value})
            else:
                captured_tags[-1][key] = value

    monkeypatch.setitem(
        sys.modules,
        "ddtrace",
        SimpleNamespace(tracer=_FakeTracer(root_span=_RecordingSpan())),
    )

    transport = _make_transport(main.app, token)
    with caplog.at_level(logging.INFO, logger=main.__name__):
        async with _run_lifespan(main.app):
            async with Client(transport, mode="auto") as client:
                assert client.session.protocol_version == "2026-07-28"
                await client.list_tools()
                await client.call_tool("get_context", {"scope": "minimal"})
                await client.read_resource("mygist://section/projects")
                await client.get_prompt("whats_on_file")

    observed = [
        (r.__dict__.get("mcp.method"), r.__dict__.get("mcp.name"))
        for r in caplog.records
        if "mcp.method" in r.__dict__
    ]
    assert ("tools/list", None) in observed
    assert ("tools/call", "get_context") in observed
    assert ("resources/read", "mygist://section/projects") in observed
    assert ("prompts/get", "whats_on_file") in observed

    assert {"mcp.method": "tools/call", "mcp.name": "get_context"} in captured_tags
    assert {
        "mcp.method": "resources/read",
        "mcp.name": "mygist://section/projects",
    } in captured_tags

    for forbidden in (token, "HeaderLogSecretPersonaName", "HeaderLogProject"):
        assert forbidden not in caplog.text
        assert forbidden not in str(captured_tags)
