import { createHash } from 'node:crypto'

import { Injectable, Logger } from '@nestjs/common'
import type {
  PartnerRefundResult,
  PartnerSaleInput,
  PartnerSaleResult,
  PartnerTotals,
} from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'

import { LedgerService } from './ledger.service'
import { PrismaService } from './prisma.service'

/**
 * Деньги партнёров-блогеров. docs/02, разделы 3.11 и 5.6.13 · контракт POSitive ↔ Loyalty v1.
 *
 * ─── ОДИН ЧЕК — ОДНО НАЧИСЛЕНИЕ ───────────────────────────────────────────
 * Чек приходит двумя дорогами: POSitive шлёт `partners/sales` (промокод блогера
 * применён), а касса проводит его же через `transactions/commit` (гость источника
 * блогера). Ключ чека — UUID POSitive ДО ПЕРВОГО «:»: в commit бывает хвост
 * `:n` (повтор после отмены) или `:gN[:n]` (раздельный счёт). Строка PartnerSale
 * одна на ключ, решение по ней принимается под блокировкой строки.
 *
 * Если первой пришла продажа — commit её не трогает. Если первым пришёл commit,
 * продажа его заменяет: у неё сумма всего чека деньгами, а при раздельном счёте
 * commit знает только долю одного гостя (ответ POSitive 16.12, пункт 2).
 *
 * ─── КТО ПРИВЁЛ ПЕРВЫМ — НАВСЕГДА ─────────────────────────────────────────
 * Одно правило для блогеров и «Приведи друга» (ответ 16.12, пункт 3). Гость
 * блогера — строка PartnerGuest (по участию или по телефону). Её ещё нет, а
 * участие пришло по ссылке блогера — значит, его. Пришло по приглашению друга —
 * гость уже чужой. Ни того ни другого — гость становится гостем блогера, чей
 * промокод ввёл первым (решение владельца: «засчитывается и гость, который только
 * ввёл код»).
 *
 * ─── ДЕНЬГИ ТОЛЬКО ДОПИСЫВАЮТСЯ ───────────────────────────────────────────
 * PartnerEntry append-only: начисление, отмена соразмерно возврату, выплата.
 * «К выплате» — сумма строк, чья выдержка прошла; «на выдержке» — остальные.
 * Отмена после выплаты уводит «к выплате» в минус: заведение не платит за
 * покупку, которой не было (как у награды за друзей деньгами).
 */

export const SALE_STATUS = {
  CREDITED: 'credited',
  SELF: 'self',
  OTHER: 'other_partner',
  EXPIRED: 'expired',
  INACTIVE: 'inactive',
  UNKNOWN: 'unknown_code',
} as const

type SaleStatus = (typeof SALE_STATUS)[keyof typeof SALE_STATUS]

/**
 * По чеку ещё не решено: строка новая или промокода в заведении пока нет. «Код
 * неизвестен» — не ответ навсегда: POSitive заводит блогера отдельным запросом, и
 * продажа может его обогнать. Тот же чек, присланный снова, решается заново.
 */
const isOpen = (sale: { status: string }): boolean =>
  sale.status === 'pending' || sale.status === SALE_STATUS.UNKNOWN

type Tx = Prisma.TransactionClient

const DAY_MS = 24 * 60 * 60 * 1000

/** Ключ чека: UUID POSitive до первого «:» — `abc:2` и `abc:g1:2` — тот же чек `abc`. */
export const receiptKeyOf = (receiptId: string): string => receiptId.split(':')[0] ?? receiptId

/**
 * Телефон — только хешем с солью заведения: номер нужен, чтобы узнать блогера и
 * его гостей, а не чтобы его читать. Соль заведения — один и тот же номер в двух
 * заведениях даёт разные строки.
 */
export const partnerPhoneHash = (tenantId: string, phoneE164: string): string =>
  createHash('sha256').update(`partner-phone:${tenantId}:${phoneE164}`).digest('hex')

/** «Через N месяцев» календарно: 15.01 + 1 = 15.02, 31.01 + 1 = 28.02 (не 03.03). */
export const addMonths = (from: Date, months: number): Date => {
  const out = new Date(from.getTime())
  const day = out.getUTCDate()
  out.setUTCDate(1)
  out.setUTCMonth(out.getUTCMonth() + months)
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate()
  out.setUTCDate(Math.min(day, last))
  return out
}

