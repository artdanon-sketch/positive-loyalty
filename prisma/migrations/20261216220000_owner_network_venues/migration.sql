-- Один вход владельца сети на все его заведения и переключатель заведения (16.12.2026).
-- docs/02, раздел 1.4.3. Только добавляет: колонка пустая у всех, старый API её не читает,
-- функцию не вызывает. Откатывать миграцию при откате API не нужно.

-- Владелец снял связку с POSik в «Команде». Без этой отметки следующий же билет
-- владельца связал бы человека снова, и «Отвязать» ничего бы не значило.
ALTER TABLE "Staff" ADD COLUMN "posUserUnlinkedAt" TIMESTAMP(3);

-- Заведения того же владельца. Вопрос пересекает границу RLS, поэтому функция
-- SECURITY DEFINER — как auth_tenant_for_email. Аргументы — сотрудник ИЗ ТОКЕНА:
-- принимать сюда posUserId нельзя, по нему перебирались бы чужие сети.
-- Заведение попадает в ответ, только если в нём ТОТ ЖЕ человек POSitive связан
-- с действующим ВЛАДЕЛЬЦЕМ и жива связка кассы. Своё заведение отдаётся всегда.
DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.owner_network_venues(p_tenant_id text, p_staff_id text)
    RETURNS TABLE ("tenantId" text, "staffId" text, "brandName" text)
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT t.id::text, s.id::text, t."brandName"
      FROM %1$I."Staff" me
      JOIN %1$I."Staff" s
        ON s.id = me.id OR s."posUserId" = me."posUserId"
      JOIN %1$I."Tenant" t ON t.id = s."tenantId"
      WHERE me.id::text = p_staff_id
        AND me."tenantId"::text = p_tenant_id
        AND me."isActive" AND me."role" = 'OWNER'
        AND s."isActive" AND s."role" = 'OWNER'
        AND (
          s.id = me.id
          OR EXISTS (
            SELECT 1 FROM %1$I."PosLink" l
            WHERE l."tenantId" = s."tenantId" AND l."isActive" AND l."revokedAt" IS NULL
          )
        )
      ORDER BY t."brandName", t.id
    $body$
  $fmt$, target_schema);

  EXECUTE format('REVOKE ALL ON FUNCTION %I.owner_network_venues(text, text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.owner_network_venues(text, text) TO positive_app', target_schema);
  EXECUTE format($fmt$
    COMMENT ON FUNCTION %I.owner_network_venues(text, text) IS
      'Заведения того же владельца сети по связке с POSitive. SECURITY DEFINER: обходит RLS '
      'намеренно; отдаёт только номера и название. Аргументы — сотрудник из токена.'
  $fmt$, target_schema);
END
$migration$;
