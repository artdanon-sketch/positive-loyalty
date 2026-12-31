-- ─────────────────────────────────────────────────────────────────────────────
-- Код карты на сайте заведения (31.12.2026). Владелец: «при оформлении заказа я не
-- увидел куда можно ввести код от бонусок или юдс… не надо два поля делать».
--
-- Сайт принимает шесть цифр с карты гостя (`GuestCardCodeService`) и меняет их здесь
-- на участие — как касса. Чтобы понять, от имени какого заведения искать, серверу
-- нужен список заведений ключа сайта, а таблица SiteKey роли приложения закрыта
-- целиком (миграция 20261215210000_order_tickets). Отсюда функция-окошко: по хешу
-- действующего ключа — только его заведения и их имена. Сам ключ и прочие строки
-- наружу не выходят.
--
-- ТОЛЬКО ДОБАВЛЯЕТ одну функцию. Откат API миграцию откатывать не требует.
-- ─────────────────────────────────────────────────────────────────────────────
DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.site_key_tenants(p_key_hash text)
    RETURNS TABLE ("tenantId" text, "brandName" text)
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT t.id, t."brandName"
      FROM %1$I."SiteKey" k
      CROSS JOIN LATERAL unnest(k."tenantIds") WITH ORDINALITY AS u(tid, pos)
      JOIN %1$I."Tenant" t ON t.id = u.tid
      WHERE k."keyHash" = p_key_hash
        AND k."revokedAt" IS NULL
      ORDER BY u.pos;
    $body$
  $fmt$, target_schema);

  EXECUTE format('REVOKE ALL ON FUNCTION %I.site_key_tenants(text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.site_key_tenants(text) TO positive_app', target_schema);
  EXECUTE format(
    'COMMENT ON FUNCTION %I.site_key_tenants(text) IS %L',
    target_schema,
    'SECURITY DEFINER: обходит RLS таблицы SiteKey намеренно — по хешу действующего ключа сайта '
      || 'отдаёт только его заведения (id и имя), чтобы искать код карты гостя от их имени.'
  );
END
$migration$;
