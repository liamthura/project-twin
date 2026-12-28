"""
Postgres-backed persona data store, scoped to the current request's user via
db.current_user_id. Replaces the old per-file-on-disk storage in main.py and
server.py; keeps the same "load whole blob / save whole blob" shape those
callers already expect.
"""

import copy
import json
import logging
import re
import uuid
from datetime import date, datetime, timezone

import db
import sections

VALID_FILES = list(sections.SECTION_REGISTRY)

FILE_MAP = {name: f"{name}.json" for name in VALID_FILES}


def generate_entity_id(prefix: str) -> str:
    """Stable, machine-readable ID for a persona entity, e.g. 'hobby_3f9a21c4'."""
    return f"{prefix}_{uuid.uuid4().hex[:8]}"


def _assign_ids(file_type: str, data: dict) -> dict:
    """Give every object in a designated list a stable `id` if it lacks one.
    Uses setdefault, so existing IDs are never rewritten. The id-carrying lists
    come from the section registry."""
    if not isinstance(data, dict):
        return data
    spec = sections.SECTION_REGISTRY.get(file_type)
    if spec is None:
        return data
    for list_key, prefix in spec.id_lists:
        items = data.get(list_key)
        if isinstance(items, list):
            for item in items:
                if isinstance(item, dict):
                    item.setdefault("id", generate_entity_id(prefix))
    return data


def _name_keys() -> frozenset:
    """Stored keys that NAME a row, collected from every shipped manifest.

    Derived rather than listed: `role: "title"` is already the manifest's answer
    to "which field names this row", and a hardcoded set would go stale the next
    time a pack lands. Not taken from the derived contract's `identifier`, which
    reports an input spelling where a field has one -- `domain_reference`
    identifies as `ref_name` and stores `name`.
    """
    keys = set()

    def walk(nodes):
        for node in nodes:
            for f in (node.get("element") or {}).get("fields") or []:
                if f.get("role") == "title":
                    keys.add(f["name"])
                # A `list`/`strings` FIELD carries an `element` of the same
                # shape as a node's, so a nested row's title comes out of the
                # same branch rather than a second one.
                if f.get("element"):
                    walk([f])
            walk(node.get("sections") or [])

    for meta in sections.PACK_META.values():
        walk(meta["sections"])
    return frozenset(keys)


NAME_KEYS = _name_keys()


def _trim_names(value) -> None:
    """Strip whitespace around every row name in the blob, in place, at any depth.

    A name is an identifier: server.find_in_array matches on it, so a stored
    "iPhone " is a row no client can address by the name its user sees. Done
    here because save() is the only write both the editor and the MCP branches
    reach -- trimming in either one alone would leave the other able to store an
    unaddressable row.

    Only names. Whitespace inside a notes field can be deliberate, and nothing
    looks a row up by its notes.
    """
    if isinstance(value, dict):
        for key, inner in value.items():
            if key in NAME_KEYS and isinstance(inner, str):
                value[key] = inner.strip()
            else:
                _trim_names(inner)
    elif isinstance(value, list):
        for inner in value:
            _trim_names(inner)


