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

/** 1…6. FNV-1a по строке: стабильно и без зависимостей. */
export function venueTone(tenantId: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < tenantId.length; index += 1) {
    hash ^= tenantId.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return ((hash >>> 0) % VENUE_TONES) + 1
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
