import {
  BookOpenIcon,
  ChatCircleIcon,
  CheckIcon,
  CompassIcon,
  EyeIcon,
  GearIcon,
  MagnifyingGlassIcon,
  MonitorIcon,
  MoonIcon,
  SignOutIcon,
  SunIcon,
  WifiSlashIcon,
} from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { docsUrl } from "@/lib/api.js";
import { openFeedback } from "@/lib/feedback.js";

const THEMES = [
  { id: "light", label: "Light", Icon: SunIcon },
  { id: "dark", label: "Dark", Icon: MoonIcon },
  { id: "system", label: "System", Icon: MonitorIcon },
];

const SAVE_LABEL = { saved: "Saved", saving: "Saving…", unsaved: "Unsaved" };

function initialFor(name) {
  const clean = String(name || "").trim();
  return clean ? clean.charAt(0).toUpperCase() : "A";
}

function formatEgressLabel(egress) {
  if (!egress) return { label: "Zero egress", localOnly: true };
  const active = [];
  if (egress.embeddings && egress.embeddings !== "none") active.push(egress.embeddings);
  if (egress.routing_fill && egress.routing_fill !== "none") active.push(egress.routing_fill);
  if (active.length === 0) return { label: "Zero egress", localOnly: true };
  return { label: `External: ${active.join(", ")}`, localOnly: false };
}

