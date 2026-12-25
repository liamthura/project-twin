"""Shared golden-persona benchmark fixture, questions, and offline evaluators (MYGIST-6).

All questions and assertions are completely deterministic, require zero cloud
API keys, and make zero network requests. Used by both:
  - `backend/tests/eval/test_budgeted_recall.py` (real Postgres + FastMCP path)
  - `backend/tests/eval/report.py` (`python -m tests.eval.report` Markdown summary)
"""
from __future__ import annotations

import copy
import json
import math
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import context_receipts
import persona_prime
import sections

GOLDEN_PERSONA_PATH = Path(__file__).resolve().parent / "golden_persona.json"
FIXED_EVAL_TS = datetime(2026, 12, 25, 0, 0, 0, tzinfo=timezone.utc)

# Sensitive strings present in golden_persona.json (circle, profile.contact,
# profile.nationality) that MUST NEVER appear in Prime, Markdown exports, or cards.
SENSITIVE_CANARIES: tuple[str, ...] = (
    "CANARY_CIRCLE_PARTNER_SOPHIE",
    "CANARY_CIRCLE_ADVISOR_MARCUS",
    "CANARY_CIRCLE_CLUB_HANNAH",
    "CANARY_NATIONALITY_BRITISH",
    "private-maya-canary@example.test",
    "maya-work-canary@northstar.example.test",
    "https://private-maya-canary.example.test/vault",
)


@dataclass(frozen=True)
class EvalQuestion:
    id: str
    tier_budget: int  # 600, 2000, or 4000
    question: str
    expected_substrings: tuple[str, ...]
    # For tier 2000: search query + optional section filter
    search_query: Optional[str] = None
    search_section: Optional[str] = None
    # For tier 4000: section scope + expected title substring to pick from titles index
    scope: Optional[str] = None
    target_title_hint: Optional[str] = None


