import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { Client } from 'pg'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { resetEnvCache } from '../../src/common/config/env'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { LedgerService } from '../../src/core/ledger.service'
import { PrismaService } from '../../src/core/prisma.service'

import {
  createMembershipFixture,
  createTenant,
  idempotencyKey,
  POS_ORIGIN,
} from './ledger-test-context'

/**
 * Гостевой контур целиком: вход по коду → кошелёк → QR → сканирование кассой.
 * docs/02, разделы 1.1–1.2, 2.1–2.2, 3.1.
 *
 * Это и есть финишная проверка Среза 1 в её серверной части: гость получает
 * код, входит, показывает QR, касса находит его и видит баллы.
 */

const SECRET = 'guest-access-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService

const server = (): Server => app.getHttpServer() as Server

interface OtpRequestBody {
  requestId: string
  expiresIn: number
  resendAfter: number
  devCode?: string
}

interface GuestAuthBody {
  accessToken: string
  refreshToken: string
  guest: { id: string; mode: string }
  isNew: boolean
}

/** Свободный диапазон, вне номеров демо-полигона. */
const freshPhone = (): string => `+6693${String(Date.now()).slice(-7)}`

const requestCode = async (phone: string): Promise<OtpRequestBody> => {
  const response = await request(server()).post('/v1/auth/otp/request').send({ phone }).expect(200)
  return response.body as OtpRequestBody
}

const loginGuest = async (phone: string): Promise<GuestAuthBody> => {
  const otp = await requestCode(phone)
  expect(otp.devCode).toBeDefined()

  const verified = await request(server())
    .post('/v1/auth/otp/verify')
    .send({ requestId: otp.requestId, code: otp.devCode })
    .expect(200)

  return verified.body as GuestAuthBody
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
  ledger = moduleRef.get(LedgerService)
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('Вход по коду', () => {
  it('новый гость: запрос кода → вход → isNew', async () => {
    const auth = await loginGuest(freshPhone())

    expect(auth.isNew).toBe(true)
    expect(auth.guest.mode).toBe('TOURIST')
    expect(auth.accessToken.length).toBeGreaterThan(20)
  })

  it('повторный вход того же телефона не создаёт второго гостя', async () => {
    const phone = freshPhone()
    const first = await loginGuest(phone)
    const second = await loginGuest(phone)

    expect(second.isNew).toBe(false)
    expect(second.guest.id).toBe(first.guest.id)
  })

  it('«+66 0…» и «+66…» — один и тот же гость (ревью круга 1, О3)', async () => {
    const digits = String(Date.now()).slice(-7)
    const local = await loginGuest(`+66 093${digits}`)
    const plain = await loginGuest(`+6693${digits}`)

    expect(plain.guest.id).toBe(local.guest.id)
  })

  it('ЯЗЫК ЭКРАНА ВХОДА СТАНОВИТСЯ ЯЗЫКОМ НОВОГО ГОСТЯ, СТАРОМУ НЕ МЕНЯЕТСЯ (круг 3, Б1)', async () => {
    const phone = freshPhone()
    const verify = async (locale: string): Promise<{ guest: { locale: string } }> => {
      const otp = await requestCode(phone)
      const response = await request(server())
        .post('/v1/auth/otp/verify')
        .send({ requestId: otp.requestId, code: otp.devCode, locale })
        .expect(200)
      return response.body as { guest: { locale: string } }
    }

    expect((await verify('th')).guest.locale).toBe('th')
    // Второй вход с английского телефона: выбор гостя не затирается.
    expect((await verify('en')).guest.locale).toBe('th')

    const otp = await requestCode(freshPhone())
    await request(server())
      .post('/v1/auth/otp/verify')
      .send({ requestId: otp.requestId, code: otp.devCode, locale: 'de' })
      .expect(400)
  })

  it('неверный код: пять попыток и запрос блокируется', async () => {
    const otp = await requestCode(freshPhone())

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(server())
        .post('/v1/auth/otp/verify')
        .send({ requestId: otp.requestId, code: '000000' })
        .expect(401)
    }

    // Правильный код после блокировки уже не принимается.
    await request(server())
      .post('/v1/auth/otp/verify')
      .send({ requestId: otp.requestId, code: otp.devCode })
      .expect(401)
  })

  it('четвёртый запрос кода на номер за десять минут отбивается', async () => {
    const phone = freshPhone()
    await requestCode(phone)
    await requestCode(phone)
    await requestCode(phone)

    const refused = await request(server()).post('/v1/auth/otp/request').send({ phone }).expect(400)

    expect(JSON.stringify(refused.body)).toMatch(/RATE_LIMITED/)
  })

  it('SMS-канал честно отвечает, что провайдера ещё нет', async () => {
    const refused = await request(server())
      .post('/v1/auth/otp/request')
      .send({ phone: freshPhone(), channel: 'SMS' })
      .expect(400)

    expect(JSON.stringify(refused.body)).toMatch(/CHANNEL_UNAVAILABLE/)
  })
})

