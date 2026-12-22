"""Cache hint and tenant isolation tests for MYGIST-15 (SEP-2549).

Verifies that:
- Server-level `cache_scope` is `"private"` with a positive `cache_ttl` across
  all cacheable discovery and catalog methods.
- `mygist://*` persona resources override the server TTL by returning
  `ResourceResult(..., ttl_ms=0, cache_scope="private")` so edits are never
  served stale and persona reads are never cached across requests or tenants.
- Static `skill://*` resources opt into public caching (`ttl_ms=3_600_000`,
  `cache_scope="public"`) and remain safely reusable without leaking user data.
- Even when two tenants share a `ClientResponseCache` store with
  `share_public=True`, scoped catalogs (`tools/list`, `prompts/list`) and
  `mygist://*` persona reads never leak across users.
"""

import contextlib
import json

import anyio
import httpx2
import pytest
from fastmcp import Client, FastMCP
from fastmcp.client.transports import StreamableHttpTransport
from mcp.client.caching import CacheConfig, InMemoryResponseCacheStore
from mcp.client.client import Client as SDKClient
from mcp.client.streamable_http import streamable_http_client
from mcp_types.methods import CACHEABLE_METHODS

import db
import persona_store
import scopes
import server
import skill_resources


@contextlib.asynccontextmanager
async def _run_lifespan(app):
    """Drive an ASGI app's lifespan protocol for in-process /mcp tests."""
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


class _CountingASGITransport(httpx2.AsyncBaseTransport):
    """Count inbound JSON-RPC method calls over ASGI HTTP."""

    def __init__(self, app):
        self._inner = httpx2.ASGITransport(app=app)
        self.methods: list[str] = []

    async def handle_async_request(self, request):
        if request.content:
            try:
                body = json.loads(request.content)
                if isinstance(body, dict) and "method" in body:
                    self.methods.append(body["method"])
            except ValueError:
                pass
        return await self._inner.handle_async_request(request)


def _make_fastmcp_transport(app, token: str):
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


def _seed_user(username: str, token_scopes=None, marker: str | None = None):
    user_id, _ = db.create_user(username, password="correct horse battery")
    _, token = db.create_token(user_id, f"{username}-tok", token_scopes=token_scopes)
    label = marker or username
    ctx_tok = db.current_user_id.set(user_id)
    try:
        persona_store.save("profile", {"name": f"{label}-name"})
        persona_store.save("projects", {"projects": [{"name": f"{label}-project"}]})
        project_id = persona_store.load("projects")["projects"][0]["id"]
    finally:
        db.current_user_id.reset(ctx_tok)
    return user_id, token, project_id


# ---------------------------------------------------------------------------
# 1. Unit / non-DB guards
# ---------------------------------------------------------------------------


@pytest.mark.nodb
def test_server_cache_scope_is_private_with_positive_ttl():
    """Server-level cache hints must be private with a positive TTL across all
    cacheable MCP methods."""
    assert server.CACHE_TTL_SECONDS > 0
    hints = server.mcp._mcp_server.cache_hints
    assert set(hints) == set(CACHEABLE_METHODS)
    expected_ttl_ms = server.CACHE_TTL_SECONDS * 1000
    for method, hint in hints.items():
        assert hint.scope == "private", f"{method} must use private cache_scope"
        assert hint.ttl_ms == expected_ttl_ms, f"{method} ttl_ms mismatch"


@pytest.mark.nodb
@pytest.mark.anyio
async def test_skill_resources_return_public_cacheable_resource_result():
    """Static skill://* resources return ResourceResult with public cache_scope
    and positive ttl_ms while preserving MIME types."""
    test_mcp = FastMCP(
        "skills-cache-test",
        cache_ttl=server.CACHE_TTL_SECONDS,
        cache_scope="private",
    )
    skill_resources.register(test_mcp)

    async with Client(test_mcp) as client:
        index_res = await client.read_resource_mcp("skill://index.json")
        capture_res = await client.read_resource_mcp("skill://mygist/mygist-capture/SKILL.md")

    assert index_res.ttl_ms == skill_resources.SKILL_CACHE_TTL_MS
    assert index_res.cache_scope == "public"
    assert {"ttl_ms", "cache_scope"} <= index_res.model_fields_set
    assert index_res.contents[0].mime_type == "application/json"

    assert capture_res.ttl_ms == skill_resources.SKILL_CACHE_TTL_MS
    assert capture_res.cache_scope == "public"
    assert {"ttl_ms", "cache_scope"} <= capture_res.model_fields_set
    assert capture_res.contents[0].mime_type == "text/markdown"


