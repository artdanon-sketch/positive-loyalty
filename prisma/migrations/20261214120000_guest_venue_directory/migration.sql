-- ─────────────────────────────────────────────────────────────────────────────
-- Список заведений в приложении гостя. docs/02, раздел 2.4.
--
-- Сама настройка «показывать в списке» лежит в "Tenant".settings (ключ
-- directory.listed) и миграции не требует. Миграция нужна ради ЧТЕНИЯ: политика
-- guest_tenants отдаёт гостю только заведения, где он уже участник, а списку
-- нужны и те, где его ещё нет. Открыть политику шире нельзя — в строке заведения
-- лежат настройки программы целиком и юридическое имя.
--
-- Поэтому функция, как network_venues() у каталога партнёров: SECURITY DEFINER,
-- пустой search_path, наружу — только то, что нужно карточке списка. Таблиц
-- и политик миграция не меняет: обратимо совместима, откат — DROP FUNCTION.
-- ─────────────────────────────────────────────────────────────────────────────

DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  -- ЧТО ВИДИТ ГОСТЬ. Только заведения, включившие показ, и только открытые
  -- (TRIAL, ACTIVE). Настроек программы целиком здесь нет: приветственные баллы,
  -- ставка входного статуса, базовая ставка, режим и адрес. Ни лестницы статусов,
  -- ни выручки, ни числа гостей.
  --
  -- Гость берётся из app.guest_id, а не из аргумента: спросить «вступил ли чужой
  -- гость» нельзя. Без объявленного гостя — пусто: функцию нельзя позвать
  -- «ни от кого» и получить список.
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
      joined boolean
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
        -- Ставка входного статуса: последний открытый статус без условий — тот,
        -- что core/tiers.ts (earnedTier) даёт новичку. Лестница целиком наружу
        -- не уходит: имена и пороги статусов — дело заведения. Нет такого
        -- статуса — NULL, и API берёт базовую ставку.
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
        ) AS joined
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
