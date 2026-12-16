import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { GuestOrders, SiteOrderInput } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppModule } from '../../src/app.module'
import { hashSecret } from '../../src/common/crypto/hash-secret'
import { signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import { FcmService } from '../../src/identity/fcm.service'
import { OrderNoticeService } from '../../src/identity/order-notice.service'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'
import { newSiteKey } from '../../src/integrations/site-key'

import { createMembershipFixture, type MembershipFixture } from './ledger-test-context'

/**
 * Заказы гостя: сайт присылает снимок → гость видит его в «Моих заказах» и получает
 * новость в Telegram и в приложение. docs/02, раздел 5.6.12.
 *
 * ПРИЛОЖЕНИЕ ЗДЕСЬ ХОДИТ В БАЗУ РОЛЬЮ positive_app, как в бою. Под владельцем базы
 * политики молчат, и отправка, которая в бою не видит ни одной строки, была бы зелёной.
 */

const SECRET = 'guest-orders-secret-not-used-anywhere-else'

let app: INestApplication
let owner: PrismaService
let notices: OrderNoticeService
let guest: MembershipFixture
let other: MembershipFixture
let siteKey: string
let number = 9000

const sendTelegram = vi.fn<(chatId: string, text: string) => Promise<void>>()
const sendFcm = vi.fn<(token: string) => Promise<unknown>>()

const server = (): Server => app.getHttpServer() as Server
const token = (who: MembershipFixture): string => signGuestToken({ guestId: who.guestId }, SECRET)

const snapshot = (patch: Partial<SiteOrderInput> = {}): SiteOrderInput => ({
  membershipId: guest.membershipId,
  number,
  asOf: new Date().toISOString(),
  status: 'NEW',
  needsReply: false,
  paid: false,
  total: 69000,
  items: [{ name: 'Борщ', qty: 2 }],
  service: 'DELIVERY',
  prepMinutes: null,
  placedAt: new Date().toISOString(),
  dueAt: null,
  staffMessageAt: null,
  ...patch,
})

const send = (body: object, key: string | null = siteKey): request.Test => {
  const call = request(server()).post('/v1/integrations/site/orders')
  return (key === null ? call : call.set('Authorization', `Bearer ${key}`)).send(body)
}

const myOrders = async (who = guest, query = ''): Promise<GuestOrders> => {
  const response = await request(server())
    .get(`/v1/guest/orders${query}`)
    .set('Authorization', `Bearer ${token(who)}`)
    .expect(200)
  return response.body as GuestOrders
}

const kindsOf = async (orderNumber = number): Promise<string[]> =>
  (
    await owner.guestOrderNotice.findMany({
      where: { order: { number: orderNumber, guestId: guest.guestId } },
      orderBy: { createdAt: 'asc' },
      select: { kind: true },
    })
  ).map((row) => row.kind)

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  const ownerUrl = process.env['DATABASE_URL']
  const appUrl = process.env['DATABASE_URL_TEST_APP_ROLE']
  if (appUrl === undefined) {
    throw new Error('Нужна DATABASE_URL_TEST_APP_ROLE: без роли приложения тест проверяет не то')
  }

  // Данные заводит владелец, приложение поднимается под своей ролью.
  owner = new PrismaService()
  process.env['DATABASE_URL'] = appUrl
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TelegramBotService)
      .useValue({
        enabled: true,
        api: { sendMessage: sendTelegram, sendMessageWithCard: sendTelegram },
      })
      .overrideProvider(FcmService)
      .useValue({ enabled: true, send: sendFcm })
      .compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('v1', { exclude: ['health'] })
    await app.init()
    notices = moduleRef.get(OrderNoticeService)
  } finally {
    process.env['DATABASE_URL'] = ownerUrl
  }

  guest = await createMembershipFixture(owner)
  other = await createMembershipFixture(owner)
  await owner.tenant.update({
    where: { id: guest.tenantId },
    data: {
      brandName: 'Kefir',
      settings: { ordering: { mode: 'EXTERNAL_LINK', url: 'https://kefir.example' } },
    },
  })
  await owner.guestIdentity.create({
    data: { guestId: guest.guestId, provider: 'TELEGRAM', externalId: `tg-${guest.guestId}` },
  })
  siteKey = newSiteKey()
  await owner.siteKey.create({
    data: {
      name: `site-${randomUUID()}`,
      keyHash: hashSecret(siteKey),
      tenantIds: [guest.tenantId],
    },
  })
}, 60_000)

