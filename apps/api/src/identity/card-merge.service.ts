import { randomUUID } from 'node:crypto'

import { ConflictException, Injectable, Logger } from '@nestjs/common'
import type { CardMergeOffer, CardMergeRefusal, CardMergeVenue } from '@positive/contracts'

import { AuditService } from '../core/audit.service'
import { mergeBroadcasts } from '../core/broadcast-merge'
import {
  isRetryableTransactionError,
  LedgerService,
  pauseBeforeRetry,
} from '../core/ledger.service'
import { PrismaService } from '../core/prisma.service'
import { VisitCardService } from '../core/visit-card.service'
import type { IdentityProvider, Prisma } from '../generated/prisma/client'
import { mergeSurveys } from '../surveys/survey-merge'

type Tx = Prisma.TransactionClient

/**
 * Попыток на конфликт сериализации. Последний ответ на опрос — четыре записи подряд (ответ,
 * «выдаём», подарок, «выдано»), и каждая способна сбить свою попытку: трёх без паузы не хватало.
 * Повторяется транзакция целиком, а снаружи неё у слияния действий нет.
 */
const ATTEMPTS = 6

interface Card {
  readonly id: string
  readonly phoneE164: string | null
  readonly memberships: readonly CardMembership[]
}

interface CardMembership {
  readonly id: string
  readonly tenantId: string
  readonly pointsBalance: number
  readonly visitsTotal: number
  readonly spentTotal: number
  readonly firstVisitAt: Date | null
  readonly lastVisitAt: Date | null
  readonly createdAt: Date
  readonly referredById: string | null
  readonly referralCode: string | null
  readonly channelId: string | null
  readonly tierId: string | null
  readonly tenant: { readonly brandName: string }
}

export interface CardMergeRequest {
  /** Вошедший гость — его карта остаётся. */
  readonly survivorId: string
  /** Чья карта влезает: владелец второго входа. */
  readonly absorbedId: string
  /** Строка второго входа: к этому моменту человек подтвердил его сам. */
  readonly identityId: string
  readonly provider: IdentityProvider
}

/**
 * Слияние двух карт одного человека. Владелец 22.12.2026, на вопрос «у одного человека две
 * карты, и на обеих баллы — объединять, складывая?»: «да так для связанных заведений как
 * кефир тайнуки». docs/02, раздел 1.3.3.
 *
 * ЗАЩИТА — В ТОМ, ЧТО ВЫЗЫВАЕТ ЭТО. Сюда приходят только из привязки входа (`linkIdentity`):
 * человек вошёл первой картой и в той же сессии сам подтвердил второй вход — Google токеном,
 * Telegram нажатием в боте. Номера или ссылки на чужую карту для этого мало.
 *
 * ЧТО ПРОИСХОДИТ (одна Serializable-транзакция):
 * - заведение есть только на второй карте — участие переезжает целиком (баллы, статус,
 *   приглашения, теги). Его записи журнала остаются со старым guestId: журнал неизменяем,
 *   основная карта видит их через `merged_guest_ids`;
 * - заведение на обеих — остаток переносится парой ADJUST (`transferForMerge`), визиты и
 *   оборот складываются, пригласивший — тот, чьё приглашение раньше;
 * - переписка с заведением и чат его бота — на основную: иначе ответ гостя ушёл бы в карту
 *   без входов, которую никто не откроет;
 * - отметки и подарки карточки посещений — на основную; вместе их может хватить на подарок;
 * - ответы на опросы — на основную; ответили обе — подарок остаётся один (survey-merge.ts);
 * - строки рассылок — на основную; в списке обе — сообщение и подарок одни (broadcast-merge.ts);
 * - подарки и заказы второй карты, её входы и телефон — на основную; её сессии гаснут;
 * - устройства с уведомлениями — на основную: иначе сообщение, которое ждало вторую карту,
 *   не дошло бы никуда;
 * - строка `GuestCardMerge` и запись аудита в каждом заведении: было, стало, кто пригласил.
 *
 * ПОЧЕМУ ОТКАЗ, А НЕ «КАК-НИБУДЬ» (`CardMergeRefusal`): заведения разных владельцев не
 * сливаются никогда; открытый чек или недосланная кассой операция прибавили бы баллы уже
 * после переноса к пустой карте; деньги за друзей и кабинет партнёра привязаны к участию
 * и в сумму баллов не складываются — их переносит заведение.
 */
