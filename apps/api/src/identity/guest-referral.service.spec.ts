import { describe, expect, it } from 'vitest'

import { shortGuestName } from './guest-referral.service'

describe('shortGuestName — имя пригласившего для чужих глаз (круг 3, В1)', () => {
  it('первое слово целиком, остальные — буквой', () => {
    expect(shortGuestName('Somchai Kittisak')).toBe('Somchai K.')
    expect(shortGuestName('  Анна   Мария Петрова ')).toBe('Анна М. П.')
    expect(shortGuestName('สมชาย')).toBe('สมชาย')
  })

  it('не представился — null', () => {
    expect(shortGuestName(null)).toBeNull()
    expect(shortGuestName('   ')).toBeNull()
  })
})
