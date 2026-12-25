import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createMembershipFixture, type MembershipFixture } from './ledger-test-context'

/**
 * Профиль гостя: имя и язык. docs/02, раздел 2.12.
 *
 * Полигон: два гостя. Главное, что проверяется, — правка своей строки и только
 * своей: гостевой контур RLS не должен пускать чужое имя даже при подмене тела.
 */

const SECRET = 'guest-profile-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService
let mine: MembershipFixture
let other: MembershipFixture
let token: string

const server = (): Server => app.getHttpServer() as Server

const put = (body: Record<string, unknown>) =>
  request(server()).put('/v1/guest/me').set('Authorization', `Bearer ${token}`).send(body)

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  prisma = moduleRef.get(PrismaService)

  mine = await createMembershipFixture(prisma)
  other = await createMembershipFixture(prisma)

  await prisma.guest.update({
    where: { id: other.guestId },
    data: { displayName: 'Соседка', locale: 'en' },
  })

  token = signGuestToken({ guestId: mine.guestId }, SECRET)
})

afterAll(async () => {
  await app.close()
})

describe('Профиль гостя', () => {
  it('ГОСТЬ МЕНЯЕТ ИМЯ И ЯЗЫК', async () => {
    const response = await put({ displayName: 'Анна', locale: 'en' })

    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ displayName: 'Анна', locale: 'en' })
  })

  it('ПУСТОЕ ИМЯ — ЭТО «НЕ ПРЕДСТАВИЛСЯ», И ОНО СОХРАНЯЕТСЯ', async () => {
    const response = await put({ displayName: null, locale: 'ru' })

    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ displayName: null, locale: 'ru' })
  })

  it('«ТУРИСТ ИЛИ РЕЗИДЕНТ» ЧЕРЕЗ ПРОФИЛЬ НЕ МЕНЯЕТСЯ', async () => {
    const response = await put({ displayName: 'Анна', locale: 'ru', mode: 'RESIDENT' })

    expect(response.status).toBe(400)
  })

  it('ЧУЖОЙ ПРОФИЛЬ НЕ ТРОНУТ — ДАЖЕ СОСЕДНЯЯ СТРОКА В ТОЙ ЖЕ ТАБЛИЦЕ', async () => {
    await put({ displayName: 'Анна', locale: 'th' }).expect(200)

    const neighbour = await prisma.guest.findUnique({
      where: { id: other.guestId },
      select: { displayName: true, locale: true },
    })

    expect(neighbour).toMatchObject({ displayName: 'Соседка', locale: 'en' })
  })

  it('«КОПЛЮ / ТРАЧУ»: ВЫБОР ВИДЕН ГОСТЮ И КАССЕ, СОСЕДА НЕ ТРОГАЕТ', async () => {
    const wallet = async (query: string): Promise<Record<string, unknown>> =>
      (
        await request(server())
          .get(`/v1/guest/wallet${query}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body as Record<string, unknown>
    const intent = (body: Record<string, unknown>) =>
      request(server())
        .put('/v1/guest/me/points-intent')
        .set('Authorization', `Bearer ${token}`)
        .send(body)
    const till = async (): Promise<unknown> => {
      const found = await request(server())
        .get(`/v1/pos/guest?membershipId=${mine.membershipId}`)
        .set(
          'Authorization',
          `Bearer ${signAccessToken({ tenantId: mine.tenantId, actorId: null, role: 'POS_LINK' }, SECRET)}`,
        )
        .expect(200)

      return (found.body as { pointsIntent: unknown }).pointsIntent
    }

    expect((await wallet('?intent=1'))['pointsIntent']).toBeNull()
    expect(await till()).toBeNull()
    // Прежние сборки поля не знают — без `intent=1` его в ответе нет.
    expect(await wallet('?detail=2')).not.toHaveProperty('pointsIntent')

    await intent({ intent: 'SPEND' }).expect(200, { intent: 'SPEND' })
    expect((await wallet('?intent=1'))['pointsIntent']).toBe('SPEND')
    expect(await till()).toBe('SPEND')

    await intent({ intent: 'ALL' }).expect(400)
    await intent({ intent: 'SAVE', guestId: other.guestId }).expect(400)
    await request(server()).put('/v1/guest/me/points-intent').send({ intent: 'SAVE' }).expect(401)

    // Прошёл час без чека — выбор погас и у гостя, и на кассе: сам собой никто не тратит.
    await prisma.guest.update({
      where: { id: mine.guestId },
      data: { pointsIntentAt: new Date(Date.now() - 61 * 60_000) },
    })
    expect((await wallet('?intent=1'))['pointsIntent']).toBeNull()
    expect(await till()).toBeNull()

    // Выбран до появления времени — то же самое.
    await prisma.guest.update({ where: { id: mine.guestId }, data: { pointsIntentAt: null } })
    expect(await till()).toBeNull()

    const neighbour = await prisma.guest.findUniqueOrThrow({ where: { id: other.guestId } })
    expect(neighbour.pointsIntent).toBeNull()
  })

  it('БЕЗ ТОКЕНА ГОСТЯ ПРОФИЛЬ НЕ МЕНЯЕТСЯ', async () => {
    const response = await request(server())
      .put('/v1/guest/me')
      .send({ displayName: 'Кто угодно', locale: 'ru' })

    expect(response.status).toBe(401)
  })
})
