import type { CSSProperties } from 'react'

/**
 * Цвет карты заведения (вид A+C, 12.12.2026).
 *
 * Своего цвета у большинства заведений нет, а прежние «скины» #178 — выбор гостя
 * для всей карты, не цвет заведения. Поэтому тон берётся из tenantId: одно и то же
 * заведение у любого гостя и на любом телефоне одного цвета.
 * Сами градиенты — токены `--venue-1…6` в `packages/ui/src/tokens.css`.
 *
 * Загрузило заведение свой цвет (`VenueBrand.color`) — он перекрывает этот выбор:
 * см. `shared/venue/venue-face.tsx`.
 */

export const VENUE_TONES = 6

/** Тон по одному tenantId, 1…6. FNV-1a по строке: стабильно и без зависимостей. */
export function preferredTone(tenantId: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < tenantId.length; index += 1) {
    hash ^= tenantId.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return ((hash >>> 0) % VENUE_TONES) + 1
}

/**
 * ЦВЕТА БЕЗ СОВПАДЕНИЙ (владелец 23.12.2026: «что-то не так» — Kefir и ThaiNuki выпали одним
 * рыжим тоном и не различались). Хэш даёт желаемый тон; занят соседом — берём следующий
 * свободный. Однажды выданный тон за заведением закреплён: цвет карты не прыгает, когда гость
 * вступает в новое заведение. Совпадения возможны, только когда заведений больше шести.
 */
export function assignTones(
  given: ReadonlyMap<string, number>,
  tenantIds: readonly string[],
): Map<string, number> {
  const tones = new Map(given)
  const fresh = [...new Set(tenantIds)].filter((id) => !tones.has(id)).sort()
  for (const id of fresh) {
    const taken = new Set(tones.values())
    const first = preferredTone(id)
    const free = Array.from(
      { length: VENUE_TONES },
      (_, step) => ((first - 1 + step) % VENUE_TONES) + 1,
    ).find((tone) => !taken.has(tone))
    tones.set(id, free ?? first)
  }
  return tones
}

const TONES_KEY = 'positive.guest.venueTones'

const readTones = (): Map<string, number> => {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(TONES_KEY) ?? '{}')
    if (raw === null || typeof raw !== 'object') {
      return new Map()
    }
    return new Map(
      Object.entries(raw).filter(
        (entry): entry is [string, number] =>
          Number.isInteger(entry[1]) && entry[1] >= 1 && entry[1] <= VENUE_TONES,
      ),
    )
  } catch {
    return new Map()
  }
}

let known: Map<string, number> | null = null

/**
 * Запомнить заведения, которые гость видит: свои — из кошелька, новые — из списка.
 * Вызывается при получении ответа, до отрисовки: первый же кадр уже в своих цветах.
 */
export function rememberVenues(tenantIds: readonly string[]): void {
  known ??= readTones()
  const next = assignTones(known, tenantIds)
  if (next.size === known.size) {
    return
  }
  known = next
  try {
    window.localStorage.setItem(TONES_KEY, JSON.stringify(Object.fromEntries(next)))
  } catch {
    // Хранилище закрыто (приватный режим) — цвета держатся до перезагрузки.
  }
}

/** Тон заведения 1…6: выданный ему среди заведений гостя, а незнакомому — по хэшу. */
export function venueTone(tenantId: string): number {
  known ??= readTones()
  return known.get(tenantId) ?? preferredTone(tenantId)
}

/**
 * Буква для логотипа и монеты: первая буква названия, а не кавычка или эмодзи.
 * Тайские предписные гласные (เ แ โ ใ ไ) пропускаются: «เคเฟอร์» — это «ค».
 */
export function nameInitial(name: string): string {
  const letter = [...name.trim()].find(
    (char) => /\p{L}|\p{N}/u.test(char) && !/[\u0E40-\u0E44]/u.test(char),
  )
  return (letter ?? '•').toLocaleUpperCase()
}

/** Тон карты — три переменные из токенов `--venue-N*` (0 — пустая карта нового гостя). */
export const toneStyle = (tone: number): CSSProperties =>
  ({
    '--tone': `var(--venue-${String(tone)})`,
    '--tone-glow': `var(--venue-${String(tone)}-glow)`,
    '--tone-mark': `var(--venue-${String(tone)}-mark)`,
  }) as CSSProperties

/** Заголовок заведения на главной: им же подписана карта для читалки экрана. */
export const venueTitleId = (tenantId: string): string => `venue-${tenantId}`
