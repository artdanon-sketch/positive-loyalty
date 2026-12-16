-- ─────────────────────────────────────────────────────────────────────────────
-- Карта гостя из заказа с сайта. docs/02, раздел 3.1.
--
-- Сайт присылает кассе номер участия, с которым гость пришёл из приложения. Заказ
-- бывает на два заведения сразу, а участие — одного: второе видит под RLS ноль строк.
-- Функция отвечает заведению номером участия ТОГО ЖЕ гостя у него самого. Нет такого
-- участия — пусто: оформлять гостя без его показа карты нельзя, и узнать о чужом
-- участии отсюда тоже нельзя.
--
-- Старому API миграция не мешает: функции он не зовёт.
-- ─────────────────────────────────────────────────────────────────────────────
DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.membership_here(p_membership_id text)
    RETURNS TABLE ("membershipId" text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $body$
      SELECT here."id"
      FROM %1$I."Membership" shown
      JOIN %1$I."Membership" here ON here."guestId" = shown."guestId"
      WHERE shown."id" = p_membership_id
        AND here."tenantId" = current_setting('app.tenant_id', true);
    $body$
  $fmt$, target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.membership_here(text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.membership_here(text) TO positive_app', target_schema);
  EXECUTE format('COMMENT ON FUNCTION %I.membership_here(text) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — заказ с сайта на два заведения несёт участие одного. '
      || 'Отдаёт только номер участия заведения из контура app.tenant_id.');
END
$migration$;
