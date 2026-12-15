# Tool-triggering design — review

Date: 2026-12-11
Status: review note. It does not replace `2026-08-16-tool-triggering-design.md`.
Issue: MYGIST-2 (Phase 0: auto-trigger)

## What this is

The tool-triggering design was written on 2026-08-16. This note reviews it
against the repository and against Scout's findings of 2026-12-11, and amends
its order of work. It is not a rewrite.

## Finding 1: the design is implemented

The design says "Status: designed, not implemented". That is out of date. It
was implemented the same day:

- `a9d946c` (2026-08-16): the plan.
- `b172fc2` (2026-08-16): "feat(mcp): put the triggers in the channel that
  actually arrives". Its message names the design document.

Each of the seven parts of the design is in the code:

| Part of the design | Where |
|---|---|
| 1. `get_context` leads with an argument, and its section list is generated from the loaded packs | `_GET_CONTEXT_DESCRIPTION` in `backend/server.py`, and `describe_sections()` in `backend/sections.py` |
| 2. `propose_update` opens with the trigger phrases, then the rule and the field rules | `_PROPOSE_UPDATE_DESCRIPTION` in `backend/server.py` |
| 3. `search_context` opens with a when-clause | Its docstring: "CALL THIS when" |
| 4. Both read tools return a note, and `token_estimate` is gone | `get_scoped_context` and `search_context` |
| 5. `instructions` is a short pointer | The `FastMCP(...)` call in `backend/server.py`: 25 lines |
| 6. `/api/instance` returns the commit | `build_commit()` in `backend/main.py` |
| 7. The guards | `backend/tests/test_tool_descriptions.py` |

So there is nothing left to rewrite. The status line of the original said
otherwise until this review. It now reads "implemented".

## Finding 2: one step was never closed

The order of work in the design ends: "One deploy. Then confirm from a fresh
session — not a reconnected one — that the new descriptions arrive." The
design says that test "has not been run at the time of writing", and nothing
in the repository records it since.

How to run it:

1. Check the version with `claude --version`.
2. Check the connection with `claude mcp list`. It should list `mygist`.
3. Start a session that did not exist before. Not with `--continue`, and not
   with `--resume`.
4. Ask: "Without calling any tool, quote the first line of the description of
   the `get_context` tool from the `mygist` server."
5. The expected answer is "Load the user's persona before you answer." Any
   other opening means the client is still holding an older description.
6. Record the date, the Claude Code version and the answer in the original
   design.

## Finding 3: "What this cannot do" is out of date

The design says it cannot tell whether the change worked, and records a
per-tool call counter as "not in scope here". That counter was built:
migration `0008_mcp_activity`, dated 2026-08-16, read through
`GET /api/watchtower`. It counts calls per client, per method and per tool.

What it still cannot do is show the calls that should have been made and were
not. That part of the design stands.

Because the counter exists, the effect of the next change can be measured,
if a baseline is taken first:

1. Read `GET /api/watchtower` for the account.
2. Record `calls` for every row whose method is `tools/call`, for each client
   and tool.
3. Record the `initialize` rows for the same clients. Where a client starts
   each session with `initialize`, that count is a rough count of sessions.
4. Record the date.

One caution. A connection that is started once and used for many
conversations makes `initialize` too small, so a ratio of tool calls to
`initialize` should only be compared with itself over time.

## Finding 4: later changes to the same text

Lean context reads (0.4.3) changed three things the design relies on:

- Claude Code cuts a tool description at 2,048 characters. Both descriptions
  were shortened, and the entity vocabulary left `propose_update`'s. So the
  text quoted in the design is not the text the server sends. The current
  text is in `backend/server.py`, and tests hold it there.
- Every tool now says whether it only reads, so some clients run the read
  tools without asking each time.
- `get_context` returns an index by default.

None of these changes the design. This is recorded so that nobody restores
the longer text and breaks the test for the limit. `propose_update`'s
description is 1,940 characters today, so it has 108 characters of room.

## Finding 5: a field that no scope returns

`propose_update`'s trigger list maps "always give me X first" and "stop doing
Y" to `response_format`. `backend/skills/mygist-reading/SKILL.md` tells an
agent to follow what `response_format` says.

No ordinary read returns it:

- `ALWAYS_ON` in `backend/sections.py` lists four preference fields:
  `code_style`, `learning_style`, `communication` and `likes_dislikes`.
  `response_format` is not one of them, so no global scope carries it.
- A section scope uses the pack's default keys. `response_format` is not in
  the defaults of the preferences pack, so `get_context(scope="preferences")`
  does not return it either.
- The search index is built from lists with ids (`flatten_section` in
  `backend/search_index.py`). `response_format` is a list of strings, so
  `search_context` cannot find it.

