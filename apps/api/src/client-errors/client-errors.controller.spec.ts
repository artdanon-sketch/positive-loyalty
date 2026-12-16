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
  it('ОДНОЙ СТРОКОЙ, ПО НОМЕРУ НАХОДИТСЯ; НЕ БОЛЬШЕ 60 В МИНУТУ', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const errors = new ClientErrorsController()

    expect(errors.write(INPUT, 1_000_000)).toBe(true)
    const line = String(warn.mock.calls[0]?.[0])
    expect(line).toContain('"ref":"7K2Q"')
    expect(line).not.toContain('\n')

    for (let i = 1; i < 60; i += 1) errors.write(INPUT, 1_000_000)
    expect(errors.write(INPUT, 1_000_000)).toBe(false)
    expect(errors.write(INPUT, 1_060_000)).toBe(true)
  })
})