export function Header({
  saveState = "saved",
  isConnected = true,
  theme = "system",
  onSetTheme,
  onSignOut,
  accountName,
  onOpenSettings,
  onSaveNow,
  onSearch,
  onShowMeAround,
  onNavigateHome,
  onOpenTrust,
  onPreviewAssistant,
  egress,
}) {
  const egressInfo = formatEgressLabel(egress);
  const isMac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || "");
  const accountLabel = accountName || "Account";

  const brand = (
    <span className="flex shrink-0 items-center gap-2">
      <svg
        width="22"
        height="22"
        viewBox="0 0 96 96"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <circle
          cx="45"
          cy="40"
          r="15"
          fill="none"
          stroke="var(--primary)"
          strokeWidth="9"
        />
        <path
          d="M60 40 v22 a14 14 0 0 1 -14 14 h-9"
          fill="none"
          stroke="var(--primary)"
          strokeWidth="9"
          strokeLinecap="round"
        />
      </svg>
      <span className="font-display text-lg font-semibold tracking-tight text-foreground">
        MyGist
      </span>
    </span>
  );

  return (
    <>
      <div className="mygist-edge-strip" aria-hidden="true" />
      <header className="sticky top-0 z-20 border-b border-border bg-card pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-[60px] max-w-6xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-4">
          {onNavigateHome ? (
            <button
              type="button"
              onClick={onNavigateHome}
              aria-label="MyGist Overview"
              className={`flex shrink-0 items-center rounded-md py-1 pr-1 text-left max-md:min-h-11 ${FOCUS_RING}`}
            >
              {brand}
            </button>
          ) : (
            brand
          )}

          {onSearch && (
            <button
              type="button"
              onClick={onSearch}
              aria-label="Search"
              aria-keyshortcuts="Meta+K Control+K"
              data-guide="search"
              data-slot="header-search-trigger"
              className="mygist-search-field flex min-w-0 items-center justify-between gap-2 px-2.5 text-[13px] max-md:text-sm sm:w-full sm:max-w-[300px] md:max-w-[340px]"
            >
              <span className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                <MagnifyingGlassIcon size={15} weight="regular" className="shrink-0" aria-hidden="true" />
                <span className="hidden truncate sm:inline">Search persona or run command…</span>
                <span
                  data-slot="header-search-label-mobile"
                  className="mygist-search-label-mobile truncate sm:hidden"
                >
                  Search
                </span>
              </span>
              <kbd className="hidden shrink-0 rounded-sm border border-border-strong bg-card px-1.5 py-0.5 font-mono text-[11px] leading-[1.3] text-muted-foreground sm:inline">
                {isMac ? "⌘K" : "Ctrl K"}
              </kbd>
            </button>
          )}

          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            {saveState && (
              <div
                data-save-state={saveState}
                className={`flex items-center gap-2 px-2 py-1 text-xs ${
                  saveState === "unsaved"
                    ? "rounded-md border border-border bg-background"
                    : saveState === "saved"
                      ? "max-[359px]:hidden"
                      : ""
                }`}
              >
                <span
                  role="status"
                  className={
                    saveState === "unsaved" ? "font-medium text-foreground" : "text-muted-foreground"
                  }
                >
                  {SAVE_LABEL[saveState] ?? SAVE_LABEL.saved}
                </span>
                {saveState === "unsaved" && (
                  <Button
                    size="sm"
                    variant="link"
                    onClick={onSaveNow}
                    className="h-auto p-0 text-xs font-medium"
                  >
                    Save now
                  </Button>
                )}
              </div>
            )}

            {!isConnected && (
              <Badge variant="destructive" className="gap-1.5">
                <WifiSlashIcon size={12} weight="regular" className="shrink-0" aria-hidden="true" />
                Disconnected
              </Badge>
            )}

            {isConnected && onOpenTrust && (
              <button
                type="button"
                onClick={onOpenTrust}
                data-slot="header-egress-status"
                title={egressInfo.localOnly ? "External egress: None" : egressInfo.label}
                className={`hidden items-center gap-1.5 rounded-md px-1.5 py-1 text-[12.5px] leading-[1.3] text-muted-foreground transition-colors hover:text-foreground lg:inline-flex ${FOCUS_RING}`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    egressInfo.localOnly ? "bg-verdigris" : "bg-clay"
                  }`}
                />
                <span className="whitespace-nowrap">{egressInfo.label}</span>
              </button>
            )}

            {onPreviewAssistant && (
              <Button
                variant="secondary"
                size="sm"
                onClick={onPreviewAssistant}
                aria-label="Preview as Assistant"
                data-slot="header-preview-btn"
                className="max-sm:w-11 max-sm:px-0"
              >
                <EyeIcon size={15} weight="regular" aria-hidden="true" />
                <span className="hidden sm:inline">Preview as AI</span>
              </Button>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-slot="header-account-trigger"
                  className={`mygist-btn mygist-btn-secondary flex h-[34px] items-center gap-2 rounded-md pl-1.5 pr-2.5 text-[13px] font-medium max-md:h-11 max-md:min-h-[44px] max-md:min-w-[44px] max-sm:justify-center max-sm:px-2 coarse:min-h-11 ${FOCUS_RING}`}
                >
                  <span className="mygist-btn__bg" aria-hidden="true" />
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ground-inverse text-[12px] font-semibold leading-[1.3] text-on-inverse"
                  >
                    {initialFor(accountLabel)}
                  </span>
                  <span className="max-w-[116px] truncate max-sm:sr-only">{accountLabel}</span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onSelect={() => onOpenSettings?.()}>
                  <GearIcon size={16} weight="regular" aria-hidden="true" />
                  Settings
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={docsUrl()} target="_blank" rel="noreferrer">
                    <BookOpenIcon size={16} weight="regular" aria-hidden="true" />
                    Help and docs
                  </a>
                </DropdownMenuItem>
                {onShowMeAround && (
                  <DropdownMenuItem onSelect={() => onShowMeAround()}>
                    <CompassIcon size={16} weight="regular" aria-hidden="true" />
                    Show me around
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => openFeedback()}>
                  <ChatCircleIcon size={16} weight="regular" aria-hidden="true" />
                  Send feedback
                </DropdownMenuItem>
                <div className="my-1 h-px bg-border" role="separator" />
                <p className="px-2 pb-1 pt-1.5 text-xs text-muted-foreground">Theme</p>
                {THEMES.map(({ id, label, Icon }) => (
                  <DropdownMenuItem
                    key={id}
                    onSelect={() => onSetTheme?.(id)}
                    aria-label={theme === id ? `${label} theme, current` : `${label} theme`}
                  >
                    <Icon size={16} weight="regular" aria-hidden="true" />
                    {label}
                    {theme === id && (
                      <CheckIcon size={16} weight="regular" className="ml-auto" aria-hidden="true" />
                    )}
                  </DropdownMenuItem>
                ))}
                <div className="my-1 h-px bg-border" role="separator" />
                <DropdownMenuItem onSelect={() => onSignOut?.()}>
                  <SignOutIcon size={16} weight="regular" aria-hidden="true" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
    </>
  );
}
