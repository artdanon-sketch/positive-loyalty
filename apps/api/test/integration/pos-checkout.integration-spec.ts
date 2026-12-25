import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { hashPin } from '../../src/auth/pin'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createMembershipFixture } from './ledger-test-context'

/**
 * Сквозной путь кассы: найти гостя → посчитать → провести.
 * docs/02, раздел 3.
 */

const SECRET = 'pos-integration-secret-not-used-anywhere-else'
const PIN = '7412'

let app: INestApplication
let prisma: PrismaService
let tenantId: string
let membershipId: string
let guestPhone: string
let token: string

const server = (): Server => app.getHttpServer() as Server

interface PreviewBody {
  previewId: string
  maxRedeemable: number
  redeem: number
  amountToPay: number
  pointsToEarn: number
  balanceAtPreview: number
}

interface CommitBody {
  transactionId: string
  redeemed: number
  earned: number
  newBalance: number
  replayed: boolean
}

const auth = (): [string, string] => ['Authorization', `Bearer ${token}`]

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  prisma = moduleRef.get(PrismaService)

  const fixture = await createMembershipFixture(prisma)
  tenantId = fixture.tenantId
  membershipId = fixture.membershipId

  guestPhone = fixture.guestPhone

  // Настройки программы: 10% начисления, до 20% чека баллами, номер чека не обязателен.
  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      settings: {
        baseEarnRate: 10,
        baseRedeemRate: 20,
        cashierRules: { requireReceiptNumber: false },
      },
    },
  })

  const staff = await prisma.staff.create({
    data: {
      tenantId,
      role: 'CASHIER',
      displayName: 'Кассир на смене',
      pinHash: await hashPin(PIN),
    },
    select: { id: true },
  })

  const deviceId = `device-pos-${Date.now()}`
  await prisma.staffDevice.create({
    data: { tenantId, staffId: staff.id, deviceId, label: 'Планшет кассы' },
  })

  const login = await request(server())
    .post('/v1/auth/staff/pin')
    .send({ deviceId, pin: PIN })
    .expect(200)

  token = (login.body as { accessToken: string }).accessToken
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('Поиск гостя на кассе', () => {
  it('находит участника этого заведения', async () => {
    const response = await request(server())
      .get(`/v1/pos/guest?phone=${encodeURIComponent(guestPhone)}`)
      .set(...auth())
      .expect(200)

    const body = response.body as { membershipId: string; points: number; visitsTotal: number }
    expect(body.membershipId).toBe(membershipId)
    expect(body.points).toBe(0)
    expect(body.visitsTotal).toBe(0)
  })

  it('незнакомый номер даёт 404 — тем же ответом, что и чужой гость', async () => {
    await request(server())
      .get('/v1/pos/guest?phone=%2B66800000000')
      .set(...auth())
      .expect(404)
  })

  it('без токена касса закрыта', async () => {
    await request(server())
      .get(`/v1/pos/guest?phone=${encodeURIComponent(guestPhone)}`)
      .expect(401)
  })
})

describe('Предрасчёт', () => {
  it('считает начисление от суммы, уплаченной деньгами', async () => {
    const response = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId, amount: 100_000 })
      .expect(200)

    const body = response.body as PreviewBody
    // Баланс нулевой, списывать нечего.
    expect(body.maxRedeemable).toBe(0)
    expect(body.redeem).toBe(0)
    expect(body.amountToPay).toBe(100_000)
    // 10% от 1000 бат = 100 бат.
    expect(body.pointsToEarn).toBe(10_000)
  })

  it('потолок списания ограничен и долей чека, и балансом', async () => {
    // Сначала накопим баллы: 10% от 5000 бат.
    const first = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId, amount: 500_000 })
      .expect(200)

    await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({ previewId: (first.body as PreviewBody).previewId, receiptId: `rcpt-${Date.now()}` })
      .expect(200)

    // Теперь на балансе 50 000 (500 бат), а 20% от чека в 1000 бат — это 20 000.
    const response = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId, amount: 100_000, redeemRequested: 50_000 })
      .expect(200)

    const body = response.body as PreviewBody
    // Ограничивает доля чека, а не баланс: 20 000 < 50 000.
    expect(body.maxRedeemable).toBe(20_000)
    expect(body.redeem).toBe(20_000)
    expect(body.amountToPay).toBe(80_000)
    // Начисление идёт с 80 000, а не со 100 000: на часть, оплаченную баллами,
    // проценты не начисляются — иначе заведение платит само себе.
    expect(body.pointsToEarn).toBe(8_000)
  })
})

