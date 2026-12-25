"""Publishing the MyGist skills as MCP resources.

A skill is a markdown file that teaches an agent how to use this server well --
which scope to read, when to write versus propose, what a proposal needs. They
used to live only in one developer's ~/.claude/skills, which meant every other
client got the tool schemas and had to work the rest out.

Served at `skill://mygist/<name>/SKILL.md`, matching the shape Figma's MCP server
uses, so a client that already understands one understands this one.

Registered via FastMCP 4.2.11's `SkillCatalogProvider`, which exposes every
skill both as a static resource in `list_resources()` and through the official
SEP-2640 MCP Skills extension (`skills/list` and `skills/get` with SHA-256
manifests). Subclassed via `_PublicSkillCatalogProvider` so skill file reads
emit `cache_scope="public"`, `ttl_ms=3_600_000`, and assistant annotations
instead of inheriting the server's private default cache scope.

Not scope-gated. `mcp_scopes.py` filters the tool list per grant, and these are
deliberately outside that: a skill file is public documentation about how to call
an API. It holds no persona data, and a client that cannot read anybody's persona
still benefits from knowing how the tools work.
"""

from collections.abc import Sequence
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List

from fastmcp.resources import Resource, ResourceContent, ResourceResult
from fastmcp.skills import Skill as FastMCPSkill
from fastmcp.skills.provider import (
    SkillCatalogProvider,
    SkillFileResource,
    SkillManifestResource,
)
from fastmcp.utilities.versions import VersionSpec
from mcp.types import Annotations

SKILLS_DIR = Path(__file__).parent / "skills"

# Skills ship inside the container image and hold zero persona data, so clients
# and shared caches may safely reuse them across tenants.
SKILL_CACHE_TTL_MS = 3_600_000

# Written for the model to read, not for a person to browse.
_FOR_THE_ASSISTANT = Annotations(audience=["assistant"])

# The one place the URI shape is written down.
URI_PREFIX = "skill://mygist"
INDEX_URI = "skill://index.json"

# Top-level frontmatter keys defined by the Agent Skills specification.
ALLOWED_FRONTMATTER_KEYS = frozenset(
    {"name", "description", "license", "compatibility", "metadata", "allowed-tools"}
)


@dataclass(frozen=True)
class Skill:
    """One skill on disk, with what the frontmatter says about it."""

    name: str
    description: str
    path: Path

    @property
    def uri(self) -> str:
        return f"{URI_PREFIX}/{self.name}/SKILL.md"


def parse_frontmatter(text: str) -> Dict[str, str]:
    """Read the Agent Skills frontmatter block out of a SKILL.md.

    Hand-rolled because there is no YAML dependency in requirements.txt and flat
    keys do not justify adding one. Handles what these files actually contain
    and nothing more:

    - the block between the first two `---` lines, and only that
    - `key: value` split on the FIRST colon, because every real description
      contains at least one and splitting anywhere else truncates the text
      clients match against
    - a line it cannot read (or an indented nested line) is skipped rather than
      guessed at
    - a top-level key outside `ALLOWED_FRONTMATTER_KEYS` raises `ValueError`

    Returns `{}` for a file with no frontmatter, which the caller treats as a
    mistake rather than a default.
    """
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}

    parsed: Dict[str, str] = {}
    for line in lines[1:]:
        if line.strip() == "---":
            break
        if line[:1].isspace():
            continue
        key, sep, value = line.partition(":")
        if not sep:
            continue
        key = key.strip()
        if key:
            if key not in ALLOWED_FRONTMATTER_KEYS:
                raise ValueError(
                    f"unknown frontmatter key {key!r}; expected one of "
                    f"{sorted(ALLOWED_FRONTMATTER_KEYS)}"
                )
            parsed[key] = value.strip()
    return parsed


