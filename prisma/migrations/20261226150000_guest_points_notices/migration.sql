-- ─────────────────────────────────────────────────────────────────────────────
-- Личные сообщения гостю о баллах и подарках. docs/02, раздел 5.6.15.
--
-- ТОЛЬКО ДОБАВЛЯЕТ: колонка со значением по умолчанию, таблица и функция. Старый API их не
-- замечает — откат API миграцию откатывать не требует.
--
-- ПРОШЛЫЕ ОПЕРАЦИИ СЮДА НЕ ПОПАДАЮТ: очередь пуста, строку заводит только новая запись
-- журнала. Первый запуск никому ничего не рассылает.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE "Guest" ADD COLUMN "pointsNotices" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "GuestPointsNotice" (
  "id"        TEXT PRIMARY KEY,
  "tenantId"  TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "guestId"   TEXT NOT NULL REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "entryId"   TEXT REFERENCES "LedgerEntry"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "grantId"   TEXT REFERENCES "OfferGrant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "attempts"  INTEGER NOT NULL DEFAULT 0,
  "nextAt"    TIMESTAMP(3) NOT NULL,
  "doneAt"    TIMESTAMP(3),
  "outcome"   TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GuestPointsNotice_subject_check" CHECK (("entryId" IS NULL) <> ("grantId" IS NULL))
);

-- Одна строка на операцию: повтор запроса второй не заведёт.
CREATE UNIQUE INDEX "GuestPointsNotice_entryId_key" ON "GuestPointsNotice"("entryId");
CREATE UNIQUE INDEX "GuestPointsNotice_grantId_key" ON "GuestPointsNotice"("grantId");
CREATE INDEX "GuestPointsNotice_tenantId_guestId_createdAt_idx" ON "GuestPointsNotice"("tenantId", "guestId", "createdAt");
CREATE INDEX "GuestPointsNotice_nextAt_pending_idx" ON "GuestPointsNotice"("nextAt") WHERE "doneAt" IS NULL;

ALTER TABLE "GuestPointsNotice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GuestPointsNotice" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "GuestPointsNotice"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  -- Взять созревшее в работу — как claim_offer_notices: разгребатель идёт за все заведения,
  -- а роли приложения без контура строк не видно. Взятое откладывается на две минуты:
  -- упавший процесс сообщения не потеряет.
  --
  -- БЕРЁТ ГОСТЯ ЦЕЛИКОМ, а не строку: списание, подарок и начисление одного чека — три строки,
  -- а сообщение одно. Вместе с созревшей забираются и те, что созреют за десять секунд: ноги
  -- одного чека рождаются в долях секунды друг от друга.
  --
  -- ЗАМОК НА ВЕСЬ ВЫЗОВ, а не SKIP LOCKED: второй сервер забрал бы оставшиеся строки того же
  -- чека и отправил бы второе сообщение. Не достался замок — придёт через три секунды.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.claim_points_notices(p_limit int)
    RETURNS TABLE ("id" text, "tenantId" text, "guestId" text, "entryId" text, "grantId" text, "attempts" int, "createdAt" timestamp)
    LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
    AS $body$
    #variable_conflict use_column
    DECLARE
      moment timestamp := now() AT TIME ZONE 'UTC';
    BEGIN
      IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtext(%2$L)) THEN
        RETURN;
      END IF;

      RETURN QUERY
      WITH due AS (
        SELECT d."tenantId" AS t, d."guestId" AS g
        FROM %1$I."GuestPointsNotice" d
        WHERE d."doneAt" IS NULL AND d."nextAt" <= moment
        GROUP BY d."tenantId", d."guestId"
        ORDER BY min(d."nextAt"), d."tenantId", d."guestId"
        LIMIT p_limit
      )
      UPDATE %1$I."GuestPointsNotice" n
      SET "attempts" = n."attempts" + 1,
          "nextAt" = moment + interval '2 minutes'
      FROM due
      WHERE n."tenantId" = due.t AND n."guestId" = due.g
        AND n."doneAt" IS NULL AND n."nextAt" <= moment + interval '10 seconds'
      RETURNING n."id", n."tenantId", n."guestId", n."entryId", n."grantId", n."attempts", n."createdAt"::timestamp;
    END
    $body$
  $fmt$, target_schema, target_schema || '.claim_points_notices');
  EXECUTE format('REVOKE ALL ON FUNCTION %I.claim_points_notices(int) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.claim_points_notices(int) TO positive_app', target_schema);
  EXECUTE format('COMMENT ON FUNCTION %I.claim_points_notices(int) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — фоновая отправка сообщений о баллах идёт за все '
      || 'заведения. Возвращает только идентификаторы; тексты и адреса читаются под контуром.');
END
$migration$;