def _normalize(file_type: str, data: dict) -> dict:
    """Legacy-format migration, ported verbatim from main.py's read_json_file.

    Operates on `data` (a blob already loaded from Postgres) instead of a
    locally-scoped dict read from disk. Current data is already migrated, but
    this stays a safety net for older backups/imports.
    """
    # Normalize legacy profile language entries (strings -> objects with fluency)
    if file_type == "profile":
        # Phase 6 (consolidation): `contact.github` and `contact.linkedin` are
        # bare handles from an older shape, duplicating entries that now live in
        # `contact.links` as {label, url}. Nothing has rendered them since the
        # links list arrived, and no ui node binds them.
        #
        # Folded rather than popped outright: a record whose handle has NO
        # matching link would otherwise lose it silently. The link is added only
        # when no existing entry already points at that profile -- compared on
        # the handle appearing in the url, so a link stored with or without
        # https:// or a trailing slash still counts as present.
        contact = data.get("contact")
        if isinstance(contact, dict):
            links = contact.setdefault("links", [])
            if isinstance(links, list):
                for key, label, base in (("github", "Github", "https://github.com/"),
                                         ("linkedin", "LinkedIn", "https://linkedin.com/in/")):
                    handle = contact.get(key)
                    if not isinstance(handle, str) or not handle.strip():
                        contact.pop(key, None)
                        continue
                    handle = handle.strip()
                    already = any(
                        isinstance(l, dict) and handle.lower() in (l.get("url") or "").lower()
                        for l in links
                    )
                    if not already:
                        links.append({"url": f"{base}{handle}", "label": label})
                    contact.pop(key, None)

        languages = data.get("languages_spoken", [])
        if languages and isinstance(languages[0], str):
            data["languages_spoken"] = [
                {"name": lang, "fluency": "conversational"}
                for lang in languages
            ]

        # Migrate education from object to array if needed
        education = data.get("education", {})
        if isinstance(education, dict) and education:
            # Old format was a single education object
            data["education"] = [{
                "institution": education.get("university", ""),
                "degree_level": education.get("degree_level", ""),
                "field_of_study": education.get("major", ""),
                "start_year": "",
                "end_year": education.get("graduation_year", ""),
                "status": "completed",
                "coursework": education.get("coursework", []),
                "clubs": education.get("clubs", []),
                "highlights": [],
            }]
        elif isinstance(education, list):
            # Ensure all education entries have highlights field
            for edu in education:
                if isinstance(edu, dict):
                    edu.setdefault("highlights", [])
                    # Phase 6 (consolidation): `coursework` and `clubs` are
                    # lists of OBJECTS -- {"name", "topics"} and {"name",
                    # "activities_involved"} -- which is what the editor has
                    # always written and read. Until wave 6 `execute_modify`
                    # appended a bare STRING into the same lists, so a record
                    # touched by an AI client holds a mix of both shapes. The
                    # renderer maps over these and reads `.name`, so a stray
                    # string renders as a blank row -- and the pre-wave-6
                    # chip control threw outright on an object.
                    #
                    # Coerced on read rather than migrated in place: this only
                    # ever widens a string into the object that already
                    # represents it, so it is lossless and idempotent. The
                    # string becomes the name; its nested list starts empty,
                    # which is exactly what the string carried.
                    for key, nested in (("coursework", "topics"),
                                        ("clubs", "activities_involved")):
                        entries = edu.get(key)
                        if not isinstance(entries, list):
                            continue
                        edu[key] = [
                            {"name": e, nested: []} if isinstance(e, str)
                            else e
                            for e in entries
                        ]
        else:
            data["education"] = []

        contact = data.get("contact", {})
        # Convert single email string -> emails array
        if isinstance(contact, dict):
            email_value = contact.get("email")
            if email_value and not contact.get("emails"):
                contact["emails"] = [{
                    "address": email_value,
                    "purpose": "primary"
                }]
                contact.pop("email", None)

            # Ensure emails list exists
            contact.setdefault("emails", [])

            # Normalize links if stored as list of strings
            links = contact.get("links", [])
            if links and isinstance(links, list) and links and isinstance(links[0], str):
                contact["links"] = [
                    {"label": f"Link {i+1}", "url": url}
                    for i, url in enumerate(links)
                ]

            contact.setdefault("links", [])
            data["contact"] = contact

        # Phase 2 (goals pack): these lists moved to the goals section; strip
        # them so old backups/imports can't resurrect invisible orphan keys.
        data.pop("career_aspirations", None)
        data.pop("goals_and_careers", None)
    if file_type == "projects":
        projects = data.get("projects", [])
        if isinstance(projects, list):
            for project in projects:
                if isinstance(project, dict):
                    # migrate legacy tech_stack -> tags
                    if "tags" not in project and "tech_stack" in project:
                        project["tags"] = project.get("tech_stack", [])
                        project.pop("tech_stack", None)
                    project.setdefault("tags", [])
                    project.setdefault("references", [])
                    project.setdefault("notes", "")
                    project.setdefault("highlights", [])
        # Legacy top_of_mind entries were bare strings. Two consumers coerce
        # them on read and therefore hid the problem -- execute_modify
        # (server.py's get_idea_text) and ProjectsEditor.jsx -- but nothing
        # else does: _assign_ids below skips non-dicts so a string entry never
        # gets an `id`, search_index skips id-less entries so it is
        # unsearchable, the staleness advisory (server.py) skips it, and a
        # generic list renderer keyed on `idea` shows a row with no reachable
        # content. Coercing here, on load, repairs every consumer at once
        # rather than the one that happens to render.
        #
        # Idempotent, like every other case in this function: a dict entry is
        # returned untouched, so re-normalising an already-normalised blob is
        # a no-op. Only `idea` is written -- `note` is genuinely absent on a
        # legacy entry, and inventing `note: ""` would be a value the user
        # never entered (and one ListRenderer.updateItem deletes on the first
        # edit anyway, producing a spurious diff).
        top_of_mind = data.get("top_of_mind")
        if isinstance(top_of_mind, list):
            data["top_of_mind"] = [
                {"idea": entry} if isinstance(entry, str) else entry
                for entry in top_of_mind
            ]
        # Phase 5 (consolidation): current_learning folds into goals (type=learning);
        # strip it so old backups/imports can't resurrect an invisible orphan key.
        data.pop("current_learning", None)
    if file_type == "knowledge":
        domains = data.get("domains", [])
        if isinstance(domains, list):
            for domain in domains:
                if isinstance(domain, dict):
                    domain.setdefault("references", [])
        mental_tabs = data.get("mental_tabs", [])
        if isinstance(mental_tabs, list):
            for tab in mental_tabs:
                if isinstance(tab, dict):
                    tab.setdefault("references", [])
                    # Legacy mental tabs stored their name under `topic`.
                    # Nothing has written that key since the rename to
                    # `title`, but four places in server.py still READ it as a
                    # fallback -- the add-time dedupe, the update lookup, the
                    # remove lookup, and mental_tab_reference's parent lookup
                    # -- and those fallbacks are what hid the problem, exactly
                    # as get_idea_text hid the bare-string top_of_mind entries
                    # above. Everything that does NOT fall back sees a tab
                    # with no name at all: get_context's title, and a generic
                    # list renderer keyed on `title`, which shows a blank row
                    # and then -- on the first edit -- writes a `title`
                    # alongside the orphaned `topic`, leaving one entry with
                    # two names and no rule about which wins.
                    #
                    # Backfilling here repairs every consumer at once, and is
                    # read-neutral by construction: each of those four sites
                    # already computes `title or topic`, so after the backfill
                    # they compute the same value from the first branch.
                    #
                    # `topic` is deliberately NOT popped. Where the two keys
                    # differ (title present, topic present) the entry is
                    # addressable over MCP by either name today, and dropping
                    # one would remove an address rather than add one -- so
                    # this only ever ADDS a key, never removes or overwrites.
                    # setdefault is not enough: a tab carrying `title: ""` is
                    # just as nameless as one carrying no title at all.
                    #
                    # Read-neutral does NOT mean collision-neutral. All four
                    # fallback sites resolve by `title` first via
                    # find_in_array, which compares case-insensitively
                    # (item.get(id_field, "").lower() == identifier.lower())
                    # and returns the FIRST match. If some other tab already
                    # has that same title, backfilling this one would give
                    # two tabs an identical title, and being earlier or later
                    # in the list would silently decide which one every
                    # title-keyed lookup (including a remove) resolves to --
                    # exactly the divergence from yesterday's behaviour this
                    # normalisation must not introduce. So: skip the backfill
                    # when the candidate title collides, case-insensitively,
                    # with another tab's title as it currently stands. The
                    # tab keeps rendering blank -- reachable only via `topic`
                    # -- rather than taking over another entry's identity.
                    #
                    # "As it stands" deliberately includes a title backfilled
                    # earlier in this same pass, not just titles that existed
                    # before _normalize ran: since the list is scanned and
                    # mutated in order, two tabs that both carry only
                    # {topic: "X"} would otherwise both backfill to the same
                    # title in one pass, recreating the identical hazard this
                    # guard exists to prevent. Instead the earlier tab claims
                    # the title and the later one collides with it, exactly
                    # as it would against a pre-existing title -- and stays
                    # collided on every later pass, since the earlier tab's
                    # title is no longer a backfill candidate itself.
                    if not tab.get("title") and tab.get("topic"):
                        candidate = tab["topic"]
                        collides = any(
                            other is not tab
                            and isinstance(other, dict)
                            and (other.get("title") or "").lower() == candidate.lower()
                            for other in mental_tabs
                        )
                        if not collides:
                            tab["title"] = candidate
        # Phase 5 (consolidation): proficiency_levels retired; strip it so old
        # backups/imports can't resurrect an invisible orphan key.
        data.pop("proficiency_levels", None)
    if file_type == "preferences":
        if isinstance(data, dict):
            # Phase 5 (consolidation): dislikes moved into likes_dislikes
            # (stance-tagged); strip it so old backups/imports can't
            # resurrect an invisible orphan key.
            data.pop("dislikes", None)
            # Phase 6 (consolidation): `coding` held a single `editor` key that
            # duplicates an entry in `code_style.tools`. Folded into that list
            # when absent, so a record whose editor is not already listed keeps
            # it, then dropped.
            coding = data.get("coding")
            if isinstance(coding, dict):
                editor = coding.get("editor")
                if isinstance(editor, str) and editor.strip():
                    tools = data.setdefault("code_style", {}).setdefault("tools", [])
                    if isinstance(tools, list):
                        # Compared without spaces or case so "VSCode" recognises
                        # an existing "VS Code" rather than adding a near-twin.
                        squashed = {t.replace(" ", "").lower() for t in tools if isinstance(t, str)}
                        if editor.replace(" ", "").lower() not in squashed:
                            tools.append(editor.strip())
                data.pop("coding", None)

            # Phase 6 (consolidation): `work_preferences` held three keys that
            # each belong somewhere that already existed.
            wp = data.get("work_preferences")
            if isinstance(wp, dict):
                # `project_approach` ("iterative, MVP first then enhance") is
                # the same class of statement as learning_style.preferred,
                # which already carries "learning by building" and
                # "incremental complexity".
                approach = wp.get("project_approach")
                if isinstance(approach, str) and approach.strip():
                    pref = data.setdefault("learning_style", {}).setdefault("preferred", [])
                    if isinstance(pref, list) and approach.strip() not in pref:
                        pref.append(approach.strip())
                    wp.pop("project_approach", None)
                # `timezone` is left alone: profile.location already implies
                # it, so it earns no control of its own. Not popped either --
                # a record whose location is vague or absent would lose the
                # only explicit copy, and an unbound key costs a line of JSON.
                #
                # `best_productivity_time` duplicates lifestyle.wellness.
                # energy_peaks, which is a RICHER list in a DIFFERENT section --
                # and _normalize only ever sees one section's blob, so it
                # cannot be folded here. Left in place rather than dropped:
                # deleting it without a home is data loss, and an unbound key
                # costs nothing but a line of JSON.
                if not wp:
                    data.pop("work_preferences", None)

            # Phase 6 (consolidation): `response_format` was five booleans,
            # which can only say yes or no to five fixed ideas. Real preferences
            # are more specific than that ("code blocks for anything over three
            # lines"), so it becomes a free-text list like work highlights.
            #
            # Only the TRUE keys carry over: a list of wants has no way to
            # express "explicitly off", and a false boolean was already the
            # same as absent for every reader of this key.
            rf = data.get("response_format")
            if isinstance(rf, dict):
                data["response_format"] = [
                    key.replace("_", " ")
                    for key, on in rf.items()
                    if on is True
                ]

            # `design` is deliberately NOT dropped here. It duplicates the
            # aesthetics pack, which holds the same material split by domain,
            # stance-tagged, and able to express the "avoid" list `design` had
            # no room for -- so it should end up there. But _normalize only
            # ever sees ONE section's blob, and cannot check whether that pack
            # is in use, let alone move prose into it. Popping blind would
            # destroy the only copy for anyone who never adopted aesthetics.
            #
            # So it is unbound from the preferences UI (wave 6) and left in
            # storage, and moving it is a one-off migration rather than a
            # read-time normalisation.
            # Migrate old flat communication structure to new nested structure
            if "communication" in data:
                comm = data["communication"]
                # Check if it's the old flat format (has "tone" at top level but no "default")
                if isinstance(comm, dict) and "tone" in comm and "default" not in comm:
                    # Migrate to new nested format
                    data["communication"] = {
                        "default": {
                            "tone": comm.get("tone", ""),
                            "detail_level": comm.get("detail_level", ""),
                            "locale": comm.get("locale", "British English")
                        },
                        "mood_overrides": []
                    }
            else:
                data["communication"] = copy.deepcopy(
                    sections.SECTION_REGISTRY["preferences"].default["communication"]
                )
            # Phase 5 (consolidation): the retired PreferencesEditor wrote a
            # mood override's name under `when_feeling`; execute_modify has
            # always written `mood` (server.py:2247). The two never met, so a
            # UI-written override was invisible to every MCP lookup -- all of
            # which resolve on `o.get("mood", "").lower()`, meaning update and
            # remove could never find it and a second `add` for the same mood
            # silently duplicated it. In the other direction an AI-written
            # override had no `when_feeling` and the editor rendered it as
            # "Untitled mood".
            #
            # Backfilled here rather than fixed only forward, so overrides
            # already in a record become reachable. Exactly the shape of the
            # `mental_tab` topic -> title backfill above, and it carries the
            # same two rules for the same reasons:
            #
            #   - `when_feeling` is NOT popped. Where both keys exist the entry
            #     is addressable by either name today, and dropping one would
            #     remove an address rather than add one. This only ever ADDS.
            #   - Read-neutral is not collision-neutral. Every MCP site
            #     resolves by `mood` case-insensitively and takes the FIRST
            #     match, so backfilling a name another override already holds
            #     would let list position silently decide which entry a remove
            #     resolves to. So: skip when the candidate collides with
            #     another override's `mood` AS IT CURRENTLY STANDS -- which
            #     includes one backfilled earlier in this same pass, since the
            #     list is scanned and mutated in order and two overrides both
            #     carrying only {when_feeling: "X"} would otherwise both claim
            #     it. The earlier one claims it; the later stays collided on
            #     every later pass, reachable only via `when_feeling`.
            comm = data.get("communication")
            if isinstance(comm, dict):
                overrides = comm.get("mood_overrides")
                if isinstance(overrides, list):
                    for override in overrides:
                        if not isinstance(override, dict):
                            continue
                        if override.get("mood") or not override.get("when_feeling"):
                            continue
                        candidate = override["when_feeling"]
                        collides = any(
                            other is not override
                            and isinstance(other, dict)
                            and (other.get("mood") or "").lower() == candidate.lower()
                            for other in overrides
                        )
                        if not collides:
                            override["mood"] = candidate
    if file_type == "lifestyle":
        if isinstance(data, dict):
            # Phase 5 (consolidation): passions/curiosities folded into the
            # kind-tagged interests list; references was dormant/unused.
            # Strip them so old backups/imports can't resurrect invisible
            # orphan keys.
            data.pop("passions", None)
            data.pop("curiosities", None)
            data.pop("references", None)
            data.setdefault("wellness", {
                "sleep": {
                    "weekday": {"bedtime": "", "wakeup": ""},
                    "weekend": {"bedtime": "", "wakeup": ""}
                },
                "energy_peaks": [],
                "stress_triggers": []
            })
    if file_type == "learning_log":
        # Migrate existing entries to enhanced schema with IDs
        entries = data.get("entries", [])
        if isinstance(entries, list):
            import uuid
            from datetime import datetime as dt
            for entry in entries:
                if isinstance(entry, dict):
                    # Add ID if missing (for cross-referencing)
                    if "id" not in entry:
                        # Generate ID from timestamp or index
                        ts = entry.get("timestamp", "")
                        if ts:
                            try:
                                date_part = ts[:10].replace("-", "")
                            except:
                                date_part = dt.now().strftime("%Y%m%d")
                        else:
                            date_part = dt.now().strftime("%Y%m%d")
                        entry["id"] = f"learn_{date_part}_{uuid.uuid4().hex[:6]}"
                    # Ensure optional fields have proper defaults when accessed
                    # (don't add empty fields to keep data clean)
    return data


