import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'

import { createMembershipFixture } from './ledger-test-context'

/**
 * Второй способ входа — к той же карте. docs/02, раздел 1.3.2.
 *
 * Владелец 16.12.2026: и приложение, и мини-приложение. Вошедший в приложение через Google
 * и открывший Telegram обязан увидеть одну карту, а не две.
 */

const SECRET = 'guest-logins-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService

const server = (): Server => app.getHttpServer() as Server
const sha = (value: string): string => createHash('sha256').update(value).digest('hex')
const freshTelegramId = (): string => String(randomBytes(5).readUIntBE(0, 5))

const tokenOf = (guestId: string): string => `Bearer ${signGuestToken({ guestId }, SECRET)}`

const newGuest = async (): Promise<string> => {
  const id = randomUUID()
  await prisma.forGuest(id, (tx) => tx.guest.create({ data: { id, displayName: 'Гость' } }))
  return id
}

/** Гость подтвердил в боте: строка ровно такая, какой её оставляет TelegramLoginService. */
const confirmed = async (
  telegramUserId: string,
  linkGuestId: string | null = null,
  at: Date | null = new Date(),
) => {
  const claimSecret = randomBytes(24).toString('hex')
  const { id } = await prisma.telegramLoginRequest.create({
    data: {
      nonceHash: sha(randomUUID()),
      claimSecretHash: sha(claimSecret),
      telegramUserId,
      linkGuestId,
      displayName: 'Из Telegram',
      confirmedAt: at,
      expiresAt: new Date(Date.now() + 60_000),
    },
    select: { id: true },
  })
  return { requestId: id, claimSecret }
}

const link = async (guestId: string, telegramId: string): Promise<request.Response> =>
  request(server())
    .post('/v1/guest/logins/telegram')
    .set('Authorization', tokenOf(guestId))
    .send(await confirmed(telegramId, guestId))

const loginWithTelegram = async (telegramId: string): Promise<string> => {
  const response = await request(server())
    .post('/v1/auth/social/telegram/claim')
    .send(await confirmed(telegramId))
    .expect(200)
  return (response.body as { session: { guest: { id: string } } }).session.guest.id
}

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(TelegramBotService)
    .useValue({ enabled: true, usernameOrNull: () => Promise.resolve('positive_test_bot') })
    .compile()

  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()
  prisma = moduleRef.get(PrismaService)
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('Привязка Telegram к карте', () => {
  it('ОДИН ЧЕЛОВЕК — ОДНА КАРТА: ПОСЛЕ ПРИВЯЗКИ ВХОД ЧЕРЕЗ TELEGRAM ОТКРЫВАЕТ ТУ ЖЕ', async () => {
    const guestId = await newGuest()
    const telegramId = freshTelegramId()

    const response = await link(guestId, telegramId)
    expect(response.status).toBe(200)
    expect(response.body).toEqual({ state: 'READY' })

    expect(await loginWithTelegram(telegramId)).toBe(guestId)
    // Повтор — не ошибка: человек нажал второй раз.
    expect((await link(guestId, telegramId)).status).toBe(200)
  })

  it('пустая карта от случайного открытия в Telegram уступает вход и разлогинивается', async () => {
    const telegramId = freshTelegramId()
    const empty = await loginWithTelegram(telegramId)
    const guestId = await newGuest()

    expect((await link(guestId, telegramId)).status).toBe(200)
    expect(await loginWithTelegram(telegramId)).toBe(guestId)

    const alive = await prisma.guestSession.count({ where: { guestId: empty, revokedAt: null } })
    expect(alive).toBe(0)
  })

  it('У TELEGRAM СВОЯ КАРТА С ЗАВЕДЕНИЕМ — ОТКАЗ, БАЛЛЫ НИКУДА НЕ УЕЗЖАЮТ', async () => {
    const telegramId = freshTelegramId()
    const other = await createMembershipFixture(prisma)
    await prisma.guestIdentity.create({
      data: { guestId: other.guestId, provider: 'TELEGRAM', externalId: telegramId },
    })

    const mine = await createMembershipFixture(prisma)
    const response = await link(mine.guestId, telegramId)

    expect(response.status).toBe(409)
    expect((response.body as { error: { code: string } }).error.code).toBe('LOGIN_HAS_OWN_CARD')

    // Пуста как раз текущая карта — подсказываем войти другим способом, складывать нечего.
    const fromEmpty = await link(await newGuest(), telegramId)
    expect((fromEmpty.body as { error: { code: string } }).error.code).toBe('CURRENT_CARD_EMPTY')
    expect(await loginWithTelegram(telegramId)).toBe(other.guestId)
  })

  it('ФИШИНГ: ССЫЛКОЙ НА ВХОД TELEGRAM ЖЕРТВЫ К СВОЕЙ КАРТЕ НЕ ПРИВЯЗАТЬ — И НАОБОРОТ', async () => {
    const attacker = await newGuest()
    const send = (body: object) =>
      request(server())
        .post('/v1/guest/logins/telegram')
        .set('Authorization', tokenOf(attacker))
        .send(body)

    // Жертва подтвердила ВХОД; привязкой это не забрать.
    expect((await send(await confirmed(freshTelegramId()))).body).toEqual({ state: 'EXPIRED' })
    // Чужую попытку привязки — тоже.
    const others = await confirmed(freshTelegramId(), await newGuest())
    expect((await send(others)).body).toEqual({ state: 'EXPIRED' })
    // А подтверждение привязки не выдаёт сессию.
    const claim = await request(server()).post('/v1/auth/social/telegram/claim').send(others)
    expect(claim.body).toEqual({ state: 'EXPIRED', session: null })
  })

  it('ответ потерялся по дороге — повтор говорит «готово», а не «ссылка устарела»', async () => {
    const guestId = await newGuest()
    const body = await confirmed(freshTelegramId(), guestId)
    const send = () =>
      request(server())
        .post('/v1/guest/logins/telegram')
        .set('Authorization', tokenOf(guestId))
        .send(body)

    expect((await send()).body).toEqual({ state: 'READY' })
    expect((await send()).body).toEqual({ state: 'READY' })
  })

  it('второй Telegram к той же карте не привязать', async () => {
    const guestId = await newGuest()
    await link(guestId, freshTelegramId())

    const response = await link(guestId, freshTelegramId())

    expect(response.status).toBe(409)
    expect((response.body as { error: { code: string } }).error.code).toBe('LOGIN_ALREADY_LINKED')
  })

  it('не подтверждено в боте — PENDING, чужой секрет — EXPIRED, без токена — 401', async () => {
    const guestId = await newGuest()
    const waiting = await confirmed(freshTelegramId(), guestId, null)
    const send = (body: object) =>
      request(server())
        .post('/v1/guest/logins/telegram')
        .set('Authorization', tokenOf(guestId))
        .send(body)

    expect((await send(waiting)).body).toEqual({ state: 'PENDING' })
    expect((await send({ ...waiting, claimSecret: 'x'.repeat(48) })).body).toEqual({
      state: 'EXPIRED',
    })
    await send({}).expect(400)
    await request(server()).post('/v1/guest/logins/telegram').send(waiting).expect(401)
    await request(server()).post('/v1/guest/logins/google').send({}).expect(401)
  })
})

it('имя бота для ссылки «Открыть в Telegram» — без токена', async () => {
  const response = await request(server()).get('/v1/auth/social/telegram/bot').expect(200)
  expect(response.body).toEqual({ botUsername: 'positive_test_bot' })
})
