import type { GuestCatalogItem } from '@positive/contracts'
import { describe, expect, it } from 'vitest'

import { nearestGift, venueGifts } from './nearest-gift'

const item = (
  id: string,
  tenantId: string,
  price: number,
  affordable: boolean,
): GuestCatalogItem => ({
  id,
  tenantId,
  venue: 'Kata',
  name: id,
  description: '',
  pointsPrice: price,
  imageUrl: null,
  affordable,
})

describe('Ближайший подарок под картой (вид A+C)', () => {
  it('хватает — самый дорогой из доступных; не хватает ни на что — самый дешёвый', () => {
    const items = [
      item('кофе', 'a', 12_000, true),
      item('сырники', 'a', 29_000, true),
      item('пельмени', 'a', 50_000, false),
      item('чужое', 'b', 1_000, true),
    ]
    expect(nearestGift(venueGifts(items, 'a'))?.id).toBe('сырники')
    expect(nearestGift(venueGifts(items.slice(2), 'a'))?.id).toBe('пельмени')
  })

  it('у заведения нет наград — null', () => {
    expect(nearestGift(venueGifts([item('чужое', 'b', 1_000, true)], 'a'))).toBeNull()
  })
})
