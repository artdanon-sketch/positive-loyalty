-- ─────────────────────────────────────────────────────────────────────────────
-- Единые баллы сети заведений (23.12.2026). Бриф D:/claude-work/network-points/БРИФ.md.
--
-- Владелец 18.12: «если внутри одного аккаунта несколько заведений, можно было бы либо
-- разделять, что каждое заведение отдельно, либо это будет как единая целая система».
-- Ответы 23.12: правила общие на сеть, подарок новичку один на сеть, балансы при включении
-- складываются, при выключении баланс остаётся там, где гость был последним, отчёт
-- «накопил здесь — потратил там» без денег.
--
-- УСТРОЙСТВО. Журнал остаётся по заведениям: каждая запись — в том заведении, где прошла
-- операция, и отчёты заведения не меняются. Кэш `Membership.pointsBalance` по-прежнему
-- равен сумме журнала ЭТОГО участия (сверка balance.ts не меняется). Баланс гостя в сети —
-- сумма его участий во всех заведениях сети; у одного участия он может стать
-- отрицательным: гость копил в Kefir, тратил в ThaiNuki. Поэтому при включении переносить
-- нечего — баланс сразу общий.
--
-- ТОЛЬКО ДОБАВЛЯЕТ: пустая колонка и функции. Старый API их не знает — откат API миграцию
-- откатывать не требует. Пока колонка пуста, всё работает как раньше.
-- ─────────────────────────────────────────────────────────────────────────────

-- Сеть заведения. NULL — «каждое заведение отдельно». Пишут только функции ниже: прямой
-- записи у роли приложения нет (политика tenant_isolation даёт UPDATE своей строки, но
-- приложение колонку не пишет — только points_network_enable / _disable).
ALTER TABLE "Tenant" ADD COLUMN "pointsNetworkId" TEXT;
CREATE INDEX "Tenant_pointsNetworkId_idx" ON "Tenant"("pointsNetworkId");

DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  -- Участия гостя во всех заведениях сети ОБЪЯВЛЕННОГО заведения, включая его само.
  -- Пусто — заведение не в сети: вызывающий берёт баланс своего участия.
  -- Только баланс, визиты и дата визита — ни имён, ни телефонов, ни чеков соседей.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.points_network_members(p_guest_id text)
    RETURNS TABLE (
      "tenantId" text,
      "brandName" text,
      "membershipId" text,
      "pointsBalance" int,
      "visitsTotal" int,
      "lastVisitAt" timestamp(3)
    )
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT m."tenantId", t."brandName", m.id, m."pointsBalance", m."visitsTotal", m."lastVisitAt"
      FROM %1$I."Tenant" me
      JOIN %1$I."Tenant" t ON t."pointsNetworkId" = me."pointsNetworkId"
      JOIN %1$I."Membership" m ON m."tenantId" = t.id AND m."guestId" = p_guest_id
      WHERE me.id = current_setting('app.tenant_id', true)
        AND me."pointsNetworkId" IS NOT NULL
      ORDER BY t."brandName", t.id
    $body$
  $fmt$, target_schema);

  -- То же для списка гостей бэк-офиса: сумма по сети на каждого гостя. Пусто — не в сети.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.points_network_totals(p_guest_ids text[])
    RETURNS TABLE ("guestId" text, points bigint)
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT m."guestId", sum(m."pointsBalance")::bigint
      FROM %1$I."Tenant" me
      JOIN %1$I."Tenant" t ON t."pointsNetworkId" = me."pointsNetworkId"
      JOIN %1$I."Membership" m ON m."tenantId" = t.id
      WHERE me.id = current_setting('app.tenant_id', true)
        AND me."pointsNetworkId" IS NOT NULL
        AND m."guestId" = ANY (p_guest_ids)
      GROUP BY m."guestId"
    $body$
  $fmt$, target_schema);

  -- Заведения сети объявленного заведения (включая его): только id и вывеска.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.points_network_venues()
    RETURNS TABLE ("tenantId" text, "brandName" text)
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT t.id, t."brandName"
      FROM %1$I."Tenant" me
      JOIN %1$I."Tenant" t ON t."pointsNetworkId" = me."pointsNetworkId"
      WHERE me.id = current_setting('app.tenant_id', true)
        AND me."pointsNetworkId" IS NOT NULL
      ORDER BY t."brandName", t.id
    $body$
  $fmt$, target_schema);

  -- Участия гостей, у которых карты в двух и больше заведениях сети, — одним запросом:
  -- предпросмотр и выключение сети не ходят в базу по разу на гостя.
  -- Только баланс, визиты и дата визита — как points_network_members.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.points_network_shared_members()
    RETURNS TABLE (
      "guestId" text,
      "tenantId" text,
      "brandName" text,
      "membershipId" text,
      "pointsBalance" int,
      "visitsTotal" int,
      "lastVisitAt" timestamp(3)
    )
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      WITH net AS (
        SELECT t.id, t."brandName"
        FROM %1$I."Tenant" me
        JOIN %1$I."Tenant" t ON t."pointsNetworkId" = me."pointsNetworkId"
        WHERE me.id = current_setting('app.tenant_id', true)
          AND me."pointsNetworkId" IS NOT NULL
      ),
      shared AS (
        SELECT m."guestId"
        FROM %1$I."Membership" m JOIN net ON net.id = m."tenantId"
        GROUP BY m."guestId"
        HAVING count(*) > 1
      )
      SELECT m."guestId", m."tenantId", net."brandName", m.id, m."pointsBalance", m."visitsTotal", m."lastVisitAt"
      FROM %1$I."Membership" m
      JOIN net ON net.id = m."tenantId"
      JOIN shared s ON s."guestId" = m."guestId"
      ORDER BY m."guestId", net."brandName", net.id
    $body$
  $fmt$, target_schema);

  -- Подарок новичку — один на сеть: гость уже покупал или уже получил подарок в соседнем
  -- заведении сети — новичком здесь он не считается. Только «да» или «нет».
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.points_network_welcome_taken(p_guest_id text)
    RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT EXISTS (
        SELECT 1
        FROM %1$I."Tenant" me
        JOIN %1$I."Tenant" t ON t."pointsNetworkId" = me."pointsNetworkId" AND t.id <> me.id
        JOIN %1$I."Membership" m ON m."tenantId" = t.id AND m."guestId" = p_guest_id
        WHERE me.id = current_setting('app.tenant_id', true)
          AND me."pointsNetworkId" IS NOT NULL
          AND (
            m."visitsTotal" > 0
            OR EXISTS (
              SELECT 1 FROM %1$I."LedgerEntry" l
              WHERE l."membershipId" = m.id
                AND l."tenantId" = m."tenantId"
                AND l.type = 'GRANT'
                AND l."idempotencyKey" LIKE 'welcome:%%'
                AND l.amount > 0
            )
          )
      )
    $body$
  $fmt$, target_schema);

  -- Отчёт сети: по каждому заведению — сколько баллов начислено и списано за период и
  -- сколько их сейчас на участиях этого заведения. Отрицательный остаток — гости
  -- потратили здесь больше, чем накопили здесь: «накопил в Kefir — потратил в ThaiNuki».
  -- Только суммы баллов: ни денег, ни гостей, ни чеков.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.points_network_report(p_from timestamp(3), p_to timestamp(3))
    RETURNS TABLE ("tenantId" text, "brandName" text, earned bigint, redeemed bigint, outstanding bigint)
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
      SELECT
        t.id,
        t."brandName",
        coalesce((
          SELECT sum(l.amount) FROM %1$I."LedgerEntry" l
          WHERE l."tenantId" = t.id AND l.type IN ('EARN', 'GRANT') AND l.amount > 0
            AND l."createdAt" >= p_from AND l."createdAt" < p_to
        ), 0)::bigint,
        coalesce((
          SELECT -sum(l.amount) FROM %1$I."LedgerEntry" l
          WHERE l."tenantId" = t.id AND l.type = 'REDEEM'
            AND l."createdAt" >= p_from AND l."createdAt" < p_to
        ), 0)::bigint,
        coalesce((
          SELECT sum(m."pointsBalance") FROM %1$I."Membership" m WHERE m."tenantId" = t.id
        ), 0)::bigint
      FROM %1$I."Tenant" me
      JOIN %1$I."Tenant" t ON t."pointsNetworkId" = me."pointsNetworkId"
      WHERE me.id = current_setting('app.tenant_id', true)
        AND me."pointsNetworkId" IS NOT NULL
      ORDER BY t."brandName", t.id
    $body$
  $fmt$, target_schema);

  -- Общие правила баллов: ставки, потолок списания, режим, сгорание и подарок новичку из
  -- объявленного заведения — во все заведения его сети. Зовётся в той же транзакции, что
  -- сохранение настроек: правила сети не расходятся ни на один чек.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.points_network_sync_rules()
    RETURNS int
    LANGUAGE plpgsql
    VOLATILE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
    DECLARE
      me_id text := current_setting('app.tenant_id', true);
      network text;
      rules jsonb;
      changed int;
    BEGIN
      SELECT t."pointsNetworkId",
             jsonb_strip_nulls(jsonb_build_object(
               'mode', t.settings -> 'mode',
               'baseEarnRate', t.settings -> 'baseEarnRate',
               'baseRedeemRate', t.settings -> 'baseRedeemRate',
               'welcomeBonus', t.settings -> 'welcomeBonus'
             )) || jsonb_build_object('pointsExpireDays', coalesce(t.settings -> 'pointsExpireDays', 'null'::jsonb))
        INTO network, rules
        FROM %1$I."Tenant" t
       WHERE t.id = me_id;

      IF network IS NULL THEN
        RETURN 0;
      END IF;

      UPDATE %1$I."Tenant" t
         SET settings = t.settings || rules
       WHERE t."pointsNetworkId" = network AND t.id <> me_id;
      GET DIAGNOSTICS changed = ROW_COUNT;
      RETURN changed;
    END
    $body$
  $fmt$, target_schema);

  -- Включить «единую сеть». Все три первых аргумента — из подписанного токена владельца
  -- сети (как у owner_network_venues): каждое заведение из списка обязано быть его.
  -- Правила берутся из заведения, где владелец нажал «включить».
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.points_network_enable(
      p_tenant_id text, p_staff_id text, p_pos_user_id text, p_tenants text[]
    )
    RETURNS text
    LANGUAGE plpgsql
    VOLATILE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
    DECLARE
      network text;
      wanted int := cardinality(array(SELECT DISTINCT unnest(p_tenants)));
      owned int;
    BEGIN
      IF p_tenant_id IS DISTINCT FROM current_setting('app.tenant_id', true) THEN
        RAISE EXCEPTION 'POINTS_NETWORK_SCOPE' USING ERRCODE = 'P0001';
      END IF;
      IF wanted < 2 OR NOT (p_tenant_id = ANY (p_tenants)) THEN
        RAISE EXCEPTION 'POINTS_NETWORK_TOO_SMALL' USING ERRCODE = 'P0001';
      END IF;

      SELECT count(DISTINCT v."tenantId") INTO owned
        FROM %1$I.owner_network_venues(p_tenant_id, p_staff_id, p_pos_user_id) v
       WHERE v."tenantId" = ANY (p_tenants);
      IF owned <> wanted THEN
        RAISE EXCEPTION 'POINTS_NETWORK_FOREIGN_VENUE' USING ERRCODE = 'P0001';
      END IF;

      -- Заведение уже в другой сети — сначала выключить ту.
      IF EXISTS (
        SELECT 1 FROM %1$I."Tenant" t
         WHERE t.id = ANY (p_tenants) AND t."pointsNetworkId" IS NOT NULL
      ) THEN
        RAISE EXCEPTION 'POINTS_NETWORK_ALREADY' USING ERRCODE = 'P0001';
      END IF;

      network := gen_random_uuid()::text;
      UPDATE %1$I."Tenant" t SET "pointsNetworkId" = network WHERE t.id = ANY (p_tenants);
      PERFORM %1$I.points_network_sync_rules();
      RETURN network;
    END
    $body$
  $fmt$, target_schema);

  -- Выключить: каждое заведение сети снова отдельно. Балансы разносит LedgerService.
  -- dissolveNetwork в той же транзакции, до этой функции: здесь только сама отметка.
  EXECUTE format($fmt$
    CREATE FUNCTION %1$I.points_network_disable(p_tenant_id text, p_staff_id text, p_pos_user_id text)
    RETURNS SETOF text
    LANGUAGE plpgsql
    VOLATILE
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
    DECLARE
      network text;
    BEGIN
      IF p_tenant_id IS DISTINCT FROM current_setting('app.tenant_id', true) THEN
        RAISE EXCEPTION 'POINTS_NETWORK_SCOPE' USING ERRCODE = 'P0001';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM %1$I.owner_network_venues(p_tenant_id, p_staff_id, p_pos_user_id) v
         WHERE v."tenantId" = p_tenant_id
      ) THEN
        RAISE EXCEPTION 'POINTS_NETWORK_FOREIGN_VENUE' USING ERRCODE = 'P0001';
      END IF;

      SELECT t."pointsNetworkId" INTO network FROM %1$I."Tenant" t WHERE t.id = p_tenant_id;
      IF network IS NULL THEN
        RETURN;
      END IF;

      RETURN QUERY
        UPDATE %1$I."Tenant" t SET "pointsNetworkId" = NULL
         WHERE t."pointsNetworkId" = network
        RETURNING t.id;
    END
    $body$
  $fmt$, target_schema);

  EXECUTE format('REVOKE ALL ON FUNCTION %I.points_network_members(text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.points_network_members(text) TO positive_app', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.points_network_totals(text[]) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.points_network_totals(text[]) TO positive_app', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.points_network_venues() FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.points_network_venues() TO positive_app', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.points_network_shared_members() FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.points_network_shared_members() TO positive_app', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.points_network_welcome_taken(text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.points_network_welcome_taken(text) TO positive_app', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.points_network_report(timestamp, timestamp) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.points_network_report(timestamp, timestamp) TO positive_app', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.points_network_sync_rules() FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.points_network_sync_rules() TO positive_app', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.points_network_enable(text, text, text, text[]) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.points_network_enable(text, text, text, text[]) TO positive_app', target_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.points_network_disable(text, text, text) FROM PUBLIC', target_schema);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.points_network_disable(text, text, text) TO positive_app', target_schema);
END
$migration$;
