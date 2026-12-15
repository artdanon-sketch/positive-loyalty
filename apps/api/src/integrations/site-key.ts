import { randomBytes } from 'node:crypto'

import { readBearerToken } from '../common/tenant/access-token'

/**
 * Ключ сайта заведения для «Заказать» из приложения. docs/02, раздел 5.6.11.
 * 32 случайных байта base64url; в базе — `hashSecret` от него. Выдаёт `pnpm site:key`.
 */

/** Префикс ключа: по нему ключ узнаётся в конфиге и в утечке. */
export const SITE_KEY_PREFIX = 'plsk_'

const SITE_KEY = /^plsk_[A-Za-z0-9_-]{43}$/

export const newSiteKey = (): string => `${SITE_KEY_PREFIX}${randomBytes(32).toString('base64url')}`

/** Ключ из `Authorization: Bearer plsk_…`. Чужая схема или форма — `null`. */
export const siteKeyFrom = (authorization: string | undefined): string | null => {
  const token = readBearerToken(authorization)
  return token !== null && SITE_KEY.test(token) ? token : null
}
