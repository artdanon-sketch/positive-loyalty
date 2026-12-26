-- Опросы в Telegram: что у гостя на экране, кому не слать и кому ещё сказать о подарке.
-- docs/02, раздел 5.22. ТОЛЬКО ДОБАВЛЯЕТ: прежний API новых строк и колонок не замечает.

ALTER TYPE "SurveyDelivery" ADD VALUE 'SKIPPED_OPTED_OUT';
ALTER TYPE "SurveyDelivery" ADD VALUE 'SKIPPED_ANSWERED';

ALTER TABLE "SurveyResponse" ADD COLUMN "giftToldAt" TIMESTAMP(3);
-- Прежних подарков, о которых гостям пришлось бы писать задним числом, нет: раздел был закрыт.

CREATE TABLE "SurveyChat" (
    "id" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "slot" TEXT NOT NULL DEFAULT 'LIVE',
    "bot" TEXT NOT NULL,
    "messageId" INTEGER,
    "prompts" JSONB NOT NULL DEFAULT '{}',
    "lastReplyId" INTEGER,
    "position" INTEGER NOT NULL DEFAULT 0,
    "marks" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
    "withoutGift" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SurveyChat_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SurveyChat_surveyId_guestId_slot_key" ON "SurveyChat"("surveyId", "guestId", "slot");
CREATE INDEX "SurveyChat_guestId_idx" ON "SurveyChat"("guestId");
CREATE INDEX "SurveyChat_tenantId_idx" ON "SurveyChat"("tenantId");

-- CASCADE: правка черновика пересоздаёт участников, а проба прежней версии уже ни к чему.
ALTER TABLE "SurveyChat" ADD CONSTRAINT "SurveyChat_surveyId_tenantId_fkey" FOREIGN KEY ("surveyId", "tenantId") REFERENCES "SurveyTenant"("surveyId", "tenantId") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "SurveyChat" ADD CONSTRAINT "SurveyChat_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SurveyChat" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SurveyChat" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "SurveyChat"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY guest_survey_chat ON "SurveyChat"
  FOR SELECT
  USING ("guestId" = current_setting('app.guest_id', true));

DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  -- Прежние ветки — слово в слово (20261227100000); у опросов добавлено «подарок выдан, а гость не знает».
  EXECUTE format($fmt$
    CREATE OR REPLACE FUNCTION %1$I.background_tenants(p_job text, p_now timestamptz)
    RETURNS TABLE ("tenantId" text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $body$
      SELECT DISTINCT b."tenantId" FROM %1$I."Broadcast" b
      WHERE p_job = 'BROADCASTS' AND b."status" IN ('SCHEDULED', 'SENDING')
        AND b."sendAt" <= (p_now AT TIME ZONE 'UTC')
      UNION ALL
      SELECT DISTINCT a."tenantId" FROM %1$I."AutomationRule" a
      WHERE p_job = 'AUTOMATIONS' AND a."enabled"
        AND (a."lastRunAt" IS NULL OR a."lastRunAt" < (p_now AT TIME ZONE 'UTC') - interval '1 day')
      UNION ALL
      SELECT t.id FROM %1$I."Tenant" t
      WHERE p_job = 'POINTS_EXPIRY' AND t."settings" ->> 'pointsExpireDays' IS NOT NULL
      UNION ALL
      SELECT t.id FROM %1$I."Tenant" t
      WHERE p_job = 'STAFF_REWARDS' AND (
        t."settings" -> 'staffReward' ->> 'enabled' = 'true'
        -- Доплату выключили, а обещанное дозревает и снимается за отменённые чеки.
        OR EXISTS (
          SELECT 1 FROM %1$I."StaffReward" s
          WHERE s."tenantId" = t.id AND (s."state" = 'PENDING'
            OR (s."state" = 'VESTED' AND s."createdAt" >= (p_now AT TIME ZONE 'UTC') - interval '2 days'))
        )
      )
      UNION ALL
      SELECT v."tenantId" FROM %1$I."VenueBot" v
      WHERE p_job = 'VENUE_BOTS' AND v."isActive"
      UNION ALL
      -- Опросы: пора начать или закончить, есть кому слать, не вернулось место, ждёт подарок.
      SELECT p."tenantId" FROM %1$I."SurveyTenant" p
      JOIN %1$I."Survey" s ON s.id = p."surveyId"
      WHERE p_job = 'SURVEYS' AND s."status" <> 'DRAFT' AND (
        (s."status" = 'SCHEDULED' AND s."startsAt" <= (p_now AT TIME ZONE 'UTC'))
        OR (s."status" = 'RUNNING' AND (
          s."endsAt" <= (p_now AT TIME ZONE 'UTC')
          OR (s."giftsOver" = 'FINISH' AND s."giftsTaken" >= s."giftLimit")
          OR EXISTS (SELECT 1 FROM %1$I."SurveyRecipient" r
                     WHERE r."surveyId" = s.id AND r."tenantId" = p."tenantId" AND r."delivery" = 'PENDING')
        ))
        OR EXISTS (
          SELECT 1 FROM %1$I."SurveyResponse" a
          WHERE a."surveyId" = s.id AND a."tenantId" = p."tenantId" AND (
            a."giftState" IN ('PENDING', 'ISSUING')
            OR (a."giftState" = 'ISSUED' AND a."giftToldAt" IS NULL)
            OR (a."giftState" = 'RESERVED' AND a."giftHeldUntil" <= (p_now AT TIME ZONE 'UTC'))
          )
        )
      )
      GROUP BY p."tenantId";
    $body$
  $fmt$, target_schema);
END
$migration$;