@pytest.mark.nodb
@pytest.mark.anyio
async def test_skill_resources_cached_across_partitions_while_private_catalogs_stay_isolated():
    """In a shared ResponseCacheStore (share_public=True), public skill://*
    resources reuse cache entries across partitions while private server-level
    catalogs (tools/list) stay isolated per partition."""
    test_mcp = FastMCP(
        "shared-cache-test",
        cache_ttl=server.CACHE_TTL_SECONDS,
        cache_scope="private",
    )
    skill_resources.register(test_mcp)

    @test_mcp.tool()
    def ping() -> str:
        return "pong"

    app = test_mcp.http_app()
    counter = _CountingASGITransport(app)
    store = InMemoryResponseCacheStore()

    async with _run_lifespan(app):
        async with httpx2.AsyncClient(
            transport=counter, base_url="http://testserver"
        ) as http_client:
            for partition in ("alice", "alice", "bob"):
                async with SDKClient(
                    streamable_http_client("http://testserver/mcp", http_client=http_client),
                    cache=CacheConfig(
                        store=store,
                        partition=partition,
                        target_id="mygist-unit",
                        share_public=True,
                    ),
                ) as client:
                    await client.list_tools()
                    await client.read_resource("skill://index.json")
                    await client.read_resource("skill://mygist/mygist-capture/SKILL.md")

    # tools/list is private: hit server once for alice, once for bob (2 total).
    assert counter.methods.count("tools/list") == 2
    # skill://* resources are public: hit server once total across alice + bob.
    assert counter.methods.count("resources/read") == 2


# ---------------------------------------------------------------------------
# 2. Full /mcp integration tests (cache hints, TTL=0 override, tenant safety)
# ---------------------------------------------------------------------------


@pytest.mark.anyio
async def test_server_catalog_endpoints_emit_private_cache_hints_on_2026_07_28():
    """Over /mcp on 2026-07-28, server/discover and all catalog endpoints
    advertise private cache_scope and server CACHE_TTL_SECONDS."""
    import main

    _, token, _ = _seed_user("cache-catalog-user", token_scopes=[scopes.READ])
    transport = _make_fastmcp_transport(main.app, token)
    expected_ttl_ms = server.CACHE_TTL_SECONDS * 1000

    async with _run_lifespan(main.app):
        async with Client(transport, mode="auto") as client:
            assert client.session.protocol_version == "2026-07-28"
            discover = client.session.discover_result
            assert discover is not None
            assert discover.ttl_ms == expected_ttl_ms
            assert discover.cache_scope == "private"

            for result in (
                await client.list_tools_mcp(),
                await client.list_prompts_mcp(),
                await client.list_resources_mcp(),
                await client.list_resource_templates_mcp(),
            ):
                assert result.ttl_ms == expected_ttl_ms
                assert result.cache_scope == "private"


@pytest.mark.anyio
async def test_mygist_resources_override_with_ttl_zero_and_private_scope():
    """All mygist://* resources return ttl_ms=0 and cache_scope='private' on
    2026-07-28, overriding the server TTL while preserving MIME types."""
    import main

    _, token, project_id = _seed_user("cache-mygist-override")
    transport = _make_fastmcp_transport(main.app, token)

    async with _run_lifespan(main.app):
        async with Client(transport, mode="auto") as client:
            entity_res = await client.read_resource_mcp(f"mygist://entity/{project_id}")
            section_res = await client.read_resource_mcp("mygist://section/projects")
            export_res = await client.read_resource_mcp("mygist://export/standard")
            skill_idx = await client.read_resource_mcp("skill://index.json")
            skill_doc = await client.read_resource_mcp("skill://mygist/mygist-capture/SKILL.md")

    for res, expected_mime in (
        (entity_res, "application/json"),
        (section_res, "application/json"),
        (export_res, "text/markdown"),
    ):
        assert res.ttl_ms == 0
        assert res.cache_scope == "private"
        assert {"ttl_ms", "cache_scope"} <= res.model_fields_set
        assert res.contents[0].mime_type == expected_mime

    assert skill_idx.ttl_ms == skill_resources.SKILL_CACHE_TTL_MS
    assert skill_idx.cache_scope == "public"
    assert skill_doc.ttl_ms == skill_resources.SKILL_CACHE_TTL_MS
    assert skill_doc.cache_scope == "public"


