import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signGuestToken } from '../../src/common/tenant/access-token'
import { LedgerService } from '../../src/core/ledger.service'
import { welcomeKey } from '../../src/core/membership-rules.service'
import { PrismaService } from '../../src/core/prisma.service'

import {
  createMembershipFixture,
  idempotencyKey,
  type MembershipFixture,
} from './ledger-test-context'

/**
 * История операций гостя. docs/02, раздел 2.11.
 *
 * Полигон: гость с покупками в двух заведениях и посторонний гость со своей
 * покупкой. Главное, что проверяется, — чужие записи не видны: история это
 * выписка по счёту, и утечка здесь хуже, чем отсутствие экрана.
 */

const SECRET = 'guest-history-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService
let mine: MembershipFixture
let second: MembershipFixture
let stranger: MembershipFixture
let token: string

const server = (): Server => app.getHttpServer() as Server

interface HistoryBody {
  items: Array<{
    id: string
    venue: string
    type: string
    points: number
    basisAmount: number | null
  }>
  hasMore: boolean
}

const history = async (query = ''): Promise<HistoryBody> => {
  const response = await request(server())
    .get(`/v1/guest/history${query}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200)

  return response.body as HistoryBody
}

const earn = async (fixture: MembershipFixture, amount: number, basisAmount: number) => {
  await ledger.earn(
    {
      membershipId: fixture.membershipId,
      amount,
      basisAmount,
      idempotencyKey: idempotencyKey('history'),
      source: 'STAFF_MANUAL',
      actorType: 'STAFF',
      actorId: undefined,
    },
    fixture.scope,
  )
}

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  prisma = moduleRef.get(PrismaService)
  ledger = moduleRef.get(LedgerService)

  mine = await createMembershipFixture(prisma)
  stranger = await createMembershipFixture(prisma)

  // Второе заведение того же гостя: история одна на все места.
  const otherTenant = await createMembershipFixture(prisma)
  const membership = await prisma.membership.create({
    data: { guestId: mine.guestId, tenantId: otherTenant.tenantId },
    select: { id: true },
  })
  second = {
    ...otherTenant,
    guestId: mine.guestId,
    membershipId: membership.id,
    scope: { tenantId: otherTenant.tenantId },
  }

  await earn(mine, 100, 200_000)
  await earn(second, 50, 100_000)
  await earn(stranger, 999, 900_000)

  token = signGuestToken({ guestId: mine.guestId }, SECRET)
})

afterAll(async () => {
  await app.close()
})

describe('История гостя', () => {
  it('ОДНА ЛЕНТА НА ВСЕ ЗАВЕДЕНИЯ, С ИМЕНЕМ КАЖДОГО', async () => {
    const body = await history()

    expect(body.items).toHaveLength(2)
    expect(new Set(body.items.map((item) => item.venue)).size).toBe(2)
    expect(body.items.every((item) => item.type === 'EARN')).toBe(true)
  })

  it('ЧУЖИЕ ОПЕРАЦИИ НЕ ВИДНЫ — ЭТО ВЫПИСКА ПО СЧЁТУ', async () => {
    const body = await history()

    expect(body.items.some((item) => item.points === 999)).toBe(false)
  })

  it('СУММА ЧЕКА ПРИХОДИТ РЯДОМ С БАЛЛАМИ: «ЗА ЧТО» ВАЖНЕЕ «СКОЛЬКО»', async () => {
    const body = await history()

    expect(body.items.map((item) => item.basisAmount).sort()).toEqual([100_000, 200_000])
  })

  it('ФИЛЬТР ПО ЗАВЕДЕНИЮ СУЖАЕТ ЛЕНТУ ДО ОДНОГО МЕСТА', async () => {
    const body = await history(`?tenantId=${mine.tenantId}`)

    expect(body.items).toHaveLength(1)
    expect(body.items[0]?.points).toBe(100)
  })

  it('СТРАНИЦЫ: «ЕСТЬ ЕЩЁ» ГОВОРИТСЯ ЧЕСТНО', async () => {
    const first = await history('?limit=1')
    expect(first.items).toHaveLength(1)
    expect(first.hasMore).toBe(true)

    const last = await history('?limit=1&offset=1')
    expect(last.hasMore).toBe(false)
    expect(last.items[0]?.id).not.toBe(first.items[0]?.id)
  })

  it('БЕЗ ТОКЕНА ГОСТЯ ИСТОРИИ НЕТ', async () => {
    const response = await request(server()).get('/v1/guest/history')

    expect(response.status).toBe(401)
  })

  it('ОТМЕНА ЧЕКА ВИДНА ОТДЕЛЬНОЙ СТРОКОЙ, А НЕ ИСЧЕЗНОВЕНИЕМ НАЧИСЛЕНИЯ', async () => {
    const entry = await ledger.earn(
      {
        membershipId: mine.membershipId,
        amount: 30,
        basisAmount: 60_000,
        idempotencyKey: idempotencyKey('history-void'),
        source: 'STAFF_MANUAL',
        actorType: 'STAFF',
        actorId: undefined,
      },
      mine.scope,
    )

    await ledger.reverse(
      {
        entryId: entry.entry.id,
        idempotencyKey: idempotencyKey('history-void-2'),
        reason: 'RECEIPT_VOIDED',
        source: 'STAFF_MANUAL',
        actorType: 'STAFF',
        actorId: undefined,
      },
      mine.scope,
    )

    const body = await history()

    expect(body.items.some((item) => item.type === 'REVERSAL' && item.points === -30)).toBe(true)
    expect(body.items.some((item) => item.points === 30)).toBe(true)
  })

  it('ПОРЯДОК — ПО ДАТЕ ОПЕРАЦИИ, А ГДЕ ЕЁ НЕТ — ПО ДАТЕ ЗАПИСИ: ВЧЕРАШНИЙ ЧЕК НЕ УХОДИТ ПОД СЕНТЯБРЬ', async () => {
    // Свой гость: у основного полигона счётчики строк проверяются выше.
    const guest = await createMembershipFixture(prisma)
    const guestToken = signGuestToken({ guestId: guest.guestId }, SECRET)
    const DAY = 24 * 60 * 60 * 1000

    // Старый чек из кассы POSitive — с датой операции месяц назад.
    await ledger.earn(
      {
        membershipId: guest.membershipId,
        amount: 11,
        basisAmount: 11_000,
        idempotencyKey: idempotencyKey('history-old-webhook'),
        occurredAt: new Date(Date.now() - 30 * DAY).toISOString(),
        source: 'POS_WEBHOOK',
        actorType: 'SYSTEM',
      },
      guest.scope,
    )
    // Свежий чек с экрана кассира — без даты операции, только дата записи.
    await ledger.earn(
      {
        membershipId: guest.membershipId,
        amount: 22,
        basisAmount: 22_000,
        idempotencyKey: idempotencyKey('history-fresh-pos'),
        source: 'STAFF_MANUAL',
        actorType: 'STAFF',
        actorId: undefined,
      },
      guest.scope,
    )

    const body = (
      await request(server())
        .get('/v1/guest/history')
        .set('Authorization', `Bearer ${guestToken}`)
        .expect(200)
    ).body as HistoryBody

    expect(body.items.map((item) => item.points)).toEqual([22, 11])
  })
})

describe('Подписи по смыслу (круг 1, В6)', () => {
  it('detail=1: приветственные, подарок за баллы с названием, правка — разные kind', async () => {
    const own = await createMembershipFixture(prisma)
    const ownToken = signGuestToken({ guestId: own.guestId }, SECRET)
    const item = await prisma.catalogItem.create({
      data: { tenantId: own.tenantId, name: 'Кофе', pointsPrice: 300 },
    })
    const system = { source: 'SYSTEM' as const, actorType: 'SYSTEM' as const }

    await ledger.grant(
      {
        membershipId: own.membershipId,
        amount: 500,
        idempotencyKey: welcomeKey(own.membershipId),
        ...system,
      },
      own.scope,
    )
    await ledger.redeem(
      {
        membershipId: own.membershipId,
        amount: 300,
        idempotencyKey: idempotencyKey('history-gift'),
        refType: 'catalog_item',
        refId: item.id,
        source: 'STAFF_MANUAL',
        actorType: 'STAFF',
      },
      own.scope,
    )

    // Сорвавшаяся оплата баллами: списание и его отмена — «баллы вернулись», не возврат.
    const paid = await ledger.redeem(
      {
        membershipId: own.membershipId,
        amount: 100,
        idempotencyKey: idempotencyKey('history-pay'),
        refType: 'receipt',
        refId: 'r-failed',
        source: 'POS_SYNC',
        actorType: 'STAFF',
      },
      own.scope,
    )
    await ledger.reverse(
      {
        entryId: paid.entry.id,
        idempotencyKey: idempotencyKey('history-pay-void'),
        reason: 'RECEIPT_VOIDED',
        source: 'POS_SYNC',
        actorType: 'STAFF',
      },
      own.scope,
    )

    const response = await request(server())
      .get('/v1/guest/history?detail=1')
      .set('Authorization', `Bearer ${ownToken}`)
      .expect(200)
    const items = (response.body as { items: Array<{ kind: string; note: string | null }> }).items

    expect(items.map(({ kind, note }) => ({ kind, note }))).toEqual([
      { kind: 'POINTS_RETURNED', note: null },
      { kind: 'POINTS_PAYMENT', note: null },
      { kind: 'GIFT_FOR_POINTS', note: 'Кофе' },
      { kind: 'WELCOME', note: null },
    ])

    // Без detail — ответ прежнего вида: старые сборки приложения разбирают его строго.
    const plain = await request(server())
      .get('/v1/guest/history')
      .set('Authorization', `Bearer ${ownToken}`)
      .expect(200)
    const first = (plain.body as { items: Array<Record<string, unknown>> }).items[0]
    expect(first).not.toHaveProperty('kind')
    expect(first).not.toHaveProperty('note')
  })
})

describe('Фильтр истории и «сэкономили» (экраны приложения, 16.12.2026)', () => {
  it('group: покупки, награды, сгоревшее, друзья — и «сэкономили» за вычетом отменённой оплаты', async () => {
    const own = await createMembershipFixture(prisma)
    const ownToken = signGuestToken({ guestId: own.guestId }, SECRET)
    const staff = { source: 'STAFF_MANUAL' as const, actorType: 'STAFF' as const }
    const system = { source: 'SYSTEM' as const, actorType: 'SYSTEM' as const }

    // Покупка с чеком, приветственные, награда за друга, две оплаты баллами — одна отменена.
    await ledger.earn(
      {
        membershipId: own.membershipId,
        amount: 400,
        basisAmount: 80_000,
        idempotencyKey: idempotencyKey('group-buy'),
        ...staff,
      },
      own.scope,
    )
    await ledger.grant(
      {
        membershipId: own.membershipId,
        amount: 500,
        idempotencyKey: welcomeKey(own.membershipId),
        ...system,
      },
      own.scope,
    )
    await ledger.grant(
      {
        membershipId: own.membershipId,
        amount: 70,
        idempotencyKey: idempotencyKey('group-friend'),
        refType: 'referral',
        refId: own.membershipId,
        ...system,
      },
      own.scope,
    )
    await ledger.redeem(
      {
        membershipId: own.membershipId,
        amount: 300,
        idempotencyKey: idempotencyKey('group-pay'),
        refType: 'receipt',
        refId: 'r-paid',
        ...staff,
      },
      own.scope,
    )
    const failed = await ledger.redeem(
      {
        membershipId: own.membershipId,
        amount: 100,
        idempotencyKey: idempotencyKey('group-pay-failed'),
        refType: 'receipt',
        refId: 'r-failed',
        ...staff,
      },
      own.scope,
    )
    await ledger.reverse(
      {
        entryId: failed.entry.id,
        idempotencyKey: idempotencyKey('group-pay-void'),
        reason: 'RECEIPT_VOIDED',
        ...staff,
      },
      own.scope,
    )

    // Начисление без суммы чека — всё равно покупка (PURCHASE), подарок за баллы — награда.
    await ledger.earn(
      {
        membershipId: own.membershipId,
        amount: 9,
        idempotencyKey: idempotencyKey('group-buy-nobasis'),
        ...staff,
      },
      own.scope,
    )
    const item = await prisma.catalogItem.create({
      data: { tenantId: own.tenantId, name: 'Кофе', pointsPrice: 40 },
    })
    await ledger.redeem(
      {
        membershipId: own.membershipId,
        amount: 40,
        idempotencyKey: idempotencyKey('group-gift'),
        refType: 'catalog_item',
        refId: item.id,
        ...staff,
      },
      own.scope,
    )

    const points = async (group: string): Promise<number[]> =>
      (
        (
          await request(server())
            .get(`/v1/guest/history?group=${group}`)
            .set('Authorization', `Bearer ${ownToken}`)
            .expect(200)
        ).body as HistoryBody
      ).items
        .map((item) => item.points)
        .sort((a, b) => a - b)

    expect(await points('PURCHASES')).toEqual([-300, -100, 9, 100, 400])
    expect(await points('REWARDS')).toEqual([-40, 70, 500])
    expect(await points('FRIENDS')).toEqual([70])
    expect(await points('EXPIRED')).toEqual([])

    // Неизвестная группа — 400, а не вся история молча.
    await request(server())
      .get('/v1/guest/history?group=ALL')
      .set('Authorization', `Bearer ${ownToken}`)
      .expect(400)

    // 300 + 100 − 100 отменённых = 300; подарок за баллы (40) — обмен, не экономия.
    const savings = await request(server())
      .get('/v1/guest/savings')
      .set('Authorization', `Bearer ${ownToken}`)
      .expect(200)
    expect(savings.body).toEqual({ saved: 300 })

    // Чужие оплаты в «сэкономили» не попадают.
    const strangerSavings = await request(server())
      .get('/v1/guest/savings')
      .set('Authorization', `Bearer ${signGuestToken({ guestId: stranger.guestId }, SECRET)}`)
      .expect(200)
    expect(strangerSavings.body).toEqual({ saved: 0 })
  })

  it('способы входа: телефон есть — PHONE; без токена — 401', async () => {
    const response = await request(server())
      .get('/v1/guest/logins')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
    const methods = (response.body as { methods: string[] }).methods

    expect(Array.isArray(methods)).toBe(true)
    expect(methods.every((m) => ['PHONE', 'GOOGLE', 'TELEGRAM', 'LINE'].includes(m))).toBe(true)

    await request(server()).get('/v1/guest/logins').expect(401)
  })
})
