-- Passes design §6.2. A migration of its own: PostgreSQL refuses a new enum value in the transaction that adds it.

-- A voucher redemption names its voucher, and nothing else does.
ALTER TABLE payment ADD CONSTRAINT payment_voucher_tender CHECK ((tender = 'voucher') = (gift_voucher_id IS NOT NULL));

-- Only a gateway payment reserves: every other tender is settled the moment it exists. Each pair is set together.
ALTER TABLE payment ADD CONSTRAINT payment_voucher_reserved CHECK (
  reserved_voucher_minor >= 0
  AND (reserved_voucher_id IS NULL) = (reserved_voucher_minor = 0)
  AND (reserved_voucher_id IS NULL OR tender = 'gateway'));
ALTER TABLE payment ADD CONSTRAINT payment_uses_reserved CHECK (
  reserved_uses >= 0
  AND (reserved_allowance_id IS NULL) = (reserved_uses = 0)
  AND (reserved_allowance_id IS NULL OR tender = 'gateway'));
