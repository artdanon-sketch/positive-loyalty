import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { AdminOfferList, GuestWallet, PosGuestGrants } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import { FcmService } from '../../src/identity/fcm.service'
import { PartnershipSweepService } from '../../src/partnerships/partnership-sweep.service'
import { OfferNoticeService } from '../../src/identity/offer-notice.service'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'

import { createMembershipFixture, type MembershipFixture } from './ledger-test-context'

/**
 * Спецпредложения: «купил на ฿800 — завтра скидка ฿150, действует 2 дня». docs/02, раздел 5.3.1.
 *
 * Приложение поднято под РОЛЬЮ ПРИЛОЖЕНИЯ, как в бою: сообщения шлёт фоновая задача, а такие
 * задачи до 16.12.2026 под этой ролью молча не работали.
 */

const SECRET = 'special-offers-secret-not-used-anywhere-else'
const DAY = 24 * 60 * 60 * 1000

const SPECIAL = {
  type: 'PROMO_ON_CHECK',
  title: 'Вернитесь завтра',
  limits: { minCheck: 80_000, perGuestQty: 1 },
  reward: {
    kind: 'GIFT_CODE',
    gift: { kind: 'FIXED_OFF', amount: 15_000 },
    validityDays: 2,
    use: { startsInDays: 1, minCheck: 50_000 },
    message: { reminder: true },
  },
}

interface Venue extends MembershipFixture {
  ownerId: string
  owner: string
  till: string
  guest: string
}

let app: INestApplication
let owner: PrismaService
let notices: OfferNoticeService
let sweep: PartnershipSweepService

const telegram = vi.fn<(chatId: string, text: string, button?: { url: string }) => Promise<void>>()
const device = vi.fn<(token: string) => Promise<unknown>>()

