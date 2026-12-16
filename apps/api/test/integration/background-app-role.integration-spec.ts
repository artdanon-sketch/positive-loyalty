/**
 * ТЕСТ-СТРАЖ: фоновые задачи под РОЛЬЮ ПРИЛОЖЕНИЯ.
 *
 * 16.12.2026: рассылки, автосценарии, сгорание баллов, награды кассирам и боты
 * заведений на боевой не работали ни разу. Их проход искал работу «владельцем базы»,
 * а API ходит ролью positive_app: без контура заведения политики молча отдают ноль
 * строк — ни ошибки, ни предупреждения. Прежние тесты зелёные: они и есть владелец.
 *
 * Здесь данные заводит владелец, а приложение поднято под positive_app, как в бою.
 */
import { randomUUID } from 'node:crypto'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AutomationRunService } from '../../src/admin/automation-run.service'
import { BroadcastSendService } from '../../src/admin/broadcast-send.service'
import { BroadcastsService } from '../../src/admin/broadcasts.service'
import { AppModule } from '../../src/app.module'
import { hashSecret } from '../../src/common/crypto/hash-secret'
import { PointsExpiryService } from '../../src/core/points-expiry.service'
import { PrismaService } from '../../src/core/prisma.service'
import { StaffRewardsService } from '../../src/core/staff-rewards.service'
import { FcmService } from '../../src/identity/fcm.service'
import { TelegramApiFactory } from '../../src/identity/telegram-api.factory'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'
import { VenueBotLinkService } from '../../src/identity/venue-bot-link.service'

import {
  createMembershipFixture,
  createTenant,
  type MembershipFixture,
} from './ledger-test-context'

const HOUR = 3600_000
const DAY = 24 * HOUR

let app: INestApplication
let owner: PrismaService
let sender: BroadcastSendService
let broadcasts: BroadcastsService

const common = vi.fn<(chatId: string, text: string) => Promise<void>>()
const toDevice = vi.fn<(token: string) => Promise<unknown>>()
const viaVenueBot = vi.fn<(chatId: string, text: string) => Promise<void>>()

beforeAll(async () => {
  const ownerUrl = process.env['DATABASE_URL']
  const appUrl = process.env['DATABASE_URL_TEST_APP_ROLE']
  if (appUrl === undefined) {
    throw new Error('Нужна DATABASE_URL_TEST_APP_ROLE: без роли приложения тест проверяет не то')
  }

  owner = new PrismaService()
  process.env['DATABASE_URL'] = appUrl
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TelegramBotService)
      .useValue({ enabled: true, api: { sendMessage: common, sendMessageWithCard: common } })
      .overrideProvider(TelegramApiFactory)
      .useValue({ for: () => ({ sendMessage: viaVenueBot }) })
      .overrideProvider(FcmService)
      .useValue({ enabled: true, send: toDevice })
      .compile()
    app = moduleRef.createNestApplication()
    await app.init()
    sender = moduleRef.get(BroadcastSendService)
    broadcasts = moduleRef.get(BroadcastsService)
  } finally {
    process.env['DATABASE_URL'] = ownerUrl
  }
}, 60_000)

afterAll(async () => {
  await app.close()
  await owner.$disconnect()
})

beforeEach(async () => {
  common.mockReset().mockResolvedValue(undefined)
  viaVenueBot.mockReset().mockResolvedValue(undefined)
  toDevice.mockReset().mockResolvedValue({ ok: true })
  // Чужие рассылки общей базы проходу не мешают.
  await owner.broadcast.updateMany({
    where: { status: { in: ['SCHEDULED', 'SENDING'] } },
    data: { status: 'CANCELLED' },
  })
})

const linkTelegram = async (guestId: string): Promise<string> => {
  const chatId = `tg-${guestId}`
  await owner.guestIdentity.create({
    data: { guestId, provider: 'TELEGRAM', externalId: chatId },
  })
  return chatId
}

const broadcast = (tenantId: string, text = 'Ждём вас'): Promise<{ id: string }> =>
  broadcasts.createFor(tenantId, null, 'SYSTEM', { title: 'Проверка', text, audience: {} })

const recipientsOf = (broadcastId: string) =>
  owner.broadcastRecipient.findMany({ where: { broadcastId }, orderBy: { id: 'asc' } })

