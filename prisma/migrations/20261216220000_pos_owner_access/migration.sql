-- ─────────────────────────────────────────────────────────────────────────────
-- Один вход владельца сети на все его заведения (16.12.2026). docs/02, раздел 1.4.3.
--
-- ТОЛЬКО ДОБАВЛЯЕТ: таблица, пустая колонка и функция. Старый API их не знает —
-- откат API миграцию откатывать не требует.
-- ─────────────────────────────────────────────────────────────────────────────

-- Кого POSitive подтвердил владельцем сети этого заведения — и до какого числа.
-- Своя таблица, а не поле у сотрудника: владельцев сети бывает несколько, а строка
-- владельца в заведении одна; и отзыв относится к человеку, а не к строке.
CREATE TABLE "PosOwnerAccess" (
  "id"          TEXT PRIMARY KEY,
  "tenantId"    TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "posUserId"   TEXT NOT NULL,
  "staffId"     TEXT NOT NULL REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "expiresAt"   TIMESTAMP(3) NOT NULL,
  "revokedAt"   TIMESTAMP(3),
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "PosOwnerAccess_tenantId_posUserId_key" ON "PosOwnerAccess"("tenantId", "posUserId");
-- Переключатель ищет все заведения человека, «Команда» — всех людей сотрудника.
CREATE INDEX "PosOwnerAccess_posUserId_idx" ON "PosOwnerAccess"("posUserId");
CREATE INDEX "PosOwnerAccess_staffId_idx" ON "PosOwnerAccess"("staffId");

ALTER TABLE "PosOwnerAccess" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PosOwnerAccess" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "PosOwnerAccess"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON TABLE "PosOwnerAccess" TO positive_app;

-- Каким владельцем сети открыта сессия. NULL — вход по паролю, PIN, старые сессии.
ALTER TABLE "Session" ADD COLUMN "posOwnerId" TEXT;

-- Заведения того же владельца сети. Вопрос пересекает границу RLS, поэтому функция
-- SECURITY DEFINER — как auth_tenant_for_email. Все три аргумента — из подписанного
-- токена; тройка обязана сама быть действующим доступом, иначе ответ пуст.
-- Время — в UTC: Prisma пишет TIMESTAMP без пояса в UTC.
DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.owner_network_venues(p_tenant_id text, p_staff_id text, p_pos_user_id text)
    RETURNS TABLE ("tenantId" text, "staffId" text, "brandName" text)
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      WITH valid AS (
        SELECT a."tenantId", a."staffId", t."brandName"
        FROM %1$I."PosOwnerAccess" a
        JOIN %1$I."Staff" s
          ON s.id = a."staffId" AND s."tenantId" = a."tenantId"
          AND s."isActive" AND s."role" = 'OWNER'
        JOIN %1$I."Tenant" t ON t.id = a."tenantId"
        WHERE a."posUserId" = p_pos_user_id
          AND a."revokedAt" IS NULL
          AND a."expiresAt" > (now() AT TIME ZONE 'UTC')
          AND EXISTS (
            SELECT 1 FROM %1$I."PosLink" l
            WHERE l."tenantId" = a."tenantId" AND l."isActive" AND l."revokedAt" IS NULL
          )
      )
      SELECT v."tenantId", v."staffId", v."brandName"
      FROM valid v
      WHERE EXISTS (
        SELECT 1 FROM valid me WHERE me."tenantId" = p_tenant_id AND me."staffId" = p_staff_id
      )
      ORDER BY v."brandName", v."tenantId"
    $body$
  $fmt$, target_schema);

  EXECUTE format('REVOKE ALL ON FUNCTION %I.owner_network_venues(text, text, text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.owner_network_venues(text, text, text) TO positive_app', target_schema);
  EXECUTE format(
    'COMMENT ON FUNCTION %I.owner_network_venues(text, text, text) IS %L',
    target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — заведения одного владельца сети для переключателя. '
      || 'Аргументы только из подписанного токена. Расширять ответ — только с решения владельца.'
  );
END
$migration$;
