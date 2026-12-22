-- Две карты одного человека — одна (владелец 22.12.2026). docs/02, раздел 1.3.3.
-- Только добавляет: таблицу, две функции и одну политику чтения. Откат кода её не трогает.

-- Участие влито в другое: туда LedgerService пишет всё, что приходит позже.
ALTER TABLE "Membership" ADD COLUMN "mergedIntoId" TEXT;

-- CreateTable
CREATE TABLE "GuestCardMerge" (
    "id" TEXT NOT NULL,
    "survivorGuestId" TEXT NOT NULL,
    "absorbedGuestId" TEXT NOT NULL,
    "provider" "IdentityProvider" NOT NULL,
    "venues" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuestCardMerge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GuestCardMerge_absorbedGuestId_key" ON "GuestCardMerge"("absorbedGuestId");

-- CreateIndex
CREATE INDEX "GuestCardMerge_survivorGuestId_idx" ON "GuestCardMerge"("survivorGuestId");

-- AddForeignKey
ALTER TABLE "GuestCardMerge" ADD CONSTRAINT "GuestCardMerge_survivorGuestId_fkey" FOREIGN KEY ("survivorGuestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GuestCardMerge" ADD CONSTRAINT "GuestCardMerge_absorbedGuestId_fkey" FOREIGN KEY ("absorbedGuestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Журнал слияний пишется и читается только в гостевом контуре, и только своей стороной.
-- UPDATE и DELETE не выдаются: слияние необратимо, строка — запись о нём.
GRANT SELECT, INSERT ON TABLE "GuestCardMerge" TO positive_app;
ALTER TABLE "GuestCardMerge" ENABLE ROW LEVEL SECURITY;
CREATE POLICY guest_card_merge ON "GuestCardMerge"
  USING (
    "survivorGuestId" = current_setting('app.guest_id', true)
    OR "absorbedGuestId" = current_setting('app.guest_id', true)
  )
  WITH CHECK ("survivorGuestId" = current_setting('app.guest_id', true));

-- Обе функции — SECURITY DEFINER, как owner_network_venues: вопрос пересекает границу RLS.
DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  -- Все карты, влитые в эту, включая влитые в те раньше: цепочка A ← B ← C.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.merged_guest_ids(p_guest_id text)
    RETURNS SETOF text
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      WITH RECURSIVE chain(id) AS (
        SELECT m."absorbedGuestId" FROM %1$I."GuestCardMerge" m WHERE m."survivorGuestId" = p_guest_id
        UNION
        SELECT m."absorbedGuestId" FROM %1$I."GuestCardMerge" m JOIN chain c ON m."survivorGuestId" = c.id
      )
      SELECT id FROM chain
    $body$
  $fmt$, target_schema);

  -- Все ли заведения принадлежат одному владельцу сети POSitive. Признак тот же, что у
  -- переключателя заведений (owner_network_venues), но билет владельца засчитывается
  -- ещё 90 дней после срока: он продлевается, только когда владелец открывает бэк-офис
  -- из POSik, а принадлежность заведений от этого не меняется. Отозванный — не считается.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.same_owner_network(p_tenant_ids text[])
    RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT (SELECT count(DISTINCT x) FROM unnest(p_tenant_ids) x) <= 1
        OR EXISTS (
          SELECT 1
          FROM %1$I."PosOwnerAccess" a
          JOIN %1$I."Staff" s
            ON s.id = a."staffId" AND s."tenantId" = a."tenantId"
            AND s."isActive" AND s."role" = 'OWNER'
          WHERE a."tenantId" = ANY (p_tenant_ids)
            AND a."revokedAt" IS NULL
            AND a."expiresAt" > (now() AT TIME ZONE 'UTC') - interval '90 days'
          GROUP BY a."posUserId"
          HAVING count(DISTINCT a."tenantId") = (SELECT count(DISTINCT x) FROM unnest(p_tenant_ids) x)
        )
    $body$
  $fmt$, target_schema);

  EXECUTE format('REVOKE ALL ON FUNCTION %I.merged_guest_ids(text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.merged_guest_ids(text) TO positive_app', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.same_owner_network(text[]) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.same_owner_network(text[]) TO positive_app', target_schema);
END
$migration$;

-- Основная карта видит историю влитых: журнал неизменяем, переписать guestId нельзя.
-- Отдельная политика, а не правка guest_ledger: политики складываются через OR.
CREATE POLICY guest_ledger_merged ON "LedgerEntry"
  FOR SELECT
  USING ("guestId" IN (SELECT merged_guest_ids(current_setting('app.guest_id', true))));
