/**
 * Interactive product demos for the hero pair and capability grid.
 *
 * Rendered as live theme-aware markup rather than baked light-mode PNGs, and
 * flat within each container (hairline dividers instead of nested cards) so
 * every demo stays legible, plain-spoken and operable from 320px to 1440px.
 */
import { useId, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  FolderKanban,
  Inbox,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Target,
  User,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Mark } from "./Brand";

/* -------------------------------------------------------------------------- */
/* Hero interactive presets & scenarios                                       */
/* -------------------------------------------------------------------------- */

export const HERO_SCENARIOS = [
  {
    id: "newsletter",
    label: "Newsletter reply",
    prompt: "Draft a reply to the Northgate newsletter feedback.",
    contextUsed: "Preferences & Projects",
    activeTags: ["Northgate newsletter", "British English"],
  },
  {
    id: "code-review",
    label: "Code review",
    prompt: "Why is our nightly Postgres audit query timing out?",
    contextUsed: "Preferences & Code style",
    activeTags: ["Python", "Postgres", "SQL"],
  },
];

export const HERO_PRESETS = [
  {
    id: "concise",
    label: "Concise & direct",
    tone: "Short. No exclamation marks.",
    detail: "The answer first, then why.",
    locale: "British English",
    appliedRules: ["Answer first", "British spelling", "Plain punctuation"],
    replies: {
      newsletter: [
        "Thanks for reading, and for taking the time to write. You are right that the June issue ran long.",
        "We are cutting it back this month: one lead story, two short notes, and the events list moves to the site. If it still runs over, tell me and I will trim it again.",
      ],
      "code-review": [
        "Add a composite index on (account_id, updated_at desc): the nightly query is scanning the whole table before sorting.",
        "Run EXPLAIN ANALYZE on Postgres first to confirm the seq scan, then add the index concurrently in your next migration so writes stay unblocked.",
      ],
    },
  },
  {
    id: "warm",
    label: "Warm & thorough",
    tone: "Warm, unhurried, plain British English.",
    detail: "Context first, then the plan.",
    locale: "British English",
    appliedRules: ["Warm tone", "Context first", "British spelling"],
    replies: {
      newsletter: [
        "Thank you for taking the trouble to send such a clear note. Several readers told us the June issue felt denser than usual once the events calendar doubled in size.",
        "For July we are moving the full events calendar onto the website and keeping the email to one lead piece and two brief notes, so it reads comfortably in five minutes.",
      ],
      "code-review": [
        "As the table has grown, Postgres is falling back to a full sequential scan and sorting rows in memory before applying the nightly filter.",
        "The safest fix is adding a composite index on (account_id, updated_at desc) concurrently. Once that lands, the audit job should settle back under a second without locking active traffic.",
      ],
    },
  },
  {
    id: "terse",
    label: "Decisions only",
    tone: "Terse. Two sentences maximum, no filler.",
    detail: "Decisions and dates only.",
    locale: "British English",
    appliedRules: ["Two-sentence cap", "Decisions only", "No filler"],
    replies: {
      newsletter: [
        "Agreed: June ran too long.",
        "From the 4 July issue we are capping the email at one lead story and two short notes, with events hosted on the site.",
      ],
      "code-review": [
        "Missing composite index on (account_id, updated_at desc) is causing a full table scan.",
        "Add CREATE INDEX CONCURRENTLY in the next migration and re-run EXPLAIN ANALYZE.",
      ],
    },
  },
];

/* -------------------------------------------------------------------------- */
/* 1. Scoped reads — interactive scope & detail switcher                      */
/* -------------------------------------------------------------------------- */

