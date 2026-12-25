-- ─────────────────────────────────────────────────────────────────────────────
-- 20261226210000_staff_channels
--
-- Личный источник сотрудника: QR «Пригласить» из приложения. docs/02, разделы 3.9 и 5.9.
--
-- До сих пор вкладка показывала самый старый включённый источник заведения, и гости,
-- приглашённые с телефона, числились пришедшими с «Таблички на столе».
--
-- Одна колонка без значения: у прежних источников она пуста, прежний код о ней не знает,
-- прошлые гости не переписываются. UNIQUE — один источник на человека, даже если вкладку
-- открыли на двух кассах разом; пустые значения уникальность не задевает.
-- Права и RLS таблицы (20260916020000) распространяются на новую колонку сами.
-- ─────────────────────────────────────────────────────────────────────────────

-- AlterTable
ALTER TABLE "AcquisitionChannel" ADD COLUMN     "staffId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "AcquisitionChannel_tenantId_staffId_key" ON "AcquisitionChannel"("tenantId", "staffId");

-- AddForeignKey
ALTER TABLE "AcquisitionChannel" ADD CONSTRAINT "AcquisitionChannel_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
