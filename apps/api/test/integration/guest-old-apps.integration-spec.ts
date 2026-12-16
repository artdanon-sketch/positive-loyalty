import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { GuestWallet } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { AppModule } from '../../src/app.module'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { LedgerService } from '../../src/core/ledger.service'
import { PrismaService } from '../../src/core/prisma.service'

import { createMembershipFixture, idempotencyKey } from './ledger-test-context'

/**
 * НЫНЕШНИЙ СЕРВЕР ОТВЕЧАЕТ СБОРКАМ, КОТОРЫЕ УЖЕ НА ТЕЛЕФОНАХ, — теми же запросами, что они
 * шлют, и разбирает ответ схемами из их коммитов (packages/contracts/fixtures/guest-old-apps.json,
 * снимает scripts/guest-contract-snapshot.mjs).
 *
 * 16.12.2026 поле `partner` в кошельке закрыло карту всем, кто не обновил приложение: гость не
 * мог показать код на кассе. Упал этот тест — новое поле отдаётся без спроса.
 */
interface Snapshot {
  readonly schemas: Readonly<Record<string, readonly z.core.JSONSchema.JSONSchema[]>>
  readonly builds: Readonly<Record<string, { readonly schemas: Readonly<Record<string, number>> }>>
}

const snapshot = JSON.parse(
  readFileSync(
    join(__dirname, '../../../../packages/contracts/fixtures/guest-old-apps.json'),
    'utf8',
  ),
) as Snapshot

const SECRET = 'guest-old-apps-secret-not-used-anywhere-else'

let app: INestApplication
let token: string
let tenantId: string

/** Чтения, с которых открывается приложение: адрес — как в card-api.ts той сборки. */
const reads = (build: number): readonly (readonly [string, string])[] => [
  ['/guest/me', 'GuestMe'],
  ['/guest/wallet', 'GuestWallet'],
  ['/guest/wallet?detail=1', 'GuestWallet'],
  ['/guest/wallet?detail=2', 'GuestWallet'],
  ['/guest/qr-token', 'GuestQrToken'],
  ['/guest/card-code', 'GuestCardCodeResult'],
  [`/guest/venues?detail=${build < 157 ? '1' : '2'}`, 'GuestVenueDirectory'],
  ['/guest/history?offset=0&detail=1', 'GuestHistory'],
  ['/guest/reviews', 'GuestReviews'],
  ['/guest/news', 'GuestNews'],
  ['/guest/catalog', 'GuestCatalog'],
  ['/guest/promo', 'PromoCertificateList'],
  ['/guest/messages', 'GuestMessages'],
  ['/guest/push/config', 'PushConfig'],
  [`/guest/venues/${tenantId}/referral?detail=1`, 'GuestReferralDetail'],
  [`/guest/venues/${tenantId}/invite-preview`, 'InvitePreview'],
  ...(build < 157
    ? []
    : ([
        ['/guest/logins', 'GuestLogins'],
        ['/guest/savings', 'GuestSavings'],
      ] as const)),
  ...(build < 171
    ? []
    : ([
        ['/guest/orders?offset=0', 'GuestOrders'],
        ['/guest/push/device', 'PushDeviceConfig'],
        ['/auth/social/telegram/bot', 'TelegramBotName'],
      ] as const)),
]

const get = async (path: string): Promise<unknown> =>
  (
    await request(app.getHttpServer() as Parameters<typeof request>[0])
      .get(`/v1${path}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
  ).body as unknown

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  const prisma = moduleRef.get(PrismaService)
  const guest = await createMembershipFixture(prisma)
  tenantId = guest.tenantId
  token = signGuestToken({ guestId: guest.guestId }, SECRET)

  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      settings: {
        referral: { enabled: true, reward: 5_000, limit: 10, levels: [5, 0, 0] },
        welcomeBonus: { amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
      },
    },
  })
  await moduleRef.get(LedgerService).earn(
    {
      membershipId: guest.membershipId,
      amount: 100,
      basisAmount: 200_000,
      idempotencyKey: idempotencyKey('old-apps'),
      source: 'STAFF_MANUAL',
      actorType: 'STAFF',
      actorId: undefined,
    },
    guest.scope,
  )

  // В кошельке — спецпредложение со следующего дня: старые сборки показывают его обычным подарком.
  await prisma.offer.create({
    data: {
      tenantId,
      type: 'PROMO_ON_CHECK',
      status: 'LIVE',
      audience: {},
      schedule: {},
      limits: {},
      reward: {
        kind: 'GIFT_CODE',
        gift: { kind: 'FIXED_OFF', amount: 15_000 },
        validityDays: 2,
        use: { startsInDays: 1, minCheck: 50_000 },
      },
      i18n: { title: { ru: 'Скидка ฿150' } },
      grants: {
        create: {
          tenantId,
          guestId: guest.guestId,
          code: 'OLDAPPSPECIAL',
          nonce: idempotencyKey('old-apps-special'),
          startsAt: new Date(Date.now() + 3600_000),
          expiresAt: new Date(Date.now() + 48 * 3600_000),
        },
      },
    },
  })

  // Гость — блогер: ровно то, чего старые сборки не знают.
  await request(app.getHttpServer() as Parameters<typeof request>[0])
    .put('/v1/pos/partners/OLDAPPS10')
    .set(
      'Authorization',
      `Bearer ${signAccessToken({ tenantId, actorId: null, role: 'POS_LINK' }, SECRET)}`,
    )
    .send({ name: 'Анна', phone: guest.guestPhone })
    .expect(200)
})

afterAll(async () => {
  await app.close()
})

describe('Старые сборки приложения гостя понимают ответы сервера', () => {
  for (const [build, { schemas }] of Object.entries(snapshot.builds)) {
    it(`СБОРКА ${build}: КАРТА ОТКРЫВАЕТСЯ`, async () => {
      for (const [path, name] of reads(Number(build))) {
        const schema = snapshot.schemas[name]?.[schemas[name] ?? -1]
        if (schema === undefined) {
          throw new Error(`Нет снимка ${name} сборки ${build}`)
        }

        const parsed = z.fromJSONSchema(schema).safeParse(await get(path))
        expect(parsed.error?.issues ?? [], `${build} ${path}`).toEqual([])
      }
    })
  }

  it('новые экраны просят отметку блогера сами — и получают', async () => {
    const asked = GuestWallet.parse(await get('/guest/wallet?detail=2&partner=1'))
    expect(asked.memberships[0]?.partner).toBe(true)

    const silent = GuestWallet.parse(await get('/guest/wallet?detail=2'))
    expect(silent.memberships[0]).not.toHaveProperty('partner')
  })
})