const SCOPE_SAMPLES = {
  minimal: {
    label: "Minimal",
    overviewChars: 410,
    fullChars: 410,
    alwaysFull: true,
    rows: [
      {
        title: "Profile",
        overview: "Maya Ellis · Backend engineer",
        full: "Maya Ellis · Backend engineer working with Python and Postgres",
        meta: "core",
      },
      {
        title: "Writing style",
        overview: "Short paragraphs · British English",
        full: "Short paragraphs, answer first, British English, no exclamation marks",
        meta: "always on",
      },
      {
        title: "On her mind",
        overview: "Trimming the June newsletter",
        full: "Cutting the June Northgate newsletter to one lead story and two notes",
        meta: "active",
      },
    ],
  },
  work: {
    label: "Work",
    overviewChars: 640,
    fullChars: 1840,
    alwaysFull: false,
    rows: [
      {
        title: "Writing style & tools",
        overview: "Tone rules, likes/dislikes, preferred stack",
        full: "Short answers · Python, TypeScript, SQL, Postgres and Docker",
        meta: "always on",
      },
      {
        title: "Active projects",
        overview: "Monthly newsletter · Query audit pipeline",
        full: "Monthly newsletter (owns end to end from June) · Query audit pipeline (CI schema checks)",
        meta: "2 active",
      },
      {
        title: "Goals & skills",
        overview: "Scoped credentials rollout · 6 skills listed",
        full: "Finish scoped credentials rollout · PostgreSQL (expert), FastAPI (proficient)",
        meta: "work",
      },
    ],
  },
  personal: {
    label: "Personal",
    overviewChars: 520,
    fullChars: 1290,
    alwaysFull: false,
    rows: [
      {
        title: "Writing style",
        overview: "Tone rules, likes and dislikes",
        full: "Likes dry humour and worked examples · Dislikes hedging and filler openers",
        meta: "always on",
      },
      {
        title: "Hobbies & routine",
        overview: "Film photography · Trail running",
        full: "35mm black-and-white photography · Sunday trail runs in the Peak District",
        meta: "2 items",
      },
      {
        title: "Values",
        overview: "Plain writing · Portable tools",
        full: "Plain writing over jargon · Tools whose data stays readable and exportable",
        meta: "2 items",
      },
    ],
  },
  learning: {
    label: "Learning",
    overviewChars: 490,
    fullChars: 1120,
    alwaysFull: false,
    rows: [
      {
        title: "How she learns",
        overview: "Worked examples before theory",
        full: "Prefers worked examples and short write-ups · Avoids long video tutorials",
        meta: "always on",
      },
      {
        title: "Recent notes",
        overview: "Postgres index tuning · OAuth flows",
        full: "Postgres vector index tuning trade-offs · Browser OAuth sign-in flows",
        meta: "2 recent",
      },
      {
        title: "Currently studying",
        overview: "Rust ownership and async patterns",
        full: "Rust borrow checker and async patterns (prefers small hands-on exercises)",
        meta: "in progress",
      },
    ],
  },
};

