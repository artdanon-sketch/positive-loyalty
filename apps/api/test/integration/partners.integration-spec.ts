import type { Server } from 'node:http'
import { randomInt, randomUUID } from 'node:crypto'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import type {
  AdminPartnerList,
  GuestPartner,
  PartnerSaleResult,
  PosPartnerSummary,
  PutPartnerResult,
} from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { PartnerService } from '../../src/core/partner.service'
import { PrismaService } from '../../src/core/prisma.service'

import { createMembershipFixture, createTenant } from './ledger-test-context'
import type { MembershipFixture } from './ledger-test-context'

/**
 * Партнёры-блогеры: контракт POSitive ↔ Loyalty v1. docs/02, раздел 3.11.
 *
 * Анна — блогер с промокодом ANNA…, 10 % с денег её гостей, выдержка 7 дней.
 *
 *   PUT             идемпотентен по промокоду; приглашение — один раз; 409 за чужой телефон;
 *   продажа         статусы credited/self/other_partner/expired/inactive/unknown_code;
 *   один чек        commit и продажа по одному чеку — одно начисление в любом порядке;
 *   возврат         накопленно и соразмерно; повтор ничего не снимает;
 *   выдержка        «к выплате» только после неё; «Выплачено» не больше, чем к выплате;
 *   приглашение     одноразовое; «Я партнёр» видит только сам блогер;
 *   сосед           чужое заведение не видит и не начисляет.
 */

const SECRET = 'partners-secret-not-used-anywhere-else'
const DAY_MS = 24 * 60 * 60 * 1000

let app: INestApplication
let prisma: PrismaService
let partners: PartnerService

const server = (): Server => app.getHttpServer() as Server

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  process.env['GUEST_APP_URL'] = 'https://card.example'

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  prisma = moduleRef.get(PrismaService)
  partners = moduleRef.get(PartnerService)
})

afterAll(async () => {
  await app.close()
})

interface Venue {
  tenantId: string
  link: string
  owner: string
  manager: string
  cashier: string
}

const venue = async (): Promise<Venue> => {
  const tenantId = await createTenant(prisma)
  await prisma.tenant.update({
    where: { id: tenantId },
    data: { settings: { cashierRules: { requireReceiptNumber: false } } },
  })
  const sign = (role: string): string => signAccessToken({ tenantId, actorId: null, role }, SECRET)
  return {
    tenantId,
    link: sign('POS_LINK'),
    owner: sign('OWNER'),
    manager: sign('MANAGER'),
    cashier: sign('CASHIER'),
  }
}

const promo = (): string => `ANNA${String(randomInt(100_000, 999_999))}`
const phone = (): string => `+66${String(randomInt(100_000_000, 999_999_999))}`

const putPartner = (at: Venue, code: string, body: object) =>
  request(server())
    .put(`/v1/pos/partners/${code}`)
    .set('Authorization', `Bearer ${at.link}`)
    .send(body)

const anna = async (
  at: Venue,
  extra: object = {},
): Promise<{ code: string; partnerId: string; res: PutPartnerResult }> => {
  const code = promo()
  const res = await putPartner(at, code, { name: 'Анна', ...extra }).expect(200)
  const body = res.body as PutPartnerResult
  return { code, partnerId: body.partnerId, res: body }
}

const sale = async (at: Venue, body: object, status = 200): Promise<PartnerSaleResult> =>
  (
    await request(server())
      .post('/v1/pos/partners/sales')
      .set('Authorization', `Bearer ${at.link}`)
      .set('Idempotency-Key', `partner-sale-${randomUUID()}`)
      .send({ receiptId: randomUUID(), paidAt: new Date().toISOString(), ...body })
      .expect(status)
  ).body as PartnerSaleResult

const summary = async (at: Venue, code: string): Promise<PosPartnerSummary> =>
  (
    await request(server())
      .get(`/v1/pos/partners/${code}`)
      .set('Authorization', `Bearer ${at.link}`)
      .expect(200)
  ).body as PosPartnerSummary

