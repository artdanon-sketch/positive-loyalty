import type { Server } from 'node:http'
import { randomUUID } from 'node:crypto'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import type {
  AdminReferralCash,
  GuestReferralEarnings,
  ReferralPayoutResult,
} from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import type { Prisma } from '../../src/generated/prisma/client'

import { createMembershipFixture, createTenant } from './ledger-test-context'
import type { MembershipFixture } from './ledger-test-context'

/**
 * Награда за друзей деньгами и «Заработано на друзьях». docs/02, раздел 5.6.9.
 *
 * Владелец 07.12.2026: «и так и так, в зависимости кому что я выберу». Аня
 * привела Бориса и Веру. Заведение даёт 100 ฿ за первую покупку друга и 5 %
 * с каждой; Ане владелец выбрал деньги.
 *
 *   деньги          награда ложится к выплате, баллов у Ани не прибавляется;
 *   отмена чека     забирает деньги процента обратно;
 *   выплата         не больше, чем к выплате; повтор нажатия — та же выплата;
 *   сводка гостю    сумма, список друзей с сокращёнными именами;
 *   переключение    вперёд: начисленное баллами остаётся баллами;
 *   права и сосед   кассир не выплачивает, чужое заведение гостя не видит.
 */

const SECRET = 'referral-cash-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService

const server = (): Server => app.getHttpServer() as Server

interface Place {
  tenantId: string
  cashier: string
  owner: string
  anya: MembershipFixture
  boris: MembershipFixture
  vera: MembershipFixture
}

const place = async (): Promise<Place> => {
  const tenantId = await createTenant(prisma)
  const settings: Prisma.InputJsonObject = {
    cashierRules: { requireReceiptNumber: false },
    referral: { enabled: true, reward: 10_000, limit: 10, levels: [5, 0, 0] },
  }
  await prisma.tenant.update({ where: { id: tenantId }, data: { settings } })

  const anya = await createMembershipFixture(prisma, { tenantId })
  const boris = await createMembershipFixture(prisma, { tenantId })
  const vera = await createMembershipFixture(prisma, { tenantId })

  await prisma.guest.update({ where: { id: boris.guestId }, data: { displayName: 'Борис Котов' } })

  for (const friend of [boris, vera]) {
    await prisma.membership.update({
      where: { id: friend.membershipId },
      data: { referredById: anya.membershipId, source: 'REFERRAL' },
    })
  }

  const sign = (role: string): string => signAccessToken({ tenantId, actorId: null, role }, SECRET)

  return { tenantId, cashier: sign('CASHIER'), owner: sign('OWNER'), anya, boris, vera }
}

let receiptSeq = 0

const sell = async (
  at: Place,
  buyer: MembershipFixture,
  amount: number,
): Promise<{ transactionId: string }> => {
  const preview = await request(server())
    .post('/v1/pos/transactions/preview')
    .set('Authorization', `Bearer ${at.cashier}`)
    .send({ membershipId: buyer.membershipId, amount })
    .expect(200)

  const commit = await request(server())
    .post('/v1/pos/transactions/commit')
    .set('Authorization', `Bearer ${at.cashier}`)
    .send({
      previewId: (preview.body as { previewId: string }).previewId,
      receiptId: `cash-${String(Date.now())}-${String((receiptSeq += 1))}`,
    })
    .expect(200)

  return { transactionId: (commit.body as { transactionId: string }).transactionId }
}

const setMode = async (
  at: Place,
  guest: MembershipFixture,
  mode: 'POINTS' | 'CASH',
): Promise<void> => {
  await request(server())
    .put(`/v1/admin/guests/${guest.guestId}/referral-cash/mode`)
    .set('Authorization', `Bearer ${at.owner}`)
    .send({ mode })
    .expect(200)
}

const card = async (at: Place, guest: MembershipFixture): Promise<AdminReferralCash> =>
  (
    await request(server())
      .get(`/v1/admin/guests/${guest.guestId}/referral-cash`)
      .set('Authorization', `Bearer ${at.owner}`)
      .expect(200)
  ).body as AdminReferralCash

