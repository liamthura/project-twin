"""The skills the MCP server publishes.

These files used to live in one developer's ~/.claude/skills, which meant an
agent connecting from anywhere else got the tool schemas and no idea how to use
them. Serving them as resources is what makes them travel.

The test worth reading is the last one: it fails if the `instructions` string
points an agent at a skill nobody shipped.
"""

import hashlib
import json
import re
from pathlib import Path

import pytest
from fastmcp import Client
from fastmcp.skills.client import SkillsClientExtension
from mcp.shared.exceptions import MCPError
from mcp_types import INVALID_PARAMS

import scopes
import skill_resources
from mcp_scopes import ScopeMiddleware


SKILLS_DIR = Path(skill_resources.__file__).parent / "skills"
_NAME_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
_STANDARD_FRONTMATTER_KEYS = {
    "name",
    "description",
    "license",
    "compatibility",
    "metadata",
    "allowed-tools",
}


def test_every_directory_on_disk_is_published():
    # Not a hardcoded list: adding a skill and forgetting to register it is
    # exactly the failure this guards, and a literal here would be updated in
    # the same commit that caused it.
    on_disk = {p.name for p in SKILLS_DIR.iterdir() if (p / "SKILL.md").is_file()}
    published = {s.name for s in skill_resources.discover()}
    assert on_disk == published
    assert len(on_disk) >= 4


def test_each_skill_has_a_name_and_a_description():
    for skill in skill_resources.discover():
        assert skill.name, f"{skill.path} has no name in its frontmatter"
        assert skill.description, f"{skill.name} has no description"
        # The description is what a client matches on to decide whether to load
        # the skill. A one-word one cannot do that job.
        assert len(skill.description) > 40, f"{skill.name}'s description is too thin"


def test_every_skill_conforms_to_agent_skills_frontmatter():
    skill_dirs = sorted(p for p in SKILLS_DIR.iterdir() if (p / "SKILL.md").is_file())
    assert len(skill_dirs) >= 4
    for directory in skill_dirs:
        meta = skill_resources.parse_frontmatter((directory / "SKILL.md").read_text())

        unknown = set(meta) - _STANDARD_FRONTMATTER_KEYS
        assert not unknown, f"{directory.name} has non-standard frontmatter keys: {sorted(unknown)}"

        name = meta.get("name", "")
        assert 1 <= len(name) <= 64, f"{directory.name} name length {len(name)} out of 1..64"
        assert _NAME_RE.match(name), f"{directory.name} name {name!r} breaks character rules"
        assert name == directory.name, (
            f"{directory.name} declares name={name!r}, not its directory name"
        )

        description = meta.get("description", "")
        assert 1 <= len(description) <= 1024, (
            f"{directory.name} description length {len(description)} out of 1..1024"
        )

        assert "compatibility" in meta, (
            f"{directory.name} is missing compatibility (each skill requires a MyGist MCP server)"
        )
        compatibility = meta["compatibility"]
        assert 1 <= len(compatibility) <= 500, (
            f"{directory.name} compatibility length {len(compatibility)} out of 1..500"
        )


def test_uri_shape_matches_what_figma_serves():
    # skill://mygist/<name>/SKILL.md -- a client that understands one server's
    # skill URIs understands this one's.
    uris = {s.uri for s in skill_resources.discover()}
    assert "skill://mygist/mygist-capture/SKILL.md" in uris
    for uri in uris:
        assert uri.startswith("skill://mygist/")
        assert uri.endswith("/SKILL.md")


class TestFrontmatter:
    def test_reads_the_two_keys(self):
        parsed = skill_resources.parse_frontmatter(
            "---\nname: thing\ndescription: Does a thing.\n---\n\n# Body\n"
        )
        assert parsed == {"name": "thing", "description": "Does a thing."}

    def test_a_value_containing_a_colon_survives(self):
        # Every one of the real descriptions contains a colon, so splitting on
        # the last one -- or on all of them -- would truncate the thing clients
        # match against.
        parsed = skill_resources.parse_frontmatter(
            "---\nname: thing\ndescription: Use when: a colon appears.\n---\n"
        )
        assert parsed["description"] == "Use when: a colon appears."

    def test_ignores_a_line_it_cannot_read(self):
        parsed = skill_resources.parse_frontmatter(
            "---\nname: thing\nnonsense\ndescription: Fine.\n---\n"
        )
        assert parsed == {"name": "thing", "description": "Fine."}

    def test_no_frontmatter_is_empty_rather_than_a_guess(self):
        assert skill_resources.parse_frontmatter("# Just a heading\n") == {}

    def test_reads_optional_standard_keys(self):
        parsed = skill_resources.parse_frontmatter(
            "---\n"
            "name: thing\n"
            "description: Does a thing.\n"
            "compatibility: Requires a connection to a MyGist MCP server.\n"
            "---\n"
        )
        assert parsed == {
            "name": "thing",
            "description": "Does a thing.",
            "compatibility": "Requires a connection to a MyGist MCP server.",
        }

    def test_rejects_unknown_top_level_key(self):
        with pytest.raises(ValueError, match="author"):
            skill_resources.parse_frontmatter(
                "---\nname: thing\ndescription: Fine.\nauthor: someone\n---\n"
            )