@Injectable()
export class CardMergeService {
  private readonly logger = new Logger(CardMergeService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly visits: VisitCardService,
  ) {}

  /** Что получится — для экрана «฿X + ฿Y = ฿Z?». Ничего не меняет. */
  async offer(request: CardMergeRequest): Promise<CardMergeOffer | 'MERGED'> {
    return this.run(request, (_tx, survivor, absorbed) =>
      Promise.resolve({
        venues: absorbed.memberships.map((theirs) => {
          const mine = survivor.memberships.find((own) => own.tenantId === theirs.tenantId)
          return venueLine(theirs, mine)
        }),
      }),
    )
  }

  /** Гость согласился. Повтор после успеха — `MERGED`, а не ошибка. */
  async confirm(request: CardMergeRequest): Promise<'MERGED'> {
    await this.run(request, (tx, survivor, absorbed) => this.merge(tx, request, survivor, absorbed))

    this.logger.log(`Карты слиты: ${request.absorbedId} → ${request.survivorId}`)

    return 'MERGED'
  }

  /** Общая половина: блокировки, повтор, проверки. `work` вызывается, только если сливать можно. */
  private async run<T>(
    request: CardMergeRequest,
    work: (tx: Tx, survivor: Card, absorbed: Card) => Promise<T>,
  ): Promise<T | 'MERGED'> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            // Обе карты по очереди и в одном порядке: два встречных слияния A←B и B←A
            // иначе заперли бы друг друга, а одно слияние с двух вкладок — прошло бы дважды.
            for (const id of [request.survivorId, request.absorbedId].sort()) {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`guest-link:${id}`}, 0))`
            }

            const identity = await tx.guestIdentity.findUnique({
              where: { id: request.identityId },
              select: { guestId: true },
            })

            if (identity?.guestId === request.survivorId) {
              return 'MERGED' as const
            }
            if (identity?.guestId !== request.absorbedId) {
              throw conflict(
                'LOGIN_ALREADY_LINKED',
                'Этот аккаунт только что привязали к другой карте',
              )
            }

            // Влитая карта не может стать основной: у неё нет входов, и баллы третьей карты
            // ушли бы туда, где их никто не увидит. Её access-токен живёт ещё минуты.
            await asGuest(tx, request.survivorId)
            if (
              (await tx.guestCardMerge.count({ where: { absorbedGuestId: request.survivorId } })) >
              0
            ) {
              throw conflict('CARD_MERGED', 'Эта карта объединена с другой — войдите заново')
            }

            const survivor = await loadCard(tx, request.survivorId)
            const absorbed = await loadCard(tx, request.absorbedId)

            await this.assertMergeable(tx, survivor, absorbed)

            return work(tx, survivor, absorbed)
          },
          { isolationLevel: 'Serializable', timeout: 20_000, maxWait: 5_000 },
        )
      } catch (error) {
        if (attempt >= ATTEMPTS || !isRetryableTransactionError(error)) {
          throw error
        }
        await pauseBeforeRetry(attempt)
      }
    }
  }

  private async assertMergeable(tx: Tx, survivor: Card, absorbed: Card): Promise<void> {
    if (await clashingLogins(tx, survivor, absorbed)) {
      throw refused('LOGIN_CLASH')
    }

    const orders = [...(await ordersOf(tx, survivor.id)), ...(await ordersOf(tx, absorbed.id))]
    const tenantIds = [
      ...new Set([
        ...survivor.memberships.map((m) => m.tenantId),
        ...absorbed.memberships.map((m) => m.tenantId),
        ...orders.map((o) => o.tenantId),
      ]),
    ]

    const [network] = await tx.$queryRaw<Array<{ same: boolean }>>`
      SELECT same_owner_network(${tenantIds}::text[]) AS same
    `
    if (network?.same !== true) {
      throw refused('FOREIGN_NETWORK')
    }

    if (orders.some((order) => order.status !== 'DONE' && order.status !== 'CANCELLED')) {
      throw refused('OPEN_OPERATION')
    }

    const membershipIds = [...survivor.memberships, ...absorbed.memberships].map((m) => m.id)

    for (const tenantId of tenantIds) {
      await asTenant(tx, tenantId)

      const open =
        (await tx.transactionPreview.count({
          where: {
            tenantId,
            membershipId: { in: membershipIds },
            committedAt: null,
            expiresAt: { gt: new Date() },
          },
        })) +
        (await tx.posQueueItem.count({
          where: { tenantId, membershipId: { in: membershipIds }, clearedAt: null },
        }))

      if (open > 0) {
        throw refused('OPEN_OPERATION')
      }
    }

    // Участие, которое не переезжает целиком, а гасится в ноль: всё, что к нему привязано
    // помимо баллов, осталось бы на пустой карте.
    const doubled = absorbed.memberships.filter((theirs) =>
      survivor.memberships.some((own) => own.tenantId === theirs.tenantId),
    )
    for (const theirs of doubled) {
      await asTenant(tx, theirs.tenantId)

      const attached =
        (await tx.referralCashEntry.count({ where: { membershipId: theirs.id } })) +
        (await tx.partner.count({ where: { membershipId: theirs.id } })) +
        (await tx.partnerGuest.count({ where: { membershipId: theirs.id } }))

      if (attached > 0) {
        throw refused('NEEDS_STAFF')
      }
    }
  }

  private async merge(
    tx: Tx,
    request: CardMergeRequest,
    survivor: Card,
    absorbed: Card,
  ): Promise<'MERGED'> {
    const venues: Array<CardMergeVenue & { referredById: string | null }> = []
    const mergeId = randomUUID()
    const now = new Date()

    // Раньше промокодов: выдача подарка за опрос запирает строки в том же порядке.
    await mergeSurveys(tx, survivor.id, absorbed.id, now)
    await asGuest(tx, absorbed.id)

    for (const theirs of absorbed.memberships) {
      await asTenant(tx, theirs.tenantId)
      const mine = survivor.memberships.find((own) => own.tenantId === theirs.tenantId)

      // Раньше участия: подарок рассылки запирает строки в том же порядке.
      await mergeBroadcasts(tx, theirs.tenantId, survivor.id, absorbed.id, now)

      venues.push(
        mine === undefined
          ? await this.moveMembership(tx, theirs, survivor.id)
          : await this.foldMembership(tx, theirs, mine, mergeId, survivor.id),
      )

      await tx.offerGrant.updateMany({
        where: { tenantId: theirs.tenantId, guestId: absorbed.id },
        data: { guestId: survivor.id },
      })

      await tx.receiptDishes.updateMany({
        where: { tenantId: theirs.tenantId, guestId: absorbed.id },
        data: { guestId: survivor.id },
      })

      await this.visits.moveForMerge(
        tx,
        theirs.tenantId,
        { guestId: absorbed.id, membershipId: theirs.id },
        { guestId: survivor.id, membershipId: mine?.id ?? theirs.id },
      )

      await moveConversation(tx, theirs.tenantId, absorbed.id, survivor.id)
    }

    for (const tenantId of new Set((await ordersOf(tx, absorbed.id)).map((o) => o.tenantId))) {
      await asTenant(tx, tenantId)
      await tx.guestOrder.updateMany({
        where: { tenantId, guestId: absorbed.id },
        data: { guestId: survivor.id },
      })
    }

    await tx.guestIdentity.updateMany({
      where: { guestId: absorbed.id },
      data: { guestId: survivor.id },
    })

    await moveDevices(tx, absorbed.id, survivor.id)

    if (absorbed.phoneE164 !== null && survivor.phoneE164 === null) {
      // Номер уникален: сначала снять со второй карты, потом поставить на основную.
      await asGuest(tx, absorbed.id)
      await tx.guest.update({ where: { id: absorbed.id }, data: { phoneE164: null } })
      await asGuest(tx, survivor.id)
      await tx.guest.update({ where: { id: survivor.id }, data: { phoneE164: absorbed.phoneE164 } })
    }

    await tx.guestSession.updateMany({
      where: { guestId: absorbed.id, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: 'CARD_MERGED' },
    })

    // Отказ от сообщений о баллах и от опросов — отказ человека, а не карты: склейка его
    // не отменяет.
    await asGuest(tx, absorbed.id)
    const theirs = await tx.guest.findUnique({
      where: { id: absorbed.id },
      select: { pointsNotices: true, surveysOptOut: true },
    })
    await asGuest(tx, survivor.id)
    if (theirs?.pointsNotices === false) {
      await tx.guest.update({ where: { id: survivor.id }, data: { pointsNotices: false } })
    }
    if (theirs?.surveysOptOut === true) {
      await tx.guest.update({ where: { id: survivor.id }, data: { surveysOptOut: true } })
    }

    await tx.guestCardMerge.create({
      data: {
        id: mergeId,
        survivorGuestId: survivor.id,
        absorbedGuestId: absorbed.id,
        provider: request.provider,
        venues,
      },
    })

    for (const venue of venues) {
      await this.audit.writeIn(tx, {
        action: 'GUEST_CARDS_MERGED',
        actorType: 'GUEST',
        actorId: survivor.id,
        tenantId: venue.tenantId,
        entityType: 'Guest',
        entityId: survivor.id,
        oldValue: { kept: venue.mine, absorbed: venue.theirs, absorbedGuestId: absorbed.id },
        newValue: { points: venue.total, referredById: venue.referredById, mergeId },
      })
    }

    return 'MERGED'
  }

  /** Заведение только на второй карте: участие переезжает как есть. */
  private async moveMembership(
    tx: Tx,
    theirs: CardMembership,
    survivorId: string,
  ): Promise<CardMergeVenue & { referredById: string | null }> {
    await tx.membership.update({ where: { id: theirs.id }, data: { guestId: survivorId } })

    return { ...venueLine(theirs, undefined), referredById: theirs.referredById }
  }

  /** Заведение на обеих картах: баллы, визиты и оборот складываются в основное участие. */
  private async foldMembership(
    tx: Tx,
    theirs: CardMembership,
    mine: CardMembership,
    mergeId: string,
    survivorId: string,
  ): Promise<CardMergeVenue & { referredById: string | null }> {
    const total = await this.ledger.transferForMerge(tx, {
      fromMembershipId: theirs.id,
      toMembershipId: mine.id,
      tenantId: mine.tenantId,
      mergeId,
      guestId: survivorId,
    })

    // Пригласивший — того приглашения, что раньше (владелец 22.12.2026). Сам себя
    // пригласить человек не может: ссылка второй карты на основную снимается.
    const earlier = theirs.createdAt < mine.createdAt ? theirs : mine
    const later = earlier === theirs ? mine : theirs
    const candidate = earlier.referredById ?? later.referredById
    const referredById = candidate === theirs.id || candidate === mine.id ? null : candidate

    // Оболочка: счётчики переехали, а всё, что придёт на неё позже (отмена старого чека,
    // возврат), LedgerService пишет в основное участие по mergedIntoId.
    await tx.membership.update({
      where: { id: theirs.id },
      data: {
        mergedIntoId: mine.id,
        visitsTotal: 0,
        spentTotal: 0,
        ...(mine.referralCode === null && theirs.referralCode !== null
          ? { referralCode: null }
          : {}),
      },
    })

    await tx.membership.update({
      where: { id: mine.id },
      data: {
        visitsTotal: mine.visitsTotal + theirs.visitsTotal,
        spentTotal: mine.spentTotal + theirs.spentTotal,
        firstVisitAt: earliestOf(mine.firstVisitAt, theirs.firstVisitAt),
        lastVisitAt: latestOf(mine.lastVisitAt, theirs.lastVisitAt),
        referredById,
        channelId: earlier.channelId ?? later.channelId,
        tierId: mine.tierId ?? theirs.tierId,
        ...(mine.referralCode === null && theirs.referralCode !== null
          ? { referralCode: theirs.referralCode }
          : {}),
      },
    })

    // Друзья, приглашённые второй картой, теперь числятся за основной.
    await tx.membership.updateMany({
      where: { tenantId: mine.tenantId, referredById: theirs.id, id: { not: mine.id } },
      data: { referredById: mine.id },
    })

    return {
      tenantId: mine.tenantId,
      venue: mine.tenant.brandName,
      mine: mine.pointsBalance,
      theirs: theirs.pointsBalance,
      total,
      referredById,
    }
  }
}

const venueLine = (theirs: CardMembership, mine: CardMembership | undefined): CardMergeVenue => ({
  tenantId: theirs.tenantId,
  venue: theirs.tenant.brandName,
  mine: mine?.pointsBalance ?? 0,
  theirs: theirs.pointsBalance,
  total: (mine?.pointsBalance ?? 0) + theirs.pointsBalance,
})

const asGuest = async (tx: Tx, guestId: string): Promise<void> => {
  await tx.$executeRaw`SELECT set_config('app.guest_id', ${guestId}, true)`
}

const asTenant = async (tx: Tx, tenantId: string): Promise<void> => {
  await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
}

const loadCard = async (tx: Tx, guestId: string): Promise<Card> => {
  await asGuest(tx, guestId)

  const guest = await tx.guest.findUnique({ where: { id: guestId }, select: { phoneE164: true } })
  const memberships = await tx.membership.findMany({
    where: { guestId },
    select: {
      id: true,
      tenantId: true,
      pointsBalance: true,
      visitsTotal: true,
      spentTotal: true,
      firstVisitAt: true,
      lastVisitAt: true,
      createdAt: true,
      referredById: true,
      referralCode: true,
      channelId: true,
      tierId: true,
      tenant: { select: { brandName: true } },
    },
    orderBy: { createdAt: 'asc' },
  })

  return { id: guestId, phoneE164: guest?.phoneE164 ?? null, memberships }
}

/** Переписка второй карты с заведением: переезжает целиком или вливается в уже начатую. */
const moveConversation = async (
  tx: Tx,
  tenantId: string,
  fromGuestId: string,
  toGuestId: string,
): Promise<void> => {
  const chats = await tx.venueBotChat.findMany({
    where: { tenantId, guestId: { in: [fromGuestId, toGuestId] } },
    select: { id: true, guestId: true },
  })
  if (chats.length === 1 && chats[0]?.guestId === fromGuestId) {
    await tx.venueBotChat.update({ where: { id: chats[0].id }, data: { guestId: toGuestId } })
  }

  // Обращения — вместе с перепиской: чужую строку база гостю не покажет, и пометка
  // «Жалоба» пропала бы, а непереписанное обращение ушло бы на пустую карту.
  await tx.guestMessage.updateMany({
    where: { tenantId, guestId: fromGuestId },
    data: { guestId: toGuestId },
  })

  const dialogs = await tx.guestDialog.findMany({
    where: { tenantId, guestId: { in: [fromGuestId, toGuestId] } },
  })
  const from = dialogs.find((dialog) => dialog.guestId === fromGuestId)
  const to = dialogs.find((dialog) => dialog.guestId === toGuestId)
  if (from === undefined) {
    return
  }

  await tx.guestDialogMessage.updateMany({
    where: { tenantId, dialogId: from.id },
    data: { guestId: toGuestId, ...(to === undefined ? {} : { dialogId: to.id }) },
  })

  if (to === undefined) {
    await tx.guestDialog.update({ where: { id: from.id }, data: { guestId: toGuestId } })
    return
  }

  const later = from.lastMessageAt > to.lastMessageAt ? from : to
  await tx.guestDialog.update({
    where: { id: to.id },
    data: {
      lastMessageAt: later.lastMessageAt,
      lastAuthor: later.lastAuthor,
      teamUnread: from.teamUnread + to.teamUnread,
      guestUnread: from.guestUnread + to.guestUnread,
      // Остановил хоть с одной карты — остановил.
      stoppedAt: to.stoppedAt ?? from.stoppedAt,
    },
  })
  // Пустая оболочка второй карты: строки переписки не удаляются, счётчики — в ноль.
  await tx.guestDialog.update({
    where: { id: from.id },
    data: { teamUnread: 0, guestUnread: 0, lastAuthor: 'TEAM' },
  })
}

/**
 * Живые устройства второй карты. База не даёт ни переписать `guestId` на чужой, ни удалить строку:
 * подписка браузера гаснет, отдаёт адрес (он уникален) и заводится заново под основной картой,
 * телефон привязывает та же функция, что при входе.
 */
const moveDevices = async (tx: Tx, fromGuestId: string, toGuestId: string): Promise<void> => {
  await asGuest(tx, fromGuestId)
  const live = { where: { guestId: fromGuestId, goneAt: null } }
  const subscriptions = await tx.pushSubscription.findMany({
    ...live,
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  })
  const devices = await tx.pushDevice.findMany({ ...live, select: { token: true } })
  for (const { id } of subscriptions) {
    await tx.pushSubscription.update({
      where: { id },
      data: { endpoint: `merged:${id}`, goneAt: new Date() },
    })
  }

  await asGuest(tx, toGuestId)
  await tx.pushSubscription.createMany({
    data: subscriptions.map(({ endpoint, p256dh, auth }) => ({
      guestId: toGuestId,
      endpoint,
      p256dh,
      auth,
    })),
  })
  for (const { token } of devices) {
    await tx.$executeRaw`SELECT bind_push_device(${randomUUID()}::text, ${token}::text)`
  }
}

const ordersOf = async (tx: Tx, guestId: string) => {
  await asGuest(tx, guestId)
  return tx.guestOrder.findMany({ where: { guestId }, select: { tenantId: true, status: true } })
}

/** Вход одного вида на обеих картах — два Google, два Telegram, два телефона: куда слать, кем входить? */
const clashingLogins = async (tx: Tx, survivor: Card, absorbed: Card): Promise<boolean> => {
  if (survivor.phoneE164 !== null && absorbed.phoneE164 !== null) {
    return true
  }

  const logins = await tx.guestIdentity.findMany({
    where: { guestId: { in: [survivor.id, absorbed.id] } },
    select: { guestId: true, provider: true },
  })
  const own = new Set(logins.filter((l) => l.guestId === survivor.id).map((l) => l.provider))

  return logins.some((l) => l.guestId === absorbed.id && own.has(l.provider))
}

const earliestOf = (a: Date | null, b: Date | null): Date | null =>
  a === null ? b : b === null || a <= b ? a : b

const latestOf = (a: Date | null, b: Date | null): Date | null =>
  a === null ? b : b === null || a >= b ? a : b

const conflict = (code: string, message: string): ConflictException =>
  new ConflictException({ error: { code, message } })

const refused = (reason: CardMergeRefusal): ConflictException =>
  new ConflictException({
    error: { code: 'CARDS_CANNOT_MERGE', message: 'Эти карты сложить нельзя', reason },
  })
