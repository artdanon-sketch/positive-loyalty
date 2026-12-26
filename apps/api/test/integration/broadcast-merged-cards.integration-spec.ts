import { randomBytes, randomUUID } from 'node:crypto'

import type { TestingModule } from '@nestjs/testing'
import type { AutomationKind, BroadcastGift, BroadcastPreview } from '@positive/contracts'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AutomationRunService } from '../../src/admin/automation-run.service'
import { newcomers } from '../../src/admin/automation.service'
import { BroadcastGiftService } from '../../src/admin/broadcast-gift.service'
import { BroadcastSendService } from '../../src/admin/broadcast-send.service'
import { BroadcastsService } from '../../src/admin/broadcasts.service'
import { GuestAudienceService } from '../../src/admin/guest-audience.service'
import { TenantContext } from '../../src/common/tenant/tenant-context'
import { LedgerService } from '../../src/core/ledger.service'
import { OfferGrantService } from '../../src/core/offer-grant.service'
import { PrismaService } from '../../src/core/prisma.service'
import { CardMergeService } from '../../src/identity/card-merge.service'
import { PushService } from '../../src/identity/push.service'
import { TelegramApiFactory } from '../../src/identity/telegram-api.factory'

import { addGuest, DAY, network, openStand, type Stand } from './surveys-context'

/**
 * Рассылки и слияние карт. docs/02, разделы 1.3.3 и 5.4.
 *
 * Один человек — одно сообщение и один подарок, когда бы карты ни сложили: до рассылки, между
 * списком и отправкой или прямо во время выдачи. И единственный подарок при этом не теряется.
 *
 * Приложение — под ролью positive_app: слияние пишет строки рассылки через контур заведения.
 */

const POINTS: BroadcastGift = { kind: 'POINTS', amount: 5_000 }

let stand: Stand
let owner: PrismaService
let app: TestingModule
let tenantId: string

const sent: string[] = []
/** Выполнится один раз, пока Telegram «отправляет» сообщение. */
let whileSending: (() => Promise<void>) | null = null
const sendMessage = async (chatId: string, text: string): Promise<void> => {
  // Проход берёт и чужие рассылки общей базы.
  if (text !== tenantId) return
  sent.push(chatId)
  const work = whileSending
  whileSending = null
  await work?.()
}

beforeAll(async () => {
  stand = await openStand(true, {
    enabled: true,
    api: { sendMessage, sendMessageWithCard: sendMessage },
  })
  ;({ owner, app } = stand)
}, 60_000)

beforeEach(async () => {
  tenantId = (await network(owner, 1)).venues[0]!.tenantId
  sent.length = 0
  whileSending = null
})
afterEach(() => vi.restoreAllMocks())
afterAll(() => stand.close())

const linkTelegram = async (guestId: string): Promise<string> => {
  const externalId = String(randomBytes(5).readUIntBE(0, 5))
  await owner.guestIdentity.create({ data: { guestId, provider: 'TELEGRAM', externalId } })
  return externalId
}

/** Слияние, как после подтверждённого входа через Google. */
const merge = async (survivorId: string, absorbedId: string): Promise<void> => {
  const { id: identityId } = await owner.guestIdentity.create({
    data: { guestId: absorbedId, provider: 'GOOGLE', externalId: randomUUID() },
  })
  await app
    .get(CardMergeService)
    .confirm({ survivorId, absorbedId, identityId, provider: 'GOOGLE' })
}

const inVenue = <T>(work: () => Promise<T>): Promise<T> =>
  TenantContext.run(
    { tenantId, actorId: null, role: 'OWNER', guestId: null, requestId: randomUUID() },
    work,
  )

const preview = (): Promise<BroadcastPreview> =>
  inVenue(() => app.get(BroadcastsService).preview({ audience: {} }))

const create = async (gift?: BroadcastGift): Promise<string> => {
  const { id } = await app.get(BroadcastsService).createFor(tenantId, null, 'SYSTEM', {
    title: 'Осенняя',
    text: tenantId,
    audience: {},
    ...(gift === undefined ? {} : { gift }),
  })
  return id
}

const sendUntilDone = async (broadcastId: string): Promise<void> => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await app.get(BroadcastSendService).tick()
    const { status } = await owner.broadcast.findUniqueOrThrow({ where: { id: broadcastId } })
    if (status === 'SENT') return
  }
  throw new Error('Рассылка не закрылась за десять проходов')
}

const recipient = (broadcastId: string, guestId: string) =>
  owner.broadcastRecipient.findUniqueOrThrow({
    where: { broadcastId_guestId: { broadcastId, guestId } },
  })

