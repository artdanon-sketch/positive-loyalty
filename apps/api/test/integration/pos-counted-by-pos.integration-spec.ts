import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createMembershipFixture, createTenant } from './ledger-test-context'

/**
 * Один чек из двух программ — одни баллы. docs/02, раздел 3.3.
 *
 * Номер чека у кассы POSitive и у программы кассира свой, поэтому ключ
 * идемпотентности этого не ловил: чек в обеих давал баллы дважды.
 */

const SECRET = 'pos-counted-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService

const server = (): Server => app.getHttpServer() as Server
const codeOf = (body: unknown): string => (body as { error: { code: string } }).error.code
const receipt = (): string => `r-${Math.random().toString(36).slice(2)}`

interface Venue {
  tenantId: string
  membershipId: string
  cashier: string
  till: string
}

const venue = async (options: { linked: boolean; alongside?: boolean }): Promise<Venue> => {
  const tenantId = await createTenant(prisma)
  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      settings: {
        baseEarnRate: 10,
        cashierRules: {
          requireReceiptNumber: false,
          ...(options.alongside === undefined ? {} : { manualAlongsidePos: options.alongside }),
        },
      },
    },
  })
  if (options.linked) {
    await prisma.posLink.create({
      data: { tenantId, posMerchantId: `m-${receipt()}`, webhookSecret: 'x'.repeat(32) },
    })
  }
  const { membershipId } = await createMembershipFixture(prisma, { tenantId })
  const token = (role: string): string =>
    signAccessToken({ tenantId, actorId: null, role }, SECRET, 3600)
  return { tenantId, membershipId, cashier: token('CASHIER'), till: token('POS_LINK') }
}

const preview = (token: string, membershipId: string, amount = 45_000) =>
  request(server())
    .post('/v1/pos/transactions/preview')
    .set('Authorization', `Bearer ${token}`)
    .send({ membershipId, amount, redeemRequested: 0 })

const commit = (token: string, previewId: string, receiptId = receipt()) =>
  request(server())
    .post('/v1/pos/transactions/commit')
    .set('Authorization', `Bearer ${token}`)
    .send({ previewId, receiptId })

const previewIdOf = (response: request.Response): string =>
  (response.body as { previewId: string }).previewId

const sale = async (token: string, membershipId: string, amount?: number) => {
  return commit(token, previewIdOf(await preview(token, membershipId, amount).expect(200)))
}

const balance = async (membershipId: string): Promise<number> =>
  (await prisma.membership.findFirstOrThrow({ where: { id: membershipId } })).pointsBalance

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

describe('Чек считает одна программа', () => {
  it('где касса POSitive подключена, программа кассира не начисляет; касса — как раньше', async () => {
    const place = await venue({ linked: true })

    const refused = await preview(place.cashier, place.membershipId).expect(409)
    expect(codeOf(refused.body)).toBe('POS_COUNTS_RECEIPTS')

    expect((await sale(place.till, place.membershipId)).status).toBe(200)
    expect(await balance(place.membershipId)).toBe(4_500)
  })

  it('без кассы POSitive ничего не изменилось', async () => {
    const place = await venue({ linked: false })

    expect((await sale(place.cashier, place.membershipId)).status).toBe(200)
    expect(await balance(place.membershipId)).toBe(4_500)
  })

  it('кассу отключили — программа кассира снова начисляет', async () => {
    const place = await venue({ linked: true })
    await prisma.posLink.updateMany({
      where: { tenantId: place.tenantId },
      data: { revokedAt: new Date() },
    })

    expect((await sale(place.cashier, place.membershipId)).status).toBe(200)
  })

  it('отказ не мешает посмотреть гостя и его подарки', async () => {
    const place = await venue({ linked: true })

    await request(server())
      .get(`/v1/pos/rewards?membershipId=${place.membershipId}`)
      .set('Authorization', `Bearer ${place.cashier}`)
      .expect(200)
  })
})

describe('Запасной путь', () => {
  it('начисляет, но чек, уже посчитанный кассой, второй раз — нет', async () => {
    const place = await venue({ linked: true, alongside: true })

    await sale(place.till, place.membershipId)
    const refused = await preview(place.cashier, place.membershipId).expect(409)
    expect(codeOf(refused.body)).toBe('RECEIPT_ALREADY_COUNTED')
    expect(await balance(place.membershipId)).toBe(4_500)

    // Другая сумма — другой чек.
    expect((await sale(place.cashier, place.membershipId, 10_000)).status).toBe(200)
    expect(await balance(place.membershipId)).toBe(5_500)
  })

  it('касса посчитала между предрасчётом и проведением — проведение отказывает', async () => {
    const place = await venue({ linked: true, alongside: true })
    const previewId = previewIdOf(await preview(place.cashier, place.membershipId).expect(200))

    await sale(place.till, place.membershipId)

    const late = await commit(place.cashier, previewId)
    expect(late.status).toBe(409)
    expect(await balance(place.membershipId)).toBe(4_500)
  })

  it('отменённый на кассе чек можно провести заново', async () => {
    const place = await venue({ linked: true, alongside: true })
    const done = await sale(place.till, place.membershipId)
    const { transactionId } = done.body as { transactionId: string }
    await request(server())
      .post(`/v1/pos/transactions/${transactionId}/void`)
      .set('Authorization', `Bearer ${place.till}`)
      .send({ reason: 'WRONG_AMOUNT', comment: 'проба' })
      .expect(200)

    expect((await sale(place.cashier, place.membershipId)).status).toBe(200)
    expect(await balance(place.membershipId)).toBe(4_500)
  })

  it('повтор своего чека по-прежнему возвращает первый ответ', async () => {
    const place = await venue({ linked: true, alongside: true })
    const previewId = previewIdOf(await preview(place.cashier, place.membershipId).expect(200))
    const id = receipt()

    await commit(place.cashier, previewId, id).expect(200)
    const again = await commit(place.cashier, previewId, id).expect(200)
    expect(again.body).toMatchObject({ replayed: true })
  })

  it('чек другого заведения на ту же сумму не считается своим', async () => {
    const here = await venue({ linked: true, alongside: true })
    const there = await venue({ linked: true, alongside: true })

    await sale(there.till, there.membershipId)

    expect((await sale(here.cashier, here.membershipId)).status).toBe(200)
  })
})
