/**
 * The landing page's copy deck.
 *
 * Kept as data rather than inlined in JSX because every line here is sourced,
 * and a source is easier to keep honest next to the string it justifies. The
 * design spec records the rule that produced this file:
 *
 *   > This is the third time on this branch that plausible-looking product UI
 *   > has been drawn from imagination rather than from the repository.
 *   > The rule: a bento visual cites a file.
 *
 * The same rule applies to prose. Nothing here describes behaviour that is not
 * in the repository or confirmed in the 2026-12-11 product specs, and the
 * `source` fields say where to check.
 */
import { hasMark } from "@/lib/clients.js";

export const HERO = {
  headline: "Explain yourself once.",
  body: "Every new chat starts from nothing. MyGist keeps your role, stack, projects and writing preferences in one personal context hub, served live to MCP clients with open Agent Skills, or exported as NAME.md for any assistant without MCP.",
  cta: "Join the waitlist",
  emailPlaceholder: "you@email.com",
  note: "Invite-only while it's small. One email when your invite lands.",
  signIn: { prefix: "Already have a code?", label: "Sign in." },
  openApp: { prefix: "You're signed in.", label: "Open the app." },
  clientsCaption: "Connect once over MCP, or take a clean NAME.md file anywhere else.",
  clientsNote:
    "MCP is the open standard AI clients use to connect to outside tools. Agent Skills keep how they read and propose consistent.",
  source:
    "PRODUCT.md, README.md, docs/superpowers/specs/2026-12-11-persona-export-design.md",
};

/**
 * Clients named in the README as speaking MCP.
 *
 * `mark` says whether a logo file exists in public/landing/logos/, and comes
 * from `lib/clients.js` rather than from a boolean typed here.
 */
export const CLIENTS = [
  { name: "Claude", slug: "claude", mark: hasMark("claude") },
  { name: "Codex", slug: "codex", mark: hasMark("codex") },
  { name: "Cursor", slug: "cursor", mark: hasMark("cursor") },
  { name: "Raycast", slug: "raycast", mark: hasMark("raycast") },
  { name: "Notion AI", slug: "notion", mark: hasMark("notion") },
  { name: "Hermes", slug: "hermes", mark: hasMark("hermes") },
];

export const STEPS = {
  headline: "Three steps, then every chat starts with you.",
  sub: "Keep one personal store instead of re-typing instructions or leaking private context into shared repositories.",
  items: [
    {
      step: "Step 1",
      title: "Write your gist once.",
      body: "Your role, stack, projects and how you want answers written. Edit directly in the web app, or let an assistant suggest durable changes for your approval.",
      source: "PRODUCT.md, backend/section_packs/*/manifest.json",
    },
    {
      step: "Step 2",
      title: "Connect over MCP, or export NAME.md.",
      body: "Paste one URL into any MCP client and choose what it may do on the consent screen: read, suggest for approval, or write directly. For tools without MCP, copy or download a scoped Markdown file.",
      source:
        "frontend/src/components/Consent.jsx, docs/superpowers/specs/2026-12-11-persona-export-design.md",
    },
    {
      step: "Step 3",
      title: "Your context travels.",
      body: "Open a different coding agent or general assistant tomorrow and it already knows the same rules, with zero lock-in to one vendor's memory.",
      source: "PRODUCT.md, backend/skills/*/SKILL.md",
    },
  ],
};

/**
 * Multi-level personal context export (NAME.md) interactive preview.
 * Source: docs/superpowers/specs/2026-12-11-persona-export-design.md
 * (Sections 2, 3, 4, 8, 9 and 10).
 *
 * Uses the repository's landing demo persona (Maya Ellis) so the hero, export
 * showcase and feature specimens stay coherent as one account.
 */
