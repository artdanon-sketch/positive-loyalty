import tokens from '@positive/ui/tokens-admin.css?raw'
import { describe, expect, it } from 'vitest'

type Rgb = readonly [number, number, number]
type Palette = ReadonlyMap<string, string>

const HEX = /^#[0-9a-f]{6}$/i

const read = (css: string): Palette =>
  new Map([...css.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', m[2] ?? '']))

const split = tokens.indexOf(":root[data-theme='light']")
const THEMES = {
  тёмная: read(tokens.slice(0, split)),
  светлая: read(tokens.slice(split, tokens.indexOf('/* ── Шрифт'))),
}

const rgb = (hex: string): Rgb => {
  if (!HEX.test(hex)) throw new Error(`Не цвет: ${hex}`)
  const n = Number.parseInt(hex.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}

const luminance = (hex: string): number => {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as unknown as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Зелёный канал заметно выше двух других: `#0a6e4e`, `#1c2723`, но не голубой `#7fd4e0`. */
const isGreen = (hex: string): boolean => {
  const [r, g, b] = rgb(hex)
  return g > r + 3 && g > b + 3
}

const TEXT_ON: readonly (readonly [string, readonly string[]])[] = [
  ['tx', ['bg', 'surf', 'surf-2', 'surf-3', 'hover', 'soft', 'soft-hover', 'till-bg']],
  ['tx-2', ['bg', 'surf', 'surf-2', 'surf-3', 'hover', 'soft', 'side', 'till-bg']],
  ['tx-3', ['bg', 'surf', 'surf-2', 'tint', 'side', 'till-bg']],
  ['mint', ['bg', 'surf', 'surf-2', 'side', 'soft', 'till-bg']],
  ['good', ['bg', 'surf', 'soft', 'till-bg']],
  ['warn', ['bg', 'surf']],
  ['bad', ['bg', 'surf', 'till-bg']],
  ['on-grad', ['grad', 'grad-hover']],
  ['side-ink', ['side', 'side-hover']],
  ['side-on-ink', ['side-on']],
  ['soft-ink', ['soft', 'soft-hover']],
  ['badge-ink', ['badge']],
  ['face-1-ink', ['face-1']],
  ['face-2-ink', ['face-2']],
  ['face-3-ink', ['face-3']],
  ['face-4-ink', ['face-4']],
  ['till-card-ink', ['till-card']],
]

/** Владелец 26.12.2026: бэк-офис голубовато-синий, а не зелёный. */
describe.each(Object.entries(THEMES))('Палитра бэк-офиса, %s тема', (_name, palette) => {
  const color = (token: string): string => palette.get(token) ?? `нет --${token}`

  it('текст читается: не ниже 4,5:1', () => {
    const weak = TEXT_ON.flatMap(([ink, grounds]) =>
      grounds
        .filter((ground) => contrast(color(ink), color(ground)) < 4.5)
        .map((ground) => `--${ink} на --${ground}`),
    )
    expect(weak).toEqual([])
  })

  it('крупные кнопки «Кассы» — не ниже 7:1: экран стоит под ярким светом', () => {
    expect(contrast(color('till-earn-ink'), color('till-earn'))).toBeGreaterThanOrEqual(7)
    expect(contrast(color('till-dark-ink'), color('till-dark'))).toBeGreaterThanOrEqual(7)
  })

  it('«впервые» и «повторно» различает яркость, а не только оттенок', () => {
    expect(contrast(color('s1'), color('s2'))).toBeGreaterThanOrEqual(2)
    expect(contrast(color('s1'), color('bg'))).toBeGreaterThanOrEqual(3)
    expect(contrast(color('s2'), color('bg'))).toBeGreaterThanOrEqual(3)
  })

  it('зелёный — только «хорошо» и «Начислить»', () => {
    const green = [...palette].filter(([, value]) => HEX.test(value) && isGreen(value))
    const allowed = ['good', 'till-earn', 'till-earn-ink']
    expect(green.map(([token]) => token).filter((token) => !allowed.includes(token))).toEqual([])
    expect(isGreen(color('good'))).toBe(true)
  })
})

describe('Цвета вне палитры', () => {
  it('в стилях бэк-офиса нет литералов: иначе они переживут смену палитры', () => {
    const sheets = import.meta.glob<string>('../**/*.css', {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    expect(Object.keys(sheets).length).toBeGreaterThan(4)

    const literals = Object.entries(sheets).flatMap(([file, css]) =>
      [
        ...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(/gi),
      ].map((m) => `${file}: ${m[0]}`),
    )
    // Подложка и подпись под кадром камеры: чёрное и белое в любой теме.
    expect(literals).toEqual(['../styles.css: #14121c', '../styles.css: #ffffff'])
  })
})
