import { randomBytes, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  ClaimPromoInviteResult,
  FindPromoRecipientResult,
  SendPromoMessageResult,
} from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { resetEnvCache } from '../../src/common/config/env'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import type { PrismaService } from '../../src/core/prisma.service'
import type { TelegramPerson } from '../../src/identity/telegram-api'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'
import { TelegramUsernameService } from '../../src/identity/telegram-username.service'
import { signPromoRequest } from '../../src/integrations/positive-promos'

import {
  createLedgerTestContext,
  createTenant,
  type LedgerTestContext,
} from './ledger-test-context'

/**
 * Промокод конкретному гостю. docs/02, разделы 2.19 и 3.12.
 *
 * API — под ролью приложения; Telegram и POSitive подставные. Главное здесь — КОМУ НЕ УЙДЁТ:
 * новому хозяину ника, гостю чужой сети, второму открывшему ссылку.
 */

const SECRET = 'promo-recipients-secret-not-used-anywhere-else'
const KEY = 'AbCdEfGhIjKlMnOpQrStUv'

let context: LedgerTestContext
let owner: PrismaService
let app: INestApplication
let usernames: TelegramUsernameService
let positive: Server
let sent: Array<{ chatId: string; text: string; button?: { text: string; url: string } }> = []
/** Кем Telegram считает числовой id сейчас; нет строки — «chat not found». */
const people = new Map<string, TelegramPerson | 'down'>()
let personAsked: string[] = []
const blocked = new Set<string>()
const secrets = new Map<string, string>()
let invited: Array<{ signed: boolean; body: Record<string, unknown> }> = []
let inviteReply: object = { ok: false, problem: 'not_found' }

const deliver = (chatId: string, text: string, button?: { text: string; url: string }) => {
  if (blocked.has(chatId)) {
    return Promise.reject(new Error('Forbidden: bot was blocked by the user'))
  }
  sent.push({ chatId, text, ...(button === undefined ? {} : { button }) })
  return Promise.resolve(sent.length)
}

const telegram = {
  sendMessage: (chatId: string, text: string) => deliver(chatId, text),
  sendMessageWithCard: deliver,
  getPerson: (id: string) => {
    personAsked.push(id)
    const person = people.get(id)
    return person === 'down' ? Promise.reject(new Error('сеть')) : Promise.resolve(person ?? null)
  },
}

const server = (): Server => app.getHttpServer() as Server
const pos = (tenantId: string, role = 'POS_LINK'): string =>
  `Bearer ${signAccessToken({ tenantId, actorId: null, role }, SECRET, 3600)}`

const find = async (tenantId: string, username: string): Promise<FindPromoRecipientResult> =>
  FindPromoRecipientResult.parse(
    (
      await request(server())
        .post('/v1/pos/promo-recipients/find')
        .set('Authorization', pos(tenantId))
        .send({ username })
        .expect(200)
    ).body,
  )

const send = async (tenantId: string, guestId: string, promoId: string, attempt = 1) =>
  SendPromoMessageResult.parse(
    (
      await request(server())
        .post('/v1/pos/promo-recipients/messages')
        .set('Authorization', pos(tenantId))
        .send({ guestId, promoId, attempt, text: 'Привет, Ира! Дарю промокод IRA20' })
        .expect(200)
    ).body,
  )

const claim = async (guestId: string, tenantId: string, key = KEY) =>
  ClaimPromoInviteResult.parse(
    (
      await request(server())
        .post('/v1/guest/promo-codes/invite')
        .set('Authorization', `Bearer ${signGuestToken({ guestId }, SECRET)}`)
        .send({ tenantId, key })
        .expect(200)
    ).body,
  )

/** Гость с Telegram: ник в нашей базе и ник у самого Telegram могут расходиться. */
const person = async (nick: string | null, ...tenants: string[]) => {
  const telegramId = String(randomBytes(5).readUIntBE(0, 5))
  const phone = `+66${String(randomBytes(4).readUInt32BE(0)).padStart(10, '1')}`
  const { id } = await owner.guest.create({
    data: {
      displayName: 'Ирина С.',
      locale: 'ru',
      phoneE164: phone,
      identities: {
        create: {
          provider: 'TELEGRAM',
          externalId: telegramId,
          username: nick,
          usernameAt: new Date(),
        },
      },
    },
    select: { id: true },
  })
  for (const tenantId of tenants) {
    await owner.membership.create({ data: { guestId: id, tenantId, source: 'ORGANIC' } })
  }
  people.set(telegramId, { username: nick, displayName: 'Ирина' })
  return { id, telegramId, phone }
}

