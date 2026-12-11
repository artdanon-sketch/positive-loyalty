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
 * ПЕРЕБОР (ревью круга 1, О1). Код — 20 бит, общий на весь остров, а удачная догадка
 * оформляет заведению чужого гостя. Поэтому четыре рубежа:
 *   • код выдаётся только по кнопке «Показать код» — живых кодов единицы, а не все,
 *     кто открыл карту посмотреть баллы;
 *   • код одноразовый: первая удачная находка его гасит, подсмотренный не годится
 *     ни повторно, ни в соседнем заведении;
 *   • код живёт не дольше `MAX_LIFETIME_MS` с выдачи, сколько карту ни держи открытой;
 *   • промахи ограничены и на заведение, и на весь API — перебор с нескольких
 *     заведений упирается в общий потолок. Удачные находки пишутся в AuditLog
 *     (это делает `PosService`).
 */

/** Сколько неудачных вводов кода заведению прощается за окно. */
const TENANT_MISS_LIMIT = 30
/** Потолок промахов на весь API: перебор с многих заведений сразу. */
const GLOBAL_MISS_LIMIT = 200
const MISS_WINDOW_MS = 10 * 60_000
/** Сколько живёт один код с момента выдачи, даже если карта открыта дольше. */
export const CARD_CODE_MAX_LIFETIME_MS = 10 * 60_000

/** Ключ общего счётчика промахов — не совпадает ни с одним tenantId (uuid). */
const GLOBAL = '*'

interface LiveCode {
  readonly guestId: string
  readonly issuedAt: number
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
   * Код гостя на `ttlSeconds` вперёд. Пока карта открыта, код ТОТ ЖЕ — продлевается
   * (меняющиеся цифры кассир не успел бы дослушать), но не дольше
   * `CARD_CODE_MAX_LIFETIME_MS` с выдачи.
   */
  issue(guestId: string, ttlSeconds: number, now = Date.now()): string {
    this.sweep(now)

    const current = this.byGuest.get(guestId)
    const live = current === undefined ? undefined : this.byCode.get(current)

    if (live !== undefined && current !== undefined) {
      live.expiresAt = Math.min(now + ttlSeconds * 1_000, live.issuedAt + CARD_CODE_MAX_LIFETIME_MS)
      return current
    }

    let code: string
    do {
      // Без ведущего нуля: касса POSitive читает «0…» как тайский номер и
      // превращает его в +66… — код бы до нас не дошёл.
      code = String(randomInt(100_000, 1_000_000))
    } while (this.byCode.has(code))

    this.byCode.set(code, {
      guestId,
      issuedAt: now,
      expiresAt: Math.min(now + ttlSeconds * 1_000, now + CARD_CODE_MAX_LIFETIME_MS),
    })
    this.byGuest.set(guestId, code)
    return code
  }

  /**
   * Чей это код — для кассы заведения `tenantId`. Удачная находка гасит код.
   * Промахи считаются на заведение и на весь API.
   */
  resolve(tenantId: string, code: string, now = Date.now()): CardCodeLookup {
    const tenantMisses = this.recentMisses(tenantId, now)
    const globalMisses = this.recentMisses(GLOBAL, now)
    if (tenantMisses.length >= TENANT_MISS_LIMIT || globalMisses.length >= GLOBAL_MISS_LIMIT) {
      return { kind: 'limited' }
    }

    const live = this.byCode.get(code)
    if (live !== undefined && live.expiresAt > now) {
      this.byCode.delete(code)
      this.byGuest.delete(live.guestId)
      return { kind: 'found', guestId: live.guestId }
    }

    this.misses.set(tenantId, [...tenantMisses, now])
    this.misses.set(GLOBAL, [...globalMisses, now])
    return { kind: 'missing' }
  }

  private recentMisses(key: string, now: number): number[] {
    return (this.misses.get(key) ?? []).filter((at) => at > now - MISS_WINDOW_MS)
  }

  private sweep(now: number): void {
    for (const [code, live] of this.byCode) {
      if (live.expiresAt <= now) {
        this.byCode.delete(code)
        this.byGuest.delete(live.guestId)
      }
    }
    for (const [key, times] of this.misses) {
      if (times.every((at) => at <= now - MISS_WINDOW_MS)) this.misses.delete(key)
    }
  }
}
