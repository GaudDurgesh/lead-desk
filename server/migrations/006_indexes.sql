-- The list sorts by created_at and counts notes per lead.
CREATE INDEX IF NOT EXISTS leads_created_at_idx ON leads (created_at);
CREATE INDEX IF NOT EXISTS notes_lead_id_idx ON notes (lead_id);