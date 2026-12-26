// @vitest-environment node
import { readFileSync } from 'node:fs'

import { expect, it } from 'vitest'

/**
 * Тайский кегль растёт один раз, у body. Прибавка на каждом элементе складывается по
 * вложенности: 27.12.2026 «Войти через Telegram» и история были вдвое крупнее нужного.
 */
it('прибавка к кеглю тайского — только у body', () => {
  const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')
  const rules = [...css.matchAll(/([^{}]*:lang\([^{}]*)\{([^}]*)\}/g)]
  const sized = rules.filter(([, , body]) => /font-size|line-height/.test(body ?? ''))

  expect(sized).toHaveLength(1)
  const selectors = (sized[0]?.[1] ?? '').replace(/\/\*[^]*?\*\//g, '').split(',')
  expect(selectors.map((one) => one.trim().slice(0, 10))).toEqual(['body:lang(', 'body:lang('])
})
