import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { VenueList, VenuePlace } from '@positive/contracts'
import type { ListedVenue } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { TenantContext } from '../../src/common/tenant/tenant-context'
import { PrismaService } from '../../src/core/prisma.service'
import { GuestVenueListService } from '../../src/identity/guest-venue-list.service'

import {
  createMembershipFixture,
  createTenant,
  type MembershipFixture,
} from './ledger-test-context'

/** Вкладка «Заведения» и место заведения в бэк-офисе. docs/02, раздел 2.18. */

const SECRET = 'venue-list-secret-not-used-anywhere-else'
const IZBA = { lat: 7.992842, lng: 98.2935969 }

let app: INestApplication
let prisma: PrismaService
let venue: string
let me: MembershipFixture
let newcomer: MembershipFixture

const server = (): Server => app.getHttpServer() as Server
const owner = (role = 'OWNER'): string =>
  `Bearer ${signAccessToken({ tenantId: venue, actorId: null, role }, SECRET)}`

const listFor = async (guestId: string): Promise<ListedVenue | undefined> => {
  const response = await request(server())
    .get('/v1/guest/venue-list')
    .set('Authorization', `Bearer ${signGuestToken({ guestId }, SECRET)}`)
    .expect(200)

  return VenueList.parse(response.body).items.find((item) => item.tenantId === venue)
}

const launch = async (more: object): Promise<string> =>
  prisma.forTenant(venue, async (tx) => {
    const offer = await tx.offer.create({
      data: {
        tenantId: venue,
        type: 'CASHBACK',
        status: 'LIVE',
        audience: { kind: 'ALL' },
        schedule: {},
        limits: {},
        reward: { kind: 'EARN_PERCENT', percent: 10 },
        i18n: { ru: { title: 'Вторник ×2' }, en: { title: 'Double Tuesday' } },
        ...more,
      },
    })

    return offer.id
  })

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()
  prisma = moduleRef.get(PrismaService)

  venue = await createTenant(prisma)
  await prisma.forTenant(venue, (tx) =>
    tx.tenant.update({
      where: { id: venue },
      data: { settings: { baseEarnRate: 5, directory: { listed: true } }, status: 'ACTIVE' },
    }),
  )
  me = await createMembershipFixture(prisma, { tenantId: venue })
  newcomer = await createMembershipFixture(prisma)
  await prisma.forTenant(venue, (tx) =>
    tx.membership.update({ where: { id: me.membershipId }, data: { visitsTotal: 3 } }),
  )
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('Место заведения', () => {
  it('КАТЕГОРИЮ И ТОЧКУ ЗАДАЁТ ВЛАДЕЛЕЦ, ГОСТЬ ИХ ВИДИТ; ЛОГОТИП И ЦВЕТ НЕ СБИВАЮТСЯ', async () => {
    await request(server())
      .put('/v1/admin/settings/brand/color')
      .set('Authorization', owner())
      .send({ color: '#0a9be8' })
      .expect(200)
    const saved = await request(server())
      .put('/v1/admin/settings/brand/place')
      .set('Authorization', owner())
      .send({ category: 'RUSSIAN', point: IZBA })
      .expect(200)
    expect(VenuePlace.parse(saved.body)).toEqual({ category: 'RUSSIAN', point: IZBA })

    expect(await listFor(me.guestId)).toMatchObject({
      category: 'RUSSIAN',
      point: IZBA,
      brand: { color: '#0a9be8' },
      rating: null,
    })
  })

  it('невозможные координаты, незнакомая категория, кассир — отказ', async () => {
    const put = (body: object, auth = owner()) =>
      request(server()).put('/v1/admin/settings/brand/place').set('Authorization', auth).send(body)

    await put({ category: null, point: { lat: 798, lng: 98 } }).expect(400)
    await put({ category: 'PIZZA', point: null }).expect(400)
    await put({ category: null, point: null }, owner('CASHIER')).expect(403)
  })
})