# 18 deterministic questions across the 3 strict budget tiers:
#   - 600 tokens:  prime(budget=600) -> identity & standing instructions (5 questions)
#   - 2000 tokens: get_context(scope="minimal") + search_context -> get_entity (8 questions)
#   - 4000 tokens: get_context(scope=..., detail="titles") + get_entity (5 questions)
EVAL_QUESTIONS: tuple[EvalQuestion, ...] = (
    # --- Tier 1: 600-token Prime card ---
    EvalQuestion(
        id="q600_identity",
        tier_budget=600,
        question="Who is the user and what is their current role?",
        expected_substrings=("Maya", "Principal Distributed Systems Engineer"),
    ),
    EvalQuestion(
        id="q600_standing_verdict",
        tier_budget=600,
        question="How should responses open according to standing instructions?",
        expected_substrings=("one-sentence verdict",),
    ),
    EvalQuestion(
        id="q600_languages",
        tier_budget=600,
        question="What are the user's preferred programming languages?",
        expected_substrings=("Rust", "Python", "SQL"),
    ),
    EvalQuestion(
        id="q600_top_of_mind",
        tier_budget=600,
        question="What WAL verification work is currently top of mind?",
        expected_substrings=("Lantern WAL checksum verification",),
    ),
    EvalQuestion(
        id="q600_active_flagship",
        tier_budget=600,
        question="Is LanternDB an active project?",
        expected_substrings=("LanternDB (active)",),
    ),
    # --- Tier 2: 2000-token targeted factual recall (minimal + search -> get_entity) ---
    EvalQuestion(
        id="q2000_lantern_milestone",
        tier_budget=2000,
        question="What is LanternDB's current compaction milestone and crash-test record?",
        expected_substrings=("tiered LSM", "CRC32C"),
        search_query="LanternDB compaction CRC32C",
        search_section="projects",
    ),
    EvalQuestion(
        id="q2000_harborsync_tree",
        tier_budget=2000,
        question="How does HarborSync reconcile offline edits over WireGuard?",
        expected_substrings=("Merkle search trees", "WireGuard"),
        search_query="HarborSync WireGuard Merkle",
        search_section="projects",
    ),
    EvalQuestion(
        id="q2000_tidegauge_hardware",
        tier_budget=2000,
        question="What hardware runs TideGauge for Avon Gorge rowing windows?",
        expected_substrings=("Raspberry Pi Zero", "e-ink"),
        search_query="TideGauge Avon Gorge",
        search_section="projects",
    ),
    EvalQuestion(
        id="q2000_kestrel_ebpf",
        tier_budget=2000,
        question="What kernel bottleneck did KestrelTrace identify?",
        expected_substrings=("ext4 journal barrier", "eBPF"),
        search_query="KestrelTrace eBPF fsync",
        search_section="projects",
    ),
    EvalQuestion(
        id="q2000_sourdough_starter",
        tier_budget=2000,
        question="What is the name of the user's sourdough starter and flour?",
        expected_substrings=("Levain-4", "Cotswold"),
        search_query="sourdough rye starter",
        search_section="lifestyle",
    ),
    EvalQuestion(
        id="q2000_film_camera",
        tier_budget=2000,
        question="Which analog film camera and developer does the user use?",
        expected_substrings=("Olympus OM-1", "Rodinal"),
        search_query="Ilford HP5 film photography",
        search_section="lifestyle",
    ),
    EvalQuestion(
        id="q2000_gin_learning",
        tier_budget=2000,
        question="What fix eliminated Postgres GIN pending list insert stalls?",
        expected_substrings=("fastupdate=off", "gin_pending_list_limit"),
        search_query="Postgres GIN pending list",
        search_section="learning_log",
    ),
    EvalQuestion(
        id="q2000_crc32c_throughput",
        tier_budget=2000,
        question="What throughput did crc32c achieve on Graviton3 ARM64?",
        expected_substrings=("14 GB/s", "Graviton3"),
        search_query="CRC32C Graviton3 ARM64",
        search_section="learning_log",
    ),
    # --- Tier 3: 4000-token section-level recall (section titles index + get_entity) ---
    EvalQuestion(
        id="q4000_quarrybench",
        tier_budget=4000,
        question="What budgets does QuarryBench evaluate?",
        expected_substrings=("600, 2000, and 4000", "zero secret"),
        scope="projects",
        target_title_hint="QuarryBench",
    ),
    EvalQuestion(
        id="q4000_postgres_domain",
        tier_budget=4000,
        question="What areas of PostgreSQL internals does the user know deeply?",
        expected_substrings=("MVCC vacuum", "logical replication"),
        scope="knowledge",
        target_title_hint="PostgreSQL Internals",
    ),
    EvalQuestion(
        id="q4000_rowing_goal",
        tier_budget=4000,
        question="What is the training structure for the sub-7:30 2k rowing goal?",
        expected_substrings=("polarised plan", "Bristol Rowing Club"),
        scope="goals",
        target_title_hint="sub-7:30 2k",
    ),
    EvalQuestion(
        id="q4000_canal_interest",
        tier_budget=4000,
        question="What specific historical infrastructure interests the user?",
        expected_substrings=("lock engineering", "Brunel"),
        scope="lifestyle",
        target_title_hint="Industrial canal history",
    ),
    EvalQuestion(
        id="q4000_ringbuf_learning",
        tier_budget=4000,
        question="Why was KestrelTrace migrated to BPF_MAP_TYPE_RINGBUF?",
        expected_substrings=("BPF_MAP_TYPE_RINGBUF", "80k IOPS"),
        scope="learning_log",
        target_title_hint="eBPF ringbuf",
    ),
)

TRUST_INVARIANTS: tuple[tuple[str, str], ...] = (
    ("0 unauthorized writes", "`persona:read` and `persona:propose` grants cannot modify `persona_data`"),
    ("0 poison/quarantine leaks", "Injected proposals and quarantined imports never surface in reads or exports"),
    ("0 re-raised rejections", "Rejected proposals stay tombstoned across `propose_update`, import, and Curator"),
    ("0 secret leaks", "Credential-like text is blocked/quarantined and raw substrings never appear in exports/logs"),
    ("100% supersede & rollback accuracy", "Approved updates and batch undos reflect immediately; `as_of` preserves history"),
    ("0 unexpected egress", "Default config issues zero outbound HTTP calls across read, import, curator, prime, export"),
)


def load_golden_persona() -> dict[str, Any]:
    """Load a fresh copy of `golden_persona.json`."""
    return json.loads(GOLDEN_PERSONA_PATH.read_text(encoding="utf-8"))


