-- ─────────────────────────────────────────────────────────────────────────────
-- Карточка посещений: N услуг — следующая в подарок. docs/02, раздел 3.12.
--
-- ТОЛЬКО ДОБАВЛЯЕТ: четыре пустые таблицы и необязательная колонка в очереди сообщений.
-- Заведение без строки в "VisitCard" механикой не пользуется, у прежних ничего не меняется.
-- Старый API новых таблиц не замечает — откат API миграцию откатывать не требует.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE "VisitCard" (
  "tenantId"   TEXT PRIMARY KEY REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "isActive"   BOOLEAN NOT NULL DEFAULT true,
  "needed"     INTEGER NOT NULL DEFAULT 9,
  "countBy"    TEXT NOT NULL DEFAULT 'OPTION',
  "withPoints" BOOLEAN NOT NULL DEFAULT true,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VisitCard_needed_check" CHECK ("needed" BETWEEN 2 AND 50),
  CONSTRAINT "VisitCard_countBy_check" CHECK ("countBy" IN ('OPTION', 'SERVICE'))
);

CREATE TABLE "VisitService" (
  "id"        TEXT PRIMARY KEY,
  "tenantId"  TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "section"   JSONB NOT NULL,
  "name"      JSONB NOT NULL,
  "options"   JSONB NOT NULL,
  "counts"    BOOLEAN NOT NULL DEFAULT true,
  "isActive"  BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "VisitService_tenantId_sortOrder_idx" ON "VisitService"("tenantId", "sortOrder");

CREATE TABLE "VisitGift" (
  "id"           TEXT PRIMARY KEY,
  "tenantId"     TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "guestId"      TEXT NOT NULL REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "membershipId" TEXT NOT NULL REFERENCES "Membership"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "item"         JSONB NOT NULL,
  "state"        TEXT NOT NULL DEFAULT 'ISSUED',
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "redeemedAt"   TIMESTAMP(3),
  "redeemedBy"   TEXT,
  "redeemKey"    TEXT,
  "voidedAt"     TIMESTAMP(3),
  -- Выданный подарок знает, когда и каким нажатием; невыданный — нет.
  CONSTRAINT "VisitGift_state_check" CHECK (
    "state" IN ('ISSUED', 'REDEEMED', 'VOID')
    AND ("state" = 'REDEEMED') = ("redeemedAt" IS NOT NULL AND "redeemKey" IS NOT NULL)
    AND ("state" = 'VOID') = ("voidedAt" IS NOT NULL)
  )
);
CREATE INDEX "VisitGift_membershipId_state_idx" ON "VisitGift"("membershipId", "state");
CREATE INDEX "VisitGift_tenantId_createdAt_idx" ON "VisitGift"("tenantId", "createdAt");

CREATE TABLE "VisitMark" (
  "id"             TEXT PRIMARY KEY,
  "tenantId"       TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "guestId"        TEXT NOT NULL REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "membershipId"   TEXT NOT NULL REFERENCES "Membership"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "serviceId"      TEXT NOT NULL REFERENCES "VisitService"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "optionKey"      TEXT NOT NULL,
  "item"           JSONB NOT NULL,
  "staffId"        TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "countedVisit"   BOOLEAN NOT NULL DEFAULT false,
  "giftId"         TEXT REFERENCES "VisitGift"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedAt"       TIMESTAMP(3),
  "voidedBy"       TEXT,
  -- Отменённая отметка в подарок не входит.
  CONSTRAINT "VisitMark_void_check" CHECK ("voidedAt" IS NULL OR "giftId" IS NULL)
);
CREATE UNIQUE INDEX "VisitMark_tenantId_idempotencyKey_key" ON "VisitMark"("tenantId", "idempotencyKey");
CREATE INDEX "VisitMark_membershipId_createdAt_idx" ON "VisitMark"("membershipId", "createdAt");
CREATE INDEX "VisitMark_tenantId_createdAt_idx" ON "VisitMark"("tenantId", "createdAt");
CREATE INDEX "VisitMark_giftId_idx" ON "VisitMark"("giftId");

ALTER TABLE "VisitCard" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VisitCard" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "VisitCard"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "VisitService" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VisitService" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "VisitService"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "VisitGift" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VisitGift" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "VisitGift"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "VisitMark" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VisitMark" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "VisitMark"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- Сообщение об отметке идёт той же очередью, что и о баллах. Условие ослабляется: прежние
-- строки ему отвечают, прежний API пишет ровно одно из двух старых полей.
ALTER TABLE "GuestPointsNotice" ADD COLUMN "visitMarkId" TEXT
  REFERENCES "VisitMark"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE UNIQUE INDEX "GuestPointsNotice_visitMarkId_key" ON "GuestPointsNotice"("visitMarkId");
ALTER TABLE "GuestPointsNotice" DROP CONSTRAINT "GuestPointsNotice_subject_check";
ALTER TABLE "GuestPointsNotice" ADD CONSTRAINT "GuestPointsNotice_subject_check"
  CHECK (num_nonnulls("entryId", "grantId", "visitMarkId") = 1);
