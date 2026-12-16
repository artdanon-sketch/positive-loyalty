-- Фото наград, загруженные файлом. docs/02, раздел 5.17.
--
-- До сих пор картинку задавали только ссылкой, и наград с фото почти не было: владельцу негде
-- взять ссылку. Хранятся там же и так же, как логотип заведения (20261217140000): до 70 КБ,
-- сжимает бэк-офис.
--
-- АДРЕС — ПО САМОМУ ФОТО (начало SHA-256): новое фото — новый адрес, телефон держит старое в
-- кэше сколько угодно. Строки не меняются и не удаляются — позиция могла на них ссылаться.
CREATE TABLE "CatalogPicture" (
  "tenantId"  TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "hash"      TEXT NOT NULL,
  "type"      TEXT NOT NULL,
  "bytes"     BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("tenantId", "hash")
);

ALTER TABLE "CatalogPicture" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CatalogPicture" FORCE ROW LEVEL SECURITY;

-- Читают все: адрес картинки открывает телефон гостя, токена у тега <img> нет.
CREATE POLICY catalog_picture_is_public ON "CatalogPicture" FOR SELECT USING (true);
CREATE POLICY catalog_picture_insert ON "CatalogPicture" FOR INSERT
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'positive_app') THEN
    GRANT SELECT, INSERT ON TABLE "CatalogPicture" TO positive_app;
  END IF;
END
$grants$;
