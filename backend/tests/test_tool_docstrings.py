"""What a client actually receives for each tool.

Reads the registered Tool's `.description`, not `.__doc__`. For most tools
those are the same string, but get_context's description is built at import
time so it can interpolate the generated section list -- and the description is
the half a client sees either way, so it is the half worth asserting on.
"""
import asyncio

import server


def _tool_description(name: str) -> str:
    tool = asyncio.run(server.mcp.get_tool(name))
    assert tool is not None, f"tool {name!r} is not registered"
    return tool.description or ""


def test_get_context_steers_to_search():
    doc = _tool_description("get_context")
    assert "search_context" in doc and "get_entity" in doc


def test_full_scope_demoted():
    doc = _tool_description("get_context")
    assert "Complex questions" not in doc


def test_get_raw_docstring_steers():  # locks the earlier steer in place
    assert "search_context" in _tool_description("get_raw")


# ---------------------------------------------------------------------------
# The write path has two doors and only one of them is obvious.
#
# An agent that infers something durable reaches for the tool it already knows
# -- persona_modify -- and writes immediately, which is the exact behaviour the
# proposal queue exists to prevent. Stating the rule only inside
# propose_update's own docstring is no use: that is read after the agent has
# already decided to propose. The steer has to live where the wrong turn is
# taken.
# ---------------------------------------------------------------------------


def test_persona_modify_names_the_proposal_path():
    doc = _tool_description("persona_modify")
    assert "propose_update" in doc


def test_persona_modify_says_when_it_is_the_wrong_tool():
    doc = _tool_description("persona_modify").lower()
    assert "explicit" in doc or "asked" in doc


def test_persona_batch_names_the_proposal_path():
    assert "propose_update" in _tool_description("persona_batch")


def test_get_schema_names_the_proposal_path(clean_database, as_user):
    # get_schema publishes the entity vocabulary, and proposals are written in
    # exactly that vocabulary -- so an agent learning the schema in order to
    # write must be told both ways of doing it.
    assert "propose_update" in server._compact(server.get_schema(entity="domain"))


def test_the_schema_overview_names_the_proposal_path(clean_database, as_user):
    # The no-argument call is the one an agent makes to orient itself.
    assert "propose_update" in server._compact(server.get_schema())


def test_propose_update_still_names_the_direct_path():
    assert "persona_modify" in _tool_description("propose_update")