describe('Вход из мини-приложения Telegram', () => {
  const path = '/v1/auth/social/telegram/mini-app'

  it('ПОДДЕЛАННАЯ ПОДПИСЬ НЕ ПУСКАЕТ В ЧУЖУЮ КАРТУ', async () => {
    const forged = 'auth_date=1789600000&user=%7B%22id%22%3A42%7D&hash=' + 'a'.repeat(64)

    const response = await request(server()).post(path).send({ initData: forged })

    expect(response.status).toBe(401)
    expect((response.body as { error: { code: string } }).error.code).toBe(
      'TELEGRAM_INIT_DATA_REJECTED',
    )
  })

  it('МУСОР ВМЕСТО ПОДПИСАННЫХ ДАННЫХ — 400, А НЕ 500', async () => {
    expect((await request(server()).post(path).send({ initData: 'нет' })).status).toBe(400)
    expect((await request(server()).post(path).send({})).status).toBe(400)
  })
})

describe('Гостевое API', () => {
  it('профиль отдаёт маскированный телефон', async () => {
    const phone = freshPhone()
    const auth = await loginGuest(phone)

    const me = await request(server())
      .get('/v1/guest/me')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .expect(200)

    const body = me.body as { phoneMasked: string }
    expect(body.phoneMasked).toBe(`${phone.slice(0, 3)} •• •• ${phone.slice(-4)}`)
    expect(JSON.stringify(me.body)).not.toContain(phone)
  })

  it('кошелёк собирает участия во всех заведениях гостя', async () => {
    // Гость с участиями в двух заведениях и баллами в одном.
    const first = await createMembershipFixture(prisma)
    const second = await createMembershipFixture(prisma)
    const moved = await prisma.membership.update({
      where: { id: second.membershipId },
      data: { guestId: first.guestId },
      select: { id: true },
    })

    await ledger.earn(
      {
        membershipId: first.membershipId,
        amount: 12_000,
        basisAmount: 240_000,
        idempotencyKey: idempotencyKey('guest-wallet'),
        ...POS_ORIGIN,
      },
      first.scope,
    )

    const auth = await loginGuest(first.guestPhone)
    expect(auth.isNew).toBe(false)

    const wallet = await request(server())
      .get('/v1/guest/wallet')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .expect(200)

    const body = wallet.body as {
      totalPoints: number
      memberships: Array<{ tenantId: string; points: number }>
    }

    expect(body.totalPoints).toBe(12_000)
    expect(body.memberships).toHaveLength(2)
    expect(body.memberships.some((m) => m.points === 12_000)).toBe(true)
    // Ссылка на перенесённое участие цела — кошелёк видит оба заведения.
    expect(moved.id).toBe(second.membershipId)
  })

  it('КОШЕЛЁК ПОКАЗЫВАЕТ ПОДАРКИ, НО ТОЛЬКО ЖИВЫЕ И ТОЛЬКО СВОИ', async () => {
    // Ради этого блока и затевалась вся партнёрская механика: гость должен
    // увидеть у себя то, что ему выдали. До сих пор кошелёк про промокоды
    // не знал вовсе, и подарок существовал только в базе.
    const mine = await createMembershipFixture(prisma)
    const stranger = await createMembershipFixture(prisma)

    const makeOffer = async (tenantId: string, title: string): Promise<string> => {
      const offer = await prisma.forTenant(tenantId, async (tx) =>
        tx.offer.create({
          data: {
            tenantId,
            type: 'NETWORK_VOUCHER',
            status: 'LIVE',
            audience: {},
            schedule: {},
            limits: {},
            reward: {},
            visibility: 'PARTNER',
            i18n: { title: { ru: title }, howTo: { ru: ['Покажите код на кассе'] } },
          },
          select: { id: true },
        }),
      )

      return offer.id
    }

    const grant = async (
      tenantId: string,
      guestId: string,
      offerId: string,
      options: { days: number; state?: 'ISSUED' | 'REDEEMED' },
    ): Promise<string> => {
      const code = `W-${Math.random().toString(36).slice(2, 8).toUpperCase()}`

      await prisma.forTenant(tenantId, async (tx) =>
        tx.offerGrant.create({
          data: {
            offerId,
            tenantId,
            guestId,
            code,
            nonce: `nonce-${code}`,
            state: options.state ?? 'ISSUED',
            expiresAt: new Date(Date.now() + options.days * 24 * 60 * 60 * 1000),
          },
        }),
      )

      return code
    }

    const myOffer = await makeOffer(mine.tenantId, 'Ролл в подарок')
    const alienOffer = await makeOffer(stranger.tenantId, 'Чужой подарок')

    const live = await grant(mine.tenantId, mine.guestId, myOffer, { days: 5 })
    const expired = await grant(mine.tenantId, mine.guestId, myOffer, { days: -1 })
    const used = await grant(mine.tenantId, mine.guestId, myOffer, {
      days: 5,
      state: 'REDEEMED',
    })
    const alien = await grant(stranger.tenantId, stranger.guestId, alienOffer, { days: 5 })

    const auth = await loginGuest(mine.guestPhone)

    const wallet = await request(server())
      .get('/v1/guest/wallet')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .expect(200)

    const body = wallet.body as {
      vouchers: Array<{
        code: string
        title: string | null
        expiresInDays: number
        howTo: string[]
      }>
    }

    const codes = body.vouchers.map((voucher) => voucher.code)

    expect(codes).toContain(live)
    // Просроченный в списке — обещание, которое не выполнят у стойки.
    expect(codes).not.toContain(expired)
    // Погашенный тоже: кошелёк отвечает «что я могу получить сейчас».
    expect(codes).not.toContain(used)
    // И главное — чужой подарок не виден. Границу держит политика базы.
    expect(codes).not.toContain(alien)

    const shown = body.vouchers.find((voucher) => voucher.code === live)
    expect(shown?.title).toBe('Ролл в подарок')
    expect(shown?.howTo).toEqual(['Покажите код на кассе'])
    // Срок считает сервер: часы телефона можно перевести.
    expect(shown?.expiresInDays).toBe(5)
  })

  it('КАССА POSITIVE ПОДКЛЮЧЕНА — КОД ПОКАЗЫВАЮТ АДМИНИСТРАТОРУ, А НЕ НА КАССЕ', async () => {
    // Круг 2, Б1: касса POSitive промокоды лояльности не гасит, кассир ответит
    // «Такого купона нет». Шаги лежат в акции с её создания, а касса может
    // подключиться позже, — поэтому меняются при чтении кошелька.
    const linked = await createMembershipFixture(prisma)

    await prisma.posLink.create({
      data: {
        tenantId: linked.tenantId,
        posMerchantId: `pos-${randomUUID().slice(0, 8)}`,
        webhookSecret: `test-secret-${randomUUID()}`,
      },
    })

    const code = `P-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
    // Зеркало промокода, выданного самой кассой POSitive (ветка feat/pos-promo-grants):
    // его касса гасит сама — шаги не трогаем, даже если они наши (ревью круга 2, О2).
    const mirror = `M-${Math.random().toString(36).slice(2, 8).toUpperCase()}`

    await prisma.forTenant(linked.tenantId, async (tx) => {
      const offer = await tx.offer.create({
        data: {
          tenantId: linked.tenantId,
          type: 'GOODWILL',
          status: 'LIVE',
          audience: {},
          schedule: {},
          limits: {},
          reward: {},
          i18n: { title: { ru: 'Десерт' }, howTo: { ru: ['Покажите код на кассе', 'Десерт'] } },
        },
        select: { id: true },
      })

      await tx.offerGrant.create({
        data: {
          offerId: offer.id,
          tenantId: linked.tenantId,
          guestId: linked.guestId,
          code,
          nonce: `nonce-${code}`,
          state: 'ISSUED',
          expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
        },
      })

      await tx.offerGrant.create({
        data: {
          offerId: offer.id,
          tenantId: linked.tenantId,
          guestId: linked.guestId,
          code: mirror,
          nonce: `posgrant:${linked.tenantId}:${mirror}`,
          state: 'ISSUED',
          expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
        },
      })
    })

    const auth = await loginGuest(linked.guestPhone)
    const wallet = await request(server())
      .get('/v1/guest/wallet')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .expect(200)

    const { vouchers } = wallet.body as { vouchers: Array<{ code: string; howTo: string[] }> }
    const shown = vouchers.find((voucher) => voucher.code === code)

    expect(shown?.howTo).toEqual([
      'Покажите код администратору заведения — касса этот код не гасит',
      'Десерт',
    ])
    expect(vouchers.find((voucher) => voucher.code === mirror)?.howTo).toEqual([
      'Покажите код на кассе',
      'Десерт',
    ])
  })

  it('КАССА POSITIVE ГАСИТ ПОДАРКИ (POS_TILL_REDEEMS_CODES=1) — «НА КАССЕ», КРОМЕ ТЕХ, ЧТО ОНА НЕ ПОНИМАЕТ', async () => {
    // 15.12.2026, «единая лояльность»: касса гасит подарки кошелька сама. Баллы и штампы
    // партнёрства она не гасит — такому подарку «покажите на кассе» было бы неправдой.
    const linked = await createMembershipFixture(prisma)

    await prisma.posLink.create({
      data: {
        tenantId: linked.tenantId,
        posMerchantId: `pos-${randomUUID().slice(0, 8)}`,
        webhookSecret: `test-secret-${randomUUID()}`,
      },
    })

    const dessert = `D-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
    const points = `F-${Math.random().toString(36).slice(2, 8).toUpperCase()}`

    await prisma.forTenant(linked.tenantId, async (tx) => {
      for (const [code, reward] of [
        [dessert, { kind: 'FREE_ITEM', itemName: 'Десерт', minCheck: 0 }],
        [points, { kind: 'FIXED_POINTS', amount: 10_000 }],
      ] as const) {
        const offer = await tx.offer.create({
          data: {
            tenantId: linked.tenantId,
            type: 'GOODWILL',
            status: 'LIVE',
            audience: {},
            schedule: {},
            limits: {},
            reward,
            i18n: { title: { ru: code }, howTo: { ru: ['Покажите код на кассе'] } },
          },
          select: { id: true },
        })

        await tx.offerGrant.create({
          data: {
            offerId: offer.id,
            tenantId: linked.tenantId,
            guestId: linked.guestId,
            code,
            nonce: `nonce-${code}`,
            state: 'ISSUED',
            expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
          },
        })
      }
    })

    process.env['POS_TILL_REDEEMS_CODES'] = '1'
    resetEnvCache()

    try {
      const auth = await loginGuest(linked.guestPhone)
      const wallet = await request(server())
        .get('/v1/guest/wallet')
        .set('Authorization', `Bearer ${auth.accessToken}`)
        .expect(200)

      const { vouchers } = wallet.body as { vouchers: Array<{ code: string; howTo: string[] }> }

      expect(vouchers.find((voucher) => voucher.code === dessert)?.howTo).toEqual([
        'Покажите код на кассе',
      ])
      expect(vouchers.find((voucher) => voucher.code === points)?.howTo).toEqual([
        'Покажите код администратору заведения — касса этот код не гасит',
      ])
    } finally {
      delete process.env['POS_TILL_REDEEMS_CODES']
      resetEnvCache()
    }
  })

  it('staff-токен в гостевое API не проходит, гостевой — в бэк-офис', async () => {
    const fixture = await createMembershipFixture(prisma)
    const staffToken = signAccessToken(
      { tenantId: fixture.tenantId, actorId: null, role: 'OWNER' },
      SECRET,
    )

    await request(server())
      .get('/v1/guest/wallet')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(401)

    const guestAuth = await loginGuest(freshPhone())
    await request(server())
      .get('/v1/admin/ledger')
      .set('Authorization', `Bearer ${guestAuth.accessToken}`)
      .expect(401)
  })
})

