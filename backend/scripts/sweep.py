"""Thin CLI wrapper over `curator.py` for cron / systemd timers.

Usage:
    python scripts/sweep.py               # run Curator for every user
    python scripts/sweep.py --dry-run     # report, file nothing
    python scripts/sweep.py --user <id>   # one user
    python scripts/sweep.py --send-digest # send opt-in weekly health emails
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv()

import curator  # noqa: E402
import db  # noqa: E402

SWEEP_CLIENT = curator.SWEEP_CLIENT
PER_RUN_CAP = curator.PER_RUN_CAP
DUPLICATE_DISTANCE_CUTOFF = curator.DUPLICATE_DISTANCE_CUTOFF
SWEEP_KEY = curator.SWEEP_KEY

check_passed_target_dates = curator.check_passed_target_dates
check_gone_quiet = curator.check_gone_quiet
check_near_duplicates = curator.check_duplicates
check_dangling_links = curator.check_dangling_links


def sweep_user(user_id: str, dry_run: bool = False, cap: int = PER_RUN_CAP) -> dict:
    """Run deterministic Curator for one user while preserving the legacy sweep shape."""
    res = curator.run_for_user(
        user_id,
        trigger="scheduled",
        dry_run=dry_run,
        cap=cap,
        client=SWEEP_CLIENT,
        include_run_id_in_last_sweep=False,
    )
    return {
        "user_id": res["user_id"],
        "found": res["found"],
        "filed": res["filed"],
        "suppressed": res["suppressed"],
        "over_cap": res["over_cap"],
    }


def sweep(dry_run: bool = False, only_user: str | None = None) -> list[dict]:
    res = curator.run_all(
        trigger="scheduled",
        dry_run=dry_run,
        only_user=only_user,
        cap=PER_RUN_CAP,
        client=SWEEP_CLIENT,
        include_run_id_in_last_sweep=False,
    )
    return [
        {
            "user_id": r["user_id"],
            "found": r["found"],
            "filed": r["filed"],
            "suppressed": r["suppressed"],
            "over_cap": r["over_cap"],
        }
        for r in res
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true",
                        help="report what would be filed/sent, mutate nothing")
    parser.add_argument("--user", help="target one user id")
    parser.add_argument("--send-digest", action="store_true",
                        help="send opt-in weekly Persona Health email digests")
    args = parser.parse_args()
    try:
        if args.send_digest:
            for r in curator.send_health_digests(dry_run=args.dry_run, only_user=args.user):
                detail = r.get("reason") or r.get("to") or ""
                print(f"{r['user_id']}: status={r['status']} {detail}".strip())
        else:
            for r in sweep(dry_run=args.dry_run, only_user=args.user):
                print(f"{r['user_id']}: found={r['found']} filed={r['filed']} "
                      f"suppressed={r['suppressed']} over_cap={r['over_cap']}")
    finally:
        # Closed explicitly, or psycopg's pool prints thread-stop warnings on exit.
        if db._pool is not None:
            db._pool.close()


if __name__ == "__main__":
    main()
