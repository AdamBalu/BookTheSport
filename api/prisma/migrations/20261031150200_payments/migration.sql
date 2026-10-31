-- CreateEnum
CREATE TYPE "tender" AS ENUM ('gateway', 'cash', 'card_terminal');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('created', 'pending', 'paid', 'cancelled', 'failed');

-- CreateEnum
CREATE TYPE "refund_status" AS ENUM ('pending', 'sending', 'accepted', 'needs_check', 'failed');

-- CreateEnum
CREATE TYPE "refund_reason" AS ENUM ('closure', 'customer_request', 'service_problem', 'price_change', 'recording_error', 'other', 'customer_cancelled', 'payment_too_late', 'surplus');

-- CreateEnum
CREATE TYPE "gateway_event_outcome" AS ENUM ('processed', 'duplicate', 'ignored_unknown', 'mismatch');

-- CreateTable
CREATE TABLE "payment" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "customer_profile_id" UUID NOT NULL,
    "gateway_account_id" UUID,
    "ledger_transaction_id" UUID,
    "recorded_by_staff_id" UUID,
    "held_order_id" UUID,
    "tender" "tender" NOT NULL,
    "provider" "payment_provider",
    "provider_transaction_id" TEXT,
    "channel" TEXT,
    "status" "payment_status" NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "rounding_minor" INTEGER NOT NULL DEFAULT 0,
    "tendered_minor" INTEGER,
    "currency" "currency" NOT NULL,
    "test_mode" BOOLEAN NOT NULL DEFAULT false,
    "redirect_url" TEXT,
    "checkout_snapshot" JSONB,
    "client_request_id" TEXT,
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_part" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "order_due_part_id" UUID NOT NULL,
    "booking_id" UUID,
    "amount_minor" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "payment_part_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_gateway_event" (
    "id" BIGSERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "payment_id" UUID,
    "provider" "payment_provider" NOT NULL,
    "provider_event_key" TEXT NOT NULL,
    "source_ip" TEXT NOT NULL,
    "outcome" "gateway_event_outcome",
    "processed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "payment_gateway_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_refund" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "payment_id" UUID,
    "booking_id" UUID,
    "ledger_transaction_id" UUID NOT NULL,
    "reversal_transaction_id" UUID,
    "staff_id" UUID,
    "actor_kind" "actor_kind" NOT NULL,
    "target" "refund_target" NOT NULL,
    "tender" "tender",
    "status" "refund_status" NOT NULL,
    "reason" "refund_reason" NOT NULL,
    "note" TEXT,
    "amount_minor" INTEGER NOT NULL,
    "rounding_minor" INTEGER NOT NULL DEFAULT 0,
    "send_attempts" INTEGER NOT NULL DEFAULT 0,
    "sending_at" TIMESTAMPTZ(3),
    "accepted_at" TIMESTAMPTZ(3),
    "client_request_id" TEXT,
    "provider_refund_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "payment_refund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_centre_id_paid_at_idx" ON "payment"("centre_id", "paid_at");

-- CreateIndex
CREATE INDEX "payment_centre_id_status_created_at_idx" ON "payment"("centre_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "payment_centre_id_customer_profile_id_idx" ON "payment"("centre_id", "customer_profile_id");

-- CreateIndex
CREATE INDEX "payment_centre_id_held_order_id_idx" ON "payment"("centre_id", "held_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_centre_id_id_key" ON "payment"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_centre_id_ledger_transaction_id_key" ON "payment"("centre_id", "ledger_transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_centre_id_provider_provider_transaction_id_key" ON "payment"("centre_id", "provider", "provider_transaction_id");

-- CreateIndex
CREATE INDEX "payment_part_centre_id_payment_id_idx" ON "payment_part"("centre_id", "payment_id");

-- CreateIndex
CREATE INDEX "payment_part_centre_id_order_id_idx" ON "payment_part"("centre_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_part_centre_id_id_key" ON "payment_part"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_gateway_event_centre_id_id_key" ON "payment_gateway_event"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_gateway_event_centre_id_provider_provider_event_key_key" ON "payment_gateway_event"("centre_id", "provider", "provider_event_key");

-- CreateIndex
CREATE INDEX "payment_refund_centre_id_status_idx" ON "payment_refund"("centre_id", "status");

-- CreateIndex
CREATE INDEX "payment_refund_centre_id_payment_id_idx" ON "payment_refund"("centre_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_refund_centre_id_id_key" ON "payment_refund"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_refund_centre_id_ledger_transaction_id_key" ON "payment_refund"("centre_id", "ledger_transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_refund_centre_id_reversal_transaction_id_key" ON "payment_refund"("centre_id", "reversal_transaction_id");

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_centre_id_gateway_account_id_fkey" FOREIGN KEY ("centre_id", "gateway_account_id") REFERENCES "payment_gateway_account"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_centre_id_ledger_transaction_id_fkey" FOREIGN KEY ("centre_id", "ledger_transaction_id") REFERENCES "ledger_transaction"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_centre_id_recorded_by_staff_id_fkey" FOREIGN KEY ("centre_id", "recorded_by_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_centre_id_held_order_id_fkey" FOREIGN KEY ("centre_id", "held_order_id") REFERENCES "sales_order"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_part" ADD CONSTRAINT "payment_part_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_part" ADD CONSTRAINT "payment_part_centre_id_payment_id_fkey" FOREIGN KEY ("centre_id", "payment_id") REFERENCES "payment"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_part" ADD CONSTRAINT "payment_part_centre_id_order_id_fkey" FOREIGN KEY ("centre_id", "order_id") REFERENCES "sales_order"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_part" ADD CONSTRAINT "payment_part_centre_id_order_due_part_id_fkey" FOREIGN KEY ("centre_id", "order_due_part_id") REFERENCES "sales_order_due_part"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_part" ADD CONSTRAINT "payment_part_centre_id_booking_id_fkey" FOREIGN KEY ("centre_id", "booking_id") REFERENCES "booking"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_gateway_event" ADD CONSTRAINT "payment_gateway_event_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_gateway_event" ADD CONSTRAINT "payment_gateway_event_centre_id_payment_id_fkey" FOREIGN KEY ("centre_id", "payment_id") REFERENCES "payment"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refund" ADD CONSTRAINT "payment_refund_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refund" ADD CONSTRAINT "payment_refund_centre_id_order_id_fkey" FOREIGN KEY ("centre_id", "order_id") REFERENCES "sales_order"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refund" ADD CONSTRAINT "payment_refund_centre_id_payment_id_fkey" FOREIGN KEY ("centre_id", "payment_id") REFERENCES "payment"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refund" ADD CONSTRAINT "payment_refund_centre_id_booking_id_fkey" FOREIGN KEY ("centre_id", "booking_id") REFERENCES "booking"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refund" ADD CONSTRAINT "payment_refund_centre_id_ledger_transaction_id_fkey" FOREIGN KEY ("centre_id", "ledger_transaction_id") REFERENCES "ledger_transaction"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refund" ADD CONSTRAINT "payment_refund_centre_id_reversal_transaction_id_fkey" FOREIGN KEY ("centre_id", "reversal_transaction_id") REFERENCES "ledger_transaction"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refund" ADD CONSTRAINT "payment_refund_centre_id_staff_id_fkey" FOREIGN KEY ("centre_id", "staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-SQL (payments design §3.2): what the schema DSL cannot express.

-- All four tables are tenant data (ADR-0010).
SELECT app_enable_tenant_rls('payment');
SELECT app_enable_tenant_rls('payment_part');
SELECT app_enable_tenant_rls('payment_gateway_event');
SELECT app_enable_tenant_rls('payment_refund');

-- A record of money is never removed by the runtime role, and a part never changes. bts_platform keeps its rights: a
-- restore replaces them as a unit with the orders and the ledger (design §2.1).
REVOKE UPDATE, DELETE ON payment_part FROM bts_app;
REVOKE DELETE ON payment, payment_gateway_event, payment_refund FROM bts_app;

ALTER TABLE payment ADD CONSTRAINT payment_amount CHECK (amount_minor > 0);
ALTER TABLE payment_part ADD CONSTRAINT payment_part_amount CHECK (amount_minor > 0);
ALTER TABLE payment_refund ADD CONSTRAINT payment_refund_amount CHECK (amount_minor > 0);

-- A gateway payment names its provider and its pinned account; desk money names neither.
ALTER TABLE payment ADD CONSTRAINT payment_gateway_tender CHECK (
  CASE
    WHEN tender = 'gateway' THEN provider IS NOT NULL AND gateway_account_id IS NOT NULL
    ELSE provider IS NULL AND gateway_account_id IS NULL
  END);

-- One live payment per held order: the second start answers PAYMENT_IN_PROGRESS (design §2.5).
CREATE UNIQUE INDEX payment_one_live_for_held_order ON payment (centre_id, held_order_id)
  WHERE status IN ('created', 'pending');

-- A double tap returns the first answer (design §2.11). With the tender, because one desk request carries one
-- clientRequestId and up to two tenders, and each tender is its own Payment; a replay reads them all by the id.
CREATE UNIQUE INDEX payment_client_request ON payment (centre_id, client_request_id, tender)
  WHERE client_request_id IS NOT NULL;
CREATE UNIQUE INDEX payment_refund_client_request ON payment_refund (centre_id, client_request_id)
  WHERE client_request_id IS NOT NULL;
