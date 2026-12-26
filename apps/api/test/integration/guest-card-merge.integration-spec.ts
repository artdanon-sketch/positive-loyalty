import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { AppModule } from '../../src/app.module'
import { resetEnvCache } from '../../src/common/config/env'
import { signGuestToken } from '../../src/common/tenant/access-token'
import { LedgerService } from '../../src/core/ledger.service'
import { PrismaService } from '../../src/core/prisma.service'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'

import { createTenant, POS_ORIGIN } from './ledger-test-context'

/**
 * Слияние двух карт одного человека. Владелец 22.12.2026: «да так для связанных заведений
 * как кефир тайнуки». docs/02, раздел 1.3.3.
 *
 * Приложение — под ролью positive_app: слияние ходит через политики RLS двух контуров
 * (гость и заведение), и под владельцем базы тест не увидел бы ни одной из них. Данные
 * заводит владелец базы (`owner`).
 */

const SECRET = 'guest-card-merge-secret-not-used-anywhere-else'
const DAY = 24 * 60 * 60 * 1_000

let app: INestApplication
let appRef: TestingModule
let ownerRef: TestingModule
let owner: PrismaService
let ledger: LedgerService

const server = (): Server => app.getHttpServer() as Server
const sha = (value: string): string => createHash('sha256').update(value).digest('hex')
const freshTelegramId = (): string => String(randomBytes(5).readUIntBE(0, 5))
const tokenOf = (guestId: string): string => `Bearer ${signGuestToken({ guestId }, SECRET)}`

const appRoleUrl = (): string => {
  const url = process.env['DATABASE_URL_TEST_APP_ROLE']
  if (url === undefined || url.trim() === '') {
    throw new Error('Не задан DATABASE_URL_TEST_APP_ROLE: без него RLS слияния не проверяется')
  }
  return url
}

/** Сеть одного владельца POSitive: его билет на каждое заведение. */
const network = async (count: number): Promise<string[]> => {
  const person = randomUUID()
  const tenants: string[] = []
  for (let i = 0; i < count; i += 1) {
    const tenantId = await createTenant(owner)
    const staff = await owner.staff.create({
      data: { tenantId, role: 'OWNER', displayName: 'Владелец', email: `${randomUUID()}@t.test` },
      select: { id: true },
    })
    await owner.posOwnerAccess.create({
      data: {
        tenantId,
        staffId: staff.id,
        posUserId: person,
        expiresAt: new Date(Date.now() + DAY),
      },
    })
    tenants.push(tenantId)
  }
  return tenants
}

const guest = async (): Promise<string> =>
  (await owner.guest.create({ data: { displayName: 'Гость' }, select: { id: true } })).id

const member = async (
  guestId: string,
  tenantId: string,
  points: number,
  extra: { referredById?: string; createdAt?: Date } = {},
): Promise<string> => {
  const { id } = await owner.membership.create({
    data: { guestId, tenantId, ...extra },
    select: { id: true },
  })
  if (points > 0) {
    await ledger.earn(
      { membershipId: id, amount: points, idempotencyKey: `seed-${randomUUID()}`, ...POS_ORIGIN },
      { tenantId },
    )
  }
  return id
}

/** Начисление старым чеком: дата операции в прошлом — для сгорания и отмены. */
const oldReceipt = async (
  membershipId: string,
  tenantId: string,
  points: number,
  daysAgo: number,
) =>
  (
    await ledger.earn(
      {
        membershipId,
        amount: points,
        idempotencyKey: `old-${randomUUID()}`,
        occurredAt: new Date(Date.now() - daysAgo * DAY).toISOString(),
        ...POS_ORIGIN,
      },
      { tenantId },
    )
  ).entry.id

const withTelegram = async (guestId: string): Promise<string> => {
  const telegramId = freshTelegramId()
  await owner.guestIdentity.create({
    data: { guestId, provider: 'TELEGRAM', externalId: telegramId },
  })
  return telegramId
}

