-- Награда за друзей деньгами. docs/02, раздел 5.6.9.
--
-- Владелец 07.12.2026: тот, кто привёл гостя, получает награду «либо в реальных
-- деньгах, либо в кэшбэке, либо в баллах» — «и так и так, в зависимости кому что
-- я выберу». Способ — у каждого гостя свой (Membership.referralRewardMode),
-- по умолчанию баллы: у всех существующих гостей поведение не меняется.
--
-- Только добавляет: колонка со значением по умолчанию и новая таблица.

CREATE TYPE "ReferralRewardMode" AS ENUM ('POINTS', 'CASH');

CREATE TYPE "ReferralCashType" AS ENUM ('EARN', 'REVERSAL', 'PAYOUT');

ALTER TABLE "Membership" ADD COLUMN "referralRewardMode" "ReferralRewardMode" NOT NULL DEFAULT 'POINTS';

CREATE TABLE "ReferralCashEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "type" "ReferralCashType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "friendMembershipId" TEXT,
    "receiptId" TEXT,
    "reversalOfId" TEXT,
    "actorId" TEXT,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferralCashEntry_pkey" PRIMARY KEY ("id"),
    -- Знак суммы держит база, а не только сервис: плюс бывает только у начисления.
    CONSTRAINT "ReferralCashEntry_amount_sign" CHECK (
      ("type" = 'EARN' AND "amount" > 0) OR ("type" <> 'EARN' AND "amount" < 0)
    )
);

CREATE UNIQUE INDEX "ReferralCashEntry_idempotencyKey_key" ON "ReferralCashEntry"("idempotencyKey");
CREATE UNIQUE INDEX "ReferralCashEntry_reversalOfId_key" ON "ReferralCashEntry"("reversalOfId");
CREATE INDEX "ReferralCashEntry_tenantId_membershipId_createdAt_idx" ON "ReferralCashEntry"("tenantId", "membershipId", "createdAt");
CREATE INDEX "ReferralCashEntry_tenantId_receiptId_idx" ON "ReferralCashEntry"("tenantId", "receiptId");

ALTER TABLE "ReferralCashEntry" ADD CONSTRAINT "ReferralCashEntry_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ReferralCashEntry" ADD CONSTRAINT "ReferralCashEntry_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ReferralCashEntry" ADD CONSTRAINT "ReferralCashEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "ReferralCashEntry"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Append-only, как LedgerEntry: деньги к выплате не правятся, только дописываются.
CREATE OR REPLACE FUNCTION "referral_cash_append_only"()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION
    'ReferralCashEntry is append-only: % is forbidden.', TG_OP
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER "referral_cash_no_update_delete"
  BEFORE UPDATE OR DELETE ON "ReferralCashEntry"
  FOR EACH ROW
  EXECUTE FUNCTION "referral_cash_append_only"();

CREATE TRIGGER "referral_cash_no_truncate"
  BEFORE TRUNCATE ON "ReferralCashEntry"
  FOR EACH STATEMENT
  EXECUTE FUNCTION "referral_cash_append_only"();

ALTER TABLE "ReferralCashEntry" ENABLE ALWAYS TRIGGER "referral_cash_no_update_delete";
ALTER TABLE "ReferralCashEntry" ENABLE ALWAYS TRIGGER "referral_cash_no_truncate";

REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "ReferralCashEntry" FROM PUBLIC;

DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['positive_app', 'positive_admin', 'authenticated', 'anon', 'service_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE %I FROM %I', 'ReferralCashEntry', role_name);
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'positive_app') THEN
    EXECUTE 'GRANT SELECT, INSERT ON TABLE "ReferralCashEntry" TO positive_app';
  END IF;
END;
$$;

-- Таблица заведения — та же изоляция, что у остальных.
ALTER TABLE "ReferralCashEntry" ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "ReferralCashEntry"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
