import { afterEach, describe, expect, it, vi } from 'vitest'

import { isNativeApp } from '../config/platform'

import { inviteLink } from './invite-link'
import { inviteFromLink } from './pending-invite'

vi.mock('../config/platform', () => ({ isNativeApp: vi.fn(() => false) }))

const VENUE = '7b2f6c1e-3a54-4d0f-9a57-2f1f6f0f7a11'
const CODE = '7KQ2MX4P'

afterEach(() => {
  vi.mocked(isNativeApp).mockReturnValue(false)
})

describe('Ссылка-приглашение', () => {
  it('В ПРИЛОЖЕНИИ ВЕДЁТ НА ПУБЛИЧНЫЙ АДРЕС КАРТЫ, А НЕ НА localhost ТЕЛЕФОНА', () => {
    vi.mocked(isNativeApp).mockReturnValue(true)

    const link = inviteLink(VENUE, CODE)

    expect(link).not.toContain('localhost')
    expect(link).toBe(`https://positive-guest.pages.dev/?venue=${VENUE}&ref=${CODE}`)
  })

  it('в вебе — адрес самой страницы', () => {
    expect(inviteLink(VENUE, CODE)).toBe(`${window.location.origin}/?venue=${VENUE}&ref=${CODE}`)
  })

  it('свою публичную ссылку сканер и ручной ввод понимают', () => {
    vi.mocked(isNativeApp).mockReturnValue(true)

    expect(inviteFromLink(inviteLink(VENUE, CODE))).toEqual({
      kind: 'referral',
      tenantId: VENUE,
      code: CODE,
    })
  })
})
