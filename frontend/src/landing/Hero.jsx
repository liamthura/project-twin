import { useState } from "react";
import { ArrowDownIcon, ArrowRightIcon, CheckIcon } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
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
 * bar, followed by the interactive MyGist <-> AI Assistant workbench framed in
 * Option A+ 5px concentric mat panels.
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
      className="relative overflow-x-clip bg-background pb-16 pt-12 md:pb-24 md:pt-20 lg:pb-28 lg:pt-24"
    >
      <Column className="relative z-10">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
          <div className="min-w-0 lg:col-span-7">
            <h1 className="font-display text-[40px] font-semibold leading-[1.02] tracking-[-0.03em] text-foreground sm:text-[56px] lg:text-[68px]">
              {HERO.headline}
            </h1>

            <p className="mt-5 max-w-[56ch] text-base leading-relaxed text-muted-foreground sm:text-[17px] md:text-[18px] md:leading-[1.6]">
              {HERO.body}
            </p>

            <ClientMarksRow className="mt-7 border-t border-border pt-5" />
          </div>

          <div className="min-w-0 lg:col-span-5 lg:pt-1">
            <WaitlistForm label={HERO.cta} onJoined={onJoined} />

            <p className="mt-3 text-[13px] leading-[1.45] text-muted-foreground">
              {HERO.note}
            </p>
            <p className="mt-1.5 text-[13px] leading-[1.45] text-muted-foreground">
              {authPrompt.prefix}{" "}
              <button
                type="button"
                onClick={signedIn ? onOpenApp : onSignIn}
                className="rounded-sm font-medium text-link underline-offset-4 hover:underline"
              >
                {authPrompt.label}
              </button>
            </p>

            <QuickConnectBar className="mt-5" />
          </div>
        </div>

        {/* Interactive control bar sitting cleanly on paper above the mat stage */}
        <div className="mx-auto mt-12 max-w-[1040px] md:mt-16">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium leading-[1.3] text-muted-foreground">
                Try changing Maya&rsquo;s tone:
              </span>
              <div
                role="group"
                aria-label="Preview communication presets"
                className="flex flex-wrap items-center gap-2"
              >
                {HERO_PRESETS.map((preset) => {
                  const selected = preset.id === activePreset.id;
                  return (
                    <Button
                      key={preset.id}
                      type="button"
                      size="sm"
                      variant={selected ? "default" : "secondary"}
                      aria-pressed={selected}
                      onClick={() => setPresetId(preset.id)}
                    >
                      {selected ? (
                        <CheckIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : null}
                      <span>{preset.label}</span>
                    </Button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium leading-[1.3] text-muted-foreground">
                Prompt:
              </span>
              <div
                role="group"
                aria-label="Preview chat scenario"
                className="mygist-seg-track inline-flex items-center gap-1"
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
                        "mygist-seg-thumb inline-flex h-[30px] items-center justify-center px-3 text-[12.5px] font-medium leading-[1.3] max-md:min-h-[44px] max-md:px-3.5 max-md:text-[13px]",
                      )}
                    >
                      {scenario.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="mt-5">
            <ProductShot preset={activePreset} scenario={activeScenario} />
          </div>
        </div>
      </Column>
    </section>
  );
}

/**
 * The realistic live pair: MyGist web app on the left, unbranded AI chat
 * window on the right, each framed in an Option A+ 5px concentric MatPanel
 * and linked by a crisp architectural handoff tag.
 */
function ProductShot({ preset, scenario }) {
  return (
    <div aria-hidden="true" className="landing-stage-enter">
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
      <span className="h-3 w-px bg-border-strong lg:h-px lg:w-3" />
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-border bg-card px-2.5 py-1.5 text-xs font-medium leading-[1.3] text-foreground">
        <Mark className="h-3.5 w-3.5 text-primary" />
        <ArrowDownIcon className="h-3.5 w-3.5 text-muted-foreground lg:hidden" />
        <ArrowRightIcon className="hidden h-3.5 w-3.5 text-muted-foreground lg:block" />
      </span>
      <span className="h-3 w-px bg-border-strong lg:h-px lg:w-3" />
    </div>
  );
}