/** Гость, вступивший по ссылке блогера. */
const joinedVia = async (at: Venue, partnerId: string): Promise<MembershipFixture> => {
  const guest = await createMembershipFixture(prisma, { tenantId: at.tenantId })
  const partner = await prisma.partner.findUniqueOrThrow({
    where: { id: partnerId },
    select: { channelId: true },
  })
  await prisma.membership.update({
    where: { id: guest.membershipId },
    data: { channelId: partner.channelId },
  })
  return guest
}

/** Настоящий чек через кассу: предрасчёт и проведение. */
const sell = async (at: Venue, buyer: MembershipFixture, amount: number, receiptId: string) => {
  const preview = await request(server())
    .post('/v1/pos/transactions/preview')
    .set('Authorization', `Bearer ${at.cashier}`)
    .send({ membershipId: buyer.membershipId, amount })
    .expect(200)

  return request(server())
    .post('/v1/pos/transactions/commit')
    .set('Authorization', `Bearer ${at.cashier}`)
    .send({ previewId: (preview.body as { previewId: string }).previewId, receiptId })
    .expect(200)
}

describe('PUT /v1/pos/partners/:promoCode', () => {
  it('заводит блогера с источником и одноразовым приглашением; повтор — тот же блогер без нового', async () => {
    const at = await venue()
    const code = promo()

    const first = (
      await putPartner(at, code.toLowerCase(), {
        name: 'Анна',
        reward: { pct: 12.5, firstOrderFixed: 5_000, months: 3, cap: null, payout: 'money' },
      }).expect(200)
    ).body as PutPartnerResult

    expect(first.joinUrl).toBe(
      `https://card.example/?venue=${at.tenantId}&src=${first.channelCode}`,
    )
    expect(first.claimUrl).toMatch(
      new RegExp(`^https://card\\.example/\\?venue=${at.tenantId}&partner=[A-Z2-9]{24}$`),
    )

    const row = await prisma.partner.findUniqueOrThrow({ where: { id: first.partnerId } })
    expect(row).toMatchObject({ promoCode: code, pctBp: 1250, firstOrderFixed: 5_000, months: 3 })
    expect(row.claimTokenHash).not.toBeNull()

    const again = (await putPartner(at, code, { name: 'Анна Ш.', isActive: true }).expect(200))
      .body as PutPartnerResult

    expect(again.partnerId).toBe(first.partnerId)
    expect(again.channelCode).toBe(first.channelCode)
    expect(again.claimUrl).toBeUndefined()
    expect(await prisma.partner.count({ where: { tenantId: at.tenantId } })).toBe(1)
    // Повтор без ставки — значения по умолчанию из контракта.
    expect(
      await prisma.partner.findUniqueOrThrow({ where: { id: first.partnerId } }),
    ).toMatchObject({ name: 'Анна Ш.', pctBp: 1000, months: 3, holdDays: 7 })
  })

  it('телефон участника — привязка сразу, приглашения нет; номер в базе не хранится', async () => {
    const at = await venue()
    const blogger = await createMembershipFixture(prisma, { tenantId: at.tenantId })

    const { partnerId, res } = await anna(at, { phone: blogger.guestPhone })

    expect(res.claimUrl).toBeUndefined()
    const row = await prisma.partner.findUniqueOrThrow({ where: { id: partnerId } })
    expect(row.membershipId).toBe(blogger.membershipId)
    expect(JSON.stringify(row)).not.toContain(blogger.guestPhone.slice(1))
  })

  it('телефон уже у блогера с другим промокодом — 409 phone_taken_by_partner', async () => {
    const at = await venue()
    const number = phone()

    await anna(at, { phone: number })
    const res = await putPartner(at, promo(), { name: 'Другая', phone: number }).expect(409)

    expect((res.body as { error: { code: string } }).error.code).toBe('phone_taken_by_partner')
  })

  it('процент с двумя знаками и лишнее поле — 400; кассиру нельзя', async () => {
    const at = await venue()

    await putPartner(at, promo(), { name: 'А', reward: { pct: 12.55 } }).expect(400)
    await putPartner(at, promo(), { name: 'А', tenantId: randomUUID() }).expect(400)
    await request(server())
      .put(`/v1/pos/partners/${promo()}`)
      .set('Authorization', `Bearer ${at.cashier}`)
      .send({ name: 'А' })
      .expect(403)
  })
})

