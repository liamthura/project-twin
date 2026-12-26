import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowCounterClockwiseIcon,
  CaretDownIcon,
  CaretRightIcon,
  CheckIcon,
  FolderSimpleIcon,
  GearIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  TargetIcon,
  TrayIcon,
  UserIcon,
  XIcon,
} from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { MatPanel } from "@/components/ui/mat-panel";
import { cn } from "@/lib/utils";
import { Mark } from "./Brand";
import { EDITOR_SHOWCASE } from "./content";
import { Section, SectionHeader } from "./primitives";

const INITIAL_DATA = {
  profile: {
    preferredName: "Maya",
    role: "Backend engineer",
    location: "Manchester",
    about: "Builds internal data tools and edits the Northgate newsletter.",
  },
  preferences: {
    tone: "Short answers, direct and plain.",
    detailLevel: "Lead with the recommendation, then why.",
    locale: "British English",
    tools: ["Python", "TypeScript", "SQL", "Postgres", "Docker"],
    likesDislikes: [
      { id: "ld-1", stance: "Like", item: "Dry humour and worked examples" },
      { id: "ld-2", stance: "Dislike", item: "Hedging and filler openers" },
    ],
  },
  projects: [
    {
      id: "proj-1",
      name: "Monthly newsletter",
      status: "active",
      notes: "Community engineering digest for Northgate.",
    },
    {
      id: "proj-2",
      name: "Query audit pipeline",
      status: "active",
      notes: "Automated Postgres schema checks before deploys.",
    },
  ],
  goals: [
    {
      id: "goal-1",
      title: "Finish scoped credentials rollout",
      target: "Q1",
      done: false,
    },
    {
      id: "goal-2",
      title: "Publish monthly architecture notes",
      target: "Ongoing",
      done: false,
    },
  ],
};

const INITIAL_SUGGESTIONS = [
  {
    id: "sug-1",
    client: "Claude",
    targetSection: "projects",
    action: "Update project",
    title: "Monthly newsletter",
    detail: "Maya owns this end to end from June.",
    quote: "I've taken the newsletter over from Dan.",
    apply: (prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === "proj-1"
          ? { ...p, notes: "Maya owns this end to end from June." }
          : p,
      ),
    }),
  },
  {
    id: "sug-2",
    client: "Cursor",
    targetSection: "preferences",
    action: "Add tool to Code style",
    title: "pytest",
    detail: "Use pytest fixtures for backend test suites.",
    quote: "Always use pytest fixtures rather than mocks in our backend tests.",
    apply: (prev) => ({
      ...prev,
      preferences: {
        ...prev.preferences,
        tools: prev.preferences.tools.includes("pytest")
          ? prev.preferences.tools
          : [...prev.preferences.tools, "pytest"],
      },
    }),
  },
];

const NAV_SECTIONS = [
  {
    key: "preferences",
    title: "Preferences",
    Icon: GearIcon,
    bands: ["Communication", "Code style", "Likes & dislikes"],
  },
  {
    key: "profile",
    title: "Profile",
    Icon: UserIcon,
    bands: ["Basic details"],
  },
  {
    key: "projects",
    title: "Projects",
    Icon: FolderSimpleIcon,
    bands: ["Active projects"],
  },
  {
    key: "goals",
    title: "Goals",
    Icon: TargetIcon,
    bands: [],
  },
];

/**
 * Interactive web editor preview mirroring the real MyGist app shell:
 * sticky top header with search + live save state, 240px section rail with
 * Review inbox badge, hairline SubsectionCard sections with per-group save
 * ticks, and live edits that persist across sections.
 */
