import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { AdminGuestCard, NetworkGuestCard, PutReceiptDishesInput } from '@positive/contracts'
import {
  AdminGuestCard as AdminCardSchema,
  NetworkGuestCard as NetworkCardSchema,
} from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import { NetworkGuestsService } from '../../src/admin/network-guests.service'

import {
  createMembershipFixture,
  createTenant,
  POS_ORIGIN,
  readBalance,
} from './ledger-test-context'

/**
 * Состав чека: касса прислала — владелец видит, что гость ел. Владелец 26.12.2026.
 *
 * Главное — границы: состав не трогает баллы, чужое заведение его ни записать, ни прочитать
 * не может, а одна еда не показывается дважды — заказом с сайта и чеком.
 */

const SECRET = 'receipt-dishes-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService
let network: NetworkGuestsService
let venue: Awaited<ReturnType<typeof setup>>

const server = (): Server => app.getHttpServer() as Server

const setup = async () => {
  const tenantId = await createTenant(prisma)
  await prisma.tenant.update({
    where: { id: tenantId },
    data: { settings: { baseEarnRate: 10, cashierRules: { requireReceiptNumber: false } } },
  })
  const guest = await createMembershipFixture(prisma, { tenantId })
  const staff = async (role: 'CASHIER' | 'OWNER'): Promise<string> =>
    (await prisma.staff.create({ data: { tenantId, role, displayName: role } })).id
  const actors = { POS_LINK: null, CASHIER: await staff('CASHIER'), OWNER: await staff('OWNER') }
  const token = (role: 'POS_LINK' | 'CASHIER' | 'OWNER'): string =>
    signAccessToken({ tenantId, actorId: actors[role], role }, SECRET, 3600)
  const pos = (path: string, body: object) =>
    request(server())
      .post(`/v1/pos${path}`)
      .set('Authorization', `Bearer ${token('POS_LINK')}`)
      .send(body)

  const sale = async (receiptId: string = randomUUID()): Promise<string> => {
    const preview = await pos('/transactions/preview', {
      membershipId: guest.membershipId,
      amount: 50_000,
      redeemRequested: 0,
    }).expect(200)
    const commit = await pos('/transactions/commit', {
      previewId: (preview.body as { previewId: string }).previewId,
      receiptId,
    }).expect(200)
    return (commit.body as { transactionId: string }).transactionId
  }
  const put = (
    transactionId: string,
    body: object,
    role: 'POS_LINK' | 'CASHIER' | 'OWNER' = 'POS_LINK',
  ) =>
    request(server())
      .put(`/v1/pos/transactions/${transactionId}/dishes`)
      .set('Authorization', `Bearer ${token(role)}`)
      .send(body)
  const card = async (query: string): Promise<AdminGuestCard> =>
    AdminCardSchema.parse(
      (
        await request(server())
          .get(`/v1/admin/guests/${guest.guestId}?${query}`)
          .set('Authorization', `Bearer ${token('OWNER')}`)
          .expect(200)
      ).body,
    )
  const siteOrder = (number: number, items: object[]) =>
    prisma.guestOrder.create({
      data: {
        tenantId,
        guestId: guest.guestId,
        siteKeyId: randomUUID(),
        number,
        status: 'DONE',
        total: 50_000,
        items,
        placedAt: new Date(),
        asOf: new Date(),
      },
    })

  return { tenantId, guest, pos, sale, put, card, siteOrder }
}

/** Карточка сети — глазами владельца этих заведений; вход по билету проверен в owner-network. */
const networkCard = async (
  guestId: string,
  tenants: readonly string[],
  locale = 'ru',
): Promise<NetworkGuestCard> => {
  const venues = tenants.map((tenantId) => ({ tenantId, brandName: tenantId.slice(0, 4) }))
  const service = Object.create(network, {
    venuesOf: { value: () => Promise.resolve(venues) },
  }) as NetworkGuestsService
  return NetworkCardSchema.parse(await service.card({} as never, guestId, locale))
}

const dish = (name: string, extra: object = {}): PutReceiptDishesInput['items'][number] => ({
  name,
  qty: 1,
  sum: 20_000,
  options: [],
  ...extra,
})

