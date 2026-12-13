import { useState } from "react";
import { ArrowDown, ArrowRight, Check } from "lucide-react";

import { isMonochrome } from "@/lib/clients.js";
import { cn } from "@/lib/utils";

import { HERO, CLIENTS } from "./content";
import { AssistantMock, HERO_PRESETS, PreferencesMock } from "./mini";
import { Column } from "./primitives";
import { WaitlistForm } from "./WaitlistForm";
import { Safari } from "@/components/ui/safari";

/**
 * The hero.
 *
 * Left-aligned editorial header paired with the waitlist control on desktop so
 * every section down the page shares one strong vertical axis. Directly below,
 * a live tone switcher lets visitors change Maya's saved preference and watch
 * the unbranded assistant rewrite its reply in real time.
 *
 * The gradient field stays anchored strictly behind `ProductShot` so no text
 * ever composites over artwork and contrast remains deterministically checkable.
 */
export function Hero({ onSignIn, onOpenApp, signedIn = false, onJoined }) {
  const authPrompt = signedIn ? HERO.openApp : HERO.signIn;
  const [presetId, setPresetId] = useState(HERO_PRESETS[0].id);
  const activePreset =
    HERO_PRESETS.find((preset) => preset.id === presetId) ?? HERO_PRESETS[0];

  return (
    <section
      id="top"
      className="relative overflow-hidden bg-background pt-14 md:pt-20 lg:pt-24"
    >
      <Column className="relative z-10">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-end lg:gap-12">
          <div className="min-w-0 lg:col-span-7">
            <h1 className="font-display text-[44px] font-semibold leading-[1.0] tracking-[-0.03em] text-foreground sm:text-[58px] lg:text-[72px]">
              {HERO.headline}
            </h1>

            <p className="mt-6 max-w-[56ch] text-base leading-relaxed text-muted-foreground sm:text-lg md:text-[19px] md:leading-[1.6]">
              {HERO.body}
            </p>
          </div>

          <div className="min-w-0 lg:col-span-5 lg:pb-1">
            <WaitlistForm label={HERO.cta} onJoined={onJoined} />

            <p className="mt-3 text-sm text-muted-foreground">{HERO.note}</p>
            <p className="mt-1.5 text-sm text-muted-foreground">
              {authPrompt.prefix}{" "}
              <button
                type="button"
                onClick={signedIn ? onOpenApp : onSignIn}
                className="rounded font-medium text-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                {authPrompt.label}
              </button>
            </p>
          </div>
        </div>

        {/* Interactive tone bar: sits outside the aria-hidden visual frames so
            keyboard and screen-reader users can test-drive the live pairing. */}
        <div className="mx-auto mt-12 max-w-[1040px] md:mt-16">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Try editing Maya&rsquo;s tone:
              </span>
              <div
                role="group"
                aria-label="Preview communication presets"
                className="flex flex-wrap items-center gap-1.5"
              >
                {HERO_PRESETS.map((preset) => {
                  const selected = preset.id === activePreset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setPresetId(preset.id)}
                      className={cn(
                        "landing-press inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                        selected
                          ? "bg-primary text-primary-foreground"
                          : "border border-input bg-background text-foreground hover:bg-secondary",
                      )}
                    >
                      {selected ? (
                        <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : null}
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <p
              aria-live="polite"
              className="font-mono text-xs leading-normal text-muted-foreground"
            >
              Saved in MyGist · read via get_context(scope=&quot;minimal&quot;)
            </p>
          </div>
        </div>

        <ProductShot preset={activePreset} />
        <ClientStrip />
      </Column>
    </section>
  );
}

/**
 * The pair: what you write once in MyGist, and what an unbranded assistant
 * receives over MCP.
 *
 * Marked `aria-hidden="true"` so the mock persona's labels and headings never
 * pollute the page's document outline. The assistant pane carries no client
 * chrome, product name or trademark.
 */
function ProductShot({ preset }) {
  return (
    <div
      aria-hidden="true"
      className="landing-stage-enter relative mx-auto max-w-[1040px]"
    >
      <div className="pointer-events-none absolute -inset-x-24 -bottom-12 -top-4 -z-10 bg-[url('/landing/hero-field-light.webp')] bg-cover bg-center bg-no-repeat [-webkit-mask-image:radial-gradient(ellipse_at_center,#000_55%,transparent_88%)] [mask-image:radial-gradient(ellipse_at_center,#000_55%,transparent_88%)] dark:bg-[url('/landing/hero-field-dark.webp')] md:-inset-x-48 md:-bottom-16" />

      <div className="relative z-10 flex flex-col items-stretch gap-3 md:flex-row md:items-center md:gap-0">
        <div className="min-w-0 flex-1 drop-shadow-2xl">
          <Safari url="mygist.thuradev.qzz.io">
            <div className="h-full overflow-hidden bg-background">
              <PreferencesMock preset={preset} />
            </div>
          </Safari>
        </div>

        <Connector />

        {/* Matched to the Safari screen aspect so the pair reads as one system. */}
        <div className="min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-card shadow-xl md:aspect-[1200/700]">
          <AssistantMock preset={preset} />
        </div>
      </div>
    </div>
  );
}

function Connector() {
  return (
    <div className="flex shrink-0 flex-col items-center justify-center md:flex-row md:px-2.5">
      <span className="h-3 w-px bg-border md:h-px md:w-4" />
      <span className="flex h-7 w-7 items-center justify-center rounded-full border border-border bg-card text-foreground">
        <ArrowDown className="h-3.5 w-3.5 md:hidden" />
        <ArrowRight className="hidden h-3.5 w-3.5 md:block" />
      </span>
      <span className="h-3 w-px bg-border md:h-px md:w-4" />
    </div>
  );
}

/**
 * Flat editorial MCP client roster. Replaces pill-chip soup with a hairline-
 * anchored bar where verified third-party marks stay unmodified in colour.
 */
function ClientStrip() {
  return (
    <div className="mt-16 border-t border-border pb-20 pt-8 md:mt-20 md:pb-28 md:pt-10">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
        <div className="max-w-[50ch]">
          <p className="text-sm font-medium text-foreground">
            {HERO.clientsCaption}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {HERO.clientsNote}
          </p>
        </div>

        <ul className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {CLIENTS.map((client) => (
            <li
              key={client.slug}
              className="flex items-center gap-2 text-sm font-medium text-foreground"
            >
              {client.mark ? (
                <img
                  src={`/landing/logos/${client.slug}.svg`}
                  alt=""
                  aria-hidden="true"
                  className={cn(
                    "h-4 w-4 shrink-0",
                    isMonochrome(client.slug) && "dark:invert",
                  )}
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm bg-secondary font-mono text-[10px] font-medium text-foreground"
                >
                  {client.name[0]}
                </span>
              )}
              <span>{client.name}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
