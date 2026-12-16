-- ─────────────────────────────────────────────────────────────────────────────
-- Вид заведения в списке «Заведения»: фильтр по категориям гостевого приложения
-- (ресторан, спа, аренда, магазин). docs/02, раздел 2.4.
--
-- Функция guest_venue_directory() отдаёт ещё одну колонку — "vertical": вид
-- заведения из его профиля. Это то, что заведение и так показывает о себе;
-- чужих коммерческих данных в нём нет. Остальное в функции не меняется.
--
-- Тип результата меняется, поэтому DROP + CREATE — одним блоком DO, атомарно
-- (как 20261215180000). ОБРАТИМО СОВМЕСТИМА: прежний API читает функцию через
-- SELECT * и лишнюю колонку не замечает. Откатывать миграцию при откате API не нужно.
-- ─────────────────────────────────────────────────────────────────────────────

DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  EXECUTE format('DROP FUNCTION %I.guest_venue_directory()', target_schema);

  EXECUTE format($fmt$
    CREATE FUNCTION %I.guest_venue_directory()
    RETURNS TABLE (
      id text,
      "brandName" text,
      address text,
      mode text,
      "baseEarnRate" jsonb,
      "entryRate" jsonb,
      "welcomeBonus" jsonb,
      joined boolean,
      ordering jsonb,
      vertical text
    )
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT
        t.id,
        t."brandName",
        nullif(btrim(t.settings #>> '{profile,address}'), '') AS address,
        t.settings ->> 'mode' AS mode,
        t.settings -> 'baseEarnRate' AS "baseEarnRate",
        (
          SELECT l.tier -> 'earnRate'
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(t.settings -> 'tiers') = 'array'
              THEN t.settings -> 'tiers' ELSE '[]'::jsonb END
          ) WITH ORDINALITY AS l(tier, n)
          WHERE coalesce(l.tier -> 'hidden', 'false'::jsonb) <> 'true'::jsonb
            AND coalesce(l.tier -> 'conditions', '[]'::jsonb) = '[]'::jsonb
          ORDER BY l.n DESC
          LIMIT 1
        ) AS "entryRate",
        t.settings -> 'welcomeBonus' AS "welcomeBonus",
        EXISTS (
          SELECT 1
          FROM %I."Membership" m
          WHERE m."tenantId" = t.id
            AND m."guestId" = current_setting('app.guest_id', true)
        ) AS joined,
        -- Настройка заказа: режим и адрес сайта. Только они — ключ ordering.
        t.settings -> 'ordering' AS ordering,
        -- Вид заведения для фильтра категорий.
        t.vertical::text AS vertical
      FROM %I."Tenant" t
      WHERE coalesce(current_setting('app.guest_id', true), '') <> ''
        AND t.status::text IN ('TRIAL', 'ACTIVE')
        AND t.settings #>> '{directory,listed}' = 'true'
      ORDER BY t."brandName";
    $body$
  $fmt$, target_schema, target_schema, target_schema);

  EXECUTE format('REVOKE ALL ON FUNCTION %I.guest_venue_directory() FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.guest_venue_directory() TO positive_app', target_schema);
  EXECUTE format(
    'COMMENT ON FUNCTION %I.guest_venue_directory() IS %L',
    target_schema,
    'SECURITY DEFINER: обходит RLS намеренно, отдаёт гостю витрину заведений, включивших показ '
      || 'в списке. Расширять ответ — только тем, что не является чужими коммерческими данными.'
  );
END
$migration$;
