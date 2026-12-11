# Capture pipeline — design

Date: 2026-12-11
Status: designed, not implemented
Issue: MYGIST-3 (Phase 1: capture pipeline)

## Why

A durable fact reaches MyGist today only if the assistant the user is talking
to notices it and calls `propose_update` while it is busy with something else.
`docs-site/content/docs/use/capture.mdx` says how that goes: "Some do it
readily when asked. Some forget after a handful of turns. None do it
unprompted." Its advice is to ask at the end of a conversation. The README
roadmap has wanted "conversation history for pattern detection" for some
time.

The review queue is otherwise ready for more. Every proposal carries a reason
and a quote, repeats are counted, and a rejection is permanent. What is
missing is a source that notices things when nobody is asking it to.

This design adds that source and keeps every promise the product makes:

- nothing reaches the persona without the user approving it;
- no transcript is stored;
- nothing observes anything unless the user set it up on their own machine;
- there is no telemetry.

"Pattern detection" here means one thing: a claim about the user that turns
up in more than one conversation. The repeat count on a proposal already
counts repeats. This design makes it mean "seen in this many separate
sessions", and keeps the quote from each.

## What was checked

**Claude Code hooks** (https://code.claude.com/docs/en/hooks), on 2026-12-11:

- A hook is a command, an HTTP call, an MCP tool call, a prompt or a subagent
  that Claude Code runs at a fixed point in a session.
- Every hook receives JSON with `session_id`, `transcript_path`, `cwd` and
  `hook_event_name`. `transcript_path` is the conversation's own local
  record, which the client writes anyway.
- `Stop` fires after each turn and receives the assistant's last message.
  `SessionEnd` fires when a session ends, with a default timeout of 1.5
  seconds.
- A hook can run in the background, so it does not hold up the session. A
  command hook can start a process that outlives it.
- A hook of type `agent` runs a subagent that can use tools. Claude Code's
  documentation marks this type as experimental.
- Hook settings can live in a project's `.claude/settings.local.json`, which
  is not committed.

**claude-mem** (`thedotmack/claude-mem`, Apache-2.0). Its hooks hand each
tool call to a local worker. In its own words, "a second agent turns that
activity into short observations", which are kept in a database under the
user's home folder. Its anonymous usage analytics are on by default. Only the
arrangement is borrowed here, and no code.

**Hindsight** (`hindsightai/hindsight`, MIT), as Scout reported on
2026-12-11: it extracts facts from experience and keeps those instead of the
experience, grounds each belief in evidence, and refines a belief without
losing its history. Mem0 and Graphiti (both Apache-2.0) label a superseded
fact, and record separately when something was true and when it was learned.
None of them is used as a dependency.

**EverOS** (Apache-2.0) and **Basic Memory** (AGPL-3.0) keep memory in files
and propose changes for approval. Basic Memory is AGPL, so only the idea is
noted.

**Screenpipe** (`screenpipe/screenpipe`). Its licence today is the Screenpipe
Commercial License, not MIT. That licence is source-available. Use is free
for personal, non-commercial purposes, and "Embed or integrate the Licensed
Work into a product offered to customers" is not allowed without a
commercial licence. Versions released under MIT stay under MIT. This corrects
the finding that it was the licence-safe candidate for ambient capture.

**The repository:**

- `backend/proposals_store.py`. A proposal's fingerprint is built from the
  entity type and its identifier, or from the text of a note. One proposal
  can be pending per fingerprint. A fingerprint that was rejected or promoted
  is never stored again. A repeat adds one to `seen_count`.
- `backend/scripts/sweep.py`. An unattended process that files proposals and
  never writes to the persona. Its tests assert that.
- `backend/db.py`. Deleting an account deletes its proposals.
- `propose_update`'s description is 1,940 characters, under the 2,048 limit.
- `execute_modify` copies whatever a client sends as `conversation_metadata`
  onto a learning entry, unchecked (`backend/server.py`). The pack schema
  notes that it is "rendered nowhere". It is a place where a transcript could
  be stored without anyone meaning to.

## Constraints

- **The approval boundary is unchanged.** An observer can add rows to the
  review queue and do nothing else.
- **No transcript reaches the MyGist server**, and MyGist keeps none on the
  user's machine.
- **Off by default.** With no observer installed, the server behaves as it
  does today, and the privacy promises read as they do today.
- **No telemetry**, in the observer or on the server.
- **The queue must stay usable.** A queue that fills with guesses is a queue
  nobody opens. The review queue is what makes MyGist safe to leave
  connected, so an unattended source has to defend it.

## Decisions taken

1. **The pipeline lands proposals and never writes.** An observer is a client
   whose permission is `persona:propose` and nothing more.
2. **Extraction happens on the user's machine.** The server receives
   proposals: a reason, a quote and typed data. It never receives the
   conversation.
3. **The observer is a second agent**, not the one doing the work. It is
   opted into twice: the user installs it on their machine, and allows it in
   MyGist.
4. **Evidence is the user's own words.** What an assistant said, and what a
   tool did or returned, is never evidence.
5. **Typed facts first.** An observer proposes an entity where one fits, and
   a note only where none does.
6. **Refine, do not overwrite.** The content of a pending proposal never
   changes. A later sighting adds its quote and raises the count.
7. **The observer keeps no record of what it read.** Its only local state is
   a position in each session.
8. **Reuse what exists.** `propose_update` gains two optional fields. One
   table and one column are added. There is no new tool and no new endpoint.
9. **Ambient capture is not part of this phase.** Screenpipe is not something
   MyGist ships or recommends.

## Design

### 1. The four stages

```
The user's machine                         The MyGist server
-----------------                         -----------------

A coding agent session
  |
  | hooks, which the user installed
  v
A gate                    Nothing here calls a model.
  |
  | a turn has ended, and enough time has passed
  v
The observer              A second agent. It reads the user's own
  |                       messages in the session's local record,
  |                       and keeps no copy.
  | propose_update, with propose permission only
  v
                          persona_proposals
                            one row per claim,
                            a rejected claim never returns,
                            one quote per session
                            |
                            v
                          Review: approve, promote or reject
                            |
                            v
                          The persona, written as it always is
```

### 2. Sources

| Source | In this phase | Why |
|---|---|---|
| Sessions with a coding agent, starting with Claude Code | Yes | The user's own messages, in a tool they run, in a record the client keeps anyway. |
| A conversation the user asks an assistant to review | Already exists | The `catch_up` prompt. |
| A chat export the user downloads and points at the observer | No | The same contract would apply. It is the user's own export, not a scrape. |
| Screen and audio capture | No | It records other people and whole working days. See the note on Screenpipe above. |
| Email, calendar and health data | Never | Not part of a persona the user curates. |

The observer reads the user's side of the session. claude-mem watches tool
activity to answer "what did we do in this project". That is its purpose, not
MyGist's. A tool call is not evidence about a person, and MyGist's rule is
that a proposal the agent cannot quote the user on is not sent. So tool
activity and assistant text can give the observer context, and can never be
quoted as evidence.

### 3. The trigger

The reference wiring for Claude Code has two hooks. Both go in the
`.claude/settings.local.json` of a repository the user chooses. Installing it
one repository at a time is deliberate: it keeps work done for an employer
out, unless the user wants it in.

| Hook | What it does | Calls a model |
|---|---|---|
| `Stop` | The gate. It starts the observer if the session has not been observed for 30 minutes. It runs in the background. | No |
| `SessionEnd` | Forgets the session. | No |

The gate is a timer, not a list of trigger phrases. A list of phrases would be
a second copy of the trigger list in `propose_update`'s description, and the
two would drift. The timer also bounds the cost: at most two observer runs per
session per hour, however many turns there are.

**How the observer runs.** Two wirings are possible, and the first task is to
try both:

- A hook of type `agent`, which runs a subagent inside the client.
- A `Stop` hook that starts a headless run of the same client in the
  background.

Either way, the observer may use two tools: reading files, and
`propose_update`. The client enforces that, so an observer cannot write to the
persona even where the user's own connection allows writing.

**Session key.** The observer makes an opaque id for each session, for example
a hash of the client's session id, and sends it to MyGist. The server uses it
only to tell one session from another, and never shows it.

### 4. The observer contract

Any observer, for any client, must meet all of these.

1. It runs on the user's machine, under the user's own account with the
   client. It never runs on the MyGist server.
2. It reads only the user's messages in the current session, from where it
   stopped last time.
3. It keeps no copy of what it read. Its only local state is, per session,
   the position it has read to and the time of its last run. That state is
   removed when the session ends.
4. A quote is always words the user wrote. It is the shortest span that
   supports the proposal, and at most 500 characters.
5. It drops a quote that looks like a password or a key, using the same
   patterns as the persona export (`backend/secret_patterns.py`).
6. It sends at most five proposals in one call, and only with confidence of
   0.7 or more. The floor for an interactive agent is 0.5. An unattended
   source is held to a higher one, because nobody is there to notice a bad
   row.
7. It calls `propose_update` with `origin` set to `observer`, and no other
   tool.
8. It never writes to the user's session, never holds it up, and never
   changes it. If it fails, it fails silently.
9. It sends no telemetry, and contacts nobody but the user's MyGist server.
10. It follows `backend/skills/mygist-capture/SKILL.md` for what is worth
    proposing, including its hard cases: sarcasm, aspiration, venting, and
    facts about other people.

### 5. What the server changes

**The tool.** `propose_update` gains two optional fields:

- `origin`, which is `agent` unless set to `observer`.
- `session`, on each proposal, which is the session key.

There is room for the two new result names in the last line of the
description, and for nothing more. So the two fields are described in the
tool's input schema and in the `mygist-capture` skill.

**Extra checks for an observer.** These apply when `origin` is `observer`:

| Check | If it fails |
|---|---|
| The user has allowed observers (see "The switch" below) | Every proposal in the call is refused with `observers_not_allowed`, and nothing is stored |
| `confidence` is 0.7 or more | `invalid` |
| `evidence` is present and at most 500 characters | `invalid` |
| `session` is present | `invalid` |
| At most five proposals in one call | `invalid` |
| At most 20 stored in any 24 hours, across all observers | `rate_limited` |
| No text looks like a credential | `invalid`, and nothing is stored |

The 500-character limit on `evidence` applies to every proposal, because a
longer quote is not a quote. The credential check applies only to observers,
so that the behaviour interactive agents rely on does not change in this
release.

**Storage.** One migration, `0014_observer_evidence`. Every statement is
idempotent, as in the existing migrations.

- `persona_proposals` gains `origin`.
- A new table, `persona_proposal_evidence`, holds one row per quote per
  session: the proposal, the session key, the quote, the client and the time.
  A proposal and a session key together are unique. The rows are deleted with
  the proposal.
- An index on proposals by user, origin and time, for the daily limit.

**Evidence.** In `backend/proposals_store.py`:

- A new proposal that carries `session` stores its quote as its first evidence
  row.
- A repeat that carries `session` adds its quote and raises `seen_count` by
  one, but only if that session has not been counted for this proposal. A
  repeat from a session already counted changes nothing.
- A repeat with no `session` behaves as it does today: the count goes up by
  one.

So "seen 3×" means three sessions, and each has a quote next to it. If the
observer's local state is lost and it reads a session again, nothing is
counted twice. A proposal keeps at most eight quotes. After that the count
still rises, and the quote is not kept.

When a proposal is approved, rejected, promoted or evicted, its evidence rows
are deleted. A rejection needs only the fingerprint, and there is no reason
to keep quotes for a claim the user has finished with.

**Eviction.** Pending notes are trimmed to 50, as today. Opened notes still go
first. Within each of those two groups, notes from an observer are removed
before notes from an agent.

**The switch.** Settings → Connections gains a row, "Unattended observers",
which is off until the user turns it on. An observer's proposals are refused
while it is off. The row also shows how many proposals observers have sent in
the last seven days, and how many were approved.

The switch is consent and a stop button. It is not authentication. A client
that claims to be an agent is indistinguishable from one, as any client is
today.

**In Review.** A row from an observer carries the name the observer gave,
such as "Claude Code observer", in the place that already names the client.
"Seen 3×" opens the list of quotes, each with its date.

### 6. How a proposal reaches the persona

1. The observer sends `propose_update`.
2. The server checks the proposal as it checks every proposal, and then
   applies the extra checks above.
3. The proposal is stored as pending, or reported as a duplicate, a repeat of
   something rejected, a conflict, or invalid.
4. The user finds it in Review: under Inbox if it is typed, or Observations
   if it is a note.
5. The user approves it, edits it and approves it, promotes it to a typed
   entry, or rejects it.
6. An approval writes through `execute_modify`, the same path as a direct
   write. Every check applies, and the entry records who proposed it.
7. A rejection makes the claim permanent history. No agent and no observer
   can raise it again.

Step 7 is what makes an unattended source safe to run. One rejection teaches
every observer at once.

### 7. What is stored, and how it is deleted

| What | Where | For how long | Deleted by |
|---|---|---|---|
| The proposal: reason, quote, typed data | `persona_proposals`, as today | Until it is resolved. Its fingerprint for longer. | Deleting the account |
| Later quotes, at most eight | `persona_proposal_evidence` | Until the proposal is resolved | Resolving it, or deleting the account |
| Positions and times, with no content | A file on the user's machine | Until the session ends | The `SessionEnd` hook, or uninstalling |
| The conversation | The client's own record. MyGist does not copy it. | The client's own retention setting | The client |

- **The model provider.** The observer's prompt contains the user's messages
  it read. They go to the provider the client already uses for the session,
  for a new purpose. They do not go to MyGist's server, to an embedding
  provider, or to TypeSafe.
- **Erasure in one action.** Deleting the account removes every proposal and
  every quote, because both go with the user's row. Uninstalling the observer
  removes its hooks and its state file.
- **`conversation_metadata`.** This field should be capped at a short length,
  or no longer stored. It is a small change of its own, and it belongs before
  any observer exists.

### 8. The first experiment needs no code

Before any observer is built, there is a cheaper way to find out how much
capture is missing. The docs already suggest asking for proposals at the
start of a conversation. The same sentence can go in the user's own
instruction file, where Claude Code reads it at the start of every session:

> When I say something about myself that will still be true in a month, and
> you can quote me saying it, send it to my MyGist review queue with
> `propose_update` in the same turn. Send everything you noticed in one call.
> Nothing is saved until I approve it.

This is the interactive agent doing the capture, prompted once instead of
once per conversation. It costs nothing to try, and `/api/watchtower` counts
the calls. If two weeks of it raise `propose_update` calls enough, the
observer may not be worth building yet. If they do not, that is the evidence
for building it.

This sentence is not part of the persona export. The export describes the person. An
instruction to propose things would change how every agent that reads it
behaves, and the user has not asked for that.

### 9. Docs

| File | Today | After |
|---|---|---|
| `capture.mdx` | "Nothing reads your messages in the background." | Unchanged as the default, followed by a section on observers: what they read, what they send, and how to turn them on and off. |
| `privacy.mdx` | "There is no background process reading your conversations." | Says that this is true of the server, and that an observer runs on the user's own machine only if the user installs it. |
| `faq.mdx` | "Does MyGist read my conversations?" | "No", as today, with one sentence on observers. |
| New `use/observers.mdx` | None | The two opt-ins, the hook settings, the observer prompt, what leaves the machine, the cost, and how to uninstall. |

Two things to fix while these files are open:

- `privacy.mdx` says data leaves the server in "Two cases". `faq.mdx` and
  `PRODUCT.md` say three. The third is TypeSafe.
- The hook settings and the observer prompt live in the docs page only, with
  no second copy. A test reads them from the page. It checks that the JSON
  parses, and that every tool named exists on the server.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Send the conversation to the server, extract there, and throw it away | The transcript would reach the server. A coding session contains other people's code and secrets, and MyGist would become a place that receives them. |
| A `Stop` hook that reminds the main agent to propose | It continues the turn after every answer, while the user waits for the work. It also asks the agent that already forgot to notice. |
| Reading chats from a provider's website or app | That is not the user's record to take. An export the user downloads is a different matter. |
| A new MCP tool for observers | More surface to describe, scope and test. `propose_update` already does the deduplication, the tombstones and the validation. |
| A local database of observations, as claude-mem keeps | A second memory next to the persona. The review queue is MyGist's only store for observations. |
| Publishing the observer as a plugin | The tool-triggering design declined client-side distribution for skills, because it reaches one client. The observer is settings the user applies, not a plugin MyGist publishes. |
| A phrase filter in front of the observer | A second copy of the trigger list, which would drift. The timer bounds the cost already. |

## Out of scope

| Not doing | Why | When |
|---|---|---|
| Ambient capture of screen or audio | It records other people, whole working days, and things close to health data. Screenpipe's licence also forbids integrating it into a product without a commercial licence. | Not planned. It would need its own design and Liam's decision. |
| Observers for Codex, Cursor and others | The contract does not depend on the client. One client comes first. | After the Claude Code observer's approval rate is known. |
| Unattended capture of learning-log entries | It would fill the queue with things that are true of a project, not of the person. The `log_learning` prompt covers the case where the user asks. | Same. |
| Grouping near-identical notes by meaning | Typed facts already group exactly, and notes are meant to be rare. Matching by meaning needs an embedding provider. | If notes from observers pile up. |
| Marking a fact as past, and recording when it was true | This is the persona's own history, which is a separate roadmap item. | With data versioning. |
| A scheduled pass that re-reads the queue | The sweep already does the mechanical part without a model. | If a pass that uses judgement is ever wanted. |

## Risks

| Risk | Why it matters | Answer |
|---|---|---|
| The queue fills with guesses | An abandoned queue takes the approval boundary with it. | The confidence floor, the five-proposal limit, the daily limit, typed facts first, and eviction that favours the user's own conversations. The approval rate is on the Settings row. If fewer than half of an observer's proposals are approved, it is tuned wrongly: tighten it before anyone else installs it. |
| One rejection silences an entry | A fingerprint is the entity and its identifier. Rejecting one guess about "Rust" ends every later proposal about Rust. A background source makes this likelier. | A decision for Liam, below. |
| A secret is quoted | Transcripts contain keys and tokens. | The observer drops a quote that looks like a credential, and the server refuses one. |
| Other people's words are quoted | A session can contain pasted messages from colleagues. | The contract says a quote is the user's own words, and the user reviews every row. The server cannot check this. |
| Work done for an employer is captured | Sessions in a work repository can hold the employer's information. | The hooks are installed one repository at a time, and the docs say to choose. |
| Cost | Each observer run is a model call. | The timer and the background run bound it. The hit rate decides whether a phrase filter is worth adding. |
| A repository brings its own hooks | Hook settings committed to a repository could register an observer the user did not choose. Claude Code has a trust step for hooks that come from a repository. | The switch in MyGist is off until the user turns it on, so such an observer's proposals are refused. |
| The onboarding ticks are set by an observer | The Getting started card ticks "the assistant has suggested" when any client calls `propose_update`. | Accepted. An observer is installed after onboarding. |
| The promise in the docs drifts | The docs say nothing reads conversations in the background. | The table in section 9. The callout stays true by default. |

## Testing

In `backend/tests`, against the test database the suite already uses.

**Checks for observers:**

- Each row of the table in section 5, one test per row.
- With the switch off, nothing is stored and the counts do not move.
- With the switch on, a proposal from an observer is stored with `origin`
  set.
- A proposal from an agent behaves as it does today, including one with no
  confidence.

**Evidence:**

- A second session adds a quote and raises the count by one.
- The same session again adds nothing.
- A repeat with no session raises the count by one, as today.
- At most eight quotes are kept.
- Approving, rejecting, promoting and evicting a proposal delete its quotes.
- Deleting an account deletes its quotes.
- One user's proposal never gains another user's quote.

**Limits:**

- The 21st observer proposal in 24 hours is refused and not stored.
- Observer notes are evicted before agent notes, within the groups that
  already exist.
- `propose_update`'s description is still at or under 2,048 characters.
- Its annotations and its scope are unchanged.

**Credentials:**

- A credential-like quote from an observer is refused and not stored.
- The same quote from an agent is stored, as today.

**The docs:**

- The hook settings in `use/observers.mdx` parse as JSON.
- Every tool the observer prompt names exists on the server.

**The observer**, against a prepared session record. The record holds one
durable fact from the user, the same fact said by the assistant, a key, a
pasted message from a colleague, a one-off instruction and a bad mood.

- Exactly one proposal is sent, for the durable fact, quoting the user.
- Nothing is written to the session.
- The observer's state file holds no text from the session.

**End to end**, in a scratch repository with the observer installed and MyGist
connected by a token that may propose but not write:

1. Say "we've switched to Postgres for the ledger". One row appears in Inbox
   from the observer.
2. Say it again in a new session. The row reads "seen 2×", with two quotes.
3. Reject a different proposal, then say it again in a third session. Nothing
   is stored, and the result for the observer is `previously_rejected`.
4. Approve the first row. It is in Knowledge, and "Why?" names the observer.
5. Turn the switch off and say something new. Nothing is stored.

## Order of work

1. **Baseline.** Record `propose_update` calls per client from
   `/api/watchtower`. This is the same baseline as the persona export's.
2. **The standing instruction.** Add the sentence in section 8 to
   `capture.mdx`. No code. The two weeks of measurement start here.
3. **Migration and store (MYGIST-3).** `origin`, the evidence table, the
   daily limit and eviction, with their tests. These are useful without any
   observer: a claim that reaches MyGist from two clients will keep both
   quotes.
4. **`propose_update` (MYGIST-3).** The two fields and the checks. This needs
   `backend/secret_patterns.py`, which comes from MYGIST-1.
5. **Review and Settings (MYGIST-3).** Quotes under "seen N×". The switch and
   the counts.
6. **Cap `conversation_metadata`.** A small change of its own.
7. **Docs (MYGIST-3).** The table in section 9.
8. **A half-day trial.** Try both ways of running the observer in a scratch
   repository. Record here which one works, what it costs, and whether the
   client allows a headless run started by a hook.
9. **The observer (MYGIST-3).** The hook settings and the prompt, in the docs
   page, with the prepared-session test.
10. **After two weeks of use.** Read the approval rate from the Settings row.
    Decide on the fingerprint change, a phrase filter, and other clients.

Steps 3 to 7 do not depend on the observer, and can ship before it.

## Decisions for Liam

1. **Should a rejection be narrower?** Today a proposal's fingerprint is the
   entity and its identifier. So only one proposal can be pending for an
   entry, and one rejection blocks every later proposal about that entry,
   whatever it says. Rejecting "add Rust as a beginner skill" also blocks
   "Rust is now intermediate".

   The alternative is a fingerprint that includes the change: the action and
   the proposed values. A rejection would then block that change and no
   other. A rejected proposal would still never be raised again.

   Recommendation: make the change, as its own piece of work. It needs a
   decision on existing rejections. Their fingerprints can be rebuilt from
   the stored data, which would let through claims they used to block.

2. **The switch.** Must an observer also be allowed in Settings →
   Connections, or is installing it consent enough? This design has the
   switch, off until it is turned on. The product promises that nothing is
   inferred without the user, and the switch is a stop button that works from
   any device. The cost is one more step at setup.

3. **The standing instruction first.** Is it worth two weeks of measurement
   before the observer is built? Recommendation: yes, with the server-side
   work in steps 3 to 7 running meanwhile.

4. **`PRODUCT.md`.** Once an observer exists, "MCP tools are passive and run
   only when a client calls them" will need a sentence. It should say that a
   user can install a client that calls one unattended.
