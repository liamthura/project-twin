/**
 * The landing page's copy deck.
 *
 * Kept as data so every claim can be checked against the repository in code
 * review while keeping user-facing copy plain, concrete British English with
 * no internal file paths or system jargon.
 */

export const HERO = {
  headline: "Explain yourself once.",
  body: "Every new chat starts from nothing. MyGist keeps your role, stack, projects and writing style in one personal place — connected live to your AI assistants over MCP, imported from memories you already have, or exported as a personal MYGIST-PRIME.md card or clean Markdown file.",
  cta: "Join the waitlist",
  emailPlaceholder: "you@email.com",
  note: "Invite-only while it's small. One email when your invite lands.",
  signIn: { prefix: "Already have a code?", label: "Sign in." },
  openApp: { prefix: "You're signed in.", label: "Open the app." },
  quickConnect: {
    label: "MCP & Skill setup prompt",
    prompt:
      "Connect to my MyGist MCP server, read my preferences with get_context(minimal), and queue updates for my approval.",
  },
  source:
    "PRODUCT.md, README.md, backend/persona_export.py, backend/memory_import.py, backend/persona_prime.py",
};

/**
 * Supported AI clients shown in the Hero & Closing compatibility strip
 * (live MCP clients plus explicit Markdown export targets such as ChatGPT).
 * Kept in step with `lib/clients.js` (`clients.test.js` guards MCP slugs).
 */
export const COMPAT_CLIENTS = [
  { name: "Claude", slug: "claude" },
  { name: "ChatGPT", slug: "chatgpt", mode: "export" },
  { name: "Cursor", slug: "cursor" },
  { name: "Codex", slug: "codex" },
  { name: "Raycast", slug: "raycast" },
  { name: "Notion AI", slug: "notion" },
];

/**
 * Paired Workflow Chapters (01 / 02 / 03).
 *
 * Each chapter pairs a plain-English prompt and quiet `MYGIST CALLS` strip on
 * the left with concrete proof on the right.
 */
export const WORKFLOW_CHAPTERS = {
  headline: "How every chat starts with you.",
  sub: "Write naturally up front. MyGist quietly serves the right slice underneath — or exports a clean Markdown file whenever you move to another tool.",
  chapters: [
    {
      id: "skip-intro",
      number: "01",
      title: "Skip the intro.",
      explanation:
        "Your assistant reads your writing style and formatting rules before its first reply, so you get direct answers with zero throat-clearing.",
      prompt:
        "Compare two ways to run our team's weekly status update and recommend one.",
      calls: ["get_context(minimal)", "~350 tokens", "preferences: always on"],
      proof: {
        headerLeft: "First message",
        headerRight: "Zero preamble",
        answerLead:
          "Use a short written Friday note instead of a Monday status call. It takes three minutes to read and leaves a searchable record.",
        points: [
          "Three lines per person: shipped, next, and blocked.",
          "Post by 4pm Friday so Monday opens on decisions, not recaps.",
          "Keep live calls strictly for blockers that need two people at once.",
        ],
        answerFollow:
          "Say if you want a three-line template ready to paste into your team channel.",
        footerLeft: "Applied: preferences · response_format",
        footerRight: "0 intro lines",
      },
      source: "backend/server.py (get_context minimal), backend/skills/mygist/SKILL.md",
    },
    {
      id: "scoped-privacy",
      number: "02",
      title: "Share work, keep life private.",
      explanation:
        "Ask a work question and MyGist loads only your work slice. Your circle, contact details and personal routines stay locked out of scope.",
      prompt:
        "Draft a short Q2 engineering update covering my active projects and current stack.",
      calls: [
        'get_context(scope="professional")',
        'detail="titles"',
        "circle: excluded",
      ],
      proof: {
        headerLeft: "Scoped retrieval",
        headerRight: 'scope="professional"',
        includedLabel: "Loaded for this chat",
        included: [
          {
            field: "Role & stack",
            detail: "Backend engineer · Python, Postgres, Docker",
          },
          {
            field: "Active projects",
            detail: "Query audit pipeline · Monthly newsletter",
          },
          {
            field: "Writing style",
            detail: "Short paragraphs, answer first, British English",
          },
        ],
        excludedLabel: "Kept out of scope",
        excluded: [
          {
            field: "circle",
            detail: "Family, friends and personal notes",
          },
          {
            field: "profile.contact",
            detail: "Email addresses and private links",
          },
          {
            field: "lifestyle",
            detail: "Personal routines, hobbies and wellness",
          },
        ],
        footerLeft: "Work slice only",
        footerRight: "3 loaded · 3 private groups locked out",
      },
      source: "backend/sections.py (SCOPES), backend/server.py (not_in_this_scope)",
    },
    {
      id: "portable-export",
      number: "03",
      title: "Take your gist anywhere as a Markdown file.",
      explanation:
        "Using ChatGPT Custom Instructions, Claude Projects or any tool without MCP? Export a clean Markdown file, a personal MYGIST-PRIME.md card, or a MyGist Card at the exact level of detail you want.",
      prompt:
        "Export my standard Markdown profile so I can paste it into a new assistant.",
      source:
        "backend/persona_export.py, backend/persona_prime.py, docs-site/content/docs/use/export.mdx",
    },
  ],
};