describe('Рассылка', () => {
  it('доходит до гостя и закрывается; сосед своих сообщений не получает', async () => {
    const guest = await createMembershipFixture(owner)
    const neighbour = await createMembershipFixture(owner)
    const chatId = await linkTelegram(guest.guestId)
    await linkTelegram(neighbour.guestId)

    const { id } = await broadcast(guest.tenantId)
    await sender.tick()
    await sender.tick()

    expect(common.mock.calls.map(([to]) => to)).toEqual([chatId])
    expect((await owner.broadcast.findUniqueOrThrow({ where: { id } })).status).toBe('SENT')
    expect((await recipientsOf(id)).map((row) => row.delivery)).toEqual(['SENT'])
  })

  it('идёт от имени бота заведения, если гость его запустил', async () => {
    const guest = await createMembershipFixture(owner)
    await owner.venueBot.create({
      data: { tenantId: guest.tenantId, token: 'test-only-not-a-token', username: 'role_bot' },
    })
    await owner.venueBotChat.create({
      data: { tenantId: guest.tenantId, guestId: guest.guestId, chatId: 'venue-chat' },
    })

    await broadcast(guest.tenantId)
    await sender.tick()

    expect(viaVenueBot.mock.calls.map(([to]) => to)).toEqual(['venue-chat'])
    expect(common).not.toHaveBeenCalled()
  })

  it('гость с приложением, но без Telegram — не «некуда слать»', async () => {
    const guest = await createMembershipFixture(owner)
    await owner.pushDevice.create({
      data: { guestId: guest.guestId, token: `device-${randomUUID()}` },
    })
    const { id } = await broadcast(guest.tenantId)
    await sender.tick()
    expect((await recipientsOf(id)).map((row) => [row.delivery, row.channel])).toEqual([
      ['SENT', 'PUSH'],
    ])
    expect(toDevice).toHaveBeenCalledTimes(1)
  })
})

describe('Рассылка не уходит дважды и не уходит протухшей', () => {
  it('ДВА ПРОЦЕССА РАЗОМ (выкатка): каждому гостю — одно сообщение', async () => {
    const tenantId = await createTenant(owner)
    const chats: string[] = []
    for (let i = 0; i < 5; i += 1) {
      chats.push(await linkTelegram((await createMembershipFixture(owner, { tenantId })).guestId))
    }
    common.mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 20)))

    await broadcast(tenantId)
    await Promise.all([sender.tick(), sender.tick()])
    await sender.tick()

    expect(common.mock.calls.map(([to]) => to).sort()).toEqual(chats.sort())
  })

  it('УБИТ ПОСРЕДИ ПОРЦИИ: взятому второй раз не шлём — он в «не дошло»', async () => {
    const guest = await createMembershipFixture(owner)
    await linkTelegram(guest.guestId)
    const { id } = await broadcast(guest.tenantId)
    await owner.broadcastRecipient.updateMany({
      where: { broadcastId: id },
      data: { claimedAt: new Date(Date.now() - HOUR) },
    })

    await sender.tick()
    await sender.tick()

    expect(common).not.toHaveBeenCalled()
    expect((await recipientsOf(id)).map((row) => row.delivery)).toEqual(['FAILED'])
    expect((await owner.broadcast.findUniqueOrThrow({ where: { id } })).status).toBe('SENT')
  })

  it('ОСТАНОВКА СЕРВЕРА посреди порции: остальных досылает следующий процесс', async () => {
    const tenantId = await createTenant(owner)
    const chats: string[] = []
    for (let i = 0; i < 3; i += 1) {
      chats.push(await linkTelegram((await createMembershipFixture(owner, { tenantId })).guestId))
    }
    common.mockImplementationOnce(() => {
      sender.stop()
      return Promise.resolve()
    })

    const { id } = await broadcast(tenantId)
    try {
      await sender.tick()
      expect(common).toHaveBeenCalledTimes(1)
      expect((await recipientsOf(id)).filter((row) => row.claimedAt !== null)).toHaveLength(1)
    } finally {
      Object.assign(sender, { stopping: false })
    }
    await sender.tick()

    expect(common.mock.calls.map(([to]) => to).sort()).toEqual(chats.sort())
  })

  it('НЕ УШЛА ЗА СУТКИ — останавливается, гость ничего не получает', async () => {
    const guest = await createMembershipFixture(owner)
    await linkTelegram(guest.guestId)
    const { id } = await broadcast(guest.tenantId)
    await owner.broadcast.update({
      where: { id },
      data: { sendAt: new Date(Date.now() - 25 * HOUR) },
    })

    await sender.tick()

    expect(common).not.toHaveBeenCalled()
    expect(await owner.broadcast.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'CANCELLED',
      stopReason: 'STALE',
    })
  })

  it('прошедшая дата в форме означает «сейчас», а не «протухла»', async () => {
    const guest = await createMembershipFixture(owner)
    await linkTelegram(guest.guestId)
    await broadcasts.createFor(guest.tenantId, null, 'SYSTEM', {
      title: 'Вчера',
      text: 'Ждём вас',
      audience: {},
      sendAt: new Date(Date.now() - 3 * DAY).toISOString(),
    })
    await sender.tick()
    expect(common).toHaveBeenCalledTimes(1)
  })
})

