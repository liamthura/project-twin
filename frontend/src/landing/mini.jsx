/**
 * Interactive product demos for the hero pair and capability grid.
 *
 * Rendered as live theme-aware markup rather than baked light-mode PNGs, and
 * flat within each container (hairline dividers instead of nested cards) so
 * every demo stays legible and operable from 320px to 1440px.
 *
 * Every component below mirrors real behaviour checked against the repository.
 * The demo persona is Maya Ellis throughout.
 */
import { useId, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Mark } from "./Brand";

/* -------------------------------------------------------------------------- */
/* Hero interactive presets                                                   */
/* -------------------------------------------------------------------------- */

export const HERO_PRESETS = [
  {
    id: "concise",
    label: "Concise & direct",
    tone: "Short. No exclamation marks.",
    detail: "The answer first, then why.",
    locale: "British English",
    paragraphs: [
      "Thanks for reading, and for taking the time to write. You are right that the June issue ran long.",
      "We are cutting it back this month: one lead story, two short notes, and the events list moves to the site. If it still runs over, tell me and I will trim it again.",
    ],
    footnote:
      "Short, British spelling, no exclamation marks. Drawn from Preferences, which every scope returns.",
  },
  {
    id: "warm",
    label: "Warm & thorough",
    tone: "Warm, unhurried, plain British English.",
    detail: "Context first, then the plan.",
    locale: "British English",
    paragraphs: [
      "Thank you for taking the trouble to send such a clear note. Several readers told us the June issue felt denser than usual once the events calendar doubled in size.",
      "For July we are moving the full events calendar onto the website and keeping the email to one lead piece and two brief notes, so it reads comfortably in five minutes.",
    ],
    footnote:
      "Warm tone and context-first structure applied automatically from the same Preferences record.",
  },
  {
    id: "terse",
    label: "Decisions only",
    tone: "Terse. Two sentences maximum, no filler.",
    detail: "Decisions and dates only.",
    locale: "British English",
    paragraphs: [
      "Agreed: June ran too long.",
      "From the 4 July issue we are capping the email at one lead story and two short notes, with events hosted on the site.",
    ],
    footnote:
      "Two-sentence ceiling enforced from Preferences without restating your rules in the prompt.",
  },
];

/* -------------------------------------------------------------------------- */
/* 1. Scoped reads — interactive scope & detail switcher                      */
/* Source: backend/server.py (get_context), backend/skills/mygist-reading     */
/* -------------------------------------------------------------------------- */

const SCOPE_SAMPLES = {
  minimal: {
    label: "minimal",
    indexChars: 410,
    fullChars: 410,
    alwaysFull: true,
    rows: [
      {
        title: "Profile",
        index: "Maya Ellis · Backend engineer",
        full: "Maya Ellis · Backend engineer, mostly Python and Postgres",
        meta: "core",
      },
      {
        title: "Preferences",
        index: "Tone: Short. No exclamation marks. · British English",
        full: "Tone: Short. No exclamation marks. · Detail: Answer first · British English",
        meta: "always on",
      },
      {
        title: "Top of mind",
        index: "1 active item",
        full: "Cutting the June Northgate newsletter to one lead story",
        meta: "1 item",
      },
    ],
  },
  professional: {
    label: "professional",
    indexChars: 640,
    fullChars: 1840,
    alwaysFull: false,
    rows: [
      {
        title: "Preferences",
        index: "Tone, detail level, likes/dislikes, code style (full)",
        full: "Tone: Short · Python, TypeScript, SQL, Postgres, Docker",
        meta: "always on",
      },
      {
        title: "Projects",
        index: "project_1c37 (Monthly newsletter, active) · project_9f00 (Query audit, active)",
        full: "Monthly newsletter (owns end to end from June) · Query audit pipeline (CI schema checks)",
        meta: "2 active",
      },
      {
        title: "Goals & knowledge",
        index: "goal_4a12 (Scoped MCP auth) · 6 skills indexed",
        full: "Finish migration to scoped MCP credentials · PostgreSQL (expert), FastAPI (proficient)",
        meta: "indexed",
      },
    ],
  },
  personal: {
    label: "personal",
    indexChars: 520,
    fullChars: 1290,
    alwaysFull: false,
    rows: [
      {
        title: "Preferences",
        index: "Tone, detail level, likes/dislikes (full)",
        full: "Likes: dry humour, worked examples · Dislikes: hedging, filler openers",
        meta: "always on",
      },
      {
        title: "Lifestyle",
        index: "hobby_81b (Film photography) · hobby_2c9 (Trail running)",
        full: "Film photography (35mm black and white) · Peak District trail running on Sundays",
        meta: "2 items",
      },
      {
        title: "Values",
        index: "val_03 (Plain writing) · val_07 (Own your tools)",
        full: "Plain writing over jargon · Prefer tools whose data stays portable",
        meta: "2 items",
      },
    ],
  },
  learning: {
    label: "learning",
    indexChars: 490,
    fullChars: 1120,
    alwaysFull: false,
    rows: [
      {
        title: "Preferences",
        index: "Learning style: worked examples before theory (full)",
        full: "Preferred: worked examples, short RFCs · Avoid: long video tutorials",
        meta: "always on",
      },
      {
        title: "Learning log",
        index: "learn_50a (Postgres HNSW tuning) · learn_71e (OAuth PKCE)",
        full: "Postgres pgvector HNSW ef_search trade-offs · OAuth 2.1 dynamic client registration",
        meta: "2 recent",
      },
      {
        title: "Knowledge gaps",
        index: "domain_9c (Rust lifetimes, learning)",
        full: "Rust borrow checker & async traits (learning — wants small exercises)",
        meta: "active",
      },
    ],
  },
};

