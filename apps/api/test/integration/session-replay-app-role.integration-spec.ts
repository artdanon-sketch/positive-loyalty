/**
 * Вход не теряется от перезагрузки страницы и обрыва связи — и не держится у вора.
 * docs/05, раздел 2.
 *
 * 27.12.2026: две быстрые перезагрузки бэк-офиса приводили на экран входа. Сервер уже
 * сменил refresh, а ответ до закрытой страницы не доехал: следующая приходила со старым,
 * и цепочка гасла как украденная. Одновременные обновления падали и вовсе ошибкой 500.
 *
 * Приложение поднято под positive_app, как в бою; данные заводит владелец таблиц.
 */
import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { hashPin } from '../../src/auth/pin'
import { REPLAY_GRACE_MS } from '../../src/common/session/replay'
import { tabletDeviceId } from '../../src/common/tenant/tablet-access'
import { PrismaService } from '../../src/core/prisma.service'

import { createTenant } from './ledger-test-context'

const PIN = '4821'
const PASSWORD = 'old-password-1'

let app: INestApplication
let owner: PrismaService
let tenantId: string
let pinHash: string
let passwordHash: string

const server = (): Server => app.getHttpServer() as Server

interface Tokens {
  accessToken: string
  refreshToken: string
}

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = 'session-replay-secret-not-used-anywhere-else'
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

  tenantId = await createTenant(owner)
  ;[pinHash, passwordHash] = await Promise.all([hashPin(PIN), hashPin(PASSWORD)])
}, 60_000)

afterAll(async () => {
  await app.close()
  await owner.$disconnect()
})

/** Одинаковое поведение двух входов: сотрудника и гостя. */
interface Kind {
  readonly name: string
  readonly refreshPath: string
  readonly logoutPath: string
  readonly login: () => Promise<Tokens>
  /** Отодвинуть все события цепочек в прошлое — вместо ожидания. */
  readonly age: (ms: number) => Promise<void>
}

let staffId = ''
let staffEmail = ''
let deviceId = ''
let guestPhone = ''

const pinLogin = async (): Promise<Tokens> => {
  const response = await request(server())
    .post('/v1/auth/staff/pin')
    .send({ deviceId, pin: PIN })
    .expect(200)
  return response.body as Tokens
}

const guestLogin = async (): Promise<Tokens> => {
  // Свой номер на каждый вход: на один — лишь несколько кодов в час.
  guestPhone = `+6691${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`
  const otp = await request(server())
    .post('/v1/auth/otp/request')
    .send({ phone: guestPhone })
    .expect(200)
  const { requestId, devCode } = otp.body as { requestId: string; devCode: string }
  const verified = await request(server())
    .post('/v1/auth/otp/verify')
    .send({ requestId, code: devCode })
    .expect(200)
  return verified.body as Tokens
}

beforeEach(async () => {
  deviceId = `device-${randomUUID()}`
  staffEmail = `staff-${randomUUID()}@example.test`
  const staff = await owner.staff.create({
    data: {
      tenantId,
      role: 'MANAGER',
      displayName: 'Менеджер',
      email: staffEmail,
      pinHash,
      passwordHash,
      devices: { create: { tenantId, deviceId, label: 'Ноутбук' } },
    },
    select: { id: true },
  })
  staffId = staff.id
})

const shift = (at: Date | null, ms: number): Date | null =>
  at === null ? null : new Date(at.getTime() - ms)

const KINDS: readonly Kind[] = [
  {
    name: 'сотрудник',
    refreshPath: '/v1/auth/refresh',
    logoutPath: '/v1/auth/logout',
    login: pinLogin,
    age: async (ms) => {
      for (const row of await owner.session.findMany({ where: { staffId } })) {
        await owner.session.update({
          where: { id: row.id },
          data: { usedAt: shift(row.usedAt, ms), revokedAt: shift(row.revokedAt, ms) },
        })
      }
    },
  },
  {
    name: 'гость',
    refreshPath: '/v1/auth/otp/refresh',
    logoutPath: '/v1/auth/otp/logout',
    login: guestLogin,
    age: async (ms) => {
      const rows = await owner.guestSession.findMany({
        where: { guest: { phoneE164: guestPhone } },
      })
      for (const row of rows) {
        await owner.guestSession.update({
          where: { id: row.id },
          data: { usedAt: shift(row.usedAt, ms), revokedAt: shift(row.revokedAt, ms) },
        })
      }
    },
  },
]