describe('Список', () => {
  it('СВОИ БАЛЛЫ — У УЧАСТНИКА, NULL — У ТОГО, КТО ЕЩЁ НЕ ВСТУПИЛ', async () => {
    expect((await listFor(me.guestId))?.points).toBe(0)
    expect((await listFor(newcomer.guestId))?.points).toBeNull()
  })

  it('КАРТОЧКА ПОСЕЩЕНИЙ: ЕСТЬ ЛИ БАЛЛЫ И КАКОЕ — В ПОДАРОК; НЕТ ЕЁ — NULL', async () => {
    expect((await listFor(newcomer.guestId))?.visits).toBeNull()
    await prisma.forTenant(venue, (tx) =>
      tx.visitCard.create({ data: { tenantId: venue, withPoints: false } }),
    )
    try {
      expect((await listFor(newcomer.guestId))?.visits).toEqual({
        isActive: true,
        needed: 9,
        withPoints: false,
      })
    } finally {
      // Владелец таблиц: у роли приложения права удалять карточку нет.
      await prisma.visitCard.deleteMany({ where: { tenantId: venue } })
    }
  })

  it('АКЦИЯ — ТОЛЬКО ДЕЙСТВУЮЩАЯ СЕЙЧАС, ПО ЧАСАМ ЗАВЕДЕНИЯ', async () => {
    const id = await launch({ schedule: { timeWindow: { from: '08:00', to: '11:00' } } })
    const service = app.get(GuestVenueListService)
    const at = async (iso: string): Promise<ListedVenue['offer'] | undefined> => {
      return TenantContext.runForTest(
        { tenantId: '', actorId: null, role: null, guestId: me.guestId, requestId: 'test' },
        async () =>
          (await service.list(new Date(iso))).items.find((item) => item.tenantId === venue)?.offer,
      )
    }

    // 10:00 и 11:00 на Пхукете — это 03:00 и 04:00 по Гринвичу.
    expect(await at('2026-12-16T03:00:00Z')).toEqual({
      title: { ru: 'Вторник ×2', en: 'Double Tuesday' },
      until: '11:00',
    })
    expect(await at('2026-12-16T04:00:00Z')).toBeNull()

    await prisma.forTenant(venue, (tx) =>
      tx.offer.update({ where: { id }, data: { status: 'PAUSED' } }),
    )
    expect((await listFor(me.guestId))?.offer).toBeNull()
  })

  it('ДЛЯ НОВИЧКОВ — НЕ ТОМУ, КТО УЖЕ БЫЛ; РАЗОБРАННАЯ — НИКОМУ', async () => {
    const forNew = await launch({ audience: { kind: 'NEW' } })
    expect((await listFor(me.guestId))?.offer).toBeNull()
    expect((await listFor(newcomer.guestId))?.offer?.title['ru']).toBe('Вторник ×2')
    await prisma.forTenant(venue, (tx) =>
      tx.offer.update({ where: { id: forNew }, data: { status: 'ENDED' } }),
    )

    const single = await launch({
      type: 'PROMO_ON_CHECK',
      limits: { totalQty: 1 },
      reward: {
        kind: 'GIFT_CODE',
        gift: { kind: 'FIXED_OFF', amount: 10_000 },
        validityDays: 7,
      },
    })
    expect((await listFor(me.guestId))?.offer).not.toBeNull()
    await prisma.forTenant(venue, (tx) =>
      tx.offerGrant.create({
        data: {
          tenantId: venue,
          offerId: single,
          guestId: newcomer.guestId,
          code: randomUUID().slice(0, 12),
          nonce: randomUUID(),
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      }),
    )
    expect((await listFor(me.guestId))?.offer).toBeNull()
  })

  it('КОНТРОЛЬНОЙ ГРУППЕ — НИ СТАВКИ, НИ АКЦИЙ: КАССА ИХ НЕ ДАСТ', async () => {
    const offer = await launch({})
    await prisma.forTenant(venue, (tx) =>
      tx.membership.update({ where: { id: me.membershipId }, data: { isControlGroup: true } }),
    )
    expect(await listFor(me.guestId)).toMatchObject({ earnRate: 0, offer: null })
    expect((await listFor(newcomer.guestId))?.offer).not.toBeNull()

    await prisma.forTenant(venue, async (tx) => {
      await tx.membership.update({
        where: { id: me.membershipId },
        data: { isControlGroup: false },
      })
      await tx.offer.update({ where: { id: offer }, data: { status: 'ENDED' } })
    })
  })

  it('ЧУЖОЕ НЕ ПРОТЕКАЕТ: МЕСТО, АКЦИЯ И БАЛЛЫ ОДНОГО ЗАВЕДЕНИЯ — НЕ У СОСЕДНЕГО', async () => {
    const neighbour = await createTenant(prisma)
    await prisma.forTenant(neighbour, (tx) =>
      tx.tenant.update({
        where: { id: neighbour },
        data: { settings: { baseEarnRate: 3, directory: { listed: true } }, status: 'ACTIVE' },
      }),
    )
    const offer = await launch({})
    await request(server())
      .put('/v1/admin/settings/brand/place')
      .set('Authorization', owner())
      .send({ category: 'SUSHI', point: IZBA })
      .expect(200)

    const response = await request(server())
      .get('/v1/guest/venue-list')
      .set('Authorization', `Bearer ${signGuestToken({ guestId: me.guestId }, SECRET)}`)
      .expect(200)
    const item = VenueList.parse(response.body).items.find((one) => one.tenantId === neighbour)
    expect(item).toMatchObject({ category: null, point: null, offer: null, points: null })

    await prisma.forTenant(venue, (tx) =>
      tx.offer.update({ where: { id: offer }, data: { status: 'ENDED' } }),
    )
  })

  it('без входа — отказ', async () => {
    await request(server()).get('/v1/guest/venue-list').expect(401)
  })
})
