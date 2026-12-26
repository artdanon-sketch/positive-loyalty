import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import type { CreateSurveyInput } from '@positive/contracts'
import request from 'supertest'

import { AppModule } from '../../src/app.module'
import { resetEnvCache } from '../../src/common/config/env'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'

import { createTenant } from './ledger-test-context'

/**
 * Оснастка тестов опросов. Приложение — под ролью positive_app, как в бою: под владельцем
 * базы ни одна политика RLS не сработала бы. Данные заводит владелец (`owner`).
 */

const SECRET = 'surveys-test-secret-not-used-anywhere-else-1'
export const HOUR = 60 * 60 * 1_000
export const DAY = 24 * HOUR

export interface Stand {
  readonly app: TestingModule
  readonly owner: PrismaService
  readonly server: () => Server
  readonly close: () => Promise<void>
}

export const openStand = async (enabled = true, telegram?: object): Promise<Stand> => {
  const appRole = process.env['DATABASE_URL_TEST_APP_ROLE']
  if (appRole === undefined || appRole.trim() === '') {
    throw new Error('Не задан DATABASE_URL_TEST_APP_ROLE: без него RLS опросов не проверяется')
  }
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  process.env['SURVEYS_ENABLED'] = enabled ? '1' : '0'
  resetEnvCache()

  const ownerRef = await Test.createTestingModule({ providers: [PrismaService] }).compile()
  const owner = ownerRef.get(PrismaService)

  const previous = process.env['DATABASE_URL']
  process.env['DATABASE_URL'] = appRole
  let nest: INestApplication
  let app: TestingModule
  try {
    const builder = Test.createTestingModule({ imports: [AppModule] })
    if (telegram !== undefined) {
      builder.overrideProvider(TelegramBotService).useValue(telegram)
    }
    app = await builder.compile()
    nest = app.createNestApplication()
    nest.setGlobalPrefix('v1', { exclude: ['health'] })
    await nest.init()
  } finally {
    process.env['DATABASE_URL'] = previous
  }

  return {
    app,
    owner,
    server: () => nest.getHttpServer() as Server,
    close: async () => {
      delete process.env['SURVEYS_ENABLED']
      resetEnvCache()
      await nest.close()
      await ownerRef.close()
    },
  }
}

export interface Network {
  readonly person: string
  readonly venues: ReadonlyArray<{ readonly tenantId: string; readonly staffId: string }>
}

/** Заведения одного владельца POSitive — с кассой: без неё сети у владельца нет. */
export const network = async (owner: PrismaService, count: number): Promise<Network> => {
  const person = randomUUID()
  const venues: Array<{ tenantId: string; staffId: string }> = []
  for (let i = 0; i < count; i += 1) {
    const tenantId = await createTenant(owner)
    const { id: staffId } = await owner.staff.create({
      data: { tenantId, role: 'OWNER', displayName: 'Владелец', email: `${randomUUID()}@t.test` },
      select: { id: true },
    })
    await owner.posLink.create({
      data: { tenantId, posMerchantId: `pos-${randomUUID()}`, webhookSecret: randomUUID() },
    })
    await owner.posOwnerAccess.create({
      data: { tenantId, staffId, posUserId: person, expiresAt: new Date(Date.now() + DAY) },
    })
    venues.push({ tenantId, staffId })
  }
  return { person, venues }
}

export type Role = 'OWNER' | 'MANAGER' | 'CASHIER'

/** Запрос бэк-офиса от имени сотрудника. `person` — владелец вошёл из POSik. */
export const as =
  (stand: Stand, tenantId: string, role: Role, staffId: string, person?: string) =>
  (method: 'get' | 'post' | 'put', path: string, body?: object): request.Test => {
    const call = request(stand.server())
      [method](`/v1/admin/surveys${path}`)
      .set(
        'Authorization',
        `Bearer ${signAccessToken(
          {
            tenantId,
            actorId: staffId,
            role,
            ...(person === undefined ? {} : { posOwnerId: person }),
          },
          SECRET,
        )}`,
      )
    return body === undefined ? call : call.send(body)
  }

export const addGuest = async (
  owner: PrismaService,
  tenantIds: readonly string[],
  extra: { isControlGroup?: boolean } = {},
): Promise<string> => {
  const { id } = await owner.guest.create({ data: { displayName: 'Гость' }, select: { id: true } })
  for (const tenantId of tenantIds) {
    await owner.membership.create({ data: { guestId: id, tenantId, ...extra } })
  }
  return id
}

export const question = (text: string) => ({
  kind: 'SINGLE' as const,
  allowOwn: false,
  texts: { ru: text },
  options: [
    { id: 1, texts: { ru: 'Да' } },
    { id: 2, texts: { ru: 'Нет' } },
  ],
})

export const draft = (
  venueIds: readonly string[],
  patch: Partial<CreateSurveyInput> = {},
): CreateSurveyInput => ({
  title: 'Как вам обед',
  sourceLocale: 'ru',
  questions: [question('Понравилось?'), question('Придёте ещё?')],
  venueIds: [...venueIds],
  audience: {},
  sendMode: 'NOW',
  startsAt: null,
  endsAt: new Date(Date.now() + 3 * DAY).toISOString(),
  gift: { kind: 'POINTS', amount: 50, limit: 10 },
  giftsOver: 'KEEP_ASKING',
  ...patch,
})