describe.each(KINDS)('Повтор refresh: $name', ({ refreshPath, logoutPath, login, age }) => {
  const send = (refreshToken: string) => request(server()).post(refreshPath).send({ refreshToken })
  const refresh = async (refreshToken: string): Promise<Tokens> =>
    (await send(refreshToken).expect(200)).body as Tokens

  it('ОТВЕТ НЕ ДОЕХАЛ — ПОВТОР СТАРОГО ПУСКАЕТ, И ВХОД ЖИВЁТ ДАЛЬШЕ', async () => {
    const first = await login()
    await refresh(first.refreshToken) // страницу закрыли раньше ответа
    const second = await refresh(first.refreshToken)
    await refresh((await refresh(second.refreshToken)).refreshToken)
  })

  it('три перезагрузки подряд, ни один ответ не доехал, — четвёртая пускает', async () => {
    const first = await login()
    await refresh(first.refreshToken)
    await refresh(first.refreshToken)
    await refresh(first.refreshToken)
    await refresh((await refresh(first.refreshToken)).refreshToken)
  })

  it('ВОСЕМЬ ОДНОВРЕМЕННЫХ ОБНОВЛЕНИЙ: НИ ОТКАЗА, НИ 500, ЖИВО РОВНО ОДНО ЗВЕНО', async () => {
    const first = await login()
    const answers = await Promise.all(Array.from({ length: 8 }, () => send(first.refreshToken)))
    expect(answers.map((answer) => answer.status)).toEqual(Array(8).fill(200))

    // Живое звено одно — у вора и у хозяина не окажется двух независимых цепочек.
    const alive: number[] = []
    for (const answer of answers) {
      const { refreshToken } = answer.body as Tokens
      const table =
        refreshPath === '/v1/auth/refresh'
          ? await owner.session.count({ where: { id: sessionIdOf(refreshToken), revokedAt: null } })
          : await owner.guestSession.count({
              where: { id: sessionIdOf(refreshToken), revokedAt: null },
            })
      alive.push(table)
    }
    expect(alive.reduce((sum, one) => sum + one, 0)).toBe(1)
  })

  it('КРАЖА ЗАМЕЧЕНА, ПОКА ХОЗЯИН ОБНОВЛЯЕТСЯ, — ЖИВЫХ ЗВЕНЬЕВ НЕ ОСТАЁТСЯ', async () => {
    for (let round = 0; round < 12; round += 1) {
      const first = await login()
      const live = await refresh((await refresh(first.refreshToken)).refreshToken)
      const [, renewed] = await Promise.all([
        send(first.refreshToken).expect(401),
        send(live.refreshToken),
      ])
      const last = renewed.status === 200 ? (renewed.body as Tokens) : live
      await send(last.refreshToken).expect(401)
    }
  })

  it('ОКНО ЗАКРЫЛОСЬ — ПОВТОР СНОВА КРАЖА, ГАСНЕТ ВСЯ ЦЕПОЧКА', async () => {
    const first = await login()
    const second = await refresh(first.refreshToken)
    await age(REPLAY_GRACE_MS + 1_000)

    await send(first.refreshToken).expect(401)
    await send(second.refreshToken).expect(401)
  })

  it('НОВЫМ УЖЕ ВОСПОЛЬЗОВАЛИСЬ — ПОВТОР СТАРОГО КРАЖА ДАЖЕ ВНУТРИ ОКНА', async () => {
    const first = await login()
    const second = await refresh(first.refreshToken)
    const third = await refresh(second.refreshToken)

    await send(first.refreshToken).expect(401)
    await send(third.refreshToken).expect(401)
  })

  it('ВОР УСПЕЛ В ОКНО — ПЕРВОЕ ЖЕ ОБНОВЛЕНИЕ ХОЗЯИНА ГАСИТ ОБОИХ', async () => {
    const first = await login()
    const mine = await refresh(first.refreshToken)
    const stolen = await refresh(first.refreshToken)

    await send(mine.refreshToken).expect(401)
    await send(stolen.refreshToken).expect(401)
  })

  it('ВЫШЕЛ — НИ НОВЫЙ, НИ СТАРЫЙ REFRESH В ОКНЕ НЕ ПУСКАЮТ', async () => {
    const first = await login()
    const second = await refresh(first.refreshToken)
    await request(server()).post(logoutPath).send({ refreshToken: second.refreshToken }).expect(204)

    await send(first.refreshToken).expect(401)
    await send(second.refreshToken).expect(401)
  })

  it('выход с чужим или битым токеном ничего не рассказывает и чужой вход не трогает', async () => {
    const mine = await login()
    await request(server())
      .post(logoutPath)
      .send({ refreshToken: 'a'.repeat(64) })
      .expect(204)
    await refresh(mine.refreshToken)
  })
})

const sessionIdOf = (refreshToken: string): string => {
  const payload = JSON.parse(
    Buffer.from(refreshToken.split('.')[1] ?? '', 'base64url').toString('utf8'),
  ) as { sessionId: string }
  return payload.sessionId
}