/** Процент с денег целыми сатангами, вниз: блогер не получает больше обещанного. */
export const pctOf = (money: number, pctBp: number): number => Math.floor((money * pctBp) / 10_000)

/** Сколько начисления снять, когда вернули `refunded` из `paid`: соразмерно и вниз. */
export const reversedTarget = (earned: number, paid: number, refunded: number): number =>
  paid <= 0 ? earned : Math.floor((earned * Math.min(refunded, paid)) / paid)

interface PartnerRow {
  id: string
  tenantId: string
  phoneHash: string | null
  membershipId: string | null
  channelId: string
  pctBp: number
  firstOrderFixed: number
  months: number | null
  cap: number | null
  holdDays: number
  isActive: boolean
}

const PARTNER_SELECT = {
  id: true,
  tenantId: true,
  phoneHash: true,
  membershipId: true,
  channelId: true,
  pctBp: true,
  firstOrderFixed: true,
  months: true,
  cap: true,
  holdDays: true,
  isActive: true,
} as const

interface GuestRef {
  id: string
  partnerId: string
  membershipId: string | null
  firstAt: Date
}

interface Decision {
  status: SaleStatus
  partner: PartnerRow | null
  guest: GuestRef | null
}

interface SaleRow {
  id: string
  source: 'SALE' | 'COMMIT'
  status: string
  partnerId: string | null
  partnerGuestId: string | null
  paidMoney: number
  refundedMoney: number
  paidAt: Date
  epoch: number
  lastReceiptId: string | null
}

type SaleRef = Pick<SaleRow, 'id' | 'source' | 'epoch'>

/** Ключи денег чека — по строке, дороге и попытке: повтор после отмены — новая попытка. */
const earnKey = (sale: SaleRef): string =>
  `partner:earn:${sale.id}:${sale.source}:${String(sale.epoch)}`
const refundPrefix = (sale: SaleRef): string =>
  `partner:refund:${sale.id}:${sale.source}:${String(sale.epoch)}:`

export interface CommitFacts {
  readonly membershipId: string
  readonly receiptId: string
  /** Уплачено деньгами по этому commit, минорные. */
  readonly paidMoney: number
}

export type PartnerPayoutOutcome =
  | { kind: 'done'; entryId: string; due: number; replayed: boolean }
  | { kind: 'insufficient'; due: number }
  | { kind: 'key-reused' }
  | { kind: 'not-found' }
  | { kind: 'no-membership' }

@Injectable()
export class PartnerService {
  private readonly logger = new Logger(PartnerService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) {}

  /**
   * 2. Продажа по промокоду блогера после оплаты. Повтор возвращает первый ответ,
   * кроме `unknown_code`: появился блогер — тот же чек начислится, один раз.
   */
  async recordSale(tenantId: string, input: PartnerSaleInput): Promise<PartnerSaleResult> {
    const receiptKey = receiptKeyOf(input.receiptId)
    const paidAt = new Date(input.paidAt)

    return this.prisma.forTenant(tenantId, async (tx) => {
      const sale = await this.lockSale(tx, tenantId, receiptKey, 'SALE', input.paidMoney, paidAt)

      if (!isOpen(sale) && sale.source === 'SALE') {
        return { status: sale.status as SaleStatus, accrued: await this.netOf(tx, sale) }
      }

      const partner = await tx.partner.findFirst({
        where: { tenantId, promoCode: input.promoCode },
        select: PARTNER_SELECT,
      })

      if (!isOpen(sale)) {
        // Первым пришёл commit. Промокода пока нет — его начисление не трогаем:
        // заменим, когда чек пришлют снова и блогер найдётся.
        if (partner === null) {
          return { status: SALE_STATUS.UNKNOWN, accrued: 0 }
        }

        await this.dropCommit(tx, tenantId, sale)
      }

      const decision =
        partner === null
          ? { status: SALE_STATUS.UNKNOWN, partner: null, guest: null }
          : await this.decideBySale(tx, partner, input, paidAt)

      const refundedMoney = Math.min(sale.refundedMoney, input.paidMoney)
      const accrued = await this.settle(tx, tenantId, { ...sale, source: 'SALE' }, decision, {
        paidMoney: input.paidMoney,
        refundedMoney,
        paidAt,
        receiptId: null,
      })

      return { status: decision.status, accrued }
    })
  }

