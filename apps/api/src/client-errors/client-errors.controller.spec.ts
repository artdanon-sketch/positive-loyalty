import { Logger } from '@nestjs/common'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ClientErrorsController } from './client-errors.controller'

const INPUT = {
  ref: '7K2Q',
  app: 'guest' as const,
  kind: 'stale' as const,
  build: 171,
  screen: '/',
  detail: 'GET /guest/wallet\nподдельная строка журнала',
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Ошибки приложения в журнале', () => {
  it('ОДНОЙ СТРОКОЙ; С ОДНОГО АДРЕСА НЕ БОЛЬШЕ 10, ВСЕГО 60 В МИНУТУ', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const errors = new ClientErrorsController()
    const at = 1_000_000

    expect(errors.write(INPUT, 'a', at)).toBe(true)
    const line = String(warn.mock.calls[0]?.[0])
    expect(line).toContain('"ref":"7K2Q"')
    expect(line).not.toContain('\n')

    for (let i = 1; i < 10; i += 1) errors.write(INPUT, 'a', at)
    expect(errors.write(INPUT, 'a', at)).toBe(false)
    // Остальных он не заглушил.
    for (const address of ['b', 'c', 'd', 'e', 'f']) {
      for (let i = 0; i < 10; i += 1) expect(errors.write(INPUT, address, at)).toBe(true)
    }
    expect(errors.write(INPUT, 'g', at)).toBe(false)

    expect(errors.write(INPUT, 'a', at + 60_000)).toBe(true)
    expect(warn).toHaveBeenCalledWith('Отброшено за минуту: 2')
  })
})
