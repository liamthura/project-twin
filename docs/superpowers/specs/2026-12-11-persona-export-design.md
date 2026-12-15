# Persona export (`NAME.md`) — design

Date: 2026-12-11
Status: approved (2026-12-15), ready for implementation
Issue: MYGIST-1 (Phase 0: auto-trigger)
Supersedes: `2026-12-11-agents-md-exporter-design.md`

## Why

MyGist stays MCP-first. A connected assistant reads the persona when it needs
it, and that is the right way for a tool to get someone's context.

A server is not always there. A person also wants to take their persona
somewhere MyGist is not connected: a new assistant, a tool that has never
heard of MCP, or their own notes. Today the only thing they can take is the
backup zip, which is for restoring. It is JSON with storage keys, and nobody
reads it.

This design adds a second way out: one Markdown file, named after the user,
that holds what they choose to put in it. It follows the first product
principle, "The persona travels", and the fourth, "The data is legible and
leaveable".

Success looks like this. In under a minute, a user produces `LIAM.md` at the
detail level they want, gives it to an assistant that has never heard of
MyGist, and is answered in their own voice.

## What was kept, and what changed

The superseded design put a copy of the persona in a repository's
instruction file. On 2026-12-11 Liam decided that is the wrong home for
persona content. This design keeps what did not depend on that home, and
drops the rest.

| Kept | Dropped |
|---|---|
| A fixed list of fields, so nothing reaches the file by accident | The marked block inside `AGENTS.md` |
| The list of what is never exported | The one-line bridge from `CLAUDE.md` |
| The check for text that looks like a credential | Everything about repositories: sharing, history, forks |
| A budget for each level, with a fixed order for leaving things out | |
| Rendered from stored fields, with no model involved | |
| Produced only when the user asks for it | |
| Two equal ways to get it: the app, and an assistant | |

## What was checked

All in the repository, on 2026-12-11.

- Export lives in Settings → Data: `frontend/src/components/settings/
  DataPanel.jsx`, "Export backup".
- Alternate ways of reading the persona are MCP resources under `mygist://`,
  gated by `persona:read` (`backend/mcp_scopes.py`).
- A single read result is capped at 32,000 characters (`RESULT_BUDGET_CHARS`
  in `backend/server.py`). When a result is too large, `_fit_budget` shortens
  the largest list first, in three steps, and reports every cut under
  `trimmed`. `get_raw` is exempt, because it is the export surface.
- There are five scopes: `minimal`, `professional`, `personal`, `learning`
  and `full`. Each section says what it contributes to each one in its own
  pack (`backend/section_packs/*/manifest.json`).
- The file name is stored with the other settings, in the same per-user
  blob that holds which sections are enabled (`backend/settings_store.py`).
- **A gap the review found.** `response_format` is where the trigger phrase
  "always give me X first" sends a proposal, but no scope returns it. Only
  `full` and `get_raw` do. `ALWAYS_ON` in `backend/sections.py` leaves it
  out. The fix is described in `2026-12-11-tool-triggering-review.md`, and it
  comes before this work. This was found by reading the scope code and
  running its logic over the real manifests, not on a running server.

## Constraints

- **The file is a copy.** The persona changes and the file does not. The
  server cannot write it, cannot refresh it, and cannot know where it went.
- **The file is meant to be given away.** That is its purpose, so what it
  holds matters at every level, and more so at the larger levels.
- **The small levels are cheap to use again and again.** They may be pasted
  into every conversation, so they have to stay small.
- **Nothing lands without the user.** This is a read, so the approval
  boundary is not crossed. The user still approves what leaves the server, by
  seeing the text before it is copied or downloaded.
- **No telemetry.** The server keeps no record of an export.
- **Claims cite sources.** The docs page for this feature names the files
  that prove it.

## Decisions taken

1. **One Markdown document, named after the user.** The default is the user's
   first name in capitals, as in `LIAM.md`. The user can change the name.
   The file is not tied to any agent's conventions. Where it goes is the
   user's business.
2. **Four levels, each containing the one before it.** They are Minimal,
   Standard, Professional and Full. One document has all four, and each level
   is a stopping point.
3. **It is rendered, not written.** A fixed template fills in stored fields.
   No model is involved, nothing is summarised, and nothing is inferred.
4. **It is produced on demand.** Never when a proposal is approved, never on
   a schedule, and never by the server on its own.