def load(file_type: str) -> dict:
    """Load one persona file for the current user, or its default."""
    if file_type not in VALID_FILES:
        return {"error": f"{file_type} not found"}
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        row = conn.execute(
            "select data from persona_data where user_id = %s and file_type = %s",
            (user_id, file_type),
        ).fetchone()
    if row is None:
        spec = sections.SECTION_REGISTRY.get(file_type)
        return copy.deepcopy(spec.default) if spec else {}
    return _normalize(file_type, row["data"])


# How many previous versions of each section to keep. Whole-section snapshots,
# so this is 20 copies of a section's JSON per section per user.
# ponytail: whole-section snapshots, move to jsonb diffs only if a section's
# blob ever gets big enough to notice.
HISTORY_KEEP = 20

# How many per-entity revisions to retain per (user_id, entity_id).
ENTITY_REVISIONS_KEEP = 50

# Strict ISO-8601 date or datetime pattern accepted for `as_of` queries.
_ISO_AS_OF_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$",
    re.IGNORECASE,
)

# Fields the write path stamps itself, so a change to them says nothing about
# what the caller actually did. Reporting "last_updated changed" on every single
# update would bury the one field that matters.
_BOOKKEEPING = frozenset({"last_updated", "added_date", "updated_at"})


def _entities_with_list_key(file_type: str, data: dict) -> dict[str, tuple[str, dict]]:
    """{entity_id: (list_key, entity)} for every id-bearing entity in a section blob."""
    spec = sections.SECTION_REGISTRY.get(file_type)
    if spec is None or not isinstance(data, dict):
        return {}
    found: dict[str, tuple[str, dict]] = {}
    for list_key, _prefix in spec.id_lists:
        for entity in data.get(list_key) or []:
            if isinstance(entity, dict) and entity.get("id"):
                found[entity["id"]] = (list_key, entity)
    return found


