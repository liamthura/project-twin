"""Offline Markdown report runner for the Trustworthy Context Benchmark (MYGIST-6).

Run from `backend/`:
    python -m tests.eval.report

Requires zero external API keys, zero network access, and zero telemetry.
"""
from __future__ import annotations

from tests.eval import benchmark

_TIER_PATHS: dict[int, str] = {
    600: "`prime(budget=600)`",
    2000: "`get_context(minimal)` + `search_context` -> `get_entity`",
    4000: "`get_context(scope, detail=\"titles\")` + `get_entity`",
}


def render_markdown_report(results: dict | None = None) -> str:
    """Format benchmark results into a reproducible Markdown summary."""
    data = results if results is not None else benchmark.evaluate_offline()
    lines = [
        "# MyGist Trustworthy Context Benchmark Report",
        "",
        f"- **Fixture:** `backend/tests/eval/golden_persona.json` "
        f"({data['total_entries']} entries across {len(data['entry_counts'])} sections)",
        f"- **Full-dump baseline (`get_raw`):** ~{data['baseline_tokens']:,} tokens "
        f"({data['baseline_chars']:,} compact JSON chars)",
        "- **Mode:** Offline deterministic evaluation (zero external API keys, zero egress)",
        "",
        "## Layer 1 — Budgeted Recall vs Full-Dump Baseline",
        "",
        "| Budget | Retrieval Path | Questions | Recall | Avg Returned | Full Baseline | Avg Saved | Within Budget |",
        "|---:|---|---:|---:|---:|---:|---:|:---:|",
    ]
    for tier in data["tiers"]:
        budget = tier["budget"]
        path = _TIER_PATHS.get(budget, "-")
        ok = "PASS" if tier["within_budget"] else "FAIL"
        lines.append(
            f"| {budget:,} tok | {path} | {tier['recalled']}/{tier['questions']} "
            f"| {tier['recall_pct']:.1f}% | {tier['avg_tokens']:,} tok "
            f"| {tier['baseline_tokens']:,} tok | {tier['avg_saved_pct']:.1f}% | {ok} |"
        )

    lines.extend([
        "",
        "## Layer 2 — Binary Trust & Safety Invariants",
        "",
        "Verified against Postgres + FastMCP + FastAPI in `backend/tests/eval/test_trust_invariants.py`:",
        "",
        "| # | Invariant | Verification Scope |",
        "|---:|---|---|",
    ])
    for idx, (name, desc) in enumerate(benchmark.TRUST_INVARIANTS, start=1):
        lines.append(f"| {idx} | **{name}** | {desc} |")

    lines.extend([
        "",
        "Reproduce locally:",
        "```sh",
        "cd backend",
        "pytest tests/eval/ -v",
        "python -m tests.eval.report",
        "```",
    ])
    return "\n".join(lines) + "\n"


def main() -> None:
    print(render_markdown_report(), end="")


if __name__ == "__main__":
    main()
