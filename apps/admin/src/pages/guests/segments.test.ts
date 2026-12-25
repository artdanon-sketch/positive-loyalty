import { describe, expect, it } from 'vitest'

import { activeSegment, countFilters } from './segments'

describe('Срезы списка гостей', () => {
  it('срез узнаётся по фильтрам, порядок списка его не сбивает', () => {
    expect(activeSegment({})).toBe('all')
    expect(activeSegment({ sort: 'spent' })).toBe('all')
    expect(activeSegment({ sleeping: 30, sort: 'spent' })).toBe('sleeping')
  })

  it('добавили свой фильтр — это уже не срез, и кнопка «Фильтры» его считает', () => {
    expect(activeSegment({ sleeping: 30, mode: 'TOURIST' })).toBeNull()
    expect(countFilters({ sleeping: 30, mode: 'TOURIST', sort: 'spent' })).toBe(2)
  })
})
