import { Injectable } from '@nestjs/common'
import { orderUrlFrom, ProgramConfig } from '@positive/contracts'
import type {
  ClaimPromoCodeResult,
  ClaimPromoInviteInput,
  ClaimPromoInviteResult,
  GuestPromoCode,
  GuestPromoCodes,
} from '@positive/contracts'

import { LIVE_POS_LINK } from '../core/pos-link'
import { PrismaService } from '../core/prisma.service'
import { promoGuestOf } from '../core/promo-guest'
import { isUniqueViolation } from '../core/random-code'
import {
  claimPositiveInvite,
  claimPositivePromo,
  listPositivePromos,
} from '../integrations/positive-promos'
import type { PositiveLink, PositivePromo } from '../integrations/positive-promos'

import { currentGuestId } from './current-guest'

/** Отказы, которые уступают место ответу другого аккаунта. */
const VAGUE = new Set<string>(['unavailable', 'not_found', 'too_many'])

interface LinkedVenue extends PositiveLink {
  tenantId: string
  name: string
  orderUrl: string | null
}

/** Код для гостя: вместо связок точек — его заведения, где заказать с этим кодом. */
const forGuest = (
  { siteVenues, ...item }: PositivePromo,
  venues: LinkedVenue[],
): GuestPromoCode => ({
  ...item,
  order: venues.flatMap(({ posMerchantId, tenantId, name, orderUrl }) =>
    orderUrl !== null && siteVenues.includes(posMerchantId)
      ? [{ venueId: tenantId, name, url: orderUrl }]
      : [],
  ),
})

/**
 * «Мои промокоды»: коды живут в POSitive, здесь — вопрос к ней от имени гостя. docs/02, раздел 2.19.
 *
 * Заведения гостя бывают из разных аккаунтов POSitive (Kefir с ThaiNuki — один, Изба —
 * другой), поэтому спрашиваем по очереди, а точку, о которой уже ответили (`covers`),
 * пропускаем: второй вопрос о том же коде считался бы вторым промахом перебора.
 */
@Injectable()
export class GuestPromoCodesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<GuestPromoCodes> {
    const guestId = currentGuestId()
    const venues = await this.venues(guestId)
    if (venues.length === 0) return { state: 'off', items: [] }

    const items = new Map<string, GuestPromoCode>()
    const covered = new Set<string>()
    let answered = false
    for (const venue of venues) {
      if (covered.has(venue.posMerchantId)) continue
      const guest = await promoGuestOf(this.prisma, guestId, venue.tenantId)
      const reply = await listPositivePromos(venue, guest)
      if (reply === null) continue
      answered = true
      for (const merchant of reply.covers) covered.add(merchant)
      for (const item of reply.items) items.set(item.id, forGuest(item, venues))
    }
    return { state: answered ? 'ready' : 'down', items: [...items.values()] }
  }

  async claim(code: string): Promise<ClaimPromoCodeResult> {
    const guestId = currentGuestId()
    const covered = new Set<string>()
    let refusal: ClaimPromoCodeResult = { ok: false, problem: 'unavailable' }

    const venues = await this.venues(guestId)
    for (const venue of venues) {
      if (covered.has(venue.posMerchantId)) continue
      const guest = await promoGuestOf(this.prisma, guestId, venue.tenantId)
      const reply = await claimPositivePromo(venue, guest, code)
      if (reply === null) continue
      if (reply.ok) return { ok: true, already: reply.already, item: forGuest(reply.item, venues) }
      for (const merchant of reply.covers) covered.add(merchant)
      // «Истёк» одного аккаунта точнее, чем «нет такого» или «много попыток» другого.
      if (refusal.ok || VAGUE.has(refusal.problem)) {
        refusal = { ok: false, problem: reply.problem }
      }
    }
    return refusal
  }

  /**
   * Приглашение владельца: первый вошедший по ссылке получает код и становится гостем
   * заведения — без участия «Мои промокоды» не спросили бы кассу об этом коде.
   *
   * СНАЧАЛА КОД, ПОТОМ УЧАСТИЕ: чужой или сгоревший ключ в гости не записывает. Оборвалось
   * между ними — повтор тем же ключом ответит «уже ваш» и допишет участие.
   */
  async claimInvite({ tenantId, key }: ClaimPromoInviteInput): Promise<ClaimPromoInviteResult> {
    const guestId = currentGuestId()
    const link = await this.linkOf(tenantId)
    if (link === null) return { ok: false, problem: 'unavailable' }

    const [guest, card] = await Promise.all([
      promoGuestOf(this.prisma, guestId, tenantId),
      this.prisma.forGuest(guestId, (tx) =>
        tx.guest.findFirst({ where: { id: guestId }, select: { displayName: true } }),
      ),
    ])
    const reply = await claimPositiveInvite(link, guest, key, card?.displayName ?? null)
    if (reply === null) return { ok: false, problem: 'unavailable' }
    if (!reply.ok) return reply

    await this.join(tenantId, guestId)
    return {
      ok: true,
      already: reply.already,
      senderName: reply.senderName,
      item: forGuest(reply.item, await this.venues(guestId)),
    }
  }

  private async join(tenantId: string, guestId: string): Promise<void> {
    try {
      await this.prisma.forTenant(tenantId, async (tx) => {
        const known = await tx.membership.findFirst({
          where: { tenantId, guestId },
          select: { id: true },
        })
        if (known === null) {
          await tx.membership.create({ data: { tenantId, guestId, source: 'ORGANIC' } })
        }
      })
    } catch (error) {
      // Вторая вкладка успела первой: участие есть, больше ничего и не нужно.
      if (!isUniqueViolation(error)) throw error
    }
  }

  private linkOf(tenantId: string): Promise<PositiveLink | null> {
    return this.prisma.forTenant(tenantId, (tx) =>
      tx.posLink.findFirst({
        where: { tenantId, ...LIVE_POS_LINK },
        select: { posMerchantId: true, webhookSecret: true },
      }),
    )
  }

  /** Заведения гостя на кассе POSitive. Связка — под политикой заведения, читаем в его контуре. */
  private async venues(guestId: string): Promise<LinkedVenue[]> {
    const memberships = await this.prisma.forGuest(guestId, async (tx) =>
      tx.membership.findMany({
        where: { guestId },
        orderBy: { createdAt: 'asc' },
        select: { tenantId: true, tenant: { select: { brandName: true, settings: true } } },
      }),
    )
    const linked: LinkedVenue[] = []
    for (const { tenantId, tenant } of memberships) {
      const link = await this.linkOf(tenantId)
      if (link === null) continue
      const program = ProgramConfig.safeParse(tenant.settings)
      linked.push({
        tenantId,
        name: tenant.brandName,
        orderUrl: orderUrlFrom(program.success ? program.data.ordering : null),
        ...link,
      })
    }
    return linked
  }
}
