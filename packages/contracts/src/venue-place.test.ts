import { describe, expect, it } from 'vitest'

import { metersBetween, parseMapPoint, VenuePlace } from './venue-place.js'

const IZBA = { lat: 7.992842, lng: 98.2935969 }

describe('Точка на карте', () => {
  it('ИЗ ССЫЛКИ БЕРЁМ МЕСТО, А НЕ СЕРЕДИНУ ЭКРАНА', () => {
    expect(
      parseMapPoint(
        'https://www.google.com/maps/place/IZBA/@7.9999,98.2999,17z/data=!8m2!3d7.992842!4d98.2935969!16s',
      ),
    ).toEqual(IZBA)
    expect(parseMapPoint('https://www.google.com/maps/@7.992842,98.2935969,17z')).toEqual(IZBA)
    expect(parseMapPoint('https://maps.google.com/?q=7.992842,98.2935969')).toEqual(IZBA)
    expect(parseMapPoint('https://www.google.com/maps?q=7.992842%2C98.2935969')).toEqual(IZBA)
    expect(parseMapPoint(' 7.992842, 98.2935969 ')).toEqual(IZBA)
  })

  it('нет координат или они невозможны — null', () => {
    expect(parseMapPoint('https://maps.app.goo.gl/RykukQRMPN2Gj9dz8')).toBeNull()
    expect(parseMapPoint('71/77 Hua Khuan Nuea Rd')).toBeNull()
    expect(parseMapPoint('98.2935969, 197.992842')).toBeNull()
    expect(parseMapPoint('')).toBeNull()
  })

  it('от Избы до ThaiNuki по прямой — около четырёх с половиной километров', () => {
    const far = metersBetween(IZBA, { lat: 7.9533233, lng: 98.2908099 })
    expect(far).toBeGreaterThan(4_350)
    expect(far).toBeLessThan(4_450)
    expect(metersBetween(IZBA, IZBA)).toBe(0)
  })

  it('категория из будущего — как будто её нет', () => {
    expect(VenuePlace.parse({ category: 'SPACE_FOOD', point: null }).category).toBeNull()
  })
})
