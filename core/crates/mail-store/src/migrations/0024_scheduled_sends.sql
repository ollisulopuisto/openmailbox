CREATE TABLE scheduled_send (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  subject         TEXT NOT NULL,
  recipients_json TEXT NOT NULL,
  envelope_from   TEXT NOT NULL,
  envelope_json   TEXT NOT NULL,
  raw             TEXT NOT NULL,
  draft_raw       TEXT NOT NULL,
  due_at          INTEGER NOT NULL,
  confirmed       INTEGER NOT NULL DEFAULT 0,
  reply_email_id  INTEGER,
  draft_email_id  INTEGER
);
