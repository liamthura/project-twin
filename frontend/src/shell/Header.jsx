import {
  BookOpenIcon,
  CheckIcon,
  CompassIcon,
  GearIcon,
  MagnifyingGlassIcon,
  MonitorIcon,
  MoonIcon,
  SignOutIcon,
  SunIcon,
  UserIcon,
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

const THEMES = [
  { id: "light", label: "Light", Icon: SunIcon },
  { id: "dark", label: "Dark", Icon: MoonIcon },
  { id: "system", label: "System", Icon: MonitorIcon },
];

const SAVE_LABEL = { saved: "Saved", saving: "Saving…", unsaved: "Unsaved" };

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
}) {
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-card pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-[60px] max-w-6xl items-center justify-between px-4">
        <div className="flex shrink-0 items-center gap-2">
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
          <span className="font-display text-lg font-semibold tracking-tight">MyGist</span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {onSearch && (
            <Button
              variant="outline"
              size="sm"
              onClick={onSearch}
              aria-label="Search"
              aria-keyshortcuts="Meta+K Control+K"
              data-guide="search"
              className="tap-target gap-2 text-muted-foreground"
            >
              <MagnifyingGlassIcon size={15} weight="regular" aria-hidden="true" />
              <span className="hidden sm:inline">Search</span>
              <kbd className="hidden rounded-sm border border-border-strong bg-card px-1.5 py-0.5 font-mono text-[11px] leading-[1.3] text-muted-foreground sm:inline">
                {/Mac|iPhone|iPad/.test(globalThis.navigator?.platform || "") ? "⌘K" : "Ctrl K"}
              </kbd>
            </Button>
          )}
          {saveState && (
            <div
              data-save-state={saveState}
              className={`flex items-center gap-2 px-2.5 py-1.5 text-xs ${
                saveState === "unsaved" ? "rounded-md border border-border bg-background" : ""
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

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={`mygist-btn mygist-btn-secondary flex h-[34px] items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium coarse:min-h-11 ${FOCUS_RING}`}
              >
                <UserIcon size={14} weight="regular" className="shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="max-w-[128px] truncate">{accountName || "Account"}</span>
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
                  {theme === id && <CheckIcon size={16} weight="regular" className="ml-auto" aria-hidden="true" />}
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
  );
}