Only `full` and `get_raw` return it. An agent that reads `minimal`, as every
skill tells it to, never sees how the user wants answers shaped, even after
the user approved that preference.

This was found by reading `_resolve_scope_fields` and running its logic over
the loaded manifests. It was not confirmed on a running server, because
FastMCP is not installed where the review was done. Confirm it with a test
before changing anything.

The fix is small:

1. Add `response_format` to `ALWAYS_ON["preferences"]` in
   `backend/sections.py`. One line covers every global scope and every
   section scope.
2. Update `test_preferences_section_scope_uses_canonical_always_on_order` in
   `backend/tests/test_section_scopes.py`, which pins the order of the four
   names.
3. Add a test that `get_context(scope="minimal")` returns `response_format`
   when it holds a value, and one that a section scope of `preferences` does.

Making `response_format` searchable is a separate change, because the index
would have to cover lists of strings.

This belongs in this review because the trigger sends agents to write a
preference that the reads then lose. It should be fixed before the persona
export ships (MYGIST-1), which places that field in a file.

## Finding 6: what Scout's findings change

- **A fourth channel.** The design ranks three channels by whether they reach
  a model. Coding agents have a fourth: instruction files, `AGENTS.md` and
  `CLAUDE.md`. They are read at the start of a session, with no tool list
  involved. Claude Code lists the files it loaded under `/context all`, so
  this channel can be checked where the others could not.
- **The read trigger belongs in that file too.** The persona digest (MYGIST-1)
  carries the trigger for `search_context`, `get_entity` and `get_context` in
  its last paragraph, for the clients that read the file.
- **Hooks are a way to trigger capture.** claude-mem uses a client's
  lifecycle hooks to notice when a session ends. That belongs to the capture
  pipeline (MYGIST-3). It is not a way to trigger a read, and it exists only
  in clients that have hooks.
- **Nothing else changes.** Hindsight, Mem0 and Graphiti describe how a
  memory's contents are organised. EverOS and Basic Memory keep memory in
  files a person can read. None of them changes how or when a tool is called.
- **One correction.** Screenpipe is not available under a permissive licence
  today. Its current licence is a commercial, source-available one. This is
  covered in the capture pipeline design.

## Finding 7: a conflict once a digest exists

With a digest in a repository, `get_context`'s instruction to "CALL THIS the
moment the conversation is about them" asks for a call that the file has
already answered. The file says not to load the persona again for what it
holds. The description stays as it is. It is at its character limit, and it
is right for clients that have no such file.

## Order of work, amended

The original list is history: its steps 1 to 6 are done. This replaces it.

1. Correct the status line of the original design. Done, alongside this
   review.
2. Fix `response_format`. (MYGIST-2, or an issue of its own.)
3. Confirm from a fresh session, and record the result in the original design.
   (MYGIST-2.)
4. Take the baseline from `/api/watchtower`, before MYGIST-1 ships.
   (MYGIST-2.)
5. Put the read trigger in the digest. This is delivered by MYGIST-1.
6. Two weeks after the digest is in use, read `/api/watchtower` again and
   compare it with the baseline. If `propose_update` and `search_context` are
   still rarely called, the next step is capture (MYGIST-3), not more text in
   a description. Renaming `get_context` stays declined, for the reasons in
   the original.

Steps 3 and 4 need access to the production instance and to a Claude Code
session on it, so they are for Liam.

## Decision for Liam

MYGIST-2 is titled "Tool-triggering rewrite", and there is nothing to rewrite.
Either:

- close it as done on 2026-08-16, and track steps 2 to 4 separately; or
- re-scope it to "verify and measure", covering steps 2 to 4.

Recommendation: re-scope it. All three steps are small, and the history stays
in one place.

## Amendment, 2026-12-11: the export is not an instruction file

Later the same day, Liam decided that a repository's instruction files are
the wrong home for persona content, and that MyGist stays MCP-first. The
persona digest for `AGENTS.md` is superseded by a personal Markdown export:
`2026-12-11-persona-export-design.md`.

- **Finding 6, second bullet, and all of Finding 7** described a file that
  MyGist would place in a repository's instruction file. MyGist will not do
  that, so neither describes anything planned.
- **What still holds.** An agent that reads the export needs no `get_context`
  call for what the file already says, and the export says so in its last
  paragraph. A user may still put the file wherever they like, including an
  instruction file. That is their choice, and MyGist does not design for it.
- **Steps 5 and 6 of the order of work become:**
  5. The read trigger is in the last paragraph of the export. This is
     delivered by MYGIST-1.
  6. Two weeks after the export is in use, read `/api/watchtower` again and
     compare it with the baseline. The rest of that step is unchanged.
