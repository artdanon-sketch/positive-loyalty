import { describe, expect, it } from 'vitest'
import type { WalletVoucher } from '@positive/contracts'

import { plainVouchers, timeLeft, venueSpecial } from './special-offers'

const KEFIR = 'kefir'
const THAI = 'thai'
const t = (key: string): string =>
  ({ 'offer.days': 'д', 'offer.hours': 'ч', 'offer.minutes': 'мин' })[key] ?? key

const voucher = (
  grantId: string,
  tenantId: string,
  endsInSec: number | null,
  partner = false,
): WalletVoucher => ({
  grantId,
  offerId: grantId,
  tenantId,
  venue: tenantId,
  title: 'Скидка ฿150',
  code: 'CODE',
  expiresAt: '2026-12-18T16:59:59.000Z',
  expiresInDays: 1,
  howTo: [],
  partner,
  special: endsInSec === null ? null : { startsInSec: 0, endsInSec, terms: '' },
})

describe('Спецпредложения гостя', () => {
  it('НА СТРАНИЦЕ ЗАВЕДЕНИЯ — ОДНО, БЛИЖАЙШЕЕ К КОНЦУ; чужое без перехода не показываем', () => {
    const list = [
      voucher('gift', KEFIR, null),
      voucher('later', KEFIR, 9000),
      voucher('sooner', KEFIR, 5000),
      voucher('other', THAI, 100),
    ]
    expect(venueSpecial(list, KEFIR)?.grantId).toBe('sooner')
    expect(venueSpecial(list, 'izba')).toBeNull()
    // Показанное карточкой не дублируем; прочие спецпредложения уходят в «Подарки».
    const shown = venueSpecial(list, KEFIR)?.grantId
    expect(plainVouchers(list, shown).map((item) => item.grantId)).toEqual([
      'gift',
      'later',
      'other',
    ])
  })

  it('СНАЧАЛА ТО, ЧЕМ МОЖНО ВОСПОЛЬЗОВАТЬСЯ СЕЙЧАС, при равном сроке — здешнее', () => {
    const tomorrow = voucher('tomorrow', KEFIR, 100)
    const waiting = { ...tomorrow, special: { startsInSec: 60, endsInSec: 100, terms: '' } }
    const list = [waiting, voucher('there', THAI, 9000, true), voucher('here', KEFIR, 9000)]
    expect(venueSpecial(list, KEFIR)?.grantId).toBe('here')
  })

  it('ВТОРОЕ спецпредложение того же заведения не пропадает — уходит в «Подарки»', () => {
    const list = [voucher('sooner', KEFIR, 5000), voucher('later', KEFIR, 9000)]
    const shown = venueSpecial(list, KEFIR)?.grantId
    expect(shown).toBe('sooner')
    expect(plainVouchers(list, shown).map((item) => item.grantId)).toEqual(['later'])
  })

  it('купил здесь — скидка у соседа: видно и здесь, и там', () => {
    const list = [voucher('cross', THAI, 100, true)]
    expect(venueSpecial(list, KEFIR)?.grantId).toBe('cross')
    expect(venueSpecial(list, THAI)?.grantId).toBe('cross')
  })

  it('прежний сервер поля не присылает — всё обычные подарки', () => {
    const { special: _special, ...old } = voucher('old', KEFIR, null)
    expect(plainVouchers([old])).toHaveLength(1)
    expect(venueSpecial([old], KEFIR)).toBeNull()
  })

  it('время словами', () => {
    expect(timeLeft(28 * 3600, t)).toBe('1 д 4 ч')
    expect(timeLeft(48 * 3600 + 59, t)).toBe('2 д')
    expect(timeLeft(3 * 3600 + 20 * 60, t)).toBe('3 ч 20 мин')
    expect(timeLeft(40, t)).toBe('1 мин')
  })
})