/** Гость нажал «Подтвердить» в боте: попытка привязки к карте `linkGuestId`. */
const confirmed = async (telegramUserId: string, linkGuestId: string) => {
  const claimSecret = randomBytes(24).toString('hex')
  const { id } = await owner.telegramLoginRequest.create({
    data: {
      nonceHash: sha(randomUUID()),
      claimSecretHash: sha(claimSecret),
      telegramUserId,
      linkGuestId,
      displayName: 'Из Telegram',
      confirmedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    },
    select: { id: true },
  })
  return { requestId: id, claimSecret }
}

const link = (guestId: string, body: object): Promise<request.Response> =>
  request(server())
    .post('/v1/guest/logins/telegram')
    .set('Authorization', tokenOf(guestId))
    .send(body)

const balanceOf = async (membershipId: string): Promise<number> =>
  (await owner.membership.findUniqueOrThrow({ where: { id: membershipId } })).pointsBalance

const codeOf = (response: request.Response): unknown =>
  (response.body as { error?: { code?: string } }).error?.code

const reasonOf = (response: request.Response): unknown =>
  (response.body as { error?: { reason?: string } }).error?.reason

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  resetEnvCache()

  ownerRef = await Test.createTestingModule({ providers: [PrismaService] }).compile()
  owner = ownerRef.get(PrismaService)

  const previous = process.env['DATABASE_URL']
  process.env['DATABASE_URL'] = appRoleUrl()
  try {
    appRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TelegramBotService)
      .useValue({ enabled: true, usernameOrNull: () => Promise.resolve('positive_test_bot') })
      .compile()
    app = appRef.createNestApplication()
    app.setGlobalPrefix('v1', { exclude: ['health'] })
    await app.init()
  } finally {
    process.env['DATABASE_URL'] = previous
  }
  ledger = appRef.get(LedgerService)
}, 60_000)

/**
 * Сосед успевает записать то же участие посреди первых `times` попыток слияния: база отвечает
 * настоящим конфликтом сериализации, и каждый раз — в одном и том же месте.
 */
const disturb = (membershipId: string, times: number): (() => number) => {
  const original = ledger.transferForMerge.bind(ledger)
  let calls = 0
  vi.spyOn(ledger, 'transferForMerge').mockImplementation(async (...args) => {
    calls += 1
    if (calls <= times) {
      await owner.membership.update({ where: { id: membershipId }, data: { note: `#${calls}` } })
    }
    return original(...args)
  })
  return () => calls
}

afterEach(() => vi.restoreAllMocks())
afterAll(async () => {
  await app.close()
  await ownerRef.close()
})