def _entities(file_type: str, data: dict) -> dict:
    """{entity_id: entity} for every id-bearing entity in a section blob.

    Driven off `spec.id_lists`, the same declaration search_index.flatten_section
    walks, so a new section pack is covered without touching this.
    """
    return {
        eid: entity
        for eid, (_list_key, entity) in _entities_with_list_key(file_type, data).items()
    }


def _changed_fields(before: dict | None, after: dict | None) -> list[str]:
    """Non-bookkeeping field names whose value differs between before and after."""
    b = before or {}
    a = after or {}
    return sorted(
        k for k in (set(b) | set(a))
        if k not in _BOOKKEEPING and b.get(k) != a.get(k)
    )


def _diff(file_type: str, before: dict, after: dict) -> dict:
    """What changed between two versions of one section.

    `changed` maps an entity id to the PREVIOUS value of each field that moved,
    which is what an update advisory needs: not what it is now (the caller just
    supplied that) but what it displaced. A field cleared entirely counts, since
    that is the most destructive shape an overwrite takes.
    """
    old, new = _entities(file_type, before), _entities(file_type, after)
    changed = {}
    for entity_id, entity in new.items():
        previous = old.get(entity_id)
        if previous is None:
            continue
        was = {k: v for k, v in previous.items()
               if k not in _BOOKKEEPING and v != entity.get(k)}
        if was:
            changed[entity_id] = was
    return {
        "added": [i for i in new if i not in old],
        "changed": changed,
        "removed": [i for i in old if i not in new],
    }


def save(file_type: str, data: dict) -> bool:
    """Save (upsert) one persona file for the current user.

    Also snapshots the version being displaced into persona_history, records
    per-entity revisions in persona_entity_revisions, and records what changed
    in db.last_write. Both come off the same read of the previous row: this is
    the only point in the system holding what the persona said and what it is
    about to say at the same time.
    """
    _trim_names(data)
    _assign_ids(file_type, data)
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        previous = conn.execute(
            "select data from persona_data where user_id = %s and file_type = %s",
            (user_id, file_type),
        ).fetchone()
        previous_data = previous["data"] if previous is not None else {}
        if previous is not None:
            # Same transaction as the upsert below, so a section is never
            # overwritten without its predecessor being kept.
            conn.execute(
                "insert into persona_history (user_id, file_type, data, written_by)"
                " values (%s, %s, %s, %s)",
                (user_id, file_type, json.dumps(previous["data"]),
                 db.current_client.get()),
            )
            conn.execute(
                "delete from persona_history where user_id = %s and file_type = %s"
                " and id not in (select id from persona_history"
                " where user_id = %s and file_type = %s"
                " order by replaced_at desc, id desc limit %s)",
                (user_id, file_type, user_id, file_type, HISTORY_KEEP),
            )
        conn.execute(
            """
            insert into persona_data (user_id, file_type, data, updated_at)
            values (%s, %s, %s, now())
            on conflict (user_id, file_type)
            do update set data = excluded.data, updated_at = now()
            """,
            (user_id, file_type, json.dumps(data)),
        )
        diff = _diff(file_type, previous_data, data)
        _record_provenance(conn, user_id, diff)
        _record_revisions(conn, user_id, file_type, previous_data, data)
    db.last_write.set(diff)
    try:
        import search_index
        search_index.sync_index(user_id, file_type, data)
    except Exception:
        logging.getLogger(__name__).exception(
            "search index sync failed for %s (persona write succeeded)", file_type
        )
    return True


def _writer() -> tuple:
    """(via, by, proposal_id, origin, batch_id) for the write in progress."""
    write_via = db.current_write_via.get()
    if write_via:
        return write_via, "", None, "user_stated", None
    proposal = db.current_proposal.get()
    if proposal:
        origin = proposal.get("origin") or "agent_proposed"
        return (
            "review",
            proposal.get("by") or "",
            proposal.get("id"),
            origin,
            proposal.get("batch_id"),
        )
    client = db.current_client.get()
    if client:
        # "Claude Desktop 0.9.2" -> "Claude Desktop": the version says nothing
        # to the reader, and would make one app look like several.
        name = re.sub(r"\s+v?\d[\w.+-]*$", "", client)
        return "assistant", "" if name == "unknown" else name, None, "agent_direct", None
    return "editor", "", None, "user_stated", None


def _record_provenance(conn, user_id: str, diff: dict) -> None:
    """Who added and who last changed each entry this save touched.

    An add for an id that already has a row -- a restore bringing back a
    removed entry -- is recorded as a change, so the entry keeps its origin.
    """
    via, by, proposal_id, origin, _batch_id = _writer()
    with conn.cursor() as cur:
        if diff["added"]:
            cur.executemany(
                "insert into persona_provenance"
                " (user_id, entity_id, added_by, added_via, added_at, proposal_id, origin)"
                " values (%s, %s, %s, %s, now(), %s, %s)"
                " on conflict (user_id, entity_id) do update"
                " set changed_by = excluded.added_by, changed_via = excluded.added_via,"
                "     changed_at = now()",
                [(user_id, eid, by, via, proposal_id, origin) for eid in diff["added"]],
            )
        if diff["changed"]:
            cur.executemany(
                "insert into persona_provenance"
                " (user_id, entity_id, changed_by, changed_via, changed_at, origin)"
                " values (%s, %s, %s, %s, now(), %s)"
                " on conflict (user_id, entity_id) do update"
                " set changed_by = excluded.changed_by, changed_via = excluded.changed_via,"
                "     changed_at = now(),"
                "     origin = coalesce(persona_provenance.origin, excluded.origin)",
                [(user_id, eid, by, via, origin) for eid in diff["changed"]],
            )


def _record_revisions(
    conn, user_id: str, file_type: str, before: dict, after: dict
) -> None:
    """Record per-entity add/update/remove revisions atomically inside save()."""
    old_map = _entities_with_list_key(file_type, before)
    new_map = _entities_with_list_key(file_type, after)
    rows: list[tuple] = []
    for eid, (list_key, new_ent) in new_map.items():
        if eid not in old_map:
            rows.append((eid, list_key, "add", None, json.dumps(new_ent)))
        else:
            _old_lk, old_ent = old_map[eid]
            if _changed_fields(old_ent, new_ent):
                rows.append(
                    (eid, list_key, "update", json.dumps(old_ent), json.dumps(new_ent))
                )
    for eid, (list_key, old_ent) in old_map.items():
        if eid not in new_map:
            rows.append((eid, list_key, "remove", json.dumps(old_ent), None))

    if not rows:
        return

    via, by, proposal_id, origin, batch_id = _writer()
    with conn.cursor() as cur:
        cur.executemany(
            "insert into persona_entity_revisions"
            " (user_id, entity_id, file_type, list_key, op, before_data, after_data,"
            "  written_by, via, origin, proposal_id, batch_id)"
            " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            [
                (
                    user_id, eid, file_type, lk, op, bdata, adata,
                    by, via, origin, proposal_id, batch_id,
                )
                for eid, lk, op, bdata, adata in rows
            ],
        )
        for eid in sorted({r[0] for r in rows}):
            cur.execute(
                "delete from persona_entity_revisions"
                " where user_id = %s and entity_id = %s"
                "   and id not in ("
                "     select id from persona_entity_revisions"
                "      where user_id = %s and entity_id = %s"
                "      order by created_at desc, id desc"
                "      limit %s"
                "   )",
                (user_id, eid, user_id, eid, ENTITY_REVISIONS_KEEP),
            )


