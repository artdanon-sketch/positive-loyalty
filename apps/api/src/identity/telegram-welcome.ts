import { decodeTelegramStart } from '@positive/contracts'

/**
 * Первое сообщение бота человеку, который пришёл по приглашению или табличке.
 *
 * ЗАЧЕМ. Владелец 23.12.2026: друг сканировал QR «Приведи друга», в Telegram открывалось
 * мини-приложение, «но бот не запускается, и поэтому второй раз найти бота в тг нет
 * возможности». Ссылка `t.me/<бот>?startapp=…` открывает приложение, минуя чат: чат с ботом
 * появляется у человека только после «Запустить» или после сообщения от бота.
 *
 * Поэтому QR друга теперь ведёт в чат — `t.me/<бот>?start=<заведение>_ref_<код>`. Человек
 * нажимает «Запустить», бот отвечает этим сообщением с кнопкой карты, в адресе кнопки — то же
 * приглашение (`/?venue=…&ref=…`), его подхватывает карта (`apps/guest/.../pending-invite.ts`).
 * Чат остаётся в списке, кнопка «Моя карта» у бота — тоже.
 *
 * Параметр тот же, что у `startapp` (packages/contracts/src/telegram-start.ts): 49 знаков из
 * алфавита `A-Za-z0-9_-`, в предел `start` (64) укладывается. Одноразовый код входа
 * (base64url, без uuid в начале) за приглашение не сойдёт: разбор требует uuid заведения.
 */

export interface TelegramWelcome {
  readonly text: string
  /** Адрес карты с приглашением; null — адрес карты не настроен (GUEST_APP_URL). */
  readonly url: string | null
}

const INVITED =
  'Вас пригласили в программу лояльности POSitive: баллы и подарки в кафе, ресторанах и спа Пхукета.\n\n' +
  'Нажмите «Открыть карту» — приглашение уже внутри, подарок новичка начислится сам.\n\n' +
  'Карта всегда здесь: этот чат и кнопка «Моя карта» внизу.'

const CHANNEL =
  'Это ваша карта гостя POSitive: баллы и подарки в кафе, ресторанах и спа Пхукета.\n\n' +
  'Нажмите «Открыть карту» — входить отдельно не нужно.\n\n' +
  'Карта всегда здесь: этот чат и кнопка «Моя карта» внизу.'

/** Человек открыл мини-приложение впервые, мимо чата (старый QR, ссылка `startapp`). */
export const NEW_GUEST_WELCOME =
  'Добро пожаловать в POSitive! Ваша карта гостя открыта.\n\n' +
  'Чтобы не потерять её, вернитесь в этот чат: кнопка «Моя карта» внизу открывает её в один шаг.'

/**
 * Приветствие для `/start <параметр>`. null — параметр не приглашение и не табличка:
 * значит, это одноразовый код входа, его разбирает `TelegramLoginService.confirm`.
 */
export function inviteWelcome(payload: string | null, cardUrl: string): TelegramWelcome | null {
  const start = decodeTelegramStart(payload)
  if (start === null) {
    return null
  }

  const base = cardUrl.replace(/\/+$/, '')
  const key = start.kind === 'referral' ? 'ref' : 'src'

  return {
    text: start.kind === 'referral' ? INVITED : CHANNEL,
    url:
      base === ''
        ? null
        : `${base}/?venue=${encodeURIComponent(start.tenantId)}&${key}=${encodeURIComponent(start.code)}`,
  }
}