/**
 * Multi-level personal context export interactive preview (anchored in Chapter 03).
 * Source: backend/persona_export.py, docs-site/content/docs/use/export.mdx
 */
export const EXPORT_SHOWCASE = {
  headline: "Live over MCP. Portable as a Markdown file.",
  sub: "Connected assistants read your context live over MCP. When you use ChatGPT Custom Instructions, Claude Projects or any tool without MCP, export a clean Markdown file at the exact level of detail you choose.",
  filename: "LIAM.md",
  appSurface: "Copy or download from Settings in the app, or fetch over MCP.",
  levels: [
    {
      key: "minimal",
      label: "Minimal",
      uri: "mygist://export/minimal",
      budget: "≤2,000 chars · 25 lines",
      artifactSummary: "quick identity & style",
      bestFor: "Pasting into a fresh chat or a short custom instructions box.",
      markdown: `<!-- MyGist export: LIAM.md, minimal, 11 December 2026 -->
# Liam

Written by MyGist on 11 December 2026 from Liam's persona, at the minimal
level. It is a copy, so it can be out of date.

## At a glance

- **Call them** Liam.
- **Role**: Backend developer at Acme.
- **About**: I build small tools for people who live in AI assistants all day.
- **How to write for them**:
  - Short answers, code first and explanation after.
  - Lead with the recommendation; list alternatives only if I ask.

The rest of Liam's persona is in MyGist. Connected assistants can read more
whenever they need it.`,
    },
    {
      key: "standard",
      label: "Standard",
      uri: "mygist://export/standard",
      budget: "≤4,000 chars · 40 lines",
      artifactSummary: "short reviewed profile",
      bestFor: "Claude Projects, ChatGPT Custom Instructions, or everyday personal setups.",
      markdown: `<!-- MyGist export: LIAM.md, standard, 11 December 2026 -->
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

The rest of Liam's persona is in MyGist. Connected assistants can read more
whenever they need it.`,
    },
    {
      key: "professional",
      label: "Professional",
      uri: "mygist://export/professional",
      budget: "≤32,000 chars · work only",
      artifactSummary: "work-scoped profile",
      bestFor: "Work history, skills, active projects, goals and tools in one document.",
      markdown: `<!-- MyGist export: LIAM.md, professional, 11 December 2026 -->
# Liam

Written by MyGist on 11 December 2026 from Liam's persona, at the professional
level. It is a copy, so it can be out of date.

## At a glance & working with them
(Includes everything from Minimal and Standard, plus organisation and languages.)

## Projects

- **Solterra**
  Status: active · Solar output tracker and inverter dashboard.
- **MyGist**
  Status: active · Personal context hub for AI assistants.

## Goals

- **Ship multi-level Markdown export and open Agent Skills**

## Knowledge

- **Python** (expert) · **Postgres** (proficient) · **Docker** (proficient)

The rest of Liam's persona is in MyGist. Contact details, nationality and
Circle remain excluded.`,
    },
    {
      key: "full",
      label: "Full",
      uri: "mygist://export/full",
      budget: "No limit · all enabled",
      artifactSummary: "complete enabled sections",
      bestFor: "Every enabled section of your persona in one readable Markdown file.",
      markdown: `<!-- MyGist export: LIAM.md, full, 11 December 2026 -->
# Liam

Written by MyGist on 11 December 2026 from Liam's persona, at the full
level. It is a copy, so it can be out of date.

## Included in Full
- Everything from Minimal, Standard and Professional
- Lifestyle, hobbies, values and wellness
- Learning log, reading notes, Media and Aesthetics (when enabled)

## Always excluded
- Circle (other people), contact details, nationality, instance links, tokens
  and any section you have turned off. Use Settings to download a complete
  restorable backup archive.`,
    },
  ],
  source: "backend/persona_export.py, docs-site/content/docs/use/export.mdx",
};

/**
 * 4-Row Privacy & Budget Receipt table aligned with shipped MYGIST-1.
 * Source: backend/persona_export.py, docs-site/content/docs/use/export.mdx
 */