describe('POST /v1/pos/partners/sales', () => {
  it('новый гость по телефону — credited; фикс только за первый заказ; повтор чека — тот же ответ', async () => {
    const at = await venue()
    const { code } = await anna(at, { reward: { pct: 10, firstOrderFixed: 5_000 } })
    const guestPhone = phone()
    const receiptId = randomUUID()

    const first = await sale(at, {
      promoCode: code,
      phone: guestPhone,
      paidMoney: 125_000,
      receiptId,
    })
    expect(first).toEqual({ status: 'credited', accrued: 12_500 + 5_000 })

    const replay = await sale(at, {
      promoCode: code,
      phone: guestPhone,
      paidMoney: 125_000,
      receiptId,
    })
    expect(replay).toEqual(first)

    const second = await sale(at, { promoCode: code, phone: guestPhone, paidMoney: 40_000 })
    expect(second).toEqual({ status: 'credited', accrued: 4_000 })

    const totals = await summary(at, code)
    expect(totals).toMatchObject({
      guests: 1,
      orders: 2,
      revenue: 165_000,
      accrued: 21_500,
      paid: 0,
      due: 0,
      holding: 21_500,
    })
  })

  it('без телефона и участия — анонимная продажа: в счёт блогера, но не в число гостей', async () => {
    const at = await venue()
    const { code } = await anna(at)

    expect(await sale(at, { promoCode: code, paidMoney: 10_000 })).toEqual({
      status: 'credited',
      accrued: 1_000,
    })
    expect(await summary(at, code)).toMatchObject({ guests: 0, orders: 1, accrued: 1_000 })
  })

  it('свой телефон и своё участие блогеру не засчитываются', async () => {
    const at = await venue()
    const blogger = await createMembershipFixture(prisma, { tenantId: at.tenantId })
    const { code } = await anna(at, { phone: blogger.guestPhone })

    expect(
      await sale(at, { promoCode: code, phone: blogger.guestPhone, paidMoney: 50_000 }),
    ).toEqual({ status: 'self', accrued: 0 })
    expect(
      await sale(at, { promoCode: code, membershipId: blogger.membershipId, paidMoney: 50_000 }),
    ).toEqual({ status: 'self', accrued: 0 })
  })

  it('кто привёл первым — навсегда: гость другого блогера и гость друга — other_partner', async () => {
    const at = await venue()
    const first = await anna(at)
    const second = await anna(at)
    const guestPhone = phone()

    await sale(at, { promoCode: first.code, phone: guestPhone, paidMoney: 10_000 })
    expect(
      await sale(at, { promoCode: second.code, phone: guestPhone, paidMoney: 10_000 }),
    ).toEqual({
      status: 'other_partner',
      accrued: 0,
    })

    // Гость по ссылке первого блогера ввёл код второго.
    const viaLink = await joinedVia(at, first.partnerId)
    expect(
      await sale(at, {
        promoCode: second.code,
        membershipId: viaLink.membershipId,
        paidMoney: 10_000,
      }),
    ).toMatchObject({ status: 'other_partner' })

    // Гость, которого привёл друг («Приведи друга»), блогеру не достаётся.
    const friend = await createMembershipFixture(prisma, { tenantId: at.tenantId })
    const invited = await createMembershipFixture(prisma, { tenantId: at.tenantId })
    await prisma.membership.update({
      where: { id: invited.membershipId },
      data: { referredById: friend.membershipId, source: 'REFERRAL' },
    })
    expect(
      await sale(at, {
        promoCode: first.code,
        membershipId: invited.membershipId,
        paidMoney: 10_000,
      }),
    ).toMatchObject({ status: 'other_partner' })
  })

  it('срок months вышел — expired; выключенный блогер новых не берёт, привязанных считает', async () => {
    const at = await venue()
    const { code, partnerId } = await anna(at, { reward: { pct: 10, months: 1 } })
    const oldGuest = phone()

    await sale(at, { promoCode: code, phone: oldGuest, paidMoney: 10_000 })
    const later = new Date(Date.now() + 40 * DAY_MS).toISOString()
    expect(
      await sale(at, { promoCode: code, phone: oldGuest, paidMoney: 10_000, paidAt: later }),
    ).toEqual({ status: 'expired', accrued: 0 })

    const keptGuest = phone()
    await sale(at, { promoCode: code, phone: keptGuest, paidMoney: 10_000 })

    await putPartner(at, code, {
      name: 'Анна',
      reward: { pct: 10, months: 1 },
      isActive: false,
    }).expect(200)
    expect(
      (
        await prisma.partner.findUniqueOrThrow({
          where: { id: partnerId },
          select: { channel: { select: { isActive: true } } },
        })
      ).channel.isActive,
    ).toBe(false)

    expect(await sale(at, { promoCode: code, phone: phone(), paidMoney: 10_000 })).toEqual({
      status: 'inactive',
      accrued: 0,
    })
    expect(await sale(at, { promoCode: code, phone: keptGuest, paidMoney: 10_000 })).toEqual({
      status: 'credited',
      accrued: 1_000,
    })
  })

  it('неизвестный промокод — unknown_code; потолок за гостя', async () => {
    const at = await venue()
    expect(await sale(at, { promoCode: promo(), paidMoney: 10_000 })).toEqual({
      status: 'unknown_code',
      accrued: 0,
    })

    const { code } = await anna(at, { reward: { pct: 10, cap: 1_500 } })
    const guestPhone = phone()
    expect(await sale(at, { promoCode: code, phone: guestPhone, paidMoney: 10_000 })).toMatchObject(
      {
        accrued: 1_000,
      },
    )
    expect(await sale(at, { promoCode: code, phone: guestPhone, paidMoney: 10_000 })).toMatchObject(
      {
        accrued: 500,
      },
    )
    expect(await sale(at, { promoCode: code, phone: guestPhone, paidMoney: 10_000 })).toMatchObject(
      {
        status: 'credited',
        accrued: 0,
      },
    )
  })
})