def is_stale(checked: str | None, window: int | None) -> bool:
    """More than `window` days since `checked` (an ISO date). The one rule the
    editor and the assistants' `stale` flag both use."""
    if not checked or not window:
        return False
    return (datetime.now(timezone.utc).date() - date.fromisoformat(checked)).days > window


def _entries(user_id: str, file_types: list[str], ids: list[str] | None = None) -> list[dict]:
    """Indexed entries of these sections, with their provenance. `checked` is
    the later of the last content change and the last Keep."""
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select s.file_type, s.entity_id, s.title, s.updated_at,"
            "       greatest(s.updated_at, p.kept_at) as checked,"
            "       p.added_by, p.added_via, p.added_at, p.proposal_id,"
            "       p.changed_by, p.changed_via, p.changed_at, p.kept_at,"
            "       p.origin"
            "  from persona_search s"
            "  left join persona_provenance p"
            "    on p.user_id = s.user_id and p.entity_id = s.entity_id"
            " where s.user_id = %s and s.file_type = any(%s)"
            "   and (%s::text[] is null or s.entity_id = any(%s))",
            (user_id, file_types, ids, ids),
        ).fetchall()
    day = lambda t: t.date().isoformat() if t else None  # noqa: E731
    return [
        {
            "section": r["file_type"],
            "id": r["entity_id"],
            "title": r["title"],
            "updated_at": day(r["updated_at"]),
            "checked": day(r["checked"]),
            "kept_at": day(r["kept_at"]),
            "origin": r["origin"],
            "added": {"by": r["added_by"], "via": r["added_via"], "at": day(r["added_at"]),
                      "proposal_id": str(r["proposal_id"]) if r["proposal_id"] else None}
            if r["added_via"] else None,
            "changed": {"by": r["changed_by"], "via": r["changed_via"], "at": day(r["changed_at"])}
            if r["changed_via"] else None,
        }
        for r in rows
    ]


def checked_times(user_id: str, entity_ids: list[str]) -> dict:
    """{entity_id: ISO date} of each entry's last change or Keep, whichever is
    later. What staleness counts from."""
    ids = [i for i in entity_ids if i]
    if not ids:
        return {}
    types = list(sections.SECTION_REGISTRY)
    return {e["id"]: e["checked"] for e in _entries(user_id, types, ids)}


def provenance(file_type: str) -> dict:
    """Every indexed entry of one section: origin, dates and whether it is stale."""
    window = sections.SECTION_REGISTRY[file_type].stale_after_days
    entries = _entries(db.current_user_id.get(), [file_type])
    return {
        "stale_after_days": window,
        "entries": {
            e["id"]: {**e, "stale": is_stale(e["checked"], window)} for e in entries
        },
    }


def stale_entries() -> list[dict]:
    """Stale entries across every section that declares a window, oldest first."""
    windows = {k: s.stale_after_days for k, s in sections.SECTION_REGISTRY.items()
               if s.stale_after_days}
    if not windows:
        return []
    entries = _entries(db.current_user_id.get(), list(windows))
    stale = [
        {"section": e["section"], "id": e["id"], "title": e["title"], "since": e["checked"]}
        for e in entries if is_stale(e["checked"], windows[e["section"]])
    ]
    return sorted(stale, key=lambda e: e["since"])


def keep(entity_id: str) -> bool:
    """Record that the reader looked at an entry and it stands. False if they
    have no such entry."""
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        cur = conn.execute(
            "insert into persona_provenance (user_id, entity_id, kept_at)"
            " select user_id, entity_id, now() from persona_search"
            "  where user_id = %s and entity_id = %s limit 1"
            " on conflict (user_id, entity_id) do update set kept_at = now()",
            (user_id, entity_id),
        )
        return cur.rowcount > 0


_DIFF_BOOKKEEPING = _BOOKKEEPING | frozenset({"id", "created_at"})
_ACTOR_VERSION_RE = re.compile(r"\s+v?\d[\w.+-]*$")


def _strip_actor_version(raw: str) -> str:
    """Strip trailing semver/build suffix like 'Gemini 1.0.0' -> 'Gemini'."""
    return _ACTOR_VERSION_RE.sub("", (raw or "").strip()).strip()


def _format_import_actor(raw: str | None) -> str:
    """Turn 'import:claude' or 'import:claude-code' into 'Claude' / 'Claude Code'."""
    clean = re.sub(r"^import:\s*", "", str(raw or "").strip(), flags=re.IGNORECASE)
    clean = _strip_actor_version(clean)
    if not clean or clean.lower() == "unknown":
        return "Import"
    if clean == clean.lower():
        parts = [p for p in re.split(r"[-_\s]+", clean) if p]
        return " ".join(p[0].upper() + p[1:] for p in parts) if parts else "Import"
    return clean


def _resolve_history_actor(
    row_written_by: str | None, rev_rows: list[dict] | None
) -> tuple[str, str, str]:
    """Return (actor, actor_role, via) for one persona_history row."""
    if rev_rows:
        rev = rev_rows[0]
        via = (rev.get("via") or "editor").strip()
        origin = (rev.get("origin") or "").strip()
        rev_by = (rev.get("written_by") or "").strip()
        raw_written = rev_by or (row_written_by or "").strip()
        if origin == "curator":
            return "Curator", "curator", via
        if origin == "imported" or raw_written.lower().startswith("import:"):
            return _format_import_actor(raw_written or "Import"), "import", via
        if via in ("assistant", "review") and raw_written:
            cleaned = _strip_actor_version(raw_written)
            if cleaned and cleaned.lower() != "unknown":
                return cleaned, "assistant", via
        return "Web app", "web", via

    raw_written = (row_written_by or "").strip()
    if raw_written:
        lower = raw_written.lower()
        if "curator" in lower:
            return "Curator", "curator", "assistant"
        if lower.startswith("import:"):
            return _format_import_actor(raw_written), "import", "assistant"
        cleaned = _strip_actor_version(raw_written)
        if cleaned and cleaned.lower() != "unknown":
            return cleaned, "assistant", "assistant"
    return "Web app", "web", "editor"


def _get_at(blob: object, path: list[str] | None) -> object:
    cur = blob
    for seg in path or []:
        if isinstance(cur, dict):
            cur = cur.get(seg)
        else:
            return None
    return cur


def _humanise_field(name: str, fields: list[dict]) -> str:
    for f in fields or []:
        if f.get("name") == name and f.get("label"):
            return str(f["label"])
    words = str(name or "").replace("_", " ").strip()
    return (words[0].upper() + words[1:]) if words else ""


def _format_preview(value: object, max_len: int = 80) -> str:
    if value is None or value == "" or value == []:
        return "(empty)"
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, list):
        if any(isinstance(v, dict) for v in value):
            return f"{len(value)} {'item' if len(value) == 1 else 'items'}"
        text = ", ".join(
            str(v).strip() for v in value if v is not None and str(v).strip() != ""
        )
        if not text:
            return "(empty)"
    elif isinstance(value, dict):
        parts = [
            f"{str(k).replace('_', ' ')}: {v}"
            for k, v in value.items()
            if v is not None and v != ""
        ]
        text = " · ".join(parts)
        if not text:
            return "(empty)"
    else:
        text = str(value).strip()
        if not text:
            return "(empty)"
    if len(text) > max_len:
        return text[: max_len - 1] + "…"
    return text


def _values_equal(a: object, b: object) -> bool:
    if a == b:
        return True
    if a in (None, "") and b in (None, ""):
        return True
    return False