class TestOverMcp:
    """Through a real client, because that is how anyone will actually reach it."""

    @pytest.fixture
    def server(self):
        from fastmcp import FastMCP

        mcp = FastMCP("test", cache_ttl=300, cache_scope="private")
        skill_resources.register(mcp)
        return mcp

    @pytest.mark.anyio
    async def test_the_skills_are_listed(self, server):
        async with Client(server) as client:
            listed = {str(r.uri): r for r in await client.list_resources()}

        for skill in skill_resources.discover():
            assert skill.uri in listed
            entry = listed[skill.uri]
            assert entry.mime_type == "text/markdown"
            assert entry.name == skill.name
            assert entry.title == f"Skill: {skill.name}"
            assert entry.description == skill.description
            assert entry.annotations is not None
            assert entry.annotations.audience == ["assistant"]

    @pytest.mark.anyio
    async def test_a_skill_reads_back_the_real_file(self, server):
        target = next(s for s in skill_resources.discover() if s.name == "mygist-capture")
        async with Client(server) as client:
            got = await client.read_resource(target.uri)

        assert got[0].text == target.path.read_text()
        assert "propose_update" in got[0].text

    @pytest.mark.anyio
    async def test_the_index_lists_exactly_what_is_on_disk(self, server):
        async with Client(server) as client:
            got = await client.read_resource("skill://index.json")

        index = json.loads(got[0].text)
        assert {entry["name"] for entry in index["skills"]} == {
            s.name for s in skill_resources.discover()
        }
        for entry in index["skills"]:
            assert entry["uri"].startswith("skill://mygist/")
            assert entry["description"]

    @pytest.mark.anyio
    async def test_sep_2640_skills_list_returns_all_skills_with_sha256_manifests(self, server):
        async with Client(
            server, mode="auto", extensions=[SkillsClientExtension()]
        ) as client:
            assert client.session.protocol_version == "2026-07-28"
            listed = await client.list_skills()

        expected = skill_resources.discover()
        by_uri = {entry.uri: entry for entry in listed}
        assert set(by_uri) == {s.uri for s in expected}
        assert len(listed) >= 4

        for skill in expected:
            entry = by_uri[skill.uri]
            raw = skill.path.read_bytes()
            expected_digest = f"sha256:{hashlib.sha256(raw).hexdigest()}"
            assert entry.frontmatter.name == skill.name
            assert entry.frontmatter.description == skill.description
            assert isinstance(entry.resources, list)
            assert len(entry.resources) == 1
            assert entry.resources[0].uri == skill.uri
            assert re.fullmatch(r"sha256:[0-9a-f]{64}", entry.resources[0].digest)
            assert entry.resources[0].digest == expected_digest
            assert entry.resources[0].size == len(raw)

    @pytest.mark.anyio
    async def test_sep_2640_skills_get_and_resource_read_match_byte_for_byte(self, server):
        target_uri = "skill://mygist/mygist-capture/SKILL.md"
        async with Client(
            server, mode="auto", extensions=[SkillsClientExtension()]
        ) as client:
            entry = await client.get_skill(target_uri)
            res = await client.read_resource_mcp(entry.uri)
            hydrated = await client.read_skill(entry.uri)

        assert res.ttl_ms == skill_resources.SKILL_CACHE_TTL_MS
        assert res.cache_scope == "public"
        assert res.contents[0].mime_type == "text/markdown"
        raw = res.contents[0].text.encode("utf-8")
        assert f"sha256:{hashlib.sha256(raw).hexdigest()}" == entry.resources[0].digest
        assert len(raw) == entry.resources[0].size
        assert hydrated.files["SKILL.md"] == raw

    @pytest.mark.anyio
    async def test_sep_2640_skills_get_unknown_uri_raises_invalid_params(self, server):
        async with Client(
            server, mode="auto", extensions=[SkillsClientExtension()]
        ) as client:
            with pytest.raises(MCPError) as exc_info:
                await client.get_skill("skill://mygist/does-not-exist/SKILL.md")

        assert exc_info.value.error.code == INVALID_PARAMS

    @pytest.mark.anyio
    async def test_legacy_client_reads_skills_and_index_with_hints_sieved(self, server):
        target = next(s for s in skill_resources.discover() if s.name == "mygist-capture")
        async with Client(server, mode="legacy") as client:
            assert client.session.protocol_version <= "2025-11-25"
            index_res = await client.read_resource_mcp("skill://index.json")
            skill_res = await client.read_resource_mcp(target.uri)

        for res in (index_res, skill_res):
            assert "ttl_ms" not in res.model_fields_set
            assert "cache_scope" not in res.model_fields_set
        index = json.loads(index_res.contents[0].text)
        assert {entry["name"] for entry in index["skills"]} == {
            s.name for s in skill_resources.discover()
        }
        assert skill_res.contents[0].text == target.path.read_text()

    @pytest.mark.anyio
    async def test_manifest_resource_emits_public_cache_hints(self, server):
        async with Client(server, mode="auto") as client:
            manifest_res = await client.read_resource_mcp(
                "skill://mygist/mygist-capture/_manifest"
            )

        assert manifest_res.ttl_ms == skill_resources.SKILL_CACHE_TTL_MS
        assert manifest_res.cache_scope == "public"
        assert manifest_res.contents[0].mime_type == "application/json"
        payload = json.loads(manifest_res.contents[0].text)
        assert payload["skill"] == "mygist-capture"
        assert [f["path"] for f in payload["files"]] == ["SKILL.md"]

    @pytest.mark.anyio
    async def test_empty_scope_grant_can_discover_and_read_skills(self):
        from fastmcp import FastMCP

        mcp = FastMCP("scoped-skills-test", cache_ttl=300, cache_scope="private")
        skill_resources.register(mcp)
        mcp.add_middleware(ScopeMiddleware())

        token = scopes.current_scopes.set(scopes.expand(()))
        try:
            async with Client(
                mcp, mode="auto", extensions=[SkillsClientExtension()]
            ) as client:
                listed = await client.list_skills()
                got = await client.get_skill("skill://mygist/mygist-capture/SKILL.md")
                doc = await client.read_resource("skill://mygist/mygist-capture/SKILL.md")
                idx = await client.read_resource("skill://index.json")
        finally:
            scopes.current_scopes.reset(token)

        assert len(listed) >= 4
        assert got.frontmatter.name == "mygist-capture"
        assert "propose_update" in doc[0].text
        assert any(s["name"] == "mygist-capture" for s in json.loads(idx[0].text)["skills"])


