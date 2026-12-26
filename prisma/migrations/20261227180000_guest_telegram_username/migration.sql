-- Ник Telegram у способа входа: по нему владелец находит гостя, чтобы подарить промокод.
-- docs/02, раздел 3.12. ТОЛЬКО ДОБАВЛЯЕТ: прежний API новых колонок не замечает.
-- Не уникальный: ник переходит от человека к человеку, и сменивший его гость узнаётся не сразу.

ALTER TABLE "GuestIdentity" ADD COLUMN "username" TEXT;
ALTER TABLE "GuestIdentity" ADD COLUMN "usernameAt" TIMESTAMP(3);

CREATE INDEX "GuestIdentity_username_idx" ON "GuestIdentity"("username");
