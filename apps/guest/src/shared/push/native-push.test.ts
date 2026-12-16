import { describe, expect, it } from 'vitest'

import { pushPlugin, pushTarget } from './native-push'

describe('Уведомление в APK', () => {
  it('ведёт только на путь внутри приложения', () => {
    const tap = (url: unknown): unknown => ({ notification: { data: { url } } })
    expect(pushTarget(tap('/orders'))).toBe('/orders')
    expect(pushTarget(tap('https://evil.example'))).toBeNull()
    expect(pushTarget(tap('//evil.example'))).toBeNull()
    expect(pushTarget(tap(undefined))).toBeNull()
    expect(pushTarget(null)).toBeNull()
  })

  it('сборка без Firebase модуль не трогает: register() уронил бы приложение', () => {
    expect(pushPlugin()).toBeNull()
  })
})
