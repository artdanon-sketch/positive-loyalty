import { describe, expect, it } from 'vitest'
import type { InvitePreviewDetail } from '@positive/contracts'

import { formatBahtShort, formatPercent } from '../../shared/format/baht'
import { dictionaries } from '../../shared/i18n/dictionaries'

import { gateText } from './gate-text'

const text = (over: Partial<InvitePreviewDetail>) =>
  gateText(
    {
      tenantId: '7b2f6c1e-3a54-4d0f-9a57-2f1f6f0f7a11',
      brandName: 'Kefir',
      inviterName: null,
      welcome: null,
      ...over,
    },
    (key) => dictionaries.ru[key],
    {
      bahtShort: (minor) => formatBahtShort(minor, 'ru'),
      percent: (value) => formatPercent(value, 'ru'),
    },
  )

describe('Первый экран: что обещаем', () => {
  it('ПОДАРОК ИЗ НАСТРОЕК ЗАВЕДЕНИЯ — КРУПНО И С УСЛОВИЕМ', () => {
    const gift = text({ welcome: { amount: 5_000, trigger: 'ON_FIRST_PURCHASE' }, earnRate: 5 })

    expect(gift.lead).toBe('Kefir дарит вам')
    expect(gift.big).toContain('50')
    expect(gift.sub).toContain('за первую покупку')
    expect(gift.sub).toContain('5%')
    expect(gift.gift).toBe(true)
  })

  it('позвал друг — его имя, подарок тот же', () => {
    const gift = text({
      inviterName: 'Данил К.',
      welcome: { amount: 5_000, trigger: 'ON_JOIN' },
    })

    expect(gift.lead).toBe('Данил К. зовёт вас в Kefir')
    expect(gift.sub).toContain('при первом визите')
  })

  it('ПОДАРОК ВЫКЛЮЧЕН — БЕЗ СУММЫ: ПРОЦЕНТ, А НЕТ И ЕГО — БЕЗ ЦИФР', () => {
    const cashback = text({ mode: 'CASHBACK', earnRate: 5 })
    expect(cashback).toMatchObject({ lead: 'Kefir', gift: false })
    expect(cashback.big).toBe('5%')
    expect(text({ mode: 'DISCOUNT', earnRate: 5 }).sub).toContain('скидка')
    expect(text({ mode: 'CASHBACK', earnRate: 0 }).big).toBeNull()
    // Сервер старше страницы: ставки в ответе нет — не выдумываем.
    expect(text({}).big).toBeNull()
  })
})