const gifts = (broadcastId: string) =>
  owner.ledgerEntry.findMany({ where: { type: 'GRANT', refId: broadcastId } })

const balance = async (guestId: string): Promise<number> =>
  (await owner.membership.findFirstOrThrow({ where: { tenantId, guestId, mergedIntoId: null } }))
    .pointsBalance

const certificate = async (): Promise<string> =>
  (
    await owner.offer.create({
      data: {
        tenantId,
        type: 'GIFT_CARD',
        status: 'LIVE',
        visibility: 'VENUE_ONLY',
        audience: {},
        schedule: {},
        limits: {},
        reward: {
          kind: 'CERTIFICATE',
          value: { kind: 'FIXED_OFF', amount: 10_000 },
          validityDays: 30,
        },
        i18n: { title: { ru: 'Скидка' } },
      },
      select: { id: true },
    })
  ).id

const pair = async (): Promise<[main: string, second: string]> => [
  await addGuest(owner, [tenantId]),
  await addGuest(owner, [tenantId]),
]

describe('Карты сложили до рассылки', () => {
  it('ПРЕДПРОСМОТР, СПИСОК И ПОДАРОК — ПО ОДНОМУ НА ЧЕЛОВЕКА', async () => {
    const [main, second] = await pair()
    const chat = await linkTelegram(main)
    await merge(main, second)

    expect(await preview()).toEqual({ found: 1, willReceive: 1, tired: 0, unreachable: 0 })

    const id = await create(POINTS)
    expect(await owner.broadcastRecipient.count({ where: { broadcastId: id } })).toBe(1)
    await sendUntilDone(id)

    expect(sent).toEqual([chat])
    expect(await gifts(id)).toHaveLength(1)
    expect(await balance(main)).toBe(5_000)
  })

  it('СПИСОК СОСТАВИЛИ В ТУ ЖЕ СЕКУНДУ И ВЛИТАЯ КАРТА В НЁМ ОСТАЛАСЬ — ВСЁ РАВНО ОДИН ПОДАРОК', async () => {
    const [main, second] = await pair()
    await linkTelegram(main)
    await merge(main, second)
    const id = await create(POINTS)
    await owner.broadcastRecipient.createMany({
      data: [{ tenantId, broadcastId: id, guestId: second }],
      skipDuplicates: true,
    })

    await sendUntilDone(id)

    expect(sent).toHaveLength(1)
    expect(await gifts(id)).toHaveLength(1)
  })
})

