import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import { hashSecret } from '../../src/common/crypto/hash-secret'
import { newSiteKey } from '../../src/integrations/site-key'

import { createMembershipFixture, type MembershipFixture } from './ledger-test-context'

/**
 * «Заказать» из приложения: билет гостя и обмен на сайте. docs/02, раздел 5.6.11.
 *
 * Гость берёт билет → сайт ключом меняет его на имя и телефон. Любой отказ сайту —
 * один 401: просрочен, повтор, чужое заведение, плохой ключ. Чужой гость билета
 * в заведение, где он не участник, не получает вовсе.
 */

const SECRET = 'order-ticket-secret-not-used-anywhere-else'
const ORDER_URL = 'https://kefir.example/menu'

let app: INestApplication
let prisma: PrismaService
let guest: MembershipFixture
let other: MembershipFixture
let guestToken: string
let siteKey: string
let otherSiteKey: string

const server = (): Server => app.getHttpServer() as Server

const setOrderUrl = (tenantId: string, url: string | null): Promise<unknown> =>
  prisma.tenant.update({
    where: { id: tenantId },
    data: { settings: url === null ? {} : { ordering: { mode: 'EXTERNAL_LINK', url } } },
  })

const addSiteKey = async (tenantIds: string[]): Promise<string> => {
  const key = newSiteKey()
  await prisma.siteKey.create({
    data: { name: `site-${randomUUID()}`, keyHash: hashSecret(key), tenantIds },
  })
  return key
}

const issue = (venueId: string, token = guestToken): request.Test =>
  request(server())
    .post(`/v1/guest/venues/${venueId}/order-ticket`)
    .set('Authorization', `Bearer ${token}`)

const ticketOf = async (venueId = guest.tenantId): Promise<string> => {
  const response = await issue(venueId).expect(200)
  const url = new URL((response.body as { url: string }).url)
  return url.hash.replace('#lt=', '')
}

const redeem = (ticket: string, key: string | null = siteKey): request.Test => {
  const call = request(server()).post('/v1/integrations/site/order-ticket/redeem')
  return (key === null ? call : call.set('Authorization', `Bearer ${key}`)).send({ ticket })
}

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  prisma = moduleRef.get(PrismaService)

  guest = await createMembershipFixture(prisma)
  other = await createMembershipFixture(prisma)
  await prisma.guest.update({ where: { id: guest.guestId }, data: { displayName: 'Анна' } })
  await setOrderUrl(guest.tenantId, ORDER_URL)
  await setOrderUrl(other.tenantId, 'https://other.example')

  guestToken = signGuestToken({ guestId: guest.guestId }, SECRET)
  siteKey = await addSiteKey([guest.tenantId])
  otherSiteKey = await addSiteKey([other.tenantId])
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('Выдача билета гостю', () => {
  it('адрес сайта заведения с билетом во фрагменте; в базе — только хеш', async () => {
    const response = await issue(guest.tenantId).expect(200)
    const url = new URL((response.body as { url: string }).url)

    expect(`${url.origin}${url.pathname}`).toBe(ORDER_URL)
    expect(url.hash).toMatch(/^#lt=[A-Za-z0-9_-]{43}$/)

    const ticket = url.hash.slice('#lt='.length)
    const row = await prisma.orderTicket.findUnique({ where: { ticketHash: hashSecret(ticket) } })
    expect(row).toMatchObject({ tenantId: guest.tenantId, guestId: guest.guestId, usedAt: null })
    const ttl = (row?.expiresAt.getTime() ?? 0) - Date.now()
    expect(ttl).toBeGreaterThan(100_000)
    expect(ttl).toBeLessThanOrEqual(120_000)
    expect(await prisma.orderTicket.count({ where: { ticketHash: ticket } })).toBe(0)
  })

  it('новый билет гасит прежний: живой билет у гостя в заведении один', async () => {
    const first = await ticketOf()
    const second = await ticketOf()
    await redeem(first).expect(401)
    await redeem(second).expect(200)
  })

  it('ЧУЖОЙ ГОСТЬ: в заведение, где гость не участник, билета нет — 404', async () => {
    await issue(other.tenantId).expect(404)
  })

  it('у заведения нет сайта — 404, приложение откроет голый адрес', async () => {
    const plain = await createMembershipFixture(prisma)
    await issue(plain.tenantId, signGuestToken({ guestId: plain.guestId }, SECRET)).expect(404)
  })

  it('без входа — 401, не uuid — 400', async () => {
    await request(server()).post(`/v1/guest/venues/${guest.tenantId}/order-ticket`).expect(401)
    await issue('kefir').expect(400)
  })
})

describe('Обмен билета сайтом', () => {
  it('ключ своего заведения: имя, телефон, язык, участие и заведение', async () => {
    const response = await redeem(await ticketOf()).expect(200)
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: guest.tenantId } })

    expect(response.body).toEqual({
      membershipId: guest.membershipId,
      name: 'Анна',
      phone: guest.guestPhone,
      locale: 'ru',
      venue: { id: guest.tenantId, name: tenant.brandName },
    })
  })

  it('ПОВТОР: второй обмен того же билета — 401', async () => {
    const ticket = await ticketOf()
    await redeem(ticket).expect(200)
    const again = await redeem(ticket).expect(401)
    expect(JSON.stringify(again.body)).not.toMatch(/использ|просроч|used|expired/i)
  })

  it('ГОНКА: два одновременных обмена — ровно один успешен', async () => {
    const ticket = await ticketOf()
    const statuses = (await Promise.all([redeem(ticket), redeem(ticket)])).map((r) => r.status)
    expect(statuses.sort()).toEqual([200, 401])
  })

  it('ПРОСРОЧЕН: после 120 с — 401', async () => {
    const ticket = await ticketOf()
    await prisma.orderTicket.update({
      where: { ticketHash: hashSecret(ticket) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    })
    await redeem(ticket).expect(401)
  })

  it('ЧУЖОЕ ЗАВЕДЕНИЕ: ключ другого сайта — 401, и билет при этом не сгорает', async () => {
    const ticket = await ticketOf()
    await redeem(ticket, otherSiteKey).expect(401)
    await redeem(ticket).expect(200)
  })

  it('ПЛОХОЙ КЛЮЧ: нет, чужой, отозван — один и тот же 401', async () => {
    const ticket = await ticketOf()
    const revoked = await addSiteKey([guest.tenantId])
    await prisma.siteKey.update({
      where: { keyHash: hashSecret(revoked) },
      data: { revokedAt: new Date() },
    })

    // По одному: четыре одновременных отказа ловили ECONNRESET на CI (15.12.2026).
    const answers: request.Response[] = []
    for (const key of [null, newSiteKey(), revoked, 'not-a-key']) {
      answers.push(await redeem(ticket, key))
    }
    expect(answers.map((r) => r.status)).toEqual([401, 401, 401, 401])
    expect(new Set(answers.map((r) => JSON.stringify(r.body))).size).toBe(1)
    await redeem(ticket).expect(200)
  })

  it('выдуманный билет — 401, не билет вовсе — 400', async () => {
    await redeem('A'.repeat(43)).expect(401)
    await redeem('<script>').expect(400)
    await request(server())
      .post('/v1/integrations/site/order-ticket/redeem')
      .set('Authorization', `Bearer ${siteKey}`)
      .send({ ticket: 'A'.repeat(43), tenantId: other.tenantId })
      .expect(400)
  })
})