def _summarize_section_diff(
    file_type: str,
    before_norm: dict | None,
    after_norm: dict | None,
    max_items: int = 12,
) -> dict:
    """Manifest-driven diff between consecutive normalized section snapshots.

    Walks `sections.PACK_META[file_type]["sections"]` so list entities,
    singleton `fields` nodes, and bare `strings` lists all produce human-named
    items while skipping server-stamped bookkeeping fields.
    """
    meta = sections.PACK_META.get(file_type)
    if not meta:
        return {"added": 0, "changed": 0, "removed": 0, "total": 0, "items": []}

    pack_title = meta.get("title") or file_type
    before_blob = before_norm if isinstance(before_norm, dict) else {}
    after_blob = after_norm if isinstance(after_norm, dict) else {}

    counts = {"added": 0, "changed": 0, "removed": 0}
    items: list[dict] = []

    def push(
        op: str,
        group: str,
        entry: str | None = None,
        field: str | None = None,
        from_val: str | None = None,
        to_val: str | None = None,
    ) -> None:
        counts[op] += 1
        if len(items) < max_items:
            items.append(
                {
                    "op": op,
                    "group": group,
                    "entry": entry,
                    "field": field,
                    "from": from_val,
                    "to": to_val,
                }
            )

    def visit(nodes: list[dict] | None, group_title: str | None = None) -> None:
        for node in nodes or []:
            kind = node.get("kind")
            if kind == "group":
                visit(node.get("sections"), node.get("title") or group_title)
                continue
            path = node.get("path")
            bval = _get_at(before_blob, path)
            aval = _get_at(after_blob, path)
            if _values_equal(bval, aval):
                continue
            title = node.get("title") or group_title or pack_title
            fields = (node.get("element") or {}).get("fields") or []

            if kind == "list":
                title_field = next(
                    (f["name"] for f in fields if f.get("role") == "title" and f.get("name")),
                    None,
                ) or (node.get("element") or {}).get("identifier") or "title"
                declared_order = [
                    f["name"] for f in fields if f.get("name") and f["name"] not in _DIFF_BOOKKEEPING
                ]

                def item_key(obj: object, idx: int) -> str:
                    if isinstance(obj, dict):
                        k = obj.get("id") or obj.get(title_field)
                        if k is not None and str(k) != "":
                            return str(k)
                    return f"__idx_{idx}"

                def item_name(obj: object) -> str:
                    if isinstance(obj, dict):
                        raw = obj.get(title_field) or obj.get("title") or obj.get("name")
                        if raw is not None and str(raw).strip():
                            return _format_preview(str(raw).strip())
                        return "Untitled entry"
                    return _format_preview(obj)

                before_list = bval if isinstance(bval, list) else []
                after_list = aval if isinstance(aval, list) else []
                before_by = {item_key(it, i): it for i, it in enumerate(before_list)}
                after_by = {item_key(it, i): it for i, it in enumerate(after_list)}

                for k, new_it in after_by.items():
                    if k not in before_by:
                        push("added", title, entry=item_name(new_it))
                    else:
                        old_it = before_by[k]
                        if isinstance(old_it, dict) and isinstance(new_it, dict):
                            all_keys = (set(old_it) | set(new_it)) - _DIFF_BOOKKEEPING
                            ordered_keys = [fn for fn in declared_order if fn in all_keys] + sorted(
                                all_keys - set(declared_order)
                            )
                            for fn in ordered_keys:
                                ov, nv = old_it.get(fn), new_it.get(fn)
                                if not _values_equal(ov, nv):
                                    push(
                                        "changed",
                                        title,
                                        entry=item_name(new_it),
                                        field=_humanise_field(fn, fields),
                                        from_val=_format_preview(ov),
                                        to_val=_format_preview(nv),
                                    )
                        elif not _values_equal(old_it, new_it):
                            push(
                                "changed",
                                title,
                                entry=item_name(new_it),
                                field=title,
                                from_val=_format_preview(old_it),
                                to_val=_format_preview(new_it),
                            )

                for k, old_it in before_by.items():
                    if k not in after_by:
                        push("removed", title, entry=item_name(old_it))

            elif kind == "strings":
                b_items = [str(v) for v in (bval if isinstance(bval, list) else []) if v is not None]
                a_items = [str(v) for v in (aval if isinstance(aval, list) else []) if v is not None]
                b_set = set(b_items)
                a_set = set(a_items)
                seen_added: set[str] = set()
                for v in a_items:
                    if v not in b_set and v not in seen_added:
                        seen_added.add(v)
                        push("added", title, entry=_format_preview(v))
                seen_removed: set[str] = set()
                for v in b_items:
                    if v not in a_set and v not in seen_removed:
                        seen_removed.add(v)
                        push("removed", title, entry=_format_preview(v))

            elif kind == "fields":
                b_dict = bval if isinstance(bval, dict) else {}
                a_dict = aval if isinstance(aval, dict) else {}
                declared = [
                    f["name"] for f in fields if f.get("name") and f["name"] not in _DIFF_BOOKKEEPING
                ]
                for fn in declared:
                    ov, nv = b_dict.get(fn), a_dict.get(fn)
                    if not _values_equal(ov, nv):
                        push(
                            "changed",
                            title,
                            entry=None,
                            field=_humanise_field(fn, fields),
                            from_val=_format_preview(ov),
                            to_val=_format_preview(nv),
                        )

            else:
                push(
                    "changed",
                    title,
                    entry=None,
                    field=title,
                    from_val=_format_preview(bval),
                    to_val=_format_preview(aval),
                )

    visit(meta.get("sections"))
    total = counts["added"] + counts["changed"] + counts["removed"]
    return {
        "added": counts["added"],
        "changed": counts["changed"],
        "removed": counts["removed"],
        "total": total,
        "items": items,
    }


def history(file_type: str) -> list[dict]:
    """Previous versions of one section, newest first."""
    if file_type not in VALID_FILES:
        return []
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select id, written_by, replaced_at, data from persona_history"
            " where user_id = %s and file_type = %s"
            " order by replaced_at desc, id desc",
            (user_id, file_type),
        ).fetchall()
        if not rows:
            return []
        curr_row = conn.execute(
            "select data from persona_data where user_id = %s and file_type = %s",
            (user_id, file_type),
        ).fetchone()
        replaced_ats = [r["replaced_at"] for r in rows]
        rev_rows = conn.execute(
            "select created_at, written_by, via, origin"
            "  from persona_entity_revisions"
            " where user_id = %s and file_type = %s"
            "   and created_at = any(%s)"
            " order by id desc",
            (user_id, file_type, replaced_ats),
        ).fetchall()

    revs_by_ts: dict = {}
    for rev in rev_rows:
        revs_by_ts.setdefault(rev["created_at"], []).append(rev)

    spec = sections.SECTION_REGISTRY.get(file_type)
    raw_curr = curr_row["data"] if curr_row is not None else (spec.default if spec else {})
    current_norm = _normalize(file_type, copy.deepcopy(raw_curr))
    norm_rows = [_normalize(file_type, copy.deepcopy(r["data"])) for r in rows]

    out = []
    for i, r in enumerate(rows):
        before_norm = norm_rows[i]
        after_norm = current_norm if i == 0 else norm_rows[i - 1]
        actor, actor_role, via = _resolve_history_actor(
            r["written_by"], revs_by_ts.get(r["replaced_at"])
        )
        out.append(
            {
                "id": r["id"],
                "written_by": r["written_by"] or None,
                "replaced_at": r["replaced_at"].isoformat(),
                "entity_count": len(_entities(file_type, r["data"])),
                "actor": actor,
                "actor_role": actor_role,
                "via": via,
                "change_summary": _summarize_section_diff(file_type, before_norm, after_norm),
            }
        )
    return out


