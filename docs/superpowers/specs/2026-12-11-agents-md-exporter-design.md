# Persona digest for AGENTS.md — design

Date: 2026-12-11
Status: superseded on 2026-12-11, before it was built. The export is now a
personal Markdown file named after the user. See
`2026-12-11-persona-export-design.md`, which carries forward what still
applies from this document.
Issue: MYGIST-1 (Phase 0: auto-trigger)

**Why it was superseded.** On 2026-12-11 Liam confirmed that a repository's
instruction files are the wrong home for persona content, and that MyGist
stays MCP-first. Nothing below was implemented.

## Why

MyGist is pull-only. An MCP server runs when a client calls it, and a client
calls it when the question makes the tool obvious. So the persona is often
never read. The assistant answers from general knowledge, in a voice it never
checked, and nobody notices, because a fluent answer draws no correction.
`docs-site/content/docs/use/faq.mdx` puts it under "The assistant doesn't
seem to know anything about me": "Many clients only call tools when the
question makes it obvious."

The tool-triggering design of 2026-08-16 moved every trigger into the tool
descriptions, which is the channel that reaches a model. It is still a
description the model has to act on.

Coding agents have a channel that needs no decision from the model at all.
Each one reads an instruction file at the start of every session, before the
first message. `AGENTS.md` is read natively by Codex, Cursor, GitHub Copilot,
Windsurf, Zed, Jules, Aider, goose, opencode, Warp, Gemini CLI and others. It
is stewarded by the Agentic AI Foundation under the Linux Foundation and used
by over 60,000 open-source projects (https://agents.md). Claude Code reads it
when the folder has no `CLAUDE.md`, and can be pointed at it with a one-line
import when the folder has one
(https://code.claude.com/docs/en/memory).

A short copy of the persona in that file reaches every coding session in a
repository with no tool calls at all. That is "Explain yourself once" made
literal for the clients that write code, and it follows the first product
principle: the persona travels.

The client's own answer to this problem is auto memory, which is kept on one
machine and stays inside one product. A copy in `AGENTS.md` is the portable
version of it.

Success looks like this. In a repository that carries the copy, a fresh
session answers in the user's voice and knows their stack without calling
`get_context`. When a task needs something the file does not hold, the agent
reads MyGist rather than guessing.

## What was checked

All on 2026-12-11.

**How Claude Code loads instruction files** (its memory documentation, above):

| The folder has | Claude Code reads |
|---|---|
| `AGENTS.md`, and no `CLAUDE.md` or `CLAUDE.local.md` in it or above it | `AGENTS.md` |
| `AGENTS.md` and a `CLAUDE.md` | The `CLAUDE.md` only |
| A `CLAUDE.md` that imports `AGENTS.md` with `@AGENTS.md` | Both, as one |

- Reading `AGENTS.md` directly needs Claude Code v2.1.277 or later, and does
  not work in every session (the first one after an upgrade, for instance).
  The import works in all of them, so it is the bridge to document.
- A symlink from `CLAUDE.md` to `AGENTS.md` also works, but Claude Code's
  Edit and Write tools refuse to write through a symlink, and Git on Windows
  checks a committed symlink out as a plain text file. So the import is
  preferred.
- A file imported or symlinked this way is loaded once, not twice.
- Claude Code advises keeping each instruction file under about 200 lines,
  because longer files "consume more context and reduce adherence". An import
  does not reduce the cost: the imported text is loaded with the file that
  names it.
- Instruction files are context, not enforced configuration.
- `@path` imports are expanded inside `AGENTS.md` too. A value that contains
  an `@` and a path can therefore pull another file into the context.
- Block-level HTML comments in `CLAUDE.md` are stripped before the text is
  given to the model.
- `/context all` lists the instruction files a session loaded.

**What the repository has today:**

- No user-side command exists. `backend/scripts/` holds operator scripts that
  run against `DATABASE_URL` (`sweep.py`, `backfill_search_index.py`), and
  `scripts/local-preview.sh` is for development.
- Export lives in Settings → Data: `frontend/src/components/settings/
  DataPanel.jsx`, "Export backup".
- Alternate ways of reading the persona are MCP resources under `mygist://`,
  gated by `persona:read` (`backend/mcp_scopes.py`).
- Every tool description is kept at or under 2,048 characters, where Claude
  Code cuts one off (`backend/tests/test_lean_reads.py`).
- A single read result is capped at 32,000 characters (`RESULT_BUDGET_CHARS`
  in `backend/server.py`).

**A gap the review found.** `response_format` is the target of the trigger
phrase "always give me X first" in `propose_update`'s description, and
`backend/skills/mygist-reading/SKILL.md` tells an agent to follow it. But no
scope returns it. `ALWAYS_ON` in `backend/sections.py` lists four preference
fields and leaves it out, a section scope of `preferences` uses the pack's
default keys, which do not include it, and the search index covers only
lists with ids (`backend/search_index.py`, `flatten_section`). An agent that
reads `minimal`, as every skill tells it to, never sees how the user wants
answers shaped. Only `full` and `get_raw` return it.

This was found by reading `_resolve_scope_fields` and running its logic over
the loaded manifests, not by calling `get_context` on a running server. It is
written up in `2026-12-11-tool-triggering-review.md`, and the fix comes before
this work (see Order of work).

## Constraints

- **The file is a boundary.** It is committed to a repository, which may be
  shared, public, forked or cloned. It is sent to a model provider at the
  start of every session in that repository. Treat it as a small, reviewed
  export, not as a dump of the persona.
- **The server cannot write it.** MyGist has no access to the user's disk, so
  it cannot create or refresh the file. A copy is a deliberate act by the
  user, or by an agent the user asked.
- **A copy goes stale.** The persona changes and the file does not. The server
  cannot know where copies went or how old they are.
- **Its cost is paid often.** A tool result is paid for once, when a client
  asks for it. This file is paid for at the start of every session in the
  repository, including sessions that have nothing to do with the user. It
  has to be small.
- **Nothing lands without the user.** This is a read, so the approval
  boundary is not crossed. But the file still needs the user's approval for
  what leaves the server, and for where it goes.
- **No telemetry.** Rendering is not reported, and the server keeps no record
  of a copy.
- **Claims cite sources.** The docs page and any copy about this feature name
  the files that prove it.

## Decisions taken

1. **`AGENTS.md` is the canonical file.** It is the one file that every
   coding agent in the list reads. `CLAUDE.md` is a bridge to it: a single
   `@AGENTS.md` line. MyGist never writes over an existing `CLAUDE.md`.
2. **The digest is a marked block inside the project's `AGENTS.md`.** It is
   not the whole file, because most projects have their own instructions
   there. It is not a separate file that `AGENTS.md` imports, because imports
   inside `AGENTS.md` are not expanded by every agent that reads the file.
3. **It is rendered, not written.** A fixed template fills in stored fields.
   No model is involved, nothing is summarised, and nothing is inferred. The
   same persona on the same day always produces the same bytes.
4. **One fixed profile.** It holds what a coding agent needs at the start:
   how to address the user, their role, their stack, and how they want
   answers written. There are no per-field switches, and the digest has no
   editing surface of its own. To change the file, change the persona.
5. **It is produced on demand.** Never when a proposal is approved, never on
   a schedule, and never by the server on its own.
6. **Two ways to get it.** The web app shows the exact text and offers Copy
   and Download. A connected agent can fetch the same text from MyGist as the
   resource `mygist://digest`. There is no command-line tool in this version.
7. **It has its own small budget:** 4,000 characters and 40 lines. Anything
   left out to meet it is named in the file.
8. **The instance address is not in the file.** The file names the server as
   `mygist`, which is the name MyGist's own install steps use.

## Design

### 1. What the digest holds

The renderer reads an allow-list of stored fields and nothing else. Each row
of this table is one line of code in the renderer.

| Line in the file | Stored field | Kept to |
|---|---|---|
| Call them | `profile.preferred_name`, or `profile.name` if that is empty | one name |
| Role | `profile.current_role` | one line |
| About | `profile.bio` | one line |
| Stack | `preferences.code_style.preferred_languages`, `.frameworks`, `.tools` | 6 of each |
| How to write for them | `preferences.communication.default.tone` | one line |
| | `preferences.communication.default.detail_level` | one line |
| | `preferences.communication.default.locale` | only when it is not the pack's default |
| | `preferences.response_format[]` | 8 lines |
| | `preferences.likes_dislikes[]`, split by `stance` | 6 likes, 6 dislikes |
| How they like to learn | `preferences.learning_style.preferred[]`, then `.avoid[]` | 4 of each |
| On their mind | `projects.top_of_mind[].idea` | 3 lines |

Three rules decide what is in the table:

- **Identity is limited to what `minimal` carries**, minus `location`, which a
  coding agent has no use for. `organisation`, `nationality`,
  `languages_spoken` and contact details are left out.
- **Preferences are the ones that tell an agent how to behave.** This is why
  the digest has `response_format`, which no scope returns today.
- **Nothing about other people, health or moods, and nothing that is a log.**

### 2. What is never in the file

| Never included | Why |
|---|---|
| Anything from `circle` | Other people. Their names and notes are third-party data, and a repository is the wrong place for it. |
| Contact details (`profile.contact`) | Email addresses and links are collected by bots from public repositories. |
| Location, nationality, organisation, languages | Not needed to write code for someone, and together they identify a person. |
| Goals | Often private, sometimes about leaving a job. |
| Mood overrides | They apply to a moment, and a file cannot see the moment. |
| Lifestyle and wellness | Hobbies, values, sleep and stress are private and irrelevant here. Sleep and stress are also close to health data. |
| Learning log, mental tabs, projects in detail, media, inventory, aesthetics | A log or a long list. The agent reads these from MyGist when a task needs them. |
| The instance address, a username, a token | The file is not a way in. |
| Any section the user has turned off | The digest follows `settings_store.enabled_sections()`, as every read does. |
| A value equal to the pack's default | A default is not something the user said. |
| A credential | See "Credentials" below. |

### 3. The shape of the block

The target text, with values from the persona the docs use as their example:

```markdown
<!-- mygist:start v1 -->
## About the user

This is a copy of part of the user's MyGist persona, made on 11 December 2026.
It can be out of date. Where a line says "I", the user is speaking: follow it.

- **Call them** Liam.
- **Role**: Senior backend developer.
- **About**: I build small tools for people who live in AI assistants all day.
- **Stack**: Python, TypeScript; FastAPI, Next.js; Docker, Postgres.
- **How to write for them**:
  - Short answers, code first and explanation after.
  - In British English.
  - Lead with the recommendation; list alternatives only if I ask.
  - Likes dry humour. Dislikes unsolicited sales tone, jargon.
- **How they like to learn**: worked examples before theory. Not video tutorials.
- **On their mind**: a solar output tracker called Solterra.

Goals, projects in detail, people, decisions and history are not copied here.
When a task depends on one of those, do not guess. If the `mygist` MCP server
is connected, use `search_context` and then `get_entity` to read it, or
`get_context` for an overview. You do not need to read the persona again for
anything written above. If the user asks for something that differs from this
copy, do what they ask. To refresh the copy, fetch `mygist://digest` from the
same server and replace what is between the two marker lines.
<!-- mygist:end -->
```

What is fixed:

- **The two marker lines.** Everything MyGist writes sits between them. A
  refresh replaces that region and nothing else, so the project's own
  instructions are never touched. The template version is in the first
  marker, for people and for later tooling.
- **The date**, in the form the app uses ("11 December 2026"). It is visible
  to the agent as well as the person, because the agent is the one that has
  to know the copy may be old.
- **One second-level heading**, which belongs to the block.
- **The last paragraph**, which does four jobs. It says what is missing. It
  says how to read the rest, which carries the trigger for `get_context`,
  `search_context` and `get_entity` into a channel that needs no tool list.
  It settles the conflict between a stale copy and a user's request. And it
  says how the copy is refreshed.

The wording of the fixed text may be tuned while it is built. The labels, the
markers and the rules in this section are fixed.

### 4. Rendering rules

- **Absent means absent.** A field that is empty or missing produces no line.
  The renderer never writes a placeholder.
- **Whole or not at all.** A value is included if it is 300 characters or
  fewer, and left out if it is longer. Nothing the user wrote is cut short,
  which is the rule `get_entity` already follows for one entry.
- **Lists keep their first items** in stored order, up to the number in the
  table. The rest are counted on the same line, as "Python, and 4 more in
  MyGist".
- **Polarity survives.** Likes and dislikes are never merged into one list,
  and a dislike never appears without its label. This is the rule behind
  `_STUB_KEEPS` in `backend/server.py`.
- **One value, one line.** Line breaks inside a value become spaces. So a
  value cannot start a heading, a list, a table or a code block.
- **Markup is made inert.** A value cannot open or close an HTML comment,
  cannot form an `@path` import, and cannot change the structure of the
  block. The renderer escapes Markdown control characters, `<` and `@`.
- **The user's words are otherwise unchanged.** They are not reworded,
  translated or shortened.

### 5. Budget and how a large persona degrades

`DIGEST_BUDGET_CHARS = 4_000` and `DIGEST_BUDGET_LINES = 40`.

This is much smaller than the 32,000-character cap on a read result, for the
reason in Constraints: a read result is paid for once, and this file is paid
for at the start of every session. It also shares the file, and the 200-line
guidance that comes with it, with the project's own instructions.

If the digest is over the budget after the per-field limits, whole lines are
dropped in this order, until it fits:

1. On their mind
2. How they like to learn
3. About
4. Likes and dislikes
5. Stack
6. Role
7. The lines under "How to write for them", longest first

The date and "Call them" are never dropped. Step 7 is what makes both limits
hold whatever the persona holds: with only those left, the file is the fixed
text and one name, which is well under a thousand characters and under
twenty lines.

Every dropped line is named in one last line, "Left out to keep this short:
on their mind, how they like to learn", and a dropped line that held several
items says how many. Nothing is cut without being said, which is the rule
`trimmed` follows on a read.

### 6. Credentials

The persona has no field for a secret, but a person can paste one into the
text of another field. A file in a repository is the worst place for it to
end up.

The renderer checks the finished text against a short list of patterns for
things that look like credentials: a MyGist token (`mg_` followed by a long
random part), other token prefixes in common use, access-key ids, and private
key headers. The list is kept in one module, `backend/secret_patterns.py`,
and holds only patterns that are almost never false alarms.

If a pattern matches, nothing is rendered. The endpoint answers with the
field that matched and never with the text that matched. The app says:
"This looks like it contains a password or a key, so MyGist will not export
it. Remove it from About in the editor." A false alarm is fixed by rewording
one field, which is why the field is named.

### 7. Staying approved

"Approved" here means five things, and each has a mechanism:

| It means | Because |
|---|---|
| Every value was already in the persona | The renderer reads stored fields and adds none of its own. The persona only changes through the editor, an import, or a proposal the user approved. |
| Nothing in the file was inferred | There is no model in the renderer and no summary. |
| The user saw the exact text first | The web app shows the whole block before Copy and Download. |
| The set of fields is small and fixed | It is the allow-list in section 1. A new section pack, or a new field in an old one, does not reach the file until someone writes a line for it. |
| Exporting is always a deliberate act | The server never writes the file and never schedules it. Approving a proposal does not trigger it. |

An agent that fetches `mygist://digest` writes the file itself, so the user
approves that copy by asking for it and reading the difference in the
repository. The description of the resource tells the agent to write the text
between the markers exactly as it arrived.

### 8. The two ways to get it

**In the app.** Settings → Data gains a row under "Export backup":

> **Export for coding agents**
> A short copy of who you are and how you like answers written, for the
> `AGENTS.md` file in a repository. Coding agents read that file at the start
> of every session, so they know how to work with you without calling MyGist.
> **Preview**

The preview shows the block as it will be written, with one warning above it:
"Anyone who can read the file can read this. Put it only in a repository you
are happy for it to be seen in." It offers:

- **Copy**, for a repository that already has an `AGENTS.md`.
- **Download AGENTS.md**, a new file holding only the block, for one that
  does not.
- A short note for Claude Code users: "Claude Code reads `AGENTS.md` unless
  the folder also has a `CLAUDE.md`. If yours does, add this line at the top
  of that file", followed by `@AGENTS.md` and a Copy button.
- A link to the docs page.

When the persona has nothing to put in the file, Copy and Download are
replaced by: "Fill in Profile and Preferences in MyGist first", with links to
both.

**From an assistant.** A connected agent reads `mygist://digest`, a resource
that returns the same text as `text/markdown`. So "put my MyGist profile in
this repository's `AGENTS.md`" works in any client that can read resources.
This keeps the two doors equal: the assistant is not a second-class way to
get the export.

### 9. API and resource

| Surface | Returns |
|---|---|
| `GET /api/digest` | `{text, chars, lines, fields, rendered_on}`, or `{text: null, empty: true}` |
| `mygist://digest` | The text of `GET /api/digest`, as `text/markdown` |

- Both need `persona:read`. The route gets it from the rule that every `/api`
  GET needs it (`backend/scopes.py`). The resource is covered by the checks
  that already guard `mygist://` addresses in `backend/mcp_scopes.py`.
- `/api/digest` sends `Cache-Control: no-store`, as every `/api` response does.
- A credential-like value is a `422` with `{error: "credential_like_text",
  field: "profile.bio"}`.
- The digest is not a scope of `get_context`. That tool returns persona data
  as JSON, not a document, and its description is close to the 2,048-character
  limit.
- No tool description changes and no scope changes.

**To check before building.** The two existing `mygist://` resources are
templates with a parameter, so FastMCP cannot call them when it registers
them. `mygist://digest` is a fixed address. The pinned FastMCP version should
be checked for whether it calls a fixed resource once at start-up to work out
its type. If it does, the renderer would run with no user and fail at import.
FastMCP is not installed in the environment this design was written in, so
this was not checked. Pass the type explicitly, or register it as a template,
whichever the installed version needs.

### 10. Docs

- A new page, `docs-site/content/docs/use/agents-md.mdx`, covering: what the
  copy holds, how to export it, the line for Claude Code, how to refresh it,
  what is never in it, and how to remove it.
- The page says plainly that a repository keeps its history. Removing a fact
  from the persona does not remove it from old versions of the file, from
  forks or from clones. MyGist cannot do that for the user.
- `privacy.mdx` ("Your persona") gains a paragraph on copies the user exports.
- `faq.mdx` gains "What is in the AGENTS.md export?".
- `reading.mdx` lists `mygist://digest` in its table of resources.
- A changelog entry.
- The README roadmap line "Better auto-triggering (waiting on MCP client
  improvements)" no longer holds for coding agents once this ships.

## Out of scope

| Not doing | Why | When |
|---|---|---|
| A copy for the user's whole machine, such as Claude Code's `~/.claude/CLAUDE.md` | It fits "the persona travels" better than one file per repository: written once, never committed, one place to refresh. But each client has its own file and place, and only Claude Code's was checked today. The renderer does not depend on the target. | After the repository copy has been used for a while. A decision for Liam, listed below. |
| Per-field switches | One reviewed profile is safer than eleven decisions per user, and nothing in the persona needs a third editing surface. | When someone asks for a field the profile leaves out. |
| Other profiles, such as one for writing | No evidence of the need yet. | When a non-coding agent asks for one. |
| A digest written by a model, or any digest of the learning log | Summaries lost accuracy as the thing retrieved (LongMemEval and LoCoMo, cited in the lean context reads design), and a generated one would have to go through the review queue. | If an orientation layer is ever wanted. |
| A command-line tool to splice and refresh the block | The repository has no way to distribute a user-side tool, and a script would need a token on the machine. An agent with the resource can do the same job. | If agents prove unreliable at replacing the block. |
| A server-side reminder that a copy is stale | The server cannot know where copies went. The date in the file is the one honest signal. | Never, unless copies are registered with the server. |
| Managing an existing `CLAUDE.md` | It holds the project's own instructions. MyGist gives the one line and leaves the file alone. | Never. |
| Making `response_format` searchable | The search index covers lists with ids. Extending it is a change of its own. | When someone cannot find a preference by searching. |
| A fourth step on the Getting started card | The card has three steps that all end in the persona itself. A copy for coding agents only matters to someone who uses one. | When someone looks for the export and does not find it. |

## Risks

| Risk | Why it matters | Answer |
|---|---|---|
| A stale copy | The agent follows a preference the user has changed. | The date is in the file. The last paragraph says a request wins over the copy. Refreshing is one copy and paste, or one request to an agent. |
| The copy is seen by more people than intended | It is in a repository, in its history, in forks, and at a model provider. | The allow-list, the preview, the warning and the docs page. The user decides which repository. |
| A value that reads like an instruction | Anything in the file is treated as a project instruction in every session. | Values stay on one line and cannot change the block's structure. The user approved every value, which matters more once a digest exists. |
| Two channels disagree | The tool description says to load the persona first, and the file says there is no need to. | The last paragraph says not to load it again for what the file holds. The description is not changed. |
| The project's instructions and the user's preferences conflict | Both are in one file. | The digest holds how to write and who for, not coding conventions, so the two rarely meet. The docs advise adding the block at the end of `AGENTS.md`. |
| An agent writes more than the resource returned | The file would hold persona data outside the profile. | The resource says to write the text exactly. The difference is reviewed in the repository before it is committed. |
| A later release changes the template | A refresh changes more than the user expected. | The version is in the first marker and the change is in the changelog. The difference is visible in the repository. |
| Cost on every session | It is paid for in sessions that never needed it. | 4,000 characters and 40 lines at most. |

The effect on tool calls is measurable and one-sided. `/api/watchtower` counts
calls per client and per tool, so a fall in `get_context` calls from a client
working in a repository with the digest can be seen. A session that needed
nothing but the digest makes no call at all, which looks the same as a session
that never reached for MyGist. The server cannot tell those apart, so the
comparison is with a baseline taken before any copy existed.

## Testing

All in `backend/tests/test_digest.py`, against the test database the suite
already uses.

**What is in it, and what is not:**

- A persona with a unique marker value in every field of every section. The
  markers for `circle`, contact details, location, nationality, organisation,
  goals, mood overrides, lifestyle, wellness, the learning log, media,
  inventory and aesthetics are absent from the text.
- Each row of the table in section 1, one test per row.
- A default value is not rendered, and a set one is.
- A disabled section contributes nothing.

**Rules:**

- A 301-character value is left out and counted. No value appears cut short.
- A list keeps its first items and reports how many are missing.
- A dislike never appears without its label.
- These values, placed in the bio, leave the structure of the block unchanged:
  a line break, a leading `#`, a leading `-`, backticks, `@AGENTS.md`,
  `@~/.ssh/id_rsa`, `<!--`, `-->`, a fenced code block and a table row.
- There is exactly one start marker, one end marker and one heading.
- The same persona and the same date give the same bytes.

**Credentials:**

- Each pattern in `backend/secret_patterns.py`, placed in the bio, gives a
  `422` that names the field and does not repeat the value.
- A clean persona gives a `200`.

**Budget:**

- A synthetic persona with every value at its largest stays at or under
  4,000 characters and 40 lines, and names what it left out.
- The same persona with every optional line still over the budget keeps the
  date and "Call them".

**Surfaces:**

- `GET /api/digest` needs `persona:read`, and sends `Cache-Control: no-store`.
- One user's digest never contains another user's marker value.
- `mygist://digest` returns the same text as the route for the same user.
- It is refused without `persona:read`.
- The existing check that every `mygist://` address named in a skill is
  registered covers the new one.

**In the app:**

- The preview shows the text the route returned.
- Copy and Download are replaced by the empty state when there is nothing to
  export.
- The credential message names the field.

**End to end:**

1. Put the file in a scratch repository and start a fresh Claude Code session
   there, with the MyGist server disconnected. Confirm with `/context all`
   that the file loaded. Ask a question whose answer should follow a
   preference that is in the digest, and check that it does.
2. Ask for something the digest does not hold, with the server connected, and
   check that the agent reads it from MyGist.
3. Repeat step 1 with Codex and with one other agent that reads `AGENTS.md`.
4. Record what happened under "What the check showed" in this document.

## Order of work

1. **Fix the `response_format` gap.** It is tracked separately. The digest
   shows a field that `get_context` should also return, and the read path
   should be right before a file draws attention to it.
2. **Take a baseline.** Record the per-tool counts in `/api/watchtower` for
   the coding clients before any digest exists. This is described in
   `2026-12-11-tool-triggering-review.md`.
3. **The renderer and the credential check (MYGIST-1).** `backend/digest.py`
   and `backend/secret_patterns.py`, with their tests. No HTTP yet.
4. **`GET /api/digest` (MYGIST-1).**
5. **Settings → Data (MYGIST-1).** The row, the preview, Copy, Download and
   the line for Claude Code.
6. **`mygist://digest` (MYGIST-1).** Check the start-up behaviour described in
   section 9 first. Add the paragraph to `backend/skills/mygist-reading/
   SKILL.md`.
7. **Docs (MYGIST-1).** The new page and the edits in section 10.
8. **The end-to-end check.** Record the result in this document.
9. **After two weeks of use.** Compare `get_context` calls with the baseline
   and record the result here.

Steps 3 to 7 ship together as one release.

## Decisions for Liam

1. **A copy for the whole machine.** Should the first version also write to a
   file that applies to every repository on the user's computer, such as
   Claude Code's `~/.claude/CLAUDE.md`? This design ships the repository copy
   only, because it is one standard file. The machine-level copy avoids
   committing personal context to each repository and needs refreshing in one
   place, so it may be the better default. It needs one path per client, and
   only Claude Code's was checked. Recommendation: ship the repository copy,
   then decide.
2. **The assistant's door.** `mygist://digest` is in the first version so that
   an assistant is not a second-class way to get the export. If agents prove
   unreliable at writing the block exactly, it can be dropped in favour of
   Copy in the app.
3. **`PRODUCT.md`.** It is the owner's document, so this design does not
   change it. It may want a sentence under "Positioning" saying that a user
   can export a fixed, small copy of the persona for coding agents.