describe('Карты сложили между списком и отправкой', () => {
  it('ОБЕ В СПИСКЕ — ОДНО СООБЩЕНИЕ И ОДИН ПОДАРОК', async () => {
    const [main, second] = await pair()
    // Писать можно только второй карте: её вход переезжает на основную.
    const chat = await linkTelegram(second)
    const id = await create(POINTS)
    await merge(main, second)
    await sendUntilDone(id)

    expect(sent).toEqual([chat])
    expect(await gifts(id)).toHaveLength(1)
    expect(await balance(main)).toBe(5_000)
    expect(await recipient(id, main)).toMatchObject({ delivery: 'SENT', giftSkipped: false })
    expect(await recipient(id, second)).toMatchObject({ sentAt: null, giftSkipped: true })
  })

  it('ЗАВЕДЕНИЕ БЫЛО ТОЛЬКО НА ВТОРОЙ КАРТЕ — ЕДИНСТВЕННЫЙ ПОДАРОК И СООБЩЕНИЕ НЕ ПРОПАЛИ', async () => {
    const main = await addGuest(owner, [])
    const second = await addGuest(owner, [tenantId])
    const chat = await linkTelegram(second)
    const offerId = await certificate()
    const id = await create({ kind: 'CERTIFICATE', certificateId: offerId })
    await merge(main, second)
    await sendUntilDone(id)

    expect(sent).toEqual([chat])
    const grants = await owner.offerGrant.findMany({ where: { offerId } })
    expect(grants.map((grant) => grant.guestId)).toEqual([main])
  })

  it.each(['на обеих картах', 'только на второй'])(
    'ПИСАТЬ МОЖНО ТОЛЬКО НА УСТРОЙСТВО ВТОРОЙ КАРТЫ, ЗАВЕДЕНИЕ %s — УВЕДОМЛЕНИЕ ПРИХОДИТ',
    async (where) => {
      const push = app.get(PushService)
      const was = push.enabled
      Object.assign(push, { enabled: true })
      const send = vi.spyOn(push, 'sendToGuest').mockResolvedValue(null)
      try {
        const main = await addGuest(owner, where === 'на обеих картах' ? [tenantId] : [])
        const second = await addGuest(owner, [tenantId])
        const [endpoint, token] = [`https://push.test/${randomUUID()}`, randomUUID()]
        await owner.pushSubscription.create({
          data: { guestId: second, endpoint, p256dh: 'p', auth: 'a' },
        })
        await owner.pushDevice.create({ data: { guestId: second, token } })
        const id = await create()
        await merge(main, second)
        await sendUntilDone(id)

        const ours = send.mock.calls.filter(([, payload]) => payload.body === tenantId)
        expect(ours.map(([guestId]) => guestId)).toEqual([main])
        expect(await recipient(id, main)).toMatchObject({ delivery: 'SENT', channel: 'PUSH' })
        const live = (guestId: string) => ({ where: { guestId, goneAt: null } })
        expect(await owner.pushSubscription.findMany(live(main))).toMatchObject([
          { endpoint, p256dh: 'p', auth: 'a' },
        ])
        expect(await owner.pushDevice.findMany(live(main))).toMatchObject([{ token }])
        expect(await owner.pushSubscription.count(live(second))).toBe(0)
      } finally {
        Object.assign(push, { enabled: was })
      }
    },
  )

  it.each(['основной', 'второй'])(
    'ПОДАРОК УЖЕ НА КАРТЕ (%s) — ЕЩЁ ОДИН НЕ ВЫДАЁТСЯ',
    async (first) => {
      const [main, second] = await pair()
      const id = await create(POINTS)
      const waiting = await recipient(id, first === 'основной' ? second : main)
      // Очередь дошла только до одной из двух.
      const turn = (giftAt: Date | null) =>
        owner.broadcastRecipient.update({ where: { id: waiting.id }, data: { giftAt } })
      await turn(new Date())
      await app.get(BroadcastGiftService).give(tenantId, id, POINTS, new Date())
      await turn(null)

      await merge(main, second)
      await sendUntilDone(id)

      expect(await gifts(id)).toHaveLength(1)
      expect(await balance(main)).toBe(5_000)
    },
  )

  it('ОСНОВНОЙ КАРТЕ ВЫДАТЬ НЕ ВЫШЛО, А ВТОРАЯ ЖДАЛА — ПОДАРОК ПРИХОДИТ', async () => {
    const [main, second] = await pair()
    const id = await create(POINTS)
    await owner.broadcastRecipient.update({
      where: { id: (await recipient(id, main)).id },
      data: { giftAt: new Date(), giftSkipped: true },
    })
    await merge(main, second)
    await sendUntilDone(id)

    expect(await gifts(id)).toHaveLength(1)
  })

  it('СООБЩЕНИЕ УХОДИЛО НА ВТОРУЮ КАРТУ В МИГ СЛИЯНИЯ — ОСНОВНОЙ НЕ ПОВТОРЯЕМ', async () => {
    const [main, second] = await pair()
    await linkTelegram(main)
    await owner.venueBotChat.create({
      data: { tenantId, guestId: second, chatId: String(randomBytes(5).readUIntBE(0, 5)) },
    })
    const id = await create()
    // Второй карте — первой в очереди.
    const rows = [(await recipient(id, main)).id, (await recipient(id, second)).id]
    await owner.broadcastRecipient.deleteMany({ where: { id: { in: rows } } })
    await owner.broadcastRecipient.createMany({
      data: [second, main].map((guestId, i) => ({
        id: `${String(i)}-${randomUUID()}`,
        tenantId,
        broadcastId: id,
        guestId,
      })),
    })
    await linkVenueBot()
    whileSending = () => merge(main, second)
    await sendUntilDone(id)

    expect(sent).toHaveLength(1)
    expect(await recipient(id, second)).toMatchObject({ delivery: 'SENT' })
    expect(await recipient(id, main)).toMatchObject({ delivery: 'SKIPPED_NO_CHANNEL' })
  })
})

/** Свой бот заведения с тем же подставным Telegram. */
const linkVenueBot = async (): Promise<void> => {
  await owner.venueBot.create({ data: { tenantId, token: randomUUID(), username: 'venue_bot' } })
  vi.spyOn(app.get(TelegramApiFactory), 'for').mockReturnValue({ sendMessage } as never)
}