def test_instructions_stay_within_their_budget():
    """The instructions ride in every conversation's system prompt, in every client.

    Growing them is easy to do and hard to notice, which is the only reason this
    assertion exists. If a change genuinely needs the room, raise the number
    deliberately and say why in the spec -- do not delete the test.
    """
    source = (Path(skill_resources.__file__).parent / "server.py").read_text()
    start = source.index('instructions="""')
    instructions = source[start + len('instructions="""') : source.index('"""', start + 16)]

    # A floor as well as a ceiling. Without it, a slicing mistake that extracted
    # an empty string would satisfy the assertion below and this test would pass
    # for the rest of its life while checking nothing.
    assert 20 <= len(instructions.splitlines()) <= 45
    assert "propose_update" in instructions

    # Whatever it does say, it must not go back to re-listing the tools the
    # client already has in its tool schema, which is what it used to be.
    assert "Available tools:" not in instructions


def test_instructions_only_name_skills_that_exist():
    """The failure this prevents: telling an agent to load something unshipped.

    Reading server.py's source rather than importing it -- importing pulls in the
    database, the embedding provider and the auth stack, none of which this
    assertion needs.
    """
    source = (Path(skill_resources.__file__).parent / "server.py").read_text()
    start = source.index('instructions="""')
    instructions = source[start : source.index('"""', start + 16)]

    published = {s.name for s in skill_resources.discover()}
    named = {name for name in published if name in instructions}

    # Every skill mentioned resolves, and the hub skill is mentioned at all --
    # instructions that point at nothing are the same bug as instructions that
    # point at the wrong thing.
    assert "mygist-capture" in named
    for token in instructions.split():
        candidate = token.strip("`,.()").rstrip(":")
        if candidate.startswith("mygist-"):
            assert candidate in published, f"instructions name a missing skill: {candidate}"
