import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  ArrowsClockwiseIcon,
  CircleNotchIcon,
  ClockCounterClockwiseIcon,
  EyeIcon,
  GearIcon,
} from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Toaster } from "@/components/ui/toaster";
import ProposalsPanel from "@/components/ProposalsPanel";
import { OverviewPage } from "@/components/OverviewPage";
import { McpWorkspaceView } from "@/components/McpWorkspaceView";
import { TimeMachineView } from "@/components/TimeMachineView";
import { AssistantPreviewDrawer } from "@/components/AssistantPreviewDrawer";
import { SearchDialog } from "@/components/SearchDialog";
import { FocusEntryContext } from "@/renderers/focusEntry";
import { useToast } from "@/components/ui/use-toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { ServerPanel } from "@/components/settings/ServerPanel";
import { resolveTab } from "@/components/settings/settingsTabs.js";
import { HistoryPanel } from "@/components/settings/HistoryPanel";
import {
  api,
  clearConfig,
  exportPrime,
  getAuthToken,
  getInstanceEgress,
  runCurator,
} from "@/lib/api.js";
import { hasSession, signOut } from "@/lib/session.js";
import { WelcomeAuth } from "@/components/WelcomeAuth";
import { ResetPassword } from "@/components/ResetPassword";
import { AddEmailBanner } from "@/components/AddEmailBanner";
import Consent from "@/components/Consent";
import { APP_PATH } from "@/lib/paths.js";
import {
  DEFAULT_ONBOARDING_STEP,
  goToRoute,
  isAuthRoute,
  isLegacyWorkbench,
  isOnboardingRoute,
  normaliseStep,
  parseRoute,
  readRoute,
  resolveLegacySettingsRedirect,
  resolveMcpTab,
  resolveReviewTab,
} from "@/lib/routes.js";
import OnboardingFlow from "@/components/onboarding/OnboardingFlow";
import { GettingStartedCard } from "@/components/GettingStartedCard";
import { FeedbackIsland, forgetFeedbackDraft } from "@/components/FeedbackIsland";
import SectionRenderer from "@/renderers/SectionRenderer";
import { outline } from "@/renderers/paths";
import { Header } from "@/shell/Header";
import { Rail } from "@/shell/Rail";
import { MobileTabBar } from "@/shell/MobileTabBar";
import { SectionMenu } from "@/shell/SectionMenu";
import { useScrollSpy } from "@/shell/useScrollSpy";
import { useKeyedDebounce } from "@/lib/useKeyedDebounce";
import { TOURS, closeGuides, resetSeen, startTour } from "@/lib/guide.js";
import { forgetOnboarding, primeOnboarding } from "@/lib/onboarding.js";
import { forgetProvenance } from "@/renderers/provenance";