describe('Карты сложили во время выдачи подарка', () => {
  /** Слияние проходит целиком, когда список уже прочитан, а подарок ещё не записан. */
  const mergeBeforeFirst = (target: object, method: string, work: () => Promise<void>): void => {
    const service = target as Record<string, (...args: unknown[]) => Promise<unknown>>
    const original = service[method]!.bind(target)
    let merged = false
    vi.spyOn(service, method).mockImplementation(async (...args) => {
      if (!merged) {
        merged = true
        await work()
      }
      return original(...args)
    })
  }

  it('БАЛЛЫ — ОДИН РАЗ', async () => {
    const [main, second] = await pair()
    const id = await create(POINTS)
    mergeBeforeFirst(app.get(LedgerService), 'grant', () => merge(main, second))
    await sendUntilDone(id)

    expect(await gifts(id)).toHaveLength(1)
    expect(await balance(main)).toBe(5_000)
  })

  it('СЕРТИФИКАТ — ОДИН РАЗ И НА ОСНОВНОЙ КАРТЕ', async () => {
    for (const main of [await addGuest(owner, [tenantId]), await addGuest(owner, [])]) {
      const second = await addGuest(owner, [tenantId])
      const offerId = await certificate()
      const id = await create({ kind: 'CERTIFICATE', certificateId: offerId })
      mergeBeforeFirst(app.get(OfferGrantService), 'issue', () => merge(main, second))
      await sendUntilDone(id)
      vi.restoreAllMocks()

      const grants = await owner.offerGrant.findMany({ where: { offerId, guestId: main } })
      expect(grants).toHaveLength(1)
      expect(await owner.offerGrant.count({ where: { offerId, guestId: second } })).toBe(0)
    }
  })
})

describe('Автосценарии', () => {
  const waiting = async (kind: AutomationKind, threshold: number): Promise<string[]> =>
    (
      await app
        .get(PrismaService)
        .forTenant(tenantId, (tx) =>
          newcomers(tx, app.get(GuestAudienceService), tenantId, kind, threshold),
        )
    ).map((row) => row.guestId)

  const rule = async (): Promise<void> => {
    await owner.automationRule.create({
      data: {
        tenantId,
        kind: 'JOINED_NO_PURCHASE',
        enabled: true,
        threshold: 7,
        text: 'Ждём вас',
        gift: { ...POINTS },
      },
    })
    await owner.membership.updateMany({
      where: { tenantId },
      data: { createdAt: new Date(Date.now() - 30 * DAY) },
    })
  }

  const runUntilStarted = async (now = new Date()): Promise<string> => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await app.get(AutomationRunService).tick(now)
      const row = await owner.broadcast.findFirst({ where: { tenantId } })
      if (row !== null) return row.id
    }
    throw new Error('Сценарий не сработал за десять проходов')
  }

  it('ВЛИТАЯ КАРТА — «ВСТУПИЛ И НЕ КУПИЛ», НО ЧЕЛОВЕКА СЦЕНАРИЙ СЧИТАЕТ ОДИН РАЗ', async () => {
    const [main, second] = await pair()
    await rule()
    await merge(main, second)

    expect(await waiting('JOINED_NO_PURCHASE', 7)).toEqual([main])
    const id = await runUntilStarted()
    await sendUntilDone(id)
    expect(await gifts(id)).toHaveLength(1)
  })

  it('КАРТЫ СЛОЖИЛИ В МИГ ЗАПУСКА — ПОДАРОК ПРИХОДИТ НАЗАВТРА, А НЕ ПРОПАДАЕТ', async () => {
    const main = await addGuest(owner, [])
    const second = await addGuest(owner, [tenantId])
    await rule()
    const broadcasts = app.get(BroadcastsService)
    const original = broadcasts.createFor.bind(broadcasts)
    let merged = false
    vi.spyOn(broadcasts, 'createFor').mockImplementation(async (...args) => {
      // Проход берёт и чужие заведения общей базы.
      if (!merged && args[0] === tenantId) {
        merged = true
        await merge(main, second)
      }
      return original(...args)
    })
    await runUntilStarted()
    expect(merged).toBe(true)

    expect(await waiting('JOINED_NO_PURCHASE', 7)).toEqual([main])
  })

  it('СЦЕНАРИЙ УЖЕ ОДАРИЛ ВТОРУЮ КАРТУ — ПОСЛЕ СЛИЯНИЯ ОСНОВНАЯ НЕ ЖДЁТ', async () => {
    for (const venues of [[tenantId], []]) {
      const main = await addGuest(owner, venues)
      const second = await addGuest(owner, [tenantId])
      await owner.membership.updateMany({
        where: { tenantId },
        data: { createdAt: new Date(Date.now() - 30 * DAY) },
      })
      await owner.automationHit.create({
        data: { tenantId, kind: 'JOINED_NO_PURCHASE', guestId: second, episode: 'once' },
      })
      await merge(main, second)

      expect(await waiting('JOINED_NO_PURCHASE', 7)).not.toContain(main)
    }
  })
})