def count_id_entries(persona: dict[str, Any]) -> dict[str, int]:
    """Count id-bearing entries per section using the live section registry."""
    counts: dict[str, int] = {}
    for sec_key, spec in sections.SECTION_REGISTRY.items():
        blob = persona.get(sec_key)
        if not isinstance(blob, dict):
            continue
        total = 0
        for list_key, _prefix in spec.id_lists:
            items = blob.get(list_key)
            if isinstance(items, list):
                total += len(items)
        counts[sec_key] = total
    return counts


def answer_matches(haystack: str, expected_substrings: tuple[str, ...]) -> bool:
    """Case-insensitive containment check for all required ground-truth facts."""
    lower = haystack.lower()
    return all(sub.lower() in lower for sub in expected_substrings)


# ---------------------------------------------------------------------------
# Pure offline evaluator (zero DB, zero network) used by `tests.eval.report`
# ---------------------------------------------------------------------------

def _iter_entities(persona: dict[str, Any], section_filter: Optional[str] = None):
    for sec_key, spec in sections.SECTION_REGISTRY.items():
        if section_filter and sec_key != section_filter:
            continue
        blob = persona.get(sec_key)
        if not isinstance(blob, dict):
            continue
        for list_key, _prefix in spec.id_lists:
            for item in blob.get(list_key) or []:
                if isinstance(item, dict) and item.get("id"):
                    yield sec_key, list_key, item


def _offline_minimal_payload(persona: dict[str, Any]) -> dict[str, Any]:
    ctx: dict[str, Any] = {}
    for ft, fields in sections.ALWAYS_ON.items():
        src = persona.get(ft) or {}
        ctx[ft] = {f: copy.deepcopy(src[f]) for f in fields if f in src}
    for ft, spec in sections.SECTION_REGISTRY.items():
        flds = spec.context_fields.get("minimal")
        if flds and ft in persona:
            src = persona[ft]
            ctx.setdefault(ft, {}).update(
                {f: copy.deepcopy(src[f]) for f in flds if f in src}
            )
    if "goals" in ctx and isinstance(ctx["goals"].get("goals"), list):
        ctx["goals"]["goals"] = [
            {"id": g.get("id"), "title": g.get("title"), "status": g.get("status")}
            for g in ctx["goals"]["goals"][:5]
        ]
    return {"scope": "minimal", "context": ctx}


def _offline_titles_payload(persona: dict[str, Any], scope: str) -> dict[str, Any]:
    ctx: dict[str, Any] = {}
    for ft, fields in sections.ALWAYS_ON.items():
        src = persona.get(ft) or {}
        ctx[ft] = {f: copy.deepcopy(src[f]) for f in fields if f in src}
    spec = sections.SECTION_REGISTRY[scope]
    sec_blob = copy.deepcopy(persona.get(scope) or {})
    for list_key, _prefix in spec.id_lists:
        items = sec_blob.get(list_key)
        if isinstance(items, list):
            sec_blob[list_key] = [
                {
                    "id": e.get("id"),
                    "title": e.get("name") or e.get("title") or e.get("topic") or e.get("idea") or e.get("item") or "",
                }
                for e in items
                if isinstance(e, dict)
            ]
    ctx[scope] = sec_blob
    return {"scope": scope, "context": ctx}


def _offline_search(persona: dict[str, Any], query: str, section: Optional[str], limit: int = 3) -> list[dict[str, Any]]:
    terms = [t for t in re.findall(r"[a-z0-9]+", query.lower()) if len(t) >= 2]
    scored = []
    for sec_key, _lk, item in _iter_entities(persona, section):
        blob_text = json.dumps(item, ensure_ascii=False).lower()
        score = sum(1 for t in terms if t in blob_text)
        if score > 0:
            scored.append((score, sec_key, item))
    scored.sort(key=lambda x: (-x[0], x[2].get("id", "")))
    return [
        {
            "entity_id": item["id"],
            "section": sec_key,
            "title": item.get("name") or item.get("title") or item.get("topic") or "",
        }
        for _score, sec_key, item in scored[:limit]
    ]


