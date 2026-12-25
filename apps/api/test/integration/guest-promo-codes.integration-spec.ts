import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { ClaimPromoCodeResult, GuestPromoCodes, PosPromoGuest } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { resetEnvCache } from '../../src/common/config/env'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import type { PrismaService } from '../../src/core/prisma.service'
import { signPromoRequest } from '../../src/integrations/positive-promos'

import {
  createLedgerTestContext,
  createMembershipFixture,
  createTenant,
  type LedgerTestContext,
} from './ledger-test-context'

/**
 * «Мои промокоды» гостя. docs/02, раздел 2.19.
 *
 * POSitive здесь — подставной сервер: проверяем, ЧТО у неё спрашивают (подпись, гость, телефон,
 * сеть) и как приложение переживает её молчание. Сам API ходит в базу ролью приложения, поэтому
 * заодно проверены политики: связка и участия читаются в своих контурах.
 */

const SECRET = 'promo-codes-secret-not-used-anywhere-else'

interface Asked {
  action: string
  signed: boolean
  body: { merchantId: string; guestIds: string[]; membershipIds: string[]; phone: string | null }
}

const item = (id: string, over: object = {}) => ({
  id,
  code: `CODE${id}`,
  kind: 'pct',
  percent: 20,
  amount: null,
  gift: null,
  minOrder: 0,
  venues: ['Kefir'],
  startsOn: null,
  endsOn: '2027-01-31',
  status: 'active',
  balance: null,
  freeDelivery: false,
  withPoints: false,
  firstOrderOnly: false,
  channels: ['till', 'site'],
  ...over,
})

let context: LedgerTestContext
let owner: PrismaService
let app: INestApplication
let positive: Server
const secrets = new Map<string, string>()
let asked: Asked[] = []
let answer: (ask: Asked) => { status?: number; body: object }

const server = (): Server => app.getHttpServer() as Server
const asGuest = (guestId: string) => `Bearer ${signGuestToken({ guestId }, SECRET)}`

const list = async (guestId: string): Promise<GuestPromoCodes> =>
  (
    await request(server())
      .get('/v1/guest/promo-codes')
      .set('Authorization', asGuest(guestId))
      .expect(200)
  ).body as GuestPromoCodes

const claim = async (guestId: string, code: string): Promise<ClaimPromoCodeResult> =>
  (
    await request(server())
      .post('/v1/guest/promo-codes')
      .set('Authorization', asGuest(guestId))
      .send({ code })
      .expect(200)
  ).body as ClaimPromoCodeResult

/** Связка заведения с кассой; возвращает его номер в POSitive. */
const link = async (tenantId: string): Promise<string> => {
  const posMerchantId = `pos-${randomUUID()}`
  const webhookSecret = `whsec-${randomUUID()}`
  secrets.set(posMerchantId, webhookSecret)
  await owner.posLink.create({ data: { tenantId, posMerchantId, webhookSecret } })
  return posMerchantId
}

beforeAll(async () => {
  positive = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')))
    req.on('end', () => {
      const action = (req.url ?? '').split('/').pop() ?? ''
      const body = JSON.parse(raw) as Asked['body']
      const want = signPromoRequest(
        action,
        Number(req.headers['x-positive-timestamp']),
        raw,
        secrets.get(body.merchantId) ?? '',
      )
      const ask = { action, body, signed: want === req.headers['x-positive-signature'] }
      asked.push(ask)
      const reply = answer(ask)
      res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(reply.body))
    })
  })
  await new Promise<void>((resolve) => positive.listen(0, '127.0.0.1', resolve))

  context = await createLedgerTestContext()
  owner = context.prisma

  const appRole = process.env['DATABASE_URL_TEST_APP_ROLE']
  if (appRole === undefined || appRole === '') {
    throw new Error('Не задан DATABASE_URL_TEST_APP_ROLE')
  }
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  process.env['DATABASE_URL'] = appRole
  process.env['POSITIVE_API_URL'] =
    `http://127.0.0.1:${String((positive.address() as AddressInfo).port)}/api/v1`
  resetEnvCache()

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()
})

afterAll(async () => {
  delete process.env['POSITIVE_API_URL']
  resetEnvCache()
  await app.close()
  await context.close()
  await new Promise((resolve) => positive.close(resolve))
})

beforeEach(() => {
  asked = []
  answer = () => ({ body: { covers: [], items: [] } })
})

