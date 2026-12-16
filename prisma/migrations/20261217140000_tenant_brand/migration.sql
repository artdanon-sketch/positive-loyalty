-- Лицо заведения в приложении гостя: логотип, фото и цвет шапки. docs/02, раздел 5.6.14.
--
-- ОТДЕЛЬНАЯ ТАБЛИЦА, А НЕ КЛЮЧ В Tenant.settings. Настройки программы разбираются строгой
-- схемой: незнакомый ключ роняет разбор целиком, и касса отвечает TENANT_MISCONFIGURED.
-- Положи сюда картинку в настройки — и откат сервера на прежнюю версию остановил бы кассы.
--
-- КАРТИНКИ В БАЗЕ, А НЕ В ХРАНИЛИЩЕ. Их две на заведение, каждая до 70 КБ (сжимает бэк-офис),
-- а телефон держит их в своём кэше годами. Новый сервис ради этого — лишняя точка отказа.
CREATE TABLE "TenantBrand" (
  "tenantId"  TEXT PRIMARY KEY REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  -- Цвет шапки «#rrggbb»; NULL — тон из общей палитры.
  "color"     TEXT,
  "logo"      BYTEA,
  "logoType"  TEXT,
  -- Начало SHA-256 картинки: меняется вместе с ней, поэтому адрес можно кэшировать навсегда.
  "logoHash"  TEXT,
  -- Край логотипа: CLEAR — прозрачный фон, BLEND — ровный фон (растворяется в шапке),
  -- TILE — фон пёстрый, показываем плиткой со скруглением.
  "logoEdge"  TEXT,
  "cover"     BYTEA,
  "coverType" TEXT,
  "coverHash" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "TenantBrand" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TenantBrand" FORCE ROW LEVEL SECURITY;

-- Читают все: это вывеска. Её видят до входа, по ссылке друга или табличке на столе.
CREATE POLICY brand_is_public ON "TenantBrand" FOR SELECT USING (true);

CREATE POLICY brand_insert ON "TenantBrand" FOR INSERT
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY brand_update ON "TenantBrand" FOR UPDATE
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'positive_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "TenantBrand" TO positive_app;
  END IF;
END
$grants$;
