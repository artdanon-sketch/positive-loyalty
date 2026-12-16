-- ─────────────────────────────────────────────────────────────────────────────
-- Спецпредложения: «купил на ฿800 — завтра скидка ฿150, 2 дня». docs/02, раздел 5.3.1.
--
-- ТОЛЬКО ДОБАВЛЯЕТ: три необязательные колонки, таблица и функция. Старый API их не знает
-- и не замечает — откат API миграцию откатывать не требует. Выданные раньше коды
-- действуют как прежде: startsAt у них пуст, то есть «с выдачи».
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE "OfferGrant" ADD COLUMN "startsAt" TIMESTAMP(3);
ALTER TABLE "OfferGrant" ADD COLUMN "redeemedBenefit" INTEGER;
ALTER TABLE "OfferGrant" ADD COLUMN "redeemedPaid" INTEGER;

CREATE TABLE "OfferGrantNotice" (
  "id"        TEXT PRIMARY KEY,
  "tenantId"  TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "guestId"   TEXT NOT NULL REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "grantId"   TEXT NOT NULL REFERENCES "OfferGrant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "kind"      TEXT NOT NULL,
  "attempts"  INTEGER NOT NULL DEFAULT 0,
  "nextAt"    TIMESTAMP(3) NOT NULL,
  "doneAt"    TIMESTAMP(3),
  "outcome"   TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Одно сообщение каждого вида на код: повтор выдачи второго не заведёт.
CREATE UNIQUE INDEX "OfferGrantNotice_grantId_kind_key" ON "OfferGrantNotice"("grantId", "kind");
CREATE INDEX "OfferGrantNotice_nextAt_pending_idx" ON "OfferGrantNotice"("nextAt") WHERE "doneAt" IS NULL;

ALTER TABLE "OfferGrantNotice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OfferGrantNotice" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "OfferGrantNotice"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  -- Взять созревшие сообщения в работу — как claim_order_notices: разгребатель идёт за все
  -- заведения, а роли приложения без контура строк не видно. Взятое откладывается на две
  -- минуты: два процесса (выкатка) не отправят одно и то же, упавший — не потеряет.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.claim_offer_notices(p_limit int)
    RETURNS TABLE ("id" text, "tenantId" text, "guestId" text, "grantId" text, "kind" text, "attempts" int, "createdAt" timestamp)
    LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
    AS $body$
      UPDATE %1$I."OfferGrantNotice" n
      SET "attempts" = n."attempts" + 1,
          "nextAt" = (now() AT TIME ZONE 'UTC') + interval '2 minutes'
      WHERE n.id IN (
        SELECT d.id FROM %1$I."OfferGrantNotice" d
        WHERE d."doneAt" IS NULL AND d."nextAt" <= (now() AT TIME ZONE 'UTC')
        ORDER BY d."nextAt", d.id
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
      )
      RETURNING n.id, n."tenantId", n."guestId", n."grantId", n."kind", n."attempts", n."createdAt";
    $body$
  $fmt$, target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.claim_offer_notices(int) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.claim_offer_notices(int) TO positive_app', target_schema);
  EXECUTE format('COMMENT ON FUNCTION %I.claim_offer_notices(int) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — фоновая отправка сообщений о спецпредложениях идёт '
      || 'за все заведения. Возвращает только идентификаторы; тексты и адреса читаются под контуром.');
END
$migration$;