afterAll(async () => {
  await app.close()
  await owner.$disconnect()
})

beforeEach(async () => {
  number += 1
  // Чужие новости (соседние файлы, прошлый тест) проходу не мешают.
  await owner.guestOrderNotice.updateMany({
    where: { doneAt: null },
    data: { doneAt: new Date(), outcome: 'STALE' },
  })
  sendTelegram.mockReset().mockResolvedValue(undefined)
  sendFcm.mockReset().mockResolvedValue({ ok: true })
})

describe('Сайт присылает заказ', () => {
  it('гость видит его у себя: статус, оплата, состав, сайт заведения', async () => {
    await send(snapshot()).expect(200, { ok: true })
    await send(snapshot({ status: 'COOKING', paid: true, prepMinutes: 30 })).expect(200)

    const mine = (await myOrders()).items.find((order) => order.number === number)
    expect(mine).toMatchObject({
      tenantId: guest.tenantId,
      venue: 'Kefir',
      orderUrl: 'https://kefir.example',
      status: 'COOKING',
      paid: true,
      total: 69000,
      items: [{ name: 'Борщ', qty: 2 }],
      prepMinutes: 30,
    })
  })

  it('ЧУЖОЙ ГОСТЬ заказа не видит', async () => {
    await send(snapshot()).expect(200)
    expect((await myOrders(other)).items).toEqual([])
  })

  it('ЧУЖОЕ ЗАВЕДЕНИЕ: участие не из списка ключа — 404, заказ не заводится', async () => {
    await send(snapshot({ membershipId: other.membershipId })).expect(404)
    expect((await myOrders(other)).items).toEqual([])
  })

  it('плохой, отозванный и отсутствующий ключ — 401; кривое тело — 400', async () => {
    const revoked = newSiteKey()
    await owner.siteKey.create({
      data: {
        name: `site-${randomUUID()}`,
        keyHash: hashSecret(revoked),
        tenantIds: [guest.tenantId],
        revokedAt: new Date(),
      },
    })
    for (const key of [null, 'not-a-key', newSiteKey(), revoked]) {
      await send(snapshot(), key).expect(401)
    }
    await send({ ...snapshot(), tenantId: other.tenantId }).expect(400)
    await send({ ...snapshot(), status: 'accepted' }).expect(400)
  })

  it('ОПОЗДАВШИЙ СНИМОК не откатывает статус и не пишет гостю', async () => {
    const early = new Date(Date.now() - 5_000).toISOString()
    await send(snapshot({ status: 'COURIER' })).expect(200)
    await send(snapshot({ status: 'COOKING', asOf: early })).expect(200)
    expect((await myOrders()).items[0]?.status).toBe('COURIER')
    expect(await kindsOf()).toEqual(['COURIER'])
  })

  it('ПОВТОР И ГОНКА: один снимок дважды разом — одна строка и одна новость', async () => {
    const same = snapshot({ status: 'COOKING' })
    const answers = await Promise.all([send(same), send(same)])
    expect(answers.map((r) => r.status)).toEqual([200, 200])
    expect(await owner.guestOrder.count({ where: { number, guestId: guest.guestId } })).toBe(1)
    expect(await kindsOf()).toEqual(['COOKING'])
  })

  it('старый заказ, присланный впервые, виден, но новостей не шлёт', async () => {
    const old = new Date(Date.now() - 48 * 3600_000).toISOString()
    await send(snapshot({ status: 'DONE', placedAt: old })).expect(200)
    expect(await kindsOf()).toEqual([])
  })

  it('три ответа подряд в чате — одно уведомление', async () => {
    for (const ms of [3000, 2000, 1000]) {
      const at = new Date(Date.now() - ms).toISOString()
      await send(snapshot({ staffMessageAt: at, asOf: at })).expect(200)
    }
    expect(await kindsOf()).toEqual(['CHAT'])
  })
})

