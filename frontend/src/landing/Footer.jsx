import { useEffect, useState } from "react";
import { MoonIcon, SunIcon } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { FOOTER } from "./content";
import { Lockup } from "./Brand";
import { Column } from "./primitives";

/**
 * The footer, on ground-inverse.
 *
 * All inverse text sits at >= 74% opacity so every label, heading and status
 * note clears WCAG AA in both light and dark modes. Destinationless entries
 * (such as the private GitHub repository) render as plain text rather than
 * dead anchors.
 */
export function Footer() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("mygist_theme", next ? "dark" : "light");
    } catch {
      // Storage may be unavailable in restricted contexts.
    }
  };

  return (
    <footer className="bg-ground-inverse px-4 pb-12 pt-4 sm:px-6 md:px-16 lg:px-20">
      <Column gutter={false}>
        <div className="flex flex-col gap-12 border-t border-ground-inverse-border pt-12 lg:flex-row lg:justify-between">
          <div className="max-w-[340px]">
            <Lockup tone="inverse" />
            <p className="mt-4 text-sm leading-relaxed text-on-inverse/80">
              {FOOTER.blurb}
            </p>
          </div>

          <div className="flex flex-wrap gap-x-14 gap-y-8 sm:gap-x-16">
            {FOOTER.groups.map((group) => (
              <div key={group.label}>
                <h2 className="text-sm font-semibold text-on-inverse">
                  {group.label}
                </h2>
                <ul className="mt-3 space-y-2">
                  {group.links.map((link) => (
                    <li key={link.label}>
                      {link.href ? (
                        <a
                          href={link.href}
                          className="inline-block rounded-sm py-0.5 text-sm text-on-inverse/80 transition-colors duration-fast hover:text-on-inverse"
                        >
                          {link.label}
                        </a>
                      ) : (
                        <span className="inline-block py-0.5 text-sm text-on-inverse/75">
                          {link.label}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-4 border-t border-ground-inverse-border pt-6 text-xs leading-[1.3] text-on-inverse/75 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 tabular-nums">
            <p>© {new Date().getFullYear()} MyGist</p>
            <p>{FOOTER.status}</p>
          </div>

          <Button
            type="button"
            variant="inverse"
            size="sm"
            onClick={toggleTheme}
            aria-pressed={dark}
            className="w-fit px-3"
          >
            {dark ? (
              <>
                <SunIcon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Light theme</span>
              </>
            ) : (
              <>
                <MoonIcon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Dark theme</span>
              </>
            )}
          </Button>
        </div>
      </Column>
    </footer>
  );
}