describe('Проведение чека', () => {
  it('меняет баланс и создаёт запись в журнале', async () => {
    const fixture = await createMembershipFixture(prisma, { tenantId })

    const preview = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 200_000 })
      .expect(200)

    const receiptId = `rcpt-commit-${Date.now()}`
    const response = await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({ previewId: (preview.body as PreviewBody).previewId, receiptId })
      .expect(200)

    const body = response.body as CommitBody
    expect(body.earned).toBe(20_000)
    expect(body.newBalance).toBe(20_000)
    expect(body.replayed).toBe(false)

    // Операция действительно в журнале и привязана к номеру чека.
    const entries = await prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findMany({ where: { tenantId, refId: receiptId } }),
    )
    expect(entries).toHaveLength(1)
    expect(entries[0]?.refType).toBe('receipt')
  })

  it('ЧЕК ПРОВЕДЁН — «ТРАЧУ» ПОГАСЛО; ПОВТОР ЧЕКА НОВЫЙ ВЫБОР НЕ ТРОГАЕТ', async () => {
    const fixture = await createMembershipFixture(prisma, { tenantId })
    const choose = () =>
      prisma.guest.update({
        where: { id: fixture.guestId },
        data: { pointsIntent: 'SPEND', pointsIntentAt: new Date() },
      })
    const till = async (): Promise<unknown> => {
      const found = await request(server())
        .get(`/v1/pos/guest?phone=${encodeURIComponent(fixture.guestPhone)}`)
        .set(...auth())
        .expect(200)
      return (found.body as { pointsIntent: unknown }).pointsIntent
    }
    await choose()
    expect(await till()).toBe('SPEND')

    const preview = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 200_000 })
      .expect(200)
    // Предрасчёт — ещё не чек: выбор на месте.
    expect(await till()).toBe('SPEND')

    const commit = () =>
      request(server())
        .post('/v1/pos/transactions/commit')
        .set(...auth())
        .send({
          previewId: (preview.body as PreviewBody).previewId,
          receiptId: `rcpt-intent-${fixture.membershipId}`,
        })
        .expect(200)
    await commit()
    expect(await till()).toBeNull()

    await choose()
    expect(((await commit()).body as CommitBody).replayed).toBe(true)
    expect(await till()).toBe('SPEND')
  })

  it('повтор того же чека не создаёт вторую операцию', async () => {
    const fixture = await createMembershipFixture(prisma, { tenantId })
    const receiptId = `rcpt-replay-${Date.now()}`

    const first = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 300_000 })
      .expect(200)

    const committed = await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({ previewId: (first.body as PreviewBody).previewId, receiptId })
      .expect(200)

    // Касса потеряла связь и повторила чек — с НОВЫМ предрасчётом, но тем же чеком.
    const second = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 300_000 })
      .expect(200)

    const repeat = await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({ previewId: (second.body as PreviewBody).previewId, receiptId })
      .expect(200)

    const repeatBody = repeat.body as CommitBody
    expect(repeatBody.replayed).toBe(true)
    expect(repeatBody.transactionId).toBe((committed.body as CommitBody).transactionId)

    const entries = await prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findMany({ where: { tenantId, refId: receiptId } }),
    )
    expect(entries).toHaveLength(1)
  })

  it('повтор ТОГО ЖЕ запроса возвращает первый ответ, а не BALANCE_CHANGED', async () => {
    // Самый частый повтор на кассе: у планшета отвалилась сеть уже после того,
    // как сервер провёл чек, и он шлёт ровно тот же запрос ещё раз — с тем же
    // предрасчётом. Соседний тест повторяет чек с НОВЫМ предрасчётом, и там
    // баланс в предрасчёте уже свежий; здесь предрасчёт помнит баланс ДО чека,
    // и наивная проверка «баланс изменился» отвергала повтор, требуя пересчёта
    // того, что уже начислено.
    const fixture = await createMembershipFixture(prisma, { tenantId })
    const receiptId = `rcpt-same-request-${Date.now()}`

    const preview = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 300_000 })
      .expect(200)

    const payload = { previewId: (preview.body as PreviewBody).previewId, receiptId }

    const first = await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send(payload)
      .expect(200)

    const second = await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send(payload)
      .expect(200)

    const firstBody = first.body as CommitBody
    const secondBody = second.body as CommitBody

    // Ответ обязан совпасть с первым во всём, кроме признака повтора.
    expect(secondBody.transactionId).toBe(firstBody.transactionId)
    expect(secondBody.earned).toBe(firstBody.earned)
    expect(secondBody.redeemed).toBe(firstBody.redeemed)
    expect(secondBody.newBalance).toBe(firstBody.newBalance)
    expect(firstBody.replayed).toBe(false)
    expect(secondBody.replayed).toBe(true)

    const entries = await prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findMany({ where: { tenantId, refId: receiptId } }),
    )
    expect(entries).toHaveLength(1)
  })

  it('устаревший предрасчёт отклоняется с PREVIEW_EXPIRED', async () => {
    const fixture = await createMembershipFixture(prisma, { tenantId })

    const preview = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 100_000 })
      .expect(200)

    const previewId = (preview.body as PreviewBody).previewId

    // Отматываем срок назад, а не ждём десять минут.
    await prisma.forTenant(tenantId, async (tx) => {
      await tx.transactionPreview.updateMany({
        where: { id: previewId, tenantId },
        data: { expiresAt: new Date(Date.now() - 1_000) },
      })
    })

    const response = await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({ previewId, receiptId: `rcpt-expired-${Date.now()}` })
      .expect(400)

    expect(JSON.stringify(response.body)).toMatch(/PREVIEW_EXPIRED/)
  })

  it('изменившийся баланс отклоняется с BALANCE_CHANGED', async () => {
    const fixture = await createMembershipFixture(prisma, { tenantId })

    const preview = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 100_000 })
      .expect(200)

    // Гость потратил баллы в соседнем заведении сети, пока кассир пробивал чек:
    // проводим стороннее начисление тем же участием.
    const other = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 100_000 })
      .expect(200)

    await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({
        previewId: (other.body as PreviewBody).previewId,
        receiptId: `rcpt-other-${Date.now()}`,
      })
      .expect(200)

    const response = await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({
        previewId: (preview.body as PreviewBody).previewId,
        receiptId: `rcpt-stale-${Date.now()}`,
      })
      .expect(400)

    expect(JSON.stringify(response.body)).toMatch(/BALANCE_CHANGED/)
  })
})

