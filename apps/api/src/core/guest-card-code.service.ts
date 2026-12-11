import { randomInt } from 'node:crypto'

import { Injectable } from '@nestjs/common'

/**
 * Короткий код карты гостя — шесть цифр под QR для кассы без сканера.
 *
 * ЗАЧЕМ. Круг 1, находка Б2: новый гость открыл карту, кассир POSitive набрал
 * его телефон — «Гость не найден» (поиск по телефону видит только участников
 * заведения, см. `PosService.findGuestByPhone`), а QR-токен в 217 символов на
 * кассе без 2D-сканера ввести нечем. Код с экрана гостя — то же доказательство
 * «гость сам показал карту», что и QR, только читается вслух.
 *
 * ПОЧЕМУ В ПАМЯТИ, А НЕ В ТАБЛИЦЕ. Код живёт столько же, сколько QR (5 минут), и
 * продлевается, пока карта открыта; потеря при перезапуске API стоит гостю одного
 * обновления карты. Таблица потребовала бы миграцию с функцией SECURITY DEFINER
 * (касса не видит чужих гостей под RLS) ради данных, которые живут минуты.
 * ⚠ Цена: API должен быть одним экземпляром. Поднимут второй — код, выданный
 * одним, не найдётся другим; тогда переносить в таблицу или Redis.
 *
 * ПЕРЕБОР. 900 000 вариантов при единицах живых кодов, и касса — устройство с
 * токеном заведения. Всё равно ограничиваем промахи на заведение: без этого
 * касса могла бы перебором «оформлять» гостей, которые просто открыли карту.
 */

/** Сколько неудачных вводов кода заведению прощается за окно. */
const MISS_LIMIT = 10
const MISS_WINDOW_MS = 10 * 60_000

interface LiveCode {
  readonly guestId: string
  expiresAt: number
}

export type CardCodeLookup =
  | { readonly kind: 'found'; readonly guestId: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'limited' }

@Injectable()
export class GuestCardCodeService {
  private readonly byCode = new Map<string, LiveCode>()
  private readonly byGuest = new Map<string, string>()
  private readonly misses = new Map<string, number[]>()

  /**
   * Код гостя на `ttlSeconds` вперёд. Пока карта открыта, код ТОТ ЖЕ — продлевается:
   * меняющиеся цифры кассир не успел бы дослушать.
   */
  issue(guestId: string, ttlSeconds: number, now = Date.now()): string {
    this.sweep(now)

    const expiresAt = now + ttlSeconds * 1_000
    const current = this.byGuest.get(guestId)
    const live = current === undefined ? undefined : this.byCode.get(current)

    if (current !== undefined && live !== undefined) {
      live.expiresAt = expiresAt
      return current
    }

    let code: string
    do {
      // Без ведущего нуля: касса POSitive читает «0…» как тайский номер и
      // превращает его в +66… — код бы до нас не дошёл.
      code = String(randomInt(100_000, 1_000_000))
    } while (this.byCode.has(code))

    this.byCode.set(code, { guestId, expiresAt })
    this.byGuest.set(guestId, code)
    return code
  }

  /** Чей это код — для кассы заведения `tenantId`. Промахи считаются на заведение. */
  resolve(tenantId: string, code: string, now = Date.now()): CardCodeLookup {
    const recent = (this.misses.get(tenantId) ?? []).filter((at) => at > now - MISS_WINDOW_MS)
    if (recent.length >= MISS_LIMIT) {
      this.misses.set(tenantId, recent)
      return { kind: 'limited' }
    }

    const live = this.byCode.get(code)
    if (live !== undefined && live.expiresAt > now) {
      return { kind: 'found', guestId: live.guestId }
    }

    recent.push(now)
    this.misses.set(tenantId, recent)
    return { kind: 'missing' }
  }

  private sweep(now: number): void {
    for (const [code, live] of this.byCode) {
      if (live.expiresAt <= now) {
        this.byCode.delete(code)
        this.byGuest.delete(live.guestId)
      }
    }
  }
}