export function EditorShowcase() {
  const [section, setSection] = useState("preferences");
  const [data, setData] = useState(INITIAL_DATA);
  const [suggestions, setSuggestions] = useState(INITIAL_SUGGESTIONS);
  const [approvedNotice, setApprovedNotice] = useState(null);
  const [saveState, setSaveState] = useState("saved");
  const [saveAnnouncement, setSaveAnnouncement] = useState("");
  const [savedGroup, setSavedGroup] = useState(null);
  const [dirty, setDirty] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [newTool, setNewTool] = useState("");
  const [addingProject, setAddingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectNotes, setNewProjectNotes] = useState("");

  const saveTimerRef = useRef(null);
  const tickTimerRef = useRef(null);
  const announceTimerRef = useRef(null);
  const baseId = useId();

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (tickTimerRef.current) window.clearTimeout(tickTimerRef.current);
      if (announceTimerRef.current) window.clearTimeout(announceTimerRef.current);
    };
  }, []);

  const markSaved = (groupKey) => {
    setDirty(true);
    setSaveState("saving");
    setSaveAnnouncement("");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    if (tickTimerRef.current) window.clearTimeout(tickTimerRef.current);
    if (announceTimerRef.current) window.clearTimeout(announceTimerRef.current);

    saveTimerRef.current = window.setTimeout(() => {
      setSaveState("saved");
      setSavedGroup(groupKey);
      tickTimerRef.current = window.setTimeout(() => {
        setSavedGroup(null);
      }, 1500);
    }, 180);

    announceTimerRef.current = window.setTimeout(() => {
      setSaveAnnouncement("Saved");
    }, 600);
  };

  const updatePref = (key, value, groupKey = "communication") => {
    setData((prev) => ({
      ...prev,
      preferences: { ...prev.preferences, [key]: value },
    }));
    markSaved(groupKey);
  };

  const updateProfile = (key, value) => {
    setData((prev) => ({
      ...prev,
      profile: { ...prev.profile, [key]: value },
    }));
    markSaved("basic");
  };

  const handleAddTool = (event) => {
    event.preventDefault();
    const cleaned = newTool.trim();
    if (!cleaned) return;
    if (!data.preferences.tools.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      updatePref("tools", [...data.preferences.tools, cleaned], "code_style");
    }
    setNewTool("");
  };

  const handleRemoveTool = (tool) => {
    updatePref(
      "tools",
      data.preferences.tools.filter((t) => t !== tool),
      "code_style",
    );
  };

  const handleProjectStatus = (id, status) => {
    setData((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === id ? { ...p, status } : p)),
    }));
    markSaved("projects");
  };

  const handleAddProject = (event) => {
    event.preventDefault();
    const name = newProjectName.trim();
    if (!name) return;
    setData((prev) => ({
      ...prev,
      projects: [
        ...prev.projects,
        {
          id: `proj-${Date.now()}`,
          name,
          status: "active",
          notes: newProjectNotes.trim() || "Added directly in the web editor.",
        },
      ],
    }));
    setNewProjectName("");
    setNewProjectNotes("");
    setAddingProject(false);
    markSaved("projects");
  };

  const handleToggleGoal = (id) => {
    setData((prev) => ({
      ...prev,
      goals: prev.goals.map((g) => (g.id === id ? { ...g, done: !g.done } : g)),
    }));
    markSaved("goals");
  };

  const handleApproveSuggestion = (item) => {
    setData((prev) => item.apply(prev));
    setSuggestions((prev) => prev.filter((s) => s.id !== item.id));
    setApprovedNotice({
      title: item.title,
      section: item.targetSection,
    });
    markSaved(item.targetSection);
  };

  const handleRejectSuggestion = (id) => {
    setSuggestions((prev) => prev.filter((s) => s.id !== id));
    setDirty(true);
  };

  const handleReset = () => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    if (tickTimerRef.current) window.clearTimeout(tickTimerRef.current);
    if (announceTimerRef.current) window.clearTimeout(announceTimerRef.current);
    setData(INITIAL_DATA);
    setSuggestions(INITIAL_SUGGESTIONS);
    setApprovedNotice(null);
    setSaveState("saved");
    setSaveAnnouncement("");
    setSavedGroup(null);
    setDirty(false);
    setAddingProject(false);
    setSearchOpen(false);
    setSearchQuery("");
  };

  // Search across live edited data so visitors see their own changes indexed.
  const searchHits = (() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const entries = [
      {
        section: "preferences",
        label: "Communication",
        text: `${data.preferences.tone} ${data.preferences.detailLevel} ${data.preferences.locale}`,
      },
      {
        section: "preferences",
        label: "Code style",
        text: data.preferences.tools.join(", "),
      },
      {
        section: "profile",
        label: "Profile",
        text: `${data.profile.preferredName} · ${data.profile.role} · ${data.profile.location} · ${data.profile.about}`,
      },
      ...data.projects.map((p) => ({
        section: "projects",
        label: p.name,
        text: p.notes,
      })),
      ...data.goals.map((g) => ({
        section: "goals",
        label: g.title,
        text: `Target: ${g.target}`,
      })),
    ];
    return entries.filter(
      (entry) =>
        entry.label.toLowerCase().includes(q) ||
        entry.text.toLowerCase().includes(q),
    );
  })();

  const profileFilled = [
    data.profile.preferredName,
    data.profile.role,
    data.profile.location,
    data.profile.about,
  ].filter((v) => v.trim().length > 0).length;

  const displayName = data.profile.preferredName.trim() || "Maya";

  return (
    <Section id="editor" ground="paper" className="border-t border-border">
      <SectionHeader
        headline={EDITOR_SHOWCASE.headline}
        sub={EDITOR_SHOWCASE.sub}
      />

      {/* Single unified app window framed in Option A+ 5px concentric MatPanel */}
      <MatPanel className="mt-12 md:mt-14">
        <div aria-hidden="true" className="mygist-edge-strip" />

        {/* App Header (mirrors frontend/src/shell/Header.jsx) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-card px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <Mark className="h-5 w-5 text-primary" />
            <span className="font-display text-base font-semibold leading-normal tracking-tight text-foreground">
              MyGist
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-expanded={searchOpen}
              onClick={() => {
                setSearchOpen((v) => !v);
                setSearchQuery("");
              }}
              className="text-muted-foreground hover:text-foreground"
            >
              <MagnifyingGlassIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Search</span>
              <kbd className="hidden rounded-sm border border-border-strong bg-card px-1.5 py-0.5 font-mono text-[11px] leading-[1.3] text-muted-foreground sm:inline">
                ⌘K
              </kbd>
            </Button>

            <span
              aria-hidden="true"
              className="hidden items-center gap-1.5 px-1.5 text-[12.5px] leading-[1.3] text-muted-foreground lg:inline-flex"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-verdigris" />
              <span>Zero egress</span>
            </span>

            <span
              aria-hidden="true"
              className="inline-flex items-center gap-1.5 px-1.5 text-xs leading-[1.3] text-muted-foreground"
            >
              {saveState === "saving" ? (
                <span>Saving…</span>
              ) : (
                <>
                  <CheckIcon
                    className="h-3.5 w-3.5 text-primary"
                    aria-hidden="true"
                  />
                  <span>Saved</span>
                </>
              )}
            </span>
            <span className="sr-only" aria-live="polite">
              {saveAnnouncement}
            </span>

            {dirty ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleReset}
              >
                <ArrowCounterClockwiseIcon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
            ) : null}

            <span className="inline-flex h-[34px] items-center gap-2 rounded-md border border-border bg-secondary/60 pl-1.5 pr-2.5 text-[13px] font-medium leading-[1.3] text-foreground">
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ground-inverse text-[12px] font-semibold leading-[1.3] text-on-inverse"
              >
                {displayName.charAt(0).toUpperCase()}
              </span>
              <span>{displayName}</span>
            </span>
          </div>
        </div>

        {/* Optional quick search bar triggered from Header */}
        {searchOpen ? (
          <div className="border-b border-border bg-secondary/45 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-2">
              <MagnifyingGlassIcon
                className="h-4 w-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <label htmlFor={`${baseId}-search`} className="sr-only">
                Search inside the app preview
              </label>
              <input
                id={`${baseId}-search`}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search across Profile, Preferences, Projects and Goals…"
                className="min-w-0 flex-1 bg-transparent text-sm leading-normal text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => {
                  setSearchOpen(false);
                  setSearchQuery("");
                }}
                aria-label="Close app search"
              >
                <XIcon className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            {searchQuery.trim() ? (
              <div className="mt-2.5 divide-y divide-border border-t border-border pt-2">
                {searchHits.length === 0 ? (
                  <p className="py-1 text-xs leading-normal text-muted-foreground">
                    No matching fields in this preview.
                  </p>
                ) : (
                  searchHits.slice(0, 4).map((hit, idx) => (
                    <button
                      key={`${hit.section}-${hit.label}-${idx}`}
                      type="button"
                      onClick={() => {
                        setSection(hit.section);
                        setSearchOpen(false);
                        setSearchQuery("");
                      }}
                      className="flex min-h-[44px] w-full items-center justify-between gap-4 rounded-md py-2 text-left text-xs leading-normal hover:text-link md:min-h-0"
                    >
                      <span className="font-medium text-foreground">
                        {hit.label}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">
                        {hit.text}
                      </span>
                      <span className="shrink-0 capitalize text-link">
                        {hit.section}
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Mobile section strip (< md), mirroring SectionMenu */}
        <div
          role="group"
          aria-label="Web editor sections"
          className="flex flex-wrap gap-2 border-b border-border bg-secondary/35 px-4 py-2.5 md:hidden"
        >
          <Button
            type="button"
            size="sm"
            variant={section === "review" ? "default" : "secondary"}
            aria-pressed={section === "review"}
            onClick={() => setSection("review")}
            className="shrink-0"
          >
            <TrayIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Review</span>
            {suggestions.length > 0 ? (
              <span className="font-mono tabular-nums">({suggestions.length})</span>
            ) : null}
          </Button>

          {NAV_SECTIONS.map(({ key, title, Icon }) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={section === key ? "default" : "secondary"}
              aria-pressed={section === key}
              onClick={() => setSection(key)}
              className="shrink-0"
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{title}</span>
            </Button>
          ))}
        </div>

        {/* Main 2-column body: Desktop Rail (left) + Editor Canvas (right) */}
        <div className="grid md:grid-cols-[224px_minmax(0,1fr)] lg:grid-cols-[240px_minmax(0,1fr)]">
          {/* Desktop Rail (mirrors Option A+ frontend/src/shell/Rail.jsx) */}
          <nav
            aria-label="App editor navigation"
            className="hidden border-r border-border bg-card p-3 md:block"
          >
            <p className="px-2.5 pb-1.5 text-[11px] font-medium leading-[1.3] tracking-[0.04em] uppercase text-muted-foreground">
              Workspace
            </p>
            <ul className="space-y-0.5">
              <li>
                <button
                  type="button"
                  onClick={() => setSection("review")}
                  aria-current={section === "review" ? "page" : undefined}
                  style={{ "--nav-accent": "var(--nav-icon-clay)" }}
                  className={cn(
                    "mygist-nav-item flex h-9 w-full items-center gap-2 px-2.5 text-left text-[13.5px] leading-[1.3] transition-colors duration-fast",
                    section === "review"
                      ? "font-medium text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  <span className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <TrayIcon
                    className="h-4 w-4 shrink-0"
                    style={
                      section === "review"
                        ? { color: "var(--nav-icon-clay)" }
                        : undefined
                    }
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate">Review</span>
                  {suggestions.length > 0 ? (
                    <span
                      aria-label={`${suggestions.length} waiting`}
                      className="ml-auto shrink-0 font-mono text-xs font-medium leading-[1.3] tabular-nums text-muted-foreground"
                    >
                      {suggestions.length}
                    </span>
                  ) : null}
                </button>
              </li>
            </ul>

            <hr className="my-3 border-border" />

            <p className="px-2.5 pb-1.5 text-[11px] font-medium leading-[1.3] tracking-[0.04em] uppercase text-muted-foreground">
              Persona
            </p>
            <ul className="space-y-0.5">
              {NAV_SECTIONS.map(({ key, title, Icon, bands }) => {
                const isActive = section === key;
                const hasBands = bands.length > 0;
                return (
                  <li key={key}>
                    <button
                      type="button"
                      onClick={() => setSection(key)}
                      aria-current={isActive ? "page" : undefined}
                      style={{ "--nav-accent": "var(--nav-icon-cobalt)" }}
                      className={cn(
                        "mygist-nav-item flex h-9 w-full items-center gap-2 px-2.5 text-left text-[13.5px] leading-[1.3] transition-colors duration-fast",
                        isActive
                          ? "font-medium text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-3.5 w-3.5 shrink-0 items-center justify-center"
                      >
                        {hasBands ? (
                          isActive ? (
                            <CaretDownIcon className="h-3.5 w-3.5" />
                          ) : (
                            <CaretRightIcon className="h-3.5 w-3.5" />
                          )
                        ) : null}
                      </span>
                      <Icon
                        className="h-4 w-4 shrink-0"
                        style={
                          isActive
                            ? { color: "var(--nav-icon-cobalt)" }
                            : undefined
                        }
                        aria-hidden="true"
                      />
                      <span className="truncate">{title}</span>
                    </button>

                    {isActive && hasBands ? (
                      <ul className="mt-0.5 ml-6 space-y-0.5 border-l border-border pl-3">
                        {bands.map((band, idx) => (
                          <li
                            key={band}
                            className={cn(
                              "flex h-7 items-center text-xs leading-[1.3]",
                              idx === 0
                                ? "font-medium text-link"
                                : "text-muted-foreground",
                            )}
                          >
                            {band}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* Main Editor Canvas (mirrors SectionRenderer + SubsectionCard) */}
          <div className="min-w-0 bg-background p-5 sm:p-7">
            {section === "preferences" ? (
              <div className="space-y-6">
                <div>
                  <p className="text-xl font-semibold tracking-tight text-foreground">
                    Preferences
                  </p>
                  <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
                    How you like answers written, your preferred tools, and what
                    assistants should avoid.
                  </p>
                </div>

                {/* SubsectionCard: Communication */}
                <div className="border-t border-border pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-base font-semibold leading-normal text-foreground">
                      Communication
                    </p>
                    {savedGroup === "communication" ? (
                      <span
                        aria-hidden="true"
                        className="animate-save-tick-in inline-flex items-center gap-1 text-xs font-medium text-link"
                      >
                        <CheckIcon className="h-4 w-4" />
                        <span>Saved</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div className="min-w-0">
                      <label
                        htmlFor={`${baseId}-tone`}
                        className="block text-sm font-medium leading-normal text-foreground"
                      >
                        Tone
                      </label>
                      <input
                        id={`${baseId}-tone`}
                        type="text"
                        value={data.preferences.tone}
                        onChange={(e) => updatePref("tone", e.target.value)}
                        className="mt-1.5 h-[34px] w-full rounded-md border border-input bg-card px-3 text-[13px] leading-[1.3] text-foreground max-md:h-11 max-md:text-sm"
                      />
                    </div>

                    <div className="min-w-0">
                      <label
                        htmlFor={`${baseId}-detail`}
                        className="block text-sm font-medium leading-normal text-foreground"
                      >
                        Detail level
                      </label>
                      <input
                        id={`${baseId}-detail`}
                        type="text"
                        value={data.preferences.detailLevel}
                        onChange={(e) =>
                          updatePref("detailLevel", e.target.value)
                        }
                        className="mt-1.5 h-[34px] w-full rounded-md border border-input bg-card px-3 text-[13px] leading-[1.3] text-foreground max-md:h-11 max-md:text-sm"
                      />
                    </div>

                    <div className="min-w-0 sm:col-span-2">
                      <span className="block text-sm font-medium leading-normal text-foreground">
                        Locale
                      </span>
                      <div
                        role="group"
                        aria-label="Choose preferred English locale"
                        className="mt-1.5 flex flex-wrap gap-2"
                      >
                        {["British English", "American English", "Plain English"].map(
                          (loc) => {
                            const active = data.preferences.locale === loc;
                            return (
                              <Button
                                key={loc}
                                type="button"
                                size="sm"
                                variant={active ? "default" : "secondary"}
                                aria-pressed={active}
                                onClick={() => updatePref("locale", loc)}
                              >
                                {loc}
                              </Button>
                            );
                          },
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* SubsectionCard: Code style */}
                <div className="border-t border-border pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-base font-semibold leading-normal text-foreground">
                      Code style
                    </p>
                    {savedGroup === "code_style" ? (
                      <span
                        aria-hidden="true"
                        className="animate-save-tick-in inline-flex items-center gap-1 text-xs font-medium text-link"
                      >
                        <CheckIcon className="h-4 w-4" />
                        <span>Saved</span>
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-sm leading-normal text-muted-foreground">
                    Preferred languages, frameworks and tools.
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {data.preferences.tools.map((tool) => (
                      <span
                        key={tool}
                        className="inline-flex h-[28px] items-center gap-1.5 rounded-sm border border-border bg-card pl-2.5 pr-1 text-xs font-medium leading-[1.3] text-foreground max-md:h-11 max-md:pl-3 max-md:pr-1.5"
                      >
                        <span>{tool}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveTool(tool)}
                          aria-label={`Remove ${tool}`}
                          className="tap-target inline-flex h-5 w-5 items-center justify-center rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground max-md:h-8 max-md:w-8"
                        >
                          <XIcon className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>

                  <form
                    onSubmit={handleAddTool}
                    className="mt-3 flex max-w-sm items-center gap-2"
                  >
                    <label htmlFor={`${baseId}-new-tool`} className="sr-only">
                      Add a language or tool
                    </label>
                    <input
                      id={`${baseId}-new-tool`}
                      type="text"
                      value={newTool}
                      onChange={(e) => setNewTool(e.target.value)}
                      placeholder="Add a language or tool (e.g. Go, Redis)…"
                      className="h-[34px] min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-[13px] leading-[1.3] text-foreground placeholder:text-muted-foreground max-md:h-11 max-md:text-sm"
                    />
                    <Button type="submit" variant="secondary" size="sm" className="shrink-0">
                      <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Add</span>
                    </Button>
                  </form>
                </div>

                {/* SubsectionCard: Likes & dislikes */}
                <div className="border-t border-border pt-4">
                  <p className="text-base font-semibold leading-normal text-foreground">
                    Likes &amp; dislikes
                  </p>
                  <ul className="mt-3 divide-y divide-border">
                    {data.preferences.likesDislikes.map((entry) => (
                      <li
                        key={entry.id}
                        className="flex items-baseline justify-between gap-4 py-2.5 text-sm leading-normal first:pt-0 last:pb-0"
                      >
                        <span className="text-foreground">{entry.item}</span>
                        <span className="shrink-0 text-xs font-medium leading-[1.3] text-muted-foreground">
                          {entry.stance}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}

            {section === "profile" ? (
              <div className="space-y-6">
                <div>
                  <p className="text-xl font-semibold tracking-tight text-foreground">
                    Profile
                  </p>
                  <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
                    The basics every assistant needs so you never introduce
                    yourself from scratch.
                  </p>
                </div>

                <div className="border-t border-border pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-base font-semibold leading-normal text-foreground">
                      Basic details
                    </p>
                    <div className="flex items-center gap-2">
                      {savedGroup === "basic" ? (
                        <CheckIcon
                          className="animate-save-tick-in h-4 w-4 text-primary"
                          aria-hidden="true"
                        />
                      ) : null}
                      {profileFilled < 4 ? (
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {profileFilled} of 4 filled
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div className="min-w-0">
                      <label
                        htmlFor={`${baseId}-name`}
                        className="block text-sm font-medium leading-normal text-foreground"
                      >
                        Preferred name
                      </label>
                      <input
                        id={`${baseId}-name`}
                        type="text"
                        value={data.profile.preferredName}
                        onChange={(e) =>
                          updateProfile("preferredName", e.target.value)
                        }
                        className="mt-1.5 h-[34px] w-full rounded-md border border-input bg-card px-3 text-[13px] leading-[1.3] text-foreground max-md:h-11 max-md:text-sm"
                      />
                    </div>

                    <div className="min-w-0">
                      <label
                        htmlFor={`${baseId}-role`}
                        className="block text-sm font-medium leading-normal text-foreground"
                      >
                        Role
                      </label>
                      <input
                        id={`${baseId}-role`}
                        type="text"
                        value={data.profile.role}
                        onChange={(e) => updateProfile("role", e.target.value)}
                        className="mt-1.5 h-[34px] w-full rounded-md border border-input bg-card px-3 text-[13px] leading-[1.3] text-foreground max-md:h-11 max-md:text-sm"
                      />
                    </div>

                    <div className="min-w-0 sm:col-span-2">
                      <label
                        htmlFor={`${baseId}-location`}
                        className="block text-sm font-medium leading-normal text-foreground"
                      >
                        Location
                      </label>
                      <input
                        id={`${baseId}-location`}
                        type="text"
                        value={data.profile.location}
                        onChange={(e) =>
                          updateProfile("location", e.target.value)
                        }
                        className="mt-1.5 h-[34px] w-full rounded-md border border-input bg-card px-3 text-[13px] leading-[1.3] text-foreground max-md:h-11 max-md:text-sm"
                      />
                    </div>

                    <div className="min-w-0 sm:col-span-2">
                      <label
                        htmlFor={`${baseId}-about`}
                        className="block text-sm font-medium leading-normal text-foreground"
                      >
                        About
                      </label>
                      <textarea
                        id={`${baseId}-about`}
                        rows={2}
                        value={data.profile.about}
                        onChange={(e) => updateProfile("about", e.target.value)}
                        className="mt-1.5 w-full rounded-md border border-input bg-card px-3 py-2 text-sm leading-relaxed text-foreground"
                      />
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {section === "projects" ? (
              <div className="space-y-6">
                <div>
                  <p className="text-xl font-semibold tracking-tight text-foreground">
                    Projects
                  </p>
                  <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
                    What you are actively working on and what can be paused.
                  </p>
                </div>

                <div className="border-t border-border pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-base font-semibold leading-normal text-foreground">
                      Active projects
                    </p>
                    <div className="flex items-center gap-2">
                      {savedGroup === "projects" ? (
                        <CheckIcon
                          className="animate-save-tick-in h-4 w-4 text-primary"
                          aria-hidden="true"
                        />
                      ) : null}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setAddingProject((v) => !v)}
                      >
                        <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{addingProject ? "Cancel" : "Add project"}</span>
                      </Button>
                    </div>
                  </div>

                  {addingProject ? (
                    <form
                      onSubmit={handleAddProject}
                      className="mt-4 space-y-3 border-b border-border pb-4"
                    >
                      <div>
                        <label
                          htmlFor={`${baseId}-proj-name`}
                          className="block text-xs font-medium leading-[1.3] text-foreground"
                        >
                          Project name
                        </label>
                        <input
                          id={`${baseId}-proj-name`}
                          type="text"
                          value={newProjectName}
                          onChange={(e) => setNewProjectName(e.target.value)}
                          placeholder="e.g. Home solar tracker"
                          className="mt-1 h-[34px] w-full rounded-md border border-input bg-card px-3 text-[13px] leading-[1.3] text-foreground max-md:h-11 max-md:text-sm"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`${baseId}-proj-notes`}
                          className="block text-xs font-medium leading-[1.3] text-foreground"
                        >
                          Notes
                        </label>
                        <input
                          id={`${baseId}-proj-notes`}
                          type="text"
                          value={newProjectNotes}
                          onChange={(e) => setNewProjectNotes(e.target.value)}
                          placeholder="Short summary for your assistants"
                          className="mt-1 h-[34px] w-full rounded-md border border-input bg-card px-3 text-[13px] leading-[1.3] text-foreground max-md:h-11 max-md:text-sm"
                        />
                      </div>
                      <Button type="submit" variant="default" size="sm">
                        Save project
                      </Button>
                    </form>
                  ) : null}

                  <ul className="mt-3 divide-y divide-border">
                    {data.projects.map((proj) => (
                      <li
                        key={proj.id}
                        className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium leading-normal text-foreground">
                            {proj.name}
                          </p>
                          <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
                            {proj.notes}
                          </p>
                        </div>

                        <div
                          role="group"
                          aria-label={`Status for ${proj.name}`}
                          className="mygist-seg-track inline-flex w-fit shrink-0 items-center gap-0.5"
                        >
                          {["active", "paused", "completed"].map((st) => (
                            <button
                              key={st}
                              type="button"
                              aria-pressed={proj.status === st}
                              onClick={() => handleProjectStatus(proj.id, st)}
                              className="mygist-seg-thumb inline-flex h-[28px] items-center justify-center px-2.5 text-xs font-medium capitalize leading-[1.3] max-md:min-h-[44px]"
                            >
                              {st}
                            </button>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}

            {section === "goals" ? (
              <div className="space-y-6">
                <div>
                  <p className="text-xl font-semibold tracking-tight text-foreground">
                    Goals
                  </p>
                  <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
                    What you are working towards so advice stays aligned with
                    your priorities.
                  </p>
                </div>

                <div className="border-t border-border pt-4">
                  <ul className="divide-y divide-border">
                    {data.goals.map((goal) => (
                      <li
                        key={goal.id}
                        className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0"
                      >
                        <button
                          type="button"
                          aria-pressed={goal.done}
                          onClick={() => handleToggleGoal(goal.id)}
                          className="flex min-h-[44px] min-w-0 items-center gap-3 rounded-md py-1 text-left md:min-h-0"
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              "flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border",
                              goal.done
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-input bg-card",
                            )}
                          >
                            {goal.done ? <CheckIcon className="h-3 w-3" /> : null}
                          </span>
                          <span
                            className={cn(
                              "text-sm leading-normal",
                              goal.done
                                ? "text-muted-foreground line-through"
                                : "font-medium text-foreground",
                            )}
                          >
                            {goal.title}
                          </span>
                        </button>
                        <span className="shrink-0 font-mono text-xs leading-[1.3] tabular-nums text-muted-foreground">
                          {goal.target}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}

            {section === "review" ? (
              <div className="space-y-6">
                <div>
                  <p className="text-xl font-semibold tracking-tight text-foreground">
                    Review
                  </p>
                  <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
                    Suggestions from your connected assistants wait here.
                    Approving one updates your persona in the editor right away.
                  </p>
                </div>

                {approvedNotice ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-sm leading-normal">
                    <span className="text-foreground">
                      Saved{" "}
                      <span className="font-medium">{approvedNotice.title}</span>{" "}
                      to your persona.
                    </span>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      onClick={() => setSection(approvedNotice.section)}
                      className="h-auto px-0"
                    >
                      View in{" "}
                      {approvedNotice.section.charAt(0).toUpperCase() +
                        approvedNotice.section.slice(1)}
                    </Button>
                  </div>
                ) : null}

                <div className="border-t border-border pt-4">
                  {suggestions.length === 0 ? (
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      All caught up. Nothing waiting for your approval.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {suggestions.map((item) => (
                        <li
                          key={item.id}
                          className="py-4 first:pt-0 last:pb-0"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm leading-normal text-foreground">
                                <span className="font-semibold">
                                  {item.action}
                                </span>{" "}
                                <span className="text-muted-foreground">
                                  · suggested by {item.client}
                                </span>
                              </p>
                              <p className="mt-1 text-sm font-medium leading-normal text-foreground">
                                {item.title}: {item.detail}
                              </p>
                              <p className="mt-1 text-xs italic leading-normal text-muted-foreground">
                                &ldquo;{item.quote}&rdquo;
                              </p>
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <Button
                                type="button"
                                variant="default"
                                size="sm"
                                onClick={() => handleApproveSuggestion(item)}
                              >
                                Approve
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => handleRejectSuggestion(item.id)}
                              >
                                Reject
                              </Button>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* Calm footer strip inside the app preview */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-secondary/45 px-5 py-3 text-xs leading-[1.3] text-muted-foreground sm:px-6">
          <span>
            Everything edited here saves to the same personal store your
            connected assistants read over MCP.
          </span>
          <span className="font-medium text-foreground">
            Interactive app preview
          </span>
        </div>
      </MatPanel>
    </Section>
  );
}
