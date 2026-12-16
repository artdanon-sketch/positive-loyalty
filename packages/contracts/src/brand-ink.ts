/**
 * Каким цветом писать поверх цвета заведения: владелец выберет и жёлтый, и чёрный.
 * Яркость по WCAG; порог 0,3 — ниже него у белого текста контраст не меньше 3 : 1,
 * этого хватает крупному названию.
 */
export function inkOn(color: string): 'dark' | 'light' {
  const channel = (from: number): number => {
    const value = Number.parseInt(color.slice(from, from + 2), 16) / 255

    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)

  return luminance > 0.3 ? 'dark' : 'light'
}
