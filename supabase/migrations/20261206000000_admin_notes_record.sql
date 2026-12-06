-- ─────────────────────────────────────────────────────────────────────────────
-- admin_notes: link a note to the record(s) it was written about (a student,
-- invoice, class, ...) so the note can be shown next to those records.
-- A bulk action (e.g. settings saved for several students) links to every
-- record it touched. Both columns are nullable: notes on deleted records or
-- actions with no record only appear in the Notes tab.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE admin_notes ADD COLUMN IF NOT EXISTS record_type text;
ALTER TABLE admin_notes ADD COLUMN IF NOT EXISTS record_ids  text[];

CREATE INDEX IF NOT EXISTS idx_admin_notes_record_type ON admin_notes(record_type);
