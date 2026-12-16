import type { ListedVenue } from '@positive/contracts'
import { describe, expect, it } from 'vitest'

import { byDistance, distanceText, filterVenues, mapUrl, offerTitle } from './venue-filter'

const venue = (patch: Partial<ListedVenue>): ListedVenue => ({
  tenantId: '11111111-1111-4111-8111-111111111111',
  brandName: 'Kefir',
  brand: { color: null, logo: null, cover: null },
  vertical: 'RESTAURANT',
  category: null,
  address: 'Rawai, Phuket',
  point: null,
  mode: 'CASHBACK',
  earnRate: 5,
  welcome: null,
  orderUrl: null,
  rating: null,
  points: null,
  offer: null,
  ...patch,
})
const all = { query: '', kind: null, offers: false }
const text = (meters: number): string => distanceText(meters, 'ru').replace(/\s/gu, ' ')

describe('«Заведения»: поиск, категории, рядом', () => {
  const kefir = venue({ category: 'RUSSIAN', point: { lat: 7.9533, lng: 98.2909 } })
  const spa = venue({
    brandName: 'Sabai Spa',
    address: 'Kata',
    vertical: 'SPA',
    offer: { title: { ru: 'Утро' }, until: null },
  })
  const izba = venue({ brandName: 'Izba', point: { lat: 7.9928, lng: 98.2936 } })

  it('поиск по названию и адресу, без регистра', () => {
    expect(filterVenues([kefir, spa], { ...all, query: 'rawai' })).toEqual([kefir])
    expect(filterVenues([kefir, spa], { ...all, query: 'SABAI' })).toEqual([spa])
  })

  it('категория — из бэк-офиса, не заполнена — вид заведения; акция — только действующая', () => {
    expect(filterVenues([kefir, spa, izba], { ...all, kind: 'RUSSIAN' })).toEqual([kefir])
    expect(filterVenues([kefir, spa, izba], { ...all, kind: 'RESTAURANT' })).toEqual([izba])
    expect(filterVenues([kefir, spa, izba], { ...all, offers: true })).toEqual([spa])
  })

  it('БЛИЖНИЕ СВЕРХУ, БЕЗ ТОЧКИ — В КОНЦЕ', () => {
    expect(byDistance([spa, kefir, izba], { lat: 7.9924, lng: 98.2933 })).toEqual([
      izba,
      kefir,
      spa,
    ])
  })

  it('расстояние — метрами до километра, дальше километрами', () => {
    expect([12, 349, 960, 980, 1_240, 9_940, 12_400].map(text)).toEqual([
      '50 м',
      '350 м',
      '950 м',
      '1 км',
      '1,2 км',
      '9,9 км',
      '12 км',
    ])
  })

  it('«На карте» — по названию и адресу; адреса нет — по точке', () => {
    expect(mapUrl(venue({}))).toBe(
      'https://www.google.com/maps/search/?api=1&query=Kefir%20Rawai%2C%20Phuket',
    )
    expect(mapUrl({ ...izba, address: null })).toContain('query=7.9928%2C98.2936')
  })

  it('акция на языке гостя, перевода нет — на любом', () => {
    expect(offerTitle({ ru: 'Утро', en: 'Morning' }, 'th')).toBe('Morning')
    expect(offerTitle({ ru: 'Утро' }, 'en')).toBe('Утро')
  })
})
