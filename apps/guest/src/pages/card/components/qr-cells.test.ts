import { describe, expect, it } from 'vitest'

import { cellsFromPath, inFinder } from './qr-cells'

describe('QR точками: разбор матрицы qrcode.react', () => {
  it('отрезки «M{x} {y}h{w}v1H{x}z» становятся тёмными модулями', () => {
    const cells = cellsFromPath('M0 0h3v1H0zM1 2h1v1H1z', 3)

    expect(cells).toEqual([
      [true, true, true],
      [false, false, false],
      [false, true, false],
    ])
  })

  it('три угловых «глаза» 7×7 — по краям, кроме правого нижнего', () => {
    expect(inFinder(0, 0, 21)).toBe(true)
    expect(inFinder(20, 0, 21)).toBe(true)
    expect(inFinder(0, 20, 21)).toBe(true)
    expect(inFinder(20, 20, 21)).toBe(false)
    expect(inFinder(10, 10, 21)).toBe(false)
  })
})