describe('Вид продажи на чеке', () => {
  it('доезжает от кассы до журнала', async () => {
    const fixture = await createMembershipFixture(prisma, { tenantId })

    const kind = await prisma.forTenant(tenantId, async (tx) =>
      tx.saleKind.create({
        data: { tenantId, name: `Абонемент ${Date.now()}` },
        select: { id: true },
      }),
    )

    const preview = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 500_000 })
      .expect(200)

    const receiptId = `rcpt-kind-${Date.now()}`
    await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({
        previewId: (preview.body as PreviewBody).previewId,
        receiptId,
        saleKindId: kind.id,
      })
      .expect(200)

    const entries = await prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findMany({ where: { tenantId, refId: receiptId } }),
    )

    // Без этого партнёрское условие «купил абонемент» не сработает никогда:
    // разгребатель читает вид продажи именно из журнала.
    expect(entries[0]?.saleKindId).toBe(kind.id)
    // Чек остаётся чеком: отмена и отчёты по выручке ищут по refType.
    expect(entries[0]?.refType).toBe('receipt')
  })

  it('ЧУЖОЙ ВИД ПРОДАЖИ ОТВЕРГАЕТСЯ, А НЕ ЗАПИСЫВАЕТСЯ', async () => {
    const fixture = await createMembershipFixture(prisma, { tenantId })

    // Справочник соседнего заведения. Внешний ключ его существование
    // подтвердит — проверка ссылочной целостности идёт от имени системы
    // и политики RLS обходит. Значит запрет обязан стоять в приложении,
    // иначе журнал заведения сослался бы на справочник соседа.
    const alien = await createMembershipFixture(prisma)
    const alienKind = await prisma.forTenant(alien.tenantId, async (tx) =>
      tx.saleKind.create({
        data: { tenantId: alien.tenantId, name: 'Чужой абонемент' },
        select: { id: true },
      }),
    )

    const preview = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 200_000 })
      .expect(200)

    const receiptId = `rcpt-alien-${Date.now()}`
    const response = await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({
        previewId: (preview.body as PreviewBody).previewId,
        receiptId,
        saleKindId: alienKind.id,
      })
      .expect(400)

    expect((response.body as { error: { code: string } }).error.code).toBe('SALE_KIND_NOT_FOUND')

    // Чек не проведён вовсе: отказ до записи, а не после.
    const entries = await prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findMany({ where: { tenantId, refId: receiptId } }),
    )
    expect(entries).toHaveLength(0)
  })

  it('выключенный вид выбрать нельзя', async () => {
    const fixture = await createMembershipFixture(prisma, { tenantId })

    const kind = await prisma.forTenant(tenantId, async (tx) =>
      tx.saleKind.create({
        data: { tenantId, name: `Снятый с продажи ${Date.now()}`, isActive: false },
        select: { id: true },
      }),
    )

    const preview = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 200_000 })
      .expect(200)

    // Иначе выключатель работал бы только в интерфейсе бэк-офиса.
    await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({
        previewId: (preview.body as PreviewBody).previewId,
        receiptId: `rcpt-off-${Date.now()}`,
        saleKindId: kind.id,
      })
      .expect(400)
  })
})