describe('QR на кассе', () => {
  it('касса находит гостя по токену с экрана и оформляет участие', async () => {
    const venue = await createMembershipFixture(prisma)
    const cashier = signAccessToken(
      { tenantId: venue.tenantId, actorId: null, role: 'CASHIER' },
      SECRET,
    )

    const guestAuth = await loginGuest(freshPhone())

    const qr = await request(server())
      .get('/v1/guest/qr-token')
      .set('Authorization', `Bearer ${guestAuth.accessToken}`)
      .expect(200)

    const token = (qr.body as { token: string }).token

    const found = await request(server())
      .get(`/v1/pos/guest?token=${encodeURIComponent(token)}`)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(200)

    const body = found.body as { guestId: string; membershipId: string; isNew: boolean }
    expect(body.guestId).toBe(guestAuth.guest.id)
    expect(body.isNew).toBe(true)

    // Участие реально создано в заведении кассира.
    const membership = await prisma.forTenant(venue.tenantId, async (tx) =>
      tx.membership.findFirst({ where: { id: body.membershipId, tenantId: venue.tenantId } }),
    )
    expect(membership).not.toBeNull()

    // Повторное сканирование не плодит участий.
    const again = await request(server())
      .get(`/v1/pos/guest?token=${encodeURIComponent(token)}`)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(200)
    expect((again.body as { membershipId: string }).membershipId).toBe(body.membershipId)
  })

  it('access-токен гостя кассой не принимается — только QR-вид', async () => {
    const venue = await createMembershipFixture(prisma)
    const cashier = signAccessToken(
      { tenantId: venue.tenantId, actorId: null, role: 'CASHIER' },
      SECRET,
    )
    const guestAuth = await loginGuest(freshPhone())

    await request(server())
      .get(`/v1/pos/guest?token=${encodeURIComponent(guestAuth.accessToken)}`)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(404)
  })
})