def version(file_type: str, history_id: int) -> dict | None:
    """One previous version beside the section as it is now, for a preview of
    what restoring it would change. None if there is no such version.

    Both sides go through _normalize, as load() does, so a version saved in an
    older shape does not show differences restoring it would not make.
    """
    if file_type not in VALID_FILES:
        return None
    with db.get_pool().connection() as conn:
        row = conn.execute(
            "select data from persona_history"
            " where id = %s and user_id = %s and file_type = %s",
            (history_id, db.current_user_id.get(), file_type),
        ).fetchone()
    if row is None:
        return None
    return {"version": _normalize(file_type, row["data"]), "current": load(file_type)}


def revert(file_type: str, history_id: int) -> bool:
    """Restore one section to a previous version. False if there is no such row.

    Routed through save() rather than writing persona_data directly, so the
    version being replaced is itself snapshotted and the search index re-syncs by
    the existing path. A revert is therefore reversible, and there is no second
    write path to keep correct.
    """
    if file_type not in VALID_FILES:
        return False
    with db.get_pool().connection() as conn:
        row = conn.execute(
            "select data from persona_history"
            " where id = %s and user_id = %s and file_type = %s",
            (history_id, db.current_user_id.get(), file_type),
        ).fetchone()
    if row is None:
        return False
    return save(file_type, copy.deepcopy(row["data"]))


def parse_as_of(raw: str) -> datetime:
    """Parse a strict ISO-8601 timestamp into a timezone-aware UTC datetime."""
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("Invalid as_of timestamp: expected ISO-8601 string")
    s = raw.strip()
    if not _ISO_AS_OF_RE.match(s):
        raise ValueError(f"Invalid as_of timestamp '{raw}': expected ISO-8601 format")
    if s.endswith(("Z", "z")):
        s = s[:-1] + "+00:00"
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def format_as_of(dt: datetime) -> str:
    """Normalize a datetime to UTC ISO-8601 with trailing 'Z'."""
    utc_dt = dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
    return utc_dt.isoformat().replace("+00:00", "Z")


def _apply_entity_target(items: list, entity_id: str, target: dict | None) -> list:
    """Apply a point-in-time or reverted entity state into `items`."""
    if target is None:
        return [
            it for it in items
            if not (isinstance(it, dict) and it.get("id") == entity_id)
        ]
    updated = []
    replaced = False
    for it in items:
        if isinstance(it, dict) and it.get("id") == entity_id:
            if not replaced:
                updated.append(copy.deepcopy(target))
                replaced = True
        else:
            updated.append(it)
    if not replaced:
        updated.append(copy.deepcopy(target))
    return updated


def load_as_of(file_type: str, as_of: datetime) -> tuple[dict, dict]:
    """Reconstruct one persona section as of `as_of` (UTC datetime).

    Combines the whole-section `persona_history` base snapshot (covering
    singletons and pre-revision entities) with `persona_entity_revisions`
    point-in-time overlays across `spec.id_lists`. Executes at most 3 indexed
    queries per section and marks `singletons_incomplete=True` when `as_of`
    predates a full `HISTORY_KEEP` window.
    """
    if file_type not in VALID_FILES:
        return {"error": f"{file_type} not found"}, {"singletons_incomplete": False}

    as_of_utc = (
        as_of.replace(tzinfo=timezone.utc)
        if as_of.tzinfo is None
        else as_of.astimezone(timezone.utc)
    )
    user_id = db.current_user_id.get()
    spec = sections.SECTION_REGISTRY.get(file_type)

    with db.get_pool().connection() as conn:
        snap = conn.execute(
            """
            select
                (select data from persona_history
                  where user_id = %s and file_type = %s and replaced_at > %s
                  order by replaced_at asc, id asc limit 1) as hist_data,
                (select data from persona_data
                  where user_id = %s and file_type = %s limit 1) as curr_data,
                (select count(*) from persona_history
                  where user_id = %s and file_type = %s) as hist_count,
                (select min(replaced_at) from persona_history
                  where user_id = %s and file_type = %s) as oldest_replaced_at
            """,
            (
                user_id, file_type, as_of_utc,
                user_id, file_type,
                user_id, file_type,
                user_id, file_type,
            ),
        ).fetchone()

        if snap and snap["hist_data"] is not None:
            base = copy.deepcopy(snap["hist_data"])
        elif snap and snap["curr_data"] is not None:
            base = copy.deepcopy(snap["curr_data"])
        else:
            base = copy.deepcopy(spec.default) if spec else {}

        hist_count = int(snap["hist_count"]) if snap and snap["hist_count"] is not None else 0
        oldest_replaced_at = snap["oldest_replaced_at"] if snap else None
        singletons_incomplete = bool(
            hist_count >= HISTORY_KEEP
            and oldest_replaced_at is not None
            and as_of_utc < oldest_replaced_at
        )

        if spec and spec.id_lists and isinstance(base, dict):
            latest_revs = conn.execute(
                """
                select distinct on (entity_id)
                       entity_id, list_key, op, after_data
                  from persona_entity_revisions
                 where user_id = %s and file_type = %s and created_at <= %s
                 order by entity_id, created_at desc, id desc
                """,
                (user_id, file_type, as_of_utc),
            ).fetchall()

            future_added = conn.execute(
                """
                select distinct entity_id, list_key
                  from persona_entity_revisions
                 where user_id = %s and file_type = %s
                   and op = 'add' and created_at > %s
                   and entity_id not in (
                       select entity_id from persona_entity_revisions
                        where user_id = %s and file_type = %s and created_at <= %s
                   )
                """,
                (
                    user_id, file_type, as_of_utc,
                    user_id, file_type, as_of_utc,
                ),
            ).fetchall()

            for rev in latest_revs:
                lk = rev["list_key"]
                items = base.get(lk)
                if not isinstance(items, list):
                    items = []
                target = (
                    None
                    if rev["op"] == "remove" or rev["after_data"] is None
                    else rev["after_data"]
                )
                base[lk] = _apply_entity_target(items, rev["entity_id"], target)

            for fut in future_added:
                lk = fut["list_key"]
                items = base.get(lk)
                if isinstance(items, list):
                    base[lk] = _apply_entity_target(items, fut["entity_id"], None)

    return _normalize(file_type, base), {"singletons_incomplete": singletons_incomplete}


def entity_as_of(entity_id: str, as_of: datetime) -> dict | None:
    """Single-entity point-in-time lookup against `persona_entity_revisions`.

    Returns None if the entity was removed or did not exist at/before `as_of`.
    """
    as_of_utc = (
        as_of.replace(tzinfo=timezone.utc)
        if as_of.tzinfo is None
        else as_of.astimezone(timezone.utc)
    )
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        row = conn.execute(
            """
            select id, file_type, list_key, op, after_data, via, origin, created_at
              from persona_entity_revisions
             where user_id = %s and entity_id = %s and created_at <= %s
             order by created_at desc, id desc
             limit 1
            """,
            (user_id, entity_id, as_of_utc),
        ).fetchone()
    if row is None or row["op"] == "remove" or row["after_data"] is None:
        return None
    return {
        "entity_id": entity_id,
        "section": row["file_type"],
        "list_key": row["list_key"],
        "entity": copy.deepcopy(row["after_data"]),
        "revision_id": int(row["id"]),
        "via": row["via"],
        "origin": row["origin"],
        "created_at": row["created_at"].isoformat(),
    }


