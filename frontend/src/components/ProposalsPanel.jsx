import { useState, useEffect, useCallback, useRef, Fragment } from "react";
import { KeyboardIcon, WarningIcon } from "@phosphor-icons/react";
import { EmptyState } from "@/components/ui/empty-state";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { FOCUS_RING } from "@/components/controls";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/components/ui/use-toast";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  listProposals, listQuarantinedProposals, listProposalBatches,
  approveProposalBatch, rejectProposalBatch,
  proposalCount, approveProposal, rejectProposal, promoteProposal, suggestDestinations,
  fillFields,
  listStale, keepEntry,
} from "@/lib/api";
import { formatDateLabel } from "@/renderers/isoDate";
import { HINTS, TOURS, celebrateFirst, showHint, startTour } from "@/lib/guide.js";
import { atStart, getWatchtower } from "@/lib/watchtower.js";
import InboxRow from "./InboxRow";
import { entryDrift, entityPlace, findEntitySpec, humanise, proposalSummary, renderValue, sectionsToCompare } from "./proposalSummary";
import { formatSourceLabel } from "@/lib/overviewMetrics.js";
import ObservationCard from "./ObservationCard";
import PromoteDialog, {
  defaultTarget, fillKey, missingRequired, promotedData, promotionTargets, startingValues,
} from "./PromoteDialog";
import CuratorPromoteDialog from "./CuratorPromoteDialog";

const clip = (text, max = 40) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

// "Added 4 to your persona" said nothing true about two of them when two were
// updates. One kind names its verb; a mix is counted by kind.
export function approvedMany(batch) {
  const counts = { add: 0, update: 0, remove: 0 };
  for (const row of batch) counts[row.action in counts ? row.action : "add"] += 1;
  const kinds = Object.entries(counts).filter(([, n]) => n);
  if (kinds.length === 1) {
    const [[action]] = kinds;
    const verb = { add: "Added", update: "Updated", remove: "Removed" }[action];
    const into = action === "remove" ? "from" : action === "update" ? "in" : "to";
    return `${verb} ${batch.length} ${into} your persona`;
  }
  const done = { add: "added", update: "updated", remove: "removed" };
  return `Approved ${batch.length}: ${kinds.map(([a, n]) => `${n} ${done[a]}`).join(", ")}`;
}

const KINDS = [
  { key: "entity", label: "Inbox" },
  { key: "note", label: "Observations" },
  // Not suggestions: entries of yours that have sat unchanged past their
  // section's window. Here so everything waiting on the reader is in one place,
  // but left off the rail's count, which is for what assistants sent.
  { key: "stale", label: "Stale" },
];

/**
 * Two review surfaces over one queue.
 *
 * The split is by how much thought an item needs, not by lifecycle stage.
 * Inbox items are a two-second approve or reject. Observations need a
 * decision about where something belongs. A queue that mixes fast and slow
 * items gets abandoned at the slow ones.
 */
// Agents propose while you have this open, and nothing else tells the page.
// This is the only surface in the app that changes without the user doing
// anything, so it is the only one that polls -- and only while it is mounted,
// which Radix already scopes to the tab being open.
const QUEUE_POLL_MS = 15000;

// How long the toast carrying an Approve, Reject or Delete's Undo stands. The
// decision is sent when that toast goes, not on a timer of its own: the toast
// pauses while the stack is hovered or focused, and nothing on the server
// takes a decision back, so Undo is only real while nothing is sent.
const UNDO_MS = 8000;

// Decisions go out one after another, across every toast in the stack: two
// writes landing on one section at once could lose one. Module scope, so a
// send that leaving Review sets off still waits its turn.
let sending = Promise.resolve();

// The row that has focus takes these. Only the row: a key typed into one of
// its inputs is text, and nothing fires without a row focused, which is what
// keeps single letters from misfiring for voice control (WCAG 2.1.4).
const KEYS = [
  ["j / ↓", "Next"],
  ["k / ↑", "Previous"],
  ["a", "Approve (Inbox)"],
  ["r", "Reject (Inbox)"],
  ["e", "Edit before approving (Inbox)"],
  ["Enter", "Show details (Inbox)"],
  ["x", "Select"],
  ["?", "This list"],
];
const MOVES = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 };