export function ScopePayload() {
  const [scope, setScope] = useState("work");
  const [detail, setDetail] = useState("overview");

  const current = SCOPE_SAMPLES[scope];
  const effectiveDetail = current.alwaysFull ? "full" : detail;
  const chars =
    effectiveDetail === "full" ? current.fullChars : current.overviewChars;

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div
          role="group"
          aria-label="Choose context slice"
          className="flex flex-wrap items-center gap-1.5"
        >
          {Object.entries(SCOPE_SAMPLES).map(([key, item]) => {
            const active = scope === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setScope(key)}
                className={cn(
                  "landing-press rounded-full px-3 py-1 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "bg-background text-foreground hover:bg-secondary",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={current.alwaysFull}
          aria-pressed={effectiveDetail === "full"}
          onClick={() =>
            setDetail((d) => (d === "overview" ? "full" : "overview"))
          }
          className="landing-press rounded-full border border-input bg-background px-3 py-1 text-xs font-medium leading-normal text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        >
          {effectiveDetail === "full" ? "Full detail" : "Overview only"}
        </button>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border py-2.5 text-xs leading-normal">
        <span className="font-medium text-foreground">
          {current.label} slice ·{" "}
          {effectiveDetail === "full" ? "Full entries" : "Compact summaries"}
        </span>
        <span className="font-mono tabular-nums text-muted-foreground">
          ~{chars.toLocaleString()} chars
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
                {effectiveDetail === "full" ? row.full : row.overview}
              </p>
            </div>
            <span className="shrink-0 text-xs font-medium leading-normal text-link">
              {row.meta}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Smart search — live filtering + expandable full note                    */
/* -------------------------------------------------------------------------- */

const SEARCH_CORPUS = [
  {
    id: "communication",
    section: "Preferences",
    title: "Communication",
    snippet: "Short paragraphs. No bullet lists unless I ask for one.",
    keywords: ["reply", "replies", "style", "tone", "write", "writing", "short", "bullet"],
    details: [
      ["Style", "Short paragraphs, answer first, then why."],
      ["Updated", "18 Nov 2026"],
    ],
  },
  {
    id: "likes",
    section: "Preferences",
    title: "Likes & dislikes",
    snippet: "Dislikes hedging and filler openers.",
    keywords: ["reply", "style", "tone", "dislike", "hedging", "filler", "write"],
    details: [
      ["Avoid", "Hedging and filler openers."],
      ["Updated", "29 Oct 2026"],
    ],
  },
  {
    id: "role",
    section: "Profile",
    title: "Role & stack",
    snippet: "Backend engineer, mostly Python, TypeScript and Postgres.",
    keywords: ["postgres", "python", "stack", "backend", "sql", "role", "docker"],
    details: [
      ["Role", "Backend engineer"],
      ["Primary tools", "Python · TypeScript · SQL · Postgres"],
    ],
  },
  {
    id: "newsletter",
    section: "Projects",
    title: "Monthly newsletter",
    snippet: "Maya owns the Northgate newsletter end to end from June.",
    keywords: ["newsletter", "northgate", "june", "project", "writing", "events"],
    details: [
      ["Status", "Active"],
      ["Notes", "Maya owns the Northgate newsletter end to end from June."],
    ],
  },
  {
    id: "audit",
    section: "Projects",
    title: "Query audit pipeline",
    snippet: "Postgres schema and migration checks running automatically.",
    keywords: ["postgres", "sql", "stack", "pipeline", "project", "schema"],
    details: [
      ["Status", "Active"],
      ["Notes", "Automated Postgres schema and migration checks."],
    ],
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
    if (tokens.length === 0) return { ...item, rank: 1, badge: "Recent" };
    const haystack = `${item.title} ${item.snippet} ${item.keywords.join(" ")}`.toLowerCase();
    const hits = tokens.reduce(
      (count, token) => count + (haystack.includes(token) ? 1 : 0),
      0,
    );
    if (hits === 0) return null;
    const strong = hits >= 2 || item.keywords.includes(tokens[0]);
    return {
      ...item,
      rank: strong ? 2 : 1,
      badge: strong ? "Top match" : "Related",
    };
  })
    .filter(Boolean)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 3);

  return (
    <div className="min-w-0">
      <div className="pb-3">
        <label htmlFor={inputId} className="sr-only">
          Search Maya&rsquo;s context
        </label>
        <div className="flex items-center gap-2 border-b border-input pb-2">
          <Search
            className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            id={inputId}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setExpandedId(null);
            }}
            placeholder="Search Maya's notes…"
            className="min-w-0 flex-1 bg-transparent text-xs leading-normal text-foreground placeholder:text-muted-foreground focus:outline-none"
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
                "landing-press rounded-full px-2.5 py-0.5 text-xs leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
          No notes matched &ldquo;{query}&rdquo;. Try &ldquo;reply style&rdquo; or &ldquo;postgres&rdquo;.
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
                      <span className="font-medium text-foreground">
                        {r.title}
                      </span>
                      <span className="text-muted-foreground">{r.section}</span>
                      <span className="font-medium text-link">{r.badge}</span>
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
                  <dl className="mt-2 space-y-1 border-t border-border pt-2 text-xs leading-normal">
                    {r.details.map(([label, value]) => (
                      <div key={label} className="flex gap-2.5">
                        <dt className="w-20 shrink-0 text-muted-foreground">
                          {label}
                        </dt>
                        <dd className="min-w-0 text-foreground">{value}</dd>
                      </div>
                    ))}
                  </dl>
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
/* 3. Approval-gated suggestions — interactive review queue                   */
/* -------------------------------------------------------------------------- */

const INITIAL_PROPOSALS = [
  {
    id: "prop-1",
    client: "Claude",
    action: "Update project",
    name: "Monthly newsletter",
    fieldLabel: "Notes",
    value: "Maya owns this end to end from June.",
    quote: "I've taken the newsletter over from Dan.",
    reason: "Ownership changed from contributor to sole owner.",
  },
  {
    id: "prop-2",
    client: "Cursor",
    action: "Add writing rule",
    name: "Python test style",
    fieldLabel: "Rule",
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
                    ? ` · ${outcome.finalValue}`
                    : ""}
                </span>
                <span
                  className={cn(
                    "shrink-0",
                    outcome?.status === "approved"
                      ? "font-medium text-link"
                      : "text-muted-foreground",
                  )}
                >
                  {outcome?.status === "approved"
                    ? "Saved to persona"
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
            · suggested by {active.client} ({pending.length} pending)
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
          <dt className="w-14 shrink-0 text-muted-foreground">Item</dt>
          <dd className="min-w-0 font-medium text-foreground">{active.name}</dd>
        </div>
        <div className="flex items-start gap-3">
          <dt className="w-14 shrink-0 pt-0.5 text-muted-foreground">
            {active.fieldLabel}
          </dt>
          <dd className="min-w-0 flex-1 text-foreground">
            {isEditing ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <label htmlFor={editInputId} className="sr-only">
                  Edit suggested value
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
        &ldquo;{active.quote}&rdquo; · {active.reason}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Permissions — interactive per-assistant switches                        */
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

  const accessLevel = write
    ? "Read + Direct edit"
    : propose
      ? "Read + Suggest for review"
      : "Read only";

  const summary = write
    ? "Direct edits enabled. Changes apply right away."
    : propose
      ? "Recommended: reads live, queues suggestions for your approval."
      : "Read-only connection. Cannot suggest or change anything.";

  return (
    <div className="min-w-0">
      <p className="pb-3 text-[13px] font-medium leading-normal text-foreground">
        Claude wants to connect{" "}
        <span className="font-normal text-muted-foreground">as Maya</span>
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
        <p className="font-medium text-link">{accessLevel}</p>
        <p className="mt-1 text-muted-foreground">{summary}</p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Open Agent Skills — plain-English guide inspector                       */
/* -------------------------------------------------------------------------- */

const SKILLS = [
  {
    id: "mygist",
    label: "Core rules",
    summary: "Read narrowly first. Ask before saving anything inferred.",
    rules: [
      "Read your context before giving a first substantive answer.",
      "Save immediately only when you explicitly ask.",
      "Send everything inferred to your approval queue instead.",
    ],
  },
  {
    id: "mygist-reading",
    label: "Reading",
    summary: "Start small instead of pulling your whole history.",
    rules: [
      "Use the Minimal slice for quick questions and tone rules.",
      "Scan summaries first, then open only the exact note needed.",
      "Never dump the entire profile unless you ask for it.",
    ],
  },
  {
    id: "mygist-writing",
    label: "Writing",
    summary: "Keep entries tidy, structured and duplicate-free.",
    rules: [
      "Follow your existing section fields instead of inventing new ones.",
      "Check for similar entries before adding a duplicate.",
      "Respect your exact wording and labels.",
    ],
  },
  {
    id: "mygist-capture",
    label: "Proposing",
    summary: "Only suggest facts worth remembering next month.",
    rules: [
      "Test 1: Will this still be true a month from now?",
      "Test 2: Can the assistant quote your exact words as evidence?",
      "Skip one-off chat context and temporary tasks.",
    ],
  },
];

export function SkillsList() {
  const [selectedId, setSelectedId] = useState(SKILLS[0].id);
  const active = SKILLS.find((s) => s.id === selectedId) ?? SKILLS[0];

  return (
    <div className="min-w-0">
      <div
        role="group"
        aria-label="Inspect Agent Skills"
        className="flex flex-wrap gap-1.5 pb-3"
      >
        {SKILLS.map((skill) => {
          const isSelected = skill.id === active.id;
          return (
            <button
              key={skill.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setSelectedId(skill.id)}
              className={cn(
                "landing-press rounded-full px-3 py-1 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isSelected
                  ? "bg-primary text-primary-foreground"
                  : "bg-background text-foreground hover:bg-secondary",
              )}
            >
              {skill.label}
            </button>
          );
        })}
      </div>

      <p className="border-t border-border py-2.5 text-xs font-medium leading-normal text-link">
        {active.summary}
      </p>

      <ul className="space-y-1.5 border-t border-border pt-2.5 text-xs leading-relaxed text-foreground">
        {active.rules.map((rule) => (
          <li key={rule} className="flex items-start gap-2">
            <Check
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span>{rule}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Customisable sections — toggle optional & add custom sections           */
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
        <span className="font-medium tabular-nums text-foreground">
          {enabledCount} sections enabled
        </span>
        <span className="text-muted-foreground">Toggle optional or add one</span>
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

      <div className="mt-3 border-t border-border pt-2.5">
        <p className="text-xs leading-normal text-muted-foreground">
          Custom section template
        </p>
        <pre className="mt-1 overflow-x-auto font-mono text-xs leading-relaxed text-foreground">
          {`{ "key": "${focusedPack.key}", "title": "${focusedPack.title}", "position": ${focusedPack.position} }`}
        </pre>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. Self-hostable quick start — interactive command switcher + copy         */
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
    caption: "Point your local tools at your own instance",
    command:
      "claude mcp add --transport http mygist \\\n  http://127.0.0.1:1120/mcp\ncodex mcp add mygist --url http://127.0.0.1:1120/mcp",
  },
  {
    id: "backup",
    label: "Backup",
    caption: "Download a complete archive whenever you want",
    command:
      'curl -H "Authorization: Bearer <token>" \\\n  http://127.0.0.1:1120/api/export/backup \\\n  -o mygist-backup.zip',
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
                    ? "bg-on-inverse font-medium text-ground-inverse"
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

const MINI_RAIL_ICONS = [
  { id: "review", Icon: Inbox, active: false },
  { id: "profile", Icon: User, active: false },
  { id: "preferences", Icon: Settings, active: true },
  { id: "projects", Icon: FolderKanban, active: false },
  { id: "goals", Icon: Target, active: false },
];

export function PreferencesMock({
  preset = HERO_PRESETS[0],
  scenario = HERO_SCENARIOS[0],
}) {
  const fields = [
    ["Tone", preset.tone, true],
    ["Detail level", preset.detail, true],
    ["Locale", preset.locale, false],
  ];

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card text-left shadow-[0_24px_60px_-24px_hsl(24_10%_10%/0.26)]">
      {/* Realistic browser/app title bar */}
      <div className="flex items-center justify-between gap-3 border-b border-border bg-secondary/50 px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" />
          <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" />
          <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" />
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full bg-background px-3 py-1 font-mono text-[11px] leading-normal text-muted-foreground">
          <Mark className="h-3 w-3 text-primary" />
          <span>mygist.app / preferences</span>
        </span>

        <span className="inline-flex items-center gap-1 text-xs font-medium leading-normal text-muted-foreground">
          <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span className="hidden sm:inline">Saved</span>
        </span>
      </div>

      {/* App body: compact mini icon strip + editor fields */}
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center justify-between gap-3 pb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-1">
              {MINI_RAIL_ICONS.map(({ id, Icon, active }) => (
                <span
                  key={id}
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded-md",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary/60 text-muted-foreground",
                  )}
                >
                  <Icon className="h-3 w-3" aria-hidden="true" />
                </span>
              ))}
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium leading-normal text-foreground">
            Always on
          </span>
        </div>

        <div className="pb-4">
          <p className="text-sm font-semibold leading-normal text-foreground">
            Preferences
          </p>
          <p className="text-xs leading-normal text-muted-foreground">
            Maya Ellis · Communication
          </p>
        </div>

        <dl className="space-y-3 border-t border-border pt-4">
          {fields.map(([label, value, dynamic]) => (
            <div key={label}>
              <dt className="flex items-center justify-between text-xs leading-normal text-muted-foreground">
                <span>{label}</span>
                {dynamic && label === "Tone" ? (
                  <span className="font-medium text-link">Live</span>
                ) : null}
              </dt>
              <dd
                key={dynamic ? `${label}-${preset.id}` : label}
                data-motion="fade"
                className={cn(
                  "mt-1 rounded-lg px-3 py-2 text-[13px] font-medium leading-normal text-foreground",
                  dynamic
                    ? "bg-accent/70 dark:bg-secondary"
                    : "bg-secondary/60",
                )}
              >
                {value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-auto border-t border-border pt-4">
          <p className="text-[11px] font-medium leading-normal text-muted-foreground">
            Active context shared with assistant
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {scenario.activeTags.map((tag) => (
              <span
                key={tag}
                className="rounded-md bg-secondary px-2.5 py-1 text-xs font-medium leading-normal text-foreground"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The hero pair, right: a realistic, unbranded AI chat window reading Maya's
 * saved context. Deliberately carries zero third-party client names or chrome.
 */
export function AssistantMock({
  preset = HERO_PRESETS[0],
  scenario = HERO_SCENARIOS[0],
}) {
  const paragraphs =
    preset.replies[scenario.id] ?? preset.replies.newsletter;

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card text-left shadow-xl">
      {/* Chat header */}
      <div className="flex items-center justify-between border-b border-border bg-secondary/50 px-5 py-2.5">
        <span className="text-xs font-medium leading-normal text-muted-foreground">
          New chat
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium leading-normal text-foreground">
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full bg-verdigris"
          />
          <span>MyGist connected</span>
        </span>
      </div>

      {/* Realistic conversation thread */}
      <div className="flex flex-1 flex-col gap-4 p-5">
        {/* User message bubble */}
        <div className="flex justify-end">
          <div className="max-w-[88%] rounded-2xl rounded-br-sm bg-secondary px-4 py-2.5 text-sm leading-relaxed text-foreground">
            {scenario.prompt}
          </div>
        </div>

        {/* Assistant response with context read pill */}
        <div className="space-y-3">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-lg bg-secondary/60 px-3 py-1.5 text-xs leading-normal text-muted-foreground">
            <Check
              className="h-3.5 w-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span>
              Used Maya&rsquo;s{" "}
              <span className="font-medium text-foreground">
                {scenario.contextUsed}
              </span>
            </span>
          </div>

          <div
            key={`${preset.id}-${scenario.id}`}
            data-motion="fade"
            className="space-y-2.5 text-sm leading-[1.68] text-foreground"
          >
            {paragraphs.map((paragraph, idx) => (
              <p key={idx}>{paragraph}</p>
            ))}
          </div>

          {/* Applied rules summary pills */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {preset.appliedRules.map((rule) => (
              <span
                key={rule}
                className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 text-[11px] font-medium leading-normal text-muted-foreground"
              >
                <Check
                  className="h-3 w-3 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span>{rule}</span>
              </span>
            ))}
          </div>
        </div>

        {/* Quiet composer bar at the foot of the chat pane */}
        <div className="mt-auto flex items-center justify-between border-t border-border pt-3 text-xs leading-normal text-muted-foreground">
          <span>Ask a follow-up…</span>
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-secondary text-muted-foreground">
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </div>
      </div>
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