def list_batches(limit: int = 20) -> list[dict]:
    """Newest-first applied proposal batches for the current user."""
    clamped = max(1, min(int(limit), 50))
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            """
            with batch_agg as (
                select batch_id,
                       min(origin) filter (where origin is not null) as origin,
                       max(written_by) as written_by,
                       max(created_at) as applied_at,
                       count(distinct entity_id) as entity_count,
                       array_agg(distinct file_type order by file_type) as sections,
                       max(id) as max_rev_id
                  from persona_entity_revisions
                 where user_id = %s and batch_id is not null
                 group by batch_id
                 order by max(created_at) desc, max(id) desc
                 limit %s
            ),
            batch_entities as (
                select batch_id, entity_id, max(id) as latest_batch_rev_id
                  from persona_entity_revisions
                 where user_id = %s and batch_id = any(select batch_id from batch_agg)
                 group by batch_id, entity_id
            ),
            conflicts as (
                select distinct be.batch_id
                  from batch_entities be
                  join persona_entity_revisions r
                    on r.user_id = %s
                   and r.entity_id = be.entity_id
                   and r.id > be.latest_batch_rev_id
            )
            select b.batch_id, b.origin, b.written_by, b.applied_at,
                   b.entity_count, b.sections,
                   (c.batch_id is not null) as has_conflicts
              from batch_agg b
              left join conflicts c on c.batch_id = b.batch_id
             order by b.applied_at desc, b.max_rev_id desc
            """,
            (user_id, clamped, user_id, user_id),
        ).fetchall()
    return [
        {
            "batch_id": str(r["batch_id"]),
            "origin": r["origin"],
            "written_by": r["written_by"] or None,
            "applied_at": r["applied_at"].isoformat(),
            "entity_count": int(r["entity_count"]),
            "sections": list(r["sections"] or []),
            "has_conflicts": bool(r["has_conflicts"]),
        }
        for r in rows
    ]


def undo_batch(batch_id: str, force: bool = False) -> dict | None:
    """Undo all entity writes from `batch_id` via persona_store.save() (`via='undo'`).

    Returns None if no revisions exist for `batch_id`, `{"conflict": True,
    "conflicts": [...]}` if subsequent edits exist and `force=False`, or the
    undo summary dict on success.
    """
    bid = str(uuid.UUID(str(batch_id)))
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        revs = conn.execute(
            """
            select id, entity_id, file_type, list_key, op, before_data, after_data
              from persona_entity_revisions
             where user_id = %s and batch_id = %s
             order by id asc
            """,
            (user_id, bid),
        ).fetchall()
        if not revs:
            return None

        earliest_by_entity: dict[str, dict] = {}
        latest_id_by_entity: dict[str, int] = {}
        for rev in revs:
            eid = rev["entity_id"]
            if eid not in earliest_by_entity:
                earliest_by_entity[eid] = rev
            latest_id_by_entity[eid] = int(rev["id"])

        if not force:
            eids = list(latest_id_by_entity.keys())
            max_ids = [latest_id_by_entity[eid] for eid in eids]
            conflict_rows = conn.execute(
                """
                select distinct on (r.entity_id)
                       r.entity_id, r.file_type,
                       r.id as latest_revision_id,
                       r.via as latest_via,
                       r.created_at as latest_at
                  from persona_entity_revisions r
                  join unnest(%s::text[], %s::bigint[]) as t(entity_id, max_id)
                    on r.entity_id = t.entity_id and r.id > t.max_id
                 where r.user_id = %s
                 order by r.entity_id, r.id desc
                """,
                (eids, max_ids, user_id),
            ).fetchall()
            if conflict_rows:
                return {
                    "conflict": True,
                    "conflicts": [
                        {
                            "entity_id": c["entity_id"],
                            "file_type": c["file_type"],
                            "latest_revision_id": int(c["latest_revision_id"]),
                            "latest_via": c["latest_via"],
                            "latest_at": c["latest_at"].isoformat(),
                        }
                        for c in conflict_rows
                    ],
                }

    by_section: dict[str, list[dict]] = {}
    for rev in earliest_by_entity.values():
        by_section.setdefault(rev["file_type"], []).append(rev)

    reverted_entities: list[str] = []
    touched_sections: list[str] = []
    token = db.current_write_via.set("undo")
    try:
        for file_type in sorted(by_section):
            data = load(file_type)
            for rev in by_section[file_type]:
                lk = rev["list_key"]
                items = data.get(lk)
                if not isinstance(items, list):
                    items = []
                target = None if rev["op"] == "add" else rev["before_data"]
                data[lk] = _apply_entity_target(items, rev["entity_id"], target)
                reverted_entities.append(rev["entity_id"])
            save(file_type, data)
            touched_sections.append(file_type)
    finally:
        db.current_write_via.reset(token)

    return {
        "status": "undone",
        "batch_id": bid,
        "reverted_entities": reverted_entities,
        "sections": touched_sections,
    }


def entity_history(entity_id: str, limit: int = 50) -> list[dict]:
    """Newest-first per-entity revision timeline for the current user."""
    clamped = max(1, min(int(limit), 100))
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            """
            select id, op, file_type, list_key, before_data, after_data,
                   written_by, via, origin, proposal_id, batch_id, created_at
              from persona_entity_revisions
             where user_id = %s and entity_id = %s
             order by created_at desc, id desc
             limit %s
            """,
            (user_id, entity_id, clamped),
        ).fetchall()
    return [
        {
            "id": int(r["id"]),
            "op": r["op"],
            "file_type": r["file_type"],
            "list_key": r["list_key"],
            "before_data": r["before_data"],
            "after_data": r["after_data"],
            "changed_fields": _changed_fields(r["before_data"], r["after_data"]),
            "written_by": r["written_by"] or None,
            "via": r["via"],
            "origin": r["origin"],
            "proposal_id": str(r["proposal_id"]) if r["proposal_id"] else None,
            "batch_id": str(r["batch_id"]) if r["batch_id"] else None,
            "created_at": r["created_at"].isoformat(),
        }
        for r in rows
    ]


def revert_entity(
    entity_id: str, revision_id: int, state: str = "after"
) -> dict | None:
    """Restore one entity to `state` ('after' or 'before') of `revision_id`."""
    if state not in ("after", "before"):
        raise ValueError("state must be 'after' or 'before'")
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        row = conn.execute(
            """
            select id, file_type, list_key, op, before_data, after_data
              from persona_entity_revisions
             where id = %s and user_id = %s and entity_id = %s
            """,
            (revision_id, user_id, entity_id),
        ).fetchone()
    if row is None:
        return None

    file_type = row["file_type"]
    lk = row["list_key"]
    target = row["after_data"] if state == "after" else row["before_data"]

    token = db.current_write_via.set("revert")
    try:
        data = load(file_type)
        items = data.get(lk)
        if not isinstance(items, list):
            items = []
        data[lk] = _apply_entity_target(items, entity_id, target)
        save(file_type, data)
    finally:
        db.current_write_via.reset(token)

    return {
        "status": "reverted",
        "entity_id": entity_id,
        "revision_id": int(revision_id),
        "section": file_type,
        "state": state,
    }


def get_all() -> dict:
    """Load every persona file for the current user."""
    return {file_type: load(file_type) for file_type in VALID_FILES}


def reset(file_type: str) -> bool:
    """Reset one file to its default."""
    return save(file_type, copy.deepcopy(sections.SECTION_REGISTRY[file_type].default))