describe('Отзыв сотрудника действует сразу — и на повтор, и на уже выданный токен', () => {
  const refresh = (refreshToken: string) =>
    request(server()).post('/v1/auth/refresh').send({ refreshToken })
  const account = (accessToken: string) =>
    request(server()).get('/v1/account').set('Authorization', `Bearer ${accessToken}`)
  const emailLogin = async (password = PASSWORD): Promise<Tokens> => {
    const response = await request(server())
      .post('/v1/auth/staff/login')
      .send({ email: staffEmail, password })
      .expect(200)
    return response.body as Tokens
  }

  it('УВОЛИЛИ МЕЖДУ СМЕНОЙ ТОКЕНА И ПОВТОРОМ — НЕ ПУСКАЕТ', async () => {
    const first = await pinLogin()
    const second = (await refresh(first.refreshToken).expect(200)).body as Tokens
    const boss = await owner.staff.create({
      data: {
        tenantId,
        role: 'OWNER',
        displayName: 'Хозяин',
        email: `b-${staffEmail}`,
        passwordHash,
      },
      select: { email: true },
    })
    const bossLogin = await request(server())
      .post('/v1/auth/staff/login')
      .send({ email: boss.email, password: PASSWORD })
      .expect(200)
    await request(server())
      .patch(`/v1/admin/staff/${staffId}`)
      .set('Authorization', `Bearer ${(bossLogin.body as Tokens).accessToken}`)
      .send({ isActive: false })
      .expect(200)

    await refresh(first.refreshToken).expect(401)
    await refresh(second.refreshToken).expect(401)
    await account(second.accessToken).expect(401)
  })

  it('ОТКЛЮЧИЛИ ПЛАНШЕТ — ПОВТОР В ОКНЕ НЕ ПУСКАЕТ', async () => {
    const first = await pinLogin()
    const tablet = await owner.tillTablet.create({ data: { tenantId, label: 'Бар' } })
    await owner.session.updateMany({
      where: { staffId },
      data: { deviceId: tabletDeviceId(tablet.id) },
    })
    await refresh(first.refreshToken).expect(200)
    await owner.tillTablet.update({ where: { id: tablet.id }, data: { revokedAt: new Date() } })

    await refresh(first.refreshToken).expect(401)
  })

  it('ВЛАДЕЛЕЦ ИЗ POSik: ПОВТОР В ОКНЕ ПУСКАЕТ, А ПОСЛЕ «ОТВЯЗАТЬ» — НЕТ', async () => {
    const first = await pinLogin()
    const posOwnerId = `pos-${randomUUID()}`
    const access = await owner.posOwnerAccess.create({
      data: { tenantId, staffId, posUserId: posOwnerId, expiresAt: new Date(Date.now() + 60_000) },
    })
    await owner.session.updateMany({ where: { staffId }, data: { posOwnerId } })

    await refresh(first.refreshToken).expect(200)
    const second = (await refresh(first.refreshToken).expect(200)).body as Tokens
    // Вход владельца сети переживает повтор: переключатель заведений не пропадает.
    const live = await owner.session.findFirstOrThrow({ where: { staffId, revokedAt: null } })
    expect(live.posOwnerId).toBe(posOwnerId)

    await owner.posOwnerAccess.update({
      where: { id: access.id },
      data: { revokedAt: new Date() },
    })
    await refresh(first.refreshToken).expect(401)
    await account(second.accessToken).expect(401)
  })

  it('СМЕНИЛ ПАРОЛЬ — ДРУГИЕ УСТРОЙСТВА ВЫШЛИ СРАЗУ, ЭТО ОСТАЛОСЬ', async () => {
    const here = await emailLogin()
    const other = await emailLogin()
    const otherNext = (await refresh(other.refreshToken).expect(200)).body as Tokens

    await request(server())
      .put('/v1/account/password')
      .set('Authorization', `Bearer ${here.accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: 'brand-new-password-2' })
      .expect(200)

    await account(otherNext.accessToken).expect(401)
    await refresh(other.refreshToken).expect(401)
    await refresh(otherNext.refreshToken).expect(401)

    await account(here.accessToken).expect(200)
    await refresh(here.refreshToken).expect(200)
  })

  it('ВЫШЕЛ — ВЫДАННЫЙ НА ВОСЕМЬ ЧАСОВ ТОКЕН УМЕР СРАЗУ', async () => {
    const mine = await emailLogin()
    await account(mine.accessToken).expect(200)
    await request(server())
      .post('/v1/auth/logout')
      .send({ refreshToken: mine.refreshToken })
      .expect(204)
    await account(mine.accessToken).expect(401)
  })
})
