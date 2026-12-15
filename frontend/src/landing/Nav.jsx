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
      <Column className="flex h-16 items-center justify-between gap-3 md:h-[72px]">
        <a
          href="#top"
          className="shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <Lockup />
          <span className="sr-only">MyGist home</span>
        </a>

        <nav
          aria-label="Primary"
          className="flex min-w-0 items-center gap-3 sm:gap-5 md:gap-6"
        >
          <a
            href="/docs"
            className="rounded-md px-1 py-1 text-[13px] font-medium text-foreground transition-colors duration-fast hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background md:text-sm"
          >
            Docs
          </a>
          <button
            type="button"
            onClick={signedIn ? onOpenApp : onSignIn}
            className="rounded-md px-1 py-1 text-[13px] font-medium text-foreground transition-colors duration-fast hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background md:text-sm"
          >
            {signedIn ? "Open app" : "Sign in"}
          </button>
          {joined ? (
            <span className="truncate text-[13px] font-medium text-muted-foreground md:text-sm">
              You&rsquo;re on the list
            </span>
          ) : (
            <Button
              size="sm"
              onClick={onJoin}
              aria-label="Join the waitlist"
              className="landing-press shrink-0 rounded-full px-3.5 sm:px-4"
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
