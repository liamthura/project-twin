import { BENTO } from "./content";
import { Section, SectionHeader } from "./primitives";
import { TILE_MEDIA } from "./mini";
import { cn } from "@/lib/utils";

/**
 * Capability breakdown in two editorial groups:
 *   Group 1 (2+1, 2+1): Scoped reads, Lean hybrid search, Proposals, Consent
 *   Group 2 (1+1+1):    Open Agent Skills, Declarative sections, Self-hostable Postgres
 *
 * Each tile is a single flat container with a hairline-divided specimen below
 * the prose — zero nested cards and zero diagonal text-clipping masks.
 */
export function Bento() {
  return (
    <Section
      id="what-it-does"
      ground="paper"
      className="border-t border-border"
    >
      <SectionHeader headline={BENTO.headline} sub={BENTO.sub} />

      {BENTO.groups.map((group, index) => (
        <div key={group.key} className={index === 0 ? "mt-14" : "mt-16"}>
          <p className="border-b border-border pb-3 text-sm font-semibold text-foreground">
            {group.label}
          </p>
          <div className="mt-6 grid gap-6 md:grid-cols-3">
            {BENTO.tiles
              .filter((tile) => tile.group === group.key)
              .map((tile) => (
                <Tile key={tile.id} tile={tile} />
              ))}
          </div>
        </div>
      ))}

      <p className="mt-10 font-mono text-xs text-muted-foreground">
        {BENTO.sourcing}
      </p>
    </Section>
  );
}

function Tile({ tile }) {
  const Media = TILE_MEDIA[tile.id];

  return (
    <article
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card",
        tile.span === 2 && "md:col-span-2",
      )}
    >
      <div className="p-6 sm:p-8">
        {/* Uses `text-link` rather than `text-primary` so headings clear WCAG AA
            (5.55 Light / 4.93 Dark) against card ground. */}
        <h3 className="text-lg font-semibold tracking-tight text-link">
          {tile.title}
        </h3>
        <p className="mt-2.5 max-w-[54ch] text-[15px] leading-relaxed text-muted-foreground">
          {tile.body}
        </p>
      </div>

      {Media ? (
        <div
          aria-hidden="true"
          className="mt-auto border-t border-border bg-secondary/45 px-6 py-5 sm:px-8"
        >
          <Media />
        </div>
      ) : null}
    </article>
  );
}
