-- ─────────────────────────────────────────────────────────────────────────────
-- Фоновые задачи под ролью приложения. docs/02, раздел 5.4.2.
--
-- Рассылки, автосценарии, сгорание баллов, награды кассирам и боты заведений искали
-- работу запросом без контура заведения — «владельцем базы». На боевой API ходит
-- ролью positive_app, и политики молча отдавали ноль строк: задачи не сделали ничего
-- ни разу (проверено на боевой 16.12.2026).
--
-- ИЗОЛЯЦИЯ НЕ ОСЛАБЛЕНА: политики прежние. Функции ниже отдают фоновой задаче только
-- идентификаторы, а данные она читает под контуром своего заведения.
--
-- Старому API миграция не мешает: новые колонки он не читает, функций не зовёт.
-- ─────────────────────────────────────────────────────────────────────────────

-- Получатель взят в отправку. Взятого второй раз не берут: процесс, убитый посередине,
-- не пришлёт гостю второе сообщение — владелец увидит его в «не дошло».
ALTER TABLE "BroadcastRecipient" ADD COLUMN "claimedAt" TIMESTAMP(3);
-- Почему рассылка остановлена, не дойдя до конца: BEFORE_FIX | STALE. null — не останавливали.
ALTER TABLE "Broadcast" ADD COLUMN "stopReason" TEXT;

-- ЗАСТРЯВШЕЕ САМО НЕ УХОДИТ. Рассылка, чьё время прошло, пока отправка не работала,
-- останавливается: что с ней делать, решает владелец. Назначенные на будущее — живут.
UPDATE "Broadcast"
SET "status" = 'CANCELLED', "stopReason" = 'BEFORE_FIX', "finishedAt" = (now() AT TIME ZONE 'UTC')
WHERE "status" IN ('SCHEDULED', 'SENDING') AND "sendAt" <= (now() AT TIME ZONE 'UTC');

-- То же с автосценариями: включённый когда-то и ни разу не сработавший написал бы всем
-- «спящим» в первый же проход. Владелец включит его заново, зная, что теперь он работает.
UPDATE "AutomationRule" SET "enabled" = false WHERE "enabled" AND "lastRunAt" IS NULL;

DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  -- У каких заведений есть работа для фоновой задачи.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.background_tenants(p_job text, p_now timestamptz)
    RETURNS TABLE ("tenantId" text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $body$
      SELECT DISTINCT b."tenantId" FROM %1$I."Broadcast" b
      WHERE p_job = 'BROADCASTS' AND b."status" IN ('SCHEDULED', 'SENDING')
        AND b."sendAt" <= (p_now AT TIME ZONE 'UTC')
      UNION ALL
      SELECT DISTINCT a."tenantId" FROM %1$I."AutomationRule" a
      WHERE p_job = 'AUTOMATIONS' AND a."enabled"
        AND (a."lastRunAt" IS NULL OR a."lastRunAt" < (p_now AT TIME ZONE 'UTC') - interval '1 day')
      UNION ALL
      SELECT t.id FROM %1$I."Tenant" t
      WHERE p_job = 'POINTS_EXPIRY' AND t."settings" ->> 'pointsExpireDays' IS NOT NULL
      UNION ALL
      SELECT t.id FROM %1$I."Tenant" t
      WHERE p_job = 'STAFF_REWARDS' AND (
        t."settings" -> 'staffReward' ->> 'enabled' = 'true'
        -- Доплату выключили, а обещанное дозревает и снимается за отменённые чеки.
        OR EXISTS (
          SELECT 1 FROM %1$I."StaffReward" s
          WHERE s."tenantId" = t.id AND (s."state" = 'PENDING'
            OR (s."state" = 'VESTED' AND s."createdAt" >= (p_now AT TIME ZONE 'UTC') - interval '2 days'))
        )
      )
      UNION ALL
      SELECT v."tenantId" FROM %1$I."VenueBot" v
      WHERE p_job = 'VENUE_BOTS' AND v."isActive";
    $body$
  $fmt$, target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.background_tenants(text, timestamptz) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.background_tenants(text, timestamptz) TO positive_app', target_schema);
  EXECUTE format('COMMENT ON FUNCTION %I.background_tenants(text, timestamptz) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — фоновая задача идёт по всем заведениям и без контура '
      || 'не видит ни одного. Отдаёт только идентификаторы заведений; данные — под контуром каждого.');

  -- У кого из гостей есть куда прислать уведомление. Подписки заведению не видны
  -- (адрес устройства — не его дело), поэтому — только ответ «есть» и только про
  -- участников заведения, чей контур открыт.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.guests_with_device(p_guest_ids text[], p_web boolean, p_app boolean)
    RETURNS TABLE ("guestId" text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $body$
      SELECT m."guestId" FROM %1$I."Membership" m
      WHERE m."tenantId" = current_setting('app.tenant_id', true)
        AND m."guestId" = ANY (p_guest_ids)
        AND (
          (p_web AND EXISTS (SELECT 1 FROM %1$I."PushSubscription" s
                             WHERE s."guestId" = m."guestId" AND s."goneAt" IS NULL))
          OR (p_app AND EXISTS (SELECT 1 FROM %1$I."PushDevice" d
                                WHERE d."guestId" = m."guestId" AND d."goneAt" IS NULL))
        );
    $body$
  $fmt$, target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.guests_with_device(text[], boolean, boolean) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.guests_with_device(text[], boolean, boolean) TO positive_app', target_schema);
  EXECUTE format('COMMENT ON FUNCTION %I.guests_with_device(text[], boolean, boolean) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — рассылке нужно знать, дойдёт ли уведомление. Адресов '
      || 'не отдаёт; отвечает только об участниках заведения из контура app.tenant_id.');

  -- Гость запустил бота заведения по своей ссылке. Строка ссылки закрыта контуром гостя,
  -- а кто пришёл, бот узнаёт только из самой ссылки. Проверка и отметка — одной командой.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.claim_venue_bot_link(p_code_hash text)
    RETURNS TABLE ("guestId" text)
    LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
    AS $body$
      UPDATE %1$I."VenueBotLink" l
      SET "usedAt" = (now() AT TIME ZONE 'UTC')
      WHERE l."codeHash" = p_code_hash
        AND l."tenantId" = current_setting('app.tenant_id', true)
        AND l."usedAt" IS NULL
        AND l."expiresAt" > (now() AT TIME ZONE 'UTC')
      RETURNING l."guestId";
    $body$
  $fmt$, target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.claim_venue_bot_link(text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.claim_venue_bot_link(text) TO positive_app', target_schema);
  EXECUTE format('COMMENT ON FUNCTION %I.claim_venue_bot_link(text) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — меняет одноразовый код из ссылки бота на гостя. '
      || 'Только код заведения из контура app.tenant_id.');
END
$migration$;
