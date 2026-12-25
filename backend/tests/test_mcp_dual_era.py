"""Dual-era MCP serving on /mcp (MCP 2026-07-28 + handshake legacy) — MYGIST-12.

Verifies that a single FastMCP 4 server mounted on `/mcp` negotiates cleanly
with both stateless 2026-07-28 clients (`mode="auto"`, no `Mcp-Session-Id`)
and handshake-era clients (`mode="legacy"`, `<= 2025-11-25`), preserving scope
enforcement, activity tracking, Watchtower status, and MRTR middleware guards.
"""

import contextlib
import json
from types import SimpleNamespace

import anyio
import httpx
import httpx2
import mcp.types as mt
import pytest
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from fastmcp.exceptions import ToolError
from fastmcp.skills.client import SkillsClientExtension
from fastmcp.tools import InputRequiredToolResult

import db
import mcp_activity
import persona_store
import scopes
import server


@contextlib.asynccontextmanager
async def _run_lifespan(app):
    """Drive main.app's ASGI lifespan so FastMCP's HTTP runtime is started."""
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


class _RecordingASGITransport(httpx2.AsyncBaseTransport):
    """Wrap httpx2.ASGITransport to inspect request and response headers."""

    def __init__(self, app):
        self._inner = httpx2.ASGITransport(app=app)
        self.exchanges: list[tuple[dict[str, str], dict[str, str]]] = []

    async def handle_async_request(self, request):
        req_headers = {k.lower(): v for k, v in request.headers.items()}
        response = await self._inner.handle_async_request(request)
        resp_headers = {k.lower(): v for k, v in response.headers.items()}
        self.exchanges.append((req_headers, resp_headers))
        return response


def _make_transport(app, token: str, recorder: _RecordingASGITransport | None = None):
    asgi = recorder or httpx2.ASGITransport(app=app)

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


def _seed_user(username: str, token_scopes=None) -> tuple[str, str]:
    user_id, _ = db.create_user(username, password="correct horse battery")
    _, token = db.create_token(user_id, f"{username}-tok", token_scopes=token_scopes)
    ctx_tok = db.current_user_id.set(user_id)
    try:
        persona_store.save("profile", {"name": f"{username}-name"})
        persona_store.save("projects", {"projects": [{"name": "Dual-Era Project"}]})
    finally:
        db.current_user_id.reset(ctx_tok)
    return user_id, token


# ---------------------------------------------------------------------------
# 1. Dual-era full round-trip against /mcp (auto + legacy)
# ---------------------------------------------------------------------------


@pytest.mark.anyio
async def test_mcp_2026_07_28_stateless_round_trip():
    """mode='auto' negotiates 2026-07-28 and completes a full round-trip with
    no Mcp-Session-Id header on any HTTP exchange."""
    import main

    _, token = _seed_user("dual-era-auto")
    recorder = _RecordingASGITransport(main.app)
    transport = _make_transport(main.app, token, recorder)

    async with _run_lifespan(main.app):
        async with Client(
            transport, mode="auto", extensions=[SkillsClientExtension()]
        ) as client:
            assert client.session.protocol_version == "2026-07-28"

            skills = await client.list_skills()
            assert {s.frontmatter.name for s in skills} >= {
                "mygist",
                "mygist-reading",
                "mygist-writing",
                "mygist-capture",
            }
            capture_skill = await client.get_skill(
                "skill://mygist/mygist-capture/SKILL.md"
            )
            assert capture_skill.resources[0].digest.startswith("sha256:")

            tools = await client.list_tools()
            tool_names = {t.name for t in tools}
            assert {"get_context", "propose_update", "persona_modify"} <= tool_names

            ctx_res = await client.call_tool("get_context", {"scope": "minimal"})
            assert not ctx_res.is_error
            assert (
                ctx_res.structured_content["context"]["profile"]["name"]
                == "dual-era-auto-name"
            )

            prop_res = await client.call_tool(
                "propose_update",
                {
                    "client": "DualEraTest",
                    "proposals": [
                        {
                            "kind": "note",
                            "section_hint": "preferences",
                            "text": "Prefers stateless MCP connections.",
                            "rationale": "Verified in dual-era test.",
                            "evidence": "Keep MCP stateless",
                        }
                    ],
                },
            )
            assert not prop_res.is_error
            prop_payload = json.loads(prop_res.content[0].text)
            assert prop_payload["results"][0]["result"] == "stored"

            section_res = await client.read_resource("mygist://section/projects")
            section_payload = json.loads(section_res[0].text)
            titles = [
                p["title"]
                for p in section_payload["context"]["projects"]["projects"]
            ]
            assert titles == ["Dual-Era Project"]

            skill_res = await client.read_resource("skill://index.json")
            skill_index = json.loads(skill_res[0].text)
            assert any(s["name"] == "mygist-capture" for s in skill_index["skills"])

            prompt_res = await client.get_prompt("whats_on_file")
            assert "Do not change anything" in prompt_res.messages[0].content.text

    assert recorder.exchanges, "expected HTTP exchanges on /mcp"
    for req_headers, resp_headers in recorder.exchanges:
        assert "mcp-session-id" not in req_headers
        assert "mcp-session-id" not in resp_headers