describe('Один чек — одно начисление: commit и продажа', () => {
  it('сначала касса (раздельный счёт), потом продажа — остаётся начисление с суммы продажи', async () => {
    const at = await venue()
    const { code, partnerId } = await anna(at)
    const buyer = await joinedVia(at, partnerId)
    const receipt = randomUUID()

    await sell(at, buyer, 30_000, `${receipt}:g1`)
    expect((await summary(at, code)).accrued).toBe(3_000)

    // Второй гость того же чека — тот же чек, второго начисления нет.
    await partners.fromCommit(at.tenantId, {
      membershipId: buyer.membershipId,
      receiptId: `${receipt}:g2`,
      paidMoney: 20_000,
    })
    expect((await summary(at, code)).accrued).toBe(3_000)

    expect(
      await sale(at, {
        promoCode: code,
        membershipId: buyer.membershipId,
        paidMoney: 50_000,
        receiptId: receipt,
      }),
    ).toEqual({ status: 'credited', accrued: 5_000 })

    expect(await summary(at, code)).toMatchObject({ orders: 1, revenue: 50_000, accrued: 5_000 })
  })

  it('сначала продажа, потом касса — касса ничего не добавляет', async () => {
    const at = await venue()
    const { code, partnerId } = await anna(at)
    const buyer = await joinedVia(at, partnerId)
    const receipt = randomUUID()

    await sale(at, {
      promoCode: code,
      membershipId: buyer.membershipId,
      paidMoney: 50_000,
      receiptId: receipt,
    })
    await sell(at, buyer, 50_000, receipt)
    await partners.fromCommit(at.tenantId, {
      membershipId: buyer.membershipId,
      receiptId: `${receipt}:1`,
      paidMoney: 50_000,
    })

    expect(await summary(at, code)).toMatchObject({ orders: 1, accrued: 5_000 })
  })

  it('гость источника купил без промокода — начисление из кассы; отмена чека его снимает, повтор после отмены — снова', async () => {
    const at = await venue()
    const { code, partnerId } = await anna(at)
    const buyer = await joinedVia(at, partnerId)
    const receipt = randomUUID()

    const commit = await sell(at, buyer, 80_000, receipt)
    expect(await summary(at, code)).toMatchObject({ guests: 1, accrued: 8_000 })

    await request(server())
      .post(`/v1/pos/transactions/${(commit.body as { transactionId: string }).transactionId}/void`)
      .set('Authorization', `Bearer ${at.owner}`)
      .send({ reason: 'RECEIPT_VOIDED', comment: 'гость передумал' })
      .expect(200)
    expect((await summary(at, code)).accrued).toBe(0)

    // Тот же commit ещё раз (повтор запроса) попытку не открывает.
    await partners.fromCommit(at.tenantId, {
      membershipId: buyer.membershipId,
      receiptId: receipt,
      paidMoney: 80_000,
    })
    expect((await summary(at, code)).accrued).toBe(0)

    await sell(at, buyer, 80_000, `${receipt}:1`)
    expect((await summary(at, code)).accrued).toBe(8_000)
  })

  it('свой чек блогера через кассу не начисляется', async () => {
    const at = await venue()
    const blogger = await createMembershipFixture(prisma, { tenantId: at.tenantId })
    const { code } = await anna(at, { phone: blogger.guestPhone })

    await sell(at, blogger, 50_000, randomUUID())
    expect((await summary(at, code)).accrued).toBe(0)
  })
})

