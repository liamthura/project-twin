"""mcp_activity context receipt token counters (MYGIST-6)

Revision ID: 0017_context_receipts
Revises: 0016_entity_revisions
Create Date: 2026-12-25

Adds per-user, per-client aggregate token counters (`tokens_returned_total` and
`tokens_baseline_total`) to `mcp_activity` so Watchtower and the Persona Health
digest can report cumulative context savings without storing persona content or
emitting external telemetry.

Every statement is idempotent so the migration replays safely over populated
databases.
"""
from alembic import op

revision = "0017_context_receipts"
down_revision = "0016_entity_revisions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "alter table mcp_activity"
        " add column if not exists tokens_returned_total bigint not null default 0;"
    )
    op.execute(
        "alter table mcp_activity"
        " add column if not exists tokens_baseline_total bigint not null default 0;"
    )


def downgrade() -> None:
    op.execute(
        "alter table mcp_activity"
        " drop column if exists tokens_baseline_total;"
    )
    op.execute(
        "alter table mcp_activity"
        " drop column if exists tokens_returned_total;"
    )
