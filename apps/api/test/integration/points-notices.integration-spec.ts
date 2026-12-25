import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { zonedMoment } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { localDay } from '../../src/common/time/local-day'
import { LedgerService } from '../../src/core/ledger.service'
import { PrismaService } from '../../src/core/prisma.service'
import { FcmService } from '../../src/identity/fcm.service'
import { PointsNoticeService } from '../../src/identity/points-notice.service'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'

import { createMembershipFixture, type MembershipFixture } from './ledger-test-context'

/**
 * Личные сообщения о баллах и подарках. docs/02, раздел 5.6.15.
 *
 * Приложение поднято под РОЛЬЮ ПРИЛОЖЕНИЯ, как в бою: фоновая задача без контура видит под ней
 * ноль строк. Telegram и Firebase подменены — наружу не уходит ничего.
 */

const SECRET = 'points-notices-secret-not-used-anywhere-else'
const TZ = 'Asia/Bangkok'

interface Venue extends MembershipFixture {
  owner: string
  till: string
  guest: string
}

type Send = (
  chatId: string,
  text: string,
  button?: { url: string } | { silent?: boolean },
  options?: { silent?: boolean },
) => Promise<number>

let app: INestApplication
let owner: PrismaService
let notices: PointsNoticeService
let ledger: LedgerService

const telegram = vi.fn<Send>()
const device = vi.fn<(token: string, payload: unknown) => Promise<unknown>>()

