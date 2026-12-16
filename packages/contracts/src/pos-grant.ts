import { z } from 'zod'

/**
 * Промокод POSitive в кошельке гостя: зеркало промокода по коду.
 *
 * Источник правды — POSitive: там промокод создан, там он гасится на кассе и на
 * сайте, там считается лимит. Сюда он приходит, чтобы гость увидел его у себя
 * в кошельке тем же кодом, что ему прислали сообщением.
 *
 * `PUT /v1/pos/grants/:code` кладёт или обновляет (срок, название, гость),
 * `POST /v1/pos/grants/:code/void` снимает.
 */

/**
 * Код промокода в пути. Правила промокода POSitive: латиница, цифры, `_` и `-`,
 * 3–24 знака, первый — буква или цифра. К верхнему регистру приводим здесь:
 * гость набирает как угодно.
 */
export const PosGrantCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{2,23}$/, 'Код — латиница, цифры, _ и -, 3–24 знака')
  .transform((value) => value.toUpperCase())

export const PutPosGrantInput = z
  .object({
    /** Телефон гостя-участника этого заведения. Не участник — 404, гостя не заводим. */
    phone: z.string().regex(/^\+[1-9]\d{7,14}$/, 'Телефон в формате E.164, например +66812345678'),
    /** Что гость получает — строка, которую он увидит в кошельке. */
    title: z.string().trim().min(1).max(120),
    /** Условия одной-двумя строками: «от ฿500», «Кефир и ThaiNuki». */
    howTo: z.array(z.string().trim().min(1).max(200)).max(4).optional(),
    /** Последний момент действия кода. */
    expiresAt: z.iso.datetime({ offset: true }),
  })
  .strict()

export type PutPosGrantInput = z.infer<typeof PutPosGrantInput>

export const PutPosGrantResult = z
  .object({
    grantId: z.uuid(),
    code: z.string(),
    expiresAt: z.iso.datetime(),
    /** true — строка появилась этим запросом; false — обновлена или уже была. */
    created: z.boolean(),
  })
  .strict()

export type PutPosGrantResult = z.infer<typeof PutPosGrantResult>

export const VoidPosGrantResult = z
  .object({
    code: z.string(),
    /** Аннулировано сейчас; false — код уже не был активен (погашен, истёк или снят раньше). */
    voided: z.boolean(),
    state: z.enum(['ISSUED', 'REDEEMED', 'EXPIRED', 'VOID']),
  })
  .strict()

export type VoidPosGrantResult = z.infer<typeof VoidPosGrantResult>

/**
 * Что подарок кошелька даёт на кассе POSitive — одна форма на все источники:
 * акция конструктора (`GIFT_CODE.gift`), сертификат (`CERTIFICATE.value`),
 * подарок из карточки и партнёрское предложение (награда лежит в акции как есть).
 *
 * `minCheck` — чек от, минорные единицы; 0 — без порога. Баллы и штампы
 * партнёрства (`FIXED_POINTS`, `GIFT_STAMPS`) касса не гасит — для них `null`.
 */
export const TillGift = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('FREE_ITEM'),
      itemName: z.string(),
      minCheck: z.number().int().nonnegative(),
      /** Позиция витрины: касса кладёт связанное с ней блюдо строкой ฿0. Нет — выбирает кассир. */
      rewardId: z.uuid().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('FIXED_OFF'),
      amount: z.number().int().positive(),
      minCheck: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('PERCENT_OFF'),
      percent: z.number().positive().max(100),
      maxDiscount: z.number().int().positive().nullable(),
      minCheck: z.number().int().nonnegative(),
    })
    .strict(),
])

export type TillGift = z.infer<typeof TillGift>

const minCheckOf = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0

/** Награда акции → что отдать на кассе. Неизвестная или битая форма — `null`, а не падение кошелька. */
export const tillGiftOf = (reward: unknown): TillGift | null => {
  if (typeof reward !== 'object' || reward === null) {
    return null
  }

  const r = reward as Record<string, unknown>
  const inner =
    r['kind'] === 'GIFT_CODE' ? r['gift'] : r['kind'] === 'CERTIFICATE' ? r['value'] : reward

  if (typeof inner !== 'object' || inner === null) {
    return null
  }

  const { catalogItemId, ...gift } = inner as Record<string, unknown>
  const use =
    r['kind'] === 'GIFT_CODE' ? (r['use'] as Record<string, unknown> | undefined) : undefined
  const parsed = TillGift.safeParse({
    ...gift,
    minCheck: minCheckOf(use?.['minCheck'] ?? gift['minCheck']),
    ...(typeof catalogItemId === 'string' ? { rewardId: catalogItemId } : {}),
  })
  return parsed.success ? parsed.data : null
}

/**
 * Живой подарок кошелька гостя для кассы POSitive (`GET /v1/pos/grants`).
 * Зеркал промокодов POSitive (`posgrant:` в nonce) здесь нет: касса гасит их как свои.
 */
export const PosGuestGrant = z
  .object({
    grantId: z.uuid(),
    code: z.string(),
    title: z.string().nullable(),
    /** Что даёт; `null` — касса это не гасит (баллы, штампы, битая акция). */
    gift: TillGift.nullable(),
    expiresAt: z.iso.datetime(),
    /** Можно погасить сейчас: срок начался, день и часы подходят. Иначе погашение откажет. */
    availableNow: z.boolean(),
    /** Начнёт действовать позже («завтра»). null — уже действует. */
    startsAt: z.iso.datetime().nullable(),
    /** Спецпредложение: касса показывает его первым и отдельной карточкой. */
    special: z.boolean(),
  })
  .strict()

export type PosGuestGrant = z.infer<typeof PosGuestGrant>

/** Либо подарки гостя (`membershipId`), либо один код, который назвал гость (`code`). */
export const PosGuestGrantsQuery = z.union([
  z.object({ membershipId: z.uuid() }).strict(),
  z.object({ code: z.string().trim().min(3).max(32) }).strict(),
])

export type PosGuestGrantsQuery = z.infer<typeof PosGuestGrantsQuery>

export const PosGuestGrants = z.object({ items: z.array(PosGuestGrant) }).strict()

export type PosGuestGrants = z.infer<typeof PosGuestGrants>

/**
 * Вернуть погашенный кассой подарок: чек не записался, отменён или возвращён.
 * Возвращается только погашенный ЭТИМ чеком — чужое погашение не трогаем.
 */
export const UnredeemGrantInput = z.object({ receiptId: z.string().trim().min(1).max(64) }).strict()

export type UnredeemGrantInput = z.infer<typeof UnredeemGrantInput>

export const UnredeemGrantResult = z
  .object({
    code: z.string(),
    /** Вернули сейчас. false — уже был в кошельке (повтор) или погашения этим чеком не было. */
    restored: z.boolean(),
    state: z.enum(['ISSUED', 'REDEEMED', 'EXPIRED', 'VOID']),
  })
  .strict()

export type UnredeemGrantResult = z.infer<typeof UnredeemGrantResult>
