import { useEffect, useId, useRef, useState } from "react";
import { CheckIcon, CaretDownIcon, CaretRightIcon, FolderSimpleIcon, TrayIcon, PlusIcon, ArrowCounterClockwiseIcon, MagnifyingGlassIcon, GearIcon, TargetIcon, UserIcon, XIcon } from "@phosphor-icons/react";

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

  return (
    <Section id="editor" ground="paper" className="border-t border-border">
      <SectionHeader
        headline={EDITOR_SHOWCASE.headline}
        sub={EDITOR_SHOWCASE.sub}
      />

      {/* Single unified app window mirroring Header + Rail + SectionRenderer */}
      <div className="mt-14 overflow-hidden rounded-2xl border border-border bg-card shadow-[0_24px_56px_-28px_hsl(24_10%_10%/0.2)]">
        {/* App Header (matches frontend/src/shell/Header.jsx) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <Mark className="h-5 w-5 text-primary" />
            <span className="font-display text-base font-semibold leading-normal tracking-tight text-foreground">
              MyGist
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button
              type="button"
              aria-expanded={searchOpen}
              onClick={() => {
                setSearchOpen((v) => !v);
                setSearchQuery("");
              }}
              className="landing-press inline-flex h-8 items-center gap-2 rounded-md border border-input bg-background px-2.5 text-xs font-medium leading-normal text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <MagnifyingGlassIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Search</span>
            </button>

            <span
              aria-hidden="true"
              className="inline-flex items-center gap-1.5 px-2 text-xs leading-normal text-muted-foreground"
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
              <button
                type="button"
                onClick={handleReset}
                className="landing-press inline-flex h-8 items-center gap-1 rounded-md border border-input bg-background px-2.5 text-xs font-medium leading-normal text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ArrowCounterClockwiseIcon className="h-3 w-3" aria-hidden="true" />
                <span>Reset</span>
              </button>
            ) : null}

            <span className="inline-flex h-8 items-center gap-1.5 rounded-md bg-secondary px-2.5 text-xs font-medium leading-normal text-foreground">
              <UserIcon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>{data.profile.preferredName.trim() || "Maya"}</span>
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
              <button
                type="button"
                onClick={() => {
                  setSearchOpen(false);
                  setSearchQuery("");
                }}
                aria-label="Close app search"
                className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <XIcon className="h-4 w-4" aria-hidden="true" />
              </button>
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
                      className="flex w-full items-baseline justify-between gap-4 py-2 text-left text-xs leading-normal hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
          className="flex gap-1.5 overflow-x-auto border-b border-border bg-secondary/35 px-4 py-2.5 md:hidden"
        >
          <button
            type="button"
            aria-pressed={section === "review"}
            onClick={() => setSection("review")}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              section === "review"
                ? "bg-primary text-primary-foreground"
                : "bg-card text-foreground",
            )}
          >
            <TrayIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Review</span>
            {suggestions.length > 0 ? (
              <span className="tabular-nums">({suggestions.length})</span>
            ) : null}
          </button>

          {NAV_SECTIONS.map(({ key, title, Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={section === key}
              onClick={() => setSection(key)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                section === key
                  ? "bg-primary text-primary-foreground"
                  : "bg-card text-foreground",
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{title}</span>
            </button>
          ))}
        </div>

        {/* Main 2-column body: Desktop Rail (left) + Editor Canvas (right) */}
        <div className="grid md:grid-cols-[224px_minmax(0,1fr)] lg:grid-cols-[240px_minmax(0,1fr)]">
          {/* Desktop Rail (mirrors frontend/src/shell/Rail.jsx) */}
          <nav
            aria-label="App editor navigation"
            className="hidden border-r border-border bg-card p-3 md:block"
          >
            <ul className="space-y-0.5">
              <li>
                <button
                  type="button"
                  onClick={() => setSection("review")}
                  aria-current={section === "review" ? "page" : undefined}
                  className={cn(
                    "flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm leading-normal transition-colors duration-fast hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    section === "review"
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  <span className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <TrayIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">Review</span>
                  {suggestions.length > 0 ? (
                    <span
                      aria-label={`${suggestions.length} waiting`}
                      className="ml-auto rounded-full bg-secondary px-2 py-0.5 text-xs font-medium leading-normal tabular-nums text-foreground"
                    >
                      {suggestions.length}
                    </span>
                  ) : null}
                </button>
              </li>
            </ul>

            <hr className="my-2.5 border-border" />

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
                      className={cn(
                        "flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm leading-normal transition-colors duration-fast hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isActive
                          ? "bg-muted font-medium text-foreground"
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
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{title}</span>
                    </button>

                    {isActive && hasBands ? (
                      <ul className="mt-0.5 space-y-0.5 pl-9">
                        {bands.map((band, idx) => (
                          <li
                            key={band}
                            className={cn(
                              "flex h-7 items-center text-xs leading-normal",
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
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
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
                        className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-3 text-sm leading-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                        className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-3 text-sm leading-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                              <button
                                key={loc}
                                type="button"
                                aria-pressed={active}
                                onClick={() => updatePref("locale", loc)}
                                className={cn(
                                  "landing-press rounded-full px-3 py-1 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  active
                                    ? "bg-primary text-primary-foreground"
                                    : "border border-input bg-card text-foreground hover:bg-secondary",
                                )}
                              >
                                {loc}
                              </button>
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
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card py-1 pl-3 pr-2 text-xs font-medium leading-normal text-foreground"
                      >
                        <span>{tool}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveTool(tool)}
                          aria-label={`Remove ${tool}`}
                          className="rounded-full p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                      className="h-9 min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-sm leading-normal text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <button
                      type="submit"
                      className="landing-press inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-input bg-card px-3 text-xs font-medium leading-normal text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Add</span>
                    </button>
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
                        <span className="shrink-0 text-xs font-medium text-muted-foreground">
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
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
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
                        className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-3 text-sm leading-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                        className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-3 text-sm leading-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                        className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-3 text-sm leading-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                        className="mt-1.5 w-full rounded-md border border-input bg-card px-3 py-2 text-sm leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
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
                      <button
                        type="button"
                        onClick={() => setAddingProject((v) => !v)}
                        className="landing-press inline-flex items-center gap-1 rounded-md border border-input bg-card px-2.5 py-1 text-xs font-medium leading-normal text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{addingProject ? "Cancel" : "Add project"}</span>
                      </button>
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
                          className="block text-xs font-medium leading-normal text-foreground"
                        >
                          Project name
                        </label>
                        <input
                          id={`${baseId}-proj-name`}
                          type="text"
                          value={newProjectName}
                          onChange={(e) => setNewProjectName(e.target.value)}
                          placeholder="e.g. Home solar tracker"
                          className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-sm leading-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`${baseId}-proj-notes`}
                          className="block text-xs font-medium leading-normal text-foreground"
                        >
                          Notes
                        </label>
                        <input
                          id={`${baseId}-proj-notes`}
                          type="text"
                          value={newProjectNotes}
                          onChange={(e) => setNewProjectNotes(e.target.value)}
                          placeholder="Short summary for your assistants"
                          className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-sm leading-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      </div>
                      <button
                        type="submit"
                        className="landing-press rounded-md bg-primary px-3.5 py-1.5 text-xs font-medium leading-normal text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Save project
                      </button>
                    </form>
                  ) : null}

                  <ul className="mt-3 divide-y divide-border">
                    {data.projects.map((proj) => (
                      <li
                        key={proj.id}
                        className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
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
                          className="flex shrink-0 items-center gap-1"
                        >
                          {["active", "paused", "completed"].map((st) => (
                            <button
                              key={st}
                              type="button"
                              aria-pressed={proj.status === st}
                              onClick={() => handleProjectStatus(proj.id, st)}
                              className={cn(
                                "landing-press rounded-full px-2.5 py-0.5 text-xs font-medium capitalize leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                proj.status === st
                                  ? "bg-primary text-primary-foreground"
                                  : "bg-secondary text-muted-foreground hover:text-foreground",
                              )}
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
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                    What you are working towards so advice stays aligned with
                    your priorities.
                  </p>
                </div>

                <div className="border-t border-border pt-4">
                  <ul className="divide-y divide-border">
                    {data.goals.map((goal) => (
                      <li
                        key={goal.id}
                        className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                      >
                        <button
                          type="button"
                          aria-pressed={goal.done}
                          onClick={() => handleToggleGoal(goal.id)}
                          className="flex min-w-0 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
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
                        <span className="shrink-0 text-xs leading-normal text-muted-foreground">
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
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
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
                    <button
                      type="button"
                      onClick={() => setSection(approvedNotice.section)}
                      className="font-medium text-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      View in{" "}
                      {approvedNotice.section.charAt(0).toUpperCase() +
                        approvedNotice.section.slice(1)}
                    </button>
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
                              <button
                                type="button"
                                onClick={() => handleApproveSuggestion(item)}
                                className="landing-press rounded-md bg-primary px-3 py-1.5 text-xs font-medium leading-normal text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRejectSuggestion(item.id)}
                                className="landing-press rounded-md border border-input bg-card px-3 py-1.5 text-xs font-medium leading-normal text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                Reject
                              </button>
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-secondary/45 px-5 py-3 text-xs leading-normal text-muted-foreground sm:px-6">
          <span>
            Everything edited here saves to the same personal store your
            connected assistants read over MCP.
          </span>
          <span className="font-medium text-foreground">
            Interactive app preview
          </span>
        </div>
      </div>
    </Section>
  );
}
