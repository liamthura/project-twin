"""curator_runs: ledger for deterministic Curator runs (MYGIST-18)

Revision ID: 0015_curator_runs
Revises: 0014_integrity_guard
Create Date: 2026-12-25

Creates the per-user `curator_runs` run-history table. Curator findings continue
filing into `persona_proposals` with `origin = 'curator'` and `batch_id =
curator_runs.id`.

Every statement is idempotent so the migration replays safely over populated
databases.
"""
from alembic import op

revision = "0015_curator_runs"
down_revision = "0014_integrity_guard"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        create table if not exists curator_runs (
            id               uuid primary key default gen_random_uuid(),
            user_id          uuid not null references users(id) on delete cascade,
            trigger          text not null,
            mode             text not null default 'deterministic',
            found_count      int  not null default 0,
            filed_count      int  not null default 0,
            suppressed_count int  not null default 0,
            over_cap_count   int  not null default 0,
            checks_summary   jsonb not null default '{}'::jsonb,
            created_at       timestamptz not null default now(),
            completed_at     timestamptz
        );
    """)
    op.execute(
        "create index if not exists curator_runs_user_idx"
        " on curator_runs (user_id, created_at desc);"
    )


def downgrade() -> None:
    op.execute("drop index if exists curator_runs_user_idx;")
    op.execute("drop table if exists curator_runs;")
