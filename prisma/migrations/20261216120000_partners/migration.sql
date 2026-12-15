-- Партнёры-блогеры. docs/02, разделы 3.11 и 5.6.11 · контракт POSitive ↔ Loyalty v1
-- (15.12.2026, ответы на замечания 16.12.2026).
--
-- Блогер приводит гостей; POSitive шлёт продажи по его промокоду, Loyalty считает
-- ставку, выдержку, «к выплате» и «Выплачено».
--
-- Только добавляет: четыре новые таблицы, ни одна существующая не меняется.
-- Телефонов здесь нет — только SHA-256 с солью заведения.


-- CreateEnum
CREATE TYPE "PartnerPayout" AS ENUM ('MONEY', 'POINTS');

-- CreateEnum
CREATE TYPE "PartnerEntryType" AS ENUM ('EARN', 'REVERSAL', 'PAYOUT');

-- CreateEnum
CREATE TYPE "PartnerSaleSource" AS ENUM ('SALE', 'COMMIT');

-- CreateTable
CREATE TABLE "Partner" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "promoCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phoneHash" TEXT,
    "membershipId" TEXT,
    "channelId" TEXT NOT NULL,
    "pctBp" INTEGER NOT NULL,
    "firstOrderFixed" INTEGER NOT NULL DEFAULT 0,
    "months" INTEGER,
    "cap" INTEGER,
    "payout" "PartnerPayout" NOT NULL DEFAULT 'MONEY',
    "holdDays" INTEGER NOT NULL DEFAULT 7,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "claimTokenHash" TEXT,
    "claimedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Partner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerGuest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "membershipId" TEXT,
    "phoneHash" TEXT,
    "firstAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerGuest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerSale" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "receiptKey" TEXT NOT NULL,
    "partnerId" TEXT,
    "partnerGuestId" TEXT,
    "source" "PartnerSaleSource" NOT NULL,
    "status" TEXT NOT NULL,
    "paidMoney" INTEGER NOT NULL,
    "refundedMoney" INTEGER NOT NULL DEFAULT 0,
    "epoch" INTEGER NOT NULL DEFAULT 0,
    "lastReceiptId" TEXT,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerSale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "type" "PartnerEntryType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "saleId" TEXT,
    "availableAt" TIMESTAMP(3) NOT NULL,
    "actorId" TEXT,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerEntry_pkey" PRIMARY KEY ("id"),
    -- Знак суммы держит база: плюс бывает только у начисления.
    CONSTRAINT "PartnerEntry_amount_sign" CHECK (
      ("type" = 'EARN' AND "amount" > 0) OR ("type" <> 'EARN' AND "amount" < 0)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "Partner_membershipId_key" ON "Partner"("membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "Partner_channelId_key" ON "Partner"("channelId");

-- CreateIndex
CREATE UNIQUE INDEX "Partner_claimTokenHash_key" ON "Partner"("claimTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "Partner_tenantId_promoCode_key" ON "Partner"("tenantId", "promoCode");

-- CreateIndex
CREATE UNIQUE INDEX "Partner_tenantId_phoneHash_key" ON "Partner"("tenantId", "phoneHash");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerGuest_membershipId_key" ON "PartnerGuest"("membershipId");

-- CreateIndex
CREATE INDEX "PartnerGuest_tenantId_partnerId_idx" ON "PartnerGuest"("tenantId", "partnerId");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerGuest_tenantId_phoneHash_key" ON "PartnerGuest"("tenantId", "phoneHash");

-- CreateIndex
CREATE INDEX "PartnerSale_tenantId_partnerId_idx" ON "PartnerSale"("tenantId", "partnerId");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerSale_tenantId_receiptKey_key" ON "PartnerSale"("tenantId", "receiptKey");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerEntry_idempotencyKey_key" ON "PartnerEntry"("idempotencyKey");

-- CreateIndex
CREATE INDEX "PartnerEntry_tenantId_partnerId_availableAt_idx" ON "PartnerEntry"("tenantId", "partnerId", "availableAt");

-- CreateIndex
CREATE INDEX "PartnerEntry_tenantId_saleId_idx" ON "PartnerEntry"("tenantId", "saleId");

-- AddForeignKey
ALTER TABLE "Partner" ADD CONSTRAINT "Partner_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Partner" ADD CONSTRAINT "Partner_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Partner" ADD CONSTRAINT "Partner_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "AcquisitionChannel"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PartnerGuest" ADD CONSTRAINT "PartnerGuest_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PartnerGuest" ADD CONSTRAINT "PartnerGuest_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PartnerGuest" ADD CONSTRAINT "PartnerGuest_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PartnerSale" ADD CONSTRAINT "PartnerSale_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PartnerSale" ADD CONSTRAINT "PartnerSale_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PartnerSale" ADD CONSTRAINT "PartnerSale_partnerGuestId_fkey" FOREIGN KEY ("partnerGuestId") REFERENCES "PartnerGuest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PartnerEntry" ADD CONSTRAINT "PartnerEntry_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PartnerEntry" ADD CONSTRAINT "PartnerEntry_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PartnerEntry" ADD CONSTRAINT "PartnerEntry_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "PartnerSale"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Возврат не больше оплаты, суммы не отрицательные.
ALTER TABLE "PartnerSale" ADD CONSTRAINT "PartnerSale_money" CHECK (
  "paidMoney" >= 0 AND "refundedMoney" >= 0 AND "refundedMoney" <= "paidMoney"
);

-- Гость блогера узнан хоть чем-то: участием или телефоном.
ALTER TABLE "PartnerGuest" ADD CONSTRAINT "PartnerGuest_identity" CHECK (
  "membershipId" IS NOT NULL OR "phoneHash" IS NOT NULL
);

-- Append-only, как ReferralCashEntry: деньги блогера не правятся, только дописываются.
CREATE OR REPLACE FUNCTION "partner_entry_append_only"()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION
    'PartnerEntry is append-only: % is forbidden.', TG_OP
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER "partner_entry_no_update_delete"
  BEFORE UPDATE OR DELETE ON "PartnerEntry"
  FOR EACH ROW
  EXECUTE FUNCTION "partner_entry_append_only"();

CREATE TRIGGER "partner_entry_no_truncate"
  BEFORE TRUNCATE ON "PartnerEntry"
  FOR EACH STATEMENT
  EXECUTE FUNCTION "partner_entry_append_only"();

ALTER TABLE "PartnerEntry" ENABLE ALWAYS TRIGGER "partner_entry_no_update_delete";
ALTER TABLE "PartnerEntry" ENABLE ALWAYS TRIGGER "partner_entry_no_truncate";

REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "PartnerEntry" FROM PUBLIC;

DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['positive_app', 'positive_admin', 'authenticated', 'anon', 'service_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE %I FROM %I', 'PartnerEntry', role_name);
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'positive_app') THEN
    EXECUTE 'GRANT SELECT, INSERT ON TABLE "PartnerEntry" TO positive_app';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE "Partner", "PartnerGuest", "PartnerSale" TO positive_app';
  END IF;
END;
$$;

-- Таблицы заведения — та же изоляция, что у остальных.
ALTER TABLE "Partner" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Partner"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "PartnerGuest" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "PartnerGuest"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "PartnerSale" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "PartnerSale"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "PartnerEntry" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "PartnerEntry"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