  /**
   * Чек гостя через `transactions/commit`: гость источника блогера купил и без
   * промокода. Ничего не делает, если гость не блогерский или по чеку уже решено.
   */
  async fromCommit(tenantId: string, facts: CommitFacts): Promise<void> {
    if (facts.paidMoney <= 0) {
      return
    }

    const receiptKey = receiptKeyOf(facts.receiptId)

    await this.prisma.forTenant(tenantId, async (tx) => {
      const decision = await this.decideByMembership(tx, tenantId, facts.membershipId, new Date())

      if (decision === null) {
        return
      }

      const now = new Date()
      const sale = await this.lockSale(tx, tenantId, receiptKey, 'COMMIT', facts.paidMoney, now)

      // Чек отменили целиком и провели снова (`<uuid>:1`) — новая попытка. Повтор
      // того же commit (тот же полный номер) попытку не открывает.
      const reopen =
        !isOpen(sale) &&
        sale.source === 'COMMIT' &&
        sale.refundedMoney >= sale.paidMoney &&
        sale.lastReceiptId !== facts.receiptId

      if (!isOpen(sale) && !reopen) {
        return
      }

      await this.settle(
        tx,
        tenantId,
        { ...sale, source: 'COMMIT', epoch: reopen ? sale.epoch + 1 : sale.epoch },
        decision,
        { paidMoney: facts.paidMoney, refundedMoney: 0, paidAt: now, receiptId: facts.receiptId },
      )
    })
  }

  /**
   * 3. Возврат — НАКОПЛЕННО: 500 из 1 250, потом 1 250 — снято соразмерно, без
   * двойного снятия. null — по этому чеку продаж не было.
   */
  async refund(
    tenantId: string,
    receiptId: string,
    refundedMoney: number,
  ): Promise<PartnerRefundResult | null> {
    const receiptKey = receiptKeyOf(receiptId)

    return this.prisma.forTenant(tenantId, async (tx) => {
      const sale = await this.lockExisting(tx, tenantId, receiptKey)

      if (sale === null) {
        return null
      }

      const refunded = Math.min(Math.max(sale.refundedMoney, refundedMoney), sale.paidMoney)

      if (refunded !== sale.refundedMoney) {
        await tx.partnerSale.update({ where: { id: sale.id }, data: { refundedMoney: refunded } })
      }

      const reversed = await this.applyRefund(tx, tenantId, { ...sale, refundedMoney: refunded })

      return { accrued: await this.netOf(tx, sale), reversed }
    })
  }

  /**
   * Касса отменила или вернула чек у себя (`transactions/:id/void|refund`).
   * Трогает только начисления, пришедшие из commit: продажу по промокоду
   * отменяет POSitive своим возвратом (маршрут 3), иначе снимали бы дважды.
   */
  async refundFromCommit(
    tenantId: string,
    receiptId: string,
    refundedMoney: number,
  ): Promise<void> {
    const receiptKey = receiptKeyOf(receiptId)

    await this.prisma.forTenant(tenantId, async (tx) => {
      const sale = await this.lockExisting(tx, tenantId, receiptKey)

      if (sale === null || sale.source !== 'COMMIT') {
        return
      }

      const refunded = Math.min(Math.max(sale.refundedMoney, refundedMoney), sale.paidMoney)

      if (refunded !== sale.refundedMoney) {
        await tx.partnerSale.update({ where: { id: sale.id }, data: { refundedMoney: refunded } })
      }

      await this.applyRefund(tx, tenantId, { ...sale, refundedMoney: refunded })
    })
  }

