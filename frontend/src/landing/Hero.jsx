import { useState } from "react";
import { ArrowDown, ArrowRight, Check } from "lucide-react";

import { isMonochrome } from "@/lib/clients.js";
import { cn } from "@/lib/utils";

import { HERO, CLIENTS } from "./content";
import { AssistantMock, HERO_PRESETS, PreferencesMock } from "./mini";
import { Column } from "./primitives";
import { WaitlistForm } from "./WaitlistForm";

/**
 * The hero.
 *
 * Left-aligned editorial opening on solid paper ground (guaranteeing crisp
 * WCAG AA contrast on every line of copy), followed by a full-bleed edge-to-
 * edge atmospheric stage carrying the interactive MyGist <-> Assistant demo.
 *
 * The background artwork spans the entire viewport width and fades smoothly to
 * paper top and bottom so it feels immersive and never clips abruptly.
 */
export function Hero({ onSignIn, onOpenApp, signedIn = false, onJoined }) {
  const authPrompt = signedIn ? HERO.openApp : HERO.signIn;
  const [presetId, setPresetId] = useState(HERO_PRESETS[0].id);
  const activePreset =
    HERO_PRESETS.find((preset) => preset.id === presetId) ?? HERO_PRESETS[0];

  return (
    <section
      id="top"
      className="relative overflow-x-clip bg-background pt-14 md:pt-20 lg:pt-24"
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

        {/* Interactive tone bar sitting cleanly on paper above the stage */}
        <div className="mx-auto mt-12 max-w-[1040px] md:mt-16">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Try changing Maya&rsquo;s tone:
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
                        "landing-press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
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
              className="text-xs leading-normal text-muted-foreground"
            >
              Saved in MyGist · applied automatically in your next chat
            </p>
          </div>
        </div>
      </Column>

      {/* Full-bleed atmospheric stage: spans viewport edge-to-edge and melts
          smoothly into paper above and below so the gradient never cuts off. */}
      <div className="relative mt-4 w-full py-10 md:py-14 lg:py-16">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[url('/landing/hero-field-light.webp')] bg-cover bg-[position:34%_44%] bg-no-repeat [-webkit-mask-image:linear-gradient(to_bottom,transparent_0%,#000_18%,#000_82%,transparent_100%)] [mask-image:linear-gradient(to_bottom,transparent_0%,#000_18%,#000_82%,transparent_100%)] dark:bg-[url('/landing/hero-field-dark.webp')]"
        />

        <Column className="relative z-10">
          <ProductShot preset={activePreset} />
        </Column>
      </div>

      <Column className="relative z-10">
        <ClientStrip />
      </Column>
    </section>
  );
}

/**
 * The pair: what you save once in MyGist, and how any unbranded assistant
 * writes back using those rules.
 *
 * Spacious 5:7 split on desktop (sidebar-proportioned editor + full chat reply)
 * with no rigid aspect-ratio squeeze. Marked `aria-hidden="true"` so decorative
 * demo copy stays out of the heading outline.
 */
function ProductShot({ preset }) {
  return (
    <div
      aria-hidden="true"
      className="landing-stage-enter mx-auto max-w-[1040px]"
    >
      <div className="grid items-stretch gap-3 lg:grid-cols-[minmax(0,5fr)_auto_minmax(0,7fr)] lg:gap-4">
        <div className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-[0_24px_56px_-24px_hsl(24_10%_10%/0.24)]">
          <PreferencesMock preset={preset} />
        </div>

        <Connector />

        <div className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-xl">
          <AssistantMock preset={preset} />
        </div>
      </div>
    </div>
  );
}

function Connector() {
  return (
    <div className="flex shrink-0 flex-col items-center justify-center lg:flex-row">
      <span className="h-3 w-px bg-border lg:h-px lg:w-3" />
      <span className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm">
        <ArrowDown className="h-4 w-4 lg:hidden" />
        <ArrowRight className="hidden h-4 w-4 lg:block" />
      </span>
      <span className="h-3 w-px bg-border lg:h-px lg:w-3" />
    </div>
  );
}

/**
 * Flat editorial MCP client roster anchored cleanly on paper below the stage.
 */
function ClientStrip() {
  return (
    <div className="mt-4 border-t border-border pb-20 pt-8 md:mt-6 md:pb-28 md:pt-10">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
        <div className="max-w-[52ch]">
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