const http = () => request(app.getHttpServer() as Server)
const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`]

/** Сотрудник сети: один человек владеет несколькими заведениями. */
const openVenue = async (person: string = randomUUID()): Promise<Venue> => {
  const fixture = await createMembershipFixture(owner)
  const { tenantId } = fixture
  await owner.tenant.update({
    where: { id: tenantId },
    data: {
      brandName: 'Kefir',
      settings: {
        baseEarnRate: 5,
        baseRedeemRate: 50,
        cashierRules: { requireReceiptNumber: false },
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
    data: {
      tenantId,
      staffId: ownerId,
      posUserId: person,
      expiresAt: new Date(Date.now() + DAY),
    },
  })
  await owner.guestIdentity.create({
    data: { guestId: fixture.guestId, provider: 'TELEGRAM', externalId: `tg-${fixture.guestId}` },
  })

  return {
    ...fixture,
    ownerId,
    owner: signAccessToken(
      { tenantId, actorId: ownerId, role: 'OWNER', posOwnerId: person },
      SECRET,
    ),
    till: signAccessToken({ tenantId, actorId: null, role: 'POS_LINK' }, SECRET),
    guest: signGuestToken({ guestId: fixture.guestId }, SECRET),
  }
}

const create = (venue: Venue, body: object = SPECIAL) =>
  http()
    .post('/v1/admin/offers')
    .set(...bearer(venue.owner))
    .send(body)

const pay = async (
  venue: Venue,
  amount: number,
  receiptId: string = randomUUID(),
  redeemRequested = 0,
) => {
  const preview = await http()
    .post('/v1/pos/transactions/preview')
    .set(...bearer(venue.till))
    .send({ membershipId: venue.membershipId, amount, redeemRequested })
    .expect(200)
  return http()
    .post('/v1/pos/transactions/commit')
    .set(...bearer(venue.till))
    .send({ previewId: (preview.body as { previewId: string }).previewId, receiptId })
}

interface Committed {
  transactionId: string
  grantsIssued: Array<{ grantId: string; title: string }>
}

const paid = async (...args: Parameters<typeof pay>): Promise<Committed> => {
  const response = await pay(...args)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body as Committed
}

const grantsOf = async (venue: Venue) =>
  (
    (
      await http()
        .get(`/v1/pos/grants?membershipId=${venue.membershipId}`)
        .set(...bearer(venue.till))
        .expect(200)
    ).body as PosGuestGrants
  ).items

const codeOf = (error: unknown): string =>
  (error as { error?: { code?: string } }).error?.code ?? ''

const redeem = (venue: Venue, code: string, receiptId: string, sums: object = {}) =>
  http()
    .post('/v1/pos/grants/redeem')
    .set(...bearer(venue.till))
    .set('Idempotency-Key', randomUUID())
    .send({ code, receiptId, ...sums })

/** Как будто предложение уже началось. */
const start = async (grantId: string): Promise<void> => {
  await owner.offerGrant.update({
    where: { id: grantId },
    data: { startsAt: new Date(Date.now() - 1000) },
  })
}

const points = async (venue: Venue, amount: number): Promise<void> => {
  await owner.$executeRaw`UPDATE "Membership" SET "pointsBalance" = ${amount} WHERE id = ${venue.membershipId}`
}

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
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
      .useValue({ enabled: true, api: { sendMessage: telegram, sendMessageWithCard: telegram } })
      .overrideProvider(FcmService)
      .useValue({ enabled: true, send: device })
      .compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('v1', { exclude: ['health'] })
    // Порт один на весь файл: параллельные запросы supertest иначе рвут друг друга.
    await app.listen(0)
    notices = moduleRef.get(OfferNoticeService)
    sweep = moduleRef.get(PartnershipSweepService)
  } finally {
    process.env['DATABASE_URL'] = ownerUrl
  }
}, 60_000)

afterAll(async () => {
  await app.close()
  await owner.$disconnect()
})

beforeEach(async () => {
  telegram.mockReset().mockResolvedValue(undefined)
  device.mockReset().mockResolvedValue({ ok: true })
  await owner.offerGrantNotice.updateMany({
    where: { doneAt: null },
    data: { doneAt: new Date(), outcome: 'STALE' },
  })
})

describe('Выдача', () => {
  it('ЧЕК ОТ ПОРОГА — ОДНО ПРЕДЛОЖЕНИЕ НА ЗАВТРА, ПОВТОР ЧЕКА ВТОРОГО НЕ ДАЁТ', async () => {
    const venue = await openVenue()
    await create(venue).expect(201)
    const receipt = randomUUID()

    const first = await paid(venue, 80_000, receipt)
    const again = await paid(venue, 80_000, receipt)

    expect(first.grantsIssued).toHaveLength(1)
    expect(first.grantsIssued[0]?.title).toBe('Скидка ฿150')
    expect(again.grantsIssued.map((g) => g.grantId)).toEqual(
      first.grantsIssued.map((g) => g.grantId),
    )
    const [grant, ...rest] = await grantsOf(venue)
    expect(rest).toEqual([])
    expect(grant).toMatchObject({
      title: 'Скидка ฿150',
      gift: { kind: 'FIXED_OFF', amount: 15_000, minCheck: 50_000 },
      availableNow: false,
      special: true,
    })
    expect(Date.parse(grant?.startsAt ?? '')).toBeGreaterThan(Date.now())
    expect(await owner.offerGrantNotice.count({ where: { guestId: venue.guestId } })).toBe(2)
  })

  it('СЧИТАЕТСЯ УПЛАЧЕННОЕ ДЕНЬГАМИ: чек ฿900, из них ฿150 баллами, — ещё не ฿800', async () => {
    const venue = await openVenue()
    await create(venue).expect(201)
    await points(venue, 15_000)

    expect((await paid(venue, 90_000, randomUUID(), 15_000)).grantsIssued).toEqual([])
    expect((await paid(venue, 79_999)).grantsIssued).toEqual([])
    expect((await paid(venue, 80_000)).grantsIssued).toHaveLength(1)
  })

  it('ЧЕК ОТМЕНИЛИ — ПРЕДЛОЖЕНИЕ ПОГАСЛО, А СЛЕДУЮЩИЙ НАСТОЯЩИЙ ЧЕК ДАЁТ НОВОЕ', async () => {
    const venue = await openVenue()
    await create(venue).expect(201)
    const { transactionId } = await paid(venue, 100_000)

    await http()
      .post(`/v1/pos/transactions/${transactionId}/void`)
      .set(...bearer(venue.till))
      .send({ reason: 'STAFF_ERROR', comment: 'Пробили не тому гостю' })
      .expect(200)

    expect(await grantsOf(venue)).toEqual([])
    expect((await paid(venue, 100_000)).grantsIssued).toHaveLength(1)
  })

  it('лимиты: раз на гостя и всего — при одновременной оплате тоже', async () => {
    const venue = await openVenue()
    const guests = await Promise.all(
      [1, 2, 3, 4].map(() => createMembershipFixture(owner, { tenantId: venue.tenantId })),
    )
    await create(venue, { ...SPECIAL, limits: { minCheck: 80_000, perGuestQty: 1, totalQty: 2 } })

    const issued = await Promise.all(
      guests.map(async (guest) => (await paid({ ...venue, ...guest }, 90_000)).grantsIssued.length),
    )
    expect(issued.reduce((a, b) => a + b, 0)).toBe(2)

    const single = await openVenue()
    await create(single)
    await paid(single, 90_000)
    expect((await paid(single, 90_000)).grantsIssued).toEqual([])
  })
})

describe('Погашение', () => {
  it('ЗАВТРАШНЕЕ СЕГОДНЯ НЕ ГАСИТСЯ; НАЧАЛОСЬ — ГАСИТСЯ ОДИН РАЗ', async () => {
    const venue = await openVenue()
    await create(venue)
    const [issued] = (await paid(venue, 90_000)).grantsIssued
    const [grant] = await grantsOf(venue)
    const code = grant?.code ?? ''

    expect(codeOf((await redeem(venue, code, 'r-early').expect(400)).body)).toBe(
      'GRANT_NOT_STARTED',
    )
    await start(issued?.grantId ?? '')
    expect((await grantsOf(venue))[0]).toMatchObject({ availableNow: true, startsAt: null })
    const receipt = randomUUID()
    await redeem(venue, code, receipt).expect(200)
    await redeem(venue, code, receipt).expect(200)
    expect(codeOf((await redeem(venue, code, randomUUID()).expect(400)).body)).toBe(
      'GRANT_ALREADY_USED',
    )
  })

  it('не в свои часы касса его не применит', async () => {
    const venue = await openVenue()
    const hour = (shift: number): string =>
      `${String((new Date(Date.now() + 7 * 3600_000).getUTCHours() + shift) % 24).padStart(2, '0')}:00`
    await create(venue, {
      ...SPECIAL,
      reward: {
        ...SPECIAL.reward,
        validityDays: 5,
        use: { startsInDays: 0, timeWindow: { from: hour(2), to: hour(4) } },
      },
    }).expect(201)
    const [issued] = (await paid(venue, 90_000)).grantsIssued
    await start(issued?.grantId ?? '')
    const [grant] = await grantsOf(venue)

    expect(grant?.availableNow).toBe(false)
    expect(codeOf((await redeem(venue, grant?.code ?? '', 'r-hours').expect(400)).body)).toBe(
      'GRANT_OUT_OF_WINDOW',
    )
  })

  it('ЧТО-ТО ОДНО: баллы в чеке — предложение не гасится, и наоборот', async () => {
    const venue = await openVenue()
    await create(venue)
    const [issued] = (await paid(venue, 90_000)).grantsIssued
    await start(issued?.grantId ?? '')
    const code = (await grantsOf(venue))[0]?.code ?? ''
    await points(venue, 20_000)

    // Гость раздельного счёта списал баллы — касса дописала к номеру чека «:g2».
    const withPoints = randomUUID()
    await paid(venue, 60_000, `${withPoints}:g2`, 10_000)
    expect(codeOf((await redeem(venue, code, withPoints).expect(400)).body)).toBe(
      'GRANT_WITH_POINTS',
    )

    const withOffer = randomUUID()
    await redeem(venue, code, withOffer).expect(200)
    const refused = await pay(venue, 60_000, `${withOffer}:g1`, 5_000)
    expect(refused.status).toBe(400)
    expect(codeOf(refused.body)).toBe('POINTS_WITH_OFFER')
    // Без баллов тот же чек проводится и начисляет с уплаченного.
    await paid(venue, 60_000, `${withOffer}:g1`)
  })
})

describe('Сообщения гостю', () => {
  it('СРАЗУ ПОСЛЕ ЧЕКА И В ПОСЛЕДНИЙ ДЕНЬ, по одному разу', async () => {
    const venue = await openVenue()
    await create(venue)
    const [issued] = (await paid(venue, 90_000)).grantsIssued

    await notices.tick()
    await notices.tick()

    expect(telegram).toHaveBeenCalledTimes(1)
    const [chat, text] = telegram.mock.calls[0] ?? []
    expect(chat).toBe(`tg-${venue.guestId}`)
    expect(text).toContain('Завтра и послезавтра у вас скидка ฿150 на чек от ฿500')
    // Кода в переписке нет: его можно переслать.
    expect(text).not.toContain((await grantsOf(venue))[0]?.code)

    await owner.offerGrantNotice.updateMany({
      where: { grantId: issued?.grantId ?? '', kind: 'REMINDER' },
      data: { nextAt: new Date(Date.now() - 1000) },
    })
    await notices.tick()
    expect(telegram.mock.calls[1]?.[1]).toContain('Сегодня последний день в Kefir: скидка ฿150')
  })

  it('отменили чек или скидку использовали — молчим', async () => {
    const venue = await openVenue()
    await create(venue)
    const { transactionId } = await paid(venue, 90_000)
    await http()
      .post(`/v1/pos/transactions/${transactionId}/void`)
      .set(...bearer(venue.till))
      .send({ reason: 'STAFF_ERROR', comment: 'Ошибка' })
      .expect(200)

    await notices.tick()
    expect(telegram).not.toHaveBeenCalled()
  })

  it('Telegram не ответил — повторим; закрыл бота — нет', async () => {
    const venue = await openVenue()
    await create(venue)
    const [issued] = (await paid(venue, 90_000)).grantsIssued
    const grantId = issued?.grantId ?? ''
    const state = () =>
      owner.offerGrantNotice.findFirstOrThrow({ where: { grantId, kind: 'ISSUED' } })

    telegram.mockRejectedValueOnce(new Error('timeout'))
    await notices.tick()
    expect((await state()).doneAt).toBeNull()

    await owner.offerGrantNotice.updateMany({
      where: { grantId, kind: 'ISSUED' },
      data: { nextAt: new Date(0) },
    })
    telegram.mockRejectedValueOnce(new Error('Forbidden: bot was blocked by the user'))
    await notices.tick()
    expect((await state()).outcome).toBe('NO_CHANNEL')
  })
})

describe('Кошелёк гостя', () => {
  const wallet = async (venue: Venue, query: string): Promise<GuestWallet> =>
    (
      await http()
        .get(`/v1/guest/wallet${query}`)
        .set(...bearer(venue.guest))
        .expect(200)
    ).body as GuestWallet

  it('КАРТОЧКА — ТОЛЬКО ПО НОВОМУ ЗАПРОСУ; прежние сборки видят обычный подарок с датами', async () => {
    const venue = await openVenue()
    await create(venue)
    await paid(venue, 90_000)

    const [fresh] = (await wallet(venue, '?detail=2&partner=1&offers=1')).vouchers
    expect(fresh?.special?.terms).toBe('На чек от ฿500, завтра и послезавтра')
    expect(fresh?.special?.startsInSec).toBeGreaterThan(0)
    expect(fresh?.special?.endsInSec).toBeGreaterThan(DAY / 1000)

    for (const query of ['', '?detail=1', '?detail=2&partner=1']) {
      const [old] = (await wallet(venue, query)).vouchers
      expect(old).not.toHaveProperty('special')
      expect(old?.title).toBe('Скидка ฿150')
      expect(old?.howTo[0]).toBe('На чек от ฿500, завтра и послезавтра')
    }
  })
})

describe('Владелец', () => {
  const list = async (venue: Venue, query = '?report=1'): Promise<AdminOfferList['items']> =>
    (
      (
        await http()
          .get(`/v1/admin/offers${query}`)
          .set(...bearer(venue.owner))
          .expect(200)
      ).body as AdminOfferList
    ).items

  it('ОТЧЁТ: выдано, использовано, сгорело, отдали и выручка', async () => {
    const venue = await openVenue()
    const guest2 = await createMembershipFixture(owner, { tenantId: venue.tenantId })
    await create(venue)
    const [used] = (await paid(venue, 90_000)).grantsIssued
    const [burnt] = (await paid({ ...venue, ...guest2 }, 90_000)).grantsIssued
    await start(used?.grantId ?? '')
    const code = (await grantsOf(venue))[0]?.code ?? ''
    await redeem(venue, code, 'r-report', { benefit: 15_000, paidTotal: 77_000 }).expect(200)
    // Сгорело час назад: сутки разницы спрятали бы ошибку с часовым поясом базы.
    await owner.offerGrant.update({
      where: { id: burnt?.grantId ?? '' },
      data: { expiresAt: new Date(Date.now() - 3600_000) },
    })

    const [card] = await list(venue)
    expect(card).toMatchObject({
      title: 'Вернитесь завтра',
      issued: 2,
      redeemed: 1,
      report: { active: 0, expired: 1, voided: 0, given: 15_000, revenue: 77_000 },
      rules: { limits: SPECIAL.limits },
    })
    const [plain] = await list(venue, '')
    expect(plain).not.toHaveProperty('report')
    expect(plain).not.toHaveProperty('rules')

    // Чек вернули — предложение снова у гостя, из выручки ушло.
    await http()
      .post(`/v1/pos/grants/${code}/unredeem`)
      .set(...bearer(venue.till))
      .send({ receiptId: 'r-report' })
      .expect(200)
    expect((await list(venue))[0]?.report).toMatchObject({ active: 1, given: 0, revenue: 0 })
  })

  it('НЕСКОЛЬКО СВОИХ ЗАВЕДЕНИЙ — в каждом своя акция; чужое — 404, и нигде ничего', async () => {
    const person = randomUUID()
    const kefir = await openVenue(person)
    const sushi = await openVenue(person)
    const stranger = await openVenue()

    await create(kefir, { ...SPECIAL, buyIn: [kefir.tenantId, sushi.tenantId] }).expect(201)
    expect(await list(kefir)).toHaveLength(1)
    expect(await list(sushi)).toHaveLength(1)
    expect((await paid(sushi, 90_000)).grantsIssued).toHaveLength(1)
    expect(await grantsOf(kefir)).toEqual([])

    await create(kefir, {
      ...SPECIAL,
      buyIn: [kefir.tenantId, sushi.tenantId, stranger.tenantId],
    }).expect(404)
    expect(await list(kefir)).toHaveLength(1)
    expect(await list(sushi)).toHaveLength(1)
    expect(await list(stranger)).toEqual([])
  })

  it('подарок-блюдо — из своей витрины, название и ссылка уходят кассе', async () => {
    const venue = await openVenue()
    const neighbour = await openVenue()
    const dish = (tenantId: string) =>
      owner.catalogItem.create({
        data: { tenantId, name: 'Том-ям', pointsPrice: null },
        select: { id: true },
      })
    const gift = (catalogItemId: string) => ({
      ...SPECIAL,
      reward: {
        ...SPECIAL.reward,
        gift: { kind: 'FREE_ITEM', itemName: 'как-нибудь', catalogItemId },
      },
    })
    const mine = await dish(venue.tenantId)

    await create(venue, gift((await dish(neighbour.tenantId)).id)).expect(400)
    await create(venue, gift(mine.id)).expect(201)
    await paid(venue, 90_000)

    expect((await grantsOf(venue))[0]).toMatchObject({
      title: 'Том-ям в подарок',
      gift: { kind: 'FREE_ITEM', itemName: 'Том-ям', rewardId: mine.id, minCheck: 50_000 },
    })

    // Блюдо без цены в баллах касса видит только по новому запросу.
    const items = async (query: string): Promise<unknown[]> =>
      (
        (
          await http()
            .get(`/v1/pos/rewards/catalog${query}`)
            .set(...bearer(venue.till))
            .expect(200)
        ).body as { items: unknown[] }
      ).items
    expect(await items('')).toEqual([])
    expect(await items('?all=1')).toHaveLength(1)
  })

  it('менеджеру заводить нельзя', async () => {
    const venue = await openVenue()
    const { id: actorId } = await owner.staff.create({
      data: { tenantId: venue.tenantId, role: 'MANAGER', displayName: 'Менеджер' },
      select: { id: true },
    })
    const manager = signAccessToken({ tenantId: venue.tenantId, actorId, role: 'MANAGER' }, SECRET)
    await create({ ...venue, owner: manager }).expect(403)
  })
})

describe('Купил в одном — скидка в другом', () => {
  /** Kefir и ThaiNuki одного владельца; гость состоит только в Kefir. */
  const pair = async () => {
    const person = randomUUID()
    const kefir = await openVenue(person)
    const sushi = await openVenue(person)
    await owner.tenant.update({ where: { id: sushi.tenantId }, data: { brandName: 'ThaiNuki' } })
    return { kefir, sushi }
  }
  const list = async (venue: Venue): Promise<AdminOfferList['items']> =>
    (
      (
        await http()
          .get('/v1/admin/offers?report=1')
          .set(...bearer(venue.owner))
          .expect(200)
      ).body as AdminOfferList
    ).items
  const given = (venue: Venue, guestId: string) =>
    owner.offerGrant.findMany({ where: { tenantId: venue.tenantId, guestId } })
  /** Гость показал карту в другом заведении — касса его приняла. */
  const arrive = async (venue: Venue, guest: Venue): Promise<Venue> => {
    const qr = await http()
      .get('/v1/guest/qr-token')
      .set(...bearer(guest.guest))
      .expect(200)
    const found = await http()
      .get(`/v1/pos/guest?token=${encodeURIComponent((qr.body as { token: string }).token)}`)
      .set(...bearer(venue.till))
    expect(found.status, JSON.stringify(found.body)).toBe(200)
    return {
      ...venue,
      guestId: guest.guestId,
      membershipId: (found.body as { membershipId: string }).membershipId,
    }
  }

  it('ЧЕК В KEFIR — СКИДКА В THAINUKI: один раз, с днями и сообщением про оба заведения', async () => {
    const { kefir, sushi } = await pair()
    await create(kefir, { ...SPECIAL, validIn: sushi.tenantId }).expect(201)
    const { grantsIssued } = await paid(kefir, 90_000)
    expect(grantsIssued).toEqual([])

    await sweep.tick()
    await sweep.tick()

    const [grant, ...rest] = await given(sushi, kefir.guestId)
    expect(rest).toEqual([])
    expect(grant?.startsAt?.getTime()).toBeGreaterThan(Date.now())
    await notices.tick()
    expect(telegram).toHaveBeenCalledTimes(1)
    expect(telegram.mock.calls[0]?.[1]).toContain(
      'были в Kefir! 🎁\nЗавтра и послезавтра у вас скидка ฿150 в ThaiNuki на чек от ฿500',
    )
  })

  it('СКИДКА ГАСИТСЯ ПО КАРТЕ В THAINUKI, А О ЧЕКЕ В KEFIR ТАМ НЕ УЗНАЮТ', async () => {
    const { kefir, sushi } = await pair()
    await create(kefir, { ...SPECIAL, validIn: sushi.tenantId }).expect(201)
    await paid(kefir, 90_000)
    await sweep.tick()
    const [grant] = await given(sushi, kefir.guestId)
    await start(grant?.id ?? '')

    // До прихода гость в ThaiNuki не состоит, и список гостей его не показывает.
    const guests = async (): Promise<string> =>
      (
        await http()
          .get('/v1/admin/guests')
          .set(...bearer(sushi.owner))
          .expect(200)
      ).text
    expect(await guests()).not.toContain(kefir.guestId)

    const there = await arrive(sushi, kefir)
    const [seen] = await grantsOf(there)
    expect(seen).toMatchObject({ special: true, availableNow: true, title: 'Скидка ฿150' })
    expect(JSON.stringify(seen)).not.toContain('Kefir')
    await redeem(there, seen?.code ?? '', 'r-cross', {
      benefit: 15_000,
      paidTotal: 45_000,
    }).expect(200)
    await paid(there, 45_000, 'r-cross')
    await paid(there, 30_000)

    // Обоим заведениям владельца — одна карточка с маршрутом и отчётом.
    for (const venue of [kefir, sushi]) {
      const [card, ...others] = await list(venue)
      expect(others).toEqual([])
      expect(card).toMatchObject({
        title: 'Вернитесь завтра',
        partner: null,
        flow: { buyIn: 'Kefir', validIn: 'ThaiNuki' },
        issued: 1,
        redeemed: 1,
        report: { revenue: 45_000, crossed: { guests: 1, newcomers: 1, spent: 75_000 } },
      })
    }
  })

  it('чек отменили — скидка в соседнем гаснет; отменили до разбора — не выдаётся', async () => {
    const { kefir, sushi } = await pair()
    await create(kefir, { ...SPECIAL, validIn: sushi.tenantId }).expect(201)
    const cancel = async (transactionId: string) =>
      http()
        .post(`/v1/pos/transactions/${transactionId}/void`)
        .set(...bearer(kefir.till))
        .send({ reason: 'STAFF_ERROR', comment: 'Ошибка' })
        .expect(200)

    const first = await paid(kefir, 90_000)
    await sweep.tick()
    await cancel(first.transactionId)
    expect((await given(sushi, kefir.guestId)).map((grant) => grant.state)).toEqual(['VOID'])

    const second = await paid(kefir, 90_000)
    await cancel(second.transactionId)
    await sweep.tick()
    expect(await given(sushi, kefir.guestId)).toHaveLength(1)
  })

  it('ниже порога и чек до запуска — ничего; пауза и «Продолжить» — из любого из двух заведений', async () => {
    const { kefir, sushi } = await pair()
    await paid(kefir, 90_000)
    const created = await create(kefir, { ...SPECIAL, validIn: sushi.tenantId }).expect(201)
    const { id } = created.body as { id: string }
    await paid(kefir, 79_000)
    await sweep.tick()
    expect(await given(sushi, kefir.guestId)).toEqual([])

    const act = (venue: Venue, action: string) =>
      http()
        .post(`/v1/admin/offers/${id}/${action}`)
        .set(...bearer(venue.owner))
        .expect(200)
    await act(kefir, 'pause')
    await paid(kefir, 90_000)
    await sweep.tick()
    expect(await given(sushi, kefir.guestId)).toEqual([])
    expect((await list(sushi))[0]).toMatchObject({ status: 'PAUSED', actions: { publish: true } })

    await act(sushi, 'publish')
    await paid(kefir, 90_000)
    await sweep.tick()
    expect(await given(sushi, kefir.guestId)).toHaveLength(1)
  })

  it('ЧУЖОЕ ЗАВЕДЕНИЕ НЕ ВЫБРАТЬ, а чужой владелец предложения не видит и не остановит', async () => {
    const { kefir, sushi } = await pair()
    const stranger = await openVenue()
    await create(kefir, { ...SPECIAL, validIn: stranger.tenantId }).expect(404)
    const { id } = (await create(kefir, { ...SPECIAL, validIn: sushi.tenantId }).expect(201))
      .body as { id: string }

    expect(await list(stranger)).toEqual([])
    await http()
      .post(`/v1/admin/offers/${id}/end`)
      .set(...bearer(stranger.owner))
      .expect(404)
  })

  it('несколько мест покупки — одно место скидки; блюдо — из витрины того, кто дарит', async () => {
    const { kefir, sushi } = await pair()
    const dish = await owner.catalogItem.create({
      data: { tenantId: sushi.tenantId, name: 'Том-ям' },
      select: { id: true },
    })
    const venues = await http()
      .get('/v1/admin/offers/venues')
      .set(...bearer(kefir.owner))
      .expect(200)
    expect((venues.body as { items: unknown[] }).items).toEqual(
      expect.arrayContaining([
        { tenantId: kefir.tenantId, brandName: 'Kefir', current: true, dishes: [] },
        {
          tenantId: sushi.tenantId,
          brandName: 'ThaiNuki',
          current: false,
          dishes: [{ id: dish.id, name: 'Том-ям' }],
        },
      ]),
    )

    await create(kefir, {
      ...SPECIAL,
      buyIn: [kefir.tenantId, sushi.tenantId],
      validIn: sushi.tenantId,
      reward: {
        ...SPECIAL.reward,
        gift: { kind: 'FREE_ITEM', itemName: 'x', catalogItemId: dish.id },
      },
    }).expect(201)

    await paid(kefir, 90_000)
    await sweep.tick()
    expect(await given(sushi, kefir.guestId)).toHaveLength(1)
    expect((await paid(sushi, 90_000)).grantsIssued).toHaveLength(1)
    expect(await owner.offer.count({ where: { tenantId: kefir.tenantId } })).toBe(0)
  })
})

describe('Прежние акции', () => {
  it('ПРОМОКОД ЗА ЧЕК БЕЗ УСЛОВИЙ ИСПОЛЬЗОВАНИЯ РАБОТАЕТ КАК РАНЬШЕ: порог до баллов, сообщения нет', async () => {
    const venue = await openVenue()
    await create(venue, {
      ...SPECIAL,
      title: 'Вернём 200 ฿',
      reward: {
        kind: 'GIFT_CODE',
        gift: { kind: 'FIXED_OFF', amount: 20_000 },
        validityDays: 1,
      },
    }).expect(201)
    await points(venue, 15_000)

    expect((await paid(venue, 90_000, randomUUID(), 15_000)).grantsIssued).toHaveLength(1)
    const [grant] = await grantsOf(venue)
    expect(grant).toMatchObject({ availableNow: true, special: false, startsAt: null })
    expect(await owner.offerGrantNotice.count({ where: { guestId: venue.guestId } })).toBe(0)
  })
})