const nick = (): string => `ira_${randomBytes(5).toString('hex')}`
const stored = async (telegramId: string) =>
  (await owner.guestIdentity.findFirstOrThrow({ where: { externalId: telegramId } })).username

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
      const body = JSON.parse(raw) as Record<string, unknown>
      const want = signPromoRequest(
        'invite',
        Number(req.headers['x-positive-timestamp']),
        raw,
        secrets.get(String(body['merchantId'])) ?? '',
      )
      const isInvite = (req.url ?? '').endsWith('/invite')
      if (isInvite) invited.push({ signed: want === req.headers['x-positive-signature'], body })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(isInvite ? inviteReply : { covers: [], items: [] }))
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
  process.env['GUEST_APP_URL'] = 'https://card.example.test'
  process.env['POSITIVE_API_URL'] =
    `http://127.0.0.1:${String((positive.address() as AddressInfo).port)}/api/v1`
  resetEnvCache()

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(TelegramBotService)
    .useValue({
      enabled: true,
      api: telegram,
      person: telegram.getPerson,
      username: () => Promise.resolve('BonusOK_bot'),
      usernameOrNull: () => Promise.resolve('BonusOK_bot'),
    })
    .compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()
  usernames = app.get(TelegramUsernameService)
})

afterAll(async () => {
  delete process.env['POSITIVE_API_URL']
  delete process.env['GUEST_APP_URL']
  resetEnvCache()
  await app.close()
  await context.close()
  await new Promise((resolve) => positive.close(resolve))
})

beforeEach(() => {
  sent = []
  personAsked = []
  invited = []
  blocked.clear()
})

describe('Поиск по нику', () => {
  it('С @, БЕЗ НЕГО, ССЫЛКОЙ И В ЛЮБОМ РЕГИСТРЕ — ТОТ ЖЕ ГОСТЬ', async () => {
    const tenantId = await createTenant(owner)
    const name = nick()
    const guest = await person(name, tenantId)

    for (const typed of [name, `@${name}`, ` @${name.toUpperCase()} `, `https://t.me/${name}`]) {
      expect(await find(tenantId, typed)).toMatchObject({
        state: 'found',
        recipient: {
          guestId: guest.id,
          displayName: 'Ирина С.',
          telegramId: guest.telegramId,
          guest: { guestIds: [guest.id], phone: guest.phone },
          reach: { refusal: null, telegram: 'READY' },
        },
      })
    }
  })

  it('ГОСТЬ ЧУЖОЙ СЕТИ — КАК ВЫДУМАННЫЙ, И TELEGRAM О НЁМ НЕ СПРАШИВАЕМ', async () => {
    const [mine, foreign] = [await createTenant(owner), await createTenant(owner)]
    const name = nick()
    await person(name, foreign)

    expect(await find(mine, name)).toEqual({ state: 'not_found' })
    expect(await find(mine, nick())).toEqual({ state: 'not_found' })
    expect(await find(mine, 'не ник')).toEqual({ state: 'not_found' })
    expect(personAsked).toEqual([])
  })

  it('НИК СМЕНИЛСЯ ИЛИ ДОСТАЛСЯ ДРУГОМУ — ПРЕЖНЕГО ХОЗЯИНА ПО НЕМУ НЕ НАХОДИМ', async () => {
    const tenantId = await createTenant(owner)
    const [old, fresh] = [nick(), nick()]
    const guest = await person(old, tenantId)
    people.set(guest.telegramId, { username: fresh, displayName: 'Ирина' })

    expect(await find(tenantId, old)).toEqual({ state: 'not_found' })
    // Заодно узнали нынешний ник: по нему гость находится.
    expect(await find(tenantId, fresh)).toMatchObject({ recipient: { guestId: guest.id } })

    people.set(guest.telegramId, { username: null, displayName: 'Ирина' })
    expect(await find(tenantId, fresh)).toEqual({ state: 'not_found' })
    expect(await stored(guest.telegramId)).toBeNull()
  })

  it('ДВЕ СТРОКИ С ОДНИМ НИКОМ — ВЕРИМ ТОЙ, КОТОРУЮ ПОДТВЕРДИЛ TELEGRAM', async () => {
    const tenantId = await createTenant(owner)
    const name = nick()
    const real = await person(name, tenantId)
    const former = await person(name, tenantId)
    people.set(former.telegramId, { username: 'someone_else', displayName: null })

    expect(await find(tenantId, name)).toMatchObject({ recipient: { guestId: real.id } })
  })

  it('TELEGRAM НЕ ВИДИТ ЧЕЛОВЕКА — «НЕ НАЙДЕН», НЕ ОТВЕТИЛ — «НЕ СВЕРИЛИ»', async () => {
    const tenantId = await createTenant(owner)
    const name = nick()
    const guest = await person(name, tenantId)

    people.delete(guest.telegramId)
    expect(await find(tenantId, name)).toEqual({ state: 'not_found' })
    people.set(guest.telegramId, 'down')
    expect(await find(tenantId, name)).toEqual({ state: 'unverified' })
  })

  it('У СТОЙКИ НИК НЕ ИЩУТ: КАССИР И МЕНЕДЖЕР ПОЛУЧАЮТ 403', async () => {
    const tenantId = await createTenant(owner)
    for (const role of ['CASHIER', 'MANAGER']) {
      for (const path of ['find', 'messages']) {
        await request(server())
          .post(`/v1/pos/promo-recipients/${path}`)
          .set('Authorization', pos(tenantId, role))
          .send({ username: 'ira_phuket' })
          .expect(403)
      }
    }
  })
})