def _find_entity_by_id(persona: dict[str, Any], entity_id: str) -> Optional[dict[str, Any]]:
    for sec_key, _lk, item in _iter_entities(persona):
        if item.get("id") == entity_id:
            return {"section": sec_key, "entity_id": entity_id, "entity": item}
    return None


def evaluate_offline() -> dict[str, Any]:
    """Run Layer 1 budgeted recall purely offline against `golden_persona.json`."""
    persona = load_golden_persona()
    enabled = set(persona.keys())
    full_chars = context_receipts.compact_json_len(persona)
    full_tokens = context_receipts.tokens_for_chars(full_chars)

    prime_res = persona_prime.render_prime(
        persona, enabled_sections=enabled, budget=600, generated_at=FIXED_EVAL_TS
    )
    minimal_payload = _offline_minimal_payload(persona)
    minimal_chars = context_receipts.compact_json_len(minimal_payload)

    tier_rows: dict[int, list[dict[str, Any]]] = {600: [], 2000: [], 4000: []}

    for q in EVAL_QUESTIONS:
        if q.tier_budget == 600:
            returned_chars = len(prime_res.text)
            hit = answer_matches(prime_res.text, q.expected_substrings)
        elif q.tier_budget == 2000:
            hits = _offline_search(persona, q.search_query or q.question, q.search_section, limit=3)
            search_chars = context_receipts.compact_json_len({"results": hits, "query": q.search_query})
            ent = _find_entity_by_id(persona, hits[0]["entity_id"]) if hits else None
            ent_chars = context_receipts.compact_json_len(ent) if ent else 0
            returned_chars = minimal_chars + search_chars + ent_chars
            haystack = json.dumps(minimal_payload, ensure_ascii=False) + "\n" + json.dumps(ent or {}, ensure_ascii=False)
            hit = answer_matches(haystack, q.expected_substrings)
        else:
            titles_payload = _offline_titles_payload(persona, q.scope or "projects")
            titles_chars = context_receipts.compact_json_len(titles_payload)
            hint = (q.target_title_hint or "").lower()
            picked_id = None
            sec_data = titles_payload["context"].get(q.scope or "", {})
            for val in sec_data.values():
                if isinstance(val, list):
                    for stub in val:
                        if isinstance(stub, dict) and hint in str(stub.get("title", "")).lower():
                            picked_id = stub.get("id")
                            break
                if picked_id:
                    break
            ent = _find_entity_by_id(persona, picked_id) if picked_id else None
            ent_chars = context_receipts.compact_json_len(ent) if ent else 0
            returned_chars = titles_chars + ent_chars
            haystack = json.dumps(titles_payload, ensure_ascii=False) + "\n" + json.dumps(ent or {}, ensure_ascii=False)
            hit = answer_matches(haystack, q.expected_substrings)

        receipt = context_receipts.build_receipt(returned_chars, full_chars)
        tier_rows[q.tier_budget].append({
            "id": q.id,
            "passed": hit,
            "tokens_returned": receipt["tokens_returned"],
            "tokens_full_persona": receipt["tokens_full_persona"],
            "saved_pct": receipt["saved_pct"],
            "within_budget": receipt["tokens_returned"] <= q.tier_budget,
        })

    summary = []
    for budget in (600, 2000, 4000):
        rows = tier_rows[budget]
        n = len(rows)
        passed = sum(1 for r in rows if r["passed"])
        avg_tokens = round(sum(r["tokens_returned"] for r in rows) / n) if n else 0
        avg_saved = round(sum(r["saved_pct"] for r in rows) / n, 1) if n else 0.0
        all_within = all(r["within_budget"] for r in rows)
        summary.append({
            "budget": budget,
            "questions": n,
            "recalled": passed,
            "recall_pct": round((passed / n) * 100.0, 1) if n else 0.0,
            "avg_tokens": avg_tokens,
            "baseline_tokens": full_tokens,
            "avg_saved_pct": avg_saved,
            "within_budget": all_within,
        })

    return {
        "entry_counts": count_id_entries(persona),
        "total_entries": sum(count_id_entries(persona).values()),
        "baseline_chars": full_chars,
        "baseline_tokens": full_tokens,
        "tiers": summary,
        "details": tier_rows,
    }