export const PRIVACY_RECEIPT = {
  headline: "Four clear levels. Zero surprises.",
  sub: "Every export and scoped read follows a fixed budget with read-only receipts — built locally with zero external egress by default, no AI rewriting, and no hidden uploads.",
  rows: [
    {
      level: "Minimal",
      description: "identity, response style, top preferences",
      budget: "≤2,000 chars · 25 lines",
    },
    {
      level: "Standard",
      description:
        "short reviewed profile (who you are, how to write for you, stack, what's on your mind)",
      budget: "≤4,000 chars · 40 lines",
    },
    {
      level: "Professional",
      description:
        "work-scoped profile · roles, skills, working style (personal life excluded)",
      budget: "≤32,000 chars · work only",
    },
    {
      level: "Full",
      description:
        "complete enabled sections · everything you turned on, never truncated",
      budget: "No limit · all enabled",
    },
  ],
  footnoteLead: "Always private:",
  footnote:
    "circle, contact details, and nationality are never exported; credentials and API keys are automatically blocked.",
  source:
    "backend/persona_export.py, backend/secret_patterns.py, backend/context_receipts.py, docs-site/content/docs/use/export.mdx",
};

/**
 * Interactive web editor showcase — mirrors the real app's Header, Rail,
 * SubsectionCard hairline structure, autosave tick and Review inbox loop.
 * Source: frontend/src/shell/Rail.jsx, Header.jsx, SubsectionCard.jsx
 */
export const EDITOR_SHOWCASE = {
  headline: "Two doors, one store. Edit in the app anytime.",
  sub: "Assistants connect over MCP first, and the web workbench gives you direct control over every word — with browser-only Quarantine for risky edits, Curator health checks, and Time Machine rollback. Try editing fields, adding tools, or approving a suggestion below.",
  source:
    "PRODUCT.md, frontend/src/shell/Rail.jsx, frontend/src/shell/Header.jsx, frontend/src/components/OverviewPage.jsx, frontend/src/components/TimeMachineView.jsx",
};

/**
 * Capability showcase.
 * Every tile cites its real backing file in `source` while keeping visible
 * prose plain, clear and jargon-free.
 */
export const BENTO = {
  headline: "Built for control, not vendor lock-in.",
  sub: "Try the demos below to see how your assistants read, search and suggest updates.",
  groups: [
    { key: "read", label: "How assistants read and suggest updates" },
    { key: "extend", label: "Open standards and ownership" },
  ],
  tiles: [
    {
      id: "scoped-reads",
      group: "read",
      span: 2,
      title: "Scoped reads",
      body: "Assistants ask for only the slice they need with read-only token receipts: your name and tone for a quick question, or your stack and projects for deeper work, so a long profile never bloats the chat.",
      source:
        "backend/server.py, backend/context_receipts.py, backend/section_packs/*/manifest.json",
    },
    {
      id: "search",
      group: "read",
      span: 1,
      title: "Smart search",
      body: "Finds the most relevant notes first and opens only the entry that matters, keeping answers fast and focused even after years of context.",
      source: "backend/search_index.py",
    },
    {
      id: "proposals",
      group: "read",
      span: 2,
      title: "Approval-gated suggestions",
      body: "Nothing saves behind your back. Assistant suggestions wait in Review with a reason and your exact words, while Integrity Guard quarantines secrets and risky instructions in the browser until you edit or reject them.",
      source:
        "backend/proposals_store.py, backend/integrity_guard.py, backend/scopes.py",
    },
    {
      id: "consent",
      group: "read",
      span: 1,
      title: "Permissions per assistant",
      body: "Connect with one link, bring existing memories in from other tools, and choose what each assistant may do: read only, suggest for review, or edit directly.",
      source: "frontend/src/components/Consent.jsx, backend/memory_import.py",
    },
    {
      id: "skills",
      group: "extend",
      span: 1,
      title: "Open Agent Skills",
      body: "Four read-only Agent Skills are served directly over MCP alongside portable MYGIST-PRIME.md and MyGist Card exports, so every assistant handles your context the same way.",
      source:
        "backend/skills/*/SKILL.md, backend/skill_resources.py, backend/persona_prime.py, backend/persona_export.py",
    },
    {
      id: "sections",
      group: "extend",
      span: 1,
      title: "Customisable sections",
      body: "Start with ten built-in sections, turn optional ones on or add custom sections anytime, and roll back any import or edit with Time Machine snapshots and batch undo.",
      source:
        "backend/section_packs/*/manifest.json, backend/persona_store.py, frontend/src/components/TimeMachineView.jsx",
    },
    {
      id: "self-host",
      group: "extend",
      span: 1,
      title: "Your own database, erasable",
      body: "Run MyGist yourself with one container and your own Postgres database, zero external egress by default with a live egress ledger, full backup export, or complete erasure.",
      source:
        "README.md, Dockerfile, backend/embeddings.py, backend/main.py, frontend/src/components/mcp/TrustPanel.jsx",
    },
  ],
};

