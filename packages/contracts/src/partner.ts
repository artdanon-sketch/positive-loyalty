import { z } from 'zod'

import { GUEST_PHONE_E164 } from './guest.js'
import { PosGrantCode } from './pos-grant.js'

/**
 * Партнёры-блогеры: POSitive ↔ Loyalty. docs/02, раздел 3.11 · контракт v1 от 15.12.2026
 * с ответами на замечания от 16.12.2026.
 *
 * Блогер — гость лояльности с отметкой «партнёр», личным источником (ссылка, QR)
 * и промокодом POSitive (ANNA10). Гости, которых он привёл, платят деньгами — блогер
 * получает свою ставку. Деньги — целые минорные единицы (сатанги).
 *
 * ПРОЦЕНТ С ОДНОЙ ДЕСЯТОЙ (12.5) в проводе; у себя храним целым в сотых процента
 * (базисных пунктах, 12.5 % = 1250) — без float в расчётах.
 */

const Money = z.number().int().min(0).max(1_000_000_000)

const Phone = z.string().regex(GUEST_PHONE_E164, 'Телефон в формате E.164, например +66812345678')

/** Промокод блогера — те же правила, что у промокода POSitive: 3–24 знака, верхний регистр. */
export const PartnerPromoCode = PosGrantCode

/** 0–100, целое или с одной десятой: 10, 12.5. */
export const PartnerPct = z
  .number()
  .min(0)
  .max(100)
  .refine((value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-9, {
    message: 'Процент — не больше одного знака после запятой',
  })

/** Процент провода → базисные пункты: 12.5 → 1250. Без хвостов float: 0.1 * 100 = 10.000000000000002. */
export const pctToBp = (pct: number): number => Math.round(pct * 10) * 10

/** Базисные пункты → процент провода: 1250 → 12.5. */
export const bpToPct = (bp: number): number => Math.round(bp / 10) / 10

export const PARTNER_DEFAULTS = {
  pct: 10,
  firstOrderFixed: 0,
  months: 3,
  cap: null,
  payout: 'money',
  holdDays: 7,
} as const

export const PartnerReward = z
  .object({
    pct: PartnerPct.default(PARTNER_DEFAULTS.pct),
    /** Фикс за первый заказ приведённого гостя, минорные. */
    firstOrderFixed: Money.default(PARTNER_DEFAULTS.firstOrderFixed),
    /** Сколько месяцев гость приносит блогеру; null — бессрочно. */
    months: z.number().int().min(1).max(120).nullable().default(PARTNER_DEFAULTS.months),
    /** Потолок начисления за одного приведённого гостя, минорные; null — без потолка. */
    cap: Money.nullable().default(PARTNER_DEFAULTS.cap),
    payout: z.enum(['money', 'points']).default(PARTNER_DEFAULTS.payout),
  })
  .strict()

export type PartnerReward = z.infer<typeof PartnerReward>

/** 1. PUT /v1/pos/partners/:promoCode — завести или обновить блогера. */
export const PutPartnerInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    /** Телефон блогера — запасная привязка; основная — одноразовая ссылка claimUrl. */
    phone: Phone.nullable().optional(),
    reward: PartnerReward.default({
      pct: PARTNER_DEFAULTS.pct,
      firstOrderFixed: PARTNER_DEFAULTS.firstOrderFixed,
      months: PARTNER_DEFAULTS.months,
      cap: PARTNER_DEFAULTS.cap,
      payout: PARTNER_DEFAULTS.payout,
    }),
    holdDays: z.number().int().min(0).max(90).default(PARTNER_DEFAULTS.holdDays),
    isActive: z.boolean().default(true),
  })
  .strict()

export type PutPartnerInput = z.infer<typeof PutPartnerInput>

export const PutPartnerResult = z
  .object({
    partnerId: z.uuid(),
    channelCode: z.string(),
    joinUrl: z.string(),
    /** Ссылка в мини-приложение Telegram; null — бот заведения не настроен. */
    tgUrl: z.string().nullable(),
    /**
     * Одноразовое приглашение блогеру — только когда выпущено этим запросом.
     * Повтор PUT его не повторяет: POSitive хранит прежнее.
     */
    claimUrl: z.string().optional(),
  })
  .strict()

export type PutPartnerResult = z.infer<typeof PutPartnerResult>

/** 2. POST /v1/pos/partners/sales — продажа по коду блогера после оплаты. */
export const PartnerSaleInput = z
  .object({
    promoCode: PartnerPromoCode,
    /** UUID чека POSitive — без хвоста `:n`. */
    receiptId: z.string().trim().min(1).max(64),
    phone: Phone.nullable().optional(),
    /** Оплачено деньгами: без баллов, подарочного баланса и чаевых. */
    paidMoney: Money,
    paidAt: z.iso.datetime({ offset: true }),
    membershipId: z.uuid().nullable().optional(),
  })
  .strict()