describe('Функции базы не открывают чужого', () => {
  const appRole = (): PrismaService => app.get(PrismaService)

  it('оснастка не вырождена: рассылка без контура роли не видна', async () => {
    const guest = await createMembershipFixture(owner)
    const { id } = await broadcast(guest.tenantId)
    expect(await appRole().broadcast.findUnique({ where: { id } })).toBeNull()
  })

  it('устройства: только участники открытого заведения, без контура — никого', async () => {
    const guest = await createMembershipFixture(owner)
    const other = await createTenant(owner)
    await owner.pushDevice.create({
      data: { guestId: guest.guestId, token: `device-${randomUUID()}` },
    })
    const ask = (tenantId: string): Promise<unknown[]> =>
      appRole().forTenant(
        tenantId,
        (tx) =>
          tx.$queryRaw<unknown[]>`
          SELECT * FROM guests_with_device(${[guest.guestId]}::text[], true, true)`,
      )
    expect(await ask(guest.tenantId)).toEqual([{ guestId: guest.guestId }])
    expect(await ask(other)).toEqual([])
    expect(
      await appRole().$queryRaw`
        SELECT * FROM guests_with_device(${[guest.guestId]}::text[], true, true)`,
    ).toEqual([])
  })
})

describe('Участие гостя заказа с сайта (membership_here)', () => {
  it('чужое участие превращается в своё; не участник и запрос без контура — пусто', async () => {
    const kefir = await createMembershipFixture(owner)
    const there = await createTenant(owner)
    const stranger = await createTenant(owner)
    const own = await owner.membership.create({
      data: { guestId: kefir.guestId, tenantId: there },
    })
    const role = app.get(PrismaService)
    const ask = (tenantId: string): Promise<unknown[]> =>
      role.forTenant(
        tenantId,
        (tx) => tx.$queryRaw<unknown[]>`SELECT * FROM membership_here(${kefir.membershipId}::text)`,
      )
    expect(await ask(there)).toEqual([{ membershipId: own.id }])
    expect(await ask(stranger)).toEqual([])
    expect(
      await role.$queryRaw`SELECT * FROM membership_here(${kefir.membershipId}::text)`,
    ).toEqual([])
  })
})

