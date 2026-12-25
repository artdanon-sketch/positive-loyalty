import { describe, expect, it } from 'vitest'

import { digestMoment, isReferralShare } from '../core/points-notice'

import { composePoints, nightEnd } from './points-notice'
import type { NoticeEntry } from './points-notice'
import { balanceLine, giftText, pointsWords } from './points-notice.texts'

const TZ = 'Asia/Bangkok'
let serial = 0

const entry = (fields: Partial<NoticeEntry>): NoticeEntry => {
  serial += 1
  const id = `e${String(serial)}`
  return {
    noticeId: `n-${id}`,
    id,
    type: 'EARN',
    amount: 3_500,
    refType: 'receipt',
    refId: 'r1',
    idempotencyKey: `pos:${id}`,
    reversalOfId: null,
    reversed: null,
    ...fields,
  }
}

const reversalOf = (row: NoticeEntry, fields: Partial<NoticeEntry> = {}): NoticeEntry =>
  entry({
    type: 'REVERSAL',
    amount: -row.amount,
    refType: row.refType,
    refId: row.refId,
    reversalOfId: row.id,
    reversed: { type: row.type, refType: row.refType, idempotencyKey: row.idempotencyKey },
    ...fields,
  })

const texts = (rows: readonly NoticeEntry[]): string[] =>
  composePoints(rows, 'ru').messages.map((message) => message.text)