describe('Список', () => {
  it('заведений на кассе POSitive нет — раздел выключен и никого не спрашиваем', async () => {
    const guest = await createMembershipFixture(owner)
    expect(await list(guest.guestId)).toEqual({ state: 'off', items: [] })
    expect(asked).toEqual([])
  })

  it('спрашивает подписанным запросом: гость, телефон, его участие', async () => {
    const guest = await createMembershipFixture(owner)
    const merchantId = await link(guest.tenantId)
    answer = () => ({ body: { covers: [merchantId], items: [item('1')], later: true } })

    expect(await list(guest.guestId)).toMatchObject({ state: 'ready', items: [{ code: 'CODE1' }] })
    expect(asked).toEqual([
      {
        action: 'list',
        signed: true,
        body: {
          merchantId,
          guestIds: [guest.guestId],
          membershipIds: [guest.membershipId],
          phone: guest.guestPhone,
        },
      },
    ])
  })

  it('вторую точку того же аккаунта не спрашивает; чужие участия не называет', async () => {
    const guest = await createMembershipFixture(owner)
    const secondTenant = await createTenant(owner)
    const second = await owner.membership.create({
      data: { guestId: guest.guestId, tenantId: secondTenant },
    })
    const both = [await link(guest.tenantId), await link(secondTenant)]
    answer = () => ({ body: { covers: both, items: [item('1')] } })

    expect((await list(guest.guestId)).items).toHaveLength(1)
    expect(asked).toHaveLength(1)
    expect(asked[0]?.body.membershipIds).not.toContain(second.id)
  })

  it('«Заказать с кодом» — только заведения гостя с сайтом, где код принимают; связки гостю не уходят', async () => {
    const guest = await createMembershipFixture(owner)
    const noSite = await createTenant(owner)
    await owner.membership.create({ data: { guestId: guest.guestId, tenantId: noSite } })
    const { brandName } = await owner.tenant.update({
      where: { id: guest.tenantId },
      data: { settings: { ordering: { mode: 'EXTERNAL_LINK', url: 'https://kefir.asia/' } } },
    })
    const both = [await link(guest.tenantId), await link(noSite)]
    answer = () => ({
      body: {
        covers: both,
        items: [
          item('1', { siteVenues: [...both, 'pos-stranger'] }),
          item('2', { siteVenues: [] }),
        ],
      },
    })

    const { items } = await list(guest.guestId)
    expect(items[0]?.order).toEqual([
      { venueId: guest.tenantId, name: brandName, url: 'https://kefir.asia/' },
    ])
    expect(items[1]?.order).toEqual([])
    expect(items[0]).not.toHaveProperty('siteVenues')
  })

  it('незнакомый вид кода не роняет остальные', async () => {
    const guest = await createMembershipFixture(owner)
    await link(guest.tenantId)
    answer = () => ({ body: { items: [item('1', { kind: 'cashback' }), item('2')] } })
    expect((await list(guest.guestId)).items.map((row) => row.id)).toEqual(['2'])
  })

  it.each([
    ['ошибка', { status: 500, body: {} }],
    ['прежняя версия', { status: 404, body: { message: 'Cannot POST' } }],
    ['чужой ответ', { body: { hello: 1 } }],
  ])('POSitive: %s — «не отвечает», а не «промокодов нет»', async (_name, reply) => {
    const guest = await createMembershipFixture(owner)
    await link(guest.tenantId)
    answer = () => reply
    expect(await list(guest.guestId)).toEqual({ state: 'down', items: [] })
  })

  it('без входа — 401', async () => {
    await request(server()).get('/v1/guest/promo-codes').expect(401)
  })
})

describe('Ввод кода', () => {
  it('принятый код возвращается с условиями', async () => {
    const guest = await createMembershipFixture(owner)
    await link(guest.tenantId)
    answer = () => ({ body: { ok: true, already: false, covers: [], item: item('1') } })
    expect(await claim(guest.guestId, ' code1 ')).toMatchObject({ ok: true, already: false })
    expect(asked[0]).toMatchObject({ action: 'claim', signed: true, body: { code: 'code1' } })
  })

  it('два аккаунта: «истёк» первого не теряется за «нет такого» второго', async () => {
    const guest = await createMembershipFixture(owner)
    const other = await createTenant(owner)
    await owner.membership.create({ data: { guestId: guest.guestId, tenantId: other } })
    const first = await link(guest.tenantId)
    await link(other)
    answer = (ask) => ({
      body: { ok: false, problem: ask.body.merchantId === first ? 'expired' : 'not_found' },
    })
    expect(await claim(guest.guestId, 'OLD')).toEqual({ ok: false, problem: 'expired' })
    expect(asked).toHaveLength(2)
  })

  it('кассы нет или молчит — «недоступно»; пустой код — 400', async () => {
    const guest = await createMembershipFixture(owner)
    expect(await claim(guest.guestId, 'ANY')).toEqual({ ok: false, problem: 'unavailable' })
    await request(server())
      .post('/v1/guest/promo-codes')
      .set('Authorization', asGuest(guest.guestId))
      .send({ code: '  ' })
      .expect(400)
  })
})

describe('Касса: чьи промокоды искать', () => {
  const ref = (tenantId: string, role: 'POS_LINK' | 'CASHIER', membershipId: string) =>
    request(server())
      .get('/v1/pos/guest/promo-ref')
      .query({ membershipId })
      .set(
        'Authorization',
        `Bearer ${signAccessToken({ tenantId, actorId: null, role }, SECRET, 3600)}`,
      )

  it('связке — гость и телефон; чужому участию — 404; кассиру — 403', async () => {
    const guest = await createMembershipFixture(owner)
    const stranger = await createMembershipFixture(owner)
    const res = await ref(guest.tenantId, 'POS_LINK', guest.membershipId).expect(200)
    expect(res.body as PosPromoGuest).toEqual({
      guestIds: [guest.guestId],
      membershipIds: [guest.membershipId],
      phone: guest.guestPhone,
    })
    await ref(guest.tenantId, 'POS_LINK', stranger.membershipId).expect(404)
    await ref(guest.tenantId, 'CASHIER', guest.membershipId).expect(403)
  })
})