@pytest.mark.anyio
async def test_mcp_legacy_handshake_round_trip():
    """mode='legacy' negotiates <= 2025-11-25 against the exact same /mcp route
    and completes the same round-trip."""
    import main

    _, token = _seed_user("dual-era-legacy")
    recorder = _RecordingASGITransport(main.app)
    transport = _make_transport(main.app, token, recorder)

    async with _run_lifespan(main.app):
        async with Client(transport, mode="legacy") as client:
            assert client.session.protocol_version <= "2025-11-25"
            assert client.session.protocol_version != "2026-07-28"

            tools = await client.list_tools()
            tool_names = {t.name for t in tools}
            assert {"get_context", "propose_update", "persona_modify"} <= tool_names

            ctx_res = await client.call_tool("get_context", {"scope": "minimal"})
            assert not ctx_res.is_error
            assert (
                ctx_res.structured_content["context"]["profile"]["name"]
                == "dual-era-legacy-name"
            )

            prop_res = await client.call_tool(
                "propose_update",
                {
                    "client": "DualEraLegacyTest",
                    "proposals": [
                        {
                            "kind": "note",
                            "section_hint": "preferences",
                            "text": "Still supports handshake clients.",
                            "rationale": "Verified in legacy dual-era test.",
                            "evidence": "Keep legacy clients working",
                        }
                    ],
                },
            )
            assert not prop_res.is_error
            prop_payload = json.loads(prop_res.content[0].text)
            assert prop_payload["results"][0]["result"] == "stored"

            section_res = await client.read_resource("mygist://section/projects")
            section_payload = json.loads(section_res[0].text)
            titles = [
                p["title"]
                for p in section_payload["context"]["projects"]["projects"]
            ]
            assert titles == ["Dual-Era Project"]

            skill_res = await client.read_resource("skill://index.json")
            skill_index = json.loads(skill_res[0].text)
            assert any(s["name"] == "mygist-capture" for s in skill_index["skills"])

            prompt_res = await client.get_prompt("whats_on_file")
            assert "Do not change anything" in prompt_res.messages[0].content.text

    assert any("mcp-session-id" in resp for _, resp in recorder.exchanges)


# ---------------------------------------------------------------------------
# 2. ScopeMiddleware enforcement identically under both eras
# ---------------------------------------------------------------------------


@pytest.mark.anyio
@pytest.mark.parametrize("mode", ["auto", "legacy"])
async def test_scope_middleware_enforces_identically_across_eras(mode):
    """A persona:read token sees and calls only read tools/prompts/resources
    over /mcp under both 2026-07-28 and legacy connections."""
    import main

    _, ro_token = _seed_user(f"scope-ro-{mode}", token_scopes=[scopes.READ])
    transport = _make_transport(main.app, ro_token)

    async with _run_lifespan(main.app):
        async with Client(transport, mode=mode) as client:
            tool_names = {t.name for t in await client.list_tools()}
            assert "get_context" in tool_names
            assert "propose_update" not in tool_names
            assert "persona_modify" not in tool_names

            with pytest.raises(ToolError) as write_err:
                await client.call_tool(
                    "persona_modify",
                    {"action": "add", "entity": "hobby", "data": {"name": "Go"}},
                )
            assert scopes.WRITE in str(write_err.value)

            with pytest.raises(ToolError) as propose_err:
                await client.call_tool(
                    "propose_update",
                    {"proposals": [], "client": "test"},
                )
            assert scopes.PROPOSE in str(propose_err.value)

            prompt_names = {p.name for p in await client.list_prompts()}
            assert prompt_names == {"whats_on_file"}

            with pytest.raises(Exception) as prompt_err:
                await client.get_prompt("log_learning")
            assert scopes.WRITE in str(prompt_err.value)

            template_uris = {
                t.uri_template for t in await client.list_resource_templates()
            }
            assert "mygist://section/{key}" in template_uris
            assert await client.read_resource("mygist://section/projects")


