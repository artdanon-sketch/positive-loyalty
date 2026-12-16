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
