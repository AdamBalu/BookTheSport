-- CreateEnum
CREATE TYPE "ledger_account_kind" AS ENUM ('customer_credit', 'order', 'gift_voucher', 'pass', 'benefit_provider', 'revenue', 'gateway_clearing', 'cash', 'card_terminal', 'credit_breakage', 'write_off', 'cash_rounding', 'migration_equity');

-- CreateEnum
CREATE TYPE "ledger_transaction_kind" AS ENUM ('order_charge', 'order_adjustment', 'payment', 'credit_top_up', 'credit_spend', 'voucher_issue', 'voucher_redeem', 'pass_settlement', 'benefit_settlement', 'refund', 'fee_waiver', 'credit_expiry', 'credit_payout', 'profile_merge', 'opening_balance', 'imported_settlement');

-- CreateTable
CREATE TABLE "ledger_account" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "kind" "ledger_account_kind" NOT NULL,
    "customer_profile_id" UUID,
    "order_id" UUID,
    "benefit_provider_id" UUID,
    "currency" "currency" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "ledger_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_transaction" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "actor_staff_id" UUID,
    "kind" "ledger_transaction_kind" NOT NULL,
    "actor_kind" "actor_kind" NOT NULL,
    "currency" "currency" NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "ledger_transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entry" (
    "id" BIGSERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "order_due_part_id" UUID,
    "booking_id" UUID,
    "amount_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "ledger_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ledger_account_centre_id_id_key" ON "ledger_account"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transaction_centre_id_id_key" ON "ledger_transaction"("centre_id", "id");

-- CreateIndex
CREATE INDEX "ledger_entry_centre_id_account_id_idx" ON "ledger_entry"("centre_id", "account_id");

-- CreateIndex
CREATE INDEX "ledger_entry_centre_id_booking_id_idx" ON "ledger_entry"("centre_id", "booking_id");

-- CreateIndex
CREATE INDEX "ledger_entry_centre_id_order_due_part_id_idx" ON "ledger_entry"("centre_id", "order_due_part_id");

-- CreateIndex
CREATE INDEX "ledger_entry_centre_id_transaction_id_idx" ON "ledger_entry"("centre_id", "transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entry_centre_id_id_key" ON "ledger_entry"("centre_id", "id");

-- AddForeignKey
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_centre_id_order_id_fkey" FOREIGN KEY ("centre_id", "order_id") REFERENCES "sales_order"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_centre_id_benefit_provider_id_fkey" FOREIGN KEY ("centre_id", "benefit_provider_id") REFERENCES "benefit_provider"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transaction" ADD CONSTRAINT "ledger_transaction_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transaction" ADD CONSTRAINT "ledger_transaction_centre_id_actor_staff_id_fkey" FOREIGN KEY ("centre_id", "actor_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_centre_id_transaction_id_fkey" FOREIGN KEY ("centre_id", "transaction_id") REFERENCES "ledger_transaction"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_centre_id_account_id_fkey" FOREIGN KEY ("centre_id", "account_id") REFERENCES "ledger_account"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_centre_id_order_due_part_id_fkey" FOREIGN KEY ("centre_id", "order_due_part_id") REFERENCES "sales_order_due_part"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_centre_id_booking_id_fkey" FOREIGN KEY ("centre_id", "booking_id") REFERENCES "booking"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-SQL (payments design §2.1, §3.2): what the schema DSL cannot express.

-- All three tables are tenant data (ADR-0010).
SELECT app_enable_tenant_rls('ledger_account');
SELECT app_enable_tenant_rls('ledger_transaction');
SELECT app_enable_tenant_rls('ledger_entry');

-- Append-only for the runtime role. bts_platform keeps its rights: a restore brings orders and ledger back as one unit
-- (design §2.1, ERD Choice 60).
REVOKE UPDATE, DELETE ON ledger_transaction, ledger_entry FROM bts_app;
REVOKE DELETE ON ledger_account FROM bts_app;

-- Each owner kind names exactly its owner; a system account names none. gift_voucher and pass have no owner column yet,
-- so they are refused until their card adds it and widens this.
ALTER TABLE ledger_account ADD CONSTRAINT ledger_account_owner CHECK (
  CASE
    WHEN kind = 'customer_credit' THEN
      customer_profile_id IS NOT NULL AND order_id IS NULL AND benefit_provider_id IS NULL
    WHEN kind = 'order' THEN
      customer_profile_id IS NULL AND order_id IS NOT NULL AND benefit_provider_id IS NULL
    WHEN kind = 'benefit_provider' THEN
      customer_profile_id IS NULL AND order_id IS NULL AND benefit_provider_id IS NOT NULL
    WHEN kind IN ('gift_voucher', 'pass') THEN false
    ELSE customer_profile_id IS NULL AND order_id IS NULL AND benefit_provider_id IS NULL
  END);

-- One account per owner, one system account per kind: posting resolves accounts with createMany skipDuplicates.
CREATE UNIQUE INDEX ledger_account_one_system ON ledger_account (centre_id, kind)
  WHERE kind NOT IN ('customer_credit', 'order', 'benefit_provider', 'gift_voucher', 'pass');
CREATE UNIQUE INDEX ledger_account_one_credit ON ledger_account (centre_id, customer_profile_id)
  WHERE kind = 'customer_credit';
CREATE UNIQUE INDEX ledger_account_one_order ON ledger_account (centre_id, order_id) WHERE kind = 'order';
CREATE UNIQUE INDEX ledger_account_one_provider ON ledger_account (centre_id, benefit_provider_id)
  WHERE kind = 'benefit_provider';

ALTER TABLE ledger_entry ADD CONSTRAINT ledger_entry_amount CHECK (amount_minor <> 0);

-- Every transaction sums to zero, checked at commit, so the entries of one posting may arrive in any order (XC-10).
CREATE FUNCTION ledger_transaction_balanced_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$
BEGIN
  IF (SELECT sum(amount_minor) FROM ledger_entry
      WHERE centre_id = NEW.centre_id AND transaction_id = NEW.transaction_id) <> 0 THEN
    RAISE EXCEPTION 'ledger_transaction_balanced: transaction % does not sum to zero', NEW.transaction_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION ledger_transaction_balanced_guard() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ledger_transaction_balanced AFTER INSERT ON ledger_entry
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_transaction_balanced_guard();

-- Credit never below zero (BKG-13): debit positive, so a customer_credit account's sum never goes above 0.
CREATE FUNCTION ledger_credit_not_negative_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$
BEGIN
  IF (SELECT kind FROM ledger_account WHERE centre_id = NEW.centre_id AND id = NEW.account_id) = 'customer_credit'
    AND (SELECT sum(amount_minor) FROM ledger_entry
         WHERE centre_id = NEW.centre_id AND account_id = NEW.account_id) > 0 THEN
    RAISE EXCEPTION 'ledger_credit_not_negative: credit account % would go below zero', NEW.account_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION ledger_credit_not_negative_guard() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ledger_credit_not_negative AFTER INSERT ON ledger_entry
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_credit_not_negative_guard();
