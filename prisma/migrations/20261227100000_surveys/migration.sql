-- ─────────────────────────────────────────────────────────────────────────────
-- Опросы гостей с подарком. docs/02, раздел 5.22.
--
-- ТОЛЬКО ДОБАВЛЯЕТ: таблицы опросов, признак «не присылать опросы» у гостя и ветку
-- 'SURVEYS' в background_tenants. Старый API ничего из этого не читает — откат кода
-- миграцию откатывать не требует.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TYPE "SurveyStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'RUNNING', 'STOPPED', 'FINISHED');
-- AFTER_RECEIPT — через N часов после чека: отправка появится отдельным этапом.
CREATE TYPE "SurveySendMode" AS ENUM ('NOW', 'AT', 'AFTER_RECEIPT');
CREATE TYPE "SurveyGiftsOver" AS ENUM ('KEEP_ASKING', 'FINISH');
CREATE TYPE "SurveyQuestionKind" AS ENUM ('SINGLE', 'MULTI', 'RATING');
CREATE TYPE "SurveyDelivery" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED_FATIGUE', 'SKIPPED_NO_CHANNEL', 'SKIPPED_MERGED');
CREATE TYPE "SurveyGiftState" AS ENUM ('NONE', 'RESERVED', 'PENDING', 'ISSUING', 'ISSUED', 'RELEASED');

ALTER TABLE "Guest" ADD COLUMN "surveysOptOut" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "Survey" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "venuesTotal" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "status" "SurveyStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "sourceLocale" TEXT NOT NULL DEFAULT 'ru',
    "audience" JSONB NOT NULL,
    "sendMode" "SurveySendMode" NOT NULL DEFAULT 'NOW',
    "startsAt" TIMESTAMP(3),
    "delayHours" INTEGER,
    "endsAt" TIMESTAMP(3),
    "giftPoints" INTEGER,
    "giftLimit" INTEGER,
    "giftsTaken" INTEGER NOT NULL DEFAULT 0,
    "giftsOver" "SurveyGiftsOver" NOT NULL DEFAULT 'KEEP_ASKING',
    "createdBy" TEXT,
    "launchedBy" TEXT,
    "launchedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "copiedFromId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Survey_pkey" PRIMARY KEY ("id"),
    -- Последний рубеж против «двести первого подарка»: даже ошибка в коде не займёт
    -- место сверх предела и не вернёт больше, чем занято.
    CONSTRAINT "Survey_giftsTaken_check" CHECK ("giftsTaken" >= 0 AND "giftsTaken" <= COALESCE("giftLimit", 0)),
    CONSTRAINT "Survey_gift_check" CHECK ("giftPoints" IS NULL OR "giftPoints" > 0)
);

CREATE TABLE "SurveyTenant" (
    "surveyId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "giftOfferId" TEXT,

    CONSTRAINT "SurveyTenant_pkey" PRIMARY KEY ("surveyId", "tenantId")
);

