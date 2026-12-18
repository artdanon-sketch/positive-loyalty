import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { engineOfferTexts, specialReward } from '@positive/contracts'
import type {
  CreateOfferInput,
  OfferStatus,
  OfferVenues,
  PartnershipReward,
  PartnershipTrigger,
} from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService } from '../core/audit.service'
import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'
import type { OfferAction } from './offer-lifecycle'

/**
 * Спецпредложения в нескольких своих заведениях. docs/02, раздел 5.3.1.
 *
 * ТАМ ЖЕ, ГДЕ КУПИЛ — в каждом выбранном заведении своя обычная акция.
 *
 * «КУПИЛ В KEFIR — СКИДКА В THAINUKI» — партнёрство (железное правило 6), а не своя механика:
 * условие между заведениями рождает акцию у того, кто даёт скидку, выдаёт её слушатель
 * партнёрских триггеров, гасит касса. Отличие от чужих заведений одно: у своих обе стороны —
 * один владелец, и согласовывать условие не с кем, поэтому оно сразу действует.
 *
 * ЧЬИ ЗАВЕДЕНИЯ — РЕШАЕТ БАЗА. Номера приходят из запроса, поэтому каждый сверяется со списком
 * этого владельца — той же функцией, что у переключателя заведений. Чужое — 404.
 */

type Tx = Prisma.TransactionClient

export interface OwnVenue {
  readonly tenantId: string
  readonly brandName: string
}

const notFound = (): NotFoundException =>
  new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Заведение не найдено' } })

const TERM_STATUS = { LIVE: 'ACTIVE', DRAFT: 'DRAFT', PAUSED: 'PAUSED', ENDED: 'ENDED' } as const

