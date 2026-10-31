-- notifications design §3.2. A migration of its own: PostgreSQL refuses a new enum value in the transaction that adds it.
ALTER TABLE centre_settings ADD CONSTRAINT centre_settings_reminder_lead CHECK (reminder_lead_hours BETWEEN 0 AND 168);

ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_outcome CHECK (
  CASE status
    WHEN 'sent' THEN sent_at IS NOT NULL AND outcome IS NULL
    WHEN 'skipped' THEN outcome IS NOT NULL AND sent_at IS NULL
    WHEN 'failed' THEN outcome IS NOT NULL AND sent_at IS NULL
    WHEN 'sending' THEN claimed_at IS NOT NULL
    ELSE outcome IS NULL
  END AND attempts >= 0);