const http = () => request(app.getHttpServer() as Server)
const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`]
const today = (): string => localDay(TZ, new Date()).toISOString().slice(0, 10)
const NOON = (): Date => zonedMoment(today(), 12 * 60, TZ)
const NIGHT = (): Date => zonedMoment(today(), 60, TZ)

const openVenue = async (options: { telegram?: boolean; tenantId?: string } = {}) => {
  const fixture = await createMembershipFixture(
    owner,
    options.tenantId === undefined ? {} : { tenantId: options.tenantId },
  )
  const { tenantId, guestId } = fixture
  if (options.tenantId === undefined) {
    await owner.tenant.update({
      where: { id: tenantId },
      data: {
        brandName: 'Kefir',
        settings: {
          baseEarnRate: 5,
          baseRedeemRate: 50,
          cashierRules: { requireReceiptNumber: false },
          welcomeBonus: { enabled: true, amount: 10_000, trigger: 'ON_FIRST_PURCHASE' },
        },
      },
    })
  }
  if (options.telegram !== false) {
    await owner.guestIdentity.create({
      data: { guestId, provider: 'TELEGRAM', externalId: `tg-${guestId}` },
    })
  }

  return {
    ...fixture,
    owner: signAccessToken({ tenantId, actorId: null, role: 'OWNER' }, SECRET),
    till: signAccessToken({ tenantId, actorId: null, role: 'POS_LINK' }, SECRET),
    guest: signGuestToken({ guestId }, SECRET),
  } satisfies Venue
}

const adjust = async (venue: Venue, amount: number, key: string = randomUUID()) =>
  (
    await http()
      .post(`/v1/admin/guests/${venue.guestId}/points`)
      .set(...bearer(venue.owner))
      .set('Idempotency-Key', key)
      .send({ amount, reason: 'Не начислили за визит' })
      .expect(201)
  ).body as { notice?: string }

const gift = async (venue: Venue, key: string = randomUUID()) =>
  (
    await http()
      .post(`/v1/admin/guests/${venue.guestId}/gifts`)
      .set(...bearer(venue.owner))
      .set('Idempotency-Key', key)
      .send({ title: 'Десерт', reason: 'LONG_WAIT', validityDays: 14 })
      .expect(201)
  ).body as { grantId: string; notice?: string }

const pay = async (venue: Venue, amount: number, redeemRequested = 0, receiptId = randomUUID()) => {
  const preview = await http()
    .post('/v1/pos/transactions/preview')
    .set(...bearer(venue.till))
    .send({ membershipId: venue.membershipId, amount, redeemRequested })
    .expect(200)
  const committed = await http()
    .post('/v1/pos/transactions/commit')
    .set(...bearer(venue.till))
    .send({ previewId: (preview.body as { previewId: string }).previewId, receiptId })
  expect(committed.status, JSON.stringify(committed.body)).toBe(200)
  return (committed.body as { transactionId: string }).transactionId
}

/** Как будто время ожидания прошло. */
const ripen = async (venue: { tenantId: string }): Promise<void> => {
  await owner.guestPointsNotice.updateMany({
    where: { tenantId: venue.tenantId, doneAt: null },
    data: { nextAt: new Date(Date.now() - 1_000) },
  })
}

const deliver = async (venue: { tenantId: string }, now: Date = NOON()): Promise<number> => {
  await ripen(venue)
  return notices.tick(now)
}

const texts = (): string[] => telegram.mock.calls.map(([, text]) => text)
const outcomes = async (venue: { tenantId: string }) =>
  (
    await owner.guestPointsNotice.findMany({
      where: { tenantId: venue.tenantId },
      orderBy: { createdAt: 'asc' },
      select: { outcome: true },
    })
  ).map((row) => row.outcome)

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  process.env['GUEST_APP_URL'] = 'https://guest.test'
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
    await app.listen(0)
    notices = moduleRef.get(PointsNoticeService)
    ledger = moduleRef.get(LedgerService)
  } finally {
    process.env['DATABASE_URL'] = ownerUrl
  }
}, 60_000)

afterAll(async () => {
  await app.close()
  await owner.$disconnect()
})

beforeEach(async () => {
  telegram.mockReset().mockResolvedValue(1)
  device.mockReset().mockResolvedValue({ ok: true })
  await owner.guestPointsNotice.updateMany({
    where: { doneAt: null },
    data: { doneAt: new Date(), outcome: 'STALE' },
  })
})

describe('Ручная правка', () => {
  it('НАЧИСЛИЛИ И СПИСАЛИ — ГОСТЬ УЗНАЁТ СКОЛЬКО, ГДЕ И СКОЛЬКО СТАЛО; ПРИЧИНА НЕ УХОДИТ', async () => {
    const venue = await openVenue()

    expect((await adjust(venue, 10_000)).notice).toBe('WILL_SEND')
    // Ждать нечего: созрело сразу.
    expect(await notices.tick(NOON())).toBe(1)
    await adjust(venue, -4_000)
    expect(await notices.tick(NOON())).toBe(1)

    expect(texts()).toEqual([
      'Kefir\nВам начислили 100 баллов.\nНа карте BonusOK теперь 100 баллов.',
      'Kefir\nС вашей карты списали 40 баллов.\nНа карте BonusOK теперь 60 баллов.',
    ])
    expect(texts().join()).not.toContain('Не начислили')
    expect(telegram.mock.calls[0]?.[2]).toMatchObject({ text: 'Открыть карту' })
    expect(telegram.mock.calls[0]?.[3]).toBeUndefined()
  })

  it('ПОВТОР ЗАПРОСА И ДВА СЕРВЕРА — ОДНО СООБЩЕНИЕ', async () => {
    const venue = await openVenue()
    const key = randomUUID()
    await adjust(venue, 10_000, key)
    await adjust(venue, 10_000, key)

    await ripen(venue)
    await Promise.all([notices.tick(NOON()), notices.tick(NOON()), notices.tick(NOON())])
    await notices.tick(NOON())

    expect(telegram).toHaveBeenCalledTimes(1)
  })

  it('СБОЙ СЕТИ — ПОВТОРЯЕМ, ПОСЛЕ ПЯТОЙ ПОПЫТКИ СДАЁМСЯ', async () => {
    const venue = await openVenue()
    await adjust(venue, 10_000)
    telegram.mockRejectedValueOnce(new Error('fetch failed'))

    expect(await deliver(venue)).toBe(0)
    // Взятое отложено: сразу второй раз не уходит.
    expect(await notices.tick(NOON())).toBe(0)
    expect(await deliver(venue)).toBe(1)
    expect(await outcomes(venue)).toEqual(['SENT'])

    telegram.mockRejectedValue(new Error('fetch failed'))
    await adjust(venue, 100)
    for (let attempt = 0; attempt < 7; attempt += 1) {
      await deliver(venue)
    }
    expect(await outcomes(venue)).toEqual(['SENT', 'FAILED'])
    expect(telegram).toHaveBeenCalledTimes(2 + 5)
  })

  it('ГОСТЬ ЗАКРЫЛ БОТА — МОЛЧИМ БЕЗ ПОВТОРОВ, А ВЛАДЕЛЕЦ ВИДИТ «НЕКУДА НАПИСАТЬ»', async () => {
    const venue = await openVenue()
    telegram.mockRejectedValue(new Error('Forbidden: bot was blocked by the user'))
    await adjust(venue, 10_000)
    await deliver(venue)
    await deliver(venue)

    expect(telegram).toHaveBeenCalledTimes(1)
    expect(await outcomes(venue)).toEqual(['NO_CHANNEL'])
    expect((await adjust(venue, 100)).notice).toBe('NO_CHANNEL')
  })

  it('нет ни Telegram, ни приложения — некуда написать; есть приложение — придёт туда', async () => {
    const venue = await openVenue({ telegram: false })
    expect((await adjust(venue, 10_000)).notice).toBe('NO_CHANNEL')
    await deliver(venue)
    expect(await outcomes(venue)).toEqual(['NO_CHANNEL'])

    await http()
      .post('/v1/guest/push/device')
      .set(...bearer(venue.guest))
      .send({ token: `device-token-${randomUUID()}-${randomUUID()}` })
      .expect(201)
    expect((await adjust(venue, 100)).notice).toBe('WILL_SEND')
    await deliver(venue)

    expect(telegram).not.toHaveBeenCalled()
    expect(device).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(device.mock.calls[0])).toContain(`/?venue=${venue.tenantId}`)
    expect(await outcomes(venue)).toEqual(['NO_CHANNEL', 'SENT'])
  })

  it('ПОДКЛЮЧИЛ TELEGRAM ПОСЛЕ ОТКАЗА — ВЛАДЕЛЕЦ ВИДИТ «ПОЛУЧИТ СООБЩЕНИЕ»', async () => {
    const venue = await openVenue({ telegram: false })
    await adjust(venue, 10_000)
    await deliver(venue)
    expect(await outcomes(venue)).toEqual(['NO_CHANNEL'])

    await owner.guestIdentity.create({
      data: { guestId: venue.guestId, provider: 'TELEGRAM', externalId: `tg-${venue.guestId}` },
    })
    expect((await adjust(venue, 100)).notice).toBe('WILL_SEND')
    await deliver(venue)
    expect(telegram).toHaveBeenCalledTimes(1)
  })

  it('НОЧЬЮ — БЕЗ ЗВУКА В TELEGRAM; У КОГО ТОЛЬКО ПРИЛОЖЕНИЕ — УТРОМ', async () => {
    const venue = await openVenue()
    await adjust(venue, 10_000)
    await deliver(venue, NIGHT())
    expect(telegram.mock.calls[0]?.[3]).toEqual({ silent: true })
    expect(device).not.toHaveBeenCalled()

    const appOnly = await openVenue({ telegram: false })
    await http()
      .post('/v1/guest/push/device')
      .set(...bearer(appOnly.guest))
      .send({ token: `device-token-${randomUUID()}-${randomUUID()}` })
      .expect(201)
    await adjust(appOnly, 10_000)
    await deliver(appOnly, NIGHT())
    expect(device).not.toHaveBeenCalled()
    const waiting = await owner.guestPointsNotice.findFirstOrThrow({
      where: { tenantId: appOnly.tenantId },
    })
    expect(waiting).toMatchObject({ doneAt: null, attempts: 0 })
    expect(waiting.nextAt).toEqual(zonedMoment(today(), 9 * 60, TZ))

    await deliver(appOnly)
    expect(device).toHaveBeenCalledTimes(1)
  })

  it('язык гостя', async () => {
    const venue = await openVenue()
    await owner.guest.update({ where: { id: venue.guestId }, data: { locale: 'en' } })
    await adjust(venue, 100)
    await deliver(venue)
    expect(texts()).toEqual(['Kefir\nYou received 1 point.\nYour BonusOK balance is now 1 point.'])
  })
})

describe('Гость выключил сообщения', () => {
  it('НАСТРОЙКА СОХРАНЯЕТСЯ, СООБЩЕНИЯ НЕ УХОДЯТ, ВЛАДЕЛЕЦ ЭТО ВИДИТ', async () => {
    const venue = await openVenue()
    const url = '/v1/guest/me/notices'

    expect(
      (
        await http()
          .get(url)
          .set(...bearer(venue.guest))
          .expect(200)
      ).body,
    ).toEqual({
      points: true,
    })
    await http()
      .put(url)
      .set(...bearer(venue.guest))
      .send({ points: 'no' })
      .expect(400)
    await http().put(url).send({ points: false }).expect(401)
    await http()
      .put(url)
      .set(...bearer(venue.guest))
      .send({ points: false })
      .expect(200)
    expect(
      (
        await http()
          .get(url)
          .set(...bearer(venue.guest))
      ).body,
    ).toEqual({ points: false })

    expect((await adjust(venue, 10_000)).notice).toBe('MUTED')
    expect((await gift(venue)).notice).toBe('MUTED')
    await deliver(venue)

    expect(telegram).not.toHaveBeenCalled()
    expect(await outcomes(venue)).toEqual(['MUTED', 'MUTED'])
  })
})

describe('Чек', () => {
  it('ОДНО СООБЩЕНИЕ НА ЧЕК: НАЧИСЛЕНО, СПИСАНО, ПРИВЕТСТВЕННЫЕ И СКОЛЬКО СТАЛО', async () => {
    const venue = await openVenue()
    await adjust(venue, 10_000)
    await deliver(venue)
    telegram.mockClear()

    const receipt = randomUUID()
    await pay(venue, 20_000, 5_000, receipt)
    // Чек ещё собирается: сообщение не торопится.
    expect(await notices.tick(NOON())).toBe(0)
    expect(await deliver(venue)).toBe(1)

    expect(texts()).toHaveLength(1)
    expect(texts()[0]).toMatch(
      /^Kefir\nСпасибо за покупку!\nНачислено: [\d,]+ балл\S*\nСписано: 50 баллов\nПриветственный подарок: 100 баллов\nНа карте BonusOK теперь /,
    )
  })

  it('чек ночью — со звуком: гость только что стоял у кассы', async () => {
    const venue = await openVenue()
    await pay(venue, 20_000)
    await deliver(venue, NIGHT())
    expect(telegram.mock.calls[0]?.[3]).toBeUndefined()
  })

  it('ВОЗВРАТ — ОТДЕЛЬНОЕ СООБЩЕНИЕ; ОТМЕНА СРАЗУ ПОСЛЕ ОПЛАТЫ — НИ ОДНОГО', async () => {
    const venue = await openVenue()
    const cancel = async (id: string) =>
      http()
        .post(`/v1/pos/transactions/${id}/void`)
        .set(...bearer(venue.till))
        .send({ reason: 'WRONG_AMOUNT', comment: 'Ошиблись суммой' })

    const first = await pay(venue, 20_000)
    await deliver(venue)
    const voided = await cancel(first)
    expect(voided.status, JSON.stringify(voided.body)).toBeLessThan(300)
    await deliver(venue)
    expect(texts()).toHaveLength(2)
    expect(texts()[1]).toBe(
      'Kefir\nВозврат по чеку.\nСняли начисленное за покупку: 110 баллов\nНа карте BonusOK теперь 0 баллов.',
    )

    telegram.mockClear()
    await cancel(await pay(venue, 20_000))
    await deliver(venue)
    expect(telegram).not.toHaveBeenCalled()
  })
})

describe('Подарок', () => {
  it('ЧТО, ДО КАКОГО ЧИСЛА И КАК ПОЛУЧИТЬ; ПОВТОР ЗАПРОСА ВТОРОГО НЕ ШЛЁТ', async () => {
    const venue = await openVenue()
    const key = randomUUID()
    expect((await gift(venue, key)).notice).toBe('WILL_SEND')
    await gift(venue, key)
    await deliver(venue)

    expect(texts()).toHaveLength(1)
    expect(texts()[0]).toMatch(
      /^Kefir\nВам подарок: «Десерт»\.\nДействует до \d+ \S+\.\nОткройте «Подарки» в BonusOK и покажите код/,
    )
  })

  it('подарок отозвали раньше отправки — молчим', async () => {
    const venue = await openVenue()
    const { grantId } = await gift(venue)
    await owner.offerGrant.update({ where: { id: grantId }, data: { state: 'VOID' } })
    await deliver(venue)

    expect(telegram).not.toHaveBeenCalled()
    expect(await outcomes(venue)).toEqual(['STALE'])
  })
})

describe('Друзья, рассылка и сеть', () => {
  const grant = (venue: Venue, amount: number, fields: object) =>
    ledger.grant(
      {
        membershipId: venue.membershipId,
        amount,
        idempotencyKey: randomUUID(),
        source: 'SYSTEM',
        actorType: 'SYSTEM',
        ...fields,
      },
      venue.scope,
    )

  it('ПРОЦЕНТЫ С ПОКУПОК ДРУЗЕЙ ЖДУТ ОДИННАДЦАТИ УТРА И ПРИХОДЯТ ОДНОЙ СВОДКОЙ', async () => {
    const venue = await openVenue()
    for (const amount of [300, 450, 250]) {
      await grant(venue, amount, {
        idempotencyKey: `referral-share:${randomUUID()}:r:1`,
        refType: 'referral',
        refId: randomUUID(),
      })
    }
    const rows = await owner.guestPointsNotice.findMany({ where: { tenantId: venue.tenantId } })
    expect(new Set(rows.map((row) => row.nextAt.toISOString().slice(11, 16)))).toEqual(
      new Set(['04:00']),
    )
    expect(await notices.tick(NOON())).toBe(0)

    expect(await deliver(venue)).toBe(1)
    expect(texts()).toEqual([
      'Kefir\nПокупки ваших друзей принесли вам 10 баллов за сутки.\nНа карте BonusOK теперь 10 баллов.',
    ])
  })

  it('баллы рассылки и общего промокода в очередь не попадают', async () => {
    const venue = await openVenue()
    await grant(venue, 5_000, { refType: 'promo', refId: randomUUID() })
    expect(await outcomes(venue)).toEqual([])
  })

  it('ЗАВЕДЕНИЕ В СЕТИ — ОБЩИЙ БАЛАНС И ВСЕ ЗАВЕДЕНИЯ, ГДЕ ОН ДЕЙСТВУЕТ', async () => {
    const venue = await openVenue()
    const other = await openVenue()
    const network = randomUUID()
    await owner.tenant.updateMany({
      where: { id: { in: [venue.tenantId, other.tenantId] } },
      data: { pointsNetworkId: network },
    })
    await owner.tenant.update({ where: { id: other.tenantId }, data: { brandName: 'ThaiNuki' } })
    const second = await owner.membership.create({
      data: { tenantId: other.tenantId, guestId: venue.guestId },
    })
    await grant({ ...venue, membershipId: second.id, scope: other.scope }, 20_000, {})
    await adjust(venue, 10_000)
    await deliver(venue)

    expect(texts()[0]).toBe(
      'Kefir\nВам начислили 100 баллов.\nНа карте BonusOK теперь 300 баллов.\nДействуют в Kefir и ThaiNuki.',
    )
  })

  it('СКЛЕЕННАЯ КАРТА — ПИШЕМ ТОМУ, КТО С НЕЙ ХОДИТ', async () => {
    const old = await openVenue({ telegram: false })
    const main = await openVenue({ tenantId: old.tenantId })
    await adjust(old, 10_000)
    await owner.membership.update({
      where: { id: old.membershipId },
      data: { mergedIntoId: main.membershipId },
    })
    await deliver(old)
    expect(telegram.mock.calls[0]?.[0]).toBe(`tg-${main.guestId}`)
  })
})

describe('Старое', () => {
  it('ПРОШЛЫЕ ОПЕРАЦИИ НЕ РАССЫЛАЮТСЯ, А СУТКИ ПРОЛЕЖАВШЕЕ — МОЛЧИМ', async () => {
    const venue = await openVenue()
    await adjust(venue, 10_000)
    // Как до обновления: запись в журнале есть, строки очереди нет.
    await owner.guestPointsNotice.deleteMany({ where: { tenantId: venue.tenantId } })
    expect(await deliver(venue)).toBe(0)

    await adjust(venue, 100)
    await owner.guestPointsNotice.updateMany({
      where: { tenantId: venue.tenantId },
      data: { createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000) },
    })
    await deliver(venue)
    expect(telegram).not.toHaveBeenCalled()
    expect(await outcomes(venue)).toEqual(['STALE'])
  })
})