describe('Ник запоминается', () => {
  it('У НОВОГО ХОЗЯИНА ПОЯВИЛСЯ — У ПРЕЖНЕГО СТЁРЛИ; БЕЗ НИКА — ПУСТО', async () => {
    const name = nick()
    const [before, after] = [await person(name), await person(null)]

    await usernames.remember(after.telegramId, `${name.toUpperCase()}`)
    expect(await stored(after.telegramId)).toBe(name)
    expect(await stored(before.telegramId)).toBeNull()

    await usernames.remember(after.telegramId, null)
    expect(await stored(after.telegramId)).toBeNull()
  })
})

describe('Сообщение ботом', () => {
  it('ДВА НАЖАТИЯ — ОДНО СООБЩЕНИЕ, КНОПКА ВЕДЁТ В «МОИ ПРОМОКОДЫ»', async () => {
    const tenantId = await createTenant(owner)
    const guest = await person(nick(), tenantId)
    const promoId = randomUUID()

    const [first, second] = await Promise.all([
      send(tenantId, guest.id, promoId),
      send(tenantId, guest.id, promoId),
    ])
    expect([first, second].filter((row) => row.ok && !row.repeated)).toHaveLength(1)
    expect(await send(tenantId, guest.id, promoId)).toMatchObject({
      ok: true,
      repeated: true,
      delivery: 'SENT',
    })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      chatId: guest.telegramId,
      button: { text: 'Открыть карту', url: 'https://card.example.test/promo-codes' },
    })
  })

  it('ГОСТЬ ЗАБЛОКИРОВАЛ БОТА — ОТКАЗ ВИДЕН; НОВАЯ ПОПЫТКА ПОСЛЕ ОТКАЗА ДОХОДИТ', async () => {
    const tenantId = await createTenant(owner)
    const guest = await person(nick(), tenantId)
    const promoId = randomUUID()
    blocked.add(guest.telegramId)

    expect(await send(tenantId, guest.id, promoId)).toMatchObject({
      ok: true,
      delivery: 'FAILED',
      failure: 'BOT_BLOCKED',
    })
    blocked.clear()
    expect(await send(tenantId, guest.id, promoId, 2)).toMatchObject({ delivery: 'SENT' })
  })

  it('ГОСТЬ ОСТАНОВИЛ ПЕРЕПИСКУ ИЛИ НЕ ИЗ ЭТОГО ЗАВЕДЕНИЯ — НЕ ПИШЕМ', async () => {
    const [tenantId, foreign] = [await createTenant(owner), await createTenant(owner)]
    const guest = await person(nick(), tenantId)
    await send(tenantId, guest.id, randomUUID())
    await owner.guestDialog.updateMany({
      where: { tenantId, guestId: guest.id },
      data: { stoppedAt: new Date() },
    })
    sent = []

    expect(await send(tenantId, guest.id, randomUUID())).toEqual({ ok: false, refusal: 'STOPPED' })
    expect(await send(foreign, guest.id, randomUUID())).toEqual({ ok: false, refusal: 'NOT_FOUND' })
    expect(sent).toEqual([])
  })

  it('ЖАЛОБА ГОСТЯ ОСТАЁТСЯ БЕЗ ОТВЕТА: ПРОМОКОД ЕЁ НЕ ЗАКРЫВАЕТ', async () => {
    const tenantId = await createTenant(owner)
    const guest = await person(nick(), tenantId)
    const { id } = await owner.guestMessage.create({
      data: { tenantId, guestId: guest.id, kind: 'COMPLAINT', text: 'Долго несли счёт' },
    })

    expect(await send(tenantId, guest.id, randomUUID())).toMatchObject({ ok: true })
    expect(await owner.guestMessage.findUniqueOrThrow({ where: { id } })).toMatchObject({
      reply: null,
      repliedAt: null,
    })
  })
})