@pytest.mark.anyio
async def test_mygist_resources_never_serve_stale_edits_to_caching_client():
    """A caching MCP 2026-07-28 client never serves stale mygist://* persona
    data after an edit, while static skill://* reads still hit its cache."""
    import main

    user_id, token, project_id = _seed_user("cache-freshness-user")
    counter = _CountingASGITransport(main.app)
    store = InMemoryResponseCacheStore()

    async with _run_lifespan(main.app):
        async with httpx2.AsyncClient(
            transport=counter,
            base_url="http://testserver",
            headers={"Authorization": f"Bearer {token}"},
        ) as http_client:
            async with SDKClient(
                streamable_http_client("http://testserver/mcp", http_client=http_client),
                cache=CacheConfig(
                    store=store,
                    partition=user_id,
                    target_id="mygist",
                    share_public=True,
                ),
            ) as client:
                ent1 = await client.read_resource(f"mygist://entity/{project_id}")
                sec1 = await client.read_resource("mygist://section/projects")
                exp1 = await client.read_resource("mygist://export/minimal")
                skill1 = await client.read_resource("skill://index.json")

                assert json.loads(ent1.contents[0].text)["entity"]["name"] == "cache-freshness-user-project"
                assert "cache-freshness-user-name" in exp1.contents[0].text
                assert json.loads(sec1.contents[0].text)["context"]["projects"]["projects"][0]["title"] == "cache-freshness-user-project"

                # Mutate persona directly in the store; ttl_ms=0 must force refetch.
                ctx_tok = db.current_user_id.set(user_id)
                try:
                    persona_store.save("profile", {"name": "Updated-Name"})
                    persona_store.save(
                        "projects",
                        {"projects": [{"id": project_id, "name": "Updated-Project"}]},
                    )
                finally:
                    db.current_user_id.reset(ctx_tok)

                ent2 = await client.read_resource(f"mygist://entity/{project_id}")
                sec2 = await client.read_resource("mygist://section/projects")
                exp2 = await client.read_resource("mygist://export/minimal")
                skill2 = await client.read_resource("skill://index.json")

                assert json.loads(ent2.contents[0].text)["entity"]["name"] == "Updated-Project"
                assert json.loads(sec2.contents[0].text)["context"]["projects"]["projects"][0]["title"] == "Updated-Project"
                assert "Updated-Name" in exp2.contents[0].text
                assert skill2.contents[0].text == skill1.contents[0].text

    # 3 mygist://* reads x 2 rounds (6 server hits) + 1 skill://index.json hit (second served from cache) = 7.
    assert counter.methods.count("resources/read") == 7


