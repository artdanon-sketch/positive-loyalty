-- ─────────────────────────────────────────────────────────────────────────────
-- Заказы гостя с сайтов заведений и уведомления о них. docs/02, раздел 5.6.12.
--
-- Сайт присылает снимок заказа при каждом изменении → храним последний → гость
-- видит заказ в «Моих заказах» и получает сообщение в Telegram и в приложение.
--
-- ТОЛЬКО ДОБАВЛЯЕТ: три таблицы и три функции. Старый API их не знает и не
-- замечает — откат API миграцию откатывать не требует.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE "GuestOrder" (
  "id"             TEXT PRIMARY KEY,
  "tenantId"       TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "guestId"        TEXT NOT NULL REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  -- Чей это номер: у каждого сайта своя нумерация. Не FK — ключ сайта роли закрыт.
  "siteKeyId"      TEXT NOT NULL,
  "number"         INTEGER NOT NULL,
  "status"         TEXT NOT NULL,
  "needsReply"     BOOLEAN NOT NULL DEFAULT false,
  "paid"           BOOLEAN NOT NULL DEFAULT false,
  "total"          INTEGER NOT NULL,
  "items"          JSONB NOT NULL,
  "service"        TEXT,
  "prepMinutes"    INTEGER,
  "placedAt"       TIMESTAMP(3) NOT NULL,
  "dueAt"          TIMESTAMP(3),
  "staffMessageAt" TIMESTAMP(3),
  -- Когда сайт прочитал заказ: снимок старше этого не применяется.
  "asOf"           TIMESTAMP(3) NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX "GuestOrder_siteKeyId_number_key" ON "GuestOrder"("siteKeyId", "number");
CREATE INDEX "GuestOrder_guestId_placedAt_idx" ON "GuestOrder"("guestId", "placedAt");
CREATE INDEX "GuestOrder_tenantId_idx" ON "GuestOrder"("tenantId");

ALTER TABLE "GuestOrder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GuestOrder" FORCE ROW LEVEL SECURITY;

-- Пишет сайт — под контуром заведения; читает гость — только свои.
CREATE POLICY tenant_isolation ON "GuestOrder"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY guest_orders ON "GuestOrder"
  FOR SELECT
  USING ("guestId" = current_setting('app.guest_id', true));

-- Что сказать гостю. Строка заводится той же транзакцией, что и смена статуса:
-- упавшая отправка не теряет новость, а повтор снимка не шлёт её дважды.
CREATE TABLE "GuestOrderNotice" (
  "id"        TEXT PRIMARY KEY,
  "tenantId"  TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "guestId"   TEXT NOT NULL REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "orderId"   TEXT NOT NULL REFERENCES "GuestOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "kind"      TEXT NOT NULL,
  "attempts"  INTEGER NOT NULL DEFAULT 0,
  "nextAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Разобрано: доставлено, некуда слать или попытки кончились — чем именно, говорит outcome.
  "doneAt"    TIMESTAMP(3),
  "outcome"   TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "GuestOrderNotice_orderId_idx" ON "GuestOrderNotice"("orderId");
CREATE INDEX "GuestOrderNotice_nextAt_pending_idx" ON "GuestOrderNotice"("nextAt") WHERE "doneAt" IS NULL;

ALTER TABLE "GuestOrderNotice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GuestOrderNotice" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "GuestOrderNotice"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- Телефон с APK: токен Firebase. Web Push в WebView Android не работает.
CREATE TABLE "PushDevice" (
  "id"         TEXT PRIMARY KEY,
  "guestId"    TEXT NOT NULL REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "token"      TEXT NOT NULL,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "goneAt"     TIMESTAMP(3)
);

CREATE UNIQUE INDEX "PushDevice_token_key" ON "PushDevice"("token");
CREATE INDEX "PushDevice_guestId_goneAt_idx" ON "PushDevice"("guestId", "goneAt");

ALTER TABLE "PushDevice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PushDevice" FORCE ROW LEVEL SECURITY;
CREATE POLICY guest_device ON "PushDevice"
  USING ("guestId" = current_setting('app.guest_id', true))
  WITH CHECK ("guestId" = current_setting('app.guest_id', true));

DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  -- Чей это заказ: ключ сайта действует и участие — в заведении из его списка.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.site_order_member(p_key_hash text, p_membership_id text)
    RETURNS TABLE ("siteKeyId" text, "tenantId" text, "guestId" text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $body$
      SELECT k.id, m."tenantId", m."guestId"
      FROM %1$I."SiteKey" k
      LEFT JOIN %1$I."Membership" m
        ON m.id = p_membership_id AND m."tenantId" = ANY (k."tenantIds")
      WHERE k."keyHash" = p_key_hash AND k."revokedAt" IS NULL;
    $body$
  $fmt$, target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.site_order_member(text, text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.site_order_member(text, text) TO positive_app', target_schema);
  EXECUTE format('COMMENT ON FUNCTION %I.site_order_member(text, text) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — сайт присылает заказ гостя. Только при действующем '
      || 'ключе и только участие в его заведениях; наружу — одни идентификаторы.');

  -- Взять созревшие новости в работу. Разгребатель работает за все заведения сразу,
  -- а роли приложения без контура строк не видно. Взятое откладывается на две минуты:
  -- два процесса (выкатка) не отправят одно и то же, упавший — не потеряет.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.claim_order_notices(p_limit int)
    RETURNS TABLE ("id" text, "tenantId" text, "guestId" text, "orderId" text, "kind" text, "attempts" int, "createdAt" timestamp)
    LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
    AS $body$
      UPDATE %1$I."GuestOrderNotice" n
      SET "attempts" = n."attempts" + 1,
          "nextAt" = (now() AT TIME ZONE 'UTC') + interval '2 minutes'
      WHERE n.id IN (
        SELECT d.id FROM %1$I."GuestOrderNotice" d
        WHERE d."doneAt" IS NULL AND d."nextAt" <= (now() AT TIME ZONE 'UTC')
        ORDER BY d."createdAt", d.id
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
      )
      RETURNING n.id, n."tenantId", n."guestId", n."orderId", n."kind", n."attempts", n."createdAt";
    $body$
  $fmt$, target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.claim_order_notices(int) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.claim_order_notices(int) TO positive_app', target_schema);
  EXECUTE format('COMMENT ON FUNCTION %I.claim_order_notices(int) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — фоновая отправка новостей о заказах идёт за все '
      || 'заведения. Возвращает только идентификаторы; тексты и адреса читаются под контуром.');

  -- Телефон — за вошедшим гостем. Токен у телефона один на всех, кто на нём входил:
  -- строку прежнего гостя политика новому не покажет, поэтому переписывает функция.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.bind_push_device(p_id text, p_token text)
    RETURNS void
    LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
    AS $body$
      INSERT INTO %1$I."PushDevice" ("id", "guestId", "token", "createdAt", "lastSeenAt")
      SELECT p_id, g.id, p_token, (now() AT TIME ZONE 'UTC'), (now() AT TIME ZONE 'UTC')
      FROM %1$I."Guest" g
      WHERE g.id = current_setting('app.guest_id', true)
      ON CONFLICT ("token") DO UPDATE
        SET "guestId" = EXCLUDED."guestId", "lastSeenAt" = EXCLUDED."lastSeenAt", "goneAt" = NULL;
    $body$
  $fmt$, target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.bind_push_device(text, text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.bind_push_device(text, text) TO positive_app', target_schema);
  EXECUTE format('COMMENT ON FUNCTION %I.bind_push_device(text, text) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — телефон переходит к вошедшему гостю. Гость берётся '
      || 'из контура app.guest_id, а не из параметра.');
END
$migration$;
