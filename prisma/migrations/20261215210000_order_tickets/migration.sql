-- ─────────────────────────────────────────────────────────────────────────────
-- «Заказать» из приложения: сайт заведения узнаёт гостя. docs/02, раздел 5.6.11.
--
-- Гость нажал «Заказать» → API выдаёт одноразовый билет (120 с) → приложение
-- открывает сайт с `#lt=<билет>` → сайт своим ключом меняет билет на имя и
-- телефон гостя → заказ помечен «из лояльности».
--
-- ТОЛЬКО ДОБАВЛЯЕТ: две новые таблицы и одна функция. Старый API их не знает
-- и не замечает — откат API миграцию откатывать не требует.
-- ─────────────────────────────────────────────────────────────────────────────

-- Билет. Тот же вид, что у приглашения в бота заведения (VenueBotLink): хеш,
-- срок, отметка использования, политика гостевого контура.
CREATE TABLE "OrderTicket" (
  "id"         TEXT PRIMARY KEY,
  "tenantId"   TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "guestId"    TEXT NOT NULL REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "ticketHash" TEXT NOT NULL UNIQUE,
  "expiresAt"  TIMESTAMP(3) NOT NULL,
  "usedAt"     TIMESTAMP(3),
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Обмен ищет по ticketHash (UNIQUE); (tenantId, guestId) — погасить прежние билеты
-- гостя при выдаче нового; expiresAt — под будущую чистку старых строк.
CREATE INDEX "OrderTicket_tenantId_guestId_idx" ON "OrderTicket"("tenantId", "guestId");
CREATE INDEX "OrderTicket_expiresAt_idx" ON "OrderTicket"("expiresAt");

ALTER TABLE "OrderTicket" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderTicket" FORCE ROW LEVEL SECURITY;

-- Выдаёт билет гость — под своим контуром. Обменивает сайт — через функцию ниже.
CREATE POLICY guest_order_ticket ON "OrderTicket"
  USING ("guestId" = current_setting('app.guest_id', true))
  WITH CHECK ("guestId" = current_setting('app.guest_id', true));

-- Ключ сайта. Роли приложения закрыт ЦЕЛИКОМ: права по умолчанию
-- (ALTER DEFAULT PRIVILEGES из 20260828100000) выдали бы ей SELECT, INSERT и
-- UPDATE, поэтому отбираем явно — как у таблиц админки платформы.
CREATE TABLE "SiteKey" (
  "id"        TEXT PRIMARY KEY,
  "name"      TEXT NOT NULL UNIQUE,
  "keyHash"   TEXT NOT NULL UNIQUE,
  "tenantIds" TEXT[] NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3)
);

ALTER TABLE "SiteKey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SiteKey" FORCE ROW LEVEL SECURITY;

-- Политика-запрет: строк не видит никто, кроме владельца базы (скрипт выдачи)
-- и функции SECURITY DEFINER. Явная, а не «RLS без политик», — чтобы сторож
-- rls-coverage видел осознанное решение, а не забытую политику.
CREATE POLICY site_key_closed ON "SiteKey" USING (false) WITH CHECK (false);

REVOKE ALL ON TABLE "SiteKey" FROM positive_app;

-- ─── Обмен билета ────────────────────────────────────────────────────────────
--
-- Одной командой: ключ сайта действует → билет его заведения, не просрочен и не
-- использован → отметить использованным и вернуть гостя. Повтор (и два
-- одновременных обмена) ловит UPDATE … WHERE "usedAt" IS NULL: второй дождётся
-- блокировки строки, перепроверит условие и не найдёт ничего.
--
-- Билет чужого заведения НЕ гасится: сайт с чужим ключом не должен уметь
-- «сжечь» билет, который гость открыл на правильном сайте.
--
-- Время — в UTC: Prisma пишет TIMESTAMP без пояса в UTC, а now() отдаёт момент
-- в поясе сеанса.
DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.redeem_order_ticket(p_key_hash text, p_ticket_hash text)
    RETURNS TABLE (
      "membershipId" text,
      "name" text,
      "phone" text,
      "locale" text,
      "venueId" text,
      "venueName" text
    )
    LANGUAGE sql
    VOLATILE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      WITH site AS (
        SELECT k."tenantIds"
        FROM %1$I."SiteKey" k
        WHERE k."keyHash" = p_key_hash
          AND k."revokedAt" IS NULL
      ),
      used AS (
        UPDATE %1$I."OrderTicket" o
        SET "usedAt" = (now() AT TIME ZONE 'UTC')
        FROM site
        WHERE o."ticketHash" = p_ticket_hash
          AND o."usedAt" IS NULL
          AND o."expiresAt" > (now() AT TIME ZONE 'UTC')
          AND o."tenantId" = ANY (site."tenantIds")
        RETURNING o."tenantId", o."guestId"
      )
      SELECT m.id, g."displayName", g."phoneE164", g.locale, t.id, t."brandName"
      FROM used u
      JOIN %1$I."Membership" m ON m."guestId" = u."guestId" AND m."tenantId" = u."tenantId"
      JOIN %1$I."Guest" g ON g.id = u."guestId"
      JOIN %1$I."Tenant" t ON t.id = u."tenantId";
    $body$
  $fmt$, target_schema);

  EXECUTE format('REVOKE ALL ON FUNCTION %I.redeem_order_ticket(text, text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.redeem_order_ticket(text, text) TO positive_app', target_schema);
  EXECUTE format(
    'COMMENT ON FUNCTION %I.redeem_order_ticket(text, text) IS %L',
    target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — сайт заведения меняет одноразовый билет '
      || '«Заказать» на имя, телефон и язык гостя. Только при действующем ключе сайта '
      || 'и только для его заведений. Расширять ответ — только с решения владельца.'
  );
END
$migration$;