describe('Слияние двух карт одного человека', () => {
  it('KEFIR + THAINUKI: СПРОСИЛИ — ПОКАЗАЛИ СУММУ; СОГЛАСИЛСЯ — ОДНА КАРТА, БАЛЛЫ СЛОЖЕНЫ', async () => {
    const [kefir, thai] = await network(2)
    const earlyFriend = await member(await guest(), kefir!, 0)
    const lateFriend = await member(await guest(), kefir!, 0)

    const mine = await guest()
    const myKefir = await member(mine, kefir!, 100, {
      referredById: lateFriend,
      createdAt: new Date(Date.now() - DAY),
    })
    const theirs = await guest()
    const theirKefir = await member(theirs, kefir!, 50, {
      referredById: earlyFriend,
      createdAt: new Date(Date.now() - 10 * DAY),
    })
    const theirThai = await member(theirs, thai!, 30)
    const telegramId = await withTelegram(theirs)
    await owner.guestSession.create({
      data: {
        guestId: theirs,
        familyId: randomUUID(),
        refreshTokenHash: sha(randomUUID()),
        expiresAt: new Date(Date.now() + DAY),
      },
    })
    await owner.receiptDishes.createMany({
      data: [kefir!, thai!].map((tenantId) => ({
        tenantId,
        guestId: theirs,
        membershipId: tenantId === kefir ? theirKefir : theirThai,
        receiptId: randomUUID(),
        items: [],
      })),
    })
    // Карточка посещений: по отметке на каждой карте и готовый подарок на второй.
    await owner.visitCard.create({ data: { tenantId: kefir!, needed: 9 } })
    const visit = {
      tenantId: kefir!,
      serviceId: (
        await owner.visitService.create({
          data: { tenantId: kefir!, section: {}, name: {}, options: [] },
        })
      ).id,
    }
    const item = {
      serviceId: visit.serviceId,
      optionKey: '60',
      name: { ru: '', en: 'Thai', th: '' },
      minutes: 60,
      label: null,
      price: 100,
    }
    for (const [guestId, membershipId] of [
      [mine, myKefir],
      [theirs, theirKefir],
    ] as const) {
      await owner.visitMark.create({
        data: { ...visit, guestId, membershipId, item, optionKey: '60', idempotencyKey: guestId },
      })
    }
    await owner.visitGift.create({
      data: { tenantId: kefir!, guestId: theirs, membershipId: theirKefir, item },
    })
    const claim = await confirmed(telegramId, mine)
    // Сообщения о баллах гость выключил на второй карте.
    await owner.guest.update({ where: { id: theirs }, data: { pointsNotices: false } })

    // Сборка до 22.12 не спрашивает — прежний отказ.
    expect(codeOf(await link(mine, claim))).toBe('LOGIN_HAS_OWN_CARD')

    const asked = await link(mine, { ...claim, merge: 'ask' })
    expect(asked.status).toBe(200)
    expect(asked.body).toEqual({
      state: 'PENDING',
      merge: {
        venues: expect.arrayContaining([
          expect.objectContaining({ tenantId: kefir, mine: 100, theirs: 50, total: 150 }),
          expect.objectContaining({ tenantId: thai, mine: 0, theirs: 30, total: 30 }),
        ]) as unknown,
      },
    })
    expect(await balanceOf(theirKefir)).toBe(50)

    const done = await link(mine, { ...claim, merge: 'confirm' })
    expect(done.status).toBe(200)
    expect(done.body).toEqual({ state: 'READY' })

    expect(await balanceOf(myKefir)).toBe(150)
    expect(await balanceOf(theirKefir)).toBe(0)
    const thaiNow = await owner.membership.findUniqueOrThrow({ where: { id: theirThai } })
    expect(thaiNow.guestId).toBe(mine)
    expect(thaiNow.pointsBalance).toBe(30)

    // Пригласивший — того приглашения, что раньше.
    const kefirNow = await owner.membership.findUniqueOrThrow({ where: { id: myKefir } })
    expect(kefirNow.referredById).toBe(earlyFriend)

    const login = await owner.guestIdentity.findFirstOrThrow({ where: { externalId: telegramId } })
    expect(login.guestId).toBe(mine)
    // Что ел — тоже на основной карте.
    expect(await owner.receiptDishes.count({ where: { guestId: mine } })).toBe(2)
    const moved = { where: { guestId: mine, membershipId: myKefir } }
    expect(await owner.visitMark.count(moved)).toBe(2)
    expect(await owner.visitGift.count(moved)).toBe(1)
    // Отказ от сообщений склейка не отменяет.
    const me = await owner.guest.findUniqueOrThrow({ where: { id: mine } })
    expect(me.pointsNotices).toBe(false)
    expect(await owner.guestSession.count({ where: { guestId: theirs, revokedAt: null } })).toBe(0)

    const journal = await owner.guestCardMerge.findUniqueOrThrow({
      where: { absorbedGuestId: theirs },
    })
    expect(journal.survivorGuestId).toBe(mine)
    const audit = await owner.auditLog.count({
      where: { action: 'GUEST_CARDS_MERGED', entityId: mine },
    })
    expect(audit).toBe(2)

    // История — операции обеих карт без пары переноса: сумма видимого равна балансу.
    const history = await request(server())
      .get('/v1/guest/history')
      .set('Authorization', tokenOf(mine))
      .expect(200)
    const points = (history.body as { items: Array<{ points: number }> }).items.map((i) => i.points)
    expect(points.sort((a, b) => a - b)).toEqual([30, 50, 100])

    // Повтор подтверждения — не ошибка и не второй перенос.
    expect((await link(mine, { ...claim, merge: 'confirm' })).status).toBe(200)
    expect(await balanceOf(myKefir)).toBe(150)
  })

  it('ПЕРЕПИСКА ВТОРОЙ КАРТЫ — НА ОСНОВНОЙ: ВЛИЛАСЬ В НАЧАТУЮ ИЛИ ПЕРЕЕХАЛА ЦЕЛИКОМ', async () => {
    const [kefir, thai] = await network(2)
    const mine = await guest()
    await member(mine, kefir!, 0)
    const theirs = await guest()
    await member(theirs, kefir!, 0)
    await member(theirs, thai!, 0)
    const telegramId = await withTelegram(theirs)

    const dialog = async (tenantId: string, guestId: string, text: string, stopped = false) => {
      const row = await owner.guestDialog.create({
        data: {
          tenantId,
          guestId,
          lastMessageAt: new Date(),
          lastAuthor: 'GUEST',
          teamUnread: 1,
          stoppedAt: stopped ? new Date() : null,
        },
      })
      await owner.guestDialogMessage.create({
        data: { dialogId: row.id, tenantId, guestId, author: 'GUEST', text, dedupeKey: text },
      })
    }
    await dialog(kefir!, mine, 'С моей')
    await dialog(kefir!, theirs, 'Со второй', true)
    await dialog(thai!, theirs, 'ThaiNuki')
    await owner.guestMessage.create({
      data: { tenantId: thai!, guestId: theirs, kind: 'COMPLAINT', text: 'Шумно' },
    })
    await owner.venueBotChat.create({
      data: { tenantId: thai!, guestId: theirs, chatId: freshTelegramId() },
    })

    const claim = await confirmed(telegramId, mine)
    expect((await link(mine, { ...claim, merge: 'confirm' })).body).toEqual({ state: 'READY' })

    const merged = await owner.guestDialog.findMany({
      where: { guestId: mine },
      select: {
        tenantId: true,
        teamUnread: true,
        stoppedAt: true,
        messages: { select: { text: true, guestId: true }, orderBy: { createdAt: 'asc' } },
      },
    })
    const inKefir = merged.find((row) => row.tenantId === kefir)
    // Остановил хоть с одной карты — остановил.
    expect(inKefir).toMatchObject({ teamUnread: 2, stoppedAt: expect.any(Date) as unknown })
    expect(inKefir?.messages).toEqual([
      { text: 'С моей', guestId: mine },
      { text: 'Со второй', guestId: mine },
    ])
    expect(merged.find((row) => row.tenantId === thai)?.messages).toHaveLength(1)
    expect(await owner.venueBotChat.count({ where: { tenantId: thai!, guestId: mine } })).toBe(1)
    expect(await owner.guestDialogMessage.count({ where: { guestId: theirs } })).toBe(0)
    expect(await owner.guestMessage.count({ where: { guestId: theirs } })).toBe(0)
  })

  it('ЧУЖАЯ СЕТЬ: КАРТЫ РАЗНЫХ ВЛАДЕЛЬЦЕВ НЕ СЛИВАЮТСЯ НИКОГДА', async () => {
    const [kefir] = await network(1)
    const [izba] = await network(1)
    const mine = await guest()
    const myKefir = await member(mine, kefir!, 100)
    const theirs = await guest()
    const theirIzba = await member(theirs, izba!, 40)
    const claim = await confirmed(await withTelegram(theirs), mine)

    for (const merge of ['ask', 'confirm']) {
      const response = await link(mine, { ...claim, merge })
      expect(response.status).toBe(409)
      expect(codeOf(response)).toBe('CARDS_CANNOT_MERGE')
      expect(reasonOf(response)).toBe('FOREIGN_NETWORK')
    }
    expect(await balanceOf(myKefir)).toBe(100)
    expect((await owner.membership.findUniqueOrThrow({ where: { id: theirIzba } })).guestId).toBe(
      theirs,
    )
  })

  it('ЧУЖАЯ КАРТА: БЕЗ ПОДТВЕРЖДЕНИЯ ВЛАДЕЛЬЦЕМ В БОТЕ ЕЁ НЕ ПРИСОЕДИНИТЬ', async () => {
    const [kefir] = await network(1)
    const attacker = await guest()
    await member(attacker, kefir!, 10)
    const victim = await guest()
    const victimKefir = await member(victim, kefir!, 500)
    const victimTelegram = await withTelegram(victim)

    // Попытка начата для карты жертвы — у атакующего она «устарела», баллы на месте.
    const stolen = await confirmed(victimTelegram, victim)
    const response = await link(attacker, { ...stolen, merge: 'confirm' })
    expect(response.body).toEqual({ state: 'EXPIRED' })
    expect(await balanceOf(victimKefir)).toBe(500)

    // Чужой секрет к своей попытке тоже не подходит.
    const own = await confirmed(victimTelegram, attacker)
    const forged = await link(attacker, {
      requestId: own.requestId,
      claimSecret: randomBytes(24).toString('hex'),
      merge: 'confirm',
    })
    expect(forged.body).toEqual({ state: 'EXPIRED' })
    expect(await balanceOf(victimKefir)).toBe(500)
  })

  it('ОТКРЫТЫЙ ЧЕК НА ВТОРОЙ КАРТЕ — НЕ СЛИВАЕМ', async () => {
    const [kefir] = await network(1)
    const mine = await guest()
    await member(mine, kefir!, 100)
    const theirs = await guest()
    const theirKefir = await member(theirs, kefir!, 50)
    await owner.transactionPreview.create({
      data: {
        tenantId: kefir!,
        membershipId: theirKefir,
        guestId: theirs,
        amount: 10_000,
        redeem: 0,
        pointsToEarn: 5,
        amountToPay: 10_000,
        balanceAtPreview: 50,
        expiresAt: new Date(Date.now() + 60_000),
      },
    })
    const claim = await confirmed(await withTelegram(theirs), mine)

    const response = await link(mine, { ...claim, merge: 'confirm' })
    expect(codeOf(response)).toBe('CARDS_CANNOT_MERGE')
    expect(reasonOf(response)).toBe('OPEN_OPERATION')
    expect(await balanceOf(theirKefir)).toBe(50)
  })

  it('ГОНКА: ДВА ПОДТВЕРЖДЕНИЯ РАЗОМ — ПЕРЕНОС ОДИН', async () => {
    const [kefir] = await network(1)
    const mine = await guest()
    const myKefir = await member(mine, kefir!, 100)
    const theirs = await guest()
    await member(theirs, kefir!, 50)
    const claim = await confirmed(await withTelegram(theirs), mine)

    const both = await Promise.all([
      link(mine, { ...claim, merge: 'confirm' }),
      link(mine, { ...claim, merge: 'confirm' }),
    ])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(await balanceOf(myKefir)).toBe(150)
    expect(await owner.guestCardMerge.count({ where: { absorbedGuestId: theirs } })).toBe(1)
  })
  it('ОТМЕНА СТАРОГО ЧЕКА ВТОРОЙ КАРТЫ ПОСЛЕ СЛИЯНИЯ СНИМАЕТ БАЛЛЫ С ОСНОВНОЙ', async () => {
    const [kefir] = await network(1)
    const mine = await guest()
    const myKefir = await member(mine, kefir!, 100)
    const theirs = await guest()
    const theirKefir = await member(theirs, kefir!, 0)
    const receipt = await oldReceipt(theirKefir, kefir!, 50, 3)
    const claim = await confirmed(await withTelegram(theirs), mine)
    expect((await link(mine, { ...claim, merge: 'confirm' })).status).toBe(200)

    await ledger.reverse(
      {
        entryId: receipt,
        idempotencyKey: `void-${randomUUID()}`,
        reason: 'RECEIPT_VOIDED',
        ...POS_ORIGIN,
      },
      { tenantId: kefir! },
    )

    expect(await balanceOf(myKefir)).toBe(100)
    expect(await balanceOf(theirKefir)).toBe(0)
    const shell = await owner.membership.findUniqueOrThrow({ where: { id: theirKefir } })
    expect(shell).toMatchObject({ mergedIntoId: myKefir, visitsTotal: 0, spentTotal: 0 })
  })

  it('ВОЗРАСТ БАЛЛОВ СОХРАНЯЕТСЯ: ПЕРЕНЕСЁННОЕ СГОРАЕТ ПО ДАТЕ НАЧИСЛЕНИЯ, А НЕ СЛИЯНИЯ', async () => {
    const [kefir] = await network(1)
    const mine = await guest()
    const myKefir = await member(mine, kefir!, 10)
    const theirs = await guest()
    const theirKefir = await member(theirs, kefir!, 0)
    await oldReceipt(theirKefir, kefir!, 40, 170)
    await oldReceipt(theirKefir, kefir!, 30, 5)
    const claim = await confirmed(await withTelegram(theirs), mine)
    expect((await link(mine, { ...claim, merge: 'confirm' })).status).toBe(200)

    const legs = await owner.ledgerEntry.findMany({
      where: { membershipId: myKefir, idempotencyKey: { startsWith: 'card-merge:' } },
      orderBy: { occurredAt: 'asc' },
    })
    expect(legs.map((l) => l.amount)).toEqual([40, 30])
    expect(legs[0]!.occurredAt!.getTime()).toBeLessThan(Date.now() - 160 * DAY)
    expect(await balanceOf(myKefir)).toBe(80)
  })

  it('ВЛИТАЯ КАРТА НЕ СТАНОВИТСЯ ОСНОВНОЙ: ЕЁ ЖИВОЙ ТОКЕН НЕ ЗАБЕРЁТ ТРЕТЬЮ КАРТУ', async () => {
    const [kefir] = await network(1)
    const mine = await guest()
    await member(mine, kefir!, 100)
    const theirs = await guest()
    await member(theirs, kefir!, 50)
    const first = await confirmed(await withTelegram(theirs), mine)
    expect((await link(mine, { ...first, merge: 'confirm' })).status).toBe(200)

    const third = await guest()
    const thirdKefir = await member(third, kefir!, 70)
    const second = await confirmed(await withTelegram(third), theirs)
    const response = await link(theirs, { ...second, merge: 'confirm' })
    expect(response.status).toBe(409)
    expect(codeOf(response)).toBe('CARD_MERGED')
    expect(await balanceOf(thirdKefir)).toBe(70)
  })

  it('СОСЕДНЯЯ ЗАПИСЬ СБИВАЕТ СЛИЯНИЕ ПЯТЬ РАЗ ПОДРЯД — ШЕСТОЕ ПРОХОДИТ, И ВСЁ ПЕРЕНЕСЕНО ОДИН РАЗ', async () => {
    const [kefir] = await network(1)
    const mine = await guest()
    const myKefir = await member(mine, kefir!, 100)
    const theirs = await guest()
    await member(theirs, kefir!, 50)
    const claim = await confirmed(await withTelegram(theirs), mine)
    const attempts = disturb(myKefir, 5)

    expect((await link(mine, { ...claim, merge: 'confirm' })).status).toBe(200)

    expect(attempts()).toBe(6)
    expect(await balanceOf(myKefir)).toBe(150)
    expect(await owner.guestCardMerge.count({ where: { absorbedGuestId: theirs } })).toBe(1)
    const audit = { where: { action: 'GUEST_CARDS_MERGED', entityId: mine } }
    expect(await owner.auditLog.count(audit)).toBe(1)
  })

  it('КОНФЛИКТ НЕ КОНЧАЕТСЯ — ПОПЫТОК НЕ БОЛЬШЕ ШЕСТИ, ДАННЫЕ ЦЕЛЫ; ДРУГАЯ ОШИБКА НЕ ПОВТОРЯЕТСЯ', async () => {
    const [kefir] = await network(1)
    const mine = await guest()
    const myKefir = await member(mine, kefir!, 100)
    const theirs = await guest()
    const theirKefir = await member(theirs, kefir!, 50)
    const claim = await confirmed(await withTelegram(theirs), mine)

    const attempts = disturb(myKefir, Infinity)
    expect((await link(mine, { ...claim, merge: 'confirm' })).status).toBe(500)
    expect(attempts()).toBe(6)
    expect(await balanceOf(myKefir)).toBe(100)
    expect(await balanceOf(theirKefir)).toBe(50)
    vi.restoreAllMocks()

    const broken = vi.spyOn(ledger, 'transferForMerge').mockRejectedValue(new Error('сломалось'))
    expect((await link(mine, { ...claim, merge: 'confirm' })).status).toBe(500)
    expect(broken).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()

    expect((await link(mine, { ...claim, merge: 'confirm' })).status).toBe(200)
    expect(await balanceOf(myKefir)).toBe(150)
  })
})
