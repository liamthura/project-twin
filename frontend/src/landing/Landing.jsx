import { useState } from "react";

import { Nav } from "./Nav";
import { Hero } from "./Hero";
import { WorkflowChapters } from "./WorkflowChapters";
import { PrivacyReceipt } from "./PrivacyReceipt";
import { EditorShowcase } from "./EditorShowcase";
import { Bento } from "./Bento";
import { Faq } from "./Faq";
import { Closing } from "./Closing";
import { Footer } from "./Footer";

/**
 * The MyGist landing page.
 *
 * Tonal arc: paper (hero) -> warm clay (workflow chapters 01/02/03 & live
 * Markdown export) -> paper (4-row privacy/budget receipt + web editor +
 * capabilities) -> cool verdigris (FAQ) -> dark inverse (bookend closing CTA +
 * footer).
 *
 * Motion stays strictly purposeful: one restrained stage entrance, fast
 * exponential ease-out state transitions (120-200ms), pointer-gated hover
 * feedback, and full `prefers-reduced-motion` support.
 */
export default function Landing({ onSignIn, onOpenApp, signedIn = false }) {
  const [joined, setJoined] = useState(false);

  return (
    <div className="landing-surface min-h-dvh bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
      >
        Skip to content
      </a>

      {/* Option A+ 5px OKLab top edge strip; decorative, no text sits on it. */}
      <div aria-hidden="true" className="mygist-edge-strip" />

      <Nav
        onSignIn={onSignIn}
        onOpenApp={onOpenApp}
        signedIn={signedIn}
        onJoin={scrollToWaitlist}
        joined={joined}
      />

      <main id="main-content">
        <Hero
          onSignIn={onSignIn}
          onOpenApp={onOpenApp}
          signedIn={signedIn}
          onJoined={() => setJoined(true)}
        />
        <WorkflowChapters />
        <PrivacyReceipt />
        <EditorShowcase />
        <Bento />
        <Faq />
        <Closing joined={joined} onJoined={() => setJoined(true)} />
      </main>

      <Footer />
    </div>
  );
}

function scrollToWaitlist() {
  const target = document.querySelector("#top");
  if (!target) return;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView?.({ behavior: reduced ? "auto" : "smooth", block: "start" });
  target.querySelector("input[type=email]")?.focus({ preventScroll: true });
}
