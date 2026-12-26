import { Button } from "@/components/ui/button";
import { Lockup } from "./Brand";
import { Column } from "./primitives";

/**
 * Anchored sticky navigation bar.
 *
 * Three items on the right (Docs, Sign in / Open app, waitlist CTA) at every
 * breakpoint. No hamburger drawer for three controls, and no decorative glass
 * blur over scrolling copy.
 */
export function Nav({ onSignIn, onOpenApp, signedIn = false, onJoin, joined = false }) {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background">
      <Column className="flex h-16 items-center justify-between gap-2 md:h-[68px]">
        <a
          href="#top"
          className="inline-flex min-h-[44px] shrink-0 items-center rounded-md md:min-h-0"
        >
          <Lockup />
          <span className="sr-only">MyGist home</span>
        </a>

        <nav
          aria-label="Primary"
          className="flex min-w-0 items-center gap-2 sm:gap-2.5 md:gap-3"
        >
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="px-2 text-foreground sm:px-2.5"
          >
            <a href="/docs">Docs</a>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={signedIn ? onOpenApp : onSignIn}
            className="px-2 text-foreground sm:px-2.5"
          >
            {signedIn ? "Open app" : "Sign in"}
          </Button>
          {joined ? (
            <span className="truncate text-[13px] font-medium leading-[1.3] text-muted-foreground">
              You&rsquo;re on the list
            </span>
          ) : (
            <Button
              size="sm"
              onClick={onJoin}
              aria-label="Join the waitlist"
              className="shrink-0 px-3 sm:px-4"
            >
              <span className="hidden sm:inline">Join the waitlist</span>
              <span className="sm:hidden">Join</span>
            </Button>
          )}
        </nav>
      </Column>
    </header>
  );
}