# ---------------------------------------------------------------------------
# 3. ActivityMiddleware + Watchtower under MCP 2026-07-28
# ---------------------------------------------------------------------------


@pytest.mark.anyio
async def test_activity_middleware_and_watchtower_on_2026_07_28():
    """2026-07-28 discovery + tool calls land in mcp_activity with the real
    client label, and GET /api/watchtower reports state='connected'."""
    import main

    user_id, token = _seed_user("watchtower-2026")
    transport = _make_transport(main.app, token)

    async with _run_lifespan(main.app):
        async with Client(transport, mode="auto") as client:
            assert client.session.protocol_version == "2026-07-28"
            await client.list_tools()
            await client.call_tool("get_context", {"scope": "minimal"})

    rows = mcp_activity.usage(user_id)
    by_key = {(r["method"], r["tool"]): r for r in rows}
    assert ("server/discover", None) in by_key
    assert ("tools/list", None) in by_key
    assert ("tools/call", "get_context") in by_key
    assert all(r["client"] != mcp_activity.UNKNOWN_CLIENT for r in rows)

    api_transport = httpx.ASGITransport(app=main.app)
    async with httpx.AsyncClient(
        transport=api_transport, base_url="http://testserver"
    ) as api_client:
        resp = await api_client.get(
            "/api/watchtower", headers={"Authorization": f"Bearer {token}"}
        )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["connection"]["state"] == "connected"
    assert body["assistant"]["called"] is True
    assert body["assistant"]["read"] is True


# ---------------------------------------------------------------------------
# 4. Unit guards: snake_case client_info + _LinksMiddleware MRTR guard
# ---------------------------------------------------------------------------


@pytest.mark.nodb
def test_client_label_reads_snake_case_client_info_and_handles_omitted_params():
    impl = mt.Implementation(name="MyClient", version="1.2.3")

    # On message directly (snake_case)
    ctx_direct = SimpleNamespace(message=SimpleNamespace(client_info=impl))
    assert mcp_activity.client_label(ctx_direct) == "MyClient 1.2.3"

    # On message.params (snake_case InitializeRequest)
    ctx_params = SimpleNamespace(
        message=SimpleNamespace(params=SimpleNamespace(client_info=impl))
    )
    assert mcp_activity.client_label(ctx_params) == "MyClient 1.2.3"

    # On session.client_params (snake_case)
    ctx_session = SimpleNamespace(
        message=SimpleNamespace(),
        fastmcp_context=SimpleNamespace(
            session=SimpleNamespace(
                client_params=SimpleNamespace(client_info=impl)
            )
        ),
    )
    assert mcp_activity.client_label(ctx_session) == "MyClient 1.2.3"

    # On 2026-07-28 when client omits clientInfo (client_params=None)
    ctx_none = SimpleNamespace(
        message=SimpleNamespace(),
        fastmcp_context=SimpleNamespace(
            session=SimpleNamespace(client_params=None)
        ),
    )
    assert mcp_activity.client_label(ctx_none) == mcp_activity.UNKNOWN_CLIENT


@pytest.mark.nodb
@pytest.mark.anyio
async def test_links_middleware_passes_input_required_tool_result_through_untouched():
    """_LinksMiddleware must never mutate an MRTR InputRequiredToolResult."""
    elicit_req = mt.ElicitRequest(
        method="elicitation/create",
        params=mt.ElicitRequestFormParams(
            message="Approve proposal?",
            requested_schema={
                "type": "object",
                "properties": {"decision": {"type": "string"}},
                "required": ["decision"],
            },
        ),
    )
    mrtr = InputRequiredToolResult(
        mt.InputRequiredResult(
            result_type="input_required",
            input_requests={"decision": elicit_req},
        )
    )

    mw = server._LinksMiddleware()
    ctx = SimpleNamespace(message=SimpleNamespace(name="get_context"))

    async def call_next(_ctx):
        return mrtr

    out = await mw.on_call_tool(ctx, call_next)
    assert out is mrtr
    assert out.content == []
