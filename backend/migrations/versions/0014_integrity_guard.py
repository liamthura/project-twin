"""integrity_guard: provenance origins, quarantine columns, and integrity audit log

Revision ID: 0014_integrity_guard
Revises: 0013_email_copy
Create Date: 2026-12-24

Extends `persona_proposals` with origin, trust_level, integrity_flags, and
batch_id; extends the tombstone unique index to include 'quarantined' rows;
adds `origin` to `persona_provenance`; and creates the append-only
`integrity_audit_log` table.

Every statement is idempotent so the migration replays safely over populated
databases.
"""
from alembic import op

revision = "0014_integrity_guard"
down_revision = "0013_email_copy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. Extend persona_proposals with provenance, trust, flags, and batch_id.
    op.execute(
        "alter table persona_proposals"
        " add column if not exists origin text not null default 'agent_proposed';"
    )
    op.execute(
        "alter table persona_proposals"
        " add column if not exists trust_level text not null default 'untrusted';"
    )
    op.execute(
        "alter table persona_proposals"
        " add column if not exists integrity_flags jsonb not null default '[]'::jsonb;"
    )
    op.execute(
        "alter table persona_proposals"
        " add column if not exists batch_id uuid;"
    )
    op.execute(
        "update persona_proposals"
        " set origin = 'curator'"
        " where proposed_by = 'sweep' and origin = 'agent_proposed';"
    )
    op.execute(
        "create index if not exists persona_proposals_batch_idx"
        " on persona_proposals (user_id, batch_id)"
        " where batch_id is not null;"
    )
    # Include 'quarantined' in the tombstone index so a flagged claim cannot be
    # spammed repeatedly into the quarantine queue.
    op.execute("drop index if exists persona_proposals_fingerprint_idx;")
    op.execute(
        "create unique index if not exists persona_proposals_fingerprint_idx"
        " on persona_proposals (user_id, fingerprint)"
        " where status in ('pending', 'quarantined', 'rejected', 'promoted');"
    )

    # 2. Extend persona_provenance with origin and backfill existing rows.
    op.execute(
        "alter table persona_provenance"
        " add column if not exists origin text;"
    )
    op.execute("""
        update persona_provenance pp
           set origin = case
               when pp.added_via = 'editor' then 'user_stated'
               when pp.added_via = 'assistant' then 'agent_direct'
               when pp.added_via = 'review' then coalesce(
                   (select p.origin from persona_proposals p where p.id = pp.proposal_id),
                   'agent_proposed'
               )
               else pp.origin
           end
         where pp.origin is null and pp.added_via is not null;
    """)

    # 3. Append-only per-user integrity audit log (bounded on insert by AUDIT_KEEP).
    op.execute("""
        create table if not exists integrity_audit_log (
            id         bigserial primary key,
            user_id    uuid not null references users(id) on delete cascade,
            event_type text not null,
            source     text not null,
            target_id  text,
            flags      jsonb not null default '[]'::jsonb,
            actor      text not null default '',
            created_at timestamptz not null default now()
        );
    """)
    op.execute(
        "create index if not exists integrity_audit_log_user_idx"
        " on integrity_audit_log (user_id, created_at desc);"
    )


def downgrade() -> None:
    op.execute("drop index if exists integrity_audit_log_user_idx;")
    op.execute("drop table if exists integrity_audit_log;")
    op.execute("alter table persona_provenance drop column if exists origin;")
    op.execute("drop index if exists persona_proposals_fingerprint_idx;")
    op.execute(
        "create unique index if not exists persona_proposals_fingerprint_idx"
        " on persona_proposals (user_id, fingerprint)"
        " where status in ('pending', 'rejected', 'promoted');"
    )
    op.execute("drop index if exists persona_proposals_batch_idx;")
    op.execute("alter table persona_proposals drop column if exists batch_id;")
    op.execute("alter table persona_proposals drop column if exists integrity_flags;")
    op.execute("alter table persona_proposals drop column if exists trust_level;")
    op.execute("alter table persona_proposals drop column if exists origin;")
