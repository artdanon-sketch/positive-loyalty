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
 * оформляет заведению чужого гостя. Поэтому рубежи:
 *   • живой код есть только у того, чья карта сейчас на экране: вкладка в фоне его не
 *     продлевает. До 16.12.2026 — ещё и только по кнопке; владелец утвердил код сразу на
 *     карте, и живых кодов стало больше. При сотне открытых карт тридцать промахов одного
 *     заведения угадывают чей-то код с шансом около 0,3 % — гостей станет тысячи, число
 *     знаков или потолки пересмотреть;
 *   • код одноразовый: первая удачная находка его гасит, подсмотренный не годится
 *     в соседнем заведении. Своему заведению погашенный код ещё `REPEAT_WINDOW_MS`
 *     отвечает тем же гостем (круг 2, В7): кассир нажал «Найти» второй раз — гость
 *     не пропадает с экрана. Окно короткое (ревью круга 2, Ж2): подслушанные цифры
 *     не должны открывать участие ушедшего гостя ещё минуты;
 *   • код живёт не дольше `MAX_LIFETIME_MS` с выдачи, сколько карту ни держи открытой;
 *   • промахи ограничены и на заведение, и на весь API — перебор с нескольких
 *     заведений упирается в общий потолок. Общий потолок отказывает только
 *     заведениям, которые сами уже промахивались: чужой перебор не запирает
 *     кассу, у которой первый же ввод верный. Удачные находки пишутся в
 *     AuditLog (это делает `PosService`).
 */

/** Сколько неудачных вводов кода заведению прощается за окно. */
const TENANT_MISS_LIMIT = 30
/** Потолок промахов на весь API: перебор с многих заведений сразу. */
const GLOBAL_MISS_LIMIT = 200
const MISS_WINDOW_MS = 10 * 60_000
/** Сколько живёт один код с момента выдачи, даже если карта открыта дольше. */
export const CARD_CODE_MAX_LIFETIME_MS = 10 * 60_000
/** Осталось меньше — выдаём новый заранее: гостю у стойки нужен код, который доживёт до «Найти». */
const REISSUE_LEFT_MS = 60_000
/** Сколько после первой находки погашенный код ещё отвечает тому же заведению. */
export const REPEAT_WINDOW_MS = 2 * 60_000

interface LiveCode {
  readonly guestId: string
  readonly issuedAt: number
  expiresAt: number
  /** Кто и когда погасил код. Пусто — код ещё никто не находил. */
  used?: { readonly tenantId: string; readonly at: number }
}

export type CardCodeLookup =
  /** `repeat` — то же заведение повторно нашло того же гостя по погашенному коду. */
  | { readonly kind: 'found'; readonly guestId: string; readonly repeat: boolean }
  | { readonly kind: 'missing' }
  | { readonly kind: 'limited' }

@Injectable()
export class GuestCardCodeService {
  private readonly byCode = new Map<string, LiveCode>()
  private readonly byGuest = new Map<string, string>()
  /** Промахи по заведениям. */
  private readonly misses = new Map<string, number[]>()
  /** Промахи на весь API. */
  private globalMisses: number[] = []

  /**
   * Код гостя на `ttlSeconds` вперёд. Пока карта открыта, код ТОТ ЖЕ — продлевается
   * (меняющиеся цифры кассир не успел бы дослушать), но не дольше
   * `CARD_CODE_MAX_LIFETIME_MS` с выдачи. Под конец этого срока гость получает новый, а
   * прежний доживает своё: кассир мог уже начать его набирать.
   */
  issue(guestId: string, ttlSeconds: number, now = Date.now()): string {
    this.sweep(now)

    const expiry = (issuedAt: number): number =>
      Math.min(now + ttlSeconds * 1_000, issuedAt + CARD_CODE_MAX_LIFETIME_MS)
    const current = this.byGuest.get(guestId)
    const live = current === undefined ? undefined : this.byCode.get(current)

    // Погашенный код снят из byGuest в resolve — здесь только живой.
    if (
      live !== undefined &&
      current !== undefined &&
      live.issuedAt + CARD_CODE_MAX_LIFETIME_MS - now > REISSUE_LEFT_MS
    ) {
      live.expiresAt = expiry(live.issuedAt)
      return current
    }

    let code: string
    do {
      // Без ведущего нуля: касса POSitive читает «0…» как тайский номер и
      // превращает его в +66… — код бы до нас не дошёл.
      code = String(randomInt(100_000, 1_000_000))
    } while (this.byCode.has(code))

    this.byCode.set(code, { guestId, issuedAt: now, expiresAt: expiry(now) })
    this.byGuest.set(guestId, code)
    return code
  }

  /** Сколько код ещё проживёт, в целых секундах: приложение по ним прячет мёртвый QR. */
  secondsLeft(code: string, now = Date.now()): number {
    const expiresAt = this.byCode.get(code)?.expiresAt ?? now

    return Math.max(1, Math.floor((expiresAt - now) / 1_000))
  }

  /**
   * Чей это код — для кассы заведения `tenantId`. Первая удачная находка гасит код:
   * карта при следующем запросе получит новый, а погашенный до конца своей жизни
   * отвечает только этому заведению. Промахи считаются на заведение и на весь API.
   */
  resolve(tenantId: string, code: string, now = Date.now()): CardCodeLookup {
    const cutoff = now - MISS_WINDOW_MS
    const tenantMisses = (this.misses.get(tenantId) ?? []).filter((at) => at > cutoff)
    this.globalMisses = this.globalMisses.filter((at) => at > cutoff)
    const globalBlocks = tenantMisses.length > 0 && this.globalMisses.length >= GLOBAL_MISS_LIMIT
    if (tenantMisses.length >= TENANT_MISS_LIMIT || globalBlocks) {
      return { kind: 'limited' }
    }

    const live = this.byCode.get(code)
    if (live !== undefined && live.expiresAt > now) {
      if (live.used === undefined) {
        live.used = { tenantId, at: now }
        // Срок погашенного больше не продлевается: карта за ним не придёт.
        if (this.byGuest.get(live.guestId) === code) this.byGuest.delete(live.guestId)
        return { kind: 'found', guestId: live.guestId, repeat: false }
      }
      if (live.used.tenantId === tenantId && now - live.used.at <= REPEAT_WINDOW_MS) {
        return { kind: 'found', guestId: live.guestId, repeat: true }
      }
    }

    tenantMisses.push(now)
    this.misses.set(tenantId, tenantMisses)
    this.globalMisses.push(now)
    return { kind: 'missing' }
  }

  private sweep(now: number): void {
    for (const [code, live] of this.byCode) {
      if (live.expiresAt <= now) {
        this.byCode.delete(code)
        // У гостя мог появиться новый код — старый ссылку на него не трогает.
        if (this.byGuest.get(live.guestId) === code) this.byGuest.delete(live.guestId)
      }
    }
    // Отметки идут по времени: устарела последняя — устарели все.
    for (const [key, times] of this.misses) {
      if ((times.at(-1) ?? 0) <= now - MISS_WINDOW_MS) this.misses.delete(key)
    }
  }
}
