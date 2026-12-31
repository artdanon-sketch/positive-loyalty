-- ─────────────────────────────────────────────────────────────────────────────
-- Привязка заказа на сайте к карте BonusOK по QR и по кнопке (31.12.2026).
-- Владелец: «сайт спрашивает у вас есть бонусок… показывает кюар далее я телефоном
-- сканирую и у меня заказ привязывается к моему бонусок».
--
-- Сервер сайта (ключ plsk_) заводит заявку: хеш кода из QR, хеш секрета опроса,
-- знак сверки, срок 5 минут. Гость открывает /l/<код>, входит и жмёт «Подключить» —
-- заявка получает его участие. Сайт опрашивает своим секретом и узнаёт карту.
--
-- Таблица роли приложения закрыта ЦЕЛИКОМ, как SiteKey: сайт и гость ходят только
-- через функции SECURITY DEFINER ниже. Каждая проверяет ровно своё: сайт — свой
-- ключ, гость — код из ссылки, подтверждение — участие этого гостя в заведении
-- заявки. Одно подтверждение ловит UPDATE … WHERE status = 'WAITING'.
--
-- ТОЛЬКО ДОБАВЛЯЕТ: одна таблица и пять функций. Откат API миграцию откатывать
-- не требует — старый API их не знает.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE "SiteLink" (
  "id"           TEXT PRIMARY KEY,
  "siteKeyId"    TEXT NOT NULL REFERENCES "SiteKey"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "tenantId"     TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "codeHash"     TEXT NOT NULL UNIQUE,
  "pollHash"     TEXT NOT NULL UNIQUE,
  "mark"         TEXT NOT NULL,
  "device"       TEXT NOT NULL CHECK ("device" IN ('pc', 'phone')),
  -- Сайт, с которого заказ: туда «Вернуться к заказу». Проверен API по адресам заказа заведений ключа.
  "returnUrl"    TEXT,
  "status"       TEXT NOT NULL DEFAULT 'WAITING' CHECK ("status" IN ('WAITING', 'CONFIRMED', 'DECLINED')),
  "guestId"      TEXT REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "membershipId" TEXT REFERENCES "Membership"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "expiresAt"    TIMESTAMP(3) NOT NULL,
  "decidedAt"    TIMESTAMP(3),
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Поиск — по хешам (UNIQUE). expiresAt — под будущую чистку старых строк.
CREATE INDEX "SiteLink_expiresAt_idx" ON "SiteLink"("expiresAt");

ALTER TABLE "SiteLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SiteLink" FORCE ROW LEVEL SECURITY;

-- Явный запрет, а не «RLS без политик»: сторож rls-coverage видит осознанное решение.
CREATE POLICY site_link_closed ON "SiteLink" USING (false) WITH CHECK (false);

REVOKE ALL ON TABLE "SiteLink" FROM positive_app;

-- Время — в UTC: Prisma пишет TIMESTAMP без пояса в UTC, а now() отдаёт момент в поясе сеанса.
DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  -- Завести заявку: ключ действует и заведение — его. Иначе ни строки.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.site_link_create(
      p_key_hash text, p_tenant_id text, p_code_hash text, p_poll_hash text,
      p_mark text, p_device text, p_ttl_seconds integer, p_return_url text
    )
    RETURNS TABLE ("expiresAt" timestamp(3))
    LANGUAGE sql
    VOLATILE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      INSERT INTO %1$I."SiteLink" ("id", "siteKeyId", "tenantId", "codeHash", "pollHash", "mark", "device", "returnUrl", "expiresAt")
      SELECT gen_random_uuid()::text, k.id, p_tenant_id, p_code_hash, p_poll_hash, p_mark, p_device, p_return_url,
             (now() AT TIME ZONE 'UTC') + make_interval(secs => p_ttl_seconds)
      FROM %1$I."SiteKey" k
      WHERE k."keyHash" = p_key_hash
        AND k."revokedAt" IS NULL
        AND p_tenant_id = ANY (k."tenantIds")
      RETURNING "expiresAt";
    $body$
  $fmt$, target_schema);

  -- Опрос сайта: только своим ключом и своим секретом. Имя и баланс — лишь после «Подключить»,
  -- и не дольше часа: дольше сайту карта этой заявки не нужна.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.site_link_poll(p_key_hash text, p_poll_hash text)
    RETURNS TABLE (
      "status" text, "expiresAt" timestamp(3), "membershipId" text, "name" text,
      "points" integer, "venueId" text, "venueName" text
    )
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT
        CASE WHEN l.status = 'WAITING' AND l."expiresAt" <= (now() AT TIME ZONE 'UTC') THEN 'EXPIRED'
             WHEN l.status = 'CONFIRMED' AND l."decidedAt" < (now() AT TIME ZONE 'UTC') - interval '1 hour' THEN 'EXPIRED'
             ELSE l.status END,
        l."expiresAt",
        CASE WHEN l.status = 'CONFIRMED' AND l."decidedAt" >= (now() AT TIME ZONE 'UTC') - interval '1 hour' THEN m.id END,
        CASE WHEN l.status = 'CONFIRMED' AND l."decidedAt" >= (now() AT TIME ZONE 'UTC') - interval '1 hour' THEN g."displayName" END,
        CASE WHEN l.status = 'CONFIRMED' AND l."decidedAt" >= (now() AT TIME ZONE 'UTC') - interval '1 hour' THEN m."pointsBalance" END,
        t.id, t."brandName"
      FROM %1$I."SiteLink" l
      JOIN %1$I."SiteKey" k ON k.id = l."siteKeyId" AND k."keyHash" = p_key_hash AND k."revokedAt" IS NULL
      JOIN %1$I."Tenant" t ON t.id = l."tenantId"
      LEFT JOIN %1$I."Membership" m ON m.id = l."membershipId"
      LEFT JOIN %1$I."Guest" g ON g.id = l."guestId"
      WHERE l."pollHash" = p_poll_hash;
    $body$
  $fmt$, target_schema);

  -- Что видит отсканировавший, без входа: заведения, знак, срок. Ни гостя, ни заказа.
  -- ordering — адрес сайта заведения из его настроек: туда «Вернуться к заказу» с того же телефона.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.site_link_peek(p_code_hash text)
    RETURNS TABLE (
      "status" text, "expiresAt" timestamp(3), "mark" text, "device" text,
      "tenantId" text, "venueName" text, "venues" text[], "ordering" jsonb, "returnUrl" text,
      "tenantIds" text[]
    )
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT
        CASE WHEN l.status = 'WAITING' AND l."expiresAt" <= (now() AT TIME ZONE 'UTC') THEN 'EXPIRED' ELSE l.status END,
        l."expiresAt", l.mark, l.device, t.id, t."brandName",
        ARRAY(
          SELECT tt."brandName"
          FROM unnest(k."tenantIds") WITH ORDINALITY AS u(tid, pos)
          JOIN %1$I."Tenant" tt ON tt.id = u.tid
          ORDER BY u.pos
        ),
        t.settings -> 'ordering',
        l."returnUrl",
        k."tenantIds"
      FROM %1$I."SiteLink" l
      JOIN %1$I."SiteKey" k ON k.id = l."siteKeyId"
      JOIN %1$I."Tenant" t ON t.id = l."tenantId"
      WHERE l."codeHash" = p_code_hash;
    $body$
  $fmt$, target_schema);

  -- «Подключить»: одно подтверждение на заявку, в срок, участием ЭТОГО гостя в заведении заявки.
  -- Вторая вкладка и второй сканер ждут блокировку строки, перепроверяют status и не находят ничего.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.site_link_confirm(p_code_hash text, p_guest_id text, p_membership_id text)
    RETURNS TABLE ("device" text)
    LANGUAGE sql
    VOLATILE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      UPDATE %1$I."SiteLink" l
      SET status = 'CONFIRMED', "guestId" = p_guest_id, "membershipId" = p_membership_id,
          "decidedAt" = (now() AT TIME ZONE 'UTC')
      FROM %1$I."Membership" m
      WHERE l."codeHash" = p_code_hash
        AND l.status = 'WAITING'
        AND l."expiresAt" > (now() AT TIME ZONE 'UTC')
        AND m.id = p_membership_id
        AND m."guestId" = p_guest_id
        AND m."tenantId" = l."tenantId"
      RETURNING l.device;
    $body$
  $fmt$, target_schema);

  -- «Это не я»: заявка гаснет, сайт предложит новый код. Только ждущую и в срок.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.site_link_decline(p_code_hash text)
    RETURNS TABLE ("status" text)
    LANGUAGE sql
    VOLATILE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      UPDATE %1$I."SiteLink" l
      SET status = 'DECLINED', "decidedAt" = (now() AT TIME ZONE 'UTC')
      WHERE l."codeHash" = p_code_hash
        AND l.status = 'WAITING'
        AND l."expiresAt" > (now() AT TIME ZONE 'UTC')
      RETURNING l.status;
    $body$
  $fmt$, target_schema);

  EXECUTE format('REVOKE ALL ON FUNCTION %I.site_link_create(text, text, text, text, text, text, integer, text) FROM PUBLIC', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.site_link_poll(text, text) FROM PUBLIC', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.site_link_peek(text) FROM PUBLIC', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.site_link_confirm(text, text, text) FROM PUBLIC', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.site_link_decline(text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.site_link_create(text, text, text, text, text, text, integer, text) TO positive_app', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.site_link_poll(text, text) TO positive_app', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.site_link_peek(text) TO positive_app', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.site_link_confirm(text, text, text) TO positive_app', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.site_link_decline(text) TO positive_app', target_schema);

  EXECUTE format('COMMENT ON FUNCTION %I.site_link_poll(text, text) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — сайт своим ключом и секретом опроса узнаёт карту, '
      || 'подключённую гостем: участие, имя (маскирует API), баланс. Расширять ответ — только с решения владельца.');
  EXECUTE format('COMMENT ON FUNCTION %I.site_link_peek(text) IS %L', target_schema,
    'SECURITY DEFINER: по коду из QR — только заведения, знак сверки и срок. Ни гостя, ни заказа.');
  EXECUTE format('COMMENT ON FUNCTION %I.site_link_confirm(text, text, text) IS %L', target_schema,
    'SECURITY DEFINER: одно подтверждение заявки, в срок, участием этого гостя в её заведении.');
END
$migration$;
