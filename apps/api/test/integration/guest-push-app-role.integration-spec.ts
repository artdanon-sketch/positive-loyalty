/**
 * Подписка на уведомления под РОЛЬЮ ПРИЛОЖЕНИЯ. docs/02, раздел 2.10.
 *
 * 27.12.2026: гость нажимал «не получать», сервер отвечал ошибкой, и сообщения шли
 * дальше — у positive_app нет права DELETE на "PushSubscription". Соседний guest-push
 * ходит владельцем таблиц и этого не видел.
 */
import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createMembershipFixture } from './ledger-test-context'

const SECRET = 'guest-push-app-role-secret-not-used-elsewhere'

let app: INestApplication
let owner: PrismaService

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
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('v1', { exclude: ['health'] })
    await app.init()
  } finally {
    process.env['DATABASE_URL'] = ownerUrl
  }
}, 60_000)

afterAll(async () => {
  await app.close()
  await owner.$disconnect()
})

const newGuest = async () => {
  const { guestId } = await createMembershipFixture(owner)
  const token = signGuestToken({ guestId }, SECRET)
  const post = (action: string, body: object) =>
    request(app.getHttpServer() as Server)
      .post(`/v1/guest/push/${action}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body)
  return {
    guestId,
    subscribe: (endpoint: string, key = 'p') =>
      post('subscribe', { endpoint, keys: { p256dh: key.repeat(40), auth: 'a'.repeat(16) } }),
    unsubscribe: (endpoint: string) => post('unsubscribe', { endpoint }),
  }
}

const newEndpoint = (): string => `https://fcm.googleapis.com/fcm/send/${randomUUID()}`

/** Кому придёт уведомление на это устройство. */
const receivers = async (endpoint: string): Promise<string[]> =>
  (
    await owner.pushSubscription.findMany({
      where: { endpoint, goneAt: null },
      select: { guestId: true },
    })
  ).map((row) => row.guestId)

describe('Подписка браузера под positive_app', () => {
  it('ОТПИСАЛСЯ — БОЛЬШЕ НЕ ПОЛУЧАЕТ', async () => {
    const guest = await newGuest()
    const endpoint = newEndpoint()
    await guest.subscribe(endpoint).expect(201)
    expect(await receivers(endpoint)).toEqual([guest.guestId])

    await guest.unsubscribe(endpoint).expect(201)
    expect(await receivers(endpoint)).toEqual([])
  })

  it('передумал: то же устройство подписывается снова', async () => {
    const guest = await newGuest()
    const endpoint = newEndpoint()
    await guest.subscribe(endpoint).expect(201)
    await guest.unsubscribe(endpoint).expect(201)
    await guest.subscribe(endpoint, 'q').expect(201)
    expect(await receivers(endpoint)).toEqual([guest.guestId])
  })

  it('ПОСЛЕ ОТПИСКИ НА УСТРОЙСТВЕ ДРУГОЙ ГОСТЬ — ПОДПИСЫВАЕТСЯ ОН', async () => {
    const [first, second] = [await newGuest(), await newGuest()]
    const endpoint = newEndpoint()
    await first.subscribe(endpoint).expect(201)
    await first.unsubscribe(endpoint).expect(201)

    await second.subscribe(endpoint).expect(201)
    expect(await receivers(endpoint)).toEqual([second.guestId])
  })

  it('ПЕРВЫЙ ВЫШЕЛ, НЕ ОТПИСАВШИСЬ, — УСТРОЙСТВО ПЕРЕХОДИТ К СЛЕДУЮЩЕМУ ГОСТЮ', async () => {
    const [first, second] = [await newGuest(), await newGuest()]
    const endpoint = newEndpoint()
    await first.subscribe(endpoint).expect(201)

    await second.subscribe(endpoint, 'q').expect(201)
    expect(await receivers(endpoint)).toEqual([second.guestId])

    // Запоздалая отписка первого второго не задевает.
    await first.unsubscribe(endpoint).expect(201)
    expect(await receivers(endpoint)).toEqual([second.guestId])
  })

  it('чужую подписку не снять, неизвестная — не ошибка, повтор — не ошибка', async () => {
    const [mine, stranger] = [await newGuest(), await newGuest()]
    const endpoint = newEndpoint()
    await mine.subscribe(endpoint).expect(201)

    await stranger.unsubscribe(endpoint).expect(201)
    expect(await receivers(endpoint)).toEqual([mine.guestId])

    await mine.unsubscribe(newEndpoint()).expect(201)
    await mine.unsubscribe(endpoint).expect(201)
    await mine.unsubscribe(endpoint).expect(201)
  })
})