export type PartnerSaleInput = z.infer<typeof PartnerSaleInput>

export const PARTNER_SALE_STATUSES = [
  'credited',
  'self',
  'other_partner',
  'expired',
  'inactive',
  'unknown_code',
] as const

export const PartnerSaleResult = z
  .object({
    status: z.enum(PARTNER_SALE_STATUSES),
    /** Начислено блогеру за этот чек, минорные. */
    accrued: z.number().int(),
  })
  .strict()

export type PartnerSaleResult = z.infer<typeof PartnerSaleResult>

/** 3. POST /v1/pos/partners/sales/:receiptId/refund — возвращено НАКОПЛЕННО. */
export const PartnerRefundInput = z.object({ refundedMoney: Money }).strict()

export type PartnerRefundInput = z.infer<typeof PartnerRefundInput>

export const PartnerRefundResult = z
  .object({
    /** Сколько начисления за чек осталось после возврата. */
    accrued: z.number().int(),
    /** Сколько снято этим запросом. */
    reversed: z.number().int(),
  })
  .strict()

export type PartnerRefundResult = z.infer<typeof PartnerRefundResult>

/** Итоги блогера — одни и те же цифры в POSik, бэк-офисе и карте гостя. */
export const PartnerTotals = z
  .object({
    /** Приведённые гости (с участием или по телефону); анонимные продажи не считаются. */
    guests: z.number().int(),
    /** Чеки с начислением. */
    orders: z.number().int(),
    /** Выручка этих чеков деньгами за вычетом возвратов. */
    revenue: z.number().int(),
    /** Начислено всего за вычетом возвратов. */
    accrued: z.number().int(),
    /** Выплачено. */
    paid: z.number().int(),
    /** К выплате сейчас — выдержка прошла. Может быть меньше нуля: возврат после выплаты. */
    due: z.number().int(),
    /** На выдержке — станет «к выплате» позже. */
    holding: z.number().int(),
  })
  .strict()

export type PartnerTotals = z.infer<typeof PartnerTotals>

/** 4. GET /v1/pos/partners/:promoCode — сводка для POSik. */
export const PosPartnerSummary = PartnerTotals.extend({
  joinUrl: z.string(),
  tgUrl: z.string().nullable(),
}).strict()

export type PosPartnerSummary = z.infer<typeof PosPartnerSummary>

/** Отчёт «Партнёры» в бэк-офисе. */
export const AdminPartner = z
  .object({
    id: z.uuid(),
    name: z.string(),
    promoCode: z.string(),
    isActive: z.boolean(),
    /** Блогер открыл приглашение или найден по телефону — участие есть. */
    linked: z.boolean(),
    pct: z.number(),
    firstOrderFixed: z.number().int(),
    months: z.number().int().nullable(),
    cap: z.number().int().nullable(),
    payout: z.enum(['money', 'points']),
    holdDays: z.number().int(),
    totals: PartnerTotals,
  })
  .strict()

export type AdminPartner = z.infer<typeof AdminPartner>

export const AdminPartnerList = z.object({ items: z.array(AdminPartner) }).strict()

export type AdminPartnerList = z.infer<typeof AdminPartnerList>

export const PartnerPayoutInput = z
  .object({
    amount: z.number().int().min(1).max(1_000_000_000),
    comment: z.string().trim().min(1).max(200),
  })
  .strict()

export type PartnerPayoutInput = z.infer<typeof PartnerPayoutInput>

export const PartnerPayoutResult = z
  .object({ entryId: z.uuid(), due: z.number().int(), replayed: z.boolean() })
  .strict()

export type PartnerPayoutResult = z.infer<typeof PartnerPayoutResult>

/** Вкладка «Я партнёр» в карте гостя. */
export const GuestPartner = z
  .object({
    tenantId: z.uuid(),
    name: z.string(),
    promoCode: z.string(),
    isActive: z.boolean(),
    joinUrl: z.string(),
    pct: z.number(),
    firstOrderFixed: z.number().int(),
    months: z.number().int().nullable(),
    payout: z.enum(['money', 'points']),
    holdDays: z.number().int(),
    totals: PartnerTotals,
  })
  .strict()

export type GuestPartner = z.infer<typeof GuestPartner>

/** Токен одноразового приглашения: 24 знака без похожих 0/O, 1/I/L. */
export const PARTNER_CLAIM_TOKEN = /^[A-HJKMNP-Z2-9]{24}$/

export const PartnerClaimInput = z
  .object({ token: z.string().trim().toUpperCase().regex(PARTNER_CLAIM_TOKEN) })
  .strict()

export type PartnerClaimInput = z.infer<typeof PartnerClaimInput>

export const PartnerClaimResult = z
  .object({ tenantId: z.uuid(), brandName: z.string(), promoCode: z.string() })
  .strict()

export type PartnerClaimResult = z.infer<typeof PartnerClaimResult>