/**
 * Nine common questions in three groups. Every question ships closed.
 */
export const FAQ = {
  headline: "Common questions.",
  sub: "The nine that come up most. The rest are in the docs.",
  groups: [
    {
      label: "Before you connect",
      items: [
        {
          q: "Which AI clients does this work with?",
          a: "Any client that supports MCP: Claude, Codex, Cursor, Raycast, Notion AI and Hermes. Clients with a browser connect with one link and a consent screen; terminal tools use a scoped token. For assistants without MCP, such as ChatGPT Custom Instructions or Claude Projects, export a clean Markdown file.",
        },
        {
          q: "How is this different from my client's built-in memory?",
          a: "Built-in memory stays locked inside one app when you switch tools. MyGist lets you bring existing memories in, keeps your context in a readable database you control, serves it live over MCP with read-only Agent Skills, and exports it as a personal MYGIST-PRIME.md card, MyGist Card, clean Markdown file, or full backup.",
        },
        {
          q: "Can I use it from more than one client?",
          a: "Yes. Connect each tool to the same MyGist link and they all read from one place with no syncing needed, because there is only one copy.",
        },
      ],
    },
    {
      label: "What it can see and change",
      items: [
        {
          q: "Does MyGist read my conversations?",
          a: "No. MyGist only responds when an assistant asks for your context or sends a suggestion. Nothing runs in the background watching your chats.",
        },
        {
          q: "Can an assistant change my gist without asking?",
          a: "Only if you allow it. Each connection gets read-only, suggest-for-approval, or direct editing. Suggestions wait in your review queue with a reason and your quote, Integrity Guard quarantines secrets and risky instructions in the browser, rejected items are never raised again, and Time Machine lets you undo any edit or import.",
        },
        {
          q: "Can other users or shared repos see my persona?",
          a: "No. Every read and write is isolated to your account, and MyGist never asks you to commit personal context into shared project repositories.",
        },
      ],
    },
    {
      label: "Where it lives",
      items: [
        {
          q: "Where does my data actually live?",
          a: "In a Postgres database as readable JSON, one record per section, with zero external egress by default and a live egress ledger in Trust & Privacy. Self-host and the database is yours; on the hosted beta it lives on our server, and you can export or delete it whenever you want.",
        },
        {
          q: "Can I get everything back out?",
          a: "Yes. Download a complete backup archive anytime, or export a personal MYGIST-PRIME.md card, MyGist Card, or clean Markdown file at Minimal, Standard, Professional or Full detail.",
        },
        {
          q: "Can I run it myself?",
          a: "Yes. One Docker container serves the web editor, API, MCP connection and documentation, connected to your own Postgres database so nobody else hosts your data.",
        },
      ],
    },
  ],
  contact: {
    title: "Still stuck?",
    sub: "Two ways out, the quicker one first.",
    options: [
      { label: "Send an email", href: "mailto:liam@thuradev.qzz.io", primary: true },
      { label: "Read the documentation", href: "/docs", primary: false },
    ],
  },
};

export const CLOSING = {
  headline: "Stop starting from nothing.",
  sub: "Leave your email and we'll send an invite when a slot opens — then connect every assistant in one paste.",
  cta: "Join the waitlist",
  note: "One email when your invite lands, and nothing else.",
  noteLink: { label: "What we store", href: "/docs/privacy" },
  done: "You're on the list. We'll email you when a slot opens.",
};

export const FOOTER = {
  blurb: "Personal context for your AI assistants. Write yourself down once, keep it yours.",
  status: "Invite-only while it's small.",
  groups: [
    {
      label: "Product",
      links: [
        { label: "How it works", href: "#how-it-works" },
        { label: "Markdown export", href: "#export" },
        { label: "Levels & privacy", href: "#budgets" },
        { label: "Web editor", href: "#editor" },
        { label: "What it does", href: "#what-it-does" },
        { label: "FAQ", href: "#faq" },
        { label: "Docs", href: "/docs" },
      ],
    },
    {
      label: "Developers",
      links: [
        { label: "Self-host", href: "/docs/run" },
        // Repository is private ("License: TBD -- currently private" in README.md).
        { label: "GitHub", href: null },
      ],
    },
    {
      label: "Legal",
      links: [{ label: "Privacy", href: "/docs/privacy" }],
    },
  ],
};
