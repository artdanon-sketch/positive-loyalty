import { Injectable, Logger } from '@nestjs/common'
import { OfferSchedule } from '@positive/contracts'
import type { DirectoryVenue, ListedVenue, VenueList } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'
import { BRAND_SELECT, toVenueBrand } from '../core/venue-brand'
import { toVenuePlace } from '../core/venue-place'
import { VenueRatingService } from '../core/venue-rating.service'
import { VisitCardService } from '../core/visit-card.service'
import { loadOfferCandidates } from '../rules/offer-candidates'
import { evaluateOffers } from '../rules/rules-engine'

import { currentGuestId } from './current-guest'
import { guestNetworkPoints } from '../core/points-network'
import { GuestVenuesService } from './guest-venues.service'

/** Чек, которого хватит любому порогу: «от 800 ฿» акцию не прячет, порог скажет касса. */
const ANY_CHECK = 1_000_000_00

/** Что движку акций нужно знать о госте в этом заведении. */
interface Member {
  readonly tenantId: string
  readonly pointsBalance: number
  readonly visitsTotal: number
  readonly lastVisitAt: Date | null
  readonly isControlGroup: boolean
}

/**
 * Вкладка «Заведения»: тот же список с согласия заведения, что и раньше, плюс вывеска,
 * категория, точка, рейтинг, баллы гостя и действующая акция. docs/02, раздел 2.18.
 *
 * АКЦИЮ ВЫБИРАЕТ ДВИЖОК КАССЫ (`evaluateOffers`), а не похожее правило рядом: расписание,
 * «для кого», лимиты и порядок — те же. Поэтому «сейчас есть акция» не обещает того, чего
 * касса не даст.
 *
 * ГДЕ ГОСТЬ, СЕРВЕР НЕ СПРАШИВАЕТ: расстояние считает телефон.
 */
@Injectable()
export class GuestVenueListService {
  private readonly logger = new Logger(GuestVenueListService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly venues: GuestVenuesService,
    private readonly ratings: VenueRatingService,
    private readonly visits: VisitCardService,
  ) {}

  async list(now = new Date()): Promise<VenueList> {
    const guestId = currentGuestId()
    const { items } = await this.venues.list(2)
    const ids = items.map((venue) => venue.tenantId)
    const [brands, own] = await Promise.all([
      this.prisma.tenantBrand.findMany({
        where: { tenantId: { in: ids } },
        select: { ...BRAND_SELECT, category: true, lat: true, lng: true },
      }),
      this.prisma.forGuest(guestId, async (tx) => ({
        // Все участия, а не только показанных заведений: баланс сети складывается и из тех,
        // кого в списке нет.
        members: await tx.membership.findMany({
          where: { guestId },
          select: {
            tenantId: true,
            pointsBalance: true,
            visitsTotal: true,
            lastVisitAt: true,
            isControlGroup: true,
            tenant: { select: { pointsNetworkId: true } },
          },
        }),
        guest: await tx.guest.findUnique({ where: { id: guestId }, select: { mode: true } }),
      })),
    ])
    const brandOf = new Map(brands.map((row) => [row.tenantId, row]))
    const memberOf = new Map<string, Member>(own.members.map((row) => [row.tenantId, row]))
    // «Единая сеть»: у заведений сети — баланс всей сети (core/points-network.ts).
    const pointsHere = guestNetworkPoints(
      own.members.map((row) => ({
        tenantId: row.tenantId,
        pointsBalance: row.pointsBalance,
        pointsNetworkId: row.tenant.pointsNetworkId,
      })),
    )

    const listed: ListedVenue[] = []
    // По одному: каждый запрос — своя транзакция, а соединения с базой общие с кассой.
    for (const venue of items) {
      const brand = brandOf.get(venue.tenantId)
      const member = memberOf.get(venue.tenantId)
      listed.push({
        ...base(venue),
        ...toVenuePlace(brand),
        // Контрольной группе касса не начисляет — и ставку не обещаем.
        earnRate: member?.isControlGroup === true ? 0 : venue.earnRate,
        brand: toVenueBrand(brand),
        points: member === undefined ? null : (pointsHere.get(venue.tenantId) ?? null),
        rating: await this.orNull(this.ratings.of(venue.tenantId)),
        visits: await this.orNull(this.visits.ofVenue(venue.tenantId)),
        offer: await this.orNull(
          this.offerNow(venue.tenantId, guestId, member, own.guest?.mode ?? 'RESIDENT', now),
        ),
      })
    }

    return { items: listed }
  }

  /** Рейтинг, карточка и акция — украшения: без них заведение всё равно видно, и вступить можно. */
  private async orNull<T>(value: Promise<T>): Promise<T | null> {
    try {
      return await value
    } catch (error) {
      this.logger.error('Список заведений: рейтинг, карточка или акция не прочитались', error)
      return null
    }
  }

  private async offerNow(
    tenantId: string,
    guestId: string,
    member: Member | undefined,
    mode: 'TOURIST' | 'RESIDENT',
    now: Date,
  ): Promise<ListedVenue['offer']> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const offers = await loadOfferCandidates(tx, tenantId, guestId)
      if (offers.length === 0) {
        return null
      }

      const tenant = await tx.tenant.findFirstOrThrow({
        where: { id: tenantId },
        select: { timezone: true },
      })
      const { applied } = evaluateOffers(offers, {
        amount: ANY_CHECK,
        amountToPay: ANY_CHECK,
        at: now,
        timezone: tenant.timezone,
        guest: {
          isNew: (member?.visitsTotal ?? 0) === 0,
          mode,
          lastVisitAt: member?.lastVisitAt ?? null,
          isControlGroup: member?.isControlGroup ?? false,
        },
      })

      for (const { offerId } of applied) {
        const offer = offers.find((candidate) => candidate.id === offerId)
        const title = titles(offer?.i18n)
        if (Object.keys(title).length > 0) {
          const schedule = OfferSchedule.safeParse(offer?.schedule)

          return { title, until: schedule.data?.timeWindow?.to ?? null }
        }
      }

      return null
    })
  }
}

const base = (
  venue: DirectoryVenue,
): Pick<
  ListedVenue,
  'tenantId' | 'brandName' | 'vertical' | 'address' | 'mode' | 'welcome' | 'orderUrl'
> => ({
  tenantId: venue.tenantId,
  brandName: venue.brandName,
  vertical: venue.vertical ?? 'OTHER',
  address: venue.address,
  mode: venue.mode,
  welcome: venue.welcome,
  orderUrl: venue.orderUrl ?? null,
})

/** `{ ru: { title, … } }` → `{ ru: title }`. Акцию без названия показать нечем. */
function titles(i18n: unknown): Record<string, string> {
  const found: Record<string, string> = {}
  for (const [locale, texts] of Object.entries((i18n ?? {}) as Record<string, unknown>)) {
    const title = (texts as { title?: unknown } | null)?.title
    if (typeof title === 'string' && title.trim() !== '') {
      found[locale] = title.trim()
    }
  }

  return found
}
