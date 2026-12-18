import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import { StaffRewardsService } from '../../src/core/staff-rewards.service'

import {
  createMembershipFixture,
  createTenant,
  readBalance,
  readLedgerSum,
} from './ledger-test-context'

/**
 * Чек команды. Владелец 16.12.2026: «только нам при скидке в 100% нам система накидывала баллы
 * так как будто мы ели без скидки».
 *
 * Баллы, визит и статус — как у обычного чека. Денег по нему никому: ни кассиру, ни
 * пригласившему; и в выручку программы он не идёт.
 */

const SECRET = 'pos-team-test-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService
let rewards: StaffRewardsService

const server = (): Server => app.getHttpServer() as Server

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  prisma = moduleRef.get(PrismaService)
  rewards = moduleRef.get(StaffRewardsService)
})

afterAll(async () => {
  await app.close()
})

type Preview = { previewId: string; pointsToEarn: number; teamGuestId?: string }
type Commit = {
  transactionId: string
  earned: number
  welcomeBonus: number
  newBalance: number
  replayed: boolean
}
type Report = {
  turnover: number
  purchases: number
  earned: number
  teamTest?: { purchases: number; turnover: number; earned: number }
}

const setup = async (rewardMode: 'POINTS' | 'CASH' = 'CASH') => {
  const tenantId = await createTenant(prisma)
  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      settings: {
        baseEarnRate: 5,
        baseRedeemRate: 20,
        cashierRules: { requireReceiptNumber: false },
        welcomeBonus: { enabled: true, amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
        referral: { enabled: true, reward: 10_000, limit: 50, levels: [5, 0, 0] },
        staffReward: {
          enabled: true,
          basis: 'PER_NEW_GUEST',
          value: 2_000,
          vesting: 'ON_SECOND_VISIT',
          shiftCap: 15,
        },
      },
    },
  })
  const token = (role: 'POS_LINK' | 'OWNER' | 'CASHIER') =>
    signAccessToken({ tenantId, actorId: null, role }, SECRET, 3600)

  const inviter = await createMembershipFixture(prisma, { tenantId })
  const guest = await createMembershipFixture(prisma, { tenantId })
  await prisma.membership.update({
    where: { id: inviter.membershipId },
    data: { referralRewardMode: rewardMode },
  })
  await prisma.membership.update({
    where: { id: guest.membershipId },
    data: { referredById: inviter.membershipId },
  })

  const post = (path: string, body: object, role: 'POS_LINK' | 'CASHIER' = 'POS_LINK') =>
    request(server())
      .post(path)
      .set('Authorization', `Bearer ${token(role)}`)
      .send(body)

  const preview = (amount: number, teamTest: boolean) =>
    post('/v1/pos/transactions/preview', {
      membershipId: guest.membershipId,
      amount,
      ...(teamTest ? { teamTest: true } : {}),
    })

  const commit = async (previewId: string, receiptId: string) =>
    (
      await post('/v1/pos/transactions/commit', {
        previewId,
        receiptId,
        cashier: { ref: 'till-1', name: 'Кассир' },
      }).expect(200)
    ).body as Commit

  const sale = async (amount: number, teamTest: boolean, receiptId: string = randomUUID()) => {
    const calc = (await preview(amount, teamTest).expect(200)).body as Preview
    return { calc, receiptId, done: await commit(calc.previewId, receiptId) }
  }

  const report = async () =>
    (
      await request(server())
        .get('/v1/admin/reports/operations?period=7d')
        .set('Authorization', `Bearer ${token('OWNER')}`)
        .expect(200)
    ).body as Report

  const paidToInviter = async () => ({
    cash: await prisma.referralCashEntry.count({ where: { tenantId } }),
    points: await readLedgerSum(prisma, inviter.membershipId),
  })

  return { tenantId, guest, inviter, post, preview, commit, sale, report, paidToInviter }
}