  /** Итоги блогера — одни и те же цифры в POSik, бэк-офисе и карте гостя. */
  async totals(
    tenantId: string,
    partnerIds: readonly string[],
  ): Promise<Map<string, PartnerTotals>> {
    const out = new Map<string, PartnerTotals>()

    if (partnerIds.length === 0) {
      return out
    }

    const now = new Date()
    const ids = [...partnerIds]

    const [guests, sales, earned, paid, due, joined] = await this.prisma.forTenant(
      tenantId,
      async (tx) =>
        Promise.all([
          tx.partnerGuest.groupBy({
            by: ['partnerId'],
            where: { tenantId, partnerId: { in: ids } },
            _count: { _all: true },
          }),
          // Строками, а не groupBy: чек, возвращённый целиком, — уже не заказ, а сравнить
          // две колонки groupBy не умеет.
          tx.partnerSale.findMany({
            where: { tenantId, partnerId: { in: ids }, status: SALE_STATUS.CREDITED },
            select: { partnerId: true, paidMoney: true, refundedMoney: true },
          }),
          tx.partnerEntry.groupBy({
            by: ['partnerId'],
            where: { tenantId, partnerId: { in: ids }, type: { in: ['EARN', 'REVERSAL'] } },
            _sum: { amount: true },
          }),
          tx.partnerEntry.groupBy({
            by: ['partnerId'],
            where: { tenantId, partnerId: { in: ids }, type: 'PAYOUT' },
            _sum: { amount: true },
          }),
          tx.partnerEntry.groupBy({
            by: ['partnerId'],
            where: { tenantId, partnerId: { in: ids }, availableAt: { lte: now } },
            _sum: { amount: true },
          }),
          // Вступили по ссылке блогера, но ещё не покупали — тоже его гости.
          tx.partner.findMany({
            where: { tenantId, id: { in: ids } },
            select: {
              id: true,
              channel: {
                select: {
                  _count: {
                    select: {
                      memberships: { where: { partnerGuest: { is: null }, partner: { is: null } } },
                    },
                  },
                },
              },
            },
          }),
        ]),
    )

    const pick = <T extends { partnerId: string | null }>(rows: T[], id: string): T | undefined =>
      rows.find((row) => row.partnerId === id)

    for (const id of ids) {
      const accrued = pick(earned, id)?._sum.amount ?? 0
      const paidOut = -(pick(paid, id)?._sum.amount ?? 0)
      const dueNow = pick(due, id)?._sum.amount ?? 0
      const sold = sales.filter((sale) => sale.partnerId === id)

      out.set(id, {
        guests:
          (pick(guests, id)?._count._all ?? 0) +
          (joined.find((row) => row.id === id)?.channel._count.memberships ?? 0),
        orders: sold.filter((sale) => sale.refundedMoney < sale.paidMoney).length,
        revenue: sold.reduce((sum, sale) => sum + sale.paidMoney - sale.refundedMoney, 0),
        accrued,
        paid: paidOut,
        due: dueNow,
        // Всё, что не выплачено и не созрело: начислено − выплачено − к выплате.
        holding: accrued - paidOut - dueNow,
      })
    }

    return out
  }

  /**
   * «Выплачено» — под блокировкой блогера: два нажатия не выплатят одну сумму
   * дважды. Блогеру баллами — те же деньги ложатся баллами на его карту.
   */
  async payout(
    tenantId: string,
    partnerId: string,
    input: { amount: number; comment: string; actorId: string | null; idempotencyKey: string },
  ): Promise<PartnerPayoutOutcome> {
    const key = `partner:payout:${tenantId}:${input.idempotencyKey}`

    const outcome = await this.prisma.forTenant(tenantId, async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Partner" WHERE "id" = ${partnerId} AND "tenantId" = ${tenantId} FOR UPDATE`

      if (locked.length === 0) {
        return { kind: 'not-found' as const }
      }

      const partner = await tx.partner.findFirstOrThrow({
        where: { id: partnerId, tenantId },
        select: { payout: true, membershipId: true },
      })

      const dueOf = async (): Promise<number> => {
        const sum = await tx.partnerEntry.aggregate({
          where: { tenantId, partnerId, availableAt: { lte: new Date() } },
          _sum: { amount: true },
        })
        return sum._sum.amount ?? 0
      }

      const existing = await tx.partnerEntry.findUnique({ where: { idempotencyKey: key } })

      if (existing !== null) {
        if (
          existing.type !== 'PAYOUT' ||
          existing.partnerId !== partnerId ||
          existing.amount !== -input.amount
        ) {
          return { kind: 'key-reused' as const }
        }
        return {
          kind: 'done' as const,
          entryId: existing.id,
          due: await dueOf(),
          replayed: true,
          points: partner.payout === 'POINTS' ? partner.membershipId : null,
        }
      }

      if (partner.payout === 'POINTS' && partner.membershipId === null) {
        return { kind: 'no-membership' as const }
      }

      const before = await dueOf()

      if (input.amount > before) {
        return { kind: 'insufficient' as const, due: before }
      }

      const now = new Date()
      const entry = await tx.partnerEntry.create({
        data: {
          tenantId,
          partnerId,
          type: 'PAYOUT',
          amount: -input.amount,
          idempotencyKey: key,
          availableAt: now,
          actorId: input.actorId,
          comment: input.comment,
        },
      })

      return {
        kind: 'done' as const,
        entryId: entry.id,
        due: before - input.amount,
        replayed: false,
        points: partner.payout === 'POINTS' ? partner.membershipId : null,
      }
    })

