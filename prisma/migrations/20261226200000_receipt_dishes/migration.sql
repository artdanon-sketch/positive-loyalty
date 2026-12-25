-- ─────────────────────────────────────────────────────────────────────────────
-- Что гость ел: состав чека кассы. docs/02, раздел 3.5б.
--
-- ТОЛЬКО ДОБАВЛЯЕТ одну таблицу. Старый API её не знает и не замечает — откат API
-- миграцию откатывать не требует.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE "ReceiptDishes" (
  "id"          TEXT PRIMARY KEY,
  "tenantId"    TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "guestId"     TEXT NOT NULL REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "receiptId"   TEXT NOT NULL,
  "siteOrderNo" INTEGER,
  "membershipId" TEXT NOT NULL,
  "items"       JSONB NOT NULL,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX "ReceiptDishes_tenantId_receiptId_key" ON "ReceiptDishes"("tenantId", "receiptId");
CREATE INDEX "ReceiptDishes_guestId_createdAt_idx" ON "ReceiptDishes"("guestId", "createdAt");

ALTER TABLE "ReceiptDishes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReceiptDishes" FORCE ROW LEVEL SECURITY;

-- Политики гостя намеренно нет: гостю состав не показывается.
CREATE POLICY tenant_isolation ON "ReceiptDishes"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