describe('Чек команды', () => {
  it('БАЛЛЫ, ПРИВЕТСТВЕННЫЕ И ВИЗИТ — КАК У ОБЫЧНОГО ЧЕКА НА ПОЛНУЮ СУММУ', async () => {
    const { guest, sale } = await setup()

    const { calc, done } = await sale(100_000, true)

    expect(calc).toMatchObject({ pointsToEarn: 5_000, teamGuestId: guest.guestId })
    expect(done).toMatchObject({ earned: 5_000, welcomeBonus: 5_000, newBalance: 10_000 })
    expect(await readBalance(prisma, guest.membershipId)).toBe(10_000)
    expect(
      await prisma.membership.findUniqueOrThrow({ where: { id: guest.membershipId } }),
    ).toMatchObject({ visitsTotal: 1, spentTotal: 100_000 })
    expect(
      await prisma.ledgerEntry.findUniqueOrThrow({ where: { id: done.transactionId } }),
    ).toMatchObject({ refType: 'team_receipt', basisAmount: 100_000 })
  })

  it.each(['CASH', 'POINTS'] as const)(
    'НИКОМУ НЕ ПЛАТИТ: НИ КАССИРУ, НИ ПРИГЛАСИВШЕМУ (%s) — И ПОВТОР ТОЖЕ',
    async (mode) => {
      const { tenantId, sale, preview, commit, paidToInviter } = await setup(mode)

      const { receiptId } = await sale(100_000, true)
      const again = (await preview(100_000, true).expect(200)).body as Preview
      expect(await commit(again.previewId, receiptId)).toMatchObject({
        replayed: true,
        earned: 5_000,
        welcomeBonus: 5_000,
      })
      await rewards.tick()

      expect(await paidToInviter()).toEqual({ cash: 0, points: 0 })
      expect(await prisma.staffReward.count({ where: { tenantId } })).toBe(0)
    },
  )

  it('СВОЙ ЧЕЛОВЕК, ПРИДЯ ЗА ДЕНЬГИ, — НЕ НОВЫЙ ГОСТЬ КАССИРА', async () => {
    const { tenantId, sale } = await setup()
    await sale(100_000, true)
    await sale(50_000, false)

    await rewards.tick()

    expect(await prisma.staffReward.findMany({ where: { tenantId } })).toMatchObject([
      { state: 'CANCELLED', reason: 'Гость не новый, а платим только за новых' },
    ])
  })

  it('В ВЫРУЧКУ НЕ ИДЁТ — ОТДЕЛЬНОЙ СТРОКОЙ; БЕЗ ЧЕКОВ КОМАНДЫ СТРОКИ НЕТ', async () => {
    const { sale, report } = await setup()
    await sale(40_000, false)

    expect((await report()).teamTest).toBeUndefined()

    await sale(100_000, true)

    expect(await report()).toMatchObject({
      turnover: 40_000,
      purchases: 1,
      earned: 2_000,
      teamTest: { purchases: 1, turnover: 100_000, earned: 5_000 },
    })
  })

  it('ВОЗВРАТ ЧАСТИ СНИМАЕТ ДОЛЮ, ОТМЕНА — ВСЁ, И ОТЧЁТ ПУСТЕЕТ', async () => {
    const { guest, sale, post, report } = await setup()
    const { done } = await sale(100_000, true)
    const path = `/v1/pos/transactions/${done.transactionId}`

    await post(`${path}/refund`, {
      refundId: 'r1',
      refundedMoney: 50_000,
      refundedPoints: 0,
    }).expect(200)
    expect(await readBalance(prisma, guest.membershipId)).toBe(7_500)

    await post(`${path}/void`, { reason: 'REFUND', comment: 'Возврат' }).expect(200)

    expect(await readBalance(prisma, guest.membershipId)).toBe(0)
    expect(await readLedgerSum(prisma, guest.membershipId)).toBe(0)
    expect(
      await prisma.membership.findUniqueOrThrow({ where: { id: guest.membershipId } }),
    ).toMatchObject({ visitsTotal: 0, spentTotal: 0 })
    expect((await report()).teamTest).toBeUndefined()
  })

  it('КАССИР ЛОЯЛЬНОСТИ И СПИСАНИЕ БАЛЛОВ — ОТКАЗ', async () => {
    const { guest, post } = await setup()
    const body = { membershipId: guest.membershipId, amount: 100_000, teamTest: true }

    const byCashier = await post('/v1/pos/transactions/preview', body, 'CASHIER')
    expect(byCashier.status).toBe(400)
    const redeeming = await post('/v1/pos/transactions/preview', { ...body, redeemRequested: 100 })
    expect(redeeming.status).toBe(400)
    expect((redeeming.body as { error: { code: string } }).error.code).toBe('TEAM_TEST_NOT_ALLOWED')
  })
})
