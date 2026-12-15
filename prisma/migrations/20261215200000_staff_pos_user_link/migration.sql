-- Вход в бэк-офис из POSik без пароля: явная связка «человек POSitive = сотрудник
-- этого заведения» (15.12.2026). Только добавляет: обе колонки пустые у всех.
-- Права приложения на Staff даны на таблицу целиком (SELECT, INSERT, UPDATE) и
-- новые колонки покрывают; политика RLS по tenantId — та же.
ALTER TABLE "Staff" ADD COLUMN "posUserId" TEXT;
ALTER TABLE "Staff" ADD COLUMN "posUserLinkedAt" TIMESTAMP(3);

-- Один человек POSitive — один сотрудник в заведении. В разных заведениях — свой
-- сотрудник в каждом: у владельца сети почты лояльности разные. NULL не мешает.
CREATE UNIQUE INDEX "Staff_tenantId_posUserId_key" ON "Staff"("tenantId", "posUserId");