5. **Two equal ways to get it.** The web app offers Copy and Download. A
   connected agent fetches the same text from MyGist.
6. **The instance address is not in the document.** It names the server as
   `mygist`, which is the name MyGist's own install steps use.

## Design

### 1. The file name

- The user sets it in Settings → Data. The box is prefilled with the first
  word of `preferred_name`, or of `name`, in capitals, followed by `.md`.
- A name is kept only if it is 1 to 64 characters long, ends in `.md`, and
  uses letters, digits, hyphens, underscores and dots. A name with a slash or
  any other character is refused, with a message saying what is allowed.
- With no name on the persona, the default is `MYGIST.md`.
- The name is stored in the settings blob as `export_filename`, and is sent
  with `PUT /api/settings`. Leaving it out of a request leaves it unchanged.

### 2. The four levels

Each level contains everything in the level above it, and adds more.

| Level | For | Built from | Budget |
|---|---|---|---|
| Minimal | Pasting into a conversation | A fixed list of fields | 2,000 characters, 25 lines |
| Standard | Giving to an assistant that will work with the user for a while | A fixed list of fields | 4,000 characters, 40 lines |
| Professional | A working record: jobs, education, skills, projects | The `professional` scope | 32,000 characters |
| Full | Everything about the user that MyGist may export | Every enabled section | None |

**Minimal** holds four things:

| Line | Stored field | Kept to |
|---|---|---|
| Call them | `profile.preferred_name`, or `profile.name` | one name |
| Role | `profile.current_role` | one line |
| About | `profile.bio` | one line |
| How to write for them | `preferences.communication.default.tone`, then `.detail_level`, then `.locale` | one line each |
| | `preferences.response_format[]` | 5 lines |

The locale line appears only when the locale is not the pack's default.

**Standard** adds:

| Line | Stored field | Kept to |
|---|---|---|
| Based in | `profile.location` | one line |
| Stack | `preferences.code_style.preferred_languages`, `.frameworks`, `.tools` | 6 of each |
| More lines under "How to write for them" | `preferences.response_format[]` | 8 lines in total |
| Likes and dislikes | `preferences.likes_dislikes[]`, split by `stance` | 6 likes, 6 dislikes |
| How they like to learn | `preferences.learning_style.preferred[]`, then `.avoid[]` | 4 of each |
| On their mind | `projects.top_of_mind[].idea` | 3 lines |

**Professional** adds the working record: organisation, languages, work
history, education, domains with their level, projects, goals and inventory.
Each entry is printed in full. The data is what the read path returns for
`get_context(scope="professional", detail="full")`, with the fields in the
next section removed.

**Full** adds every other enabled section, each entry in full: hobbies,
interests, personality traits, values, wellness, mood overrides, mental tabs,
the learning log, media and aesthetics.

Three rules decide what each level holds:

- **Identity starts small.** Minimal is limited to what the `minimal` scope
  carries about the person. Location joins at Standard, and organisation and
  languages at Professional.
- **The small levels hold what tells an assistant how to behave.** This is
  why they have `response_format`.
- **Goals are in Professional, not in Standard.** A goal is often private,
  and Standard is the level most likely to be pasted into a conversation.

### 3. What is never exported

| Never exported, at any level | Why |
|---|---|
| Anything from `circle` | Other people. Their names and notes are third-party data, and this file is meant to be given away. |
| Contact details (`profile.contact`) | Email addresses and links are not needed by an assistant, and are easy to harvest. |
| Nationality | It says nothing about how to work with someone, and it is close to sensitive. |
| The instance address, a username, a token | The file is not a way in. |
| Any section the user has turned off | The export follows `settings_store.enabled_sections()`, as every read does. |
| A value equal to the pack's default | A default is not something the user said. |
| A credential | See "Credentials" below. |

The backup zip is not affected. It still holds everything, including the
sections listed here, because it is for restoring.

### 4. The document

The Standard level, with values from the persona the docs use as their
example:

```markdown
<!-- MyGist export: LIAM.md, standard, 11 December 2026 -->
# Liam

Written by MyGist on 11 December 2026 from Liam's persona, at the standard
level. It is a copy, so it can be out of date.

## At a glance

- **Call them** Liam.
- **Role**: Backend developer at Acme.
- **About**: I build small tools for people who live in AI assistants all day.
- **How to write for them**:
  - Short answers, code first and explanation after.
  - Lead with the recommendation; list alternatives only if I ask.

## Working with them

- **Based in**: Manchester.
- **Stack**: Python; Postgres; Docker.
- **Likes** dry humour. **Dislikes** unsolicited sales tone.
- **How they like to learn**: worked examples before theory. Not video tutorials.
- **On their mind**: Solterra, a solar output tracker.

The rest of Liam's persona is in MyGist. If the `mygist` MCP server is
connected, `search_context` and `get_entity` read it, and `get_context`
gives an overview. This copy does not need to be read again for what it
already says.
```

