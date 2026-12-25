import { useEffect, useRef, useState } from "react";
import { CheckIcon, CopyIcon, TerminalIcon } from "@phosphor-icons/react";

import { cn } from "@/lib/utils";
import { COMPAT_CLIENTS, HERO } from "./content";

/**
 * Clean, single-colour inline SVG marks for supported AI clients.
 *
 * Rendered with `currentColor` so every mark adapts cleanly across Light mode,
 * Dark mode, and the dark `ground-inverse` closing band with zero image
 * inversions or colour clashes.
 */
function ClientIcon({ slug, className }) {
  const shared = cn("h-4 w-4 shrink-0", className);

  switch (slug) {
    case "claude":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={shared}>
          <path d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z" />
        </svg>
      );
    case "chatgpt":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={shared}>
          <path d="M12 2.75a3.75 3.75 0 0 1 3.55 2.55 3.75 3.75 0 0 1 5.05 3.55 3.75 3.75 0 0 1-1.6 3.1 3.75 3.75 0 0 1-1.95 6.85 3.75 3.75 0 0 1-3.55-.55A3.75 3.75 0 0 1 8.45 18.7a3.75 3.75 0 0 1-5.05-3.55A3.75 3.75 0 0 1 5 12.05a3.75 3.75 0 0 1 1.95-6.85A3.75 3.75 0 0 1 12 2.75Z" />
          <path d="M12 8.2 15.3 10.1v3.8L12 15.8l-3.3-1.9v-3.8L12 8.2Z" />
          <path d="M12 8.2V3.3M15.3 10.1l4.2-2.4M15.3 13.9l4.2 2.4M12 15.8v4.9M8.7 13.9l-4.2 2.4M8.7 10.1 4.5 7.7" />
        </svg>
      );
    case "cursor":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden="true" className={shared}>
          <path d="M12 2.5 20.5 7.25v9.5L12 21.5 3.5 16.75v-9.5L12 2.5Z" />
          <path d="m12 2.5 8.5 4.75L12 12 3.5 7.25 12 2.5Z" fill="currentColor" fillOpacity="0.18" />
          <path d="M12 12v9.5" />
        </svg>
      );
    case "codex":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={shared}>
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="m8 10 2.5 2L8 14" />
          <path d="M13 14h3" />
        </svg>
      );
    case "raycast":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={shared}>
          <path d="M6.004 15.492v2.504L0 11.992l1.258-1.249Zm2.504 2.504H6.004L12.008 24l1.253-1.253zm14.24-4.747L24 11.997 12.003 0 10.75 1.251 15.491 6h-2.865L9.317 2.692 8.065 3.944l2.06 2.06H8.691v9.31H18v-1.432l2.06 2.06 1.252-1.252-3.312-3.32V8.506ZM6.63 5.372 5.38 6.625l1.342 1.343 1.251-1.253Zm10.655 10.655-1.247 1.251 1.342 1.343 1.253-1.251zM3.944 8.059 2.692 9.31l3.312 3.314v-2.506zm9.936 9.937h-2.504l3.314 3.312 1.25-1.252z" />
        </svg>
      );
    case "notion":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={shared}>
          <path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.96V2.667c0-.839.374-1.54 1.447-1.632z" />
        </svg>
      );
    default:
      return null;
  }
}

/**
 * Restrained row of supported AI client marks shared by Hero and Closing CTA.
 */
export function ClientMarksRow({ tone = "default", className }) {
  const inverse = tone === "inverse";

  return (
    <div className={cn("flex flex-wrap items-center gap-x-5 gap-y-2.5", className)}>
      <span
        className={cn(
          "text-xs font-medium",
          inverse ? "text-on-inverse/75" : "text-muted-foreground",
        )}
      >
        Works with
      </span>
      <ul className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {COMPAT_CLIENTS.map((client) => (
          <li
            key={client.slug}
            className={cn(
              "inline-flex items-center gap-1.5 text-[13px] font-medium",
              inverse ? "text-on-inverse/90" : "text-foreground",
            )}
          >
            <ClientIcon
              slug={client.slug}
              className={inverse ? "text-on-inverse/80" : "text-foreground/80"}
            />
            <span>
              {client.name}
              {client.mode === "export" ? (
                <span
                  className={cn(
                    "ml-1 text-xs font-normal",
                    inverse ? "text-on-inverse/75" : "text-muted-foreground",
                  )}
                >
                  (export)
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Compact dark 1-click copyable MCP / Agent Skill prompt bar.
 *
 * Paired cleanly with the primary CTA in both Hero and Closing so visitors
 * can see and copy the exact setup instruction in one click.
 */
export function QuickConnectBar({ tone = "default", className }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef(null);
  const inverse = tone === "inverse";

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(HERO.quickConnect.prompt);
      setCopied(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  return (
    <div
      className={cn(
        "w-full max-w-[440px] overflow-hidden rounded-xl border",
        inverse
          ? "border-on-inverse/20 bg-on-inverse/[0.08] text-on-inverse"
          : "border-border bg-ground-inverse text-on-inverse dark:border-on-inverse/15",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3 border-b border-on-inverse/15 px-3.5 py-2">
        <span className="inline-flex min-w-0 items-center gap-2 font-mono text-[11px] font-medium text-on-inverse/80">
          <TerminalIcon className="h-3.5 w-3.5 shrink-0 text-clay" aria-hidden="true" />
          <span className="truncate">{HERO.quickConnect.label}</span>
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy MCP setup prompt"
          className="landing-press inline-flex shrink-0 items-center gap-1.5 rounded-full border border-on-inverse/25 bg-on-inverse/10 px-2.5 py-1 font-mono text-[11px] font-medium text-on-inverse hover:bg-on-inverse/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-ground-inverse"
        >
          {copied ? (
            <>
              <CheckIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <CopyIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <p className="px-3.5 py-2.5 font-mono text-xs leading-relaxed text-on-inverse/90 [overflow-wrap:anywhere]">
        {HERO.quickConnect.prompt}
      </p>
      <span className="sr-only" aria-live="polite">
        {copied ? "Setup prompt copied to clipboard." : ""}
      </span>
    </div>
  );
}
