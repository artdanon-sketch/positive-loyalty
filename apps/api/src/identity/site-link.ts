import { randomBytes, randomInt } from 'node:crypto'

/**
 * Чистые правила привязки заказа на сайте к карте (31.12.2026) — без Nest и базы,
 * их гоняет `site-link.spec.ts`. Сервис — `site-link.service.ts`.
 */

/** Код в QR: 16 байт → 22 знака base64url (128 бит — перебор безнадёжен, QR крупный). */
export const newSiteLinkCode = (): string => randomBytes(16).toString('base64url')

/** Секрет опроса — только у сервера сайта. */
export const newSiteLinkPollToken = (): string => randomBytes(32).toString('base64url')

/**
 * Знак сверки «K7»: буква и цифра, без похожих на цифры и друг на друга (нет I, O, Q, S, Z, B, D, G, L, U, V, W),
 * пишется латиницей — одинаково читается на русском, английском и тайском экране. Не секрет: сверка
 * ловит подменённый QR («открыл не тот код»), а не угадывание.
 */
const MARK_LETTERS = 'ACEFHJKMNPRTXY'
const MARK_DIGITS = '23456789'

export const newSiteLinkMark = (): string =>
  `${MARK_LETTERS[randomInt(MARK_LETTERS.length)] ?? 'K'}${MARK_DIGITS[randomInt(MARK_DIGITS.length)] ?? '7'}`

/** Страница гостя для QR и кнопки: `<GUEST_APP_URL>/l/<code>`. Адреса карты нет — null. */
export function siteLinkUrl(guestAppUrl: string, code: string): string | null {
  const base = guestAppUrl.trim().replace(/\/+$/, '')
  if (!base.startsWith('https://')) return null
  return `${base}/l/${code}`
}

/**
 * Счётчик в памяти процесса: не больше `limit` событий за `windowMs` на ключ. Тот же приём, что у кода
 * карты (`guest-card-code.service.ts`): Redis-ограничителя в API нет, а для 128-битного кода счётчик —
 * не главный забор, а потолок мусора (заявок от сломанного сайта, опросов несуществующих кодов).
 */
export class WindowCounter {
  private readonly hits = new Map<string, number[]>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
  ) {}

  /** true — можно и событие засчитано; false — потолок. */
  take(key: string, now = Date.now()): boolean {
    const since = now - this.windowMs
    const fresh = (this.hits.get(key) ?? []).filter((t) => t > since)
    if (fresh.length >= this.limit) {
      this.hits.set(key, fresh)
      return false
    }
    fresh.push(now)
    this.hits.set(key, fresh)
    if (this.hits.size > this.maxKeys) this.sweep(since)
    return true
  }

  private sweep(since: number): void {
    for (const [key, list] of this.hits) {
      if (!list.some((t) => t > since)) this.hits.delete(key)
    }
    // Всё ещё переполнено (поток с разных адресов) — забываем самые старые ключи, а не растём без края.
    while (this.hits.size > this.maxKeys) {
      const first = this.hits.keys().next().value
      if (first === undefined) break
      this.hits.delete(first)
    }
  }
}