describe('Возврат и выплата', () => {
  it('возврат накопленно: часть, потом весь; повтор той же суммы ничего не снимает', async () => {
    const at = await venue()
    const { code } = await anna(at)
    const receipt = randomUUID()

    await sale(at, { promoCode: code, phone: phone(), paidMoney: 125_000, receiptId: receipt })

    const refund = (money: number) =>
      request(server())
        .post(`/v1/pos/partners/sales/${receipt}/refund`)
        .set('Authorization', `Bearer ${at.link}`)
        .set('Idempotency-Key', `partner-refund:${receipt}:${String(money)}`)
        .send({ refundedMoney: money })
        .expect(200)

    expect((await refund(50_000)).body).toEqual({ accrued: 7_500, reversed: 5_000 })
    expect((await refund(50_000)).body).toEqual({ accrued: 7_500, reversed: 0 })
    expect((await refund(125_000)).body).toEqual({ accrued: 0, reversed: 7_500 })
    // Возвращённый целиком чек — уже не заказ.
    expect(await summary(at, code)).toMatchObject({
      orders: 0,
      accrued: 0,
      revenue: 0,
      holding: 0,
      due: 0,
    })

    await request(server())
      .post(`/v1/pos/partners/sales/${randomUUID()}/refund`)
      .set('Authorization', `Bearer ${at.link}`)
      .send({ refundedMoney: 1 })
      .expect(404)
  })

  it('«к выплате» — после выдержки; «Выплачено» не больше, повтор — та же выплата; возврат после выплаты — в минус', async () => {
    const at = await venue()
    const { code, partnerId } = await anna(at, { holdDays: 0 })
    const receipt = randomUUID()

    await sale(at, { promoCode: code, phone: phone(), paidMoney: 100_000, receiptId: receipt })
    expect(await summary(at, code)).toMatchObject({ accrued: 10_000, due: 10_000, holding: 0 })

    const pay = (amount: number, key: string, token = at.owner) =>
      request(server())
        .post(`/v1/admin/partners/${partnerId}/payouts`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({ amount, comment: 'переводом на KBank' })

    await pay(10_001, randomUUID()).expect(409)
    await pay(4_000, randomUUID(), at.manager).expect(403)
    await request(server())
      .post(`/v1/admin/partners/${partnerId}/payouts`)
      .set('Authorization', `Bearer ${at.owner}`)
      .send({ amount: 1, comment: 'x' })
      .expect(400)

    const key = randomUUID()
    const paid = await pay(10_000, key).expect(201)
    const replay = await pay(10_000, key).expect(201)
    expect(replay.body).toMatchObject({
      entryId: (paid.body as { entryId: string }).entryId,
      replayed: true,
    })

    await request(server())
      .post(`/v1/pos/partners/sales/${receipt}/refund`)
      .set('Authorization', `Bearer ${at.link}`)
      .send({ refundedMoney: 100_000 })
      .expect(200)

    expect(await summary(at, code)).toMatchObject({ accrued: 0, paid: 10_000, due: -10_000 })

    const list = (
      await request(server())
        .get('/v1/admin/partners')
        .set('Authorization', `Bearer ${at.manager}`)
        .expect(200)
    ).body as AdminPartnerList
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ promoCode: code, linked: false, pct: 10 })
    expect(
      await prisma.auditLog.count({ where: { tenantId: at.tenantId, action: 'PARTNER_PAID' } }),
    ).toBe(1)
  })

  it('блогеру баллами — «Выплачено» кладёт баллы на его карту', async () => {
    const at = await venue()
    const blogger = await createMembershipFixture(prisma, { tenantId: at.tenantId })
    const { code, partnerId } = await anna(at, {
      phone: blogger.guestPhone,
      holdDays: 0,
      reward: { pct: 10, payout: 'points' },
    })

    await sale(at, { promoCode: code, phone: phone(), paidMoney: 100_000 })
    await request(server())
      .post(`/v1/admin/partners/${partnerId}/payouts`)
      .set('Authorization', `Bearer ${at.owner}`)
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 10_000, comment: 'баллами' })
      .expect(201)

    const balance = await prisma.membership.findUniqueOrThrow({
      where: { id: blogger.membershipId },
      select: { pointsBalance: true },
    })
    expect(balance.pointsBalance).toBe(10_000)
  })
})

