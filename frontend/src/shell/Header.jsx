import { BookOpen, Check, Compass, LogOut, Monitor, Moon, Search, Settings, Sun, User, WifiOff } from "lucide-react";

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
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
  { id: "system", label: "System", Icon: Monitor },
];

/** The three states, and the word each shows. `unsaved` is the only one that
 *  offers an action, because it is the only one where the user can do anything. */
const SAVE_LABEL = { saved: "Saved", saving: "Saving…", unsaved: "Unsaved" };

/**
 * The 60px sticky header: what this is on the left, what state it is in on the
 * right.
 *
 * Two things left this bar, both deliberately:
 *
 * The auto-save switch. It is a once-per-lifetime preference and it was
 * competing with content for the most valuable strip on the page; it now lives
 * in Connection Settings. There is a test asserting no such control appears
 * here, because "the switch came back" is the regression this invites.
 *
 * The three-state prose ("Saving…" / "Saved just now" / "Unsaved changes") plus
 * a separate Save button. One chip now carries the state, and the action appears
 * inside it only in the state that has one.
 */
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
    <header className="sticky top-0 z-20 border-b bg-card pt-[env(safe-area-inset-top)]">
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
              stroke="hsl(var(--primary))"
              strokeWidth="9"
            />
            <path
              d="M60 40 v22 a14 14 0 0 1 -14 14 h-9"
              fill="none"
              stroke="hsl(var(--primary))"
              strokeWidth="9"
              strokeLinecap="round"
            />
          </svg>
          {/* Not a heading: every page names itself with its own h1, and a
              logo that was the only one left Review, Settings and every
              section without a title in the outline. */}
          <span className="text-lg font-semibold">MyGist</span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* The shortcut is shown, not only bound: an unmarked shortcut is one
              nobody finds. Icon-only on a phone, where the header has no room
              for the word and there is no keyboard for the hint. */}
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
              <Search className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Search</span>
              <kbd className="hidden rounded border bg-muted px-1.5 font-mono text-xs sm:inline">
                {/Mac|iPhone|iPad/.test(globalThis.navigator?.platform || "") ? "⌘K" : "Ctrl K"}
              </kbd>
            </Button>
          )}
          {/* One chip, three states. The status is a live region so a save that
              completes without the user looking still reaches a screen reader.
              Null hides it: "Saved" on Review or Settings described an editor
              that was not on screen. */}
          {saveState && (
          // Boxed only while it holds a button: a bordered "Saved" with
          // nothing to press read as a control.
          <div
            data-save-state={saveState}
            className={`flex items-center gap-2 px-2.5 py-1.5 text-xs ${
              saveState === "unsaved" ? "rounded-lg border bg-background" : ""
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
              <WifiOff className="h-3 w-3 shrink-0" aria-hidden="true" />
              Disconnected
            </Badge>
          )}

          {/* One menu for everything about you rather than the app: Settings,
              help, theme and sign-out. The theme used to be a lone icon that cycled
              on click, which said neither what it was nor what it would do. */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={`flex items-center gap-1.5 rounded-lg border bg-card px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-fast ease-standard hover:bg-muted/50 coarse:min-h-11 ${FOCUS_RING}`}
              >
                <User className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="max-w-[128px] truncate">{accountName || "Account"}</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onSelect={() => onOpenSettings?.()}>
                <Settings className="h-4 w-4" aria-hidden="true" />
                Settings
              </DropdownMenuItem>
              {/* The app's only way to the docs. Help was otherwise empty
                  states and four info icons. */}
              <DropdownMenuItem asChild>
                <a href={docsUrl()} target="_blank" rel="noreferrer">
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  Help and docs
                </a>
              </DropdownMenuItem>
              {/* The editor tour onboarding ends on, again whenever it is
                  wanted (lib/guide.js TOURS.editor). */}
              {onShowMeAround && (
                <DropdownMenuItem onSelect={() => onShowMeAround()}>
                  <Compass className="h-4 w-4" aria-hidden="true" />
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
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}
                  {theme === id && <Check className="ml-auto h-4 w-4" aria-hidden="true" />}
                </DropdownMenuItem>
              ))}
              <div className="my-1 h-px bg-border" role="separator" />
              <DropdownMenuItem onSelect={() => onSignOut?.()}>
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