export function ScopePayload() {
  const [scope, setScope] = useState("professional");
  const [detail, setDetail] = useState("index");

  const current = SCOPE_SAMPLES[scope];
  const effectiveDetail = current.alwaysFull ? "full" : detail;
  const chars =
    effectiveDetail === "full" ? current.fullChars : current.indexChars;

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div
          role="group"
          aria-label="Choose MCP read scope"
          className="flex flex-wrap items-center gap-1.5"
        >
          {Object.keys(SCOPE_SAMPLES).map((key) => {
            const active = scope === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setScope(key)}
                className={cn(
                  "landing-press rounded-full px-2.5 py-1 font-mono text-xs leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "bg-background text-foreground hover:bg-secondary",
                )}
              >
                {key}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={current.alwaysFull}
          aria-pressed={effectiveDetail === "full"}
          onClick={() =>
            setDetail((d) => (d === "index" ? "full" : "index"))
          }
          className="landing-press rounded-full border border-input bg-background px-2.5 py-1 font-mono text-xs leading-normal text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        >
          detail: {effectiveDetail}
        </button>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border py-2.5 font-mono text-xs leading-normal">
        <span className="text-foreground">
          get_context(scope=&quot;{scope}&quot;
          {!current.alwaysFull ? `, detail="${effectiveDetail}"` : ""})
        </span>
        <span className="tabular-nums text-muted-foreground">
          ~{chars.toLocaleString()} / 32,000 chars
        </span>
      </div>

      <div className="divide-y divide-border border-t border-border">
        {current.rows.map((row) => (
          <div
            key={row.title}
            className="flex items-baseline justify-between gap-4 py-2.5 last:pb-0"
          >
            <div className="min-w-0">
              <p className="text-[13px] font-medium leading-normal text-foreground">
                {row.title}
              </p>
              <p className="mt-0.5 text-xs leading-normal text-muted-foreground">
                {effectiveDetail === "full" ? row.full : row.index}
              </p>
            </div>
            <span className="shrink-0 font-mono text-xs leading-normal tabular-nums text-link">
              {row.meta}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Lean hybrid search — live search_context + expandable get_entity        */
/* Source: backend/search_index.py (RRF_K = 60 -> 0.016 single, 0.033 both)   */
/* -------------------------------------------------------------------------- */

const SEARCH_CORPUS = [
  {
    id: "pref_comm_01",
    section: "preferences",
    title: "Communication",
    snippet: "Short paragraphs. No bullet lists unless I ask for one.",
    keywords: ["reply", "replies", "style", "tone", "write", "writing", "short", "bullet"],
    entity: {
      tone: "Short. No exclamation marks.",
      detail_level: "The answer first, then why.",
      updated_at: "2026-11-18",
    },
  },
  {
    id: "pref_like_04",
    section: "preferences",
    title: "Likes & dislikes",
    snippet: "Dislikes hedging and filler openers.",
    keywords: ["reply", "style", "tone", "dislike", "hedging", "filler", "write"],
    entity: {
      stance: "dislike",
      item: "Hedging and filler openers",
      updated_at: "2026-10-29",
    },
  },
  {
    id: "prof_role_01",
    section: "profile",
    title: "Role & stack",
    snippet: "Backend engineer, mostly Python, TypeScript and Postgres.",
    keywords: ["postgres", "python", "stack", "backend", "sql", "role", "docker"],
    entity: {
      current_role: "Backend engineer",
      preferred_languages: ["Python", "TypeScript", "SQL"],
      updated_at: "2026-12-01",
    },
  },
  {
    id: "proj_news_02",
    section: "projects",
    title: "Monthly newsletter",
    snippet: "Maya owns the Northgate newsletter end to end from June.",
    keywords: ["newsletter", "northgate", "june", "project", "writing", "events"],
    entity: {
      name: "Monthly newsletter",
      status: "active",
      notes: "Maya owns this end to end from June.",
    },
  },
  {
    id: "proj_audit_05",
    section: "projects",
    title: "Query audit pipeline",
    snippet: "Postgres schema and migration checks running in CI.",
    keywords: ["postgres", "sql", "stack", "pipeline", "ci", "project", "schema"],
    entity: {
      name: "Query audit pipeline",
      status: "active",
      notes: "Postgres schema checks in CI.",
    },
  },
];

const QUICK_QUERIES = ["reply style", "postgres", "newsletter"];

export function SearchResults() {
  const [query, setQuery] = useState("reply style");
  const [expandedId, setExpandedId] = useState(null);
  const inputId = useId();

  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const ranked = SEARCH_CORPUS.map((item) => {
    if (tokens.length === 0) return { ...item, score: "0.016", hits: 1 };
    const haystack = `${item.title} ${item.snippet} ${item.keywords.join(" ")}`.toLowerCase();
    const hits = tokens.reduce(
      (count, token) => count + (haystack.includes(token) ? 1 : 0),
      0,
    );
    if (hits === 0) return null;
    // Authentic RRF scores: 1/61 + 1/61 = 0.033 (FTS + vector), 1/61 = 0.016 (single leg).
    const score = hits >= 2 || item.keywords.includes(tokens[0]) ? "0.033" : "0.016";
    return { ...item, score, hits };
  })
    .filter(Boolean)
    .sort((a, b) => Number(b.score) - Number(a.score) || b.hits - a.hits)
    .slice(0, 3);

  return (
    <div className="min-w-0">
      <div className="pb-3">
        <label htmlFor={inputId} className="sr-only">
          Search Maya&rsquo;s persona
        </label>
        <div className="flex items-center gap-2 border-b border-input pb-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            id={inputId}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setExpandedId(null);
            }}
            placeholder="search_context(query)"
            className="min-w-0 flex-1 bg-transparent font-mono text-xs leading-normal text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setExpandedId(null);
              }}
              aria-label="Clear search query"
              className="rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {QUICK_QUERIES.map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => {
                setQuery(sample);
                setExpandedId(null);
              }}
              className={cn(
                "landing-press rounded-full px-2.5 py-0.5 font-mono text-xs leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                query.trim().toLowerCase() === sample
                  ? "bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {sample}
            </button>
          ))}
        </div>
      </div>

      {ranked.length === 0 ? (
        <p className="border-t border-border pt-3 text-xs leading-normal text-muted-foreground">
          No entries matched &ldquo;{query}&rdquo;. Try &ldquo;reply style&rdquo; or &ldquo;postgres&rdquo;.
        </p>
      ) : (
        <div className="divide-y divide-border border-t border-border">
          {ranked.map((r) => {
            const isOpen = expandedId === r.id;
            return (
              <div key={r.id} className="py-2 first:pt-2.5 last:pb-0">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setExpandedId(isOpen ? null : r.id)}
                  className="flex w-full items-start justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-normal">
                      <span className="font-mono text-muted-foreground">
                        {r.section}
                      </span>
                      <span className="font-mono tabular-nums text-link">
                        {r.score}
                      </span>
                      <span className="font-medium text-foreground">
                        {r.title}
                      </span>
                    </p>
                    <p className="mt-0.5 truncate text-xs leading-normal text-muted-foreground">
                      {r.snippet}
                    </p>
                  </div>
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      "mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-fast",
                      isOpen && "rotate-180 text-foreground",
                    )}
                  />
                </button>
                {isOpen ? (
                  <pre className="mt-2 overflow-x-auto border-t border-border pt-2 font-mono text-xs leading-relaxed text-foreground">
                    {`get_entity("${r.id}") -> ${JSON.stringify(r.entity)}`}
                  </pre>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Approval-gated proposals — interactive review queue                     */
/* Source: backend/proposals_store.py and backend/scopes.py                   */
/* -------------------------------------------------------------------------- */

const INITIAL_PROPOSALS = [
  {
    id: "prop-1",
    client: "Claude",
    action: "Update project",
    name: "Monthly newsletter",
    fieldLabel: "notes",
    value: "Maya owns this end to end from June.",
    quote: "I've taken the newsletter over from Dan.",
    reason: "Ownership changed from contributor to sole owner.",
  },
  {
    id: "prop-2",
    client: "Cursor",
    action: "Add response_format",
    name: "Python test style",
    fieldLabel: "rule",
    value: "Prefer pytest fixtures over monkeypatch mocks.",
    quote: "Always use pytest fixtures rather than mocks in our backend tests.",
    reason: "Durable coding preference stated directly by you.",
  },
];

export function ProposalCard() {
  const [decisions, setDecisions] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [draftValue, setDraftValue] = useState("");
  const editInputId = useId();

  const pending = INITIAL_PROPOSALS.filter((item) => !decisions[item.id]);
  const active = pending[0];

  const decide = (id, status, finalValue) => {
    setDecisions((prev) => ({ ...prev, [id]: { status, finalValue } }));
    setEditingId(null);
    setDraftValue("");
  };

  const reset = () => {
    setDecisions({});
    setEditingId(null);
    setDraftValue("");
  };

  const approvedCount = Object.values(decisions).filter(
    (d) => d.status === "approved",
  ).length;
  const rejectedCount = Object.values(decisions).filter(
    (d) => d.status === "rejected",
  ).length;

  if (!active) {
    return (
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
          <p className="text-[13px] font-medium leading-normal text-foreground">
            Review queue clear · {approvedCount} approved, {rejectedCount} rejected
          </p>
          <button
            type="button"
            onClick={reset}
            className="landing-press inline-flex items-center gap-1.5 rounded-full border border-input bg-background px-3 py-1 text-xs font-medium leading-normal text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Replay queue</span>
          </button>
        </div>

        <ul className="divide-y divide-border border-t border-border">
          {INITIAL_PROPOSALS.map((item) => {
            const outcome = decisions[item.id];
            return (
              <li
                key={item.id}
                className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-xs leading-normal last:pb-0"
              >
                <span className="min-w-0 truncate font-medium text-foreground">
                  {item.name}
                  {outcome?.status === "approved" && outcome.finalValue
                    ? ` — ${outcome.finalValue}`
                    : ""}
                </span>
                <span
                  className={cn(
                    "shrink-0 font-mono",
                    outcome?.status === "approved"
                      ? "font-medium text-link"
                      : "text-muted-foreground",
                  )}
                >
                  {outcome?.status === "approved"
                    ? "Applied to persona"
                    : "Rejected · never raised again"}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  const isEditing = editingId === active.id;

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <p className="text-[13px] leading-normal text-foreground">
          <span className="font-semibold">{active.action}</span>{" "}
          <span className="text-muted-foreground">
            · proposed by {active.client} ({pending.length} pending)
          </span>
        </p>

        {!isEditing ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => decide(active.id, "approved", active.value)}
              className="landing-press rounded-md bg-primary px-2.5 py-1 text-xs font-medium leading-normal text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Approve
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingId(active.id);
                setDraftValue(active.value);
              }}
              className="landing-press inline-flex items-center gap-1 rounded-md border border-input bg-background px-2.5 py-1 text-xs font-medium leading-normal text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
              <span>Edit</span>
            </button>
            <button
              type="button"
              onClick={() => decide(active.id, "rejected", null)}
              className="landing-press rounded-md border border-input bg-background px-2.5 py-1 text-xs font-medium leading-normal text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Reject
            </button>
          </div>
        ) : null}
      </div>

      <dl className="space-y-2 border-t border-border pt-3 text-xs leading-normal">
        <div className="flex gap-3">
          <dt className="w-14 shrink-0 font-mono text-muted-foreground">item</dt>
          <dd className="min-w-0 font-medium text-foreground">{active.name}</dd>
        </div>
        <div className="flex items-start gap-3">
          <dt className="w-14 shrink-0 pt-0.5 font-mono text-muted-foreground">
            {active.fieldLabel}
          </dt>
          <dd className="min-w-0 flex-1 text-foreground">
            {isEditing ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <label htmlFor={editInputId} className="sr-only">
                  Edit proposed value
                </label>
                <input
                  id={editInputId}
                  type="text"
                  value={draftValue}
                  onChange={(e) => setDraftValue(e.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      decide(active.id, "approved", draftValue.trim() || active.value)
                    }
                    className="landing-press rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
                  >
                    Save &amp; approve
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="landing-press rounded-md border border-input bg-background px-2.5 py-1 text-xs font-medium text-foreground"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              active.value
            )}
          </dd>
        </div>
      </dl>

      <p className="mt-3 border-t border-border pt-2.5 text-xs italic leading-normal text-muted-foreground">
        &ldquo;{active.quote}&rdquo; — {active.reason}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Consent — interactive OAuth scope switches                              */
/* Source: frontend/src/components/Consent.jsx                                */
/* -------------------------------------------------------------------------- */

export function ConsentPanel() {
  const [propose, setPropose] = useState(true);
  const [write, setWrite] = useState(false);

  const scopes = [
    {
      key: "read",
      label: "Read your persona",
      help: "Always granted.",
      checked: true,
      locked: true,
      onToggle: null,
    },
    {
      key: "propose",
      label: "Suggest changes for your approval",
      help: "Changes wait in your queue.",
      checked: propose,
      locked: false,
      onToggle: () => setPropose((v) => !v),
    },
    {
      key: "write",
      label: "Change your persona directly",
      help: "Applied without asking first.",
      checked: write,
      locked: false,
      onToggle: () => setWrite((v) => !v),
    },
  ];

  const grantedTokens = [
    "persona:read",
    ...(propose ? ["persona:propose"] : []),
    ...(write ? ["persona:write"] : []),
  ];

  const summary = write
    ? "Direct write granted. Changes apply immediately."
    : propose
      ? "Recommended: reads live, queues proposals for review."
      : "Read-only connection. No edits or proposals allowed.";

  return (
    <div className="min-w-0">
      <p className="pb-3 text-[13px] font-medium leading-normal text-foreground">
        Claude wants to connect{" "}
        <span className="font-normal text-muted-foreground">as maya</span>
      </p>

      <div className="divide-y divide-border border-t border-border">
        {scopes.map((scope) => (
          <div
            key={scope.key}
            className="flex items-start justify-between gap-3 py-2.5"
          >
            <div className="min-w-0">
              <p className="text-xs font-medium leading-normal text-foreground">
                {scope.label}
              </p>
              <p className="text-xs leading-normal text-muted-foreground">
                {scope.help}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label={scope.label}
              aria-checked={scope.checked}
              disabled={scope.locked}
              onClick={scope.onToggle ?? undefined}
              className={cn(
                "mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
                scope.checked ? "bg-link" : "bg-muted-foreground/30",
                scope.locked ? "cursor-not-allowed opacity-60" : "cursor-pointer",
              )}
            >
              <span
                className={cn(
                  "h-4 w-4 rounded-full bg-white transition-transform duration-fast [transition-timing-function:var(--ease-out-strong)]",
                  scope.checked && "translate-x-4",
                )}
              />
            </button>
          </div>
        ))}
      </div>

      <div className="border-t border-border pt-2.5 text-xs leading-normal">
        <p className="font-mono text-link">{grantedTokens.join(" · ")}</p>
        <p className="mt-1 text-muted-foreground">{summary}</p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Open Agent Skills — interactive SKILL.md inspector                      */
/* Source: backend/skills/<name>/SKILL.md, backend/skill_resources.py         */
/* -------------------------------------------------------------------------- */

const SKILLS = [
  {
    name: "mygist",
    sub: "Core rules for reading, writing and proposing",
    excerpt:
      "1. Read first, and read narrowly.\n2. Asked writes. Inferred proposes.\n   propose_update never writes directly.",
  },
  {
    name: "mygist-reading",
    sub: "Choosing a scope and lean retrieval",
    excerpt:
      "Every scope except minimal returns an index\n{id, title, status, updated_at} plus preferences.\nFetch specifics with get_entity(entity_id=[...]).",
  },
  {
    name: "mygist-writing",
    sub: "Write tools and duplicate advisories",
    excerpt:
      "Call get_schema() before guessing field names.\nEnums are closed; do not invent synonyms.\nCheck duplicate advisories before adding.",
  },
  {
    name: "mygist-capture",
    sub: "What is worth proposing, and what is not",
    excerpt:
      "Two tests, both required:\n1. Will it still be true in a month?\n2. Can you quote them saying it in evidence?",
  },
];

export function SkillsList() {
  const [selectedName, setSelectedName] = useState(SKILLS[0].name);
  const active = SKILLS.find((s) => s.name === selectedName) ?? SKILLS[0];

  return (
    <div className="min-w-0">
      <div
        role="group"
        aria-label="Inspect Agent Skills"
        className="flex flex-wrap gap-1.5 pb-3"
      >
        {SKILLS.map((skill) => {
          const isSelected = skill.name === active.name;
          return (
            <button
              key={skill.name}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setSelectedName(skill.name)}
              className={cn(
                "landing-press rounded-full px-2.5 py-1 font-mono text-xs leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isSelected
                  ? "bg-primary text-primary-foreground"
                  : "bg-background text-foreground hover:bg-secondary",
              )}
            >
              {skill.name}
            </button>
          );
        })}
      </div>

      <p className="truncate border-t border-border py-2 font-mono text-xs leading-normal text-link">
        skill://mygist/{active.name}/SKILL.md
      </p>

      <pre className="overflow-x-auto whitespace-pre-wrap border-t border-border pt-2.5 font-mono text-xs leading-relaxed text-foreground">
        {`---\nname: ${active.name}\ncompatibility: Requires a MyGist MCP server.\n---\n${active.excerpt}`}
      </pre>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Declarative sections — interactive optional toggles & custom pack add   */
/* Source: backend/section_packs/<key>/manifest.json                          */
/* -------------------------------------------------------------------------- */

const CORE_SECTIONS = [
  "Profile",
  "Goals",
  "Knowledge",
  "Preferences",
  "Projects",
  "Lifestyle",
  "Circle",
  "Learning log",
];

const OPTIONAL_SECTIONS = ["Media", "Aesthetics"];

const CUSTOM_PACKS = [
  { key: "recipes", title: "Recipes", position: 80 },
  { key: "coffee_log", title: "Coffee log", position: 90 },
];

export function SectionChips() {
  const [enabledOptional, setEnabledOptional] = useState(["Media", "Aesthetics"]);
  const [addedCustom, setAddedCustom] = useState([]);
  const [focusedPack, setFocusedPack] = useState(CUSTOM_PACKS[0]);

  const toggleOptional = (name) => {
    setEnabledOptional((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name],
    );
  };

  const toggleCustom = (pack) => {
    setFocusedPack(pack);
    setAddedCustom((prev) =>
      prev.includes(pack.key)
        ? prev.filter((k) => k !== pack.key)
        : [...prev, pack.key],
    );
  };

  const enabledCount =
    CORE_SECTIONS.length + enabledOptional.length + addedCustom.length;

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 text-xs leading-normal">
        <span className="font-mono tabular-nums text-muted-foreground">
          {enabledCount} sections enabled
        </span>
        <span className="text-muted-foreground">
          Click optional or + packs
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5 border-t border-border pt-3">
        {CORE_SECTIONS.map((name) => (
          <span
            key={name}
            className="rounded-md bg-background px-2 py-1 text-xs leading-normal text-foreground"
          >
            {name}
          </span>
        ))}

        {OPTIONAL_SECTIONS.map((name) => {
          const on = enabledOptional.includes(name);
          return (
            <button
              key={name}
              type="button"
              aria-pressed={on}
              onClick={() => toggleOptional(name)}
              className={cn(
                "landing-press inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                on
                  ? "bg-background font-medium text-foreground"
                  : "bg-background/60 text-muted-foreground line-through",
              )}
            >
              {on ? <Check className="h-3 w-3 text-link" aria-hidden="true" /> : null}
              <span>{name}</span>
            </button>
          );
        })}

        {CUSTOM_PACKS.map((pack) => {
          const added = addedCustom.includes(pack.key);
          return (
            <button
              key={pack.key}
              type="button"
              aria-pressed={added}
              onClick={() => toggleCustom(pack)}
              className={cn(
                "landing-press inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                added
                  ? "bg-primary font-medium text-primary-foreground"
                  : "border border-dashed border-input bg-background text-foreground hover:bg-secondary",
              )}
            >
              {added ? (
                <Check className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Plus className="h-3 w-3" aria-hidden="true" />
              )}
              <span>{pack.title}</span>
            </button>
          );
        })}
      </div>

      <pre className="mt-3 overflow-x-auto border-t border-border pt-2.5 font-mono text-xs leading-relaxed text-muted-foreground">
        {`// backend/section_packs/${focusedPack.key}/manifest.json\n{ "key": "${focusedPack.key}", "title": "${focusedPack.title}", "position": ${focusedPack.position} }`}
      </pre>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. Self-hostable quick start — interactive command switcher + copy         */
/* Source: README.md lines 54-55, Dockerfile, lib/clients.js                  */
/* -------------------------------------------------------------------------- */

const TERMINAL_TABS = [
  {
    id: "docker",
    label: "Docker",
    caption: "One container · port 1120 · your Postgres",
    command:
      'docker build -t mygist .\ndocker run -p 1120:1120 \\\n  -e DATABASE_URL="postgresql://…" mygist',
  },
  {
    id: "mcp",
    label: "MCP CLI",
    caption: "Point any MCP client at your own instance",
    command:
      "claude mcp add --transport http mygist \\\n  http://127.0.0.1:1120/mcp\ncodex mcp add mygist --url http://127.0.0.1:1120/mcp",
  },
  {
    id: "backup",
    label: "Backup",
    caption: "Full restorable JSON archive on demand",
    command:
      'curl -H "Authorization: Bearer mg_…" \\\n  http://127.0.0.1:1120/api/export/backup \\\n  -o mygist-backup.zip',
  },
];

export function Terminal() {
  const [tabId, setTabId] = useState("docker");
  const [copied, setCopied] = useState(false);
  const active = TERMINAL_TABS.find((t) => t.id === tabId) ?? TERMINAL_TABS[0];

  const copyCommand = async () => {
    try {
      await navigator.clipboard?.writeText(active.command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable.
    }
  };

  return (
    <div className="-mx-6 -my-5 bg-ground-inverse px-6 py-5 text-on-inverse sm:-mx-8 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div
          role="group"
          aria-label="Self-hosting command examples"
          className="flex flex-wrap items-center gap-1.5"
        >
          {TERMINAL_TABS.map((tab) => {
            const selected = tab.id === active.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setTabId(tab.id);
                  setCopied(false);
                }}
                className={cn(
                  "landing-press rounded-full px-2.5 py-1 font-mono text-xs leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-ground-inverse",
                  selected
                    ? "bg-on-inverse text-ground-inverse font-medium"
                    : "bg-on-inverse/10 text-on-inverse/80 hover:text-on-inverse",
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={copyCommand}
          aria-label={`Copy ${active.label} command`}
          className="landing-press inline-flex items-center gap-1 rounded-full border border-on-inverse/25 px-2.5 py-1 font-mono text-xs leading-normal text-on-inverse hover:bg-on-inverse/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <p className="border-t border-on-inverse/15 pt-2.5 font-mono text-xs leading-normal text-on-inverse/75">
        {active.caption}
      </p>
      <pre className="mt-2.5 overflow-x-auto font-mono text-xs leading-relaxed text-on-inverse">
        {active.command.split("\n").map((line, idx) => (
          <span key={idx} className="block">
            {line.startsWith("  ") ? (
              line
            ) : (
              <>
                <span className="text-clay">$ </span>
                {line}
              </>
            )}
          </span>
        ))}
      </pre>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Hero left & right live frames                                              */
/* -------------------------------------------------------------------------- */

export function PreferencesMock({ preset = HERO_PRESETS[0] }) {
  const fields = [
    ["Tone", preset.tone],
    ["Detail level", preset.detail],
    ["Locale", preset.locale],
  ];

  return (
    <div className="flex h-full flex-col bg-background text-left">
      <div className="flex items-center justify-between border-b border-border px-3 py-2 sm:px-4 sm:py-2.5">
        <span className="flex items-center gap-1.5">
          <Mark className="h-3.5 w-3.5 text-primary" />
          <span className="font-display text-[13px] font-semibold leading-normal tracking-tight text-foreground">
            MyGist
          </span>
        </span>
        <span className="flex items-center gap-2 text-xs leading-normal text-muted-foreground">
          <span className="hidden text-muted-foreground sm:inline">Saved</span>
          <span className="font-medium text-foreground">Maya</span>
        </span>
      </div>

      <div className="min-h-0 flex-1 px-3 py-3 sm:px-4 sm:py-4">
        <p className="text-xs font-semibold leading-normal text-foreground sm:text-sm">
          Preferences · Communication
        </p>

        <dl className="mt-2.5 divide-y divide-border border-t border-border">
          {fields.map(([label, value]) => (
            <div key={label} className="py-2 sm:py-2.5">
              <dt className="text-[11px] leading-normal text-muted-foreground">
                {label}
              </dt>
              <dd className="mt-0.5 text-xs font-medium leading-normal text-foreground sm:text-[13px]">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/**
 * The hero pair, right: an unbranded assistant reading that persona over MCP.
 * Deliberately plain: no chat client chrome, no client name or trademark.
 */
export function AssistantMock({ preset = HERO_PRESETS[0] }) {
  return (
    <div className="flex h-full flex-col gap-3 bg-card p-4 text-left sm:p-5">
      <p className="text-xs leading-normal text-muted-foreground sm:text-[13px]">
        Draft a reply to the Northgate newsletter feedback.
      </p>

      <div className="flex items-center gap-2 border-y border-border py-2">
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="font-mono text-xs font-medium leading-normal text-foreground">
          get_context
        </span>
        <span className="truncate font-mono text-xs leading-normal text-muted-foreground">
          scope: minimal
        </span>
        <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-primary" />
      </div>

      <div
        key={preset.id}
        data-motion="fade"
        className="space-y-2 text-xs leading-relaxed text-foreground sm:text-[13px]"
      >
        {preset.paragraphs.map((paragraph, idx) => (
          <p key={idx}>{paragraph}</p>
        ))}
      </div>

      <p className="mt-auto border-t border-border pt-2.5 text-xs leading-normal text-muted-foreground">
        {preset.footnote}
      </p>
    </div>
  );
}

/** Tile id -> interactive demo component. Keyed by the same ids as content.js. */
export const TILE_MEDIA = {
  "scoped-reads": ScopePayload,
  search: SearchResults,
  proposals: ProposalCard,
  consent: ConsentPanel,
  skills: SkillsList,
  sections: SectionChips,
  "self-host": Terminal,
};
