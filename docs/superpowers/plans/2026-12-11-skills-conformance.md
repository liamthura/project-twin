# Skills conformance to Agent Skills — plan

Date: 2026-12-11
Status: planned, not implemented
Issue: MYGIST-11

**Goal:** The four skills in `backend/skills/` follow the Agent Skills format
exactly, so that a client gets the same skill whether it fetches one over MCP
or installs it as files.

**Architecture:** No new code paths. Each skill stays a directory with one
`SKILL.md`. `backend/skill_resources.py` keeps publishing them. The changes
are to the frontmatter, to the links between skills, and to the tests.

**Spec:** None. This is a plan, and the decisions are below.

## What the standard asks for

From https://agentskills.io/specification, read on 2026-12-11:

- A skill is a directory with a `SKILL.md`. `scripts/`, `references/` and
  `assets/` are optional.
- `name` and `description` are required in the frontmatter. `license`,
  `compatibility`, `metadata` and `allowed-tools` are optional.
- `name` is 1 to 64 characters: lowercase letters, numbers and hyphens, with
  no hyphen at either end and no double hyphen. It is the same as the
  directory name.
- `description` is 1 to 1,024 characters, and says what the skill does and
  when to use it.
- `compatibility` is at most 500 characters, and is for skills with
  environment requirements.
- A reference to another file is relative to the skill's own directory, and
  one level deep.
- The body is recommended to stay under 5,000 tokens, and the file under 500
  lines.

## Where the skills stand

| Requirement | Today | Change |
|---|---|---|
| `<name>/SKILL.md` | Yes, for all four | None |
| `name` matches its directory and follows the character rules | Yes. `discover()` in `backend/skill_resources.py` already refuses a mismatch | Add a test for the character rules |
| `description` present | Yes | Add a test for the length limit |
| `compatibility` | Absent | Add it to all four. Each needs a connection to a MyGist server. |
| `license` | Absent | Not added. The product's licence is undecided, and `PRODUCT.md` says not to state one. |
| `metadata` | Absent | Not added. There is nothing a client would use in it yet. |
| `allowed-tools` | Absent | Not added. The standard marks it as experimental. |
| References stay inside the skill | No. Three of the four skills link to a sibling with `../<name>/SKILL.md`. | Replace the links |
| Under 500 lines | Yes. The longest is 162 lines. | None |

The links between siblings are the one real gap. A link that leaves the
skill's directory works while the four skills sit side by side on a disk. It
breaks as soon as one skill is fetched on its own, which is what happens over
MCP and what `skill://` packaging assumes.

## Task 1: Frontmatter

**Files:**

- Modify: `backend/skills/mygist/SKILL.md`, `mygist-reading/SKILL.md`,
  `mygist-writing/SKILL.md`, `mygist-capture/SKILL.md`
- Modify: `backend/skill_resources.py` (`parse_frontmatter`)
- Test: `backend/tests/test_skill_resources.py`

- [ ] Write failing tests. For every skill directory:
  - `name` is 1 to 64 characters and matches `^[a-z0-9]+(-[a-z0-9]+)*$`.
  - `name` is the directory name.
  - `description` is 1 to 1,024 characters.
  - `compatibility`, where present, is 1 to 500 characters.
  - Every top-level key is one the standard defines.
- [ ] Make `parse_frontmatter` return an error for a top-level key that is not
  one the standard defines. `discover()` already fails loudly on a missing
  name or description, so an unknown key should fail the same way.
- [ ] Add one line to each skill:
  `compatibility: Requires a connection to a MyGist MCP server.`

## Task 2: Links between skills

**Files:**

- Modify: `mygist/SKILL.md`, `mygist-writing/SKILL.md`, `mygist-capture/SKILL.md`
- Test: `backend/tests/test_skills_match_the_tools.py`

- [ ] Change the test. Today it checks that every relative link between skills
  resolves. It should check two things instead: no link leaves its skill's
  directory, and every `skill://` address a skill names is one that
  `skill_resources.register()` publishes.
- [ ] Replace each sibling link. For example
  `[mygist-reading](../mygist-reading/SKILL.md)` becomes
  `[mygist-reading](skill://mygist/mygist-reading/SKILL.md)`. The visible
  text stays the skill's name, so a reader without MCP can still find it.

## Task 3: README

**Files:**

- Modify: `backend/skills/README.md`

- [ ] Add one sentence under "Installing": the layout follows the Agent
  Skills standard, so a client that understands that format can read the
  directory as it is.

## How skills are served over MCP

No change in this work.

- Each `SKILL.md` stays a static resource at
  `skill://mygist/<name>/SKILL.md`, with `skill://index.json` beside them.
  They stay public and marked for assistants, as `backend/skill_resources.py`
  describes.
- The MCP skills extension adds `skills/list` and `skills/get`. It needs
  protocol 2026-07-28. The pinned FastMCP and MCP versions stop at
  2025-11-25, and the lean context reads design already schedules that upgrade
  as a spec of its own. When it happens, these same directories are what the
  extension serves.
- To check at that point: that the address the extension uses for a skill has
  the shape MyGist publishes today. The lean context reads design says it
  does. That was not re-checked for this plan.

## What does not change

- **Triggers stay in the tool descriptions.** The guards in
  `backend/tests/test_tool_descriptions.py` stay as they are.
- **`instructions` stays a hint.** It points at the skills and carries
  nothing that exists only there.
- **Each skill's `description` keeps its trigger phrases.** Under the
  standard, a client loads the name and description of every skill at
  start-up, so those phrases are useful in a third place.
- **No skill needs `scripts/`, `references/` or `assets/`.** Each is short
  enough to load whole.

## Verification

- `cd backend && python -m pytest -q tests/test_skill_resources.py
  tests/test_skills_match_the_tools.py tests/test_tool_descriptions.py`
- The standard links a reference validator, `skills-ref`. Run it once by hand
  over the four directories, if it is easy to install, to confirm that the
  in-repo tests agree with it. It is not added to CI, because that would be a
  new dependency for checks the tests already make.
- In a client that reads MCP resources: fetch `skill://mygist/mygist/SKILL.md`
  and follow a link to a sibling. The sibling's address should be the one
  the link names.

## Order of work

1. Task 1: the frontmatter tests, then the `compatibility` line.
2. Task 2: the links, with the changed link test.
3. Task 3: the README sentence.

One small release. No migration, and no change to a tool description.
