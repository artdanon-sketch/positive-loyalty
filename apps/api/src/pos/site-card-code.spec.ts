import { describe, expect, it } from 'vitest'

import { maskName, pickSiteTenant } from './site-card-code'

const KEY = [
  { tenantId: 't-thai', brandName: 'ThaiNuki' },
  { tenantId: 't-kefir', brandName: 'Kefir' },
]

describe('pickSiteTenant', () => {
  it('кухня заказа выбирает заведение ключа', () => {
    expect(pickSiteTenant(KEY, 'kefir')?.tenantId).toBe('t-kefir')
    expect(pickSiteTenant(KEY, 'thainuki')?.tenantId).toBe('t-thai')
  })
  it('без подсказки или с чужой — первое заведение ключа', () => {
    expect(pickSiteTenant(KEY, undefined)?.tenantId).toBe('t-thai')
    expect(pickSiteTenant(KEY, 'izba')?.tenantId).toBe('t-thai')
    expect(pickSiteTenant(KEY, 'k')?.tenantId).toBe('t-thai')
  })
  it('ключ без заведений — никого', () => {
    expect(pickSiteTenant([], 'kefir')).toBeNull()
  })
})

describe('maskName', () => {
  it('имя не целиком', () => {
    expect(maskName('Анна Котова')).toBe('Ан•• К.')
    expect(maskName('John')).toBe('Jo••')
    expect(maskName('Ю')).toBe('Ю••')
  })
  it('пустое имя — null', () => {
    expect(maskName('  ')).toBeNull()
    expect(maskName(null)).toBeNull()
  })
})