describe('Приглашение', () => {
  const item = {
    id: randomUUID(),
    code: 'IRA20',
    kind: 'pct',
    percent: 20,
    amount: null,
    gift: null,
    minOrder: 0,
    venues: ['Kefir'],
    startsOn: null,
    endsOn: null,
    status: 'active',
    balance: null,
    freeDelivery: false,
    withPoints: false,
    firstOrderOnly: false,
    channels: ['till'],
  }

  it('НАЧАЛО ССЫЛКИ: С КЛЮЧОМ РОВНО 64 ЗНАКА — ПРЕДЕЛ TELEGRAM', async () => {
    const tenantId = await createTenant(owner)
    const response = await request(server())
      .get('/v1/pos/promo-recipients/invite-link')
      .set('Authorization', pos(tenantId))
      .expect(200)
    const { prefix } = response.body as { prefix: string }

    expect(prefix).toBe(`https://t.me/BonusOK_bot?start=${tenantId}_gift_`)
    expect(`${prefix}${KEY}`.split('start=')[1]).toHaveLength(64)
  })

  it('КОД ПРИНЯТ — ГОСТЬ СТАЛ УЧАСТНИКОМ; ПОВТОР ВТОРОГО УЧАСТИЯ НЕ ЗАВОДИТ', async () => {
    const tenantId = await createTenant(owner)
    const merchantId = await link(tenantId)
    const guest = await person(null)
    inviteReply = { ok: true, already: false, senderName: 'Данил', item }

    expect(await claim(guest.id, tenantId)).toMatchObject({
      ok: true,
      senderName: 'Данил',
      item: { code: 'IRA20' },
    })
    await claim(guest.id, tenantId)

    expect(await owner.membership.count({ where: { tenantId, guestId: guest.id } })).toBe(1)
    expect(invited[0]).toMatchObject({
      signed: true,
      body: { merchantId, key: KEY, name: 'Ирина С.', guestIds: [guest.id], phone: guest.phone },
    })
  })

  it('ОТКАЗ ИЛИ МОЛЧАНИЕ КАССЫ — В ГОСТИ НЕ ЗАПИСЫВАЕМ', async () => {
    const tenantId = await createTenant(owner)
    await link(tenantId)
    const guest = await person(null)

    inviteReply = { ok: false, problem: 'bound_other' }
    expect(await claim(guest.id, tenantId)).toEqual({ ok: false, problem: 'bound_other' })
    inviteReply = { oops: true }
    expect(await claim(guest.id, tenantId)).toEqual({ ok: false, problem: 'unavailable' })
    expect(await claim(guest.id, await createTenant(owner))).toEqual({
      ok: false,
      problem: 'unavailable',
    })
    expect(await owner.membership.count({ where: { guestId: guest.id } })).toBe(0)
  })
})