describe('Приглашение и «Я партнёр»', () => {
  it('блогер открывает приглашение один раз; видит свою сводку; чужой гость — 404', async () => {
    const at = await venue()
    const { code, res } = await anna(at)
    const token = new URL(res.claimUrl ?? '').searchParams.get('partner') ?? ''
    // Блогер ещё не гость заведения — гость соседнего.
    const blogger = await createMembershipFixture(prisma)
    const stranger = await createMembershipFixture(prisma, { tenantId: at.tenantId })
    const asGuest = (guestId: string) => `Bearer ${signGuestToken({ guestId }, SECRET)}`

    const claimed = await request(server())
      .post(`/v1/guest/venues/${at.tenantId}/partner/claim`)
      .set('Authorization', asGuest(blogger.guestId))
      .send({ token: token.toLowerCase() })
      .expect(200)
    expect(claimed.body).toMatchObject({ tenantId: at.tenantId, promoCode: code })

    await request(server())
      .post(`/v1/guest/venues/${at.tenantId}/partner/claim`)
      .set('Authorization', asGuest(stranger.guestId))
      .send({ token })
      .expect(404)

    await sale(at, { promoCode: code, phone: phone(), paidMoney: 20_000 })

    const mine = (
      await request(server())
        .get(`/v1/guest/venues/${at.tenantId}/partner`)
        .set('Authorization', asGuest(blogger.guestId))
        .expect(200)
    ).body as GuestPartner
    expect(mine).toMatchObject({ promoCode: code, pct: 10, totals: { accrued: 2_000, guests: 1 } })

    await request(server())
      .get(`/v1/guest/venues/${at.tenantId}/partner`)
      .set('Authorization', asGuest(stranger.guestId))
      .expect(404)
  })
})

