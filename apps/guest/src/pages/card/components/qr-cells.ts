/** Угловой «глаз» QR — 7×7 модулей. Разбор матрицы — для рисунка точками (qr-code.tsx). */
export const FINDER = 7

/**
 * Разбор пути `qrcode.react`: горизонтальные отрезки тёмных модулей. Два вида записи:
 * «M{x} {y}h{w}v1H{x}z» и у отрезка, упёршегося в правый край, — «M{x},{y} h{w}v1H{x}z».
 * Второй вид первая версия разбора не знала: правый столбец пропадал, и QR не читался
 * ни одним сканером (поймано декодером на стенде 16.12.2026).
 *
 * null — в пути есть отрезки, которых разбор не узнал (библиотека сменила формат):
 * лучше честный квадратный QR, чем точки с дырами.
 */
export function cellsFromPath(path: string, size: number): boolean[][] | null {
  const cells = Array.from({ length: size }, () => Array.from({ length: size }, () => false))
  const runs = [...path.matchAll(/M(\d+)[ ,](\d+) ?h(\d+)v1H\d+,?\d* ?z/g)]
  if (runs.length !== (path.match(/M/g) ?? []).length) {
    return null
  }
  for (const match of runs) {
    const [x, y, width] = [Number(match[1]), Number(match[2]), Number(match[3])]
    const row = cells[y]
    for (let dx = 0; dx < width && row !== undefined; dx += 1) {
      row[x + dx] = true
    }
  }
  return cells
}

export const inFinder = (x: number, y: number, size: number): boolean =>
  (x < FINDER && y < FINDER) ||
  (x >= size - FINDER && y < FINDER) ||
  (x < FINDER && y >= size - FINDER)