What is fixed:

- **The first line is a comment** naming the file, the level and the date. A
  person reading the file does not see it. An agent that fetches the document
  over MCP reads the file name from it.
- **The title is the user's name**, followed by one sentence with the date and
  the level. The date is in the form the app uses, and it tells a reader that
  the copy may be old.
- **Minimal stops after "At a glance".** Standard stops after "Working with
  them". Professional adds one section for each part of the working record.
  Full adds the rest.
- **The last paragraph** is present at every level. It says where the rest of
  the persona is and how an assistant can read it.

The wording of the fixed text may be tuned while it is built. The structure
and the rules in this section are fixed.

### 5. Rules for the small levels

- **Absent means absent.** A field that is empty or missing produces no line.
- **Whole or not at all.** A value is included if it is 300 characters or
  fewer, and left out if it is longer. Nothing the user wrote is cut short.
- **Lists keep their first items**, in stored order. The rest are counted on
  the same line.
- **Polarity survives.** Likes and dislikes are never merged, and a dislike
  never appears without its label.
- **One value, one line.** Line breaks inside a value become spaces. So a
  value cannot start a heading, a list, a table or a code block.
- **Markup is made inert.** A value cannot open or close an HTML comment and
  cannot change the structure of the document. The renderer escapes Markdown
  control characters and `<`.
- **The user's words are otherwise unchanged.**

### 6. Sections at the larger levels

- Each section is a second-level heading, with the title the editor gives it.
- Each entry starts with its title in bold. Its fields follow as labelled
  lines, and an empty field is left out.
- Ids, timestamps and link bookkeeping are not printed. Where the read path
  marks an entry as stale, one line says so.
- Fields that are never exported are removed before rendering.

### 7. Budgets, and how a large persona degrades

**Minimal and Standard.** If a level is over its budget after the limits in
section 2, whole lines are dropped in this order, until it fits:

1. On their mind
2. How they like to learn
3. About
4. Likes and dislikes
5. Stack
6. Based in
7. Role
8. The lines under "How to write for them", longest first

The date and "Call them" are never dropped. Step 8 is what makes the budget
hold whatever the persona holds. Each dropped line is named in one last line
before the closing paragraph, such as "Left out to keep this short: on their
mind, how they like to learn". Nothing is cut without being said.

**Professional.** The read path already shortens a result to fit 32,000
characters, and reports every cut under `trimmed`. The export prints that
report as its last line. There is no second set of rules to keep in step.

**Full.** Nothing is shortened. A level called Full that left things out
would be misnamed. It has the same exemption as `get_raw`.

### 8. Credentials

The persona has no field for a secret, but a person can paste one into the
text of another field.

The renderer checks the finished document against a short list of patterns
for things that look like credentials: a MyGist token (`mg_` followed by a
long random part), other token prefixes in common use, access-key ids, and
private key headers. The list is in one module,
`backend/secret_patterns.py`, and holds only patterns that are almost never
false alarms.

If a pattern matches, nothing is rendered. The route answers with the field
that matched and never with the text that matched. The app says: "This looks
like it contains a password or a key, so MyGist will not export it. Remove it
from About in the editor."

### 9. Staying approved

| The user approves | Because |
|---|---|
| What leaves the server | The app shows the whole document for the chosen level before Copy and Download. |
| Where it goes | The server never writes a file. The user copies or downloads it. |
| What is in it | Every value was already in the persona, and the renderer adds none of its own. There is no model in the renderer and no summary. |
| How much is in it | The user picks the level. Each level is a fixed list of fields. A new section pack does not reach Minimal or Standard until someone writes a line for it. |

An agent that fetches the export over MCP writes the file itself, if the user
asks it to. The user approves that copy by asking for it.

### 10. In the app

Settings → Data gains a row under "Export backup":

> **Export as Markdown**
> A copy of your persona as one Markdown file, at the detail level you
> choose. Give it to an assistant or a tool, or keep it with your notes.
>
> File name: `LIAM.md`
> Level: Minimal · Standard · Professional · Full
> **Preview**

