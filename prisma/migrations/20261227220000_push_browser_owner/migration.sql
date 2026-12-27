-- ─────────────────────────────────────────────────────────────────────────────
-- Уведомления браузера переходят к вошедшему гостю. docs/02, раздел 2.10.
--
-- Адрес подписки у браузера один на всех, кто в нём входил. Прежний гость вышел, не
-- отписавшись, — его строку политика новому не покажет: подписаться он не мог, а
-- сообщения шли прежнему. Для телефонов с APK то же решено функцией bind_push_device.
--
-- ТОЛЬКО ДОБАВЛЯЕТ одну функцию. Откат API миграцию откатывать не требует.
-- ─────────────────────────────────────────────────────────────────────────────

DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.bind_push_subscription(p_id text, p_endpoint text, p_p256dh text, p_auth text)
    RETURNS void
    LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
    AS $body$
      INSERT INTO %1$I."PushSubscription" ("id", "guestId", "endpoint", "p256dh", "auth", "createdAt")
      SELECT p_id, g.id, p_endpoint, p_p256dh, p_auth, (now() AT TIME ZONE 'UTC')
      FROM %1$I."Guest" g
      WHERE g.id = current_setting('app.guest_id', true)
      ON CONFLICT ("endpoint") DO UPDATE
        SET "guestId" = EXCLUDED."guestId", "p256dh" = EXCLUDED."p256dh",
            "auth" = EXCLUDED."auth", "goneAt" = NULL;
    $body$
  $fmt$, target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.bind_push_subscription(text, text, text, text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.bind_push_subscription(text, text, text, text) TO positive_app', target_schema);
  EXECUTE format('COMMENT ON FUNCTION %I.bind_push_subscription(text, text, text, text) IS %L', target_schema,
    'SECURITY DEFINER: обходит RLS намеренно — браузер переходит к вошедшему гостю. Гость берётся '
      || 'из контура app.guest_id, а не из параметра.');
END
$migration$;