@pytest.mark.anyio
async def test_cache_tenant_isolation_with_shared_client_cache_store():
    """Two users sharing a ResponseCacheStore with share_public=True never leak
    scoped catalogs or mygist://* persona resources across tenants."""
    import main

    alice_id, alice_token, alice_proj_id = _seed_user(
        "cache-iso-alice", token_scopes=[scopes.READ, scopes.WRITE], marker="ALICE"
    )
    bob_id, bob_token, _ = _seed_user(
        "cache-iso-bob", token_scopes=[scopes.READ], marker="BOB"
    )

    counter = _CountingASGITransport(main.app)
    store = InMemoryResponseCacheStore()

    async with _run_lifespan(main.app):
        async with httpx2.AsyncClient(
            transport=counter,
            base_url="http://testserver",
            headers={"Authorization": f"Bearer {alice_token}"},
        ) as alice_http:
            async with SDKClient(
                streamable_http_client("http://testserver/mcp", http_client=alice_http),
                cache=CacheConfig(
                    store=store,
                    partition=alice_id,
                    target_id="mygist",
                    share_public=True,
                ),
            ) as alice_client:
                alice_tools = {t.name for t in (await alice_client.list_tools()).tools}
                alice_prompts = {p.name for p in (await alice_client.list_prompts()).prompts}
                alice_sec = await alice_client.read_resource("mygist://section/projects")
                alice_exp = await alice_client.read_resource("mygist://export/minimal")
                alice_skill = await alice_client.read_resource("skill://index.json")

        async with httpx2.AsyncClient(
            transport=counter,
            base_url="http://testserver",
            headers={"Authorization": f"Bearer {bob_token}"},
        ) as bob_http:
            async with SDKClient(
                streamable_http_client("http://testserver/mcp", http_client=bob_http),
                cache=CacheConfig(
                    store=store,
                    partition=bob_id,
                    target_id="mygist",
                    share_public=True,
                ),
            ) as bob_client:
                bob_tools = {t.name for t in (await bob_client.list_tools()).tools}
                bob_prompts = {p.name for p in (await bob_client.list_prompts()).prompts}
                bob_sec = await bob_client.read_resource("mygist://section/projects")
                bob_exp = await bob_client.read_resource("mygist://export/minimal")
                bob_skill = await bob_client.read_resource("skill://index.json")
                with pytest.raises(Exception, match="not found"):
                    await bob_client.read_resource(f"mygist://entity/{alice_proj_id}")

    # Private catalogs remained isolated by scope and partition.
    assert "persona_modify" in alice_tools
    assert "persona_modify" not in bob_tools
    assert "log_learning" in alice_prompts
    assert bob_prompts == {"whats_on_file"}

    # Persona resources remained strictly tenant-isolated.
    assert json.loads(alice_sec.contents[0].text)["context"]["projects"]["projects"][0]["title"] == "ALICE-project"
    assert json.loads(bob_sec.contents[0].text)["context"]["projects"]["projects"][0]["title"] == "BOB-project"
    assert "ALICE-name" in alice_exp.contents[0].text
    assert "ALICE" not in bob_exp.contents[0].text
    assert "BOB-name" in bob_exp.contents[0].text

    # Public skill resource was served from the shared cache on Bob's read:
    # Alice: 2 mygist + 1 skill (3); Bob: 2 mygist + 1 denied entity (3), 0 extra skill hits => 6.
    assert bob_skill.contents[0].text == alice_skill.contents[0].text
    assert counter.methods.count("resources/read") == 6


@pytest.mark.anyio
async def test_legacy_client_reads_resources_with_cache_hints_sieved():
    """Handshake-era (<= 2025-11-25) clients read ResourceResult-backed
    mygist://* and skill://* resources cleanly with cache fields sieved."""
    import main

    _, token, project_id = _seed_user("cache-legacy-user")
    transport = _make_fastmcp_transport(main.app, token)

    async with _run_lifespan(main.app):
        async with Client(transport, mode="legacy") as client:
            assert client.session.protocol_version <= "2025-11-25"
            ent = await client.read_resource_mcp(f"mygist://entity/{project_id}")
            sec = await client.read_resource_mcp("mygist://section/projects")
            exp = await client.read_resource_mcp("mygist://export/standard")
            skill = await client.read_resource_mcp("skill://index.json")

    for res in (ent, sec, exp, skill):
        assert "ttl_ms" not in res.model_fields_set
        assert "cache_scope" not in res.model_fields_set
    assert json.loads(ent.contents[0].text)["entity"]["name"] == "cache-legacy-user-project"
    assert json.loads(sec.contents[0].text)["context"]["projects"]["projects"][0]["title"] == "cache-legacy-user-project"
    assert "cache-legacy-user-name" in exp.contents[0].text
    assert any(s["name"] == "mygist-capture" for s in json.loads(skill.contents[0].text)["skills"])