CREATE TABLE "SurveyQuestion" (
    "id" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "SurveyQuestionKind" NOT NULL,
    "allowOwn" BOOLEAN NOT NULL DEFAULT false,
    "texts" JSONB NOT NULL,
    "options" JSONB NOT NULL,

    CONSTRAINT "SurveyQuestion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SurveyRecipient" (
    "id" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "delivery" "SurveyDelivery" NOT NULL DEFAULT 'PENDING',
    "channel" TEXT,
    "error" TEXT,
    "claimedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "telegramMessageId" INTEGER,
    "touchedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SurveyRecipient_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SurveyResponse" (
    "id" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "slot" TEXT DEFAULT 'LIVE',
    "duplicateOfId" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "giftState" "SurveyGiftState" NOT NULL DEFAULT 'NONE',
    "giftHeldUntil" TIMESTAMP(3),
    "giftRef" TEXT,
    "giftIssuedAt" TIMESTAMP(3),
    "giftError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SurveyResponse_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SurveyAnswer" (
    "id" TEXT NOT NULL,
    "responseId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "optionIds" INTEGER[],
    "rating" INTEGER,
    "text" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SurveyAnswer_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Survey_tenantId_createdAt_idx" ON "Survey"("tenantId", "createdAt");
CREATE INDEX "Survey_status_idx" ON "Survey"("status");
CREATE INDEX "SurveyTenant_tenantId_idx" ON "SurveyTenant"("tenantId");
CREATE UNIQUE INDEX "SurveyQuestion_surveyId_position_key" ON "SurveyQuestion"("surveyId", "position");
-- Один гость — одно приглашение на всю сеть, сколько бы заведений ни участвовало.
CREATE UNIQUE INDEX "SurveyRecipient_surveyId_guestId_key" ON "SurveyRecipient"("surveyId", "guestId");
CREATE INDEX "SurveyRecipient_tenantId_delivery_idx" ON "SurveyRecipient"("tenantId", "delivery");
CREATE INDEX "SurveyRecipient_tenantId_guestId_sentAt_idx" ON "SurveyRecipient"("tenantId", "guestId", "sentAt");
CREATE INDEX "SurveyRecipient_guestId_idx" ON "SurveyRecipient"("guestId");
-- Один гость — один ответ. NULL в slot — дубль после слияния карт: NULL друг другу не мешают.
CREATE UNIQUE INDEX "SurveyResponse_surveyId_guestId_slot_key" ON "SurveyResponse"("surveyId", "guestId", "slot");
CREATE INDEX "SurveyResponse_tenantId_giftState_idx" ON "SurveyResponse"("tenantId", "giftState");
CREATE INDEX "SurveyResponse_guestId_idx" ON "SurveyResponse"("guestId");
CREATE UNIQUE INDEX "SurveyAnswer_responseId_questionId_key" ON "SurveyAnswer"("responseId", "questionId");
CREATE INDEX "SurveyAnswer_surveyId_tenantId_idx" ON "SurveyAnswer"("surveyId", "tenantId");

ALTER TABLE "Survey" ADD CONSTRAINT "Survey_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyTenant" ADD CONSTRAINT "SurveyTenant_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "Survey"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyTenant" ADD CONSTRAINT "SurveyTenant_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyTenant" ADD CONSTRAINT "SurveyTenant_giftOfferId_fkey" FOREIGN KEY ("giftOfferId") REFERENCES "Offer"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyQuestion" ADD CONSTRAINT "SurveyQuestion_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "Survey"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- Составной ключ: получатель и ответ возможны только от заведения, которое в опросе участвует.
ALTER TABLE "SurveyRecipient" ADD CONSTRAINT "SurveyRecipient_surveyId_tenantId_fkey" FOREIGN KEY ("surveyId", "tenantId") REFERENCES "SurveyTenant"("surveyId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyRecipient" ADD CONSTRAINT "SurveyRecipient_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyResponse" ADD CONSTRAINT "SurveyResponse_surveyId_tenantId_fkey" FOREIGN KEY ("surveyId", "tenantId") REFERENCES "SurveyTenant"("surveyId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyResponse" ADD CONSTRAINT "SurveyResponse_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyResponse" ADD CONSTRAINT "SurveyResponse_duplicateOfId_fkey" FOREIGN KEY ("duplicateOfId") REFERENCES "SurveyResponse"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyAnswer" ADD CONSTRAINT "SurveyAnswer_responseId_fkey" FOREIGN KEY ("responseId") REFERENCES "SurveyResponse"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyAnswer" ADD CONSTRAINT "SurveyAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "SurveyQuestion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SurveyAnswer" ADD CONSTRAINT "SurveyAnswer_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Права и RLS ──────────────────────────────────────────────────────────────
--
-- SELECT, INSERT и UPDATE роль приложения получает правилом по умолчанию (миграция
-- 20260828100000). DELETE — только у состава черновика: вопросы и заведения переписываются
-- целиком. Ответы, получателей и сам опрос стереть нельзя.
GRANT DELETE ON TABLE "SurveyQuestion", "SurveyTenant" TO positive_app;

ALTER TABLE "Survey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Survey" FORCE ROW LEVEL SECURITY;
ALTER TABLE "SurveyTenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SurveyTenant" FORCE ROW LEVEL SECURITY;
ALTER TABLE "SurveyQuestion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SurveyQuestion" FORCE ROW LEVEL SECURITY;
ALTER TABLE "SurveyRecipient" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SurveyRecipient" FORCE ROW LEVEL SECURITY;
ALTER TABLE "SurveyResponse" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SurveyResponse" FORCE ROW LEVEL SECURITY;
ALTER TABLE "SurveyAnswer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SurveyAnswer" FORCE ROW LEVEL SECURITY;

-- Строки заведения: каждое видит и пишет только свои. Гость свои — только читает:
-- его ответы сервер записывает под контуром заведения, приславшего опрос.
CREATE POLICY tenant_isolation ON "SurveyTenant"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY tenant_isolation ON "SurveyRecipient"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY guest_survey_recipient ON "SurveyRecipient"
  FOR SELECT
  USING ("guestId" = current_setting('app.guest_id', true));
CREATE POLICY tenant_isolation ON "SurveyResponse"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY guest_survey_response ON "SurveyResponse"
  FOR SELECT
  USING ("guestId" = current_setting('app.guest_id', true));
CREATE POLICY tenant_isolation ON "SurveyAnswer"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY guest_survey_answer ON "SurveyAnswer"
  FOR SELECT
  USING ("guestId" = current_setting('app.guest_id', true));

-- Опрос один на несколько заведений: меняет его ведущее, участники и приглашённый
-- гость — читают. Подзапросы идут под политиками самих таблиц, круга нет.
CREATE POLICY tenant_isolation ON "Survey"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY survey_participant ON "Survey"
  FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM "SurveyTenant" p
    WHERE p."surveyId" = "Survey"."id" AND p."tenantId" = current_setting('app.tenant_id', true)
  ));
CREATE POLICY survey_guest ON "Survey"
  FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM "SurveyRecipient" r
    WHERE r."surveyId" = "Survey"."id" AND r."guestId" = current_setting('app.guest_id', true)
  ));

-- Вопросы видит тот, кто видит опрос; пишет — ведущее заведение.
CREATE POLICY survey_reader ON "SurveyQuestion"
  FOR SELECT
  USING (EXISTS (SELECT 1 FROM "Survey" s WHERE s."id" = "SurveyQuestion"."surveyId"));
CREATE POLICY tenant_isolation ON "SurveyQuestion"
  USING (EXISTS (
    SELECT 1 FROM "Survey" s
    WHERE s."id" = "SurveyQuestion"."surveyId" AND s."tenantId" = current_setting('app.tenant_id', true)
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "Survey" s
    WHERE s."id" = "SurveyQuestion"."surveyId" AND s."tenantId" = current_setting('app.tenant_id', true)
  ));

DO $migration$
DECLARE
  target_schema text := current_schema();
BEGIN
  -- Прежние ветки — слово в слово (20261217150000), добавлена последняя.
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
            OR (a."giftState" = 'RESERVED' AND a."giftHeldUntil" <= (p_now AT TIME ZONE 'UTC'))
          )
        )
      )
      GROUP BY p."tenantId";
    $body$
  $fmt$, target_schema);
END
$migration$;
