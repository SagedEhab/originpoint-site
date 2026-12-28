CREATE TABLE IF NOT EXISTS email_notifications (
 enquiry_id TEXT NOT NULL,
 recipient TEXT NOT NULL,
 sent_at TEXT,
 message_id TEXT,
 attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt_at INTEGER NOT NULL DEFAULT 0,
 claimed_until INTEGER NOT NULL DEFAULT 0,
 last_error TEXT,
 PRIMARY KEY (enquiry_id, recipient)
);
CREATE INDEX IF NOT EXISTS notifications_pending ON email_notifications(sent_at,next_attempt_at);