export default function ProposalsPanel({
  initialTab = null,
  onTabChange,
  onViewSection, onSectionChanged, onCounts, onCountsDetail, onOpenSettings, onConnect,
  sectionTitles = {}, packs = [], packData = {}, onNeedSections,
}) {
  const [kind, setKind] = useState(() => initialTab || "entity");
  useEffect(() => {
    if (initialTab && initialTab !== kind) {
      setKind(initialTab);
    }
  }, [initialTab]);
  const handleKindChange = (nextKind) => {
    setKind(nextKind);
    onTabChange?.(nextKind);
  };
  const [rows, setRows] = useState([]);
  // An update is shown against what it would replace, so its section has to
  // be on the page; ask for the ones the queue needs.
  const compareKeys = sectionsToCompare(rows, packs).join(",");
  useEffect(() => {
    if (compareKeys) onNeedSections?.(compareKeys.split(","));
  }, [compareKeys, onNeedSections]);
  const [busy, setBusy] = useState(null);
  const [batchBusy, setBatchBusy] = useState(null);
  const [batches, setBatches] = useState([]);
  const [error, setError] = useState(null);
  const [promoting, setPromoting] = useState(null);
  const [curatorPromoting, setCuratorPromoting] = useState(null);
  const [counts, setCounts] = useState({ entity: 0, note: 0, quarantined: 0, total: 0 });
  const [connection, setConnection] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const listRef = useRef(null);
  // { from, to }: after a key acts on `from`, focus goes to `to` once `from`
  // has left the list -- so the queue can be worked down without the mouse.
  const focusAfterRef = useRef(null);
  const { toast } = useToast();
  // id -> { kind, sent, undone, fire, dismiss } for each decision not yet
  // confirmed sent. A batch shares one record across its ids.
  const pendingRef = useRef(new Map());

  // Held in a ref so refreshCounts never changes identity. It is a dependency
  // of the polling effect, so a caller passing an inline arrow would otherwise
  // tear down and rebuild the interval on every render -- and a 15s interval
  // rebuilt every render never fires at all.
  const onCountsRef = useRef(onCounts);
  onCountsRef.current = onCounts;
  const onCountsDetailRef = useRef(onCountsDetail);
  onCountsDetailRef.current = onCountsDetail;

  // The tab you are not looking at has to say how much is waiting in it, and
  // the count endpoint is the only read that does not mark rows seen.
  const refreshCounts = useCallback(async () => {
    try {
      const [counted, stale] = await Promise.all([
        proposalCount(),
        listStale().catch(() => []),
      ]);
      const next = { ...counted, stale: stale.length };
      // A rejection inside its Undo window is still counted by the server, and
      // the poll would otherwise put it back on the badge the row left.
      for (const { kind } of pendingRef.current.values()) {
        next[kind] = Math.max(0, (next[kind] ?? 0) - 1);
        next.total = Math.max(0, next.total - 1);
      }
      setCounts(next);
      onCountsRef.current?.(next.total);
      onCountsDetailRef.current?.(next);
    } catch {
      // A stale badge beats a broken panel.
    }
  }, []);

  const refresh = useCallback(async (which) => {
    try {
      // A row waiting out its Undo is still on the server, and the 15s poll
      // would otherwise bring it back.
      let fresh;
      if (which === "stale") {
        fresh = (await listStale()).map((r) => ({ ...r, kind: "stale" }));
      } else if (which === "quarantined") {
        fresh = typeof listQuarantinedProposals === "function"
          ? await listQuarantinedProposals()
          : [];
      } else {
        const [items, openBatches] = await Promise.all([
          listProposals(which),
          typeof listProposalBatches === "function"
            ? listProposalBatches().catch(() => [])
            : Promise.resolve([]),
        ]);
        fresh = items;
        setBatches(openBatches);
      }
      setRows(fresh.filter((r) => !pendingRef.current.has(r.id)));
      setError(null);
    } catch {
      setRows([]);
      setError("Could not load the queue.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => { refresh(kind); refreshCounts(); }, [kind, refresh, refreshCounts]);
  useEffect(() => setSelected(new Set()), [kind]);

  const rowEls = () => [...(listRef.current?.querySelectorAll("[data-review-row]") || [])];
  useEffect(() => {
    const next = focusAfterRef.current;
    if (!next || rows.some((r) => r.id === next.from)) return;
    focusAfterRef.current = null;
    rowEls().find((el) => el.dataset.rowId === next.to)?.focus();
  }, [rows]);

  function advanceFrom(id) {
    const els = rowEls();
    const i = els.findIndex((el) => el.dataset.rowId === id);
    focusAfterRef.current = { from: id, to: (els[i + 1] || els[i - 1])?.dataset.rowId };
  }

  const choose = useCallback((id, on) => setSelected((current) => {
    if (current.has(id) === on) return current;
    const next = new Set(current);
    if (on) next.add(id); else next.delete(id);
    return next;
  }), []);

  const chosen = rows.filter((r) => selected.has(r.id));

  function onListKeyDown(e) {
    const rowEl = e.target.closest?.("[data-review-row]");
    if (!rowEl || e.target !== rowEl || e.metaKey || e.ctrlKey || e.altKey) return;
    const id = rowEl.dataset.rowId;
    if (MOVES[e.key]) {
      const els = rowEls();
      els[Math.max(0, Math.min(els.length - 1, els.indexOf(rowEl) + MOVES[e.key]))]?.focus();
    } else if (e.key === "x") {
      if (rowEl.dataset.selectable !== "false") choose(id, !selected.has(id));
    } else if (e.key === "?") {
      setShowKeys(true);
    } else {
      return;
    }
    e.preventDefault();
  }

  // From anywhere on the page, not only from a focused row: `?` on arrival
  // opened nothing though the list of keys offers it, and `j` had to follow a
  // click. Anything that takes typing, or a dialog or menu, keeps its keys.
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest?.(
        "[data-review-row], input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']",
      )) return;
      if (e.key === "?") setShowKeys(true);
      // j and k only: the arrow keys still scroll the page.
      else if ((e.key === "j" || e.key === "k") && rowEls()[0]) rowEls()[0].focus();
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Leaving Review sends whatever is still waiting: the reader watched it go.
  // Once per batch, which shares one record across its ids.
  useEffect(() => () => {
    for (const pending of new Set(pendingRef.current.values())) {
      pending.fire();
      pending.dismiss();
    }
  }, []);

  useEffect(() => {
    const tick = () => {
      // A backgrounded tab polling every 15s is just battery and rate limit.
      if (document.visibilityState !== "visible") return;
      refresh(kind);
      refreshCounts();
    };
    const timer = setInterval(tick, QUEUE_POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [kind, refresh, refreshCounts]);

  // An empty queue has two very different causes, and they have different
  // fixes. Asked once, and only when there is nothing to review: a reader with
  // proposals waiting never sees this line, and this is the one surface in the
  // app that already polls.
  //
  // Watchtower answers it (backend/watchtower.py), the same rule onboarding
  // and the Getting started card read, so the three cannot disagree. Its
  // `total` counts tokens and grants, because naming one connection when
  // several can only read would imply the others can suggest.
  useEffect(() => {
    // `loaded` matters: rows is [] on the first render too, before the queue
    // has been fetched at all. Without it this fires on every mount, which is
    // the opposite of asking only when there is nothing to review.
    if (!loaded || rows.length > 0 || connection !== null) return;
    let cancelled = false;
    getWatchtower()
      .then((report) => !cancelled && setConnection(report.connection))
      .catch(() => {});
    return () => { cancelled = true; };
  }, [loaded, rows.length, connection]);

  // Once there is something on screen to point at: the approve loop on the
  // first suggestion, Promote on the first observation. Each runs once per
  // account (lib/guide.js), and never over an empty queue.
  const anyRows = rows.length > 0;
  useEffect(() => {
    if (!loaded || !anyRows) return;
    if (kind === "entity") startTour("guide:first-suggestion", TOURS.firstSuggestion);
    if (kind === "note") showHint("hint:promote", HINTS.promote);
  }, [loaded, anyRows, kind]);

  /**
   * Run one resolution, then say what happened.
   *
   * `title` is past tense because the row vanishes as it fires -- the toast is
   * the only remaining evidence the click did anything. Where a section
   * actually changed, the toast carries the way to go and look at it: approving
   * something and being shown nothing is the moment a review queue starts to
   * feel like a void you throw decisions into.
   */
  async function act(id, title, fn) {
    setBusy(id);
    try {
      const res = await fn();
      setRows((current) => current.filter((r) => r.id !== id));
      setError(null);
      const section = res?.section;
      // The sidebar dot is owned by the app, and it stops polling while this
      // panel is open -- so resolving something has to tell it. Refreshing the
      // counts does both: it moves the tab badges and hands the new total up,
      // in one request rather than the panel's and App's.
      refreshCounts();
      // Refetch the section that changed straight away, rather than waiting
      // for the user to click through and find stale data. We know exactly
      // what moved, so there is nothing here worth polling for.
      if (section) onSectionChanged?.(section);
      toast({
        title,
        variant: "success",
        ...(section && onViewSection
          ? {
              // The default 5s is enough to read a confirmation but not to
              // read one AND decide to follow a link.
              duration: 10000,
              action: (
                <ToastAction
                  altText={`View in ${sectionTitles[section] || section}`}
                  onClick={() => onViewSection(section)}
                >
                  View in {sectionTitles[section] || section}
                </ToastAction>
              ),
            }
          : {}),
      });
    } catch (err) {
      const msg = err?.code === "secret_must_be_removed"
        ? "Remove the detected secret via Edit before approving."
        : "That did not go through. The item is still in the queue.";
      setError(msg);
      toast({
        title: "That did not go through",
        description: msg,
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  }

  /**
   * Approve, Reject or Delete now on screen, on the server once the toast has
   * gone. The rows leave at once and Undo puts them back where they were:
   * nothing on the server takes a decision back, so Undo is only real while
   * the request has not been sent. An approval waits like the rest because it
   * is the one that writes, and a stray `a` should cost no more than a stray
   * `r`. Sent one after another -- two writes landing on one section at once
   * could lose one -- and a failure comes back to the queue, and says so.
   *
   * `call(row)` makes the request. `action`, when given, is a second toast
   * button beside Undo.
   */
  function resolveLater(batch, title, call, action) {
    const ids = new Set(batch.map((r) => r.id));
    const kind = batch[0].kind;
    // Where each sat, in order, so Undo puts them all back where they were.
    const at = batch
      .map((row) => [row, rows.findIndex((r) => r.id === row.id)])
      .sort((a, b) => a[1] - b[1]);
    // The badges follow the queue on screen, not the server, for the 8s the
    // two disagree: "Inbox 3" over two rows read as a row gone missing.
    const bump = (delta) =>
      setCounts((c) => {
        const next = {
          ...c,
          [kind]: Math.max(0, (c[kind] ?? 0) + delta),
          total: Math.max(0, c.total + delta),
        };
        onCountsRef.current?.(next.total);
        return next;
      });
    bump(-batch.length);
    const restore = (only = ids) =>
      setRows((current) => {
        const next = [...current];
        for (const [row, i] of at) {
          if (only.has(row.id)) next.splice(Math.max(0, Math.min(i, next.length)), 0, row);
        }
        return next;
      });
    setRows((current) => current.filter((r) => !ids.has(r.id)));

    // Held until the server answers, so a poll landing mid-request neither
    // lists the rows again nor counts them. Also run by leaving Review, when
    // this panel is gone: the section refresh and a failure's toast still
    // reach the app.
    const send = async () => {
      const failed = new Set();
      const sections = new Set();
      for (const row of batch) {
        try {
          const res = await call(row);
          if (res?.section) sections.add(res.section);
        } catch {
          failed.add(row.id);
        }
      }
      for (const id of ids) pendingRef.current.delete(id);
      refreshCounts();
      sections.forEach((section) => onSectionChanged?.(section));
      if (failed.size) {
        restore(failed);
        toast({
          title: "That did not go through",
          description: failed.size === 1
            ? "The item is back in the queue."
            : `${failed.size} items are back in the queue.`,
          variant: "destructive",
        });
      }
    };
    // One record for the batch, under each of its ids. `fire` sends it once,
    // when the toast goes however it goes (its time, its close button, a
    // swipe, leaving Review), and never after Undo. Toasts stack, so each
    // decision keeps its own Undo until its own toast goes.
    const pending = { kind, sent: false, undone: false };
    pending.fire = () => {
      if (pending.sent || pending.undone) return;
      pending.sent = true;
      sending = sending.then(send, send);
    };
    const undo = () => {
      if (pending.sent || pending.undone) return;
      pending.undone = true;
      for (const id of ids) pendingRef.current.delete(id);
      restore();
      bump(batch.length);
    };
    const undoButton = <ToastAction altText="Undo" onClick={undo}>Undo</ToastAction>;
    const shown = toast({
      title,
      duration: UNDO_MS,
      action: action ? <>{undoButton}{action}</> : undoButton,
      onClose: pending.fire,
    });
    pending.dismiss = shown.dismiss;
    for (const id of ids) pendingRef.current.set(id, pending);
  }

  const rejectLater = (batch, title) => resolveLater(batch, title, (row) => rejectProposal(row.id));

  // What a toast calls the row it is about. "Added to Circle" did not say
  // who, and the next row sliding up under the pointer read the same; a
  // screen reader heard a place and no thing. A note is a sentence, so it
  // is quoted and cut to a glance.
  function named(row) {
    if (row.kind === "note") return `“${clip((row.note || "").replace(/[.!?]+$/, ""))}”`;
    const spec = findEntitySpec(row.entity, packs);
    const value = spec?.identifier ? row.data?.[spec.identifier] : null;
    return clip(value ? renderValue(value) : proposalSummary(row, packs).lead);
  }
  const said = (verb, row) => [verb, named(row)].filter(Boolean).join(" ");

  // Where an approval lands, in the toast's words, and a way to go and see it.
  // The section is known before the request is sent: it is the pack that
  // declares the entity. Following the link leaves Review, which sends the
  // approval at once and refreshes the section behind it.
  function approveLater(batch, edited) {
    // The first approval ever is the moment the product is for, so it gets
    // the confetti onboarding's Complete used to have. Once per account.
    celebrateFirst();
    if (batch.length > 1) {
      resolveLater(batch, approvedMany(batch), (row) => approveProposal(row.id));
      return;
    }
    const [row] = batch;
    const section = packs.find((p) => p.entities?.[row.entity])?.key;
    const verb = { update: "updated in", remove: "removed from" }[row.action] || "added to";
    const place = section ? entityPlace(row.entity, packs) : "your persona";
    const name = named(row);
    const title = name
      ? `${name} ${verb} ${place}`
      : `${verb.charAt(0).toUpperCase()}${verb.slice(1)} ${place}`;
    resolveLater(
      batch,
      `${title}${edited ? ", with your changes" : ""}`,
      (r) => approveProposal(r.id, edited),
      section && onViewSection ? (
        <ToastAction
          altText={`View in ${sectionTitles[section] || section}`}
          onClick={() => onViewSection(section)}
        >
          View in {sectionTitles[section] || section}
        </ToastAction>
      ) : null,
    );
  }

  /**
   * Keep several, one request after another. Each row leaves as its own
   * request succeeds; a failure stays, and the closing toast says how many.
   */
  async function resolveMany(batch, call, done) {
    setBulkBusy(true);
    const sections = new Set();
    let failed = 0;
    for (const row of batch) {
      try {
        const res = await call(row.id);
        setRows((current) => current.filter((r) => r.id !== row.id));
        if (res?.section) sections.add(res.section);
      } catch {
        failed += 1;
      }
    }
    setBulkBusy(false);
    setSelected(new Set());
    refreshCounts();
    sections.forEach((s) => onSectionChanged?.(s));
    const ok = batch.length - failed;
    toast(
      failed
        ? {
            title: ok ? done(ok) : "That did not go through",
            description: `${failed} didn't go through and ${failed === 1 ? "is" : "are"} still in the queue.`,
            variant: "destructive",
          }
        : { title: done(ok), variant: "success" },
    );
  }

  // Sections that can actually receive a note, in tab order.
  const promotable = packs
    .filter((p) => p.enabled !== false && promotionTargets(p).length)
    .map((p) => ({ key: p.key, title: p.title || p.key, targets: promotionTargets(p) }));

  function openPromote(row, acknowledgeFlags = false) {
    if (row.origin === "curator") {
      setCuratorPromoting(row);
      return;
    }
    // Default to what the agent suggested, but only if that section can
    // actually hold a note -- otherwise fall back visibly rather than filing
    // somewhere the card never mentioned.
    const hinted = promotable.find((s) => s.key === row.section_hint);
    const section = hinted || promotable[0];
    setPromoting({
      row,
      acknowledgeFlags: !!acknowledgeFlags,
      section: section?.key ?? "",
      entity: defaultTarget(section),
      fills: {},
    });
    if (row.status === "quarantined") return;
    // Where it most likely goes, when the instance asks Jev (routing.py):
    // shown as Suggested, and chosen for the reader only when Jev is sure and
    // they have not picked anything themselves in the meantime.
    suggestDestinations(row.id)
      .then((res) => {
        const suggestions = res?.suggestions || [];
        if (!suggestions.length) return;
        const [first] = suggestions;
        const offered = promotable
          .find((s) => s.key === first.section)?.targets.some((t) => t.entity === first.entity);
        setPromoting((p) => {
          if (p?.row.id !== row.id) return p;
          const pick = res.confident && offered && !p.touched
            ? { section: first.section, entity: first.entity }
            : {};
          // A sure suggestion arrives with its fields already filled.
          const fills = res.fill ? { ...p.fills, [fillKey(first.section, first.entity)]: res.fill } : p.fills;
          return { ...p, suggestions, fills, ...pick };
        });
      })
      .catch(() => {
        // No suggestions is the dialog as it always was.
      });
  }

  function onCuratorResolved(result) {
    const row = curatorPromoting;
    setCuratorPromoting(null);
    if (!row) return;
    const id = row.id;
    const status = result?.status || "promoted";
    const section = result?.section || null;
    const title =
      status === "rejected"
        ? "Dismissed finding"
        : result?.mode === "merge_entities"
          ? "Merged entries"
          : result?.mode === "link_entities"
            ? "Linked entries"
            : result?.mode === "unlink_entity"
              ? "Removed broken link"
              : result?.mode === "keep_entity"
                ? "Kept entry as is"
                : result?.mode === "remove_entity"
                  ? "Removed entry"
                  : "Applied edit";
    setRows((current) => current.filter((r) => r.id !== id));
    setError(null);
    refreshCounts();
    if (section) onSectionChanged?.(section);
    toast({
      title,
      variant: "success",
      ...(section && onViewSection
        ? {
            duration: 10000,
            action: (
              <ToastAction
                altText={`View in ${sectionTitles[section] || section}`}
                onClick={() => onViewSection(section)}
              >
                View in {sectionTitles[section] || section}
              </ToastAction>
            ),
          }
        : {}),
    });
  }

  const targetFor = (section, entity) =>
    promotable.find((s) => s.key === section)?.targets.find((t) => t.entity === entity);

  // A type chosen, however it was chosen: its form starts from the note, and
  // is filled from the observation (backend/filling.py) unless it has been
  // already. Filled values land only while the reader has not typed in it.
  const chosenKey = promoting?.entity ? fillKey(promoting.section, promoting.entity) : null;
  const askedFill = useRef(new Set());
  const promotingId = promoting?.row?.id;
  useEffect(() => {
    if (!promotingId || !chosenKey) return;
    setPromoting((p) => {
      const target = p && targetFor(p.section, p.entity);
      if (!target || p.valuesFor === chosenKey) return p;
      return { ...p, valuesFor: chosenKey, edited: false,
        values: startingValues(target, p.row.note, p.fills?.[chosenKey]) };
    });
    // Asked once per observation and type. A ref, not state: whether to ask
    // cannot wait for a render to find out.
    if (promoting?.row?.status === "quarantined") return;
    const asking = `${promotingId}|${chosenKey}`;
    if (askedFill.current.has(asking) || promoting?.fills?.[chosenKey]) return;
    askedFill.current.add(asking);
    const [section, entity] = chosenKey.split(".");
    fillFields(promotingId, section, entity)
      .then((res) => setPromoting((p) => {
        if (p?.row.id !== promotingId) return p;
        const fills = { ...p.fills, [chosenKey]: res };
        const target = targetFor(section, entity);
        const fresh = p.valuesFor === chosenKey && !p.edited && target;
        return { ...p, fills, ...(fresh ? { values: startingValues(target, p.row.note, res) } : {}) };
      }))
      .catch(() => {
        // Unfilled is the form as it always was: the note as the name.
      });
  }, [chosenKey, promotingId]);

  function confirmPromote() {
    const { row, section, entity, values, acknowledgeFlags } = promoting;
    const target = targetFor(section, entity);
    setPromoting(null);
    if (!target || missingRequired(target, values).length) return;
    return act(row.id, "Promoted to your persona", () =>
      acknowledgeFlags
        ? promoteProposal(row.id, entity, promotedData(values), { acknowledgeFlags: true })
        : promoteProposal(row.id, entity, promotedData(values)));
  }

  async function handleApproveBatch(batchId) {
    if (typeof approveProposalBatch !== "function") return;
    setBatchBusy(batchId);
    try {
      const res = await approveProposalBatch(batchId);
      const approved = res?.approved || [];
      const skippedQ = res?.skipped_quarantined ?? 0;
      const approvedIds = new Set(approved.map((a) => a.id));
      setRows((current) => current.filter((r) => !approvedIds.has(r.id)));
      const touched = new Set(approved.map((a) => a.section).filter(Boolean));
      touched.forEach((s) => onSectionChanged?.(s));
      refreshCounts();
      refresh(kind);
      toast({
        title: `Approved ${approved.length} clean ${approved.length === 1 ? "item" : "items"}`,
        description: skippedQ > 0 ? `${skippedQ} quarantined kept in Quarantined.` : undefined,
        variant: "success",
      });
    } catch {
      toast({
        title: "Batch approval failed",
        description: "Some items could not be approved.",
        variant: "destructive",
      });
    } finally {
      setBatchBusy(null);
    }
  }

  /**
   * Reject a whole import batch behind an 8-second Undo toast. Rows leave the
   * queue immediately, but the batch rejection is only sent when the toast
   * closes (or Review is left) -- Undo restores the rows without a request.
   */
  function rejectBatchLater(batchId, batchRows, label) {
    if (typeof rejectProposalBatch !== "function" || batchRows.length === 0) return;
    const ids = new Set(batchRows.map((r) => r.id));
    const batchKind = batchRows[0].kind;
    const at = batchRows
      .map((row) => [row, rows.findIndex((r) => r.id === row.id)])
      .sort((a, b) => a[1] - b[1]);
    const bump = (delta) =>
      setCounts((c) => {
        const next = {
          ...c,
          [batchKind]: Math.max(0, (c[batchKind] ?? 0) + delta),
          total: Math.max(0, c.total + delta),
        };
        onCountsRef.current?.(next.total);
        onCountsDetailRef.current?.(next);
        return next;
      });
    const restore = (only = ids) =>
      setRows((current) => {
        const next = [...current];
        for (const [row, i] of at) {
          if (only.has(row.id)) next.splice(Math.max(0, Math.min(i, next.length)), 0, row);
        }
        return next;
      });
    bump(-batchRows.length);
    setRows((current) => current.filter((r) => !ids.has(r.id)));
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) next.delete(id);
      return next;
    });

    const pending = { kind: batchKind, sent: false, undone: false };
    pending.fire = () => {
      if (pending.sent || pending.undone) return;
      pending.sent = true;
      const send = async () => {
        try {
          await rejectProposalBatch(batchId, { includeQuarantined: false });
          refresh(kind);
        } catch {
          restore();
          bump(batchRows.length);
          toast({
            title: "Batch reject failed",
            description: "The items are back in the queue.",
            variant: "destructive",
          });
        } finally {
          for (const id of ids) pendingRef.current.delete(id);
          refreshCounts();
        }
      };
      sending = sending.then(send, send);
    };
    const undo = () => {
      if (pending.sent || pending.undone) return;
      pending.undone = true;
      for (const id of ids) pendingRef.current.delete(id);
      restore();
      bump(batchRows.length);
    };
    const shown = toast({
      title: `Rejected ${batchRows.length} ${batchRows.length === 1 ? "item" : "items"} from ${label}`,
      duration: UNDO_MS,
      action: (
        <ToastAction altText="Undo" onClick={undo}>
          Undo
        </ToastAction>
      ),
      onClose: pending.fire,
    });
    pending.dismiss = shown.dismiss;
    for (const id of ids) pendingRef.current.set(id, pending);
  }

  const visibleKinds = (counts.quarantined > 0 || kind === "quarantined")
    ? [...KINDS, { key: "quarantined", label: "Quarantined" }]
    : KINDS;

  return (
    // Narrower than the editor, as Settings is: at full width a row's reason
    // and quote ran to 120 characters a line.
    <div className="max-w-3xl space-y-4">
      {/* Titled as Settings and every section are, so the page says where you
          are and a screen reader has an h1 to land on. */}
      <div className="space-y-1 pb-2">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Review</h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          What your assistants suggested, and entries that may be out of date. Nothing
          suggested reaches your persona until you say so.
        </p>
      </div>

      <PromoteDialog
        promoting={promoting}
        promotable={promotable}
        onChange={setPromoting}
        onCancel={() => setPromoting(null)}
        onConfirm={confirmPromote}
      />
      <CuratorPromoteDialog
        proposal={curatorPromoting}
        onClose={() => setCuratorPromoting(null)}
        onResolved={onCuratorResolved}
        sectionTitles={sectionTitles}
      />

      <div className="flex items-center justify-between gap-2">
      <Tabs value={kind} onValueChange={handleKindChange} className="min-w-0 flex-1">
        <TabsList indicator data-slot="review-tabs" className="max-[360px]:gap-0">
          {visibleKinds.map((k) => {
            const isQuarantinedTab = k.key === "quarantined";
            return (
              <TabsTrigger
                key={k.key}
                value={k.key}
                className="h-11 min-w-11 shrink-0 gap-1 rounded-none bg-transparent px-2.5 text-[12.5px] text-muted-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground max-[360px]:gap-0 max-[360px]:px-1 max-[360px]:text-[11px] sm:px-4"
              >
                {isQuarantinedTab && (
                  <WarningIcon
                    size={14}
                    weight="regular"
                    className="shrink-0 text-warning-ink"
                    aria-hidden="true"
                  />
                )}
                {k.label}
                {counts[k.key] > 0 && (
                  <>
                    {" "}
                    <span
                      className={`text-xs leading-[1.3] tabular-nums ${
                        isQuarantinedTab
                          ? "font-semibold text-warning-ink"
                          : "text-muted-foreground"
                      }`}
                    >
                      {counts[k.key]}
                    </span>
                  </>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </Tabs>
      {/* Not on a touch screen, where there is no keyboard to use them, nor
          over an empty tab, where there is no row to use them on. */}
      {rows.length > 0 && kind !== "quarantined" && (
        <Button
          variant="ghost"
          size="sm"
          className="hidden text-muted-foreground sm:inline-flex coarse:hidden"
          onClick={() => setShowKeys(true)}
        >
          <KeyboardIcon size={16} weight="regular" aria-hidden="true" />
          Keyboard shortcuts
        </Button>
      )}
      </div>

      {/* Read with each row, so a screen reader learns the keys exist without
          finding the button first. */}
      <p id="review-keys-hint" className="sr-only">
        {kind === "entity"
          ? "Press a to approve, r to reject, e to edit, j and k to move, x to select, question mark for all shortcuts."
          : "Press j and k to move, x to select, question mark for all shortcuts."}
      </p>

      <Dialog open={showKeys} onOpenChange={setShowKeys}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Click a row or Tab to it, then press:</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
            {KEYS.map(([key, what]) => (
              <Fragment key={key}>
                <dt>
                  <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">{key}</kbd>
                </dt>
                <dd>{what}</dd>
              </Fragment>
            ))}
          </dl>
        </DialogContent>
      </Dialog>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {rows.length > 0 && kind !== "quarantined" && (
        <div className="flex items-center gap-2 px-3 text-sm text-muted-foreground">
          <Checkbox
            id="review-select-all"
            className="tap-target"
            checked={chosen.length === 0 ? false : chosen.length === rows.length ? true : "indeterminate"}
            onCheckedChange={(v) => setSelected(v === true ? new Set(rows.map((r) => r.id)) : new Set())}
          />
          <Label htmlFor="review-select-all" className="font-normal leading-[1.3]">Select all</Label>
        </div>
      )}

      {rows.length === 0 ? (
        <EmptyState className="space-y-2">
          {/* Each tab says what it holds. Observations used to repeat the
              Inbox line, so nothing anywhere said what an observation is. */}
          {kind === "stale" ? (
            <p>
              Nothing stale. An entry shows up here when it has gone a long time
              without changing, so you can keep it or update it.
            </p>
          ) : kind === "quarantined" ? (
            <p>
              Nothing quarantined. Flagged items appear here for explicit review.
            </p>
          ) : kind === "note" ? (
            <p>
              No observations. These are things an assistant noticed that don&apos;t
              belong to one section yet. Promote one into a section, or delete it.
            </p>
          ) : (
            <p>Nothing waiting. Assistants suggest changes here as they notice them.</p>
          )}
          {kind !== "stale" && connection?.state === "none" && (
            <p>
              Nothing is connected yet.{" "}
              <Button variant="link" className="h-auto p-0" onClick={onConnect}>
                Connect an app
              </Button>
            </p>
          )}
          {kind !== "stale" && connection?.state === "waiting" && (
            <p>
              {atStart(connection.name, "your token")} is set up but hasn&apos;t been used yet.
              Suggestions arrive once it makes its first call.
            </p>
          )}
          {kind !== "stale" && connection?.state === "connected" && !connection.can_propose && (
            <p>
              {connection.total === 1
                ? `${atStart(connection.name, "your connection")} can read your persona but not suggest changes to it.`
                : "None of your connections can suggest changes to your persona."}{" "}
              <Button
                variant="link"
                className="h-auto p-0"
                onClick={() => onOpenSettings?.(connection.kind === "grant" ? "apps" : "tokens")}
              >
                Review access
              </Button>
            </p>
          )}
        </EmptyState>
      ) : (
        <div ref={listRef} onKeyDown={onListKeyDown} className="space-y-4">
        {(() => {
          const renderRow = (row, index) => {
            const isQuarantinedTab = kind === "quarantined";
            const common = {
              row,
              stacked: index === 0,
              drift: row.kind === "entity" ? entryDrift(row, packs, packData) : null,
              busy: busy === row.id || bulkBusy || (!!row.batch_id && batchBusy === row.batch_id),
              selected: isQuarantinedTab ? false : selected.has(row.id),
              onSelect: isQuarantinedTab ? undefined : (on) => choose(row.id, on),
              focusProps: {
                tabIndex: index === 0 ? 0 : -1,
                "aria-describedby": "review-keys-hint",
                "data-review-row": "",
                "data-row-id": row.id,
              },
            };
            if (row.kind === "stale") {
              return (
                <StaleRow
                  key={row.id}
                  {...common}
                  section={sectionTitles[row.section] || row.section}
                  onKeep={() => act(row.id, "Kept. It won't show as stale for a while.", () => keepEntry(row.id))}
                  onOpen={() => onViewSection?.(row.section, row.id)}
                />
              );
            }
            if (row.kind === "entity") {
              return (
                <InboxRow
                  key={row.id}
                  {...common}
                  packs={packs}
                  onAdvance={() => advanceFrom(row.id)}
                  packData={packData}
                  onApprove={(edited, opts) =>
                    isQuarantinedTab
                      ? act(row.id, "Released and added to your persona", () =>
                          approveProposal(row.id, edited, opts))
                      : approveLater([row], edited)
                  }
                  onReject={() =>
                    isQuarantinedTab
                      ? act(row.id, "Rejected quarantined item", () => rejectProposal(row.id))
                      : rejectLater([row], `${said("Rejected", row)}. It won't be suggested again.`)
                  }
                />
              );
            }
            return (
              <ObservationCard
                key={row.id}
                {...common}
                place={row.section_hint && (sectionTitles[row.section_hint] || humanise(row.section_hint))}
                canPromote={row.origin === "curator" || promotable.length > 0}
                deferQuarantineToDialog={row.origin === "curator"}
                onPromote={(ack) => openPromote(row, ack === true)}
                onDelete={() =>
                  isQuarantinedTab
                    ? act(row.id, "Deleted quarantined item", () => rejectProposal(row.id))
                    : rejectLater([row], `${said("Deleted", row)}. It won't be suggested again.`)
                }
              />
            );
          };

          if (kind === "stale" || kind === "quarantined" || !rows.some((r) => r.batch_id)) {
            return rows.map((row, index) => renderRow(row, index));
          }

          // Group imported proposals by batch_id while keeping unbatched rows flat.
          const batchById = new Map(batches.map((b) => [b.batch_id, b]));
          const groups = [];
          const seenBatches = new Map();
          rows.forEach((row, index) => {
            if (!row.batch_id) {
              groups.push({ type: "single", row, index });
            } else {
              let grp = seenBatches.get(row.batch_id);
              if (!grp) {
                grp = { type: "batch", batchId: row.batch_id, items: [] };
                seenBatches.set(row.batch_id, grp);
                groups.push(grp);
              }
              grp.items.push({ row, index });
            }
          });

          return groups.map((g) => {
            if (g.type === "single") return renderRow(g.row, g.index);
            const meta = batchById.get(g.batchId);
            const rawLabel =
              meta?.written_by || meta?.proposed_by || g.items[0]?.row?.proposed_by || meta?.origin || "import";
            const label = formatSourceLabel(rawLabel);
            const batchRows = g.items.map((item) => item.row);
            const totalCount = meta
              ? Number(meta.pending_entity ?? 0) + Number(meta.pending_note ?? 0) + Number(meta.quarantined ?? 0)
              : batchRows.length;
            const busyHere = batchBusy === g.batchId || bulkBusy;
            return (
              <div
                key={`batch-${g.batchId}`}
                role="region"
                aria-label={`Import batch from ${label}`}
                className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 break-words text-xs leading-[1.35]">
                    <span className="font-medium text-foreground">
                      {label} · {totalCount} {totalCount === 1 ? "item" : "items"} imported
                    </span>
                    {meta && (
                      <span className="ml-2 tabular-nums text-muted-foreground">
                        {meta.pending_entity} {meta.pending_entity === 1 ? "entity" : "entities"} ·{" "}
                        {meta.pending_note} {meta.pending_note === 1 ? "note" : "notes"}
                        {meta.quarantined > 0 && (
                          <>
                            {" · "}
                            <span className="whitespace-nowrap font-medium text-warning-ink">
                              {meta.quarantined} quarantined
                            </span>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {kind === "entity" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyHere}
                        onClick={() => handleApproveBatch(g.batchId)}
                      >
                        Approve clean items
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={busyHere}
                      onClick={() => rejectBatchLater(g.batchId, batchRows, label)}
                    >
                      Reject batch
                    </Button>
                  </div>
                </div>
                <div className="space-y-2.5">
                  {g.items.map(({ row, index }) => renderRow(row, index))}
                </div>
              </div>
            );
          });
        })()}
        </div>
      )}

      {/* Sticky, so a long queue keeps its actions in reach. */}
      {chosen.length > 0 && (
        <div
          role="region"
          aria-label="Selected"
          // globals.css lifts the feedback island over this bar while it shows.
          data-selection-bar=""
          className="sticky bottom-4 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-background py-2 pl-3 pr-2 shadow-md"
        >
          <span className="text-sm font-medium">{chosen.length} selected</span>
          <span className="ml-auto flex flex-wrap gap-1">
            {kind === "entity" && (
              <>
                <Button
                  size="sm" variant="ghost" disabled={bulkBusy}
                  className="text-emerald-700 hover:bg-success/10 hover:text-emerald-700 dark:text-emerald-300 dark:hover:text-emerald-300"
                  onClick={() => {
                    approveLater(chosen);
                    setSelected(new Set());
                  }}
                >
                  Approve {chosen.length}
                </Button>
                <Button
                  size="sm" variant="ghost" disabled={bulkBusy}
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => {
                    rejectLater(chosen, chosen.length === 1
                      ? `${said("Rejected", chosen[0])}. It won't be suggested again.`
                      : `Rejected ${chosen.length}. They won't be suggested again.`);
                    setSelected(new Set());
                  }}
                >
                  Reject {chosen.length}
                </Button>
              </>
            )}
            {kind === "note" && (
              <Button
                size="sm" variant="ghost" disabled={bulkBusy}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => {
                  rejectLater(chosen, chosen.length === 1
                    ? `${said("Deleted", chosen[0])}. It won't be suggested again.`
                    : `Deleted ${chosen.length}. They won't be suggested again.`);
                  setSelected(new Set());
                }}
              >
                Delete {chosen.length}
              </Button>
            )}
            {kind === "stale" && (
              <Button
                size="sm" variant="ghost" disabled={bulkBusy}
                onClick={() => resolveMany(chosen, keepEntry, (n) => `Kept ${n}. They won't show as stale for a while.`)}
              >
                Keep {chosen.length}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}

// One stale entry: where it lives, what it is, how long it has sat.
function StaleRow({ row, section, busy, onKeep, onOpen, selected, onSelect, focusProps }) {
  return (
    <div
      {...focusProps}
      role="group"
      aria-label={`Stale: ${row.title}`}
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2.5 text-sm ${FOCUS_RING}`}
    >
      <Checkbox
        checked={selected}
        onCheckedChange={(v) => onSelect(v === true)}
        aria-label={`Select ${row.title}`}
        className="tap-target"
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-xs text-muted-foreground">{section}</p>
        <p className="break-words font-medium">{row.title}</p>
        <p className="text-xs text-muted-foreground">Unchanged since {formatDateLabel(row.since)}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={onKeep}>
          Keep
        </Button>
        <Button size="sm" variant="ghost" onClick={onOpen}>
          Open in {section}
        </Button>
      </div>
    </div>
  );
}
