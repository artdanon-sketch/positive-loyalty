-- ─────────────────────────────────────────────────────────────────────────────
-- Переписка заведения с одним гостем. docs/02, раздел 5.15.1.
--
-- ТОЛЬКО ДОБАВЛЯЕТ: две таблицы и функцию. Старый API их не знает; таблица
-- GuestMessage («Жалобы и предложения») не меняется — откат кода возвращает
-- прежнюю вкладку со всеми обращениями и ответами.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE "GuestDialog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "lastMessageAt" TIMESTAMP(3) NOT NULL,
    "lastAuthor" TEXT NOT NULL,
    "teamUnread" INTEGER NOT NULL DEFAULT 0,
    "guestUnread" INTEGER NOT NULL DEFAULT 0,
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuestDialog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "GuestDialogMessage" (
    "id" TEXT NOT NULL,
    "dialogId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "staffId" TEXT,
    "text" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "delivery" TEXT,
    "channels" TEXT[],
    "failure" TEXT,
    "telegramBot" TEXT,
    "telegramMessageId" INTEGER,
    "guestMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuestDialogMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "GuestDialog_tenantId_lastMessageAt_idx" ON "GuestDialog"("tenantId", "lastMessageAt");
CREATE INDEX "GuestDialog_guestId_lastMessageAt_idx" ON "GuestDialog"("guestId", "lastMessageAt");
CREATE UNIQUE INDEX "GuestDialog_tenantId_guestId_key" ON "GuestDialog"("tenantId", "guestId");
CREATE UNIQUE INDEX "GuestDialogMessage_guestMessageId_key" ON "GuestDialogMessage"("guestMessageId");
CREATE INDEX "GuestDialogMessage_dialogId_createdAt_idx" ON "GuestDialogMessage"("dialogId", "createdAt");
CREATE INDEX "GuestDialogMessage_tenantId_createdAt_idx" ON "GuestDialogMessage"("tenantId", "createdAt");
CREATE INDEX "GuestDialogMessage_guestId_telegramMessageId_idx" ON "GuestDialogMessage"("guestId", "telegramMessageId");
CREATE UNIQUE INDEX "GuestDialogMessage_dialogId_dedupeKey_key" ON "GuestDialogMessage"("dialogId", "dedupeKey");

ALTER TABLE "GuestDialog" ADD CONSTRAINT "GuestDialog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GuestDialog" ADD CONSTRAINT "GuestDialog_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GuestDialogMessage" ADD CONSTRAINT "GuestDialogMessage_dialogId_fkey" FOREIGN KEY ("dialogId") REFERENCES "GuestDialog"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GuestDialogMessage" ADD CONSTRAINT "GuestDialogMessage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GuestDialogMessage" ADD CONSTRAINT "GuestDialogMessage_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GuestDialogMessage" ADD CONSTRAINT "GuestDialogMessage_guestMessageId_fkey" FOREIGN KEY ("guestMessageId") REFERENCES "GuestMessage"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Обращения → переписка ────────────────────────────────────────────────────
--
-- Одна функция на все случаи: перенос накопленного (ниже), новое обращение из
-- приложения и обращения, записанные старым кодом в секунды выкладки или после
-- отката. Повторный вызов ничего не задваивает.
--
-- НЕ SECURITY DEFINER намеренно: под контуром заведения она видит и переносит только
-- его обращения, под владельцем базы (эта миграция) — все.
DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.adopt_guest_messages()
    RETURNS void
    LANGUAGE plpgsql
    SET search_path = ''
    AS $body$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM %1$I."GuestMessage" g
        WHERE NOT EXISTS (SELECT 1 FROM %1$I."GuestDialogMessage" m WHERE m."guestMessageId" = g.id)
      ) THEN
        RETURN;
      END IF;

      INSERT INTO %1$I."GuestDialog" ("id", "tenantId", "guestId", "lastMessageAt", "lastAuthor")
      SELECT gen_random_uuid()::text, g."tenantId", g."guestId", min(g."createdAt"), 'GUEST'
      FROM %1$I."GuestMessage" g
      WHERE NOT EXISTS (SELECT 1 FROM %1$I."GuestDialogMessage" m WHERE m."guestMessageId" = g.id)
      GROUP BY g."tenantId", g."guestId"
      ON CONFLICT ("tenantId", "guestId") DO NOTHING;

      WITH moved AS (
        INSERT INTO %1$I."GuestDialogMessage"
          ("id", "dialogId", "tenantId", "guestId", "author", "text", "dedupeKey", "channels", "guestMessageId", "createdAt")
        SELECT gen_random_uuid()::text, d.id, g."tenantId", g."guestId", 'GUEST', g."text", 'message:' || g.id, '{}', g.id, g."createdAt"
        FROM %1$I."GuestMessage" g
        JOIN %1$I."GuestDialog" d ON d."tenantId" = g."tenantId" AND d."guestId" = g."guestId"
        WHERE NOT EXISTS (SELECT 1 FROM %1$I."GuestDialogMessage" m WHERE m."guestMessageId" = g.id)
        ON CONFLICT DO NOTHING
        RETURNING "dialogId", "guestMessageId"
      ),
      replies AS (
        INSERT INTO %1$I."GuestDialogMessage"
          ("id", "dialogId", "tenantId", "guestId", "author", "staffId", "text", "dedupeKey", "delivery", "channels", "createdAt")
        SELECT gen_random_uuid()::text, moved."dialogId", g."tenantId", g."guestId", 'TEAM', g."repliedBy", g."reply",
               'reply:' || g.id, 'IN_APP', '{}', greatest(g."repliedAt", g."createdAt" + interval '1 millisecond')
        FROM moved JOIN %1$I."GuestMessage" g ON g.id = moved."guestMessageId"
        WHERE g."reply" IS NOT NULL
        ON CONFLICT DO NOTHING
        RETURNING "dialogId", "createdAt"
      ),
      fresh AS (
        SELECT moved."dialogId",
               count(*) FILTER (WHERE g."reply" IS NULL)::int AS waiting,
               max(g."createdAt") AS guest_at,
               (SELECT max(r."createdAt") FROM replies r WHERE r."dialogId" = moved."dialogId") AS team_at
        FROM moved JOIN %1$I."GuestMessage" g ON g.id = moved."guestMessageId"
        GROUP BY moved."dialogId"
      )
      UPDATE %1$I."GuestDialog" d
      SET "teamUnread" = d."teamUnread" + fresh.waiting,
          "lastAuthor" = CASE
            WHEN greatest(fresh.guest_at, fresh.team_at) < d."lastMessageAt" THEN d."lastAuthor"
            WHEN fresh.team_at > fresh.guest_at THEN 'TEAM' ELSE 'GUEST' END,
          "lastMessageAt" = greatest(d."lastMessageAt", fresh.guest_at, fresh.team_at),
          -- Гость написал сам — значит, ждёт ответа: остановка снята.
          "stoppedAt" = CASE WHEN fresh.guest_at > d."stoppedAt" THEN NULL ELSE d."stoppedAt" END
      FROM fresh
      WHERE d.id = fresh."dialogId";
    END
    $body$
  $fmt$, target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.adopt_guest_messages() FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.adopt_guest_messages() TO positive_app', target_schema);
END
$migration$;

-- Перенос — ДО включения RLS: политики с FORCE не пустили бы и владельца базы.
SELECT adopt_guest_messages();

-- ── Права и RLS ──────────────────────────────────────────────────────────────
--
-- DELETE не выдаётся: переписку не стирают. SELECT, INSERT и UPDATE роль приложения
-- получает правилом по умолчанию (миграция 20260828100000).

ALTER TABLE "GuestDialog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GuestDialog" FORCE ROW LEVEL SECURITY;
ALTER TABLE "GuestDialogMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GuestDialogMessage" FORCE ROW LEVEL SECURITY;

-- Пишет и читает заведение — только своё. Гость свои переписки только читает:
-- его сообщения сервер записывает под контуром заведения, проверив участие.
CREATE POLICY tenant_isolation ON "GuestDialog"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY guest_dialogs ON "GuestDialog"
  FOR SELECT
  USING ("guestId" = current_setting('app.guest_id', true));

CREATE POLICY tenant_isolation ON "GuestDialogMessage"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY guest_dialog_messages ON "GuestDialogMessage"
  FOR SELECT
  USING ("guestId" = current_setting('app.guest_id', true));
