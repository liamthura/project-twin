/**
 * Upgraded ⌘K Command + Search Palette (MYGIST-26 Wave 1B).
 *
 * - Opens & closes at 0ms instant (no animation lag).
 * - Never empty on open: shows recent destinations + instant Action Commands
 *   with >=11px 4px mono shortcut badges.
 * - Preserves query across Escape/reopen within session.
 * - 0ms local filtering across actions, sections, and loaded persona entries,
 *   plus server-side semantic/word matches from /api/search when >=2 chars.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowCounterClockwiseIcon,
  ClockCounterClockwiseIcon,
  CopyIcon,
  EyeIcon,
  MagnifyingGlassIcon,
  PlugsConnectedIcon,
  ShieldWarningIcon,
  UploadSimpleIcon,
  XIcon,
} from "@phosphor-icons/react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { searchEntries } from "@/lib/api.js";
import { searchPersona } from "./searchPersona";

const MEANING_LIMIT = 5;

function Marked({ text, q }) {
  const lower = String(text).toLowerCase();
  if (!q || !lower.includes(q)) return text;
  const parts = [];
  let from = 0;
  for (let at = lower.indexOf(q); at !== -1; at = lower.indexOf(q, from)) {
    parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="rounded-sm bg-primary/15 text-inherit">
        {text.slice(at, at + q.length)}
      </mark>,
    );
    from = at + q.length;
  }
  parts.push(text.slice(from));
  return parts;
}

export function SearchDialog({
  open,
  onOpenChange,
  packs = [],
  packData = {},
  recentDestinations = [],
  quarantinedCount = 0,
  onOpen,
  onAction,
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [related, setRelated] = useState([]);
  const inputRef = useRef(null);
  const chosenRef = useRef(false);

  // Select preserved query on reopen only when a prior query existed at open
  // time, so fast typists starting from an empty box never lose keystrokes.
  const prevOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (justOpened && query) {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [open, query]);

  const { results, truncated } = useMemo(
    () => searchPersona(packs, packData, query),
    [packs, packData, query],
  );

  useEffect(() => {
    setActive(0);
    setRelated([]);
    if (query.trim().length < 2) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchEntries(query)
        .then((rows) => {
          if (!cancelled) setRelated(rows);
        })
        .catch(() => {});
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const quickActions = useMemo(() => {
    const actions = [
      {
        key: "action:curator",
        kind: "action",
        actionId: "run_curator",
        title: "Run Curator now",
        subtitle: "Check for stale entries, duplicates, and hygiene",
        shortcut: "C",
        Icon: ArrowCounterClockwiseIcon,
      },
      {
        key: "action:import",
        kind: "action",
        actionId: "import_memory",
        title: "Import memory",
        subtitle: "Bring notes from ChatGPT, Claude, or Gemini",
        shortcut: "I",
        Icon: UploadSimpleIcon,
      },
      {
        key: "action:prime",
        kind: "action",
        actionId: "copy_prime",
        title: "Copy Prime card (600t)",
        subtitle: "Copy your personal MYGIST-PRIME.md summary",
        shortcut: "P",
        Icon: CopyIcon,
      },
      {
        key: "action:preview",
        kind: "action",
        actionId: "preview_assistant",
        title: "Preview as Assistant",
        subtitle: "Inspect exact output assistants receive",
        shortcut: "V",
        Icon: EyeIcon,
      },
      {
        key: "action:quarantine",
        kind: "action",
        actionId: "open_quarantine",
        title:
          quarantinedCount > 0
            ? `Open Quarantine (${quarantinedCount} flagged)`
            : "Open Quarantine",
        subtitle: "Inspect proposals flagged by Integrity Guard",
        shortcut: "G Q",
        Icon: ShieldWarningIcon,
      },
      {
        key: "action:history",
        kind: "action",
        actionId: "open_history",
        title: "Open Time Machine",
        subtitle: "Review snapshots and undo applied imports",
        shortcut: "G T",
        Icon: ClockCounterClockwiseIcon,
      },
      {
        key: "action:connect",
        kind: "action",
        actionId: "connect_assistant",
        title: "Connect an assistant",
        subtitle: "Configure MCP clients and scoped access",
        shortcut: "G M",
        Icon: PlugsConnectedIcon,
      },
    ];
    return actions;
  }, [quarantinedCount]);

  const defaultRecents = useMemo(() => {
    if (recentDestinations.length > 0) {
      return recentDestinations.slice(0, 5).map((item) => ({
        key: `recent:${item.section}:${item.band || ""}`,
        kind: "destination",
        section: item.section,
        band: item.band || null,
        title: item.title,
        subtitle: item.subtitle || "Recent destination",
        shortcut: item.shortcut || "↵",
      }));
    }
    const base = [
      {
        key: "recent:overview",
        kind: "destination",
        section: "overview",
        band: null,
        title: "Overview",
        subtitle: "Persona coverage, freshness, and recent changes",
        shortcut: "G O",
      },
      {
        key: "recent:review",
        kind: "destination",
        section: "review",
        band: null,
        title: "Review",
        subtitle: "Pending proposals and Quarantine queue",
        shortcut: "G R",
      },
    ];
    for (const pack of packs.slice(0, 3)) {
      base.push({
        key: `recent:${pack.key}`,
        kind: "destination",
        section: pack.key,
        band: null,
        title: pack.title || pack.key,
        subtitle: "Persona section",
        shortcut: "↵",
      });
    }
    return base.slice(0, 5);
  }, [recentDestinations, packs]);

  const trimmed = query.trim();
  const q = trimmed.toLowerCase();

  const titles = Object.fromEntries(packs.map((p) => [p.key, p.title]));
  const seen = new Set(results.map((r) => r.entityId).filter(Boolean));
  const fromServer = related.filter((r) => titles[r.section] && !seen.has(r.entity_id));
  const asResult = (r, kind) => ({
    key: `${kind}:${r.entity_id}`,
    section: r.section,
    sectionTitle: titles[r.section],
    place: titles[r.section],
    title: r.title,
    snippet: r.snippet,
    entityId: r.entity_id,
    band: null,
  });

  const order = packs.map((p) => p.key);
  const serverWords = fromServer
    .filter((r) => r.match === "words" && !(r.section in packData))
    .sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section))
    .map((r) => asResult(r, "words"));
  const meaning = fromServer
    .filter((r) => r.match !== "words")
    .slice(0, MEANING_LIMIT)
    .map((r) => asResult(r, "meaning"));
  const words = [...results, ...serverWords];

  const matchingActions = useMemo(() => {
    if (!q) return quickActions;
    return quickActions.filter(
      (a) => a.title.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q),
    );
  }, [quickActions, q]);

  const matchingSections = useMemo(() => {
    if (!q) return [];
    // Only surface direct section-title jumps when searching and not already duplicated by results
    return packs
      .filter((p) => (p.title || p.key).toLowerCase().includes(q))
      .map((p) => ({
        key: `section:${p.key}`,
        kind: "destination",
        section: p.key,
        band: null,
        title: p.title || p.key,
        subtitle: "Jump to section",
        shortcut: "↵",
      }));
  }, [packs, q]);

  const groups = [];
  if (!trimmed) {
    if (defaultRecents.length) groups.push({ title: "Recent", items: defaultRecents });
    groups.push({ title: "Quick actions", items: quickActions });
  } else {
    for (const r of words) {
      const last = groups[groups.length - 1];
      if (last?.title === r.sectionTitle) last.items.push(r);
      else groups.push({ title: r.sectionTitle, items: [r] });
    }
    if (meaning.length) groups.push({ title: "Related by meaning", items: meaning });
    if (matchingSections.length && words.length === 0) {
      groups.push({ title: "Sections", items: matchingSections });
    }
    if (matchingActions.length) {
      groups.push({ title: "Actions", items: matchingActions });
    }
  }

  const all = groups.flatMap((g) => g.items);

  const choose = (item) => {
    chosenRef.current = true;
    onOpenChange(false);
    if (item.kind === "action") {
      if (onAction) {
        onAction(item.actionId);
      } else {
        const fallbackNav = {
          open_quarantine: { section: "review", band: "quarantined" },
          open_history: { section: "history", band: null },
          connect_assistant: { section: "mcp", band: "assistants" },
          import_memory: { section: "mcp", band: "portability" },
        }[item.actionId];
        if (fallbackNav) onOpen?.(fallbackNav);
      }
      return;
    }
    onOpen?.(item);
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!all.length) return;
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length);
    } else if (e.key === "Enter" && all[active]) {
      e.preventDefault();
      choose(all[active]);
    }
  };

  const renderOption = (item) => {
    const i = all.indexOf(item);
    const isSelected = i === active;

    if (item.kind === "action" || item.kind === "destination") {
      const Icon = item.Icon;
      return (
        <li
          key={item.key}
          id={`search-option-${i}`}
          role="option"
          aria-selected={isSelected}
          onMouseMove={() => setActive(i)}
          onClick={() => choose(item)}
          className={`flex min-h-[40px] cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-sm max-md:min-h-[44px] ${
            isSelected ? "bg-muted text-foreground" : "text-foreground"
          }`}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {Icon && (
              <Icon
                size={15}
                weight="regular"
                className="shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            )}
            <span className="min-w-0">
              <span className="block truncate font-medium">
                <Marked text={item.title} q={q} />
              </span>
              {item.subtitle && (
                <span className="block truncate text-xs text-muted-foreground">
                  {item.subtitle}
                </span>
              )}
            </span>
          </span>
          {item.shortcut && (
            <kbd className="shrink-0 rounded-sm border border-border-strong bg-card px-1.5 py-0.5 font-mono text-[11px] leading-[1.3] text-muted-foreground">
              {item.shortcut}
            </kbd>
          )}
        </li>
      );
    }

    // Persona search result (preserves exact text layout asserted by SearchDialog.test.jsx)
    const where = meaning.includes(item) ? item.sectionTitle : item.place.split(" › ")[1];
    return (
      <li
        key={item.key}
        id={`search-option-${i}`}
        role="option"
        aria-selected={isSelected}
        onMouseMove={() => setActive(i)}
        onClick={() => choose(item)}
        className={`min-h-[40px] cursor-pointer rounded-md px-3 py-2 text-sm max-md:min-h-[44px] ${
          isSelected ? "bg-muted" : ""
        }`}
      >
        <span className="block break-words font-medium">
          <Marked text={item.title} q={q} />
        </span>
        {(where || item.snippet) && (
          <span className="block break-words text-xs text-muted-foreground">
            {where}
            {where && item.snippet && " · "}
            {item.snippet && <Marked text={item.snippet} q={q} />}
          </span>
        )}
      </li>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-slot="command-palette"
        className="mygist-cmd-dialog top-[12%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0 max-sm:inset-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:grid-rows-[auto_minmax(0,1fr)_auto] max-sm:rounded-none"
        onCloseAutoFocus={(e) => {
          if (chosenRef.current) e.preventDefault();
          chosenRef.current = false;
        }}
      >
        <DialogTitle className="sr-only">Search your persona or run a command</DialogTitle>
        <DialogDescription className="sr-only">
          Type to search every section or filter commands. Use the arrow keys to move and Enter to open.
        </DialogDescription>
        <div className="flex items-center gap-2 border-b border-border px-4 py-1 pr-12">
          <MagnifyingGlassIcon
            size={16}
            weight="regular"
            className="shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            autoFocus
            role="combobox"
            aria-label="Search your persona"
            aria-expanded={all.length > 0}
            aria-controls="search-results"
            aria-activedescendant={all.length ? `search-option-${active}` : undefined}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search persona or run command…"
            className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground max-md:h-11 max-md:w-11"
            >
              <XIcon size={14} weight="regular" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="max-h-[60dvh] overflow-y-auto p-2 max-sm:max-h-none">
          {all.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              Nothing matches &ldquo;{trimmed}&rdquo;.
            </p>
          ) : (
            <>
              <div id="search-results" role="listbox" aria-label="Results" className="space-y-2.5">
                {groups.map((g, n) => (
                  <ul
                    key={g.title}
                    role="group"
                    aria-labelledby={`search-group-${n}`}
                    className="space-y-0.5"
                  >
                    <li
                      role="presentation"
                      id={`search-group-${n}`}
                      className="px-3 pb-0.5 pt-1 text-[11px] font-medium leading-[1.3] tracking-[0.04em] uppercase text-muted-foreground"
                    >
                      {g.title}
                    </li>
                    {g.items.map(renderOption)}
                  </ul>
                ))}
              </div>
              {truncated && (
                <p className="px-3 py-1.5 text-xs text-muted-foreground">
                  Showing the first {results.length} matches. Type more to narrow them.
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-secondary/60 px-4 py-2 text-[11px] leading-[1.3] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded-sm border border-border-strong bg-card px-1.5 py-0.5 font-mono text-[11px] leading-[1.3]">
                ↑↓
              </kbd>
              <span>Navigate</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded-sm border border-border-strong bg-card px-1.5 py-0.5 font-mono text-[11px] leading-[1.3]">
                ↵
              </kbd>
              <span>Open</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded-sm border border-border-strong bg-card px-1.5 py-0.5 font-mono text-[11px] leading-[1.3]">
              ESC
            </kbd>
            <span>Close</span>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
