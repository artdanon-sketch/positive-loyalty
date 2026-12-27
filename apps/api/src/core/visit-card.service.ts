import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { VisitCardSettings, VisitItem, VisitService } from '@positive/contracts'
import type {
  GuestVisitCard,
  PosVisitCard,
  PosVisitGuest,
  VenueVisits,
  VisitCardState,
  VisitGiftRedeemResult,
  VisitGiftView,
  VisitMarkInput,
  VisitMarkResult,
  WalletVisits,
} from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'

import { AuditService } from './audit.service'
import type { AuditActorType } from './audit.service'
import { PrismaService } from './prisma.service'
import { isUniqueViolation } from './random-code'
import { leaderOf, tallyOf } from './visit-card'

type Tx = Prisma.TransactionClient

/** Кассир отменяет свою отметку сам; позже и чужую — менеджер. Как у чеков (docs/02, 3.5). */
export const VISIT_VOID_WINDOW_MS = 15 * 60 * 1000

/** Сколько прошлых отметок видит мастер. */
const RECENT = 10

export interface VisitActor {
  readonly tenantId: string
  readonly staffId: string | null
  /** Роль из токена: от неё зависит только отмена. */
  readonly role: string | null
}

interface Member {
  readonly id: string
  readonly guestId: string
}

const error = (code: string, message: string) => ({ error: { code, message } })

export const visitSettings = (row: {
  isActive: boolean
  needed: number
  countBy: string
  withPoints: boolean
}): VisitCardSettings =>
  VisitCardSettings.parse({
    isActive: row.isActive,
    needed: row.needed,
    countBy: row.countBy,
    withPoints: row.withPoints,
  })

const venueVisits = ({ isActive, needed, withPoints }: VisitCardSettings): VenueVisits => ({
  isActive,
  needed,
  withPoints,
})

export const visitService = (row: {
  id: string
  section: unknown
  name: unknown
  options: unknown
  counts: boolean
  isActive: boolean
  sortOrder: number
}): VisitService =>
  VisitService.parse({
    id: row.id,
    section: row.section,
    name: row.name,
    options: row.options,
    counts: row.counts,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
  })

export const canVoidMark = (
  mark: { readonly staffId: string | null; readonly createdAt: Date },
  actor: VisitActor,
  now: Date,
): boolean =>
  actor.role !== 'CASHIER' ||
  (mark.staffId !== null &&
    mark.staffId === actor.staffId &&
    now.getTime() - mark.createdAt.getTime() <= VISIT_VOID_WINDOW_MS)

/** Кто это сделал — для аудита. */
export const staffActorType = (role: string | null): AuditActorType =>
  role === 'CASHIER' || role === 'OWNER' ? role : 'MANAGER'

const giftView = (row: { id: string; item: unknown; createdAt: Date }): VisitGiftView => ({
  id: row.id,
  item: VisitItem.parse(row.item),
  issuedAt: row.createdAt.toISOString(),
})

/**
 * Карточка посещений: отметка, подарок, отмена. docs/02, раздел 3.13.
 *
 * ОДНА ОЧЕРЕДЬ НА УЧАСТНИКА. Каждая операция начинает с замка на строке участия — два
 * планшета, отметившие девятую разом, дадут один подарок, а не два и не ни одного. Замок —
 * настоящее изменение строки: слияние карт, начавшееся раньше, получит конфликт и повторит
 * себя, а не потеряет отметку на пустой карте.
 *
 * ПОДАРОК ПОМНИТ СВОИ ОТМЕТКИ (`VisitMark.giftId`). Отменили одну из них — подарок
 * аннулируется, остальные возвращаются в счёт. Уже выданный подарок не вернуть, и такая
 * отмена — отказ.
 */