describe('Остальные фоновые задачи', () => {
  it('автосценарий находит тех, кто вступил и не купил', async () => {
    const guest = await createMembershipFixture(owner)
    await linkTelegram(guest.guestId)
    await owner.membership.update({
      where: { id: guest.membershipId },
      data: { createdAt: new Date(Date.now() - 30 * DAY) },
    })
    await owner.automationRule.create({
      data: {
        tenantId: guest.tenantId,
        kind: 'JOINED_NO_PURCHASE',
        enabled: true,
        threshold: 7,
        text: 'Первая покупка ждёт',
      },
    })

    await app.get(AutomationRunService).tick()

    expect(await owner.broadcast.count({ where: { tenantId: guest.tenantId } })).toBe(1)
  })

  it('баллы сгорают там, где срок настроен, и только там', async () => {
    const points = async (settings: object): Promise<MembershipFixture> => {
      const guest = await createMembershipFixture(owner)
      await owner.tenant.update({ where: { id: guest.tenantId }, data: { settings } })
      await owner.ledgerEntry.create({
        data: {
          tenantId: guest.tenantId,
          guestId: guest.guestId,
          membershipId: guest.membershipId,
          type: 'EARN',
          amount: 5000,
          balanceAfter: 5000,
          source: 'SYSTEM',
          actorType: 'SYSTEM',
          idempotencyKey: `old-${randomUUID()}`,
          occurredAt: new Date(Date.now() - 100 * DAY),
        },
      })
      await owner.membership.update({
        where: { id: guest.membershipId },
        data: { pointsBalance: 5000 },
      })
      return guest
    }
    const burning = await points({ pointsExpireDays: 30 })
    const forever = await points({})

    await app.get(PointsExpiryService).tick()

    const balance = async (guest: MembershipFixture): Promise<number> =>
      (await owner.membership.findUniqueOrThrow({ where: { id: guest.membershipId } }))
        .pointsBalance
    expect(await balance(burning)).toBe(0)
    expect(await balance(forever)).toBe(5000)
  })

  it('кассиру за нового гостя записывается доплата', async () => {
    const guest = await createMembershipFixture(owner)
    await owner.tenant.update({
      where: { id: guest.tenantId },
      data: { settings: { staffReward: { enabled: true, basis: 'PER_NEW_GUEST', value: 2000 } } },
    })
    const staff = await owner.staff.create({
      data: {
        tenantId: guest.tenantId,
        role: 'CASHIER',
        displayName: 'Кассир',
        phoneE164: `+6699${String(Date.now()).slice(-7)}`,
      },
    })
    await owner.ledgerEntry.create({
      data: {
        tenantId: guest.tenantId,
        guestId: guest.guestId,
        membershipId: guest.membershipId,
        type: 'EARN',
        refType: 'receipt',
        refId: randomUUID(),
        amount: 1000,
        basisAmount: 20000,
        balanceAfter: 1000,
        source: 'STAFF_MANUAL',
        actorType: 'STAFF',
        actorId: staff.id,
        idempotencyKey: `receipt-${randomUUID()}`,
      },
    })

    await app.get(StaffRewardsService).tick()

    expect(await owner.staffReward.count({ where: { staffId: staff.id } })).toBe(1)
  })

  it('ДОЗРЕВАНИЕ не встаёт за гостями, которые не вернулись', async () => {
    const tenantId = await createTenant(owner)
    await owner.tenant.update({
      where: { id: tenantId },
      data: { settings: { staffReward: { enabled: true, basis: 'PER_NEW_GUEST', value: 2000 } } },
    })
    const staffId = randomUUID()
    const receipt = (guest: MembershipFixture, createdAt: Date): Promise<{ id: string }> =>
      owner.ledgerEntry.create({
        data: {
          tenantId,
          guestId: guest.guestId,
          membershipId: guest.membershipId,
          type: 'EARN',
          refType: 'receipt',
          amount: 1000,
          basisAmount: 20000,
          balanceAfter: 1000,
          source: 'SYSTEM',
          actorType: 'SYSTEM',
          idempotencyKey: `receipt-${randomUUID()}`,
          createdAt,
        },
        select: { id: true },
      })
    const reward = async (daysAgo: number): Promise<{ id: string; guest: MembershipFixture }> => {
      const guest = await createMembershipFixture(owner, { tenantId })
      const createdAt = new Date(Date.now() - daysAgo * DAY)
      const { id } = await owner.staffReward.create({
        data: {
          tenantId,
          staffId,
          ledgerEntryId: (await receipt(guest, createdAt)).id,
          membershipId: guest.membershipId,
          basis: 'PER_NEW_GUEST',
          amount: 2000,
          createdAt,
        },
      })
      return { id, guest }
    }
    for (let i = 0; i < 26; i += 1) {
      await reward(10)
    }
    const returned = await reward(5)
    await receipt(returned.guest, new Date())

    await app.get(StaffRewardsService).tick()

    expect(
      await owner.staffReward.findMany({
        where: { tenantId, state: 'VESTED' },
        select: { id: true },
      }),
    ).toEqual([{ id: returned.id }])
  })

  it('гость запустил бота заведения — чат привязан; код второй раз не срабатывает', async () => {
    const guest = await createMembershipFixture(owner)
    const other = await createTenant(owner)
    const code = randomUUID().replace(/-/g, '')
    await owner.venueBotLink.create({
      data: {
        tenantId: guest.tenantId,
        guestId: guest.guestId,
        codeHash: hashSecret(code),
        expiresAt: new Date(Date.now() + HOUR),
      },
    })
    const links = app.get(VenueBotLinkService)

    expect(await links.claim(other, code, 'чужой-чат')).toBeNull()
    expect(await links.claim(guest.tenantId, code, 'chat-1')).toEqual({ guestId: guest.guestId })
    expect(await links.claim(guest.tenantId, code, 'chat-2')).toBeNull()
    const chats = await owner.venueBotChat.findMany({ where: { guestId: guest.guestId } })
    expect(chats.map((chat) => chat.chatId)).toEqual(['chat-1'])
  })
})