describe('Гость заказа с сайта: участие вместо телефона', () => {
  it('находится без телефона; сосед — только если гость участник и там; чужого участия не выдаёт', async () => {
    const kefir = await createMembershipFixture(prisma)
    const neighbour = await createTenant(prisma)
    await prisma.guest.update({ where: { id: kefir.guestId }, data: { phoneE164: null } })
    const ask = (tenantId: string): request.Test =>
      request(server())
        .get(`/v1/pos/guest?membershipId=${kefir.membershipId}`)
        .set(
          'Authorization',
          `Bearer ${signAccessToken({ tenantId, actorId: null, role: 'CASHIER' }, SECRET)}`,
        )

    const own = await ask(kefir.tenantId).expect(200)
    expect(own.body).toMatchObject({ membershipId: kefir.membershipId })

    await ask(neighbour).expect(404)
    expect(await prisma.membership.count({ where: { tenantId: neighbour } })).toBe(0)

    const there = await prisma.membership.create({
      data: { guestId: kefir.guestId, tenantId: neighbour },
    })
    const found = await ask(neighbour).expect(200)
    expect(found.body).toMatchObject({ guestId: kefir.guestId, membershipId: there.id })
  })
})

describe('Код карты на кассе (круг 1, Б2)', () => {
  it('новый гость не находится по телефону, но находится по шести цифрам с карты', async () => {
    const venue = await createMembershipFixture(prisma)
    const cashier = signAccessToken(
      { tenantId: venue.tenantId, actorId: null, role: 'CASHIER' },
      SECRET,
    )
    const phone = freshPhone()
    const guestAuth = await loginGuest(phone)

    // По телефону — нет: касса видит только своих. Отказ подсказывает про код.
    const byPhone = await request(server())
      .get(`/v1/pos/guest?phone=${encodeURIComponent(phone)}`)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(404)
    expect(JSON.stringify(byPhone.body)).toMatch(/Показать код на кассе/)

    const card = await request(server())
      .get('/v1/guest/card-code')
      .set('Authorization', `Bearer ${guestAuth.accessToken}`)
      .expect(200)
    const code = (card.body as { code: string }).code
    expect(code).toMatch(/^[1-9]\d{5}$/)

    // Пока карта открыта, код не меняется: кассир успевает его дослушать.
    const again = await request(server())
      .get('/v1/guest/card-code')
      .set('Authorization', `Bearer ${guestAuth.accessToken}`)
      .expect(200)
    expect((again.body as { code: string }).code).toBe(code)

    // QR-ответ кода не несёт: старые приложения разбирают его строгой схемой.
    const qr = await request(server())
      .get('/v1/guest/qr-token')
      .set('Authorization', `Bearer ${guestAuth.accessToken}`)
      .expect(200)
    expect(Object.keys(qr.body as object).sort()).toEqual(['expiresIn', 'token'])

    // Касса POSitive шлёт набранные цифры как phone=+NNNNNN — так и проверяем.
    const found = await request(server())
      .get(`/v1/pos/guest?phone=${encodeURIComponent(`+${code}`)}`)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(200)
    const body = found.body as { guestId: string; membershipId: string; isNew: boolean }
    expect(body.guestId).toBe(guestAuth.guest.id)
    expect(body.isNew).toBe(true)

    // Круг 2, В7: кассир нажал «Найти» второй раз — тот же гость, то же участие.
    const repeat = await request(server())
      .get(`/v1/pos/guest?code=${code}`)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(200)
    expect(repeat.body).toMatchObject({ guestId: body.guestId, membershipId: body.membershipId })

    // QR гостевого приложения — те же шесть цифр (16.12.2026): сканер любой кассы шлёт
    // их как token, и находится тот же гость.
    const scanned = await request(server())
      .get(`/v1/pos/guest?token=${code}`)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(200)
    expect(scanned.body).toMatchObject({ guestId: body.guestId, membershipId: body.membershipId })

    // Удачная находка — в журнале аудита: по нему виден перебор кодов. Повтор —
    // не новая находка.
    const audit = await prisma.auditLog.findMany({
      where: { tenantId: venue.tenantId, action: 'GUEST_FOUND_BY_CARD_CODE' },
      select: { entityId: true },
    })
    expect(audit).toEqual([{ entityId: body.membershipId }])
    expect(
      await prisma.membership.count({ where: { guestId: body.guestId, tenantId: venue.tenantId } }),
    ).toBe(1)

    // Код одноразовый: в соседнем заведении он уже не находит никого.
    const neighbour = await createMembershipFixture(prisma)
    const neighbourCashier = signAccessToken(
      { tenantId: neighbour.tenantId, actorId: null, role: 'CASHIER' },
      SECRET,
    )
    await request(server())
      .get(`/v1/pos/guest?code=${code}`)
      .set('Authorization', `Bearer ${neighbourCashier}`)
      .expect(404)

    // После оформления находится и по телефону.
    await request(server())
      .get(`/v1/pos/guest?phone=${encodeURIComponent(phone)}`)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(200)
  })

  it('два «Найти» одним кодом одновременно — оба тот же гость, не 500 (ревью круга 2, О1)', async () => {
    const venue = await createMembershipFixture(prisma)
    const cashier = signAccessToken(
      { tenantId: venue.tenantId, actorId: null, role: 'CASHIER' },
      SECRET,
    )
    const guestAuth = await loginGuest(freshPhone())
    const card = await request(server())
      .get('/v1/guest/card-code')
      .set('Authorization', `Bearer ${guestAuth.accessToken}`)
      .expect(200)
    const code = (card.body as { code: string }).code
    const find = () =>
      request(server()).get(`/v1/pos/guest?code=${code}`).set('Authorization', `Bearer ${cashier}`)

    // Гонку делаем точной: «первый запрос» — открытая транзакция, которая уже вставила
    // участие, но не закоммитила. Запрос кассы его не видит и упирается во вставку.
    const first = new Client({ connectionString: process.env['DATABASE_URL_TEST'] })
    await first.connect()
    // CI гоняет тесты в своей схеме (DATABASE_SCHEMA), прямой клиент её сам не знает.
    const schema = process.env['DATABASE_SCHEMA']?.trim() || 'public'
    await first.query(`SET search_path TO "${schema}"`)
    await first.query('BEGIN')
    await first.query(`INSERT INTO "Membership" ("id","guestId","tenantId") VALUES ($1, $2, $3)`, [
      randomUUID(),
      guestAuth.guest.id,
      venue.tenantId,
    ])

    const second = find().then((response) => response)
    await new Promise((resolve) => setTimeout(resolve, 500))
    await first.query('COMMIT')
    await first.end()

    const response = await second
    expect(response.status).toBe(200)

    // И обычный повтор следом — тот же участник, одна строка участия.
    const again = await find().expect(200)
    expect((again.body as { membershipId: string }).membershipId).toBe(
      (response.body as { membershipId: string }).membershipId,
    )
    expect(
      await prisma.membership.count({
        where: { guestId: guestAuth.guest.id, tenantId: venue.tenantId },
      }),
    ).toBe(1)
  })

  it('чужой или выдуманный код — 404, перебор — отказ на заведение', async () => {
    const venue = await createMembershipFixture(prisma)
    const cashier = signAccessToken(
      { tenantId: venue.tenantId, actorId: null, role: 'CASHIER' },
      SECRET,
    )

    let refusal = ''
    for (let attempt = 0; attempt < 31; attempt += 1) {
      const response = await request(server())
        .get('/v1/pos/guest?code=100000')
        .set('Authorization', `Bearer ${cashier}`)
      refusal = JSON.stringify(response.body)
      if (attempt < 30) {
        expect(response.status).toBe(404)
      }
    }
    expect(refusal).toMatch(/RATE_LIMITED/)
  })

  it('опечатка кассира — слова про код карты, а не имена полей (круг 2, В5)', async () => {
    const venue = await createMembershipFixture(prisma)
    const cashier = signAccessToken(
      { tenantId: venue.tenantId, actorId: null, role: 'CASHIER' },
      SECRET,
    )

    // Так касса POSitive присылает пять цифр, семь цифр и код подарка в поле гостя.
    for (const phone of ['+54663', '+1234567', '+']) {
      const response = await request(server())
        .get(`/v1/pos/guest?phone=${encodeURIComponent(phone)}`)
        .set('Authorization', `Bearer ${cashier}`)
        .expect(400)
      const error = (response.body as { error: { code: string; message: string } }).error
      expect(error.code).toBe('VALIDATION_FAILED')
      expect(error.message).toContain('«Показать код на кассе»')
    }
  })
})