describe('Роль приложения', () => {
  /** Тесты ходят владельцем базы; права проверяем той ролью, что работает в бою. */
  const asApp = <T>(
    fn: (tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0]) => Promise<T>,
  ) =>
    prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE positive_app`
      return fn(tx)
    })

  it('КЛЮЧИ САЙТОВ РОЛИ ПРИЛОЖЕНИЯ НЕ ВИДНЫ ВОВСЕ', async () => {
    await expect(asApp((tx) => tx.$queryRaw`SELECT * FROM "SiteKey"`)).rejects.toThrow(
      /permission denied/i,
    )
  })

  it('обмен через функцию работает и под ролью приложения', async () => {
    const ticket = await ticketOf()
    const rows = await asApp(
      (tx) =>
        tx.$queryRaw<Array<{ membershipId: string }>>`
        SELECT * FROM redeem_order_ticket(${hashSecret(siteKey)}::text, ${hashSecret(ticket)}::text)
      `,
    )
    expect(rows.map((row) => row.membershipId)).toEqual([guest.membershipId])
  })

  it('выдача работает под ролью приложения: политики пускают своё заведение и свой билет', async () => {
    const created = await asApp(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.guest_id', ${guest.guestId}, true)`
      const tenant = await tx.tenant.findFirst({
        where: { id: guest.tenantId, memberships: { some: { guestId: guest.guestId } } },
        select: { id: true },
      })
      const foreign = await tx.tenant.findFirst({
        where: { id: other.tenantId, memberships: { some: { guestId: guest.guestId } } },
        select: { id: true },
      })
      await tx.orderTicket.updateMany({
        where: { tenantId: guest.tenantId, guestId: guest.guestId, usedAt: null },
        data: { usedAt: new Date() },
      })
      const ticket = await tx.orderTicket.create({
        data: {
          tenantId: guest.tenantId,
          guestId: guest.guestId,
          ticketHash: hashSecret(randomUUID()),
          expiresAt: new Date(Date.now() + 60_000),
        },
        select: { id: true },
      })
      return { tenant, foreign, ticket }
    })

    expect(created.tenant?.id).toBe(guest.tenantId)
    expect(created.foreign).toBeNull()
    expect(created.ticket.id).toBeTruthy()
  })

  it('ЧУЖОМУ ГОСТЮ БИЛЕТ НЕ ЗАПИСАТЬ: политика проверяет вставку', async () => {
    await expect(
      asApp(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.guest_id', ${other.guestId}, true)`
        return tx.orderTicket.create({
          data: {
            tenantId: guest.tenantId,
            guestId: guest.guestId,
            ticketHash: hashSecret(randomUUID()),
            expiresAt: new Date(Date.now() + 60_000),
          },
        })
      }),
    ).rejects.toThrow(/row-level security|policy/i)
  })

  it('чужие билеты гостю не видны: политика гостевого контура', async () => {
    await ticketOf()
    const seen = await asApp(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.guest_id', ${other.guestId}, true)`
      return tx.orderTicket.count({ where: { guestId: guest.guestId } })
    })
    expect(seen).toBe(0)
  })
})
