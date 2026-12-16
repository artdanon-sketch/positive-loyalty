import { describe, expect, it } from 'vitest'

import { describeEdge } from './brand-image'

type Color = readonly [number, number, number, number]

/** Квадрат 20×20: край одного цвета, середина другого. */
const picture = (edge: (index: number) => Color, middle: Color = [255, 255, 255, 255]): number[] =>
  Array.from({ length: 400 }, (_, index) => {
    const [x, y] = [index % 20, Math.floor(index / 20)]
    return x === 0 || y === 0 || x === 19 || y === 19 ? edge(index) : middle
  }).flat()

describe('Край логотипа', () => {
  it('РОВНЫЙ ФОН — ШАПКА ТОГО ЖЕ ЦВЕТА, ПРЯМОУГОЛЬНИКА НЕ ВИДНО', () => {
    expect(
      describeEdge(
        picture(() => [10, 155, 232, 255]),
        20,
        20,
      ),
    ).toEqual({
      edge: 'BLEND',
      color: '#0a9be8',
    })
  })

  it('лёгкий градиент и шум JPEG — всё ещё ровный', () => {
    const noisy = picture((index) => [10 + (index % 12), 150 + (index % 10), 230, 255])
    expect(describeEdge(noisy, 20, 20).edge).toBe('BLEND')
  })

  it('прозрачный — цвета не навязываем', () => {
    expect(
      describeEdge(
        picture(() => [0, 0, 0, 0]),
        20,
        20,
      ),
    ).toEqual({
      edge: 'CLEAR',
      color: null,
    })
  })

  it('фото или пёстрый фон — плиткой', () => {
    const photo = picture((index) => (index % 2 === 0 ? [250, 240, 20, 255] : [20, 10, 90, 255]))
    expect(describeEdge(photo, 20, 20).edge).toBe('TILE')
  })
})