const points = async (guest: MembershipFixture): Promise<number> =>
  (
    await prisma.membership.findUniqueOrThrow({
      where: { id: guest.membershipId },
      select: { pointsBalance: true },
    })
  ).pointsBalance

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  prisma = moduleRef.get(PrismaService)
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('Награда за друзей деньгами', () => {
  it('АНЕ — ДЕНЬГИ: 100 ฿ ЗА ПЕРВУЮ ПОКУПКУ БОРИСА И 5 % С НЕЁ К ВЫПЛАТЕ, БАЛЛОВ НЕТ', async () => {
    const at = await place()
    await setMode(at, at.anya, 'CASH')

    await sell(at, at.boris, 100_000)

    expect(await points(at.anya)).toBe(0)
    const summary = await card(at, at.anya)
    expect(summary.mode).toBe('CASH')
    expect(summary.toPay).toBe(15_000)
    expect(summary.earned).toBe(15_000)
    expect(summary.history.map((row) => row.type)).toEqual(['EARN', 'EARN'])

    // Счётчик «наград из лимита» видит и награду деньгами.
    const invite = await request(server())
      .get(`/v1/guest/venues/${at.tenantId}/referral`)
      .set('Authorization', `Bearer ${signGuestToken({ guestId: at.anya.guestId }, SECRET)}`)
      .expect(200)
    expect((invite.body as { rewarded: number }).rewarded).toBe(1)
  })

  it('ОТМЕНА ЧЕКА БОРИСА ЗАБИРАЕТ 5 % ИЗ «К ВЫПЛАТЕ»; ПОВТОР ОТМЕНЫ — НЕ ДВАЖДЫ', async () => {
    const at = await place()
    await setMode(at, at.anya, 'CASH')

    await sell(at, at.boris, 100_000)
    const second = await sell(at, at.boris, 40_000)

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await request(server())
        .post(`/v1/pos/transactions/${second.transactionId}/void`)
        .set('Authorization', `Bearer ${at.cashier}`)
        .send({ reason: 'WRONG_AMOUNT' })
        .expect(200)
    }

    const summary = await card(at, at.anya)
    expect(summary.toPay).toBe(15_000)
    expect(summary.history.filter((row) => row.type === 'REVERSAL')).toHaveLength(1)
  })

  it('«ВЫПЛАЧЕНО»: НЕ БОЛЬШЕ, ЧЕМ К ВЫПЛАТЕ; ПОВТОР НАЖАТИЯ ВОЗВРАЩАЕТ ТУ ЖЕ ВЫПЛАТУ', async () => {
    const at = await place()
    await setMode(at, at.anya, 'CASH')
    await sell(at, at.boris, 100_000)

    const tooMuch = await request(server())
      .post(`/v1/admin/guests/${at.anya.guestId}/referral-cash/payouts`)
      .set('Authorization', `Bearer ${at.owner}`)
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 15_001, comment: 'наличными' })
      .expect(409)
    expect((tooMuch.body as { error: { code: string } }).error.code).toBe(
      'INSUFFICIENT_REFERRAL_CASH',
    )

    const key = randomUUID()
    const pay = async (): Promise<ReferralPayoutResult> =>
      (
        await request(server())
          .post(`/v1/admin/guests/${at.anya.guestId}/referral-cash/payouts`)
          .set('Authorization', `Bearer ${at.owner}`)
          .set('Idempotency-Key', key)
          .send({ amount: 10_000, comment: 'наличными' })
          .expect(201)
      ).body as ReferralPayoutResult

    const first = await pay()
    const again = await pay()
    expect(first.toPay).toBe(5_000)
    expect(again.replayed).toBe(true)
    expect(again.entryId).toBe(first.entryId)

    const summary = await card(at, at.anya)
    expect(summary.toPay).toBe(5_000)
    expect(summary.paidOut).toBe(10_000)

    const audit = await prisma.auditLog.count({
      where: { tenantId: at.tenantId, action: 'REFERRAL_CASH_PAID' },
    })
    expect(audit).toBe(1)
  })

  it('БЕЗ КЛЮЧА ПОВТОРА И БЕЗ КОММЕНТАРИЯ ВЫПЛАТА НЕ ПРОХОДИТ; КАССИРУ — 403', async () => {
    const at = await place()

    await request(server())
      .post(`/v1/admin/guests/${at.anya.guestId}/referral-cash/payouts`)
      .set('Authorization', `Bearer ${at.owner}`)
      .send({ amount: 100, comment: 'наличными' })
      .expect(400)

    await request(server())
      .post(`/v1/admin/guests/${at.anya.guestId}/referral-cash/payouts`)
      .set('Authorization', `Bearer ${at.owner}`)
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 100, comment: '  ' })
      .expect(400)

    await request(server())
      .put(`/v1/admin/guests/${at.anya.guestId}/referral-cash/mode`)
      .set('Authorization', `Bearer ${at.cashier}`)
      .send({ mode: 'CASH' })
      .expect(403)
  })

  it('ПО УМОЛЧАНИЮ — БАЛЛЫ; ПЕРЕКЛЮЧЕНИЕ НА ДЕНЬГИ НЕ ПЕРЕНОСИТ УЖЕ НАЧИСЛЕННОЕ', async () => {
    const at = await place()

    await sell(at, at.boris, 100_000)
    expect(await points(at.anya)).toBe(15_000)

    await setMode(at, at.anya, 'CASH')
    await sell(at, at.vera, 20_000)

    expect(await points(at.anya)).toBe(15_000)
    const summary = await card(at, at.anya)
    // Вера: 100 ฿ разовая + 5 % с 200 ฿ — деньгами; Борис остался баллами.
    expect(summary.toPay).toBe(11_000)
    expect(summary.earned).toBe(26_000)

    const changes = await prisma.auditLog.count({
      where: { tenantId: at.tenantId, action: 'REFERRAL_REWARD_MODE_CHANGED' },
    })
    expect(changes).toBe(1)
  })
})