// Main App
export default function App() {
  // Two real paths, not hash routes: Better Auth appends query parameters when
  // it redirects here, and anything after a `#` lands in the fragment rather
  // than in location.search. Everything else in the app stays on the hash
  // router -- see lib/routes.js for why. Checked before any hook runs: these
  // are separate page loads (a full navigation, not a client-side route
  // change), so a component that returns here never does so having already
  // called a hook on a previous render.
  const oauthScreen = window.location.pathname;
  if (oauthScreen === `${APP_PATH}/consent`) return <Consent />;
  if (oauthScreen === `${APP_PATH}/sign-in`) {
    // Captured now rather than read again in onSuccess below, so this does
    // not depend on WelcomeAuth's own address-bar handling: goToRoute
    // preserves window.location.search on every hash change, and the only
    // param it ever strips is `invite`, which never appears here -- but this
    // stays correct regardless of what WelcomeAuth does internally.
    const oauthQuery = window.location.search;
    // /app/sign-in is a real, bookmarkable path, so it gets opened with no OAuth
    // query behind it -- and /oauth2/authorize with an empty query is an
    // error page, not a sign-in. client_id is the parameter that makes this a
    // connection request; without it there is no flow to resume and the app
    // itself is where someone signing in wanted to end up.
    const isOAuthRequest = new URLSearchParams(oauthQuery).has("client_id");
    return (
      <WelcomeAuth
        // The heading is WelcomeAuth's own now, because it changes with the
        // form -- this only says which of the two framings applies.
        intent={isOAuthRequest ? "connect" : "app"}
        onSuccess={() => {
          if (!isOAuthRequest) {
            window.location.assign(`${APP_PATH}/`);
            return;
          }
          // Better Auth's /oauth2/authorize re-evaluates now that a session
          // cookie exists, and continues the flow it interrupted -- on to
          // /app/consent, or straight through for a client that has one already.
          window.location.assign(`/auth/oauth2/authorize${oauthQuery}`);
        }}
      />
    );
  }

  const [isConnected, setIsConnected] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState(null);
  const [lastSaved, setLastSaved] = useState(null);
  const [isAutosaveEnabled, setIsAutosaveEnabled] = useState(true);
  // Only meaningful with autosave OFF, which is the one state where a change
  // sits in the page with nothing coming to collect it. It is what the header
  // chip reads, and it is cleared only by a save that actually succeeded -- so a
  // failed write leaves the chip honest and Save now still on offer.
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  // Settings is a page, #/settings/<tab>. Older tab ids ("tokens", "apps",
  // "server") are mapped to where those panels live now.
  const openSettings = (tab = null) => navigate("settings", resolveTab(tab));
  // The load-error screen's own way to point the app at another server: the
  // shell (and so the Settings page) cannot render until a server answers.
  const [showServerPanel, setShowServerPanel] = useState(false);

  // Theme: "light" | "dark" | "system" (system follows the OS live)
  const [theme, setTheme] = useState(
    () => localStorage.getItem("mygist_theme") || "system"
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && mq.matches);
      document.documentElement.classList.toggle("dark", dark);
    };
    apply();
    localStorage.setItem("mygist_theme", theme);
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);
  const { toast } = useToast();


  const [disabledSections, setDisabledSections] = useState([]);
  const [packs, setPacks] = useState([]);
  const [exportFilename, setExportFilename] = useState("");
  const [routingEnabled, setRoutingEnabled] = useState(false);
  const [healthDigestEmail, setHealthDigestEmail] = useState(false);
  const [proposalCounts, setProposalCounts] = useState({
    entity: 0,
    note: 0,
    quarantined: 0,
    total: 0,
  });
  const pendingCount = proposalCounts.total;
  const quarantinedCount = proposalCounts.quarantined;
  const [egress, setEgress] = useState(null);
  const [sectionCounts, setSectionCounts] = useState({});
  const [assistantCount, setAssistantCount] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewContext, setPreviewContext] = useState({ section: null, title: null });
  const openAssistantPreview = useCallback((section = null, title = null) => {
    closeGuides();
    setPreviewContext({ section, title });
    setPreviewOpen(true);
  }, []);
  const [recentDestinations, setRecentDestinations] = useState([]);
  const legacyWorkbench = isLegacyWorkbench();
  const defaultHomeSection = legacyWorkbench ? "profile" : "overview";
  // The editor tour waiting to run: "first" once after onboarding, "force"
  // from Show me around, which replays it.
  const [tourPending, setTourPending] = useState(null);
  // Whether the Getting started card is on screen; it carries the email nudge.
  const [cardShown, setCardShown] = useState(false);
  // Where you are lives in the URL, in two segments -- `#/preferences/code-style`
  // -- so a refresh keeps your place down to the subsection.
  const [{ section: activeSection, band: activeBand }, setPlace] = useState(() =>
    parseRoute(readRoute() || defaultHomeSection)
  );
  // Opened at /app/ with no route: the one case where the app picks where to
  // land. In legacy mode with proposals waiting that is Review; in Workbench v2
  // Overview is the answer-first home screen.
  const coldOpenRef = useRef(!readRoute());
  const [historyFor, setHistoryFor] = useState(null);
  // Bumped by the banner's Add email, which opens the form itself. Cleared on
  // leaving Settings, so a later visit shows the account as it is.
  const [addEmailRequest, setAddEmailRequest] = useState(0);
  useEffect(() => {
    if (activeSection !== "settings") setAddEmailRequest(0);
  }, [activeSection]);

  // A band we owe a scroll to, and have not delivered yet.
  //
  // Seeded from the URL so a cold deep link scrolls too: the rail can render
  // from the manifest immediately, but the anchor does not exist until
  // SectionRenderer has mounted, so the scroll has to wait for it rather than
  // firing once and missing.
  const pendingBandRef = useRef(parseRoute(readRoute()).band);
  // Until when scroll-spy's URL writes are ignored. A smooth scroll crosses the
  // bands in between, and each one gets reported -- so without this the address
  // bar and the marker chase the scroll backwards past every band on the way,
  // and the click's own destination is overwritten before it arrives.
  const spyQuietUntilRef = useRef(0);
  // The sections this page has fetched, keyed by section. Each one is fetched
  // the first time it is needed (opened, searched, reviewed) and kept here,
  // in memory only: never in localStorage, and the API answers no-store, so a
  // persona does not outlive the session that loaded it. Signing out empties it.
  const [packData, setPackData] = useState({});
  const packDataRef = useRef(packData);
  packDataRef.current = packData;
  // Sections on their way, so two asks for one section make one request; and
  // a counter that sign-out moves on, so an answer to the last session's
  // request cannot land in the next one.
  const inflightRef = useRef(new Set());
  const generationRef = useRef(0);
  const [sectionErrors, setSectionErrors] = useState({});

  // Confirmation dialog state
  const [confirmDialog, setConfirmDialog] = useState({
    isOpen: false,
    title: "",
    description: "",
    action: null,
  });

  const showConfirmation = (title, description, action) => {
    setConfirmDialog({
      isOpen: true,
      title,
      description,
      action,
    });
  };

  const handleConfirm = () => {
    if (confirmDialog.action) {
      confirmDialog.action();
    }
    setConfirmDialog({ ...confirmDialog, isOpen: false });
  };

  const handleCancel = () => {
    setConfirmDialog({ ...confirmDialog, isOpen: false });
  };

  // Whether any credential exists -- a stored token, or a Better Auth session.
  // Seeded from the token synchronously so the first render is right when one
  // is present, then corrected once the session check resolves.
  const [hasCredential, setHasCredential] = useState(() => !!getAuthToken());

  // Landed here from a password-reset email. Better Auth checks the token and
  // then redirects to the callback we gave it, appending `token`; `reset=1` is
  // ours, and is required because `token` alone is far too generic a parameter
  // name to treat as a claim about what this page is.
  const [resetToken, setResetToken] = useState(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    return params.get("reset") === "1" ? params.get("token") : null;
  });

  // Landed here from a verification email. Better Auth has already confirmed
  // the address by this point -- without a word to the person who clicked,
  // unless we say one.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("verified") !== "1") return;

    toast({ title: "Email verified", variant: "success" });
    window.history.replaceState({}, "", window.location.pathname);
  }, [toast]);

  useEffect(() => {
    if (getAuthToken()) return;
    let cancelled = false;
    hasSession().then((present) => {
      if (!cancelled) setHasCredential(present);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    loadPersona();
    loadSettings();
  }, []);

  const dynamicPacks = packs.filter((p) => p.enabled);
  const activePack = dynamicPacks.find((p) => p.key === activeSection);
  // The bands of whichever section is open. Manifest-derived, so this is
  // complete before any content mounts -- which is what lets a cold deep link
  // render a correctly marked rail immediately.
  const activeBands = activePack ? outline(activePack) : [];

  // The editor tour: once after onboarding's Complete, and from Show me
  // around, always. It waits a beat so the section has laid out the fields and
  // History button it points at; startTour drops any step still missing.
  //
  // Not while the persona reloads: the app shows only a spinner then, and a
  // tour started over it found nothing to point at and was lost.
  useEffect(() => {
    // The section's data too: until it lands there is only a spinner to point at.
    if (!tourPending || !activePack || isLoading || !(activePack.key in packData)) return undefined;
    const timer = setTimeout(() => {
      startTour("guide:editor", TOURS.editor, { force: tourPending === "force" });
      setTourPending(null);
    }, 400);
    return () => clearTimeout(timer);
  }, [tourPending, activePack, isLoading, packData]);

  // A guide belongs to the screen it points at. Moving to another section
  // takes it down, so a tour or a hint's dot cannot float over the next one.
  useEffect(() => closeGuides, [activeSection]);

  /**
   * Go somewhere. A deliberate move, so it PUSHES: back walks the places you
   * chose. Scroll-spy replaces instead -- see the effect below.
   */
  const navigate = useCallback((section, band) => {
    coldOpenRef.current = false;
    setPlace({ section, band: band ?? null });
    goToRoute(band ? `${section}/${band}` : section);
    // A section click means "start at the top", which is where a section change
    // already puts you -- only a band click owes a scroll.
    pendingBandRef.current = band ?? null;

    if (!isOnboardingRoute(section) && !isAuthRoute(section)) {
      const labelMap = {
        overview: { title: "Overview", subtitle: "Persona health and recent changes" },
        review: {
          title: band === "quarantined" ? "Quarantine" : band === "stale" ? "Stale entries" : "Review",
          subtitle: "Pending proposals and Quarantine queue",
        },
        history: { title: "Time Machine", subtitle: "Snapshots and recent imports" },
        mcp: {
          title:
            band === "portability"
              ? "Skills & Cards"
              : band === "trust"
                ? "Trust & Privacy"
                : "Assistants",
          subtitle: "MCP Control Room",
        },
        settings: { title: "Settings", subtitle: "Account, sections, and server" },
      };
      const foundPack = packs.find((p) => p.key === section);
      const meta = labelMap[section] || {
        title: foundPack?.title || section,
        subtitle: "Persona section",
      };
      setRecentDestinations((prev) => {
        const entry = { section, band: band ?? null, ...meta };
        const filtered = prev.filter(
          (item) => !(item.section === entry.section && item.band === entry.band),
        );
        return [entry, ...filtered].slice(0, 5);
      });
    }
  }, [packs]);

  // Search, from the header button or ⌘K / Ctrl+K anywhere in the shell. A
  // modifier chord, so unlike a bare letter it cannot fire mid-sentence.
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // An entry to open once its section is on screen (search, the Stale tab).
  // No band is owed a scroll: the list scrolls to the row itself.
  const [focusEntryId, setFocusEntryId] = useState(null);
  const focusEntry = useMemo(
    () => (focusEntryId ? { id: focusEntryId, done: () => setFocusEntryId(null) } : null),
    [focusEntryId],
  );
  const openEntry = useCallback((section, entityId) => {
    setFocusEntryId(entityId);
    navigate(section, null);
  }, [navigate]);
  const openResult = (r) => (r.entityId ? openEntry(r.section, r.entityId) : navigate(r.section, r.band));

  const handleOverviewDataLoaded = useCallback(({ sectionCounts: nextSections, assistantCount: nextAssistants, egress: nextEgress }) => {
    if (nextSections) setSectionCounts(nextSections);
    if (typeof nextAssistants === "number") setAssistantCount(nextAssistants);
    if (nextEgress) setEgress(nextEgress);
  }, []);

  // Landed here from a federated sign-up. The provider redirect has no
  // onSuccess to carry `isNew` in, so WelcomeAuth asks to come back with this
  // marker instead -- and it is a QUERY parameter rather than the
  // `#/onboarding/welcome` route it stands for because Better Auth refuses any
  // callback URL containing a `#`. Same shape as `?verified=1` above: read it,
  // act, strip it, so a reload does not send someone back through onboarding.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("onboarding") !== "1") return;

    navigate("onboarding", DEFAULT_ONBOARDING_STEP);
    window.history.replaceState({}, "", window.location.pathname);
  }, [navigate]);

  // Nothing re-picks a valid destination for us, so this does. Turn off the
  // section you are looking at and `activeSection` would name a page that no
  // longer exists, which renders as empty with no way back. An unknown BAND is
  // corrected the same way, one level up: to the bare section.
  //
  // Both corrections replace rather than push -- they are not moves anyone made.
  // Must sit above the loading/error early returns; hooks cannot be conditional.
  const enabledKeys = dynamicPacks.map((p) => p.key).join(",");
  const bandKeys = activeBands.map((b) => b.id).join(",");
  useEffect(() => {
    if (!enabledKeys) return;
    // Onboarding is a route family of its own, not a section, so it is not in
    // `valid` and would be rewritten to profile the moment settings resolved.
    // Its own step correction lives in the branch that renders it.
    if (isOnboardingRoute(activeSection)) return;
    // Settings' second segment is a tab, not a band.
    if (activeSection === "settings") {
      if (!legacyWorkbench) {
        const redirect = resolveLegacySettingsRedirect(activeBand);
        if (redirect) {
          setPlace(redirect);
          goToRoute(`${redirect.section}/${redirect.band}`, { replace: true });
          return;
        }
      }
      const tab = resolveTab(activeBand);
      if (tab !== activeBand) {
        setPlace({ section: "settings", band: tab });
        goToRoute(`settings/${tab}`, { replace: true });
      }
      return;
    }
    if (activeSection === "mcp") {
      const tab = resolveMcpTab(activeBand);
      if (tab !== activeBand) {
        setPlace({ section: "mcp", band: tab });
        goToRoute(`mcp/${tab}`, { replace: true });
      }
      return;
    }
    if (activeSection === "review") {
      if (activeBand) {
        const tab = resolveReviewTab(activeBand);
        if (!tab) {
          setPlace({ section: "review", band: null });
          goToRoute("review", { replace: true });
        } else if (tab !== activeBand) {
          setPlace({ section: "review", band: tab });
          goToRoute(`review/${tab}`, { replace: true });
        }
      }
      return;
    }
    if (activeSection === "overview") {
      if (activeBand) {
        setPlace({ section: "overview", band: null });
        goToRoute("overview", { replace: true });
      }
      return;
    }
    if (activeSection === "history") {
      const enabledSet = new Set(enabledKeys.split(",").filter(Boolean));
      if (activeBand && !enabledSet.has(activeBand)) {
        setPlace({ section: "history", band: null });
        goToRoute("history", { replace: true });
      }
      return;
    }
    const valid = new Set([...enabledKeys.split(","), "overview", "review", "history", "mcp"]);
    if (!valid.has(activeSection)) {
      setPlace({ section: defaultHomeSection, band: null });
      goToRoute(defaultHomeSection, { replace: true });
      return;
    }
    if (activeBand && !bandKeys.split(",").includes(activeBand)) {
      setPlace({ section: activeSection, band: null });
      goToRoute(activeSection, { replace: true });
    }
  }, [enabledKeys, activeSection, activeBand, bandKeys, legacyWorkbench, defaultHomeSection]);

  useEffect(() => {
    setHistoryFor(null);
  }, [activeSection]);

  // Clear any open history modal when the route changes (above).
  // The welcome screen owns the URL while it is up -- it writes #/signin,
  // #/signup or #/forgot. Without this guard the tab sync ran anyway and
  // stamped #/profile over it, so someone looking at a sign-in form had an
  // address bar naming a page they could not reach.
  //
  // Above the early returns because hooks cannot be conditional; the condition
  // is therefore inside it.
  const showingAuth = error && !hasCredential;

  // Which of the two no-credential screens is up: the marketing page, or the
  // sign-in form. WelcomeAuth listens for hash changes once it is mounted, but
  // the landing page has to be able to hand over to it, so App needs to see
  // the route too. Note goToRoute uses pushState, which fires neither
  // hashchange nor popstate -- hence setRoute at the call site rather than
  // relying on the listener alone.
  const [route, setRoute] = useState(() => readRoute());
  useEffect(() => {
    const sync = () => setRoute(readRoute());
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  // Which band the reader is actually looking at. The rail shows it, and the
  // address bar follows it.
  const spiedBand = useScrollSpy(activeBands.map((b) => b.id));

  // Deliver the scroll a click (or a deep link) asked for.
  //
  // Runs on every render that could have produced the anchor, rather than once:
  // clicking a band in a different section changes what is mounted, and the
  // element does not exist on the render that handled the click. If it is still
  // missing the request stays pending and the next render tries again.
  useEffect(() => {
    const band = pendingBandRef.current;
    if (!band) return;
    const target = document.querySelector(`[data-band="${band}"]`);
    if (!target) return;
    pendingBandRef.current = null;
    // `scroll-mt-[60px]` on the anchor is what keeps the heading clear of the
    // sticky header; `block: "start"` is what makes that margin apply.
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    // Long enough to cover --duration-scroll, after which whatever is under the
    // header genuinely is where the reader ended up.
    spyQuietUntilRef.current = Date.now() + 500;
  }, [activeSection, activeBand, packData, isLoading]);

  useEffect(() => {
    // Nothing is decided yet while the first load is in flight, and writing a
    // route here would put #/profile in the address bar for the moment before
    // the welcome screen replaces it with #/signin.
    if (isLoading || showingAuth) return;
    if (!spiedBand || spiedBand === activeBand) return;
    // The spy lags a section change by a render: leaving Profile for
    // onboarding, it still reports Profile's last band, and writing it would
    // make #/onboarding/personal-information -- which the step correction
    // then sends to the first step, wherever the reader was headed.
    if (!activeBands.some((b) => b.id === spiedBand)) return;
    // A scroll we started is still in flight: the bands it is crossing are not
    // places the reader chose to be.
    if (pendingBandRef.current || Date.now() < spyQuietUntilRef.current) return;
    // replaceState: a position you scrolled to is not a place you navigated to,
    // so it must stay invisible to the back button. Rail clicks push; this does
    // not. Guarded on a CHANGE of band, not on every observer callback.
    setPlace({ section: activeSection, band: spiedBand });
    goToRoute(`${activeSection}/${spiedBand}`, { replace: true });
  }, [spiedBand, activeBand, activeSection, activeBands, showingAuth, isLoading]);

  // The address bar can also change under us -- the back button, or a hand-typed
  // hash. goToRoute pushes without firing either event, hence the sync at the
  // call site too.
  useEffect(() => {
    const sync = () => {
      if (isAuthRoute(readRoute())) return;
      setPlace(parseRoute(readRoute() || defaultHomeSection));
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [defaultHomeSection]);

  // The dot on the Review tab. Counted rather than listed: listing marks rows
  // seen, which is what protects them from eviction, and this polls from every
  // tab -- so sitting on Profile would quietly strip that protection off
  // observations you have never opened.
  const refreshPendingCount = useCallback(async () => {
    try {
      const data = await api("/proposals/count");
      const next = {
        entity: data?.entity ?? 0,
        note: data?.note ?? 0,
        quarantined: data?.quarantined ?? 0,
        total: data?.total ?? 0,
      };
      setProposalCounts(next);
      // Decided once, on the first count: in legacy mode redirect to Review when
      // proposals wait; in Workbench v2 stay on the Answer-First Overview.
      if (coldOpenRef.current) {
        coldOpenRef.current = false;
        if (legacyWorkbench && next.total > 0) {
          setPlace({ section: "review", band: null });
          goToRoute("review", { replace: true });
        }
      }
    } catch (_) {
      // Non-fatal: a missing dot is better than a broken page.
    }
  }, [legacyWorkbench]);

  useEffect(() => {
    if (!isConnected) return;
    getInstanceEgress()
      .then((res) => {
        if (res && typeof res === "object") setEgress(res);
      })
      .catch(() => {});
  }, [isConnected]);

  useEffect(() => {
    if (!isConnected) return;
    refreshPendingCount();
    const tick = () => {
      // The panel refreshes itself while it is open, and a hidden tab has
      // nobody to tell.
      if (document.visibilityState === "visible" && activeSection !== "review") {
        refreshPendingCount();
      }
    };
    const timer = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [isConnected, activeSection, refreshPendingCount]);

  // Approving or promoting writes server-side, so the section it landed in is
  // stale in this page until we go and get it. We know which one changed, so
  // refetch exactly that -- no polling, and no window where the "View in ..."
  // link shows the old data.
  const refreshSection = useCallback(async (key) => {
    forgetProvenance(key);
    try {
      const response = await api(`/files/${key}`);
      setPackData((prev) => ({ ...prev, [key]: response.data ?? {} }));
    } catch (_) {
      // Non-fatal: the toast already said the change went through, and the
      // next load will pick it up.
    }
  }, []);

  // Fetch whichever of `keys` this page does not have yet. Stable, so the
  // panels that need a section can ask for it from an effect.
  const loadSections = useCallback(async (keys) => {
    const wanted = keys.filter((k) => !(k in packDataRef.current) && !inflightRef.current.has(k));
    if (!wanted.length) return;
    const generation = generationRef.current;
    wanted.forEach((k) => inflightRef.current.add(k));
    try {
      const fetched = await Promise.all(wanted.map((k) => api(`/files/${k}`)));
      if (generation !== generationRef.current) return;
      setPackData((prev) => {
        const next = { ...prev };
        wanted.forEach((k, i) => {
          if (!(k in next)) next[k] = fetched[i].data ?? {};
        });
        return next;
      });
      setSectionErrors((prev) => {
        const next = { ...prev };
        wanted.forEach((k) => delete next[k]);
        return next;
      });
    } catch (err) {
      if (generation !== generationRef.current) return;
      setSectionErrors((prev) => ({ ...prev, ...Object.fromEntries(wanted.map((k) => [k, err.message])) }));
    } finally {
      wanted.forEach((k) => inflightRef.current.delete(k));
    }
  }, []);

  // Start (or restart) the session's view of the persona: forget every section
  // held, then fetch Profile alone. Profile is what the header and the Getting
  // started card read, and its answer is what says whether the server is there
  // and who we are; every other section waits until it is opened.
  const loadPersona = async () => {
    generationRef.current += 1;
    const generation = generationRef.current;
    inflightRef.current = new Set();
    // What else the page holds about this account goes with it.
    forgetOnboarding();
    forgetProvenance();
    setPackData({});
    setSectionErrors({});
    setIsLoading(true);
    setError(null);
    try {
      const response = await api("/files/profile");
      if (generation !== generationRef.current) return;
      // Merged, not replaced: the cache was emptied above, so anything else in
      // it now was fetched for this session.
      setPackData((prev) => ({ ...prev, profile: response.data ?? {} }));
      setIsConnected(true);
    } catch (err) {
      if (generation !== generationRef.current) return;
      setError(err.message);
      setIsConnected(false);
    } finally {
      if (generation === generationRef.current) setIsLoading(false);
    }
  };

  // The section on screen, fetched the first time it is opened.
  const activeKey = activePack?.key;
  useEffect(() => {
    if (activeKey && isConnected && !isLoading) loadSections([activeKey]);
  }, [activeKey, isConnected, isLoading, loadSections]);

  const loadSettings = async () => {
    const request = api("/settings");
    // Onboarding progress rides on this response, which is large; the card and
    // panels that show it read it from here instead of fetching it again.
    primeOnboarding(request.then((s) => s?.onboarding));
    try {
      const s = await request;
      setDisabledSections(s.disabled_sections || []);
      setPacks(s.packs || []);
      setExportFilename(s.export_filename || s.default_export_filename || "");
      setRoutingEnabled(!!s.routing_enabled);
      setHealthDigestEmail(!!s.health_digest_email);
    } catch (_) {
      // non-fatal: default to all sections enabled
    }
  };

  // `closing`: the page is being hidden or shut, so ask for a request that
  // outlives it. Browsers cap keepalive bodies at 64KB and reject bigger ones
  // outright, so a large section goes as a normal request and the beforeunload
  // prompt below is what protects it.
  const saveFile = async (fileType, data, { closing = false } = {}) => {
    setIsSaving(true);
    try {
      const body = JSON.stringify({ data });
      await api(`/files/${fileType}`, {
        method: "PUT",
        body,
        keepalive: closing && body.length < 60000,
      });
      // The write moved this section's dates, so its held provenance is old.
      forgetProvenance(fileType);
      setLastSaved(new Date());
      setHasUnsavedChanges(false);
      // No success toast. This fires on every debounced flush, so editing three
      // fields in a row stacked three toasts for something the reader never
      // doubted -- and toasts are for things that happened away from their
      // attention. The card that changed shows a tick instead (`savedAt` below),
      // and the header chip carries the state for the whole page. A FAILURE
      // still toasts: that genuinely needs interrupting.
    } catch (err) {
      toast({
        title: "Failed to save",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const autosave = useKeyedDebounce(saveFile, 1500);

  // Leaving the page must not lose the last 1.5s of typing. Hiding it (tab
  // switch, app switch, the first step of closing on mobile) sends whatever is
  // waiting; closing with anything still unsent or unsaved asks first.
  const unsavedRef = useRef(false);
  unsavedRef.current = hasUnsavedChanges || isSaving;
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") autosave.flush({ closing: true });
    };
    const onBeforeUnload = (e) => {
      if (!autosave.hasPending() && !unsavedRef.current) return;
      autosave.flush({ closing: true });
      e.preventDefault();
      e.returnValue = "";
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [autosave]);

  const handlePackChange = (key) => (newData) => {
    setPackData((prev) => ({ ...prev, [key]: newData }));
    if (isAutosaveEnabled) autosave.schedule(key, newData);
    // With autosave on, the flush is already on its way and the chip would
    // flicker "Unsaved" for 1.5s per keystroke with a Save now button coming and
    // going inside it.
    else setHasUnsavedChanges(true);
  };

  const saveAll = async () => {
    setIsSaving(true);
    try {
      await api("/all", {
        method: "PUT",
        body: JSON.stringify(packData),
      });
      forgetProvenance();
      setLastSaved(new Date());
      setHasUnsavedChanges(false);
      // This one keeps its toast: it answers a button the user just pressed,
      // which is the opposite case from a background flush.
      toast({ title: "All files saved", variant: "success" });
    } catch (err) {
      toast({
        title: "Failed to save",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const togglePack = async (key, wantEnabled) => {
    const previous = packs;
    const prevDisabledSections = disabledSections;
    const next = packs.map((p) => (p.key === key ? { ...p, enabled: wantEnabled } : p));
    const disabled = next.filter((p) => !p.core && p.default_enabled && !p.enabled).map((p) => p.key);
    const optins = next.filter((p) => !p.default_enabled && p.enabled).map((p) => p.key);
    setPacks(next); // optimistic
    setDisabledSections(disabled); // optimistic (for tab visibility)
    try {
      await api("/settings", {
        method: "PUT",
        body: JSON.stringify({ disabled_sections: disabled, enabled_sections: optins }),
      });
      // A section turned on is fetched when it is opened, like any other.
      if (!wantEnabled) {
        setPackData((prev) => {
          const rest = { ...prev };
          delete rest[key];
          return rest;
        });
      }
    } catch (err) {
      setPacks(previous); // rollback
      setDisabledSections(prevDisabledSections); // rollback
      toast({
        title: "Failed to update section settings",
        description: err.message,
        variant: "destructive",
      });
    }
  };

  // A reset link outranks everything else on screen, including the loading
  // state: whoever followed it cannot sign in, so waiting for data that needs a
  // credential would leave them watching a spinner instead of the one form that
  // helps them.
  if (resetToken) {
    return (
      <ResetPassword
        token={resetToken}
        onDone={() => {
          // Strip the token from the address bar before anything else. It is
          // single-use and already spent, but a live-looking credential left in
          // history and in the next referrer is worth removing.
          window.history.replaceState({}, "", window.location.pathname);
          setResetToken(null);
        }}
      />
    );
  }

  // Turning auto-save ON flushes immediately: the changes made while it was off
  // are exactly the ones nobody has saved. Turning it off must NOT save, or the
  // switch becomes an unlabelled save button.
  const handleAutosaveChange = (next) => {
    setIsAutosaveEnabled(next);
    if (next) saveAll();
  };

  if (isLoading) {
    return (
      <div className="min-h-dvh flex items-center justify-center">
        <div className="text-center space-y-4">
          <CircleNotchIcon size={32} weight="regular" className="mx-auto animate-spin text-primary" aria-hidden="true" />
          <p className="text-muted-foreground">Loading your persona…</p>
        </div>
      </div>
    );
  }

  // First run: no credential at all. Welcome instead of an error.
  //
  // `hasCredential` rather than getAuthToken() alone: a Better Auth session is
  // an HttpOnly cookie, so a signed-in account has no token here and would
  // otherwise be shown the sign-in screen the moment any request failed --
  // told to sign in while already signed in.
  if (showingAuth) {
    // No SettingsDialog here any more. The only thing that opened it on this
    // screen was "Use an access token instead", and with that gone it had no
    // trigger -- a dialog nobody could reach. The Server toggle inside
    // WelcomeAuth covers choosing an instance.
    return (
      <WelcomeAuth
        onSuccess={({ isNew } = {}) => {
          resetSeen();
          forgetFeedbackDraft();
          // A brand-new account lands on Welcome, not on an empty Profile:
          // that is the moment intent is highest, and Welcome is where the
          // offer to hand the work to a client is made.
          if (isNew) navigate("onboarding", DEFAULT_ONBOARDING_STEP);
          loadPersona();
          loadSettings();
        }}
      />
    );
  }

  if (error) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-4">
        <Card className="max-w-md w-full">
          <CardHeader>
            <CardTitle className="text-destructive">
              Couldn&apos;t reach MyGist
            </CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button onClick={loadPersona} className="w-full">
              <ArrowsClockwiseIcon size={16} weight="regular" className="mr-1" aria-hidden="true" />
              Try again
            </Button>
            <Button
              onClick={() => setShowServerPanel((v) => !v)}
              variant="outline"
              className="w-full"
              aria-expanded={showServerPanel}
            >
              <GearIcon size={16} weight="regular" className="mr-1" aria-hidden="true" />
              Change server
            </Button>
            {showServerPanel && (
              <ServerPanel
                isSignedIn={false}
                onConnectionChange={() => {
                  loadPersona();
                  loadSettings();
                }}
                onClose={() => setShowServerPanel(false)}
              />
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  // The third render branch. A credential exists and the route names the
  // onboarding family, so the flow replaces the shell entirely -- no header,
  // no rail. `routes.js` promises the families never appear at once, and this
  // is where that promise is kept rather than quietly broken.
  const addEmail = () => {
    setAddEmailRequest((n) => n + 1);
    openSettings("account");
  };

  if (isOnboardingRoute(activeSection)) {
    const step = normaliseStep(activeBand);
    // A step nobody navigated to must not become a history entry, which is why
    // this replaces. Same correction the shell already makes for an unknown
    // band, one level up.
    if (step !== activeBand) goToRoute(`onboarding/${step}`, { replace: true });
    return (
      <>
        <OnboardingFlow
          step={step}
          onNavigate={(next) => navigate("onboarding", next)}
          // Review when handover's suggestions have arrived; Profile otherwise,
          // with the editor tour after Complete.
          onLeave={({ to, tour } = {}) => {
            if (tour) setTourPending("first");
            // The flow wrote through its own saves, and only hands back once
            // they have landed; without this the editor showed, and would then
            // save back, the persona as it was before onboarding.
            loadPersona();
            navigate(to || "profile", null);
          }}
        />
        <FeedbackIsland onAddEmail={addEmail} />
      </>
    );
  }

  // Review's toasts link to whatever section just changed, so navigation has
  // to be steerable from outside the rail.
  const sectionTitles = Object.fromEntries(packs.map((p) => [p.key, p.title]));

  // The header's one chip, from the two booleans that used to feed three prose
  // states plus a separate button.
  //
  // It used to read `isAutosaveEnabled ? "saved" : "unsaved"`, which meant that
  // with autosave off the chip said "Unsaved" forever -- including immediately
  // after a successful Save now, and before the reader had changed anything at
  // all. What is actually unsaved is tracked instead, so the chip reports a fact
  // rather than a preference.
  const saveState = isSaving ? "saving" : hasUnsavedChanges ? "unsaved" : "saved";

  const shellProps = {
    packs: dynamicPacks,
    activeSection,
    activeBand,
    pendingCount,
    quarantinedCount,
    assistantCount,
    sectionCounts,
    onNavigate: navigate,
  };

  const handlePaletteAction = async (actionId) => {
    if (actionId === "run_curator") {
      try {
        const res = await runCurator();
        const filed = Number(res?.filed_count ?? res?.filed ?? 0);
        toast({
          title: filed > 0 ? `Curator filed ${filed} ${filed === 1 ? "item" : "items"}` : "Curator scan complete — all clean",
          variant: "success",
        });
        refreshPendingCount();
      } catch (err) {
        toast({
          title: "Curator scan failed",
          description: err?.message,
          variant: "destructive",
        });
      }
      return;
    }
    if (actionId === "copy_prime") {
      try {
        const res = await exportPrime(600);
        const text = res?.text || res?.markdown || res?.content || "";
        if (text && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        }
        toast({ title: "Prime card copied (600t)", variant: "success" });
      } catch (err) {
        toast({
          title: "Could not copy Prime card",
          description: err?.message,
          variant: "destructive",
        });
      }
      return;
    }
    if (actionId === "preview_assistant") {
      openAssistantPreview(activePack?.key ?? null, activePack?.title ?? null);
      return;
    }
    if (actionId === "import_memory") {
      navigate("mcp", "portability");
      return;
    }
    if (actionId === "open_quarantine") {
      navigate("review", "quarantined");
      return;
    }
    if (actionId === "open_history") {
      navigate("history", null);
      return;
    }
    if (actionId === "connect_assistant") {
      navigate("mcp", "assistants");
    }
  };

  const handleSignOut = async () => {
    // What has been seen, and a feedback draft, are per account; the next one
    // in this tab gets its own.
    resetSeen();
    forgetFeedbackDraft();
    // The session cookie is HttpOnly, so only the service can revoke it.
    await signOut();
    // Signed out now, so the 401 the reload is about to get means "sign in",
    // not "the server is unreachable". hasCredential is otherwise only set on
    // mount, which left everyone who signed out on Couldn't reach MyGist.
    setHasCredential(false);
    clearConfig();
    loadPersona();
    loadSettings();
  };

  return (
    <div className="min-h-dvh bg-background">
      {/* A button, not an <a href="#main">: the router owns the hash, and a
          fragment link would be read as a route and bounced to Profile. */}
      <button
        type="button"
        onClick={() => document.getElementById("main-content")?.focus()}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:shadow-md focus:ring-2 focus:ring-ring"
      >
        Skip to content
      </button>
      <Header
        // Only where there is something to save, or while a save is still
        // outstanding from one.
        saveState={activePack || saveState !== "saved" ? saveState : null}
        isConnected={isConnected}
        theme={theme}
        onSetTheme={setTheme}
        onSignOut={handleSignOut}
        accountName={packData.profile?.preferred_name || packData.profile?.name}
        onOpenSettings={() => openSettings()}
        onSaveNow={saveAll}
        onSearch={() => setSearchOpen(true)}
        onNavigateHome={() => navigate(defaultHomeSection, null)}
        onOpenTrust={() => navigate("mcp", "trust")}
        onPreviewAssistant={() => openAssistantPreview(activePack?.key ?? null, activePack?.title ?? null)}
        egress={egress}
        onShowMeAround={() => {
          // The tour points at a section's fields and History, so it runs on
          // a section; from Review or Settings it opens Profile first.
          if (!activePack) navigate("profile", null);
          setTourPending("force");
        }}
      />
      <SearchDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
        packs={dynamicPacks}
        packData={packData}
        recentDestinations={recentDestinations}
        quarantinedCount={quarantinedCount}
        onOpen={openResult}
        onAction={handlePaletteAction}
      />

      {/* pb-28 on mobile clears the 56px 4-tab bar + feedback island cleanly. */}
      <div className="mx-auto max-w-6xl px-4 pb-28 pt-6 md:pb-24 md:pt-8">
        {/* Above the navigation rather than in a corner: an account that cannot
            be recovered is worth one line of the page until it can be. */}
        {/* Not on Profile while the Getting started card shows: the card
            carries the same nudge, and two banners pushed the persona below
            the first screen on a phone. */}
        {!(activeSection === "profile" && cardShown) && (
          <div className="mb-4 empty:mb-0">
            <AddEmailBanner onAddEmail={addEmail} />
          </div>
        )}

        {legacyWorkbench && <SectionMenu {...shellProps} />}

        <div className="flex flex-col gap-6 md:flex-row">
          <Rail {...shellProps} />

          {/* A plain conditional, not TabsContent. Radix Tabs mounted every
              section's content and hid all but one, so ten SectionRenderers
              were live at once; only the section being read is now built. */}
          <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 focus:outline-none">
            {activeSection === "overview" && (
              <OverviewPage
                packs={dynamicPacks}
                packData={packData}
                proposalCounts={proposalCounts}
                egress={egress}
                onNavigate={navigate}
                onRefreshCounts={refreshPendingCount}
                onDataLoaded={handleOverviewDataLoaded}
                onPreviewAssistant={() => openAssistantPreview(null, null)}
                routingEnabled={routingEnabled}
                onImported={refreshPendingCount}
              />
            )}

            {activeSection === "history" && (
              <TimeMachineView
                packs={dynamicPacks}
                initialSection={activeBand}
                onRestored={refreshSection}
              />
            )}

            {activeSection === "mcp" && (
              <McpWorkspaceView
                tab={activeBand}
                onTabChange={(nextTab) => navigate("mcp", nextTab)}
                exportFilename={exportFilename}
                onExportFilenameSaved={setExportFilename}
                routingEnabled={routingEnabled}
                healthDigestEmail={healthDigestEmail}
                egress={egress}
                onImported={refreshPendingCount}
                onOpenReview={() => navigate("review", null)}
                onConnect={() => navigate("onboarding", "assistant")}
                onPreviewAssistant={() => openAssistantPreview(null, null)}
                onAssistantsCountChange={setAssistantCount}
              />
            )}

            {/* Profile only. It is the screen someone lands on, and a card that
                followed them to every section would be an interruption rather
                than a starting point. */}
            {activeSection === "profile" && (
              <GettingStartedCard
                profile={packData.profile}
                disabledSections={disabledSections}
                onStart={(step) => navigate("onboarding", step)}
                onReview={() => navigate("review", null)}
                onAddEmail={addEmail}
                onOpenSettings={openSettings}
                onShownChange={setCardShown}
              />
            )}

            {/* Not rendered until its data is here: a section with nothing in
                it would show empty fields, and autosave would write whatever
                was typed into them over the real section. */}
            {activePack && !(activePack.key in packData) && (
              <SectionLoading
                error={sectionErrors[activePack.key]}
                onRetry={() => loadSections([activePack.key])}
              />
            )}

            {activePack && activePack.key in packData && (
              <FocusEntryContext.Provider value={focusEntry}>
              <SectionRenderer
                key={activePack.key}
                pack={activePack}
                data={packData[activePack.key]}
                onChange={handlePackChange(activePack.key)}
                onShowConfirmation={showConfirmation}
                // Every successful write moves this, so the card the reader was
                // editing ticks once -- autosave flush or an explicit Save now.
                savedAt={lastSaved}
                onRestored={refreshSection}
                headerActions={
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openAssistantPreview(activePack.key, activePack.title)}
                    >
                      <EyeIcon size={14} weight="regular" aria-hidden="true" />
                      Preview as Assistant
                    </Button>
                    <Button variant="secondary" size="sm" data-guide="history" onClick={() => setHistoryFor(activePack.key)}>
                      <ClockCounterClockwiseIcon size={14} weight="regular" aria-hidden="true" />
                      History
                    </Button>
                  </>
                }
              />
              </FocusEntryContext.Provider>
            )}

            {activeSection === "settings" && (
              <SettingsPage
                tab={activeBand}
                onTabChange={(tab) => navigate("settings", tab)}
                isAutosaveEnabled={isAutosaveEnabled}
                onAutosaveChange={handleAutosaveChange}
                healthDigestEmail={healthDigestEmail}
                onHealthDigestEmailChange={setHealthDigestEmail}
                disabledSections={disabledSections}
                packs={packs}
                onTogglePack={togglePack}
                addEmailRequest={addEmailRequest}
                onConnectionChange={() => {
                  loadPersona();
                  loadSettings();
                }}
              />
            )}

            {activeSection === "review" && (
              <ProposalsPanel
                initialTab={resolveReviewTab(activeBand)}
                onTabChange={(nextTab) =>
                  navigate("review", nextTab === "entity" ? null : nextTab)
                }
                onViewSection={(section, entityId) =>
                  entityId ? openEntry(section, entityId) : navigate(section, null)
                }
                onSectionChanged={refreshSection}
                onCounts={(total) =>
                  setProposalCounts((prev) => ({ ...prev, total }))
                }
                onCountsDetail={(detail) =>
                  setProposalCounts({
                    entity: detail?.entity ?? 0,
                    note: detail?.note ?? 0,
                    quarantined: detail?.quarantined ?? 0,
                    total: detail?.total ?? 0,
                  })
                }
                onOpenSettings={openSettings}
                onConnect={() => navigate("onboarding", "connect")}
                sectionTitles={sectionTitles}
                packs={packs}
                packData={packData}
                onNeedSections={loadSections}
              />
            )}

          </main>
        </div>
      </div>

      {!legacyWorkbench && <MobileTabBar {...shellProps} />}

      <AssistantPreviewDrawer
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        defaultSection={previewContext.section}
        sectionTitle={previewContext.title}
      />

      {/* History, scoped to the section it was opened from (MYGIST-42). */}
      <Dialog open={historyFor !== null} onOpenChange={(open) => !open && setHistoryFor(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Time Machine · {sectionTitles[historyFor] || historyFor}
            </DialogTitle>
            <DialogDescription>
              Recent snapshots of this section in Time Machine. Restoring one
              can itself be undone.
            </DialogDescription>
          </DialogHeader>
          {historyFor && (
            <HistoryPanel
              fixedSection={historyFor}
              sectionTitle={sectionTitles[historyFor]}
              pack={packs.find((p) => p.key === historyFor)}
              onRestored={refreshSection}
              onOpenTimeMachine={(sec) => {
                setHistoryFor(null);
                navigate("history", sec);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Confirmation Dialog */}
      <Dialog open={confirmDialog.isOpen} onOpenChange={handleCancel}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmDialog.title}</DialogTitle>
            <DialogDescription>{confirmDialog.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={handleCancel}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleConfirm}>
              {confirmDialog.title?.startsWith("Remove") ? "Remove" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Toaster />
      <FeedbackIsland onAddEmail={addEmail} />
    </div>
  );
}

// Where a section goes while it is fetched, and what stays if that failed.
function SectionLoading({ error, onRetry }) {
  if (error) {
    return (
      <div role="alert" className="space-y-3 py-16 text-center">
        <p className="text-sm text-muted-foreground">Couldn&apos;t load this section: {error}</p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          <ArrowsClockwiseIcon size={14} weight="regular" aria-hidden="true" />
          Try again
        </Button>
      </div>
    );
  }
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
      <CircleNotchIcon size={16} weight="regular" className="animate-spin" aria-hidden="true" />
      Loading…
    </div>
  );
}
