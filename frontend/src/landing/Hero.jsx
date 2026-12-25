import { useState } from "react";
import { ArrowDownIcon, ArrowRightIcon, CheckIcon } from "@phosphor-icons/react";

import { cn } from "@/lib/utils";

import { HERO } from "./content";
import {
  AssistantMock,
  HERO_PRESETS,
  HERO_SCENARIOS,
  PreferencesMock,
} from "./mini";
import { Column } from "./primitives";
import { ClientMarksRow, QuickConnectBar } from "./QuickConnect";
import { WaitlistForm } from "./WaitlistForm";
import { Mark } from "./Brand";

/**
 * The hero.
 *
 * Left-aligned editorial opening on solid paper ground paired with supported
 * AI client marks, the waitlist CTA and a 1-click copyable MCP/Skill prompt
 * bar, followed by Liam's interactive MyGist <-> AI Assistant workbench on
 * the full-bleed atmospheric stage.
 */
export function Hero({ onSignIn, onOpenApp, signedIn = false, onJoined }) {
  const authPrompt = signedIn ? HERO.openApp : HERO.signIn;
  const [presetId, setPresetId] = useState(HERO_PRESETS[0].id);
  const [scenarioId, setScenarioId] = useState(HERO_SCENARIOS[0].id);

  const activePreset =
    HERO_PRESETS.find((preset) => preset.id === presetId) ?? HERO_PRESETS[0];
  const activeScenario =
    HERO_SCENARIOS.find((scenario) => scenario.id === scenarioId) ??
    HERO_SCENARIOS[0];

  return (
    <section
      id="top"
      className="relative overflow-x-clip bg-background pt-14 md:pt-20 lg:pt-24"
    >
      <Column className="relative z-10">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
          <div className="min-w-0 lg:col-span-7">
            <h1 className="font-display text-[44px] font-semibold leading-[1.0] tracking-[-0.03em] text-foreground sm:text-[58px] lg:text-[72px]">
              {HERO.headline}
            </h1>

            <p className="mt-6 max-w-[54ch] text-base leading-relaxed text-muted-foreground sm:text-lg md:text-[19px] md:leading-[1.6]">
              {HERO.body}
            </p>

            <ClientMarksRow className="mt-7 border-t border-border pt-5" />
          </div>

          <div className="min-w-0 lg:col-span-5 lg:pt-1">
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

            <QuickConnectBar className="mt-5" />
          </div>
        </div>

        {/* Interactive control bar sitting cleanly on paper above the stage */}
        <div className="mx-auto mt-12 max-w-[1040px] md:mt-16">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium leading-normal text-muted-foreground">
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
                        <CheckIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : null}
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium leading-normal text-muted-foreground">
                Prompt:
              </span>
              <div
                role="group"
                aria-label="Preview chat scenario"
                className="inline-flex rounded-full bg-secondary p-0.5"
              >
                {HERO_SCENARIOS.map((scenario) => {
                  const selected = scenario.id === activeScenario.id;
                  return (
                    <button
                      key={scenario.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setScenarioId(scenario.id)}
                      className={cn(
                        "landing-press rounded-full px-3 py-1 text-xs font-medium leading-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected
                          ? "bg-card text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {scenario.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </Column>

      {/* Full-bleed atmospheric stage: spans viewport edge-to-edge and fades
          smoothly into paper above and below so the gradient never cuts off. */}
      <div className="relative mt-4 w-full pb-16 pt-10 md:pb-24 md:pt-14 lg:pb-28 lg:pt-16">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[url('/landing/hero-field-light.webp')] bg-cover bg-[position:34%_44%] bg-no-repeat [-webkit-mask-image:linear-gradient(to_bottom,transparent_0%,#000_18%,#000_82%,transparent_100%)] [mask-image:linear-gradient(to_bottom,transparent_0%,#000_18%,#000_82%,transparent_100%)] dark:bg-[url('/landing/hero-field-dark.webp')]"
        />

        <Column className="relative z-10">
          <ProductShot preset={activePreset} scenario={activeScenario} />
        </Column>
      </div>
    </section>
  );
}

/**
 * The realistic live pair: MyGist web app on the left, unbranded AI chat
 * window on the right, linked by a clear directional handoff badge.
 */
function ProductShot({ preset, scenario }) {
  return (
    <div
      aria-hidden="true"
      className="landing-stage-enter mx-auto max-w-[1040px]"
    >
      <div className="grid items-stretch gap-3 lg:grid-cols-[minmax(0,5fr)_auto_minmax(0,7fr)] lg:gap-4">
        <PreferencesMock preset={preset} scenario={scenario} />

        <Connector />

        <AssistantMock preset={preset} scenario={scenario} />
      </div>
    </div>
  );
}

function Connector() {
  return (
    <div className="flex shrink-0 flex-col items-center justify-center lg:flex-row">
      <span className="h-3 w-px bg-foreground/20 lg:h-px lg:w-3" />
      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1.5 text-xs font-medium leading-normal text-foreground shadow-sm">
        <Mark className="h-3.5 w-3.5 text-primary" />
        <ArrowDownIcon className="h-3.5 w-3.5 text-muted-foreground lg:hidden" />
        <ArrowRightIcon className="hidden h-3.5 w-3.5 text-muted-foreground lg:block" />
      </span>
      <span className="h-3 w-px bg-foreground/20 lg:h-px lg:w-3" />
    </div>
  );
}
