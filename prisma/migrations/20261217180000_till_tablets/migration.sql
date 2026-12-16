-- ─────────────────────────────────────────────────────────────────────────────
-- Планшеты программы кассира (16.12.2026). docs/02, раздел 1.4.4.
--
-- Владелец подключает планшет одноразовым кодом (QR в «Команде»), дальше кассир
-- выбирает своё имя и вводит PIN. Кода устройства на человека больше не нужно.
--
-- ТОЛЬКО ДОБАВЛЯЕТ: таблица и функция. Старый API их не знает — откат API
-- миграцию откатывать не требует.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE "TillTablet" (
  "id"            TEXT PRIMARY KEY,
  "tenantId"      TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "label"         TEXT NOT NULL,
  "pairCodeHash"  TEXT,
  "pairExpiresAt" TIMESTAMP(3),
  "keyHash"       TEXT,
  "createdBy"     TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "pairedAt"      TIMESTAMP(3),
  "lastSeenAt"    TIMESTAMP(3),
  "revokedAt"     TIMESTAMP(3)
);

CREATE UNIQUE INDEX "TillTablet_pairCodeHash_key" ON "TillTablet"("pairCodeHash");
CREATE UNIQUE INDEX "TillTablet_keyHash_key" ON "TillTablet"("keyHash");
CREATE INDEX "TillTablet_tenantId_idx" ON "TillTablet"("tenantId");

ALTER TABLE "TillTablet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TillTablet" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "TillTablet"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON TABLE "TillTablet" TO positive_app;

-- Чей это планшет — до входа, как auth_tenant_for_device. Принимает ХЕШ ключа планшета
-- или одноразового кода и отдаёт один идентификатор заведения, больше ничего.
-- Время — в UTC: Prisma пишет TIMESTAMP без пояса в UTC.
DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.auth_tenant_for_tablet(p_hash text)
    RETURNS text
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT t."tenantId"
      FROM %1$I."TillTablet" t
      WHERE t."revokedAt" IS NULL
        AND (
          t."keyHash" = p_hash
          OR (t."pairCodeHash" = p_hash AND t."pairExpiresAt" > (now() AT TIME ZONE 'UTC'))
        )
      LIMIT 1
    $body$
  $fmt$, target_schema);

  EXECUTE format('REVOKE ALL ON FUNCTION %I.auth_tenant_for_tablet(text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.auth_tenant_for_tablet(text) TO positive_app', target_schema);
  EXECUTE format(
    'COMMENT ON FUNCTION %I.auth_tenant_for_tablet(text) IS %L',
    target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — чей это планшет, до входа кассира. '
      || 'Отдаёт только tenantId. Расширять возвращаемое значение нельзя — это граница изоляции.'
  );
END
$migration$;
