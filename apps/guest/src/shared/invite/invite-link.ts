import { encodeTelegramStart, type TelegramStart } from '@positive/contracts'

import { publicCardUrl } from '../config/public-url'

/** Ссылка-приглашение для друга. Разбирает её `pending-invite.ts`. docs/02, раздел 2.5. */
export const inviteLink = (tenantId: string, code: string): string =>
  `${publicCardUrl()}/?venue=${encodeURIComponent(tenantId)}&ref=${encodeURIComponent(code)}`

/**
 * Мини-приложение Telegram — с приглашением или без. Ни входа, ни кода карты внутри нет и быть
 * не должно: Telegram откроет карту того, кто её открыл, а не того, кто показал ссылку.
 */
export const telegramLink = (bot: string, start: TelegramStart | null = null): string =>
  `https://t.me/${bot}?startapp${start === null ? '' : `=${encodeTelegramStart(start)}`}`

/**
 * Приглашение друга в ЧАТ бота: `t.me/<бот>?start=<заведение>_ref_<код>`. Владелец 23.12.2026:
 * по ссылке `startapp` у друга открывалось приложение, а бот не запускался — и найти его потом
 * было негде. Теперь друг попадает в чат, жмёт «Запустить», бот отвечает кнопкой карты с тем же
 * приглашением (apps/api/src/identity/telegram-welcome.ts). Старые QR со `startapp` работают.
 */
export const telegramChatLink = (bot: string, start: TelegramStart): string =>
  `https://t.me/${bot}?start=${encodeTelegramStart(start)}`
