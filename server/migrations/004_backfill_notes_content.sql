-- 003 added notes.content but its backfill ran before any rows had content,
-- so older notes were left empty. Copy the body into content where it is missing.
UPDATE notes SET content = body WHERE content IS NULL;