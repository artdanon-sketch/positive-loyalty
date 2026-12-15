import { createHash, randomBytes } from 'node:crypto'

import { ORDER_TICKET_FRAGMENT } from '@positive/contracts'

/**
 * Секреты «Заказать» из приложения: билет гостя и ключ сайта. docs/02, раздел 5.6.11.
 *
 * Оба — 32 случайных байта (base64url), в базе только SHA-256. Медленный хеш
 * (как у PIN) здесь не нужен: подбирать 256 бит бессмысленно, а поиск идёт
 * по равенству хеша — одним индексом.
 */

/** Префикс ключа сайта: по нему ключ узнаётся в конфиге и в утечке. */
export const SITE_KEY_PREFIX = 'plsk_'

export const hashSecret = (secret: string): string =>
  createHash('sha256').update(secret).digest('hex')

export const newOrderTicket = (): string => randomBytes(32).toString('base64url')

export const newSiteKey = (): string => `${SITE_KEY_PREFIX}${randomBytes(32).toString('base64url')}`

/**
 * Адрес сайта с билетом во фрагменте. Прежний фрагмент адреса заменяется:
 * адрес «Заказать» — главная или страница меню, якорь в нём не нужен.
 */
export const withOrderTicket = (url: string, ticket: string): string => {
  const target = new URL(url)
  target.hash = `${ORDER_TICKET_FRAGMENT}=${ticket}`
  return target.toString()
}

/** Ключ из `Authorization: Bearer plsk_…`. Чужая схема или форма — `null`. */
export const siteKeyFrom = (authorization: string | undefined): string | null => {
  const match = /^Bearer (plsk_[A-Za-z0-9_-]{43})$/.exec(authorization?.trim() ?? '')
  return match?.[1] ?? null
}
