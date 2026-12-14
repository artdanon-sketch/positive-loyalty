import { describe, expect, it } from 'vitest'

import { JoinVenueInput } from './channel.js'
import { DirectorySettings } from './directory-config.js'
import { parseProgramConfig } from './tenant.js'
import { GuestVenueDirectory } from './venue-directory.js'

describe('Список заведений: контракт', () => {
  it('ПОКАЗ ВЫКЛЮЧЕН ПО УМОЛЧАНИЮ — БЕЗ СОГЛАСИЯ ЗАВЕДЕНИЯ В СПИСКЕ НЕТ', () => {
    expect(parseProgramConfig({}).directory).toEqual({ listed: false })
    expect(parseProgramConfig({ directory: { listed: true } }).directory.listed).toBe(true)
  })

  it('владелец присылает ровно listed: без поля и с лишним — отказ', () => {
    expect(DirectorySettings.safeParse({ listed: true }).success).toBe(true)
    expect(DirectorySettings.safeParse({}).success).toBe(false)
    expect(DirectorySettings.safeParse({ listed: true, tenantId: 'x' }).success).toBe(false)
  })

  it('ВСТУПЛЕНИЕ БЕЗ КОДА — ИЗ СПИСКА; СТАРЫЕ СБОРКИ С КОДОМ РАБОТАЮТ', () => {
    expect(JoinVenueInput.parse({})).toEqual({})
    expect(JoinVenueInput.parse({ channel: 'tbr2k7qx' })).toEqual({ channel: 'TBR2K7QX' })
    expect(JoinVenueInput.safeParse({ tenantId: 'x' }).success).toBe(false)
  })

  it('в ответе списка нет ничего сверх карточки', () => {
    const venue = {
      tenantId: '3f2c0000-0000-4000-8000-000000000001',
      brandName: 'Kefir',
      address: null,
      mode: 'CASHBACK',
      earnRate: 5,
      welcome: null,
      joined: false,
    }
    expect(GuestVenueDirectory.safeParse({ items: [venue] }).success).toBe(true)
    expect(GuestVenueDirectory.safeParse({ items: [{ ...venue, guests: 1200 }] }).success).toBe(
      false,
    )
  })
})
