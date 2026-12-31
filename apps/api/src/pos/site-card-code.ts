/**
 * Чистые правила обмена кода карты на сайте — без Nest и базы, их гоняет `site-card-code.spec.ts`.
 */

/** Заведение ключа сайта, от имени которого ищем код. */
export interface SiteTenant {
  readonly tenantId: string
  readonly brandName: string
}

/**
 * Кухня заказа → заведение ключа. Ключ thainuki.asia выдан на Kefir и ThaiNuki: код один на остров, но
 * участие и приветственные баллы — у заведения, поэтому оформляем там, чью еду гость заказывает.
 * Подсказки нет или имя не совпало — первое заведение ключа.
 */
export function pickSiteTenant(
  tenants: readonly SiteTenant[],
  venue: string | undefined,
): SiteTenant | null {
  if (tenants.length === 0) return null
  const want = (venue ?? '').toLowerCase().replace(/[^a-z]/g, '')
  if (want.length >= 3) {
    const hit = tenants.find((t) =>
      t.brandName
        .toLowerCase()
        .replace(/[^a-z]/g, '')
        .includes(want),
    )
    if (hit !== undefined) return hit
  }
  return tenants[0] ?? null
}

/**
 * Имя для сайта — не целиком: «Анна Котова» → «Ан•• К.». Гостю хватает узнать себя, а ответ проверки
 * кода видит любой, кто код угадал (CLAUDE.md, правило 5 — PII не наружу).
 */
export function maskName(name: string | null | undefined): string | null {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const first = parts[0]
  if (first === undefined) return null
  const chars = [...first]
  const head = chars.length <= 2 ? (chars[0] ?? '') : chars.slice(0, 2).join('')
  const second = parts[1] === undefined ? '' : ` ${[...parts[1]][0] ?? ''}.`
  return `${head}••${second}`
}