Standard is selected to begin with. The preview shows the document for the
chosen level, its size in characters, and one line: "This is a copy. It does
not update itself, so export it again when your persona changes." It offers
Copy and Download.

When the persona has nothing to put in the file, the preview says: "Fill in
Profile and Preferences in MyGist first", with links to both.

### 11. API and resource

| Surface | Returns |
|---|---|
| `GET /api/export/persona?level=minimal` | `{filename, level, text, chars, lines, rendered_on}` |
| `PUT /api/settings` | Accepts `export_filename` |
| `mygist://export/{level}` | The text, as `text/markdown` |

- `level` is one of `minimal`, `standard`, `professional` and `full`. Any
  other value is a `400` that lists the four.
- Both ways of reading need `persona:read`. The route gets it from the rule
  that every `/api` GET needs it (`backend/scopes.py`). The resource is
  covered by the checks that already guard `mygist://` addresses in
  `backend/mcp_scopes.py`.
- The route sends `Cache-Control: no-store`, as every `/api` response does.
- A credential-like value is a `422` with `{error: "credential_like_text",
  field: "profile.bio"}`.
- The resource is a template with one parameter, so it registers in the same
  way as the two `mygist://` templates that already exist.
- The export is not a scope of `get_context`. That tool returns persona data
  as JSON, not a document, and its description is close to the 2,048-character
  limit.

### 12. Docs

- A new page, `docs-site/content/docs/use/export.mdx`: the four levels, how
  to set the file name, how to export and refresh, and what is never
  exported.
- `privacy.mdx` ("Your persona") gains a paragraph on copies the user
  exports.
- `faq.mdx` gains "What is in the Markdown export, and what is the difference
  from the backup?".
- `reading.mdx` lists `mygist://export/{level}` in its table of resources.
- A changelog entry.

## Out of scope

| Not doing | Why | When |
|---|---|---|
| Other formats, such as PDF or plain text | Markdown is readable by people and by every assistant. | When someone asks for one. |
| Per-field switches | Four reviewed levels are safer than a set of decisions for each user. | When someone asks for a field the levels leave out. |
| An export written by a model | A summary is not the user's own words, and it would have to go through the review queue. | Never. |
| A command-line tool | The repository has no way to distribute a user-side tool. An assistant with the resource can fetch the file. | If assistants prove unreliable at it. |
| A reminder that a copy is stale | The server cannot know where copies went. The date in the file is the one honest signal. | Never, unless copies are registered with the server. |

## Risks

| Risk | Why it matters | Answer |
|---|---|---|
| A stale copy | An assistant follows a preference the user has changed. | The date is in the file. The docs say to export again when the persona changes. |
| A larger level is given away carelessly | Professional and Full hold much more about the user than Minimal. | Each level is a deliberate choice, the preview shows the whole document and its size, and the docs say what each level adds. |
| A value that reads like an instruction | A user may put the file where an agent treats it as instructions. | Values stay on one line and cannot change the document's structure. The user approved every value. |
| A secret is pasted into a field | It would be given to every assistant that reads the file. | The credential check refuses to render the document. |
| Cost when the file is attached to every conversation | A large file uses context in sessions that never needed it. | The small levels have small budgets. |
| One level's content drifts into another | A reader who trusts "Minimal" to be small would be misled. | A test checks that every line of a smaller level is in the next level up, and that the budgets hold. |

## Testing

In `backend/tests/test_persona_export.py`, against the test database the
suite already uses.

**What is in each level, and what is not:**

- A persona with a unique marker value in every field of every section. The
  markers for `circle`, contact details, nationality, the instance address and
  every disabled section are absent from all four levels.
- Each row of the tables in section 2, one test per row.
- Minimal and Standard hold no goal, work history or education entry.
- Professional holds them.
- Every line of each level's text is in the text of the level above it.

**Rules:**

- A default value is not rendered, and a set one is.
- A 301-character value is left out and counted. No value appears cut short.
- A list keeps its first items and reports how many are missing.
- A dislike never appears without its label.
- These values, placed in the bio, leave the structure of the document
  unchanged: a line break, a leading `#`, a leading `-`, backticks, `<!--`,
  `-->`, a fenced code block and a table row.
- The same persona and the same date give the same bytes.

**Budgets:**

- A synthetic persona with every value at its largest stays at or under the
  budget of each level that has one, and names what it left out.