const food = (...items: object[]) => ({ siteOrderNo: null, items })

const purchases = (card: NetworkGuestCard) =>
  card.timeline.filter((item) => item.kind === 'PURCHASE')

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()
  prisma = moduleRef.get(PrismaService)
  network = moduleRef.get(NetworkGuestsService)
}, 60_000)

afterAll(async () => {
  await app.close()
})

beforeEach(async () => {
  venue = await setup()
})

describe('Приём состава', () => {
  it('блюда видны у чека на языке смотрящего; баллы и число визитов не изменились', async () => {
    const transactionId = await venue.sale()
    const before = await readBalance(prisma, venue.guest.membershipId)
    await venue
      .put(
        transactionId,
        food(dish('Борщ | Borsch', { qty: 2, options: ['Без лука | No onion'], dishId: 'd1' })),
      )
      .expect(200, { transactionId, saved: 1 })

    expect(await readBalance(prisma, venue.guest.membershipId)).toBe(before)
    const seen = (name: string, option: string) => [
      { name, qty: 2, options: [option], shared: false, from: null },
    ]
    const ru = await networkCard(venue.guest.guestId, [venue.tenantId])
    expect(ru.visitsTotal).toBe(1)
    expect(purchases(ru).map((item) => item.dishes)).toEqual([seen('Борщ', 'Без лука')])
    const en = await networkCard(venue.guest.guestId, [venue.tenantId], 'en')
    expect(purchases(en)[0]?.dishes).toEqual(seen('Borsch', 'No onion'))
  })

  it('повтор не задваивает, а после частичного возврата остаётся присланный остаток', async () => {
    const transactionId = await venue.sale()
    const whole = food(dish('Борщ'), dish('Морс'))
    await venue.put(transactionId, whole).expect(200)
    await venue.put(transactionId, whole).expect(200)
    await venue.put(transactionId, food(dish('Борщ'))).expect(200)

    const card = await networkCard(venue.guest.guestId, [venue.tenantId])
    expect(purchases(card).map((item) => item.dishes?.map((d) => d.name))).toEqual([['Борщ']])
    expect(await prisma.receiptDishes.count({ where: { tenantId: venue.tenantId } })).toBe(1)
  })

  it('чужая связка — 404, кассир и владелец — 403, кривое тело — 400', async () => {
    const stranger = await setup()
    const transactionId = await venue.sale()

    await stranger.put(transactionId, food(dish('Борщ'))).expect(404)
    await venue.put(transactionId, food(dish('Борщ')), 'CASHIER').expect(403)
    await venue.put(transactionId, food(dish('Борщ')), 'OWNER').expect(403)
    await venue.put(transactionId, food(dish(''))).expect(400)
    await venue.put(transactionId, { ...food(), guestId: stranger.guest.guestId }).expect(400)
    expect(await prisma.receiptDishes.count({ where: { tenantId: venue.tenantId } })).toBe(0)
  })

  it('не чек — 400: у подарка баллов блюд нет', async () => {
    const entry = await prisma.ledgerEntry.create({
      data: {
        tenantId: venue.tenantId,
        guestId: venue.guest.guestId,
        membershipId: venue.guest.membershipId,
        type: 'GRANT',
        amount: 0,
        balanceAfter: 0,
        currency: 'THB',
        idempotencyKey: randomUUID(),
        ...POS_ORIGIN,
      },
    })
    await venue.put(entry.id, food(dish('Борщ'))).expect(400)
  })

  it('карты склеили, пока состав ехал, — он у той, с которой гость ходит', async () => {
    const transactionId = await venue.sale()
    const main = await createMembershipFixture(prisma, { tenantId: venue.tenantId })
    await prisma.membership.update({
      where: { id: venue.guest.membershipId },
      data: { mergedIntoId: main.membershipId },
    })
    await venue.put(transactionId, food(dish('Борщ'))).expect(200)

    const [row] = await prisma.receiptDishes.findMany({ where: { tenantId: venue.tenantId } })
    expect(row?.guestId).toBe(main.guestId)
  })
})

