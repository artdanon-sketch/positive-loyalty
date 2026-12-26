import type { VisitItem } from '@positive/contracts'
import { describe, expect, it } from 'vitest'

import { leaderOf, tallyOf } from './visit-card'

const THAI = '11111111-1111-4111-8111-111111111111'
const OIL = '22222222-2222-4222-8222-222222222222'

const item = (serviceId: string, minutes: number): VisitItem => ({
  serviceId,
  optionKey: String(minutes),
  name: { ru: '', en: serviceId === THAI ? 'Thai' : 'Oil', th: '' },
  minutes,
  label: null,
  price: minutes * 500,
})

const marks = (...list: Array<readonly [string, number]>) =>
  list.map(([service, minutes], index) => ({
    item: item(service, minutes),
    createdAt: new Date(index * 1000),
  }))

const times = (count: number, service: string, minutes: number) =>
  Array.from({ length: count }, () => [service, minutes] as const)

describe('что дарит карточка', () => {
  it('тот массаж, которого было больше: 5 тайских и 4 масляных — тайский', () => {
    const list = marks(...times(5, THAI, 60), ...times(4, OIL, 60))
    expect(leaderOf(list, 'OPTION')).toMatchObject({ serviceId: THAI, minutes: 60 })
  })

  it('поровну — тот, что был позже', () => {
    expect(leaderOf(marks([THAI, 60], [OIL, 60]), 'OPTION')?.serviceId).toBe(OIL)
    expect(leaderOf(marks([OIL, 60], [THAI, 60]), 'OPTION')?.serviceId).toBe(THAI)
  })

  it('пара «вид + длительность»: 60 и 90 минут — разные', () => {
    const list = marks(...times(3, THAI, 60), ...times(2, THAI, 90), ...times(4, OIL, 60))
    expect(leaderOf(list, 'OPTION')?.serviceId).toBe(OIL)
  })

  it('только вид: длительности складываются, дарим более частую из них', () => {
    const list = marks(...times(3, THAI, 60), ...times(2, THAI, 90), ...times(4, OIL, 60))
    expect(leaderOf(list, 'SERVICE')).toMatchObject({ serviceId: THAI, minutes: 60 })
  })

  it('отметок нет — и подарка нет', () => {
    expect(leaderOf([], 'OPTION')).toBeNull()
    expect(leaderOf([], 'SERVICE')).toBeNull()
  })

  it('счёт — от частого к редкому', () => {
    const list = marks([OIL, 90], ...times(2, THAI, 60))
    expect(tallyOf(list).map(({ count }) => count)).toEqual([2, 1])
  })
})