    if (outcome.kind !== 'done') {
      return outcome
    }

    // Баллами: ключ от выплаты — повтор нажатия после сбоя доначислит, а не задвоит.
    if (outcome.points !== null) {
      await this.ledger.grant(
        {
          membershipId: outcome.points,
          amount: input.amount,
          idempotencyKey: `${key}:points`,
          source: 'STAFF_MANUAL',
          actorType: 'OWNER',
          ...(input.actorId === null ? {} : { actorId: input.actorId }),
        },
        { tenantId },
      )
    }

    return {
      kind: 'done',
      entryId: outcome.entryId,
      due: outcome.due,
      replayed: outcome.replayed,
    }
  }

  // ─── решение по чеку ──────────────────────────────────────────────────────

  private async decideBySale(
    tx: Tx,
    partner: PartnerRow,
    input: PartnerSaleInput,
    paidAt: Date,
  ): Promise<Decision> {
    const tenantId = partner.tenantId
    const phoneHash =
      input.phone === null || input.phone === undefined
        ? null
        : partnerPhoneHash(tenantId, input.phone)

    const membership = await this.findMembership(tx, tenantId, input.membershipId, input.phone)
    const memberPhoneHash =
      membership?.guest.phoneE164 === null || membership === null
        ? null
        : partnerPhoneHash(tenantId, membership.guest.phoneE164)

    // Свой заказ блогеру не засчитывается: ни своим участием, ни своим телефоном.
    if (
      (membership !== null && membership.id === partner.membershipId) ||
      (partner.phoneHash !== null &&
        (phoneHash === partner.phoneHash || memberPhoneHash === partner.phoneHash))
    ) {
      return { status: SALE_STATUS.SELF, partner, guest: null }
    }

    const hashes = [phoneHash, memberPhoneHash].filter((hash): hash is string => hash !== null)
    let guest = await this.existingGuest(tx, tenantId, membership?.id ?? null, hashes)

    if (guest === null && membership !== null) {
      const viaChannel = await this.guestViaChannel(tx, tenantId, membership)

      if (viaChannel === 'referral') {
        return { status: SALE_STATUS.OTHER, partner, guest: null }
      }

      guest = viaChannel
    }

    if (guest !== null) {
      if (guest.partnerId !== partner.id) {
        return { status: SALE_STATUS.OTHER, partner, guest: null }
      }

      if (membership !== null && guest.membershipId === null) {
        // Гость по телефону вступил — дальше узнаём его и по участию.
        await tx.partnerGuest.updateMany({
          where: { id: guest.id, membershipId: null },
          data: { membershipId: membership.id },
        })
      }

      return this.withinTerm(partner, guest, paidAt)
    }

    // Новый гость — только к действующему блогеру.
    if (!partner.isActive) {
      return { status: SALE_STATUS.INACTIVE, partner, guest: null }
    }

    if (membership === null && phoneHash === null) {
      // Анонимная продажа по коду: в счёт блогера, но в число гостей не входит.
      return { status: SALE_STATUS.CREDITED, partner, guest: null }
    }

    const created = await this.attach(tx, tenantId, partner.id, {
      membershipId: membership?.id ?? null,
      phoneHash: phoneHash ?? memberPhoneHash,
      firstAt: paidAt,
    })

    if (created.partnerId !== partner.id) {
      // Параллельный чек успел привязать гостя к другому блогеру.
      return { status: SALE_STATUS.OTHER, partner, guest: null }
    }

    return this.withinTerm(partner, created, paidAt)
  }

  /** null — гость не блогерский (или сам блогер): commit ничего не начисляет. */
  private async decideByMembership(
    tx: Tx,
    tenantId: string,
    membershipId: string,
    paidAt: Date,
  ): Promise<Decision | null> {
    const membership = await tx.membership.findFirst({
      where: { id: membershipId, tenantId },
      select: {
        id: true,
        channelId: true,
        referredById: true,
        createdAt: true,
        guest: { select: { phoneE164: true } },
      },
    })

    if (membership === null) {
      return null
    }

    const hashes =
      membership.guest.phoneE164 === null
        ? []
        : [partnerPhoneHash(tenantId, membership.guest.phoneE164)]
    let guest = await this.existingGuest(tx, tenantId, membership.id, hashes)

    if (guest === null) {
      const viaChannel = await this.guestViaChannel(tx, tenantId, membership)
      guest = viaChannel === 'referral' ? null : viaChannel
    }

    if (guest === null) {
      return null
    }

    const partner = await tx.partner.findFirst({
      where: { id: guest.partnerId, tenantId },
      select: PARTNER_SELECT,
    })

    if (partner === null || partner.membershipId === membership.id) {
      return null
    }

    return this.withinTerm(partner, guest, paidAt)
  }

  private withinTerm(partner: PartnerRow, guest: GuestRef, paidAt: Date): Decision {
    if (partner.months !== null && paidAt > addMonths(guest.firstAt, partner.months)) {
      return { status: SALE_STATUS.EXPIRED, partner, guest }
    }

    return { status: SALE_STATUS.CREDITED, partner, guest }
  }

  private async findMembership(
    tx: Tx,
    tenantId: string,
    membershipId: string | null | undefined,
    phone: string | null | undefined,
  ) {
    const select = {
      id: true,
      channelId: true,
      referredById: true,
      createdAt: true,
      guest: { select: { phoneE164: true } },
    } as const

    if (membershipId !== null && membershipId !== undefined) {
      const byId = await tx.membership.findFirst({ where: { id: membershipId, tenantId }, select })

      if (byId !== null) {
        return byId
      }
    }

    if (phone === null || phone === undefined) {
      return null
    }

    return tx.membership.findFirst({ where: { tenantId, guest: { phoneE164: phone } }, select })
  }

  private async existingGuest(
    tx: Tx,
    tenantId: string,
    membershipId: string | null,
    phoneHashes: readonly string[],
  ): Promise<GuestRef | null> {
    const select = { id: true, partnerId: true, membershipId: true, firstAt: true } as const

    if (membershipId !== null) {
      const byMembership = await tx.partnerGuest.findFirst({
        where: { tenantId, membershipId },
        select,
      })

      if (byMembership !== null) {
        return byMembership
      }
    }

    if (phoneHashes.length === 0) {
      return null
    }

    return tx.partnerGuest.findFirst({
      where: { tenantId, phoneHash: { in: [...phoneHashes] } },
      orderBy: { firstAt: 'asc' },
      select,
    })
  }

  /**
   * Участие пришло по ссылке блогера — гость его, с момента вступления.
   * По приглашению друга — гость уже привёл друг (`'referral'`).
   */
  private async guestViaChannel(
    tx: Tx,
    tenantId: string,
    membership: {
      id: string
      channelId: string | null
      referredById: string | null
      createdAt: Date
    },
  ): Promise<GuestRef | 'referral' | null> {
    if (membership.referredById !== null) {
      return 'referral'
    }

    if (membership.channelId === null) {
      return null
    }

    const owner = await tx.partner.findFirst({
      where: { tenantId, channelId: membership.channelId },
      select: { id: true, membershipId: true },
    })

    if (owner === null || owner.membershipId === membership.id) {
      return null
    }

    return this.attach(tx, tenantId, owner.id, {
      membershipId: membership.id,
      phoneHash: null,
      firstAt: membership.createdAt,
    })
  }

  /** Вставить или прочитать: параллельный чек мог привязать того же гостя раньше. */
  private async attach(
    tx: Tx,
    tenantId: string,
    partnerId: string,
    who: { membershipId: string | null; phoneHash: string | null; firstAt: Date },
  ): Promise<GuestRef> {
    const select = { id: true, partnerId: true, membershipId: true, firstAt: true } as const

    // Телефон уже у другого гостя блогера — второй строки по нему не будет.
    const phoneTaken =
      who.phoneHash === null
        ? null
        : await tx.partnerGuest.findFirst({
            where: { tenantId, phoneHash: who.phoneHash },
            select,
          })

    if (phoneTaken !== null) {
      return phoneTaken
    }

    await tx.partnerGuest.createMany({
      data: [
        {
          tenantId,
          partnerId,
          membershipId: who.membershipId,
          phoneHash: who.phoneHash,
          firstAt: who.firstAt,
        },
      ],
      skipDuplicates: true,
    })

    const row = await tx.partnerGuest.findFirst({
      where: {
        tenantId,
        OR: [
          ...(who.membershipId === null ? [] : [{ membershipId: who.membershipId }]),
          ...(who.phoneHash === null ? [] : [{ phoneHash: who.phoneHash }]),
        ],
      },
      orderBy: { createdAt: 'asc' },
      select,
    })

    if (row === null) {
      throw new Error('Гость блогера не записался и не нашёлся — это ошибка логики')
    }

    return row
  }

  // ─── строка чека и деньги ─────────────────────────────────────────────────

  /**
   * Строка чека — вставить, если нет, и взять под блокировку. `pending` — чек
   * новый, решение принимает этот вызов.
   */
  private async lockSale(
    tx: Tx,
    tenantId: string,
    receiptKey: string,
    source: 'SALE' | 'COMMIT',
    paidMoney: number,
    paidAt: Date,
  ): Promise<SaleRow> {
    await tx.partnerSale.createMany({
      data: [{ tenantId, receiptKey, source, status: 'pending', paidMoney, paidAt }],
      skipDuplicates: true,
    })

    const sale = await this.lockExisting(tx, tenantId, receiptKey)

    if (sale === null) {
      throw new Error('Строка чека блогера не записалась — это ошибка логики')
    }

    return sale
  }

  private async lockExisting(
    tx: Tx,
    tenantId: string,
    receiptKey: string,
  ): Promise<SaleRow | null> {
    const rows = await tx.$queryRaw<SaleRow[]>`
      SELECT "id", "source"::text AS "source", "status", "partnerId", "partnerGuestId",
             "paidMoney", "refundedMoney", "paidAt", "epoch", "lastReceiptId"
        FROM "PartnerSale"
       WHERE "tenantId" = ${tenantId} AND "receiptKey" = ${receiptKey}
         FOR UPDATE`

    return rows[0] ?? null
  }

  /** Записать решение и начисление. Возвращает, сколько начислено за чек сейчас. */
  private async settle(
    tx: Tx,
    tenantId: string,
    sale: SaleRow,
    decision: Decision,
    money: { paidMoney: number; refundedMoney: number; paidAt: Date; receiptId: string | null },
  ): Promise<number> {
    const { partner, guest, status } = decision
    const saleId = sale.id

    await tx.partnerSale.update({
      where: { id: saleId },
      data: {
        source: sale.source,
        epoch: sale.epoch,
        ...(money.receiptId === null ? {} : { lastReceiptId: money.receiptId }),
        status,
        partnerId: partner?.id ?? null,
        partnerGuestId: status === SALE_STATUS.CREDITED ? (guest?.id ?? null) : null,
        paidMoney: money.paidMoney,
        refundedMoney: money.refundedMoney,
        paidAt: money.paidAt,
      },
    })

    if (status !== SALE_STATUS.CREDITED || partner === null) {
      return 0
    }

    let amount = pctOf(money.paidMoney, partner.pctBp)

    if (guest !== null) {
      const before = await tx.partnerSale.findMany({
        where: {
          tenantId,
          partnerGuestId: guest.id,
          status: SALE_STATUS.CREDITED,
          id: { not: saleId },
        },
        select: { id: true },
      })

      // Фикс — за первый заказ гостя, один раз.
      if (before.length === 0) {
        amount += partner.firstOrderFixed
      }

      if (partner.cap !== null) {
        const sum = await tx.partnerEntry.aggregate({
          where: {
            tenantId,
            partnerId: partner.id,
            saleId: { in: before.map((row) => row.id) },
            type: { in: ['EARN', 'REVERSAL'] },
          },
          _sum: { amount: true },
        })
        amount = Math.min(amount, Math.max(0, partner.cap - (sum._sum.amount ?? 0)))
      }
    }

    if (amount <= 0) {
      return 0
    }

    await tx.partnerEntry.createMany({
      data: [
        {
          tenantId,
          partnerId: partner.id,
          type: 'EARN',
          amount,
          idempotencyKey: earnKey(sale),
          saleId,
          availableAt: new Date(money.paidAt.getTime() + partner.holdDays * DAY_MS),
        },
      ],
      skipDuplicates: true,
    })

    if (money.refundedMoney > 0) {
      await this.applyRefund(tx, tenantId, {
        ...sale,
        paidMoney: money.paidMoney,
        refundedMoney: money.refundedMoney,
      })
    }

    return this.netOf(tx, sale)
  }

  /** Снять начисление соразмерно накопленному возврату. Возвращает, сколько снято сейчас. */
  private async applyRefund(tx: Tx, tenantId: string, sale: SaleRow): Promise<number> {
    const earn = await tx.partnerEntry.findUnique({
      where: { idempotencyKey: earnKey(sale) },
      select: { partnerId: true, amount: true, availableAt: true },
    })

    if (earn === null || sale.refundedMoney <= 0) {
      return 0
    }

    const prefix = refundPrefix(sale)
    const done = await tx.partnerEntry.aggregate({
      where: { tenantId, idempotencyKey: { startsWith: prefix } },
      _sum: { amount: true },
    })
    const already = -(done._sum.amount ?? 0)
    const delta = reversedTarget(earn.amount, sale.paidMoney, sale.refundedMoney) - already

    if (delta <= 0) {
      return 0
    }

    const now = new Date()

    await tx.partnerEntry.createMany({
      data: [
        {
          tenantId,
          partnerId: earn.partnerId,
          type: 'REVERSAL',
          amount: -delta,
          idempotencyKey: `${prefix}${String(sale.refundedMoney)}`,
          saleId: sale.id,
          // Ещё на выдержке — уменьшает выдержку; уже к выплате — уменьшает «к выплате».
          availableAt: earn.availableAt > now ? earn.availableAt : now,
        },
      ],
      skipDuplicates: true,
    })

    return delta
  }

  /** Начисление commit снимается целиком — дальше решает продажа. */
  private async dropCommit(tx: Tx, tenantId: string, sale: SaleRow): Promise<void> {
    const net = await this.netOf(tx, sale)
    const earn = await tx.partnerEntry.findUnique({
      where: { idempotencyKey: earnKey({ ...sale, source: 'COMMIT' }) },
      select: { partnerId: true, availableAt: true },
    })

    if (earn === null || net <= 0) {
      return
    }

    const now = new Date()

    await tx.partnerEntry.createMany({
      data: [
        {
          tenantId,
          partnerId: earn.partnerId,
          type: 'REVERSAL',
          amount: -net,
          idempotencyKey: `partner:replace:${sale.id}:${String(sale.epoch)}`,
          saleId: sale.id,
          availableAt: earn.availableAt > now ? earn.availableAt : now,
        },
      ],
      skipDuplicates: true,
    })

    this.logger.log(`Чек ${sale.id}: начисление из кассы заменено продажей по промокоду`)
  }

  /** Сколько начислено за чек сейчас: начисление источника минус его возвраты. */
  private async netOf(tx: Tx, sale: SaleRef): Promise<number> {
    const sum = await tx.partnerEntry.aggregate({
      where: {
        OR: [
          { idempotencyKey: earnKey(sale) },
          { idempotencyKey: { startsWith: refundPrefix(sale) } },
        ],
      },
      _sum: { amount: true },
    })
    return sum._sum.amount ?? 0
  }
}
