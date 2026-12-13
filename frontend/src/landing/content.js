/**
 * The landing page's copy deck.
 *
 * Kept as data so every claim can be checked against the repository in code
 * review while keeping user-facing copy plain, concrete British English with
 * no internal file paths or system jargon.
 */
import { hasMark } from "@/lib/clients.js";

export const HERO = {
  headline: "Explain yourself once.",
  body: "Every new chat starts from nothing. MyGist keeps your role, stack, projects and writing style in one personal place, connected live to your AI assistants or exported as a clean Markdown file for anywhere else.",
  cta: "Join the waitlist",
  emailPlaceholder: "you@email.com",
  note: "Invite-only while it's small. One email when your invite lands.",
  signIn: { prefix: "Already have a code?", label: "Sign in." },
  openApp: { prefix: "You're signed in.", label: "Open the app." },
  clientsCaption: "Works with any assistant that supports MCP, plus a Markdown file export for everything else.",
  clientsNote:
    "MCP is the open standard AI tools use to connect to outside context. Open Agent Skills keep their habits consistent across apps.",
  source:
    "PRODUCT.md, README.md, docs/superpowers/specs/2026-12-11-persona-export-design.md",
};

/**
 * Clients named in the README as speaking MCP.
 * `mark` comes from `lib/clients.js` so logos stay in sync with the app.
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
  sub: "Keep one personal store instead of repeating yourself or pasting private details into shared team repos.",
  items: [
    {
      step: "Step 1",
      title: "Write your gist once.",
      body: "Add your role, projects and how you like answers written. Edit in the web app, or let an assistant suggest updates for your approval.",
      source: "PRODUCT.md, backend/section_packs/*/manifest.json",
    },
    {
      step: "Step 2",
      title: "Connect over MCP, or export a Markdown file.",
      body: "Paste one link into any MCP client and pick what it may do: read, suggest updates, or edit directly. For tools without MCP, copy or download a clean Markdown file.",
      source:
        "frontend/src/components/Consent.jsx, docs/superpowers/specs/2026-12-11-persona-export-design.md",
    },
    {
      step: "Step 3",
      title: "Your context travels.",
      body: "Open a different coding tool or chat assistant tomorrow and it already knows your preferences, without locking your context inside one vendor.",
      source: "PRODUCT.md, backend/skills/*/SKILL.md",
    },
  ],
};

/**
 * Multi-level personal context export (NAME.md) interactive preview.
 * Source: docs/superpowers/specs/2026-12-11-persona-export-design.md
 */
export const EXPORT_SHOWCASE = {
  headline: "Live over MCP. Portable as a Markdown file.",
  sub: "Connected assistants read your context live over MCP. When you use ChatGPT Custom Instructions, Claude Projects or any tool without MCP, export a clean Markdown file at the exact level of detail you choose.",
  filename: "LIAM.md",
  appSurface: "Copy or download from Settings in the app, or ask a connected assistant to fetch it.",
  neverExportedTitle: "What stays private in your Markdown file",
  neverExported: [
    {
      label: "People and private notes",
      detail: "Your Circle and notes about other people are excluded at every level.",
    },
    {
      label: "Contact details and secrets",
      detail: "Emails, links, tokens, passwords and keys are never included.",
    },
    {
      label: "Plain text, no AI rewrite",
      detail: "Built directly from what you saved, with nothing summarised or guessed.",
    },
    {
      label: "Never pushed to shared repos",
      detail: "Your personal context stays yours. Preview, copy or download only when you ask.",
    },
  ],
  levels: [
    {
      key: "minimal",
      label: "Minimal",
      uri: "mygist://export/minimal",
      budget: "Short · up to 25 lines",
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
      budget: "Balanced · up to 40 lines",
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
      budget: "Work record · full projects & goals",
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
      budget: "Everything you've enabled",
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
  source: "docs/superpowers/specs/2026-12-11-persona-export-design.md",
};

/**
 * Interactive web editor showcase — mirrors the real app's Header, Rail,
 * SubsectionCard hairline structure, autosave tick and Review inbox loop.
 * Source: frontend/src/shell/Rail.jsx, Header.jsx, SubsectionCard.jsx
 */
export const EDITOR_SHOWCASE = {
  headline: "Two doors, one store. Edit in the app anytime.",
  sub: "Assistants connect over MCP first, and the web editor gives you direct control over every word. Try editing fields, adding tools, or approving a suggestion in the live app preview below.",
  source:
    "PRODUCT.md, frontend/src/shell/Rail.jsx, frontend/src/shell/Header.jsx, frontend/src/renderers/SubsectionCard.jsx",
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
      body: "Assistants ask for only the slice they need: your name and tone for a quick question, or your stack and projects for deeper work, so a long profile never bloats the chat.",
      source: "backend/server.py, backend/section_packs/*/manifest.json",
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
      body: "Nothing saves behind your back. When an assistant spots something worth keeping, it proposes an update with its reason and your exact words. You approve, edit, or reject it for good.",
      source: "backend/proposals_store.py, backend/scopes.py",
    },
    {
      id: "consent",
      group: "read",
      span: 1,
      title: "Permissions per assistant",
      body: "Connect with one link and choose what each tool may do: read your context, suggest updates for your review, or edit directly.",
      source: "frontend/src/components/Consent.jsx",
    },
    {
      id: "skills",
      group: "extend",
      span: 1,
      title: "Open Agent Skills",
      body: "Four short guides follow the open Agent Skills standard so every connected assistant handles reading, writing and suggestions the same way.",
      source: "backend/skills/*/SKILL.md, backend/skill_resources.py",
    },
    {
      id: "sections",
      group: "extend",
      span: 1,
      title: "Customisable sections",
      body: "Start with ten built-in sections for work, preferences and projects, and turn optional ones on or add your own custom sections anytime.",
      source: "backend/section_packs/*/manifest.json",
    },
    {
      id: "self-host",
      group: "extend",
      span: 1,
      title: "Your own database, erasable",
      body: "Run MyGist yourself with one container and your own Postgres database, export everything anytime, or erase your account completely.",
      source: "README.md, Dockerfile, frontend/src/components/settings/DeleteAccount.jsx",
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
          a: "Built-in memory stays locked inside one app when you switch tools. MyGist keeps your context in a readable database you control, shared live over MCP with open Agent Skills and exportable as clean Markdown or a full backup.",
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
          a: "Only if you allow it. Each connection gets read-only, suggest-for-approval, or direct editing. Suggestions wait in your review queue with a reason and your quote until you approve them, and anything you reject is never raised again.",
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
          a: "In a Postgres database as readable JSON, one record per section. Self-host and the database is yours; on the hosted beta it lives on our server, and you can export or delete it whenever you want.",
        },
        {
          q: "Can I get everything back out?",
          a: "Yes. Download a complete backup archive from Settings anytime, or export a clean Markdown file at Minimal, Standard, Professional or Full detail.",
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
  sub: "Leave your email and we'll send an invite when a slot opens.",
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