describe('Погашение промокода на кассе', () => {
  /** Акция заведения и выданный по ней промокод. */
  const issueGrant = async (
    options: { tenant?: string; expiresAt?: Date; title?: string } = {},
  ): Promise<{ code: string; offerId: string; grantId: string }> => {
    const owner = options.tenant ?? tenantId
    const fixture = await createMembershipFixture(prisma, { tenantId: owner })

    const offer = await prisma.forTenant(owner, async (tx) =>
      tx.offer.create({
        data: {
          tenantId: owner,
          type: 'NETWORK_VOUCHER',
          status: 'LIVE',
          audience: {},
          schedule: {},
          limits: {},
          reward: {},
          visibility: 'PARTNER',
          i18n: options.title === undefined ? {} : { title: { ru: options.title } },
        },
        select: { id: true },
      }),
    )

    const code = `TEST-${Math.random().toString(36).slice(2, 8).toUpperCase()}`

    const grant = await prisma.forTenant(owner, async (tx) =>
      tx.offerGrant.create({
        data: {
          offerId: offer.id,
          tenantId: owner,
          guestId: fixture.guestId,
          code,
          nonce: `nonce-${code}`,
          expiresAt: options.expiresAt ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
        select: { id: true },
      }),
    )

    return { code, offerId: offer.id, grantId: grant.id }
  }

  const redeem = (body: Record<string, unknown>) =>
    request(server())
      .post('/v1/pos/grants/redeem')
      .set(...auth())
      .send(body)

  it('ГАСИТ КОД И ГОВОРИТ, ЧТО ОТДАТЬ ГОСТЮ', async () => {
    const { code, grantId } = await issueGrant({ title: 'Ролл Филадельфия в подарок' })

    const response = await redeem({ code, receiptId: `rcpt-${Date.now()}` }).expect(200)
    const body = response.body as { grantId: string; title: string | null; replayed: boolean }

    expect(body.grantId).toBe(grantId)
    // Кассиру мало «ок»: он должен знать, что именно выдать.
    expect(body.title).toBe('Ролл Филадельфия в подарок')
    expect(body.replayed).toBe(false)

    const after = await prisma.forTenant(tenantId, async (tx) =>
      tx.offerGrant.findFirst({ where: { id: grantId }, select: { state: true } }),
    )
    expect(after?.state).toBe('REDEEMED')
  })

  it('ПОВТОР ТОГО ЖЕ ЧЕКА ВОЗВРАЩАЕТ ПЕРВЫЙ ОТВЕТ, А НЕ ОТКАЗ', async () => {
    // Самый опасный случай: сервер погасил, ответ потерялся в сети. Касса
    // повторяет. Откажи мы здесь — кассир решит, что не прошло, и подарок
    // гостю не отдаст, хотя код уже сгорел.
    const { code, grantId } = await issueGrant()
    const receiptId = `rcpt-replay-${Date.now()}`

    await redeem({ code, receiptId }).expect(200)
    const second = await redeem({ code, receiptId }).expect(200)

    const body = second.body as { grantId: string; replayed: boolean }
    expect(body.grantId).toBe(grantId)
    expect(body.replayed).toBe(true)
  })

  it('ДРУГОЙ ЧЕК С ТЕМ ЖЕ КОДОМ — ОТКАЗ', async () => {
    // Это не повтор, а второй гость с чужим кодом. Пропустить значило бы
    // отдать подарок дважды.
    const { code } = await issueGrant()

    await redeem({ code, receiptId: `rcpt-a-${Date.now()}` }).expect(200)
    const second = await redeem({ code, receiptId: `rcpt-b-${Date.now()}` }).expect(400)

    expect((second.body as { error: { code: string } }).error.code).toBe('GRANT_ALREADY_USED')
  })

  it('без номера чека повтор честно отвергается', async () => {
    // Сопоставить повтор не с чем, и делать вид, что это тот же чек, нельзя.
    const { code } = await issueGrant()

    await redeem({ code }).expect(200)
    const second = await redeem({ code }).expect(400)

    expect((second.body as { error: { code: string } }).error.code).toBe('GRANT_ALREADY_USED')
  })

  it('истёкший код не гасится', async () => {
    const { code } = await issueGrant({ expiresAt: new Date(Date.now() - 60_000) })

    const response = await redeem({ code, receiptId: `rcpt-old-${Date.now()}` }).expect(400)

    expect((response.body as { error: { code: string } }).error.code).toBe('GRANT_EXPIRED')
  })

  it('ЧУЖОЙ КОД НЕ ГАСИТСЯ', async () => {
    const alien = await createMembershipFixture(prisma)
    const { code } = await issueGrant({ tenant: alien.tenantId })

    const response = await redeem({ code, receiptId: `rcpt-alien-${Date.now()}` }).expect(400)

    // ДВА ДОПУСТИМЫХ КОДА ОТКАЗА, И ЭТО НЕ СЛАБОСТЬ ПРОВЕРКИ, А ПРАВДА ПРО ДВА
    // РАЗНЫХ ОКРУЖЕНИЯ.
    //
    // В бою приложение ходит в базу ролью positive_app, и политика изоляции
    // не отдаёт чужую строку вовсе: чужой код выглядит как несуществующий
    // (GRANT_NOT_FOUND). Это и есть нужное поведение — иначе касса стала бы
    // способом проверять, какие акции идут у соседа.
    //
    // Здесь же оснастка поднимает приложение на соединении ВЛАДЕЛЬЦА базы,
    // а владелец политики обходит. Поэтому сервис видит строку и честно
    // отвечает GRANT_WRONG_TENANT.
    //
    // Требовать в тесте боевой код значило бы требовать изоляции от роли,
    // у которой её нет по определению. Поэтому проверяется то, что верно
    // в обоих случаях: отказ и сохранность чужого кода.
    expect(['GRANT_NOT_FOUND', 'GRANT_WRONG_TENANT']).toContain(
      (response.body as { error: { code: string } }).error.code,
    )

    // Главная гарантия: чужая касса код не тронула.
    const after = await prisma.forTenant(alien.tenantId, async (tx) =>
      tx.offerGrant.findFirst({ where: { code }, select: { state: true } }),
    )
    expect(after?.state).toBe('ISSUED')
  })

  it('несуществующий код отвергается', async () => {
    const response = await redeem({ code: 'NETTAKOGO', receiptId: 'r1' }).expect(400)

    expect((response.body as { error: { code: string } }).error.code).toBe('GRANT_NOT_FOUND')
  })
})

describe('Контрольная группа', () => {
  it('визит записывается нулевым начислением: баланс нулевой, визит посчитан', async () => {
    const fixture = await createMembershipFixture(prisma, { tenantId })
    await prisma.membership.update({
      where: { id: fixture.membershipId },
      data: { isControlGroup: true },
    })

    const preview = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 150_000 })
      .expect(200)

    expect((preview.body as PreviewBody).pointsToEarn).toBe(0)

    const receiptId = `rcpt-control-${Date.now()}`
    const commit = await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({ previewId: (preview.body as PreviewBody).previewId, receiptId })
      .expect(200)

    const body = commit.body as CommitBody
    expect(body.earned).toBe(0)
    expect(body.newBalance).toBe(0)

    // Визит и потраченное посчитаны — иначе группе не с чем сравнивать основную.
    const membership = await prisma.membership.findFirstOrThrow({
      where: { id: fixture.membershipId },
    })
    expect(membership.pointsBalance).toBe(0)
    expect(membership.visitsTotal).toBe(1)
    expect(membership.spentTotal).toBe(150_000)

    // В журнале ровно одна запись чека — нулевое начисление.
    const entries = await prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findMany({ where: { tenantId, refId: receiptId } }),
    )
    expect(entries).toHaveLength(1)
    expect(entries[0]?.type).toBe('EARN')
    expect(entries[0]?.amount).toBe(0)
    expect(entries[0]?.basisAmount).toBe(150_000)
  })
})