describe('Ротация гостевого refresh', () => {
  it('повтор отозванного гасит всю цепочку', async () => {
    const auth = await loginGuest(freshPhone())

    const rotated = await request(server())
      .post('/v1/auth/otp/refresh')
      .send({ refreshToken: auth.refreshToken })
      .expect(200)
    // Новым уже воспользовались: повтор старого — не потерянный ответ, а кража.
    const next = await request(server())
      .post('/v1/auth/otp/refresh')
      .send({ refreshToken: (rotated.body as GuestAuthBody).refreshToken })
      .expect(200)
    const second = (next.body as GuestAuthBody).refreshToken

    await request(server())
      .post('/v1/auth/otp/refresh')
      .send({ refreshToken: auth.refreshToken })
      .expect(401)

    await request(server()).post('/v1/auth/otp/refresh').send({ refreshToken: second }).expect(401)
  })
})

describe('Статус гостя в кошельке', () => {
  it('СТАТУС И СКОЛЬКО ОСТАЛОСЬ ДО СЛЕДУЮЩЕГО — ТЕМ ЖЕ РАСЧЁТОМ, ЧТО У КАССЫ', async () => {
    const venue = await createMembershipFixture(prisma)

    await prisma.tenant.update({
      where: { id: venue.tenantId },
      data: {
        settings: {
          tiers: [
            { id: 'base', name: 'Гость', earnRate: 5, redeemRate: 20 },
            {
              id: 'gold',
              name: 'Золото',
              earnRate: 10,
              redeemRate: 50,
              conditions: [
                { type: 'SPENT_TOTAL', gt: 100_000 },
                { type: 'VISITS_TOTAL', gt: 4 },
              ],
            },
          ],
        },
      },
    })

    await ledger.earn(
      {
        membershipId: venue.membershipId,
        amount: 3_000,
        basisAmount: 60_000,
        idempotencyKey: idempotencyKey('guest-wallet-tier'),
        ...POS_ORIGIN,
      },
      venue.scope,
    )

    const auth = await loginGuest(venue.guestPhone)
    const wallet = await request(server())
      .get('/v1/guest/wallet')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .expect(200)

    const body = wallet.body as {
      memberships: Array<{ tenantId: string; tier: unknown; nextTier: unknown }>
    }

    // Оборот 600 ฿ из «больше 1 000 ฿» и один визит из «больше четырёх».
    expect(
      body.memberships.find((membership) => membership.tenantId === venue.tenantId),
    ).toMatchObject({
      tier: { name: 'Гость' },
      nextTier: { name: 'Золото', spentLeft: 40_001, visitsLeft: 4 },
    })
  })
})
