import { useEffect, useState } from "react";
import { MoonIcon, SunIcon } from "@phosphor-icons/react";

import { FOOTER } from "./content";
import { Lockup } from "./Brand";
import { Column } from "./primitives";

/**
 * The footer, on ground-inverse.
 *
 * All inverse text sits at >= 70% opacity so every label, heading and status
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
    <footer className="bg-ground-inverse px-6 pb-12 pt-4 md:px-16 lg:px-20">
      <Column gutter={false}>
        <div className="flex flex-col gap-12 border-t border-on-inverse/15 pt-12 lg:flex-row lg:justify-between">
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
                <ul className="mt-3 space-y-2.5">
                  {group.links.map((link) => (
                    <li key={link.label}>
                      {link.href ? (
                        <a
                          href={link.href}
                          className="rounded text-sm text-on-inverse/80 transition-colors duration-fast hover:text-on-inverse focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-ground-inverse"
                        >
                          {link.label}
                        </a>
                      ) : (
                        <span className="text-sm text-on-inverse/70">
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

        <div className="mt-12 flex flex-col gap-4 border-t border-on-inverse/15 pt-6 text-xs text-on-inverse/75 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <p>© {new Date().getFullYear()} MyGist</p>
            <p>{FOOTER.status}</p>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-pressed={dark}
            className="landing-press inline-flex w-fit items-center gap-2 rounded-full border border-on-inverse/25 px-3.5 py-1.5 text-xs font-medium text-on-inverse transition-colors duration-fast hover:bg-on-inverse/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-ground-inverse"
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
          </button>
        </div>
      </Column>
    </footer>
  );
}