describe('Журнал «Операции» и поиск по номеру чека кассы (круг 2, В2 и В3)', () => {
  it('detail=1: смысл записи, имя гостя и номер чека кассы вместо UUID; фильтр по типу', async () => {
    const fixture = await createMembershipFixture(prisma, { tenantId })
    await prisma.guest.update({
      where: { id: fixture.guestId },
      data: { displayName: 'Гость с чеком 23' },
    })
    const receiptId = `rcpt-number-${Date.now()}`

    // Касса POSitive присылает номер заказа без нулей: «№0023» на экране — это «23».
    const preview = await request(server())
      .post('/v1/pos/transactions/preview')
      .set(...auth())
      .send({ membershipId: fixture.membershipId, amount: 120_000, receiptNumber: '23' })
      .expect(200)
    await request(server())
      .post('/v1/pos/transactions/commit')
      .set(...auth())
      .send({ previewId: (preview.body as PreviewBody).previewId, receiptId })
      .expect(200)

    const owner = signAccessToken({ tenantId, actorId: null, role: 'OWNER' }, SECRET)
    const journal = await request(server())
      .get('/v1/admin/ledger?limit=100&detail=1&type=EARN')
      .set('Authorization', `Bearer ${owner}`)
      .expect(200)
    const body = journal.body as {
      items: Array<{
        type: string
        refId: string | null
        kind?: string
        guestName?: string | null
        receiptNumber?: string | null
      }>
    }

    expect(body.items.every((item) => item.type === 'EARN')).toBe(true)
    expect(body.items.find((item) => item.refId === receiptId)).toMatchObject({
      kind: 'PURCHASE',
      guestName: 'Гость с чеком 23',
      receiptNumber: '23',
    })

    // Без detail ответ прежний: старые сборки «Владельца» разбирают его строгой схемой.
    const plain = await request(server())
      .get('/v1/admin/ledger?limit=1')
      .set('Authorization', `Bearer ${owner}`)
      .expect(200)
    expect(Object.keys((plain.body as { items: object[] }).items[0] ?? {})).not.toContain('kind')

    // Гостя находят по номеру, как его называет кассир.
    const found = await request(server())
      .get(`/v1/admin/guests?q=${encodeURIComponent('№0023')}`)
      .set('Authorization', `Bearer ${owner}`)
      .expect(200)
    expect(
      (found.body as { items: Array<{ membershipId: string }> }).items.map(
        (row) => row.membershipId,
      ),
    ).toContain(fixture.membershipId)
  })
})