export const EXPORT_SHOWCASE = {
  headline: "Live over MCP. Portable as NAME.md.",
  sub: "MCP is the primary channel when a client supports it. When you are in ChatGPT Custom Instructions, Claude Projects or another personal client setup, export one deterministic Markdown file at the exact level of detail you want.",
  filename: "LIAM.md",
  appSurface: "Copy or download from Settings -> Data, or ask a connected agent for the resource URI.",
  neverExportedTitle: "Never leaves your account in NAME.md",
  neverExported: [
    {
      label: "Circle & third-party notes",
      detail: "Other people's names and notes are excluded at every level.",
    },
    {
      label: "Contact details, nationality & credentials",
      detail: "Emails, links, instance URLs, tokens and secret patterns are never rendered.",
    },
    {
      label: "Deterministic, no model involved",
      detail: "Rendered straight from stored fields with nothing summarised or inferred.",
    },
    {
      label: "Approval stays with you",
      detail: "MyGist never writes into shared repositories; you preview, copy or download.",
    },
  ],
  levels: [
    {
      key: "minimal",
      label: "Minimal",
      uri: "mygist://export/minimal",
      budget: "Up to 2,000 chars · 25 lines",
      bestFor: "Pasting into a fresh chat or tight custom instructions box.",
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

The rest of Liam's persona is in MyGist. If the \`mygist\` MCP server is
connected, \`search_context\` and \`get_entity\` read it, and \`get_context\`
gives an overview.`,
    },
    {
      key: "standard",
      label: "Standard",
      uri: "mygist://export/standard",
      budget: "Up to 4,000 chars · 40 lines",
      bestFor: "Claude Projects, ChatGPT Custom Instructions, or an ongoing personal setup.",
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

The rest of Liam's persona is in MyGist. If the \`mygist\` MCP server is
connected, \`search_context\` and \`get_entity\` read it, and \`get_context\`
gives an overview.`,
    },
    {
      key: "professional",
      label: "Professional",
      uri: "mygist://export/professional",
      budget: "Up to 32,000 chars",
      bestFor: "A full working record: organisation, skills, projects, goals and inventory.",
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
  Status: active · MCP-first personal context hub.

## Goals

- **Ship multi-level NAME.md export and Agent Skills conformance**

## Knowledge

- **Python** (expert) · **Postgres** (proficient) · **Docker** (proficient)

The rest of Liam's persona is in MyGist. Contact details, nationality and
Circle remain excluded.`,
    },
    {
      key: "full",
      label: "Full",
      uri: "mygist://export/full",
      budget: "Unbounded · every enabled section",
      bestFor: "Everything about you that MyGist may export, in one readable document.",
      markdown: `<!-- MyGist export: LIAM.md, full, 11 December 2026 -->
# Liam

Written by MyGist on 11 December 2026 from Liam's persona, at the full
level. It is a copy, so it can be out of date.

## Included in Full
- Everything from Minimal, Standard and Professional
- Lifestyle, hobbies, values and wellness
- Learning log, reading notes, Media and Aesthetics (when enabled)

## Always excluded
- Circle (other people), contact details, nationality, instance URL, tokens
  and any disabled section. Use Settings -> Data -> Export backup for a full
  restorable JSON archive.`,
    },
  ],
  source: "docs/superpowers/specs/2026-12-11-persona-export-design.md",
};

/**
 * Architectural feature breakdown.
 * Every tile names the repository file or confirmed spec its claim is checked
 * against.
 */
export const BENTO = {
  headline: "Built for control, not vendor lock-in.",
  sub: "Two equal doors into one store: your connected assistants and the web editor.",
  groups: [
    { key: "read", label: "How assistants read and propose" },
    { key: "extend", label: "Open standards and ownership" },
  ],
  sourcing:
    "Every claim on this page names the repository file it was checked against.",
  tiles: [
    {
      id: "scoped-reads",
      group: "read",
      span: 2,
      title: "Scoped reads",
      body: "An assistant asks for a named scope and gets only that slice, capped at 32,000 characters. Minimal carries your name, role and tone rules; professional adds your stack, projects and goals.",
      source: "backend/server.py, backend/section_packs/*/manifest.json",
    },
    {
      id: "search",
      group: "read",
      span: 1,
      title: "Lean hybrid search",
      body: "MyGist returns ranked full-text and optional pgvector snippets first, then fetches a full entry only via get_entity when needed, so a long persona never floods the conversation.",
      source: "backend/search_index.py",
    },
    {
      id: "proposals",
      group: "read",
      span: 2,
      title: "Approval-gated proposals",
      body: "Nothing lands behind your back. When an assistant spots something durable, it proposes an update with its reasoning and your exact quote. You approve, edit, or reject it for good.",
      source: "backend/proposals_store.py, backend/scopes.py",
    },
    {
      id: "consent",
      group: "read",
      span: 1,
      title: "Explicit consent per client",
      body: "Connect with one URL over OAuth or a scoped bearer token. Choose whether each client may read, suggest changes for approval, or write directly.",
      source: "frontend/src/components/Consent.jsx",
    },
    {
      id: "skills",
      group: "extend",
      span: 1,
      title: "Open Agent Skills",
      body: "Four Markdown guides follow the Agent Skills standard and ship over MCP at skill://mygist/<name>/SKILL.md or as files, keeping reading and proposing consistent across clients.",
      source: "backend/skills/*/SKILL.md, backend/skill_resources.py",
    },
    {
      id: "sections",
      group: "extend",
      span: 1,
      title: "Declarative sections",
      body: "Ten persona sections out of the box, and adding an eleventh is one declarative JSON manifest with no backend or frontend code.",
      source: "backend/section_packs/*/manifest.json",
    },
    {
      id: "self-host",
      group: "extend",
      span: 1,
      title: "Your own Postgres, erasable",
      body: "One Docker image serves the editor, REST API, MCP endpoint and docs. Point it at your own Postgres, export anytime, or delete your account cleanly.",
      source: "README.md, Dockerfile, frontend/src/components/settings/DeleteAccount.jsx",
    },
  ],
};

/**
 * Nine questions in three groups, built against docs-site/content/docs/use/faq.mdx,
 * README.md, Consent.jsx, and the 2026-12-11 persona export design.
 *
 * Every question ships closed (asserted in Landing.test.jsx).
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
          a: "Any client that speaks MCP: Claude, Codex, Cursor, Raycast, Notion AI and Hermes. Clients that speak OAuth connect with the URL and a consent screen; anything without a browser uses a scoped token. For assistants without MCP, such as ChatGPT Custom Instructions or Claude Projects, you can export a clean NAME.md file.",
        },
        {
          q: "How is this different from my client's built-in memory?",
          a: "Built-in memory lives inside one vendor's product and stays behind when you switch tools. MyGist is structured JSON in Postgres that you control, reachable over MCP with open Agent Skills and exportable as readable Markdown or a full JSON backup.",
        },
        {
          q: "Can I use it from more than one client?",
          a: "Yes. Connect each client with OAuth or its own scoped token, point them at the same URL, and they share one personal context store with no sync step because there is only one copy.",
        },
      ],
    },
    {
      label: "What it can see and change",
      items: [
        {
          q: "Does MyGist read my conversations?",
          a: "No. MCP tools are passive and run only when a client calls them, so MyGist never sees a message a client did not send it and there is no background process watching your chats.",
        },
        {
          q: "Can an assistant change my gist without asking?",
          a: "Only if you let it. Every connection gets read-only, suggest-for-approval, or write-directly. Suggested updates sit in your review queue with reasoning and a quote until you approve them, and anything you reject is never raised again.",
        },
        {
          q: "Can other users or shared repos see my persona?",
          a: "No. Every read and write is scoped to the account behind the credential, and MyGist never asks you to commit personal context into shared project repositories.",
        },
      ],
    },
    {
      label: "Where it lives",
      items: [
        {
          q: "Where does my data actually live?",
          a: "In a Postgres database, as structured JSON: one row per section, per account. Self-host and that database is yours; on the hosted beta it sits on our server, and you can export or erase it whenever you want.",
        },
        {
          q: "Can I get everything back out?",
          a: "Yes. Download a full restorable JSON backup from Settings -> Data, ask a connected assistant for get_raw, or export a clean NAME.md document at Minimal, Standard, Professional or Full detail (or via mygist://export/{level}).",
        },
        {
          q: "Can I run it myself?",
          a: "Yes. One Docker image serves the web UI, REST API, MCP endpoint and documentation, and you point it at your own Postgres so nobody else is hosting your data.",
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
  sub: "Leave your email and we'll send an invite when a slot opens.",
  cta: "Join the waitlist",
  note: "One email when your invite lands, and nothing else.",
  noteLink: { label: "What we store", href: "/docs/privacy" },
  done: "You're on the list. We'll email you when a slot opens.",
};

export const FOOTER = {
  blurb: "MCP-first personal context hub. Write yourself down once, keep it yours.",
  status: "Invite-only while it's small.",
  groups: [
    {
      label: "Product",
      links: [
        { label: "How it works", href: "#how-it-works" },
        { label: "NAME.md export", href: "#export" },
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