@Injectable()
export class SpecialOffersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Заведения этого владельца, включая открытое. Не владелец сети — только открытое. */
  async ownVenues(): Promise<OwnVenue[]> {
    const { tenantId, actorId, role, posOwnerId } = TenantContext.getOrThrow()
    const network =
      role !== 'OWNER' || posOwnerId == null || actorId === null
        ? []
        : await this.prisma.$queryRaw<OwnVenue[]>`
            SELECT "tenantId", "brandName"
            FROM owner_network_venues(${tenantId}::text, ${actorId}::text, ${posOwnerId}::text)
          `

    if (network.some((venue) => venue.tenantId === tenantId)) {
      return network
    }

    const own = await this.prisma.forTenant(tenantId, (tx) =>
      tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { brandName: true } }),
    )
    return [{ tenantId, brandName: own.brandName }]
  }

  /** Для экрана настройки: где покупают, где действует и какие блюда есть в витринах. */
  async venues(): Promise<OfferVenues> {
    const { tenantId: current } = TenantContext.getOrThrow()
    const items: OfferVenues['items'] = []

    for (const { tenantId, brandName } of await this.ownVenues()) {
      const dishes = await this.prisma.forTenant(tenantId, (tx) =>
        tx.catalogItem.findMany({
          where: { tenantId, isActive: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
          select: { id: true, name: true },
        }),
      )
      items.push({ tenantId, brandName, current: tenantId === current, dishes })
    }

    return { items }
  }

  /** Завести предложение. Возвращает акцию открытого заведения, а если её там нет — первую. */
  async create(input: CreateOfferInput, status: OfferStatus): Promise<{ id: string }> {
    const { tenantId: current } = TenantContext.getOrThrow()
    const buyIn = [...new Set(input.buyIn ?? [current])]
    const venues = new Set([...buyIn, ...(input.validIn === undefined ? [] : [input.validIn])])

    // Одно своё заведение проверять не с чем — оно из токена.
    if (venues.size > 1 || !venues.has(current)) {
      const own = new Set((await this.ownVenues()).map((venue) => venue.tenantId))
      if (![...venues].every((id) => own.has(id))) {
        throw notFound()
      }
    }

    // Блюдо — до первой записи: ошибка посередине оставила бы акцию в половине заведений.
    const reward = await this.withDish(input, buyIn)
    const offer: CreateOfferInput = { ...input, reward }
    let first: string | null = null

    // Открытое заведение — первым: его акция уходит в ответ.
    for (const buyer of buyIn.sort((a, b) => Number(b === current) - Number(a === current))) {
      const giver = input.validIn ?? buyer
      const id =
        giver === buyer
          ? await this.prisma.forTenant(buyer, (tx) => this.createOffer(tx, buyer, offer, status))
          : await this.createCross(buyer, giver, offer, status)
      first ??= id
      await this.writeAudit(giver, id, offer, status, buyer)
    }

    return { id: first ?? '' }
  }

  private async createOffer(
    tx: Tx,
    tenantId: string,
    input: CreateOfferInput,
    status: OfferStatus,
    cross = false,
  ): Promise<string> {
    const { id } = await tx.offer.create({
      data: {
        tenantId,
        // NETWORK_VOUCHER движок кассы не считает: выдаёт слушатель условия партнёрства.
        type: cross ? 'NETWORK_VOUCHER' : input.type,
        status,
        priority: input.priority,
        stackable: input.stackable,
        visibility: cross ? 'PARTNER' : 'VENUE_ONLY',
        audience: input.audience,
        schedule: input.schedule,
        limits: input.limits,
        reward: input.reward,
        i18n: engineOfferTexts(input),
      },
      select: { id: true },
    })
    return id
  }

  /** Покупают в `buyer`, скидку даёт `giver`: акция у него, между ними — действующее условие. */
  private async createCross(
    buyer: string,
    giver: string,
    input: CreateOfferInput,
    status: OfferStatus,
  ): Promise<string> {
    const partnershipId = await this.partnershipOf(buyer, giver)
    const trigger: PartnershipTrigger = {
      type: 'ON_PURCHASE',
      minAmount: input.limits.minCheck ?? 0,
    }

    return this.prisma.forTenant(giver, async (tx) => {
      const offerId = await this.createOffer(tx, giver, input, status, true)
      await tx.partnershipTerm.create({
        data: {
          partnershipId,
          triggerTenantId: buyer,
          rewardTenantId: giver,
          offerId,
          trigger,
          // В условии — суть подарка для экрана партнёрства; полные правила — в акции.
          reward: termReward(input.reward),
          validityDays: input.reward.kind === 'GIFT_CODE' ? input.reward.validityDays : 1,
          limits: {
            totalGrants: input.limits.totalQty ?? null,
            perGuest: input.limits.perGuestQty ?? 1,
            dailyCap: null,
          },
          status: status === 'LIVE' ? 'ACTIVE' : 'DRAFT',
          proposedBy: giver,
          acceptedBy: buyer,
          acceptedAt: new Date(),
        },
      })
      return offerId
    })
  }

  /** Партнёрство двух своих заведений: действующее берём, прерванное возвращаем, нет — заводим. */
  private async partnershipOf(a: string, b: string): Promise<string> {
    return this.prisma.forTenant(a, async (tx) => {
      // Замок на пару: два «Запустить» подряд завели бы два встречных партнёрства.
      const pair = [a, b].sort().join(':')
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`partnership:${pair}`}))`

      const found = await tx.partnership.findFirst({
        where: {
          OR: [
            { initiatorTenantId: a, partnerTenantId: b },
            { initiatorTenantId: b, partnerTenantId: a },
          ],
        },
        orderBy: [{ proposedAt: 'desc' }, { id: 'asc' }],
        select: { id: true, status: true },
      })

      if (found === null) {
        const created = await tx.partnership.create({
          data: {
            initiatorTenantId: a,
            partnerTenantId: b,
            status: 'ACTIVE',
            acceptedAt: new Date(),
          },
          select: { id: true },
        })
        return created.id
      }

      if (found.status !== 'ACTIVE') {
        await tx.partnership.update({
          where: { id: found.id },
          data: {
            status: 'ACTIVE',
            acceptedAt: new Date(),
            endedBy: null,
            endReason: null,
            declinedAt: null,
          },
        })
      }
      return found.id
    })
  }

  /** Подарок-блюдо — из витрины того, кто дарит; название берём оттуда, а не из запроса. */
  private async withDish(
    { reward, validIn }: CreateOfferInput,
    buyIn: readonly string[],
  ): Promise<CreateOfferInput['reward']> {
    if (reward.kind !== 'GIFT_CODE' || reward.gift.kind !== 'FREE_ITEM') {
      return reward
    }
    const giver = validIn ?? (buyIn.length === 1 ? buyIn[0] : undefined)

    if (giver === undefined) {
      throw new BadRequestException({
        error: {
          code: 'DISH_IS_PER_VENUE',
          message: 'Блюдо у каждого заведения своё — выберите, в каком оно действует',
        },
      })
    }
    const { catalogItemId } = reward.gift

    if (catalogItemId === undefined) {
      return reward
    }
    const item = await this.prisma.forTenant(giver, (tx) =>
      tx.catalogItem.findFirst({
        where: { id: catalogItemId, tenantId: giver, isActive: true },
        select: { name: true },
      }),
    )

    if (item === null) {
      throw new BadRequestException({
        error: {
          code: 'DISH_NOT_FOUND',
          message: 'Блюдо не найдено в витрине или выключено — выберите другое',
        },
      })
    }
    return { ...reward, gift: { kind: 'FREE_ITEM', itemName: item.name, catalogItemId } }
  }

  /**
   * Где лежит акция условия, в котором открытое заведение — сторона, и обе стороны — свои.
   * null — не такое предложение: обычная акция или чужой партнёр.
   */
  async crossGiver(offerId: string): Promise<string | null> {
    const { tenantId } = TenantContext.getOrThrow()
    const term = await this.prisma.forTenant(tenantId, (tx) =>
      tx.partnershipTerm.findUnique({
        where: { offerId },
        select: { triggerTenantId: true, rewardTenantId: true },
      }),
    )

    if (term === null) {
      return null
    }
    const own = new Set((await this.ownVenues()).map((venue) => venue.tenantId))
    return own.has(term.triggerTenantId) && own.has(term.rewardTenantId)
      ? term.rewardTenantId
      : null
  }

  /** Условие — вслед за акцией: пауза акции без паузы условия продолжила бы раздавать коды. */
  async followStatus(
    tx: Tx,
    offerId: string,
    giver: string,
    action: OfferAction,
    to: OfferStatus,
  ): Promise<void> {
    const status = TERM_STATUS[to as keyof typeof TERM_STATUS]
    const { count } = await tx.partnershipTerm.updateMany({
      where: { offerId, status: { not: 'ENDED' } },
      data: {
        status,
        pausedBy: status === 'PAUSED' ? giver : null,
        // С этого момента и выдаём: чеки, пробитые до запуска, предложения не приносят.
        ...(action === 'publish' ? { acceptedAt: new Date() } : {}),
      },
    })

    if (count === 0) {
      throw new ConflictException({
        error: {
          code: 'INVALID_TRANSITION',
          message: 'Условие между заведениями уже завершено — соберите новое предложение',
        },
      })
    }
  }

  private async writeAudit(
    tenantId: string,
    offerId: string,
    input: CreateOfferInput,
    status: OfferStatus,
    buyIn: string,
  ): Promise<void> {
    const { actorId, requestId } = TenantContext.getOrThrow()
    await this.audit.write({
      action: 'OFFER_CREATED',
      actorType: 'OWNER',
      actorId,
      tenantId,
      entityType: 'Offer',
      entityId: offerId,
      newValue: {
        type: input.type,
        title: input.title,
        status,
        audience: input.audience,
        schedule: input.schedule,
        limits: input.limits,
        reward: input.reward,
        buyIn,
      },
      requestId,
    })
  }
}

/** Суть подарка в форме условия партнёрства. */
const termReward = (reward: CreateOfferInput['reward']): PartnershipReward => {
  const special = specialReward(reward)

  if (special === null) {
    throw new Error('Условие между заведениями бывает только у спецпредложения')
  }
  const minCheck = special.use.minCheck ?? 0
  const { gift } = special

  switch (gift.kind) {
    case 'FIXED_OFF':
      return { kind: 'FIXED_OFF', amount: gift.amount, minCheck }
    case 'PERCENT_OFF':
      return { kind: 'PERCENT_OFF', percent: gift.percent, maxDiscount: gift.maxDiscount }
    case 'FREE_ITEM':
      return { kind: 'FREE_ITEM', itemName: gift.itemName, minCheck }
  }
}