describe('Сообщения о баллах', () => {
  it('ОДИН ЧЕК — ОДНО СООБЩЕНИЕ: НАЧИСЛЕНО, СПИСАНО И ПРИВЕТСТВЕННЫЕ', () => {
    const rows = [
      entry({
        type: 'GRANT',
        amount: 10_000,
        refType: null,
        refId: null,
        idempotencyKey: 'welcome:m1',
      }),
      entry({ type: 'REDEEM', amount: -5_000 }),
      entry({}),
    ]
    const { messages } = composePoints(rows, 'ru')

    expect(messages).toHaveLength(1)
    expect(messages[0]?.noticeIds).toHaveLength(3)
    expect(messages[0]?.text).toBe(
      'Спасибо за покупку!\nНачислено: 35 баллов\nСписано: 50 баллов\nПриветственный подарок: 100 баллов',
    )
  })

  it('два чека — два сообщения; чек команды — такой же чек', () => {
    expect(texts([entry({}), entry({ refId: 'r2', refType: 'team_receipt' })])).toHaveLength(2)
  })

  it('СОРВАВШАЯСЯ ОПЛАТА: ОПЕРАЦИЯ И ЕЁ ОТМЕНА ВМЕСТЕ — МОЛЧИМ', () => {
    const redeem = entry({ type: 'REDEEM', amount: -5_000 })
    const composed = composePoints([redeem, reversalOf(redeem)], 'ru')

    expect(composed.messages).toEqual([])
    expect(composed.skipped).toHaveLength(2)
  })

  it('ВОЗВРАТ ЧЕКА — ОТДЕЛЬНОЕ СООБЩЕНИЕ, ВМЕСТЕ С ПРИВЕТСТВЕННЫМИ', () => {
    const welcome = entry({
      type: 'GRANT',
      amount: 10_000,
      refType: null,
      refId: null,
      idempotencyKey: 'welcome:m1',
    })
    const rows = [
      reversalOf(entry({})),
      reversalOf(entry({ type: 'REDEEM', amount: -5_000 })),
      reversalOf(welcome, { idempotencyKey: `void-gift:${welcome.id}` }),
    ]

    expect(texts(rows)).toEqual([
      'Возврат по чеку.\nВернули на карту: 50 баллов\nСняли начисленное за покупку: 135 баллов',
    ])
  })

  it('частичный возврат — правка с чеком, а не ручная', () => {
    expect(texts([entry({ type: 'ADJUST', amount: -1_000 })])).toEqual([
      'Возврат по чеку.\nСняли начисленное за покупку: 10 баллов',
    ])
  })

  it('ручные правки — каждая своим сообщением', () => {
    const manual = { type: 'ADJUST', refType: null, refId: null } as const

    expect(
      texts([entry({ ...manual, amount: 10_000 }), entry({ ...manual, amount: -100 })]),
    ).toEqual(['Вам начислили 100 баллов.', 'С вашей карты списали 1 балл.'])
  })

  it('БОНУС ЗА ДРУГА — СРАЗУ, ПРОЦЕНТЫ С ЕГО ПОКУПОК — ОДНОЙ СВОДКОЙ ЗА ВЫЧЕТОМ ОТМЕН', () => {
    const share = { type: 'GRANT', refType: 'referral', refId: 'r9' } as const
    const rows = [
      entry({ ...share, amount: 10_000, idempotencyKey: 'referral:m2' }),
      entry({ ...share, amount: 300, idempotencyKey: 'referral-share:m2:r9:1' }),
      entry({ ...share, amount: 250, idempotencyKey: 'referral-share:m3:r8:1' }),
      entry({ ...share, type: 'ADJUST', amount: -50, idempotencyKey: 'referral-share-part:x' }),
    ]

    expect(texts(rows)).toEqual([
      'Ваш друг пришёл по приглашению — вам начислили 100 баллов. Спасибо, что рассказываете о нас!',
      'Покупки ваших друзей принесли вам 5 баллов за сутки.',
    ])
    expect(rows.map(isReferralShare)).toEqual([false, true, true, true])
    // После простоя сервера сводка может прийти и ночью — тогда без звука.
    expect(composePoints(rows, 'ru').messages.map((message) => message.awaited)).toEqual([
      false,
      false,
    ])
  })

  it('сводка в ноль или минус — молчим', () => {
    const composed = composePoints(
      [
        entry({
          type: 'REVERSAL',
          amount: -300,
          refType: 'referral',
          idempotencyKey: 'referral-share-void:x',
        }),
      ],
      'ru',
    )
    expect(composed.messages).toEqual([])
    expect(composed.skipped).toHaveLength(1)
  })

  it('отмена бонуса за друга, обмен на подарок и его отмена', () => {
    const friend = entry({
      type: 'GRANT',
      amount: 10_000,
      refType: 'referral',
      refId: 'm2',
      idempotencyKey: 'referral:m2',
    })
    const swap = entry({ type: 'REDEEM', amount: -30_000, refType: 'catalog_item', refId: 'c1' })

    expect(texts([reversalOf(friend, { idempotencyKey: 'void-gift:x' })])).toEqual([
      'Покупку вашего друга отменили, поэтому бонус за приглашение снят: 100 баллов.',
    ])
    expect(texts([swap])).toEqual(['Вы обменяли 300 баллов на подарок. Приятного!'])
    expect(texts([reversalOf(swap)])).toEqual([
      'Обмен на подарок отменён, баллы вернулись: 300 баллов.',
    ])
  })

  it('три языка и дробные баллы', () => {
    expect(pointsWords(18_130, 'ru')).toBe('181,3 балла')
    expect(pointsWords(100, 'en')).toBe('1 point')
    expect(pointsWords(-123_400, 'th')).toBe('1,234 แต้ม')
    expect(composePoints([entry({})], 'en').messages[0]?.text).toBe(
      'Thank you for your purchase!\nEarned: 35 points',
    )
  })

  it('баланс: сеть называет заведения, одно заведение — нет, минус не показываем', () => {
    expect(balanceLine(120_000, ['Kefir', 'ThaiNuki', 'Izba'], 'ru')).toBe(
      'На карте BonusOK теперь 1 200 баллов.\nДействуют в Kefir, ThaiNuki и Izba.'.replace(
        '1 200',
        '1\u00a0200',
      ),
    )
    expect(balanceLine(-500, [], 'ru')).toBe('На карте BonusOK теперь 0 баллов.')
  })

  it('подарок: что, до какого числа и кому показать код', () => {
    const gift = { title: 'Десерт', until: '9 января', birthday: false, tillRedeems: true }

    expect(giftText(gift, 'ru')).toBe(
      'Вам подарок: «Десерт».\nДействует до 9 января.\nОткройте «Подарки» в BonusOK и покажите код на кассе.',
    )
    expect(giftText({ ...gift, birthday: true, tillRedeems: false }, 'ru')).toContain(
      'С днём рождения! Ваш подарок: «Десерт».',
    )
    expect(giftText({ ...gift, tillRedeems: false }, 'ru')).toContain('администратору')
  })
})

describe('Когда', () => {
  it('сводка — ближайшие одиннадцать утра заведения', () => {
    expect(digestMoment(new Date('2026-12-26T02:00:00Z'), TZ).toISOString()).toBe(
      '2026-12-26T04:00:00.000Z',
    )
    expect(digestMoment(new Date('2026-12-26T04:00:00Z'), TZ).toISOString()).toBe(
      '2026-12-27T04:00:00.000Z',
    )
  })

  it('ночь — с 22:00 до 9:00, кончается в девять утра', () => {
    expect(nightEnd(new Date('2026-12-25T18:01:00Z'), TZ)?.toISOString()).toBe(
      '2026-12-26T02:00:00.000Z',
    )
    expect(nightEnd(new Date('2026-12-26T15:00:00Z'), TZ)?.toISOString()).toBe(
      '2026-12-27T02:00:00.000Z',
    )
    expect(nightEnd(new Date('2026-12-26T02:00:00Z'), TZ)).toBeNull()
  })
})