@Injectable()
export class VisitCardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Настройки и услуги для кассы. */
  async forTill(tenantId: string): Promise<PosVisitCard> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const card = await tx.visitCard.findUnique({ where: { tenantId } })
      if (card === null) {
        return { card: null, services: [] }
      }
      const services = await tx.visitService.findMany({
        where: { tenantId, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      })
      const all = services.map(visitService)
      return {
        card: visitSettings(card),
        services: all.filter(({ counts }) => counts),
        notCounted: all.filter(({ counts }) => !counts).map(({ name }) => name),
      }
    })
  }

  async tillGuest(actor: VisitActor, membershipId: string): Promise<PosVisitGuest> {
    return this.prisma.forTenant(actor.tenantId, async (tx) => {
      const card = await this.cardOf(tx, actor.tenantId)
      const member = await this.member(tx, actor.tenantId, membershipId)
      return this.guestAtTill(tx, actor, card, member)
    })
  }

  async mark(actor: VisitActor, input: VisitMarkInput, key: string): Promise<VisitMarkResult> {
    try {
      return await this.markOnce(actor, input, key)
    } catch (failure) {
      // Тот же ключ одновременно пришёл с участием склеенной карты — замки были разные.
      if (!isUniqueViolation(failure)) {
        throw failure
      }
      return this.markOnce(actor, input, key)
    }
  }

  private async markOnce(
    actor: VisitActor,
    input: VisitMarkInput,
    key: string,
  ): Promise<VisitMarkResult> {
    const { tenantId } = actor

    return this.prisma.forTenant(tenantId, async (tx) => {
      const member = await this.lock(tx, tenantId, input.membershipId)
      const card = await this.cardOf(tx, tenantId)

      // ПОВТОР — ДО ПРОВЕРОК: ответ потерялся, а владелец за это время выключил услугу.
      const before = await tx.visitMark.findUnique({
        where: { tenantId_idempotencyKey: { tenantId, idempotencyKey: key } },
        include: { gift: true },
      })
      if (before !== null) {
        if (
          before.membershipId !== member.id ||
          before.serviceId !== input.serviceId ||
          before.optionKey !== input.optionKey
        ) {
          throw new ConflictException(
            error('IDEMPOTENCY_KEY_REUSED', 'Этот ключ уже использован для другой отметки'),
          )
        }
        return {
          guest: await this.guestAtTill(tx, actor, card, member),
          gift: before.gift?.state === 'ISSUED' ? giftView(before.gift) : null,
          replayed: true,
        }
      }

      if (!card.isActive) {
        throw new ConflictException(error('VISIT_CARD_OFF', 'Карточка посещений выключена'))
      }

      const row = await tx.visitService.findFirst({
        where: { id: input.serviceId, tenantId, isActive: true, counts: true },
      })
      const service = row === null ? null : visitService(row)
      const option = service?.options.find(({ key: own }) => own === input.optionKey)
      if (service === null || option === undefined) {
        throw new NotFoundException(error('NOT_FOUND', 'Такой услуги в карточке нет'))
      }

      const now = new Date()
      const countedVisit = !card.withPoints
      const mark = await tx.visitMark.create({
        data: {
          tenantId,
          guestId: member.guestId,
          membershipId: member.id,
          serviceId: service.id,
          optionKey: option.key,
          item: {
            serviceId: service.id,
            optionKey: option.key,
            name: service.name,
            minutes: option.minutes,
            label: option.label,
            price: option.price,
          } satisfies VisitItem,
          staffId: actor.staffId,
          idempotencyKey: key,
          countedVisit,
          createdAt: now,
        },
        select: { id: true },
      })

      // Где баллов нет, чека нет тоже: визит записывает сама отметка.
      if (countedVisit) {
        await tx.membership.update({
          where: { id: member.id },
          data: { visitsTotal: { increment: 1 }, lastVisitAt: now },
        })
        await tx.membership.updateMany({
          where: { id: member.id, firstVisitAt: null },
          data: { firstVisitAt: now },
        })
      }

      await this.settle(tx, tenantId, member, card)
      const { gift } = await tx.visitMark.findUniqueOrThrow({
        where: { id: mark.id },
        select: { gift: true },
      })

      // Гостю — той же очередью, что и о баллах (identity/points-notice.service.ts).
      await tx.guestPointsNotice.createMany({
        data: [{ tenantId, guestId: member.guestId, visitMarkId: mark.id, nextAt: now }],
      })

      return {
        guest: await this.guestAtTill(tx, actor, card, member),
        gift: gift === null ? null : giftView(gift),
        replayed: false,
      }
    })
  }

  /** Отменить отметку. Строка остаётся, повтор ничего не меняет. */
  async voidMark(actor: VisitActor, markId: string): Promise<PosVisitGuest> {
    const { tenantId } = actor

    return this.prisma.forTenant(tenantId, async (tx) => {
      const found = await tx.visitMark.findFirst({
        where: { id: markId, tenantId },
        select: { membershipId: true },
      })
      if (found === null) {
        throw new NotFoundException(error('NOT_FOUND', 'Отметка не найдена'))
      }

      const member = await this.lock(tx, tenantId, found.membershipId)
      const card = await this.cardOf(tx, tenantId)
      // Заново, уже под замком: соседний планшет мог отменить её или выдать подарок.
      const mark = await tx.visitMark.findUniqueOrThrow({
        where: { id: markId },
        include: { gift: true },
      })

      if (mark.voidedAt !== null) {
        return this.guestAtTill(tx, actor, card, member)
      }

      const now = new Date()
      if (!canVoidMark(mark, actor, now)) {
        throw new ForbiddenException(
          error('VISIT_VOID_NOT_ALLOWED', 'Отменить эту отметку может менеджер'),
        )
      }
      if (mark.gift?.state === 'REDEEMED') {
        throw new ConflictException(
          error('VISIT_GIFT_ALREADY_GIVEN', 'Подарок за эту отметку уже выдан — отменить нельзя'),
        )
      }

      if (mark.gift !== null) {
        await tx.visitMark.updateMany({
          where: { tenantId, giftId: mark.gift.id },
          data: { giftId: null },
        })
        await tx.visitGift.update({
          where: { id: mark.gift.id },
          data: { state: 'VOID', voidedAt: now },
        })
      }
      await tx.visitMark.update({
        where: { id: mark.id },
        data: { voidedAt: now, voidedBy: actor.staffId },
      })
      if (mark.countedVisit) {
        await tx.membership.updateMany({
          where: { id: member.id, visitsTotal: { gt: 0 } },
          data: { visitsTotal: { decrement: 1 } },
        })
      }
      // После подарка могли отметить ещё: вернувшихся может хватить на новый.
      await this.settle(tx, tenantId, member, card)

      await this.audit.writeIn(tx, {
        action: 'VISIT_MARK_VOIDED',
        actorType: staffActorType(actor.role),
        actorId: actor.staffId,
        tenantId,
        entityType: 'VisitMark',
        entityId: mark.id,
        oldValue: { item: VisitItem.parse(mark.item), giftId: mark.giftId },
      })

      return this.guestAtTill(tx, actor, card, member)
    })
  }

  /** Отдать подарок. Работает и при выключенной карточке: обещанное гость получает. */
  async redeem(actor: VisitActor, giftId: string, key: string): Promise<VisitGiftRedeemResult> {
    const { tenantId } = actor

    return this.prisma.forTenant(tenantId, async (tx) => {
      const found = await tx.visitGift.findFirst({
        where: { id: giftId, tenantId },
        select: { membershipId: true },
      })
      if (found === null) {
        throw new NotFoundException(error('NOT_FOUND', 'Подарок не найден'))
      }

      const member = await this.lock(tx, tenantId, found.membershipId)
      const card = await this.cardOf(tx, tenantId)
      const gift = await tx.visitGift.findUniqueOrThrow({ where: { id: giftId } })
      const replayed = gift.state === 'REDEEMED' && gift.redeemKey === key

      if (!replayed) {
        if (gift.state !== 'ISSUED') {
          throw new ConflictException(
            gift.state === 'REDEEMED'
              ? error('VISIT_GIFT_ALREADY_GIVEN', 'Этот подарок уже выдан')
              : error('VISIT_GIFT_VOID', 'Подарок отменён вместе с отметкой'),
          )
        }
        await tx.visitGift.update({
          where: { id: giftId },
          data: {
            state: 'REDEEMED',
            redeemedAt: new Date(),
            redeemedBy: actor.staffId,
            redeemKey: key,
          },
        })
        await this.audit.writeIn(tx, {
          action: 'VISIT_GIFT_GIVEN',
          actorType: staffActorType(actor.role),
          actorId: actor.staffId,
          tenantId,
          entityType: 'VisitGift',
          entityId: giftId,
          newValue: { item: VisitItem.parse(gift.item), guestId: member.guestId },
        })
      }

      return {
        guest: await this.guestAtTill(tx, actor, card, member),
        item: VisitItem.parse(gift.item),
        replayed,
      }
    })
  }

  /** Карточка для приложения гостя. Участие проверяет вызывающий — своим контуром. */
  async forGuest(tenantId: string, membershipId: string): Promise<GuestVisitCard | null> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const row = await tx.visitCard.findUnique({ where: { tenantId } })
      if (row === null) {
        return null
      }
      const card = visitSettings(row)
      const state = await this.state(tx, card, membershipId)
      return {
        ...state,
        isActive: card.isActive,
        withPoints: card.withPoints,
        tally: tallyOf(await this.openMarks(tx, membershipId)),
      }
    })
  }

  /** Карточка заведения для списка «Заведения»; null — её нет. */
  async ofVenue(tenantId: string): Promise<VenueVisits | null> {
    const row = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.visitCard.findUnique({ where: { tenantId } }),
    )
    return row === null ? null : venueVisits(visitSettings(row))
  }

  /** Она же для кошелька: плитке карты хватает чисел. Участие проверяет вызывающий. */
  async forWallet(tenantId: string, membershipId: string): Promise<WalletVisits | null> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const row = await tx.visitCard.findUnique({ where: { tenantId } })
      if (row === null) {
        return null
      }
      return {
        ...venueVisits(visitSettings(row)),
        done: await tx.visitMark.count({ where: { membershipId, voidedAt: null, giftId: null } }),
        gifts: await tx.visitGift.count({ where: { membershipId, state: 'ISSUED' } }),
      }
    })
  }

  /**
   * Слияние карт: отметки и подарки второй карты — на основную. Вместе их может хватить на
   * подарок. Вызывается внутри транзакции слияния под контуром заведения.
   */
  async moveForMerge(
    tx: Tx,
    tenantId: string,
    from: { readonly guestId: string; readonly membershipId: string },
    to: { readonly guestId: string; readonly membershipId: string },
  ): Promise<void> {
    const row = await tx.visitCard.findUnique({ where: { tenantId } })
    if (row === null) {
      return
    }
    const where = { tenantId, membershipId: from.membershipId }
    const data = { guestId: to.guestId, membershipId: to.membershipId }
    await tx.visitMark.updateMany({ where, data })
    await tx.visitGift.updateMany({ where, data })
    await this.settle(
      tx,
      tenantId,
      { id: to.membershipId, guestId: to.guestId },
      visitSettings(row),
    )
  }

  /** Состояние карточки — для кассы, гостя и сообщения. */
  async state(tx: Tx, card: VisitCardSettings, membershipId: string): Promise<VisitCardState> {
    const open = await this.openMarks(tx, membershipId)
    const gifts = await tx.visitGift.findMany({
      where: { membershipId, state: 'ISSUED' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    return {
      needed: card.needed,
      done: open.length,
      // Порог могли снизить: в подарок войдут первые `needed`, их и считаем.
      leader: leaderOf(open.slice(0, card.needed), card.countBy),
      gifts: gifts.map(giftView),
    }
  }

  /** Полные девятки — в подарки. Самые старые отметки уходят первыми. */
  private async settle(
    tx: Tx,
    tenantId: string,
    member: Member,
    card: VisitCardSettings,
  ): Promise<void> {
    if (!card.isActive) {
      return
    }
    let open = await this.openMarks(tx, member.id)

    while (open.length >= card.needed) {
      const used = open.slice(0, card.needed)
      const item = leaderOf(used, card.countBy)
      if (item === null) {
        return
      }
      const gift = await tx.visitGift.create({
        data: { tenantId, guestId: member.guestId, membershipId: member.id, item },
        select: { id: true },
      })
      await tx.visitMark.updateMany({
        where: { tenantId, id: { in: used.map(({ id }) => id) } },
        data: { giftId: gift.id },
      })
      open = open.slice(card.needed)
    }
  }

  private async openMarks(tx: Tx, membershipId: string) {
    const rows = await tx.visitMark.findMany({
      where: { membershipId, voidedAt: null, giftId: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, item: true, createdAt: true },
    })
    return rows.map((row) => ({ ...row, item: VisitItem.parse(row.item) }))
  }

  private async guestAtTill(
    tx: Tx,
    actor: VisitActor,
    card: VisitCardSettings,
    member: Member,
  ): Promise<PosVisitGuest> {
    const now = new Date()
    const marks = await tx.visitMark.findMany({
      where: { membershipId: member.id, voidedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: RECENT,
      include: { gift: { select: { state: true } } },
    })
    return {
      ...(await this.state(tx, card, member.id)),
      marks: marks.map((mark) => ({
        id: mark.id,
        item: VisitItem.parse(mark.item),
        at: mark.createdAt.toISOString(),
        canVoid: mark.gift?.state !== 'REDEEMED' && canVoidMark(mark, actor, now),
      })),
    }
  }

  private async cardOf(tx: Tx, tenantId: string): Promise<VisitCardSettings> {
    const row = await tx.visitCard.findUnique({ where: { tenantId } })
    if (row === null) {
      throw new ConflictException(error('VISIT_CARD_OFF', 'Карточки посещений здесь нет'))
    }
    return visitSettings(row)
  }

  /** Участие гостя; у склеенной карты — то, в которое она влилась. */
  private async member(tx: Tx, tenantId: string, membershipId: string): Promise<Member> {
    let id = membershipId
    for (let hop = 0; hop < 5; hop += 1) {
      const row = await tx.membership.findFirst({
        where: { id, tenantId },
        select: { id: true, guestId: true, mergedIntoId: true },
      })
      if (row === null) {
        break
      }
      if (row.mergedIntoId === null) {
        return { id: row.id, guestId: row.guestId }
      }
      id = row.mergedIntoId
    }
    throw new NotFoundException(error('NOT_FOUND', 'Гость не участвует в программе заведения'))
  }

  private async lock(tx: Tx, tenantId: string, membershipId: string): Promise<Member> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const member = await this.member(tx, tenantId, membershipId)
      await tx.membership.update({
        where: { id: member.id },
        data: { visitsTotal: { increment: 0 } },
      })
      // Пока ждали замка, карту могли влить в другую — тогда замок нужен там.
      const now = await this.member(tx, tenantId, member.id)
      if (now.id === member.id) {
        return now
      }
    }
    throw new BadRequestException(error('VISIT_CARD_BUSY', 'Карта гостя меняется — повторите'))
  }
}