describe('Продажа обогнала блогера: unknown_code — не ответ навсегда', () => {
  const send = async (
    at: Venue,
    code: string,
    receiptId: string,
    key: string = randomUUID(),
  ): Promise<PartnerSaleResult> =>
    (
      await request(server())
        .post('/v1/pos/partners/sales')
        .set('Authorization', `Bearer ${at.link}`)
        .set('Idempotency-Key', key)
        .send({ promoCode: code, receiptId, paidMoney: 10_000, paidAt: new Date().toISOString() })
        .expect(200)
    ).body as PartnerSaleResult

  const refund = async (at: Venue, receiptId: string, refundedMoney: number): Promise<void> => {
    await request(server())
      .post(`/v1/pos/partners/sales/${receiptId}/refund`)
      .set('Authorization', `Bearer ${at.link}`)
      .send({ refundedMoney })
      .expect(200)
  }

  it('ТОТ ЖЕ ЧЕК С ТЕМ ЖЕ КЛЮЧОМ ПОСЛЕ ПОЯВЛЕНИЯ БЛОГЕРА — ОДНО НАЧИСЛЕНИЕ', async () => {
    const at = await venue()
    const code = promo()
    const receiptId = randomUUID()
    const key = `partner-sale:${receiptId}`
    const unknown = { status: 'unknown_code', accrued: 0 }

    expect(await send(at, code, receiptId, key)).toEqual(unknown)
    expect(await send(at, code, receiptId, key)).toEqual(unknown)

    await putPartner(at, code, { name: 'Анна' }).expect(200)

    // Три одновременно: касса повторила, пока первый ответ ещё шёл.
    const results = await Promise.all([1, 2, 3].map(() => send(at, code, receiptId, key)))
    expect(results).toEqual(Array(3).fill({ status: 'credited', accrued: 1_000 }))
    expect(await summary(at, code)).toMatchObject({ orders: 1, revenue: 10_000, accrued: 1_000 })
  })

  it('возврат, пришедший до блогера, учтён — начислено только с остатка', async () => {
    const at = await venue()
    const code = promo()
    const receiptId = randomUUID()

    await send(at, code, receiptId)
    await refund(at, receiptId, 4_000)
    await putPartner(at, code, { name: 'Анна' }).expect(200)

    expect(await send(at, code, receiptId)).toEqual({ status: 'credited', accrued: 600 })
    await refund(at, receiptId, 4_000)
    expect(await summary(at, code)).toMatchObject({ orders: 1, revenue: 6_000, accrued: 600 })
  })

  it.each(['сначала касса, потом промокод', 'сначала промокод, потом касса'])(
    'гость другого блогера, %s: неизвестный код его начисление не трогает',
    async (order) => {
      const at = await venue()
      const bob = await anna(at)
      const guest = await joinedVia(at, bob.partnerId)
      const receiptId = randomUUID()
      const late = promo()

      if (order.startsWith('сначала касса')) {
        await sell(at, guest, 10_000, receiptId)
        expect((await send(at, late, receiptId)).status).toBe('unknown_code')
      } else {
        expect((await send(at, late, receiptId)).status).toBe('unknown_code')
        await sell(at, guest, 10_000, receiptId)
      }

      expect(await summary(at, bob.code)).toMatchObject({ orders: 1, accrued: 1_000 })

      // Блогер промокода появился: решает продажа, начисление одно.
      await putPartner(at, late, { name: 'Вера' }).expect(200)
      expect(await send(at, late, receiptId)).toEqual({ status: 'credited', accrued: 1_000 })
      expect(await summary(at, bob.code)).toMatchObject({ orders: 0, accrued: 0 })
      expect(await summary(at, late)).toMatchObject({ orders: 1, accrued: 1_000 })
    },
  )
})

describe('Соседнее заведение', () => {
  it('промокод соседа — unknown_code; сводки и выплаты соседа не видно', async () => {
    const kefir = await venue()
    const thai = await venue()
    const { code, partnerId } = await anna(kefir, { holdDays: 0 })

    await sale(kefir, { promoCode: code, phone: phone(), paidMoney: 10_000 })

    expect(await sale(thai, { promoCode: code, paidMoney: 10_000 })).toEqual({
      status: 'unknown_code',
      accrued: 0,
    })
    await request(server())
      .get(`/v1/pos/partners/${code}`)
      .set('Authorization', `Bearer ${thai.link}`)
      .expect(404)
    await request(server())
      .post(`/v1/admin/partners/${partnerId}/payouts`)
      .set('Authorization', `Bearer ${thai.owner}`)
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 100, comment: 'чужой' })
      .expect(404)

    const list = (
      await request(server())
        .get('/v1/admin/partners')
        .set('Authorization', `Bearer ${thai.owner}`)
        .expect(200)
    ).body as AdminPartnerList
    expect(list.items).toEqual([])
    expect((await summary(kefir, code)).accrued).toBe(1_000)
  })
})
