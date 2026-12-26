// Renders a `kind: "list"` node -- a list of objects with a title field,
// optional badges, expandable detail fields, an Add dialog, and suggestion
// chips. Lifted from GenericSectionEditor's module-private `PackList`
// (frontend/src/components/GenericSectionEditor.jsx:45-244), with these
// changes and no others:
//   - takes `node` instead of `uiSpec` + `listKey`
//   - takes a pre-resolved `entity` spec object (or undefined)
//   - delegates every field control to ScalarField via a `meta` built from
//     `node` alone
//
// WHERE THE FIELDS COME FROM. Everything this file used to read off nine
// parallel arrays on the node (`title_field`, `badges`, `detail_fields`,
// `display_fields`, `count_badges`, `display_formats`, `suggestions`,
// `field_defaults`, `pinned`) now comes from `element.fields` -- one descriptor
// per field, saying its own type, vocabulary, default and positions. See
// elementShape.js for the pass that reads them, and meta_schema.json for what
// each key means. The arrays are gone from the manifests, from the schema and
// from here; nothing translates between the two shapes any more.
//
// The pre-resolved `entity` is no longer consulted for anything this file
// renders: v2 states a field's vocabulary and default on the field, so there is
// no second copy on the entity to prefer or fall back to. It used to be passed
// on to `buildFieldMeta` for exactly that fallback; Task 10 deleted that pre-v2
// branch (and the `entity` parameter along with it), so `buildFieldMeta` below
// takes `node` alone now. `entity` itself stays a prop of this component --
// renderNode still resolves and passes it, and `AddEntryDialog` still receives
// it from here unread, both purely for the existing call shape; see
// renderNode.threading.test.jsx.
import { Fragment, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CaretDownIcon,
  ClockIcon,
  DotsThreeIcon,
  FunnelIcon,
  PlusIcon,
  StarIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { VALUE_META, FOCUS_RING, ValueIcon } from "@/components/controls";
import { ScalarField, ISO_DATE } from "./ScalarField";
import { buildFieldMeta, needsFullRow as fieldNeedsFullRow } from "./fieldMeta";
import { elementShape, blockNode } from "./elementShape";
import { buildOrder, filterVisible, applyFacets } from "./listPipeline";
import { getAt } from "./paths";
import { useListItems } from "./useListItems";
import { AddEntryDialog } from "./AddEntryDialog";
import { HeaderActionSlotContext, useHeaderActionSlot } from "./headerActionSlot";
import { EntryOrigin, ProvenanceContext, isAiOrImported, provenanceTag } from "./provenance";
import { FocusEntryContext } from "./focusEntry";
import { formatDateLabel, formatIsoDate } from "./isoDate";
// Circular by construction: renderNode imports ListRenderer to dispatch a
// "list" node, and ListRenderer imports renderNode to dispatch a row's block
// fields (an array-valued field with a `label`) against one of its own items.
//
// The rule that actually matters: neither module may dereference the other's
// export at module-initialisation time, and today neither does -- both sides
// only call into the other from inside a function body (ListRenderer's
// render, renderNode's own function), by which point the whole cycle has
// finished loading. Concretely, "dereference at module-initialisation time"
// means a top-level call (e.g. `export default memo(ListRenderer)` sitting
// at module scope) or a module-scope constant computed from the other
// module's export (`const X = renderNode(...)`) -- either would run while
// the other module is still mid-evaluation, before its export is assigned.
// If one of those is genuinely wanted, break the cycle first (e.g. move the
// dispatch into a third module both import).
import { renderNode } from "./renderNode";

// Read-only display of a machine-written key (a created-at stamp, an id).
//
// Dates read as the rest of the app writes them, "28 July 2026", with the time
// after a comma where the value has one: the row, the opened entry and the
// origin line used to show 2025-09-20, 2026-07-28 09:14 and 15 August 2026 for
// the same kind of thing. formatDateLabel is en-GB whatever the machine, so the
// same log still reads the same everywhere. An instant is shown in local time,
// since it is stored as UTC; an unparseable value is shown verbatim rather than
// dropped -- nothing validates these on write, and hiding a value the user can
// see in their own JSON is worse than an odd looking badge.
//
// A CALENDAR DATE never goes through `new Date`, which parses a bare
// yyyy-mm-dd as UTC midnight: the local getters then roll it back a day in
// every negative-offset zone, and TZ=America/New_York rendered projects'
// `added_date` of 2026-01-12 as the 11th. Tested on the value's shape rather
// than on `format`, so a "datetime" format asks nothing of a date-only value
// either -- there is no time in it to show.
//
// `date` alone is what a phone's timeline column has room for.
function displayParts(value, format) {
  const raw = String(value);
  if (ISO_DATE.test(raw)) return { date: formatDateLabel(raw), time: "" };
  if (!format) return { date: raw, time: "" };
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return { date: raw, time: "" };
  const p = (n) => String(n).padStart(2, "0");
  return {
    date: formatDateLabel(formatIsoDate(d)),
    time: format === "date" ? "" : `${p(d.getHours())}:${p(d.getMinutes())}`,
  };
}

function formatDisplay(value, format) {
  const { date, time } = displayParts(value, format);
  return time ? `${date}, ${time}` : date;
}

// A field's label: the manifest's declared `label` as authored, or the field
// name in sentence case -- `added_date` -> "Added date", the same rule
// FieldsRenderer's labelFor applies, so a list row and a form never disagree
// ("Added date" on the row, "Added Date" once expanded).
//
// Cased in JS rather than by CSS `text-transform: capitalize`, which
// title-cased every word and, applied to declared copy, broke on punctuation:
// learning_log's "Follow-up items" rendered as "Follow-Up Items".
function fieldLabel(meta, f) {
  const declared = meta.field_labels?.[f];
  if (declared !== undefined) return { text: declared };
  const words = f.replace(/_/g, " ");
  return { text: words.charAt(0).toUpperCase() + words.slice(1) };
}

// `entities` (the whole map) and `packKey` are passed straight back into
// renderNode when dispatching a row's block fields against that row's item, the
// same way SectionRenderer dispatches a section's own top-level nodes -- the
// block resolves its own entity out of the map, and packKey names the pack in
// any log the block's dispatch emits. `entity` stays the pre-resolved object it
// always was, for every existing call site and test.
export default function ListRenderer({
  node, entity, entities, packKey, items, onItems, onShowConfirmation,
}) {
  const [expanded, setExpanded] = useState({});
  const [addOpen, setAddOpen] = useState(false);
  // Where this list's `+ Add` belongs: the header row of the section node that
  // names it, if one published a slot. The add itself cannot move up there --
  // `addItem` needs the `expanded` and `query` state above -- so the trigger
  // is portalled into the slot instead. See headerActionSlot.jsx.
  const headerSlot = useHeaderActionSlot();
  const [query, setQuery] = useState("");
  // Facet state lives here, not in listPipeline: it's per-field UI selection,
  // not derived data. Keyed by storage key; a field absent from this map (or
  // holding `undefined`) means that facet's "All" state -- no row is excluded
  // on its account. Never fed back through `onItems` -- see applyFacets in
  // listPipeline.js and the facet bar below, neither of which touches items.
  const [facetValues, setFacetValues] = useState({});
  // Reader-chosen display order, or null for "whatever the section declares".
  // Deliberately not persisted: it is display state, so it needs no storage
  // key and adds nothing to the storage-keys reference.
  const [sortDir, setSortDir] = useState(null);
  // "N stale" in the header narrows the list to those rows. Stale comes from
  // the section's provenance record (SectionRenderer), keyed by entry id.
  const [staleOnly, setStaleOnly] = useState(false);
  const provenance = useContext(ProvenanceContext);

  // Opened from search or the Stale tab: this list holds the entry, so open
  // its row and bring it into view. Filters are cleared first, since a row a
  // filter hides cannot be scrolled to.
  const focusEntry = useContext(FocusEntryContext);
  const listRef = useRef(null);
  const [flashIdx, setFlashIdx] = useState(null);
  useEffect(() => {
    if (!focusEntry?.id) return;
    const idx = items.findIndex((item) => item?.id === focusEntry.id);
    if (idx < 0) return;
    focusEntry.done();
    setQuery("");
    setFacetValues({});
    setStaleOnly(false);
    setExpanded((current) => ({ ...current, [idx]: true }));
    setFlashIdx(idx);
  }, [focusEntry, items]);
  useEffect(() => {
    if (flashIdx === null) return undefined;
    const row = listRef.current?.querySelector(`[data-row-idx="${flashIdx}"]`);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    row?.scrollIntoView?.({ block: "center", behavior: reduced ? "auto" : "smooth" });
    row?.querySelector("button[aria-expanded]")?.focus({ preventScroll: true });
    const t = setTimeout(() => setFlashIdx(null), 1600);
    return () => clearTimeout(t);
  }, [flashIdx]);
  const sortId = useId();
  const meta = buildFieldMeta(node);
  // Every position this node's fields occupy, in declaration order, from one
  // pass over `element.fields`. `blocks` and `pinned` are the two that are not
  // just names -- see elementShape.js.
  const {
    titleField, badges, form: detailFields, row: displayFields, count: countBadges,
    blocks, pinned, suggestions, formats,
    // Fields at most one row may hold as true, declared by the field itself
    // (`exclusive: true`). Setting one clears every other row's copy -- see
    // useListItems -- so the invariant holds however the user gets there:
    // `aesthetics.primary` decides which entry rides into the minimal context
    // scope, and two primaries would make that a coin toss. v1 read this off the
    // entity's `exclusive_fields`, which is now DERIVED from this flag rather
    // than declared beside it.
    exclusive: exclusiveFields,
  } = elementShape(node);
  const existingTitles = new Set(items.map((i) => (i[titleField] || "").toLowerCase()));
  // A node may lift ONE row out of the list and render it above, as the
  // section's answer to a question the list as a whole cannot answer --
  // "which of these is your design language". The lifted row is excluded from
  // the list below rather than shown twice, and every remaining row gets a
  // star to claim the slot. The flag itself never appears as a field control:
  // a labelled switch inside a detail grid is a poor way to say "this one is
  // THE one" -- which is why elementShape gives a pinned field no position at
  // all, and why nothing below has to filter it back out.
  const pinnedField = pinned?.field;
  const pinnedIdx = pinnedField
    ? items.findIndex((i) => i && i[pinnedField] === true)
    : -1;
  const editFields = [...new Set([...badges, ...detailFields])];
  // What the expanded row actually offers a control for. The title field leads
  // whether or not it declares the `form` position: it is the one field every
  // row has, the Add dialog has always given it its own input, and three
  // shipped nodes (goals, media, aesthetics) left it out of v1's detail_fields
  // -- so an entry could be named once and never renamed. Making it a renderer
  // guarantee stops the omission recurring in the next manifest, which naming
  // it in three manifests would not.
  const bodyEditFields = [...new Set([titleField, ...editFields])].filter(Boolean);
  // Declared per field (`default`), collected by fieldMeta in the same pass that
  // withholds a block's own default from its parent. No entity fallback: v2
  // states a default once, and the entity's copy is DERIVED from these
  // descriptors minus anything marked `off_contract` -- so preferring it would
  // silently drop education's `status: "current"`, which the form applies and
  // the MCP contract deliberately does not.
  const fieldDefaults = meta.field_defaults ?? {};
  // What this list holds, for the Add affordances. Was inline in the dialog
  // heading only; the header button said a bare "Add", which reads fine beside
  // a populated list and says nothing on an empty screen where it is the only
  // thing to act on.
  const addLabel = (node.element?.noun ?? node.element?.entity ?? node.title ?? "item").replace(/_/g, " ");
  // Opens the dialog from outside Radix's trigger, for the empty-state panel
  // below. AddEntryDialog seeds its own draft from `fieldDefaults` off the
  // `open` prop -- deliberately, because a change made here is invisible to
  // Radix's onOpenChange (see the comment on that effect) -- so both entry
  // points, this one and the header's DialogTrigger, seed identically by
  // construction rather than by two call sites agreeing.
  const openAdd = () => setAddOpen(true);

  // See needsFullRow in fieldMeta.js -- shared so this list's edit form and a
  // `fields` node lay out the same field identically.
  const needsFullRow = (f) => fieldNeedsFullRow(meta, f);

  // The list-editing rules live in useListItems: index-shifting on add and
  // remove, the "@now" resolution order, exclusive-field clearing, and the
  // delete-on-empty-string rule that child writes deliberately do not share.
  // See that file for why each is the way it is.
  const { addItem, updateItem, updateItemAt, promote, removeItem } = useListItems({
    items,
    onItems,
    titleField,
    fieldDefaults,
    exclusiveFields,
    pinnedField,
    existingTitles,
    setExpanded,
    setQuery,
    onShowConfirmation,
  });

  // The one field this list can offer to re-order by: a field shown on the row
  // that declares a date `format`. Sourced from that declaration rather than
  // from any key that merely looks like a date, which is what keeps
  // `knowledge`'s `created_at` out of it -- that manifest records that its two
  // write paths disagree (one local time labelled UTC, one real UTC), so any
  // ordering by it would be wrong by the offset for half the entries. It takes
  // no `row` position (its `show` is empty), and this rule only ever reads the
  // fields the row shows.
  //
  // Today exactly one shipped node qualifies: learning_log/entries.
  const sortField = displayFields.find((f) => ["datetime", "date"].includes(formats[f]));
  // What the control shows. Falls back to the declared direction when the
  // section declares one on this same field, so learning_log opens on
  // "Newest" -- the order it already had.
  // `sortField &&` is load-bearing: without it, a node with neither a date
  // field nor a declared sort compares undefined === undefined, takes the
  // true branch, and dereferences a `node.sort` that isn't there.
  const sortValue =
    sortDir ??
    (sortField && node.sort?.field === sortField ? (node.sort.dir ?? "asc") : "desc");

  // Display order. `sortDir` is null until the reader touches the control, so
  // an untouched list sorts exactly as its manifest declares -- adding the
  // control changed no node's initial order.
  //
  // This is a one-line change for a reason worth keeping: `buildOrder` sorts
  // STORED INDEXES rather than the array (see listPipeline.js), and `expanded`
  // is keyed by stored index too, so re-ordering the display cannot point an
  // expansion key at the wrong row. Sorting also never writes -- the schema
  // calls `sort` "display order only" -- so nothing here touches `onItems`.
  // Untouched (`sortDir === null`) falls through to `node.sort` verbatim, so
  // this cannot change any node's initial order -- not even one whose declared
  // sort names a different field than the date field the control offers.
  const order = buildOrder(items, sortDir ? { field: sortField, dir: sortDir } : node.sort);
  const searchFields = [
    ...new Set([titleField, ...badges, ...detailFields, ...meta.array_fields]),
  ];
  const q = query.trim().toLowerCase();
  const searched = filterVisible(order, items, q, searchFields);
  // Facets narrow the search box's own output -- same stored indexes in,
  // same stored indexes out -- so the two compose instead of racing: a query
  // and an active facet both hide a row, neither can un-hide what the other
  // excluded. `facetOptions` reads the very `meta` ScalarField is handed, so a
  // facet's chips and the row's own control for that field can never offer
  // different vocabularies -- v1 resolved the two separately and had to be told
  // to agree. A facet field with no resolvable options is skipped entirely
  // below rather than narrowing on a value that could never be selected; the
  // loader only accepts a facet naming a declared enum, so that is a guard
  // against a hand-built node rather than a shipped one.
  const facetOptions = (field) => meta.valid_values?.[field];
  const isStale = (item) => Boolean(item?.id && provenance?.entries?.[item.id]?.stale);
  const staleCount = items.filter(isStale).length;
  // Off by itself once the last one is kept or edited, rather than stranding
  // the reader on an empty list.
  const showingStale = staleOnly && staleCount > 0;
  const visible = applyFacets(searched, items, node.facets, facetValues)
    .filter((idx) => idx !== pinnedIdx && (!showingStale || isStale(items[idx])));
  // Whether the header's "N of M" count needs to account for something
  // narrowing `visible` -- previously only the search query, now a selected
  // facet too. Reads the same facetValues map applyFacets already consumed;
  // an entry present but `undefined` is a field left on "All" and does not
  // count as active.
  const activeFacets = (node.facets || []).filter((f) => facetValues[f] !== undefined).length;
  const facetsActive = activeFacets > 0;
  // The facets that will actually draw a control. Resolved here rather than
  // inside the render map because two things need the answer: the row below
  // decides whether it has any left-hand content at all, and a node whose
  // every facet field resolves to no options must not render an empty group.
  const facetFields = (node.facets || []).filter((f) => (facetOptions(f) || []).length > 0);
  // Does anything sit to the LEFT of the count in the row below? When nothing
  // does, the count is the row's only child and stays where it always was.
  const hasRowControls = facetFields.length > 0 || Boolean(sortField);
  // Six rows or fewer need no search box; see where it renders.
  const showSearch = node.search && (items.length > 6 || Boolean(q));

  // The one Add dialog this list has, trigger included. Built here rather than
  // in the section header because `addItem` (and the three invariants
  // useListItems holds for it) lives here -- only the trigger's DOM position
  // moves, via the portal below.
  const addDialog = (
    <AddEntryDialog
      node={node}
      entity={entity}
      items={items}
      onAdd={addItem}
      open={addOpen}
      onOpenChange={setAddOpen}
      trigger={
        // Visibly a bare "Add" -- beside the heading that names the list, that
        // is all it needs to say, and a longer label would crowd the row. To a
        // screen reader it says what it adds: a section with several list nodes
        // renders several of these triggers, and "Add", "Add", "Add" read out
        // of the heading's context distinguishes none of them. Same `addLabel`
        // the empty panel's button spells out visibly, so the two never name
        // the same action differently.
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1 px-2 text-xs"
          aria-label={`Add ${addLabel}`}
        >
          <PlusIcon className="h-3.5 w-3.5" />Add
        </Button>
      }
    />
  );

  const headerActions = (
    <>
      {staleCount > 0 && (
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-amber-800 hover:text-amber-800 dark:text-amber-300 dark:hover:text-amber-300"
          aria-pressed={showingStale}
          onClick={() => setStaleOnly(!showingStale)}
        >
          {showingStale ? "Show all" : `${staleCount} stale`}
        </Button>
      )}
      {addDialog}
    </>
  );

  return (
    <div ref={listRef} className="space-y-3">
      {/* The trigger renders in the header row that NAMES this list, which is
          a DOM node SectionRenderer owns -- so it gets there by portal rather
          than by moving the add logic up to meet it.
          When there is no slot, it renders inline, at the top of the list
          body, exactly where it used to be. That is not dead code: a nested
          child list gets no slot (its parent claimed the section header), and
          ListRenderer is rendered on its own throughout its test file. */}
      {headerSlot ? (
        createPortal(headerActions, headerSlot)
      ) : (
        <div className="flex items-center justify-end gap-2">{headerActions}</div>
      )}

      {/* Six rows or fewer need no filter: the box is chrome with nothing to
          do, and the eye beats it. Counts TOTAL items, not filtered ones, so
          the box does not vanish from under the cursor as a query narrows the
          list past the threshold.

          Keep the box mounted whenever a query is active, even if it filtered
          every row out of existence -- otherwise deleting the last match(es)
          unmounts the only control that can clear `query`, stranding the user
          on an empty state that tells them to "clear the search" with nothing
          left to clear it with. The threshold makes that reachable a second
          way: delete a seventh row while a query is live. */}
      {/* Search takes the row; the filters are one icon at its end, whose
          menu holds every facet. A dropdown per facet took two fifths of the
          row to say "All". The icon is tinted, and dotted, while any filter
          is on, so a narrowed list never looks like the whole one. */}
      <div className={`${showSearch || hasRowControls ? "flex" : "hidden"} items-center gap-2`}>
      {showSearch && (
        <Input
          type="search"
          aria-label="Search"
          placeholder="Search…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-9 min-w-0 flex-1"
        />
      )}

      {hasRowControls && (
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {/* Facets: display-only row filters. Each entry in node.facets names
            an enum storage key; `facetOptions` above resolves that field's
            option set, and a field with no resolvable options is skipped --
            a group with zero real values would only ever offer "All". "All"
            leads every group so the way back is always there; the mapping
            back to `undefined` (== no filter on this field) happens in
            onValueChange, never stored, never threaded through onItems. */}
        {facetFields.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                title="Filter"
                aria-label={facetsActive ? `Filter, ${activeFacets} on` : "Filter"}
                className={`relative h-9 w-9 shrink-0 ${
                  facetsActive
                    ? "border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary"
                    : "text-muted-foreground"
                }`}
              >
                <FunnelIcon className="h-4 w-4" />
                {facetsActive && (
                  <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {facetFields.map((f, i) => (
                <Fragment key={f}>
                  {i > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel>{fieldLabel(meta, f).text}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    aria-label={`Filter by ${f.replace(/_/g, " ")}`}
                    value={facetValues[f] ?? "All"}
                    onValueChange={(v) =>
                      setFacetValues((prev) => ({ ...prev, [f]: v === "All" ? undefined : v }))
                    }
                  >
                    {["All", ...facetOptions(f)].map((v) => (
                      <DropdownMenuRadioItem key={v} value={v} className="capitalize">
                        <ValueIcon value={v} className="h-3.5 w-3.5" />
                        {v.replace(/_/g, " ")}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </Fragment>
              ))}
              {facetsActive && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setFacetValues({})}>Clear filters</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {/* Order, beside the filters and the count they all feed. Two options
            and no empty state, which is why this is a plain Select rather than
            EnumControl: both of EnumControl's shapes offer a way back to "no
            value" (segmented clears on active-click, the dropdown grows a
            Clear item), and a list is always in SOME order. */}
        {sortField && (
          <div className="flex items-center gap-1.5">
            <Label htmlFor={sortId} className="text-xs font-medium text-muted-foreground">
              Sort
            </Label>
            <Select value={sortValue} onValueChange={setSortDir}>
              <SelectTrigger id={sortId} className="h-9 w-auto min-w-[130px] gap-2">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="desc">Newest</SelectItem>
                <SelectItem value="asc">Oldest</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}

      </div>
      )}
      </div>

      {/* Feedback on what the search and filters did ("2 of 7"), under them
          and against the right edge, beneath the filter icon.
          Only while something is filtering: unfiltered, the rows themselves
          say how long the list is, and "3 entries" over every list was the
          most repeated line in the editor. */}
      {(q || facetsActive) && (
        <div className="text-right text-sm text-muted-foreground">
          {visible.length} of {items.length} {items.length === 1 ? "entry" : "entries"}
        </div>
      )}

      {suggestions.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">
            Suggested (tap to add)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {suggestions
              .filter((s) => !existingTitles.has(s.toLowerCase()))
              .map((s) => (
                <button key={s} type="button"
                  onClick={() => addItem({ [titleField]: s })}
                  className={`rounded-sm border border-input bg-background px-3 py-1 text-xs text-muted-foreground hover:bg-muted/50 ${FOCUS_RING}`}>
                  + {s}
                </button>
              ))}
          </div>
        </div>
      )}

      {pinnedField && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">
            {pinned.title}
          </p>
          {pinnedIdx === -1 ? (
            <EmptyState>{pinned.empty}</EmptyState>
          ) : (
            <div className="rounded-md border border-primary/40 bg-primary/[0.03]">
              {renderRow(pinnedIdx)}
            </div>
          )}
        </div>
      )}

      {visible.length === 0 ? (
        <EmptyState>
          {q ? (
            "No matches. Clear the search to see everything."
          ) : facetsActive ? (
            "No matches. Clear a filter to see everything."
          ) : (
            // A genuinely empty list, which is where a new user starts. The
            // only way in used to be the small outline Add button up in the
            // header, while this panel -- the thing they are actually looking
            // at -- told them to "tap a suggestion". Only `aesthetics` ships
            // any suggestions, so for every other pack that sentence pointed
            // at nothing and the panel offered no way forward at all.
            //
            // So the call to action lives here, where the eye already is, and
            // the suggestion wording appears only when there is something to
            // tap. This is a plain button rather than a second DialogTrigger
            // because Radix requires a trigger to sit inside its Dialog, and
            // this panel is a sibling of the header that owns it -- opening
            // via the same state the trigger sets keeps one dialog and one
            // draft-seeding path.
            <div className="space-y-3">
              <p>
                {suggestions.length > 0
                  ? "Nothing here yet. Add one, or tap a suggestion below."
                  : "Nothing here yet."}
              </p>
              <Button size="sm" onClick={openAdd}>
                <PlusIcon className="h-4 w-4" />
                Add {addLabel}
              </Button>
            </div>
          )}
        </EmptyState>
      ) : (
        <div className="rounded-md border">
          {visible.map(renderRow)}
        </div>
      )}
    </div>
  );

  // One row. Named rather than inline so the pinned block above renders the
  // SAME thing the list does -- a second copy would drift the moment either
  // gained a control. Declared after the return because function declarations
  // hoist, which keeps 130 lines of JSX where they already were.
  function renderRow(idx) {
    const item = items[idx];
    // Only the fields this row actually carries a value for -- a blank line
    // labelled "timestamp" is worse than no line.
    // Anything under the title on a phone? Without it the row is one line
    // and centres like one.
    const present = (f) => item[f] != null && item[f] !== "";
    const stale = isStale(item);
    const record = item.id ? provenance?.entries?.[item.id] : undefined;
    const highlightOn = Boolean(provenance?.highlight);
    const aiHighlight = highlightOn && isAiOrImported(record);
    const provTag = highlightOn && record ? provenanceTag(record) : null;
    const hasMeta =
      stale ||
      displayFields.some((f) => f !== sortField && present(f)) ||
      countBadges.some((f) => Array.isArray(item[f]) && item[f].length > 0) ||
      badges.some((b) => item[b]);
    // Only what the row above does not already show in full: a date on the
    // row is never cut, so "Added date" once there and again here was the
    // same line twice. A text value truncates on the row, and the ordering
    // date drops its time on a phone, so those stay -- unless the body has
    // an input for it, which shows it whole: an opened person read
    // "Relationship" on the row, in the body, and in its own box.
    const bodyDisplayFields = displayFields.filter((f) => {
      if (item[f] == null || item[f] === "" || bodyEditFields.includes(f)) return false;
      const dated = ["date", "datetime"].includes(formats[f]) || ISO_DATE.test(String(item[f]));
      if (!dated) return true;
      return f === sortField && Boolean(displayParts(item[f], formats[f]).time);
    });
    return (
            // Keyed by the row's stored index, not its id or title: every
            // writer here (updateItem, updateItemAt, removeItem, and
            // expanded's own add/remove index shifting) already addresses
            // rows by that same index, so it is the identity the component
            // actually uses. All three reference child lists
            // (project_reference, domain_reference, mental_tab_reference)
            // are permanently id-less -- none are in any manifest's
            // id_lists -- as is any row addItem has just written and every
            // knowledge-entity row in `domains` before the next save. Keying
            // on `item[titleField]` instead remounted the row (and its input
            // DOM node) on every keystroke of a title edit, since the key
            // changed along with the value being typed.
            <div key={idx} data-row-idx={idx}
              data-provenance={aiHighlight ? "ai" : undefined}
              className={`border-b border-border transition-colors duration-medium last:border-b-0 ${
                idx === flashIdx ? "bg-primary/5" : ""
              } ${aiHighlight ? "bg-clay-tint shadow-[inset_2px_0_0_var(--clay)]" : ""}`}>
              {/* items-start, not items-center: on a phone the title and the
                  badges are two stacked lines, and centring would float the
                  chevron and the buttons against the middle of a two-line
                  block. From `sm` up the inner div goes back to one row and
                  everything lines up as before. coarse:py-3 makes a one-line
                  row, which the whole of is the tap target, 44px on touch. */}
              <div className={`flex cursor-pointer ${hasMeta ? "items-start" : "items-center"} gap-2 px-3 py-2.5 hover:bg-muted/40 sm:items-center coarse:py-3`}
                onClick={() => setExpanded({ ...expanded, [idx]: !expanded[idx] })}>
                {/* The row opens from anywhere on it with a mouse, but only a
                    real button is reachable by Tab and announced as
                    expandable. Its click bubbles to the row's handler, so
                    Enter and Space toggle through the same path. Pin and
                    "..." stay siblings: a button inside a button is invalid,
                    and their own stopPropagation keeps them from toggling. */}
                <button type="button" aria-expanded={!!expanded[idx]}
                  className={`flex min-w-0 flex-1 ${hasMeta ? "items-start" : "items-center"} gap-2 rounded-sm text-left sm:items-center ${FOCUS_RING}`}>
                <CaretDownIcon className={`${hasMeta ? "mt-0.5" : ""} h-4 w-4 shrink-0 text-muted-foreground transition-transform sm:mt-0 ${expanded[idx] ? "" : "-rotate-90"}`} />
                {/* The badges used to sit beside the title in one row, and on a
                    375px screen a source chip plus a timestamp chip left the
                    title nothing to truncate into -- entries were unreadable,
                    which is the one thing a collapsed row has to do. `min-w-0`
                    is what lets `truncate` work at all inside a flex child. */}
                <span className="block min-w-0 flex-1 sm:flex sm:items-center sm:gap-2">
                {/* Whole on a phone, wrapping: cut to one line there, "Hold a
                    conversation in French…" was all a goal ever said, and the
                    row had no other way to read it short of opening it. */}
                <span className="block break-words text-sm font-medium sm:truncate">{item[titleField]}</span>
                <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 empty:hidden sm:mt-0 sm:flex-1 sm:flex-nowrap">
                  {provTag && (
                    <Badge variant={provTag.variant} mark className="gap-1 text-[11px] leading-[1.3]">
                      {provTag.label}
                    </Badge>
                  )}
                  {stale && (
                    // Dashed and with a clock, so it never reads as the
                    // amber Paused chip it can sit beside.
                    <Badge variant="outline" className="gap-1 border-dashed border-amber-300 text-xs font-medium text-amber-800 dark:border-amber-800 dark:text-amber-300">
                      <ClockIcon className="h-2.5 w-2.5" aria-hidden="true" />
                      Stale
                    </Badge>
                  )}
                  {/* Plain text with its label, not a mono pill: a bare
                      "2025-09-20" chip never said whether it was a start, an
                      end or a last edit. */}
                  {/* Dates only: text says what it is ("Colleague at Northgate"),
                      and "Relationship" in front of every person was noise. A
                      text value truncates rather than pushing the row wide. */}
                  {displayFields
                    .filter((f) => f !== sortField && item[f] != null && item[f] !== "")
                    .map((f) => {
                      // By format, or by value: `added_date` declares no
                      // format and still holds a bare "2025-09-20".
                      const dated = ["date", "datetime"].includes(formats[f]) || ISO_DATE.test(String(item[f]));
                      return (
                        <span key={f} data-row-meta className={`${dated ? "whitespace-nowrap" : "min-w-0 truncate"} text-xs tabular-nums text-muted-foreground first-letter:uppercase`}>
                          {dated && <>{fieldLabel(meta, f).text}{" "}</>}
                          <span className="text-foreground/80">{formatDisplay(item[f], formats[f])}</span>
                        </span>
                      );
                    })}
                  {/* count_badges: opt-in "N <field>" chips for array-valued
                      storage keys, e.g. "3 references". Read-only, like
                      display_fields above -- no control renders for these in
                      the expanded row beyond whatever detail_fields
                      independently declares. A field that is absent, empty,
                      or not an array renders no badge at all: a "0 x" chip on
                      every row that has never used a feature is noise, not
                      information, and a non-array value here must not throw
                      on `.length`. Singularised by trimming a trailing "s"
                      only at count 1 -- good enough for every field this wave
                      actually names (references/tags/highlights); a plural
                      that doesn't just add "s" (e.g. an irregular noun) would
                      read oddly singular, but no such field exists yet. */}
                  {countBadges
                    .filter((f) => Array.isArray(item[f]) && item[f].length > 0)
                    .map((f) => {
                      const n = item[f].length;
                      const label = f.replace(/_/g, " ");
                      return (
                        <span key={`count:${f}`} data-row-meta className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                          {n} {n === 1 ? label.replace(/s$/, "") : label}
                        </span>
                      );
                    })}
                  {badges.filter((b) => item[b]).map((b) => {
                    const value = String(item[b]);
                    const chip = VALUE_META[value]?.chip;
                    return (
                      <Badge
                        key={b}
                        variant={chip ? "outline" : "secondary"}
                        className={`gap-1 text-xs font-medium ${chip || ""}`}
                      >
                        <ValueIcon value={value} className="h-2.5 w-2.5" />
                        {value.replace(/_/g, " ")}
                      </Badge>
                    );
                  })}
                </span>
                </span>
                {/* The field the list is ordered by sits against the right
                    edge, value only: a timeline reads down that column, and
                    the Sort control above already says what it is. */}
                {sortField && item[sortField] != null && item[sortField] !== "" && (
                  <span data-row-sort-value className="shrink-0 self-center whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                    {/* Date only on a phone, so the topic keeps the width. */}
                    {(() => {
                      const { date, time } = displayParts(item[sortField], formats[sortField]);
                      if (!time) return date;
                      return (
                        <>
                          <span className="sm:hidden">{date}</span>
                          <span className="hidden sm:inline">{date}, {time}</span>
                        </>
                      );
                    })()}
                  </span>
                )}
                </button>
                {pinnedField && (
                  <Button variant="ghost" size="icon"
                    className={`h-7 w-7 shrink-0 ${
                      idx === pinnedIdx
                        ? "text-link hover:text-link"
                        : "text-muted-foreground hover:text-link"
                    }`}
                    aria-label={
                      idx === pinnedIdx
                        ? `${item[titleField] || "Untitled entry"} is ${pinned.noun}`
                        : `Make ${item[titleField] || "Untitled entry"} ${pinned.noun}`
                    }
                    aria-pressed={idx === pinnedIdx}
                    disabled={idx === pinnedIdx}
                    onClick={(e) => { e.stopPropagation(); promote(idx); }}>
                    <StarIcon className={`h-3.5 w-3.5 ${idx === pinnedIdx ? "fill-current" : ""}`} />
                  </Button>
                )}
                <DropdownMenu>
                  {/* stopPropagation because this trigger sits INSIDE the row
                      header, whose own onClick toggles `expanded` -- opening a
                      menu must not also expand the row. The menu content needs
                      no such guard: it is portalled out of this subtree. */}
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0"
                      aria-label={`More actions for ${item[titleField] || "Untitled entry"}`}
                      onClick={(e) => e.stopPropagation()}>
                      <DotsThreeIcon className="h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => removeItem(idx)}>
                      <TrashIcon className="h-3.5 w-3.5" />
                      Remove
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {expanded[idx] && (
                <>
                {/* px-9 aligns detail fields under the row title (px-3 + a
                    16px chevron + an 8px gap). That indent is worth 72px of a
                    375px screen, which is most of why an enum control had
                    nowhere to go -- so it only applies from sm up. */}
                {/* Read-only machine-written values, shown in the body and not
                    only as a collapsed-row chip. The chip is a glance; the body
                    is where you go to read an entry, and a learning entry whose
                    only timestamp was a chip lost the time of day entirely
                    whenever that chip rendered a date-shaped value. Same
                    formatter as the chip, so the two never disagree. */}
                {bodyDisplayFields.length > 0 && (
                  <div className="flex flex-wrap gap-x-6 gap-y-1 px-4 pb-2 sm:px-9">
                    {bodyDisplayFields.map((f) => (
                      <div key={f}>
                        <Label className="text-xs">
                          {fieldLabel(meta, f).text}
                        </Label>
                        <p className="text-xs tabular-nums text-muted-foreground">
                          {formatDisplay(item[f], formats[f])}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
                <div className="grid gap-3 px-4 pb-3 sm:grid-cols-2 sm:px-9">
                  {bodyEditFields.map((f) => (
                    <div key={f} className={needsFullRow(f) ? "sm:col-span-2" : ""}>
                      <Label className="headline-3">
                        {fieldLabel(meta, f).text}
                      </Label>
                      <ScalarField
                        field={f}
                        value={item[f]}
                        meta={meta}
                        customValue={item[`custom_${f}`]}
                        onChange={(v) =>
                          updateItem(idx, v !== "other"
                            ? { [f]: v, [`custom_${f}`]: undefined }
                            : { [f]: v })
                        }
                        onCustomChange={(v) => updateItem(idx, { [`custom_${f}`]: v })}
                      />
                    </div>
                  ))}
                </div>
                {/* Block fields, dispatched through the same seam the section
                    root uses -- but bound to THIS item: the block's `path` is
                    `[field.name]` and resolves against `item`, and its writes go
                    back through `updateItemAt(idx, ...)`. `idx` is the row's own
                    stored index (from `visible`), never a display position:
                    `order` and `visible` mean the row on screen is not the row
                    at that array position.

                    This is what v1 spelled as a nested `children` array, and the
                    reason v2 does not: a child bound against the ROW while a
                    group's children bound against the SECTION ROOT, from the
                    same key. As a field inside `element.fields` there is only
                    one reading available -- an array-valued key ON this row --
                    which is exactly what `updateItemAt` writes. */}
                {/* A block list is a descendant of THIS one, so it would
                    otherwise read the very header slot this list just claimed
                    and portal its own Add up there too -- two triggers in the
                    section header, none beside the block's rows. Handing
                    descendants `null` sends a block list down the inline
                    branch, which is where a nested Add belongs: its own
                    heading is a Label inside the row, not a section header. */}
                <HeaderActionSlotContext.Provider value={null}>
                {blocks.map((field, ci) => {
                  // A field's `name` is required and its `type` decides the kind,
                  // so unlike a hand-authored v1 child there is no such thing
                  // here as a block with no path or an unsupported kind -- see
                  // blockNode in elementShape.js. That means renderNode's own
                  // guards (a missing/empty path, an unsupported kind) can never
                  // fire on a node THIS FUNCTION builds -- `child.kind` is always
                  // "list" or "strings" and `child.path` is always the field's
                  // own required, non-empty `name` -- so there is no `if
                  // (!rendered) return null` here to bail out of; a block is
                  // rejected only if renderNode's rules change under it.
                  const child = blockNode(field);
                  const rendered = renderNode({
                    node: child,
                    value: getAt(item, child.path),
                    onValue: (next) => updateItemAt(idx, child.path, next),
                    entities,
                    packKey,
                    onShowConfirmation,
                  });
                  return (
                    <div
                      key={`${ci}:${child.path.join(".")}`}
                      data-ui-node={child.title}
                      className="space-y-2 px-4 pb-3 sm:px-9"
                    >
                      {/* The heading row keeps its flex wrapper even though it
                          now holds one child: a field descriptor carries no
                          `info` -- the dialog belongs to a NODE, and a v1 child
                          could hold one where a block field cannot -- so the
                          InfoButton that sat here always rendered null for every
                          child in every shipped pack, and there is nothing left
                          for it to draw. */}
                      {/* No `capitalize` on a block heading, and there is no
                          conditional to make: `blockNode` sets `title` from the
                          field's `label`, and `isBlockField` requires a label to
                          be a block at all -- so this string is ALWAYS authored
                          copy and never a derived name. This is the site that
                          actually rendered learning_log's "Follow-up items" as
                          "Follow-Up Items"; see fieldLabel. */}
                      {child.title && (
                        <div className="flex items-center gap-1.5">
                          <Label className="text-xs">{child.title}</Label>
                        </div>
                      )}
                      {rendered}
                    </div>
                  );
                })}
                </HeaderActionSlotContext.Provider>
                <EntryOrigin id={item.id} title={item[titleField]} />
                </>
              )}
            </div>
    );
  }
}
