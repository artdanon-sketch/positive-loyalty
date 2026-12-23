import { describe, expect, it } from 'vitest'
import { decodeTelegramStart } from '@positive/contracts'

import { telegramChatLink, telegramLink } from '../../shared/invite/invite-link'
import { inviteFromLink, type PendingInvite } from '../../shared/invite/pending-invite'

import { androidOpenUrl } from './open-ways'

const VENUE = '7b2f6c1e-3a54-4d0f-9a57-2f1f6f0f7a11'
const FRIEND: PendingInvite = { kind: 'referral', tenantId: VENUE, code: '7KQ2MX4P' }
const TABLE: PendingInvite = { kind: 'channel', tenantId: VENUE, code: 'TBR2K7QX' }
const APK = 'https://github.com/x/y/releases/download/android-guest/positive-guest-9.apk'

describe('Приглашение не теряется ни в одном способе', () => {
  it('TELEGRAM: ССЫЛКА НЕСЁТ ЗАВЕДЕНИЕ И КОД — ДРУГА И ТАБЛИЧКИ', () => {
    for (const invite of [FRIEND, TABLE]) {
      const url = new URL(telegramLink('positive_bot', invite))

      expect(url.origin + url.pathname).toBe('https://t.me/positive_bot')
      expect(decodeTelegramStart(url.searchParams.get('startapp'))).toEqual(invite)
    }
  })

  it('ЧАТ БОТА (?start=): ТОТ ЖЕ ПАРАМЕТР — БОТ ВЕРНЁТ ЕГО В КНОПКЕ КАРТЫ, СКАНЕР ЕГО ПОНИМАЕТ', () => {
    for (const invite of [FRIEND, TABLE]) {
      const link = telegramChatLink('positive_bot', invite)
      const url = new URL(link)

      expect(url.searchParams.has('startapp')).toBe(false)
      expect(decodeTelegramStart(url.searchParams.get('start'))).toEqual(invite)
      expect(inviteFromLink(link)).toEqual(invite)
    }
  })

  it('ПРИЛОЖЕНИЕ: ТЕ ЖЕ ПАРАМЕТРЫ, А НЕТ ЕГО — СКАЧИВАЕТСЯ APK', () => {
    for (const invite of [FRIEND, TABLE]) {
      const url = androidOpenUrl(APK, invite)
      const [link = '', extras = ''] = url.split('#Intent;')

      expect(inviteFromLink(link.replace('intent://open', 'https://localhost/'))).toEqual(invite)
      expect(extras).toContain('scheme=positive-loyalty;package=app.positive.loyalty.guest;')
      expect(extras).toContain(`S.browser_fallback_url=${encodeURIComponent(APK)};end`)
    }
  })
})
