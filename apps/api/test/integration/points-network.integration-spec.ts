import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type {
  DisablePointsNetworkResult,
  GuestWallet,
  PointsNetworkReport,
  PointsNetworkState,
  SiteLinkConfirmed,
  SiteLinkCreated,
  SiteLinkPoll,
} from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { hashSecret } from '../../src/common/crypto/hash-secret'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { reconcileMembershipBalance } from '../../src/core/balance'
import { InsufficientBalanceError } from '../../src/core/ledger.errors'
import { LedgerService } from '../../src/core/ledger.service'
import { PrismaService } from '../../src/core/prisma.service'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'
import { newSiteKey } from '../../src/integrations/site-key'

import { createMembershipFixture } from './ledger-test-context'

/**
 * «Единая сеть» баллов: Kefir и ThaiNuki одного владельца — один баланс гостя.
 * Решения владельца 23.12.2026. Миграция 20261223200000_points_network.
 *
 * Приложение — под РОЛЬЮ ПРИЛОЖЕНИЯ (RLS включён): функции сети пересекают границу
 * заведения, и проверять их под владельцем базы значило бы не проверить ничего.
 */

const SECRET = 'points-network-secret-not-used-anywhere-else'
const DAY = 24 * 60 * 60 * 1000

let app: INestApplication
let owner: PrismaService
let ledger: LedgerService

