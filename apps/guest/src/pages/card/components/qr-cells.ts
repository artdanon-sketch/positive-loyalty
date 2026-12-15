/** Угловой «глаз» QR — 7×7 модулей. Разбор матрицы — для рисунка точками (qr-code.tsx). */
export const FINDER = 7

/** Разбор пути `qrcode.react`: «M{x} {y}h{w}v1H{x}z» — горизонтальные отрезки тёмных модулей. */
export function cellsFromPath(path: string, size: number): boolean[][] {
  const cells = Array.from({ length: size }, () => Array.from({ length: size }, () => false))
  for (const match of path.matchAll(/M(\d+) (\d+)h(\d+)v1H\d+z/g)) {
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
