import { describe, expect, it } from 'vitest'

import { imageType, toVenueBrand } from './venue-brand'

const bytes = (...parts: (string | number)[]): Uint8Array =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === 'number' ? [part] : [...part].map((char) => char.charCodeAt(0)),
    ),
  )

describe('Картинка заведения', () => {
  it('вид узнаём по байтам; SVG и прочее не принимаем', () => {
    expect(imageType(bytes(0x89, 'PNG', 13, 10))).toBe('image/png')
    expect(imageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg')
    expect(imageType(bytes('RIFF', 1, 2, 3, 4, 'WEBPVP8 '))).toBe('image/webp')
    expect(imageType(bytes('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull()
    expect(imageType(bytes('RIFF', 1, 2, 3, 4, 'WAVE'))).toBeNull()
    expect(imageType(bytes())).toBeNull()
  })

  it('ничего не загружено — пустая вывеска, а не ошибка', () => {
    expect(toVenueBrand(null)).toEqual({ color: null, logo: null, cover: null })
  })
})
