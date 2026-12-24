/**
 * Каким цветом писать поверх цвета заведения: владелец выберет и жёлтый, и чёрный.
 * Яркость по WCAG; порог 0,3 — ниже него у белого текста контраст не меньше 3 : 1,
 * этого хватает крупному названию.
 *
 * `lightest` выше — там, где цвет под текстом притемняют: карта и «Мой статус» кладут его
 * градиентом в глубину (`--brand-deep`), и белый читается на более светлом исходном.
 */
export function inkOn(color: string, lightest = 0.3): 'dark' | 'light' {
  return luminance(color) > lightest ? 'dark' : 'light'
}

/** Яркость цвета `#rrggbb` по WCAG: 0 — чёрный, 1 — белый. */
export function luminance(color: string): number {
  const channel = (from: number): number => {
    const value = Number.parseInt(color.slice(from, from + 2), 16) / 255

    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }

  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

/** Порог для притемнённого фона карты: 0,4 до затемнения — около 0,3 после. */
export const CARD_INK = 0.4