- Professional prints what the read path reports under `trimmed`.
- Full is never shortened.

**Credentials:**

- Each pattern in `backend/secret_patterns.py`, placed in the bio, gives a
  `422` that names the field and does not repeat the value.

**File name:**

- The default is built from the persona.
- A name with a slash or another refused character is not saved, and the
  settings answer with what is allowed.

**Surfaces:**

- `GET /api/export/persona` needs `persona:read`, and sends
  `Cache-Control: no-store`.
- One user's export never contains another user's marker value.
- `mygist://export/standard` returns the same text as the route for the same
  user and level.
- It is refused without `persona:read`.
- The existing checks that every `mygist://` address named in a skill is
  registered, and that every tool description is at or under 2,048
  characters, still pass.

**In the app:**

- The preview shows the text the route returned for the chosen level.
- Changing the level changes the preview.
- Copy uses the file name the user set.
- The credential message names the field.

**End to end:**

1. Export at Standard and give the file to an assistant with no MyGist
   connection. Ask a question whose answer should follow a preference that is
   in the file, and check that it does.
2. Export at Full and check that every enabled section is present.
3. From an assistant connected to MyGist, fetch `mygist://export/minimal` and
   check that the text matches the app's.
4. Record what happened under "What the check showed" in this document.

## Order of work

1. **Fix the `response_format` gap.** It is tracked separately, and it comes
   first because Minimal and Standard both show that field.
2. **Take a baseline.** Record the per-tool counts in `/api/watchtower` before
   the export exists, as described in `2026-12-11-tool-triggering-review.md`.
3. **The renderer and the credential check (MYGIST-1).**
   `backend/persona_export.py` and `backend/secret_patterns.py`, with their
   tests. No HTTP yet.
4. **The route and the setting (MYGIST-1).** `GET /api/export/persona`, and
   `export_filename` in `PUT /api/settings`.
5. **Settings → Data (MYGIST-1).** The file name, the level, the preview,
   Copy and Download.
6. **`mygist://export/{level}` (MYGIST-1).** Add a paragraph to
   `backend/skills/mygist-reading/SKILL.md`.
7. **Docs (MYGIST-1).** The new page and the edits in section 12.
8. **The end-to-end check.** Record the result in this document.

Steps 3 to 7 ship together as one release.

## Decisions for Liam (resolved 2026-12-15)

Both recommended defaults were approved by Liam on 2026-12-15; no changes to
the design above were needed.

1. **What Standard means — resolved (2026-12-15).** Standard is the short,
   reviewed profile defined in section 2 (who the user is, how to write for
   them, their stack and what is on their mind), not an index of the whole
   persona. This keeps Standard nested between Minimal and Professional.
2. **Should Full include Circle and contact details? — resolved (2026-12-15).**
   No. `circle` and contact details (`profile.contact`) remain never exported
   at any level (section 3), because the file is meant to be given away; the
   backup zip continues to hold both.

## What the check showed

Checked against production on 2026-12-15 via the owner's signed-in browser
session (commit `593f193`, app v0.4.5). The `/api/watchtower` baseline taken
at the same time is recorded in `2026-12-15-watchtower-baseline.md`.

- **Deployment and auth boundaries.** Production is deployed and healthy at
  commit `593f193` (v0.4.5): `/health` returns `200`, `/api/instance` reports
  `593f193`, and unauthenticated requests to `/api/export/persona` and
  `/api/watchtower` return `401`.
- **Export API (`GET /api/export/persona`).** All four levels return `200`
  with `Cache-Control: no-store` and filename `LIAM.md`:
  - `minimal`: 760 characters
  - `standard`: 2,034 characters
  - `professional`: 18,669 characters
  - `full`: 123,651 characters
  An invalid level returns `400` listing the four valid levels. No `circle`
  or contact markers appear in any level, and `response_format` preferences
  render under "How to write for them" in Standard.
- **Settings → Data UI.** "Export as Markdown" renders with default file name
  `LIAM.md`, and switching the preview between Minimal (760), Standard
  (2,034), and Full (123,651) matches the API character counts.
- **Still remaining:**
  - End-to-end step 1: give the Standard export to an assistant with no
    MyGist connection and confirm it follows a preference from the file.
  - End-to-end step 3: fetch `mygist://export/minimal` from a connected
    assistant and confirm parity with the app output.
  - MYGIST-2 fresh-session Claude Code tool-description check (owner on Mac).