describe('Лента и любимое', () => {
  it('любимое — по чекам: отменённый, общее на всех и взятое однажды не считаются', async () => {
    for (const items of [
      [dish('Борщ | Borsch', { qty: 4 }), dish('Пицца', { shared: true })],
      [dish('Борщ | Borsch'), dish('Пицца', { shared: true }), dish('Морс')],
    ]) {
      await venue.put(await venue.sale(), food(...items)).expect(200)
    }
    const cancelled = await venue.sale()
    await venue.put(cancelled, food(dish('Борщ'), dish('Морс'))).expect(200)
    await venue
      .pos(`/transactions/${cancelled}/void`, { reason: 'REFUND', comment: 'Возврат' })
      .expect(200)

    const card = await networkCard(venue.guest.guestId, [venue.tenantId])
    expect(card.favorites).toEqual([{ tenantId: venue.tenantId, name: 'Борщ', times: 2 }])
    // Отменённый чек остаётся в ленте со своими блюдами и пометкой.
    expect(purchases(card).filter((item) => item.reversed)[0]?.dishes).toHaveLength(2)
  })

  it('заказ с сайта, пробитый на кассе, — одна строка; непробитый остаётся', async () => {
    await venue.siteOrder(77, [{ name: 'Борщ', qty: 1 }])
    await venue.siteOrder(78, [{ name: 'Борщ', qty: 1 }])
    await venue
      .put(await venue.sale(), { siteOrderNo: 77, items: [dish('Борщ | Borsch')] })
      .expect(200)

    const card = await networkCard(venue.guest.guestId, [venue.tenantId])
    const lines = card.timeline.filter((item) => ['ORDER', 'PURCHASE'].includes(item.kind))
    expect(lines.map((item) => [item.kind, item.orderNumber]).sort()).toEqual([
      ['ORDER', 78],
      ['PURCHASE', 77],
    ])
    expect(card.favorites).toEqual([{ tenantId: venue.tenantId, name: 'Борщ', times: 2 }])
  })

  it('чек без состава — без поля: старая касса не выглядит пустым заказом', async () => {
    await venue.sale()
    const card = await networkCard(venue.guest.guestId, [venue.tenantId])
    expect(purchases(card)).toHaveLength(1)
    expect(purchases(card)[0]).not.toHaveProperty('dishes')
    expect(card.favorites).toEqual([])
  })

  it('карточка заведения: блюда — только по просьбе; ответ старой сборке прежний', async () => {
    await venue.siteOrder(77, [{ name: 'Борщ', qty: 1 }])
    await venue.put(await venue.sale(), { siteOrderNo: 77, items: [dish('Борщ')] }).expect(200)

    const old = await venue.card('locale=ru&detail=1&orders=1')
    expect(JSON.stringify(old.timeline)).not.toContain('Борщ')
    expect(old).not.toHaveProperty('favorites')
    expect(old.orders).toHaveLength(1)

    const fresh = await venue.card('locale=ru&detail=1&orders=1&dishes=1')
    expect(fresh.timeline.find((item) => item.kind === 'OPERATION')).toMatchObject({
      orderNumber: 77,
      dishes: [{ name: 'Борщ', qty: 1 }],
    })
    expect(fresh.orders).toEqual([])
    expect(fresh.favorites).toEqual([])
  })

  it('чужое заведение блюд гостя не видит — ни в карточке, ни прямым запросом', async () => {
    const stranger = await setup()
    await venue.put(await venue.sale(), food(dish('Борщ'))).expect(200)
    await prisma.membership.create({
      data: { guestId: venue.guest.guestId, tenantId: stranger.tenantId },
    })

    const theirs = await networkCard(venue.guest.guestId, [stranger.tenantId])
    expect(JSON.stringify(theirs)).not.toContain('Борщ')
    // Под ролью приложения и без условия в запросе: держит сама база, а не код.
    const seenBy = (tenantId: string) =>
      prisma.forTenant(tenantId, async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE positive_app`
        return tx.$queryRaw<Array<{ tenantId: string }>>`SELECT "tenantId" FROM "ReceiptDishes"`
      })
    expect(await seenBy(stranger.tenantId)).toEqual([])
    expect(await seenBy(venue.tenantId)).toEqual([{ tenantId: venue.tenantId }])
  })
})