describe('«Заработано на друзьях» в приложении гостя', () => {
  it('СУММА, ДРУЗЬЯ С СОКРАЩЁННЫМ ИМЕНЕМ И СКОЛЬКО ПРИНЁС КАЖДЫЙ', async () => {
    const at = await place()
    await sell(at, at.boris, 100_000)

    const response = await request(server())
      .get(`/v1/guest/venues/${at.tenantId}/referral/earnings`)
      .set('Authorization', `Bearer ${signGuestToken({ guestId: at.anya.guestId }, SECRET)}`)
      .expect(200)
    const body = response.body as GuestReferralEarnings

    expect(body.mode).toBe('POINTS')
    expect(body.earned).toBe(15_000)
    expect(body.earnedRecent).toBe(15_000)
    expect(body.toPay).toBe(0)
    expect(body.friendsTotal).toBe(2)

    const boris = body.friends.find((friend) => friend.name === 'Борис К.')
    expect(boris).toMatchObject({ purchases: 1, earned: 15_000 })
    const vera = body.friends.find((friend) => friend.name === null)
    expect(vera).toMatchObject({ purchases: 0, earned: 0 })
  })

  it('ЧУЖОЕ ЗАВЕДЕНИЕ — 404: ГОСТЬ ТАМ НЕ БЫВАЛ', async () => {
    const at = await place()
    const neighbour = await createTenant(prisma)

    await request(server())
      .get(`/v1/guest/venues/${neighbour}/referral/earnings`)
      .set('Authorization', `Bearer ${signGuestToken({ guestId: at.anya.guestId }, SECRET)}`)
      .expect(404)
  })

  it('ВЛАДЕЛЕЦ СОСЕДНЕГО ЗАВЕДЕНИЯ НЕ ВИДИТ И НЕ ВЫПЛАЧИВАЕТ ЧУЖОМУ ГОСТЮ', async () => {
    const at = await place()
    const neighbour = await createTenant(prisma)
    const stranger = signAccessToken({ tenantId: neighbour, actorId: null, role: 'OWNER' }, SECRET)

    await request(server())
      .get(`/v1/admin/guests/${at.anya.guestId}/referral-cash`)
      .set('Authorization', `Bearer ${stranger}`)
      .expect(404)

    await request(server())
      .post(`/v1/admin/guests/${at.anya.guestId}/referral-cash/payouts`)
      .set('Authorization', `Bearer ${stranger}`)
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 100, comment: 'наличными' })
      .expect(404)
  })
})