def discover() -> List[Skill]:
    """Every skill in `skills/`, sorted by name.

    Raises on a file whose frontmatter has no name or description. That is a
    packaging mistake, and the alternative -- publishing an unnamed resource that
    no client will ever match -- fails silently in production instead of loudly in
    the test suite.
    """
    found: List[Skill] = []
    for directory in sorted(SKILLS_DIR.iterdir()):
        skill_file = directory / "SKILL.md"
        if not skill_file.is_file():
            continue

        meta = parse_frontmatter(skill_file.read_text())
        name = meta.get("name")
        description = meta.get("description")
        if not name or not description:
            raise ValueError(
                f"{skill_file} needs both `name` and `description` in its "
                "frontmatter -- a resource without them cannot be matched by a "
                "client, so it would ship invisible."
            )
        # The directory name and the declared name have to agree, or the URI a
        # client is handed does not lead back to the file it names.
        if name != directory.name:
            raise ValueError(
                f"{skill_file} declares name={name!r} but sits in "
                f"{directory.name!r}; the URI is built from the declared name."
            )
        found.append(Skill(name=name, description=description, path=skill_file))
    return found


def _public_skill_resource(body: str, mime_type: str) -> ResourceResult:
    """Wrap static skill content with public, long-lived cache hints."""
    return ResourceResult(
        [ResourceContent(body, mime_type=mime_type)],
        ttl_ms=SKILL_CACHE_TTL_MS,
        cache_scope="public",
    )


class _PublicSkillFileResource(SkillFileResource):
    """SkillFileResource carrying explicit public cache hints."""

    async def read(self) -> ResourceResult:
        result = await super().read()
        return ResourceResult(
            result.contents,
            ttl_ms=SKILL_CACHE_TTL_MS,
            cache_scope="public",
        )


class _PublicSkillManifestResource(SkillManifestResource):
    """SkillManifestResource carrying explicit public cache hints."""

    async def read(self) -> ResourceResult:
        body = await super().read()
        return _public_skill_resource(body, "application/json")


def _as_public_resource(resource: Resource) -> Resource:
    """Preserve assistant annotations, entrypoint names, and public caching."""
    if isinstance(resource, SkillFileResource):
        skill_name = resource.skill_path.rsplit("/", 1)[-1]
        is_entrypoint = resource.file_path == "SKILL.md"
        return _PublicSkillFileResource(
            uri=resource.uri,
            name=skill_name if is_entrypoint else resource.name,
            title=f"Skill: {skill_name}" if is_entrypoint else resource.title,
            description=resource.description,
            mime_type=resource.mime_type,
            annotations=_FOR_THE_ASSISTANT,
            provider=resource.provider,
            skill_path=resource.skill_path,
            file_path=resource.file_path,
            file=resource.file,
        )
    if isinstance(resource, SkillManifestResource):
        return _PublicSkillManifestResource(
            uri=resource.uri,
            name=resource.name,
            title=resource.title,
            description=resource.description,
            mime_type=resource.mime_type,
            annotations=_FOR_THE_ASSISTANT,
            manifest=resource.manifest,
        )
    return resource


class _PublicSkillCatalogProvider(SkillCatalogProvider):
    """SkillCatalogProvider serving skill resources with public cache hints."""

    async def _list_resources(self) -> Sequence[Resource]:
        return [_as_public_resource(r) for r in await super()._list_resources()]

    async def _get_resource(
        self, uri: str, version: VersionSpec | None = None
    ) -> Resource | None:
        resource = await super()._get_resource(uri, version=version)
        return None if resource is None else _as_public_resource(resource)


def register(mcp) -> List[Skill]:
    """Attach the skill catalog provider and index resource to a FastMCP server.

    Returns what it registered, so a caller can log or assert on it.
    """
    skills = discover()

    # Load from disk now so a missing or invalid skill fails at startup rather
    # than on a client request, and key as `mygist/<name>` to preserve exact
    # `skill://mygist/<name>/SKILL.md` URIs.
    catalog = {
        f"mygist/{s.name}": FastMCPSkill.from_directory(s.path.parent)
        for s in skills
    }
    mcp.add_provider(_PublicSkillCatalogProvider(catalog))

    index = {
        "skills": [
            {"name": s.name, "uri": s.uri, "description": s.description} for s in skills
        ]
    }
    index_body = json.dumps(index, indent=2)

    @mcp.resource(
        INDEX_URI,
        name="skill-index",
        title="MyGist skill index",
        description=(
            "Every MyGist skill, with its URI and what it is for. Fetch this "
            "rather than listing all resources if you only want the skills."
        ),
        mime_type="application/json",
        annotations=_FOR_THE_ASSISTANT,
    )
    def read_index() -> ResourceResult:
        return _public_skill_resource(index_body, "application/json")

    return skills