const http = () => request(app.getHttpServer() as Server)
const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`]

interface Venue {
  tenantId: string
  ownerId: string
  owner: string
  manager: string
  till: string
}

/** Заведение человека `person`: касса POSitive, владелец, вход из POSik. */
const openVenue = async (person: string, brandName: string, earnRate = 5): Promise<Venue> => {
  const { tenantId } = await createMembershipFixture(owner)
  await owner.tenant.update({
    where: { id: tenantId },
    data: {
      brandName,
      settings: {
        baseEarnRate: earnRate,
        baseRedeemRate: 100,
        cashierRules: { requireReceiptNumber: false },
        welcomeBonus: { enabled: true, amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
      },
    },
  })
  await owner.posLink.create({
    data: { tenantId, posMerchantId: `pos-${randomUUID()}`, webhookSecret: randomUUID() },
  })
  const { id: ownerId } = await owner.staff.create({
    data: { tenantId, role: 'OWNER', displayName: 'Владелец' },
    select: { id: true },
  })
  await owner.posOwnerAccess.create({
    data: { tenantId, staffId: ownerId, posUserId: person, expiresAt: new Date(Date.now() + DAY) },
  })

  return {
    tenantId,
    ownerId,
    owner: signAccessToken(
      { tenantId, actorId: ownerId, role: 'OWNER', posOwnerId: person },
      SECRET,
    ),
    manager: signAccessToken({ tenantId, actorId: ownerId, role: 'MANAGER' }, SECRET),
    till: signAccessToken({ tenantId, actorId: null, role: 'POS_LINK' }, SECRET),
  }
}

/** Участие гостя в заведении. */
const join = async (guestId: string, venue: Venue, lastVisitAt: Date | null = null) =>
  (
    await owner.membership.create({
      data: { guestId, tenantId: venue.tenantId, lastVisitAt },
      select: { id: true },
    })
  ).id

const give = async (venue: Venue, membershipId: string, amount: number) =>
  ledger.grant(
    {
      membershipId,
      amount,
      idempotencyKey: `net-grant-${randomUUID()}`,
      source: 'SYSTEM',
      actorType: 'SYSTEM',
    },
    { tenantId: venue.tenantId },
  )

const spend = async (venue: Venue, membershipId: string, amount: number) =>
  ledger.redeem(
    {
      membershipId,
      amount,
      idempotencyKey: `net-redeem-${randomUUID()}`,
      source: 'POS_WEBHOOK',
      actorType: 'SYSTEM',
    },
    { tenantId: venue.tenantId },
  )

const newGuest = async (): Promise<string> =>
  (await owner.guest.create({ data: { locale: 'ru' }, select: { id: true } })).id

const preview = async (venue: Venue, membershipId: string) =>
  (
    await http()
      .post('/v1/pos/transactions/preview')
      .set(...bearer(venue.till))
      .send({ membershipId, amount: 10_000, redeemRequested: 0 })
      .expect(200)
  ).body as { balanceAtPreview: number; welcomeBonus: number }

const enable = (venue: Venue, tenantIds: string[]) =>
  http()
    .post('/v1/admin/points-network/enable')
    .set(...bearer(venue.owner))
    .send({ tenantIds })

const local = async (membershipId: string) =>
  (await owner.membership.findUniqueOrThrow({ where: { id: membershipId } })).pointsBalance

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  process.env['GUEST_APP_URL'] = 'https://guest.example'
  const ownerUrl = process.env['DATABASE_URL']
  const appUrl = process.env['DATABASE_URL_TEST_APP_ROLE']
  if (appUrl === undefined) {
    throw new Error('Нужна DATABASE_URL_TEST_APP_ROLE: без роли приложения тест проверяет не то')
  }

  owner = new PrismaService()
  process.env['DATABASE_URL'] = appUrl
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TelegramBotService)
      .useValue({ enabled: false })
      .compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('v1', { exclude: ['health'] })
    await app.listen(0)
    ledger = moduleRef.get(LedgerService)
  } finally {
    process.env['DATABASE_URL'] = ownerUrl
  }
}, 60_000)

afterAll(async () => {
  await app.close()
  await owner.$disconnect()
})

describe('Единая сеть баллов', () => {
  it('ВКЛЮЧИЛИ — БАЛЛЫ СКЛАДЫВАЮТСЯ: КАССА ЛЮБОГО ЗАВЕДЕНИЯ ВИДИТ СУММУ, ПЕРЕНОСОВ НЕТ', async () => {
    const person = randomUUID()
    const kefir = await openVenue(person, 'Kefir', 7)
    const thai = await openVenue(person, 'ThaiNuki', 3)
    const guestId = await newGuest()
    const k = await join(guestId, kefir)
    const t = await join(guestId, thai)
    await give(kefir, k, 30_000)
    await give(thai, t, 5_000)

    // Пока отдельно — каждая касса видит своё.
    expect((await preview(thai, t)).balanceAtPreview).toBe(5_000)

    const state = await enable(kefir, [kefir.tenantId, thai.tenantId]).expect(200)
    expect((state.body as PointsNetworkState).enabled).toBe(true)

    expect((await preview(thai, t)).balanceAtPreview).toBe(35_000)
    expect((await preview(kefir, k)).balanceAtPreview).toBe(35_000)
    // Журнал не тронут: у каждого участия — своё, кэш равен журналу.
    expect(await local(k)).toBe(30_000)
    expect(await local(t)).toBe(5_000)

    // Правила — из заведения, где включили.
    const rules = await owner.tenant.findUniqueOrThrow({ where: { id: thai.tenantId } })
    expect((rules.settings as { baseEarnRate: number }).baseEarnRate).toBe(7)
  })

  it('ТРАТИТ В THAINUKI НАКОПЛЕННОЕ В KEFIR — НЕ БОЛЬШЕ БАЛАНСА СЕТИ', async () => {
    const person = randomUUID()
    const kefir = await openVenue(person, 'Kefir')
    const thai = await openVenue(person, 'ThaiNuki')
    await enable(kefir, [kefir.tenantId, thai.tenantId]).expect(200)
    const guestId = await newGuest()
    const k = await join(guestId, kefir)
    const t = await join(guestId, thai)
    await give(kefir, k, 10_000)

    await spend(thai, t, 8_000)
    expect(await local(t)).toBe(-8_000)
    expect(await local(k)).toBe(10_000)

    await expect(spend(thai, t, 2_001)).rejects.toBeInstanceOf(InsufficientBalanceError)
    await expect(spend(kefir, k, 2_001)).rejects.toBeInstanceOf(InsufficientBalanceError)

    for (const [venue, id] of [
      [kefir, k],
      [thai, t],
    ] as const) {
      const report = await owner.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${venue.tenantId}, true)`
        return reconcileMembershipBalance(tx, { membershipId: id, tenantId: venue.tenantId })
      })
      expect(report.consistent).toBe(true)
    }
  })

  it('ДВЕ КАССЫ ТРАТЯТ ОДНОВРЕМЕННО — МИНУСА В СЕТИ НЕ БЫВАЕТ', async () => {
    const person = randomUUID()
    const kefir = await openVenue(person, 'Kefir')
    const thai = await openVenue(person, 'ThaiNuki')
    await enable(kefir, [kefir.tenantId, thai.tenantId]).expect(200)
    const guestId = await newGuest()
    const k = await join(guestId, kefir)
    const t = await join(guestId, thai)
    await give(kefir, k, 5_000)
    await give(thai, t, 5_000)

    const results = await Promise.allSettled([spend(kefir, k, 7_000), spend(thai, t, 7_000)])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect((await local(k)) + (await local(t))).toBe(3_000)
  })

  it('ПОДАРОК НОВИЧКУ — ОДИН НА СЕТЬ', async () => {
    const person = randomUUID()
    const kefir = await openVenue(person, 'Kefir')
    const thai = await openVenue(person, 'ThaiNuki')
    await enable(kefir, [kefir.tenantId, thai.tenantId]).expect(200)

    const fresh = await newGuest()
    expect((await preview(thai, await join(fresh, thai))).welcomeBonus).toBe(5_000)

    const regular = await newGuest()
    await owner.membership.create({
      data: { guestId: regular, tenantId: kefir.tenantId, visitsTotal: 3 },
    })
    expect((await preview(thai, await join(regular, thai))).welcomeBonus).toBe(0)

    // И в приложении гостю его не обещают.
    const wallet = (
      await http()
        .get('/v1/guest/wallet?detail=2')
        .set(...bearer(signGuestToken({ guestId: regular }, SECRET)))
        .expect(200)
    ).body as { memberships: Array<{ tenantId: string; welcomePending?: unknown }> }
    expect(
      wallet.memberships.find((row) => row.tenantId === thai.tenantId)?.welcomePending,
    ).toBeNull()
  })

  it('КАРТА ГОСТЯ: В ОБОИХ ЗАВЕДЕНИЯХ СЕТИ — ОДИН БАЛАНС', async () => {
    const person = randomUUID()
    const kefir = await openVenue(person, 'Kefir')
    const thai = await openVenue(person, 'ThaiNuki')
    const other = await openVenue(randomUUID(), 'Izba')
    await enable(kefir, [kefir.tenantId, thai.tenantId]).expect(200)
    const guestId = await newGuest()
    await give(kefir, await join(guestId, kefir), 1_000)
    await give(thai, await join(guestId, thai), 200)
    await give(other, await join(guestId, other), 50)

    const wallet = (
      await http()
        .get('/v1/guest/wallet?shared=1')
        .set(...bearer(signGuestToken({ guestId }, SECRET)))
        .expect(200)
    ).body as GuestWallet
    const pointsAt = (tenantId: string) =>
      wallet.memberships.find((row) => row.tenantId === tenantId)?.points

    expect(pointsAt(kefir.tenantId)).toBe(1_200)
    expect(pointsAt(thai.tenantId)).toBe(1_200)
    expect(pointsAt(other.tenantId)).toBe(50)

    // Одна сумма, а не две: карта узнаёт общие заведения по метке, итог её не удваивает.
    const sharedAt = (tenantId: string) =>
      wallet.memberships.find((row) => row.tenantId === tenantId)?.sharedPoints
    expect(sharedAt(kefir.tenantId)).toEqual(expect.any(String))
    expect(sharedAt(thai.tenantId)).toBe(sharedAt(kefir.tenantId))
    expect(sharedAt(other.tenantId)).toBeNull()
    expect(wallet.totalPoints).toBe(1_250)
  })

  it('ЗАКАЗ С САЙТА THAINUKI, БАЛЛЫ НАКОПЛЕНЫ В KEFIR — ГОСТЬ И САЙТ ВИДЯТ СУММУ СЕТИ', async () => {
    const person = randomUUID()
    const kefir = await openVenue(person, 'Kefir')
    const thai = await openVenue(person, 'ThaiNuki')
    await enable(kefir, [kefir.tenantId, thai.tenantId]).expect(200)
    const siteKey = newSiteKey()
    await owner.siteKey.create({
      data: {
        name: `site-${randomUUID()}`,
        keyHash: hashSecret(siteKey),
        tenantIds: [kefir.tenantId, thai.tenantId],
      },
    })
    const guestId = await newGuest()
    await give(kefir, await join(guestId, kefir), 32_077)

    // Первый раз карты ThaiNuki ещё нет, второй — уже есть: ноль показывали оба пути.
    for (let round = 0; round < 2; round += 1) {
      const created = (
        await http()
          .post('/v1/integrations/site/link')
          .set(...bearer(siteKey))
          .send({ venue: 'thainuki', device: 'pc' })
          .expect(200)
      ).body as SiteLinkCreated
      const confirmed = (
        await http()
          .post('/v1/guest/site-link/confirm')
          .set(...bearer(signGuestToken({ guestId }, SECRET)))
          .send({ code: created.code })
          .expect(200)
      ).body as SiteLinkConfirmed
      expect(confirmed.venue.id).toBe(thai.tenantId)
      expect(confirmed.points).toBe(32_077)

      const poll = (
        await http()
          .post('/v1/integrations/site/link/poll')
          .set(...bearer(siteKey))
          .send({ pollToken: created.pollToken })
          .expect(200)
      ).body as SiteLinkPoll
      expect(poll.points).toBe(32_077)
    }
  })

  it('ЧУЖОЕ ЗАВЕДЕНИЕ, МЕНЕДЖЕР, ВХОД НЕ ИЗ POSIK — НЕ ВКЛЮЧАЮТ', async () => {
    const person = randomUUID()
    const kefir = await openVenue(person, 'Kefir')
    const thai = await openVenue(person, 'ThaiNuki')
    const stranger = await openVenue(randomUUID(), 'Чужое')

    const foreign = await enable(kefir, [kefir.tenantId, stranger.tenantId]).expect(403)
    expect((foreign.body as { error: { code: string } }).error.code).toBe(
      'POINTS_NETWORK_FOREIGN_VENUE',
    )
    await http()
      .post('/v1/admin/points-network/enable')
      .set(...bearer(kefir.manager))
      .send({ tenantIds: [kefir.tenantId, thai.tenantId] })
      .expect(403)
    const noTicket = signAccessToken(
      { tenantId: kefir.tenantId, actorId: kefir.ownerId, role: 'OWNER' },
      SECRET,
    )
    await http()
      .post('/v1/admin/points-network/enable')
      .set(...bearer(noTicket))
      .send({ tenantIds: [kefir.tenantId, thai.tenantId] })
      .expect(403)
    await enable(kefir, [kefir.tenantId]).expect(400)

    // Чужое заведение баланса сети не видит и в отчёт не попадает.
    await enable(kefir, [kefir.tenantId, thai.tenantId]).expect(200)
    const report = (
      await http()
        .get('/v1/admin/points-network/report?from=2026-01-01&to=2030-01-01')
        .set(...bearer(stranger.owner))
        .expect(200)
    ).body as PointsNetworkReport
    expect(report.rows).toEqual([])
    await enable(stranger, [stranger.tenantId, kefir.tenantId]).expect(403)
  })

  it('ОТЧЁТ: НАКОПИЛ В KEFIR — ПОТРАТИЛ В THAINUKI', async () => {
    const person = randomUUID()
    const kefir = await openVenue(person, 'Kefir')
    const thai = await openVenue(person, 'ThaiNuki')
    await enable(kefir, [kefir.tenantId, thai.tenantId]).expect(200)
    const guestId = await newGuest()
    const k = await join(guestId, kefir)
    const t = await join(guestId, thai)
    await give(kefir, k, 10_000)
    await spend(thai, t, 4_000)

    const report = (
      await http()
        .get('/v1/admin/points-network/report?from=2026-01-01&to=2030-01-01')
        .set(...bearer(thai.manager))
        .expect(200)
    ).body as PointsNetworkReport

    expect(
      report.rows.map(({ brandName, earned, redeemed, outstanding }) => ({
        brandName,
        earned,
        redeemed,
        outstanding,
      })),
    ).toEqual([
      { brandName: 'Kefir', earned: 10_000, redeemed: 0, outstanding: 10_000 },
      { brandName: 'ThaiNuki', earned: 0, redeemed: 4_000, outstanding: -4_000 },
    ])
  })

  it('ВЫКЛЮЧИЛИ — ВЕСЬ БАЛАНС ТАМ, ГДЕ ГОСТЬ БЫЛ ПОСЛЕДНИМ; СУММА ТА ЖЕ', async () => {
    const person = randomUUID()
    const kefir = await openVenue(person, 'Kefir')
    const thai = await openVenue(person, 'ThaiNuki')
    await enable(kefir, [kefir.tenantId, thai.tenantId]).expect(200)
    const guestId = await newGuest()
    const k = await join(guestId, kefir, new Date('2026-12-01'))
    const t = await join(guestId, thai, new Date('2026-12-20'))
    await give(kefir, k, 10_000)
    await give(thai, t, 1_000)
    await spend(thai, t, 3_000)

    const before = (
      await http()
        .get('/v1/admin/points-network')
        .set(...bearer(kefir.owner))
        .expect(200)
    ).body as PointsNetworkState
    expect(before.split).toEqual({ guests: 1, points: 10_000 })

    await http()
      .post('/v1/admin/points-network/disable')
      .set(...bearer(kefir.manager))
      .expect(403)
    const done = (
      await http()
        .post('/v1/admin/points-network/disable')
        .set(...bearer(kefir.owner))
        .expect(200)
    ).body as DisablePointsNetworkResult

    expect(done).toEqual({ venues: 2, guests: 1, points: 10_000 })
    expect(await local(k)).toBe(0)
    expect(await local(t)).toBe(8_000)
    expect((await preview(thai, t)).balanceAtPreview).toBe(8_000)
    expect((await preview(kefir, k)).balanceAtPreview).toBe(0)
    const venues = await owner.tenant.findMany({
      where: { id: { in: [kefir.tenantId, thai.tenantId] } },
      select: { pointsNetworkId: true },
    })
    expect(venues.every((venue) => venue.pointsNetworkId === null)).toBe(true)

    const entries = await owner.ledgerEntry.findMany({
      where: { guestId, refType: 'network_split' },
      orderBy: { amount: 'asc' },
      select: { tenantId: true, amount: true, balanceAfter: true },
    })
    expect(entries).toEqual([
      { tenantId: kefir.tenantId, amount: -10_000, balanceAfter: 0 },
      { tenantId: thai.tenantId, amount: 10_000, balanceAfter: 8_000 },
    ])
  })
})
