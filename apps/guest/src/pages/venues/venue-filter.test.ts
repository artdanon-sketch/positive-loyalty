import type { DirectoryVenue } from '@positive/contracts'
import { describe, expect, it } from 'vitest'

import { filterVenues, mapUrl } from './venue-filter'

const venue = (patch: Partial<DirectoryVenue>): DirectoryVenue => ({
  tenantId: '11111111-1111-4111-8111-111111111111',
  brandName: 'Kefir',
  address: 'Rawai, Phuket',
  mode: 'CASHBACK',
  earnRate: 5,
  welcome: null,
  joined: false,
  ...patch,
})

describe('«Заведения»: поиск и категории', () => {
  const kefir = venue({ vertical: 'RESTAURANT' })
  const spa = venue({ brandName: 'Sabai Spa', address: 'Kata', vertical: 'SPA' })
  const old = venue({ brandName: 'Без вида', address: null })

  it('поиск по названию и адресу, без регистра', () => {
    expect(filterVenues([kefir, spa], 'rawai', null)).toEqual([kefir])
    expect(filterVenues([kefir, spa], 'SABAI', null)).toEqual([spa])
  })

  it('категория — вид заведения; старый API без вида — «другое»', () => {
    expect(filterVenues([kefir, spa, old], '', 'SPA')).toEqual([spa])
    expect(filterVenues([kefir, spa, old], '', 'OTHER')).toEqual([old])
  })

  it('«На карте» — поиск Google Maps по названию и адресу', () => {
    expect(mapUrl(kefir)).toBe(
      'https://www.google.com/maps/search/?api=1&query=Kefir%20Rawai%2C%20Phuket',
    )
  })
})