describe('Новость доходит до гостя — под ролью приложения', () => {
  it('и в Telegram, и в приложение; повторный проход ничего не шлёт', async () => {
    const device = `device-${randomUUID()}`
    await request(server())
      .post('/v1/guest/push/device')
      .set('Authorization', `Bearer ${token(guest)}`)
      .send({ token: device })
      .expect(201)

    await send(snapshot({ status: 'COOKING', prepMinutes: 20 })).expect(200)
    expect(await notices.tick()).toBe(1)

    expect(sendTelegram.mock.calls[0]?.slice(0, 2)).toEqual([
      `tg-${guest.guestId}`,
      `Kefir\n👨‍🍳 Готовим заказ №${String(number)}, ~20 мин.`,
    ])
    expect(sendFcm).toHaveBeenCalledWith(device, expect.objectContaining({ url: '/orders' }))
    expect(await notices.tick()).toBe(0)
    expect(sendTelegram).toHaveBeenCalledTimes(1)
  })

  it('телефон перешёл к другому гостю — прежнему на него больше не шлём', async () => {
    const device = `device-${randomUUID()}`
    for (const who of [guest, other]) {
      await request(server())
        .post('/v1/guest/push/device')
        .set('Authorization', `Bearer ${token(who)}`)
        .send({ token: device })
        .expect(201)
    }
    await send(snapshot({ status: 'COOKING' })).expect(200)
    await notices.tick()
    expect(sendFcm.mock.calls.map(([to]) => to)).not.toContain(device)
  })

  it('приложение удалено (Firebase: 404) — токен больше не трогаем', async () => {
    sendFcm.mockResolvedValue({ ok: false, reason: 'Firebase ответил 404', gone: true })
    await send(snapshot({ status: 'COOKING' })).expect(200)
    await notices.tick()
    const left = await owner.pushDevice.count({ where: { guestId: guest.guestId, goneAt: null } })
    expect(left).toBe(0)
  })

  it('Telegram недоступен — новость вернётся, а не пропадёт; через пять попыток сдаёмся', async () => {
    await owner.pushDevice.updateMany({
      where: { guestId: guest.guestId },
      data: { goneAt: new Date() },
    })
    sendTelegram.mockRejectedValue(new Error('сеть недоступна'))
    await send(snapshot({ status: 'COOKING' })).expect(200)
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(await notices.tick()).toBe(attempt === 5 ? 1 : 0)
      await owner.guestOrderNotice.updateMany({
        where: { doneAt: null },
        data: { nextAt: new Date(Date.now() - 1000) },
      })
    }
    const row = await owner.guestOrderNotice.findFirst({
      where: { order: { number, guestId: guest.guestId } },
    })
    expect(row?.outcome).toBe('FAILED')
  })

  it('гость заблокировал бота — один раз и без повторов', async () => {
    sendTelegram.mockRejectedValue(new Error('Forbidden: bot was blocked by the user'))
    await send(snapshot({ status: 'COOKING' })).expect(200)
    await notices.tick()
    const row = await owner.guestOrderNotice.findFirst({
      where: { order: { number, guestId: guest.guestId } },
    })
    expect(row?.outcome).toBe('NO_CHANNEL')
  })

  it('пока новость ждала, заказ доставили — шлём только «доставлен»', async () => {
    await send(snapshot({ status: 'COOKING' })).expect(200)
    await send(snapshot({ status: 'DONE' })).expect(200)
    await notices.tick()
    expect(sendTelegram).toHaveBeenCalledTimes(1)
    expect(sendTelegram.mock.calls[0]?.[1]).toContain('доставлен')
  })
})
