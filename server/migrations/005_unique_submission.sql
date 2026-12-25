-- One enquiry per submission_id. Rows without a submission_id are not affected.
CREATE UNIQUE INDEX IF NOT EXISTS leads_submission_id_unique
  ON leads (submission_id)
  WHERE submission_id IS NOT NULL;