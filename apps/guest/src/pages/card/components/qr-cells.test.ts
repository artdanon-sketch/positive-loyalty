import { QRCodeSVG } from 'qrcode.react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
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

  it('отрезок у правого края пишется через запятую — и он тоже модуль (стенд 16.12.2026)', () => {
    // Кусок настоящего пути qrcode.react 4.2.0 для «329534», уровень H.
    const cells = cellsFromPath('M14,0 h7v1H14zM0 1h1v1H0zM20,1 h1v1H20z', 21)

    expect(cells?.[0]?.slice(14)).toEqual([true, true, true, true, true, true, true])
    expect(cells?.[1]?.[0]).toBe(true)
    expect(cells?.[1]?.[20]).toBe(true)
  })

  it('НАСТОЯЩИЙ ПУТЬ БИБЛИОТЕКИ: каждый тёмный модуль на месте (шесть цифр и токен)', () => {
    for (const [value, level] of [
      ['329534', 'H'],
      [`eyJ.${'x'.repeat(170)}.sig`, 'M'],
    ] as const) {
      const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value, level, marginSize: 0 }))
      const size = Number(/viewBox="0 0 (\d+)/.exec(svg)?.[1])
      const ink = [...svg.matchAll(/ d="([^"]+)"/g)].at(-1)?.[1] ?? ''
      const widths = [...ink.matchAll(/h(\d+)v1/g)].reduce((sum, m) => sum + Number(m[1]), 0)

      const cells = cellsFromPath(ink, size)
      expect(cells).not.toBeNull()
      expect(cells?.flat().filter(Boolean).length).toBe(widths)
    }
  })

  it('незнакомая запись отрезка — null, а не QR с дырами', () => {
    expect(cellsFromPath('M0 0h3v1H0zM1;2 L1 1', 3)).toBeNull()
  })

  it('три угловых «глаза» 7×7 — по краям, кроме правого нижнего', () => {
    expect(inFinder(0, 0, 21)).toBe(true)
    expect(inFinder(20, 0, 21)).toBe(true)
    expect(inFinder(0, 20, 21)).toBe(true)
    expect(inFinder(20, 20, 21)).toBe(false)
    expect(inFinder(10, 10, 21)).toBe(false)
  })
})
