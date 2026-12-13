/**
 * Product UI specimens for the hero pair and capability grid.
 *
 * Rendered as live theme-aware markup rather than baked light-mode PNGs, and
 * flat within each container (hairline dividers instead of nested cards) so
 * every specimen stays legible from 320px to 1440px without diagonal clipping.
 *
 * Every component below cites the repository file it is checked against. The
 * demo persona is Maya Ellis throughout.
 */
import { Check, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Mark } from "./Brand";

function SpecimenRow({ title, sub, meta }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="truncate text-[13px] font-medium text-foreground">{title}</p>
        {sub ? (
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{sub}</p>
        ) : null}
      </div>
      {meta ? (
        <span className="shrink-0 font-mono text-xs tabular-nums text-link">
          {meta}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Scoped reads — the scope payload.
 * Source: backend/section_packs/preferences/manifest.json, backend/server.py
 */
export function ScopePayload() {
  return (
    <div className="min-w-0">
      <p className="mb-3 font-mono text-xs font-medium text-foreground">
        get_context(scope=&quot;professional&quot;)
      </p>
      <div className="divide-y divide-border border-t border-border pt-2.5">
        <SpecimenRow
          title="Preferences"
          sub="How you like answers, how you learn, likes/dislikes, code style"
          meta="always on"
        />
        <SpecimenRow
          title="Preferred stack"
          sub="Python · TypeScript · SQL · Postgres"
          meta="code_style"
        />
        <SpecimenRow
          title="Projects"
          sub="What you are working on right now"
          meta="active"
        />
      </div>
    </div>
  );
}

/**
 * Lean hybrid search — ranked RRF snippets from search_context.
 * Source: backend/search_index.py (RRF_K = 60 -> scores live between 0.01 and 0.04).
 */
export function SearchResults() {
  const results = [
    {
      section: "preferences",
      score: "0.033",
      title: "Communication",
      snippet: "Short paragraphs. No bullet lists unless I ask for one.",
    },
    {
      section: "preferences",
      score: "0.016",
      title: "Likes & dislikes",
      snippet: "Dislikes hedging and filler openers.",
    },
    {
      section: "profile",
      score: "0.016",
      title: "Role",
      snippet: "Backend engineer, mostly Python and Postgres.",
    },
  ];

  return (
    <div className="min-w-0">
      <p className="mb-3 truncate font-mono text-xs text-link">
        search_context(&quot;how does Maya like replies&quot;)
      </p>
      <div className="divide-y divide-border border-t border-border pt-2.5">
        {results.map((r) => (
          <div key={r.title} className="py-2 first:pt-0 last:pb-0">
            <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
              <span className="font-mono text-muted-foreground">{r.section}</span>
              <span className="font-mono tabular-nums text-link">{r.score}</span>
              <span className="font-medium text-foreground">{r.title}</span>
            </p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {r.snippet}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Approval-gated proposals — a pending proposal with reasoning and quote.
 * Source: backend/proposals_store.py and backend/scopes.py
 */
export function ProposalCard() {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <p className="text-[13px] text-foreground">
          <span className="font-semibold">Update project</span>{" "}
          <span className="text-muted-foreground">· proposed by Claude</span>
        </p>
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground">
            Approve
          </span>
          <span className="rounded-md border border-input bg-background px-2.5 py-1 text-xs font-medium text-foreground">
            Reject
          </span>
        </div>
      </div>

      <dl className="space-y-1.5 border-t border-border pt-3 text-xs">
        <div className="flex gap-3">
          <dt className="w-12 shrink-0 font-mono text-muted-foreground">name</dt>
          <dd className="min-w-0 truncate text-foreground">Monthly newsletter</dd>
        </div>
        <div className="flex gap-3">
          <dt className="w-12 shrink-0 font-mono text-muted-foreground">notes</dt>
          <dd className="min-w-0 truncate text-foreground">
            Maya owns this end to end from June.
          </dd>
        </div>
      </dl>

      <p className="mt-3 border-t border-border pt-2.5 text-xs italic text-muted-foreground">
        &ldquo;I&rsquo;ve taken the newsletter over from Dan.&rdquo;
      </p>
    </div>
  );
}

/**
 * Consent — the three OAuth scope switches verbatim from Consent.jsx.
 * Source: frontend/src/components/Consent.jsx
 */
export function ConsentPanel() {
  const scopes = [
    {
      label: "Read your persona",
      help: "Always granted.",
      on: true,
      locked: true,
    },
    {
      label: "Suggest changes for your approval",
      help: "Changes wait in your queue.",
      on: true,
    },
    {
      label: "Change your persona directly",
      help: "Applied without asking first.",
      on: false,
    },
  ];

  return (
    <div className="min-w-0">
      <p className="pb-3 text-[13px] font-medium text-foreground">
        Claude wants to connect{" "}
        <span className="font-normal text-muted-foreground">as maya</span>
      </p>
      <div className="divide-y divide-border border-t border-border pt-2.5">
        {scopes.map((scope) => (
          <div
            key={scope.label}
            className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0"
          >
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">{scope.label}</p>
              <p className="truncate text-xs text-muted-foreground">{scope.help}</p>
            </div>
            <span
              aria-hidden="true"
              className={cn(
                "mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5",
                scope.on ? "bg-primary" : "bg-muted-foreground/30",
                scope.locked && "opacity-60",
              )}
            >
              <span
                className={cn(
                  "h-4 w-4 rounded-full bg-white",
                  scope.on && "translate-x-4",
                )}
              />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Open Agent Skills — four Markdown guides served over MCP or installed as files.
 * Source: backend/skills/<name>/SKILL.md, backend/skill_resources.py
 */
const SKILLS = [
  { name: "mygist", sub: "Core rules for reading, writing and proposing" },
  { name: "mygist-reading", sub: "Choosing a scope and lean retrieval" },
  { name: "mygist-writing", sub: "Write tools and duplicate advisories" },
  { name: "mygist-capture", sub: "What is worth proposing, and what is not" },
];

export function SkillsList() {
  return (
    <div className="min-w-0">
      <p className="mb-3 truncate font-mono text-xs text-muted-foreground">
        skill://mygist/&lt;name&gt;/SKILL.md
      </p>
      <div className="divide-y divide-border border-t border-border pt-2.5">
        {SKILLS.map((skill) => (
          <SpecimenRow key={skill.name} title={skill.name} sub={skill.sub} />
        ))}
      </div>
    </div>
  );
}

/**
 * Declarative sections — ten built-in packs plus one manifest to add another.
 * Source: backend/section_packs/<key>/manifest.json
 */
const SECTIONS = [
  "Profile",
  "Goals",
  "Knowledge",
  "Preferences",
  "Projects",
  "Lifestyle",
  "Media",
  "Aesthetics",
  "Circle",
  "Learning log",
];

export function SectionChips() {
  return (
    <div className="min-w-0">
      <ul className="flex flex-wrap gap-1.5">
        {SECTIONS.map((name) => (
          <li
            key={name}
            className="rounded-md bg-background px-2 py-1 text-xs text-foreground"
          >
            {name}
          </li>
        ))}
        <li className="rounded-md border border-dashed border-input px-2 py-1 text-xs text-muted-foreground">
          + Recipes
        </li>
      </ul>
      <pre className="mt-3 overflow-x-auto border-t border-border pt-3 font-mono text-xs leading-relaxed text-muted-foreground">
{`{ "key": "recipes", "title": "Recipes", "position": 80 }`}
      </pre>
    </div>
  );
}

/**
 * Self-hostable quick start.
 * Source: README.md lines 54-55, Dockerfile.
 */
export function Terminal() {
  return (
    <div className="-mx-6 -my-5 bg-ground-inverse px-6 py-5 text-on-inverse sm:-mx-8 sm:px-8">
      <p className="font-mono text-xs text-on-inverse/75">
        One container · port 1120 · your Postgres
      </p>
      <pre className="mt-3 overflow-x-auto font-mono text-xs leading-relaxed text-on-inverse">
        <span className="text-clay">$</span> docker build -t mygist .{"\n"}
        <span className="text-clay">$</span> docker run -p 1120:1120 \{"\n"}
        {"  "}-e DATABASE_URL=&quot;postgresql://…&quot; mygist
      </pre>
    </div>
  );
}

/**
 * The hero pair, left: the editor on Preferences.
 * Source: backend/section_packs/preferences/manifest.json.
 * Flat hairline rows (no nested bordered boxes) so it never triggers
 * nested-card noise and fits cleanly inside the Safari aspect ratio.
 */
export function PreferencesMock() {
  const fields = [
    ["Tone", "Short. No exclamation marks."],
    ["Detail level", "The answer first, then why."],
    ["Locale", "British English"],
  ];

  return (
    <div className="flex h-full flex-col bg-background text-left">
      <div className="flex items-center justify-between border-b border-border px-3 py-2 sm:px-4 sm:py-2.5">
        <span className="flex items-center gap-1.5">
          <Mark className="h-3.5 w-3.5 text-primary" />
          <span className="font-display text-[13px] font-semibold tracking-tight text-foreground">
            MyGist
          </span>
        </span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="hidden sm:inline">Saved</span>
          <span className="font-medium text-foreground">Maya</span>
        </span>
      </div>

      <div className="min-h-0 flex-1 px-3 py-3 sm:px-4 sm:py-4">
        <p className="text-xs font-semibold text-foreground sm:text-sm">
          Preferences · Communication
        </p>

        <dl className="mt-2.5 divide-y divide-border border-t border-border">
          {fields.map(([label, value]) => (
            <div key={label} className="py-2 sm:py-2.5">
              <dt className="text-[11px] leading-normal text-muted-foreground">{label}</dt>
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
 *
 * Deliberately plain: no chat client chrome, no client name or trademark.
 * Source: backend/server.py (`get_context`, `minimal` always-on preferences).
 */
export function AssistantMock() {
  return (
    <div className="flex h-full flex-col gap-3 bg-card p-4 text-left sm:p-5">
      <p className="text-xs leading-normal text-muted-foreground sm:text-[13px]">
        Draft a reply to the Northgate newsletter feedback.
      </p>

      {/* Flat hairline tool-call strip (not a nested bordered card). */}
      <div className="flex items-center gap-2 border-y border-border py-2">
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="font-mono text-xs font-medium text-foreground">
          get_context
        </span>
        <span className="truncate font-mono text-xs text-muted-foreground">
          scope: minimal
        </span>
        <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-primary" />
      </div>

      <div className="space-y-2 text-xs leading-relaxed text-foreground sm:text-[13px]">
        <p>
          Thanks for reading, and for taking the time to write. You are right
          that the June issue ran long.
        </p>
        <p>
          We are cutting it back this month: one lead story, two short notes,
          and the events list moves to the site. If it still runs over, tell me
          and I will trim it again.
        </p>
      </div>

      <p className="mt-auto border-t border-border pt-2.5 text-xs text-muted-foreground">
        Short, British spelling, no exclamation marks. Drawn from Preferences,
        which every scope returns.
      </p>
    </div>
  );
}

/** Tile id -> visual. Keyed by the same ids as content.js. */
export const TILE_MEDIA = {
  "scoped-reads": ScopePayload,
  search: SearchResults,
  proposals: ProposalCard,
  consent: ConsentPanel,
  skills: SkillsList,
  sections: SectionChips,
  "self-host": Terminal,
};
