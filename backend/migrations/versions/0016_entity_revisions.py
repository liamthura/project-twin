"""persona_entity_revisions: append-only per-entity revision log (MYGIST-19)

Revision ID: 0016_entity_revisions
Revises: 0015_curator_runs
Create Date: 2026-12-25

Adds `persona_entity_revisions` for per-entity timelines, conflict-safe batch
undo across MYGIST-16 imports and MYGIST-18 Curator runs, and point-in-time
`as_of` reconstruction overlaid onto `persona_history` snapshots.

Every statement is idempotent so the migration replays safely over populated
databases.
"""
from alembic import op

revision = "0016_entity_revisions"
down_revision = "0015_curator_runs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        create table if not exists persona_entity_revisions (
            id          bigserial primary key,
            user_id     uuid not null references users(id) on delete cascade,
            entity_id   text not null,
            file_type   text not null,
            list_key    text not null,
            op          text not null,
            before_data jsonb,
            after_data  jsonb,
            written_by  text not null default '',
            via         text not null default 'editor',
            origin      text,
            proposal_id uuid,
            batch_id    uuid,
            created_at  timestamptz not null default now()
        );
    """)
    op.execute(
        "create index if not exists persona_entity_revisions_entity_idx"
        " on persona_entity_revisions (user_id, entity_id, created_at desc, id desc);"
    )
    op.execute(
        "create index if not exists persona_entity_revisions_batch_idx"
        " on persona_entity_revisions (user_id, batch_id, id desc)"
        " where batch_id is not null;"
    )


def downgrade() -> None:
    op.execute("drop index if exists persona_entity_revisions_batch_idx;")
    op.execute("drop index if exists persona_entity_revisions_entity_idx;")
    op.execute("drop table if exists persona_entity_revisions;")
