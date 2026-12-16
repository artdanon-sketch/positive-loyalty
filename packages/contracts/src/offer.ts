import { z } from 'zod'

import { OfferLimits, OfferReward, OfferSchedule } from './offer-rules.js'

/**
 * Тексты акции по языкам. Хранятся в `Offer.i18n`.
 *
 * ПОЧЕМУ РАЗБОР СНИСХОДИТЕЛЬНЫЙ. Это не тело запроса, а колонка, которая уже
 * существует и у всех нынешних акций равна `{}`. Строгая схема означала бы,
 * что промокод нельзя ни погасить, ни показать гостю, пока кто-то не заполнит
 * тексты — то есть отсутствие названия ломало бы выдачу подарка.
 *
 * Поэтому «названия нет» — допустимое состояние, а не ошибка. Отвечает за это
 * `offerTitle`: он возвращает `null`, и вызывающий сам решает, что показать.
 *
 * Пхукет четырёхъязычен (docs/04): русский, английский, тайский, китайский.
 * Поэтому тексты хранятся картой «язык → строка», а не одной строкой.
 */
export const OfferI18n = z.object({
  /** Как акцию назвал владелец. Только у спецпредложения: гостю показывают `title`. */
  name: z.string().optional(),
  /** Название: `{ ru: 'Ролл в подарок', en: 'Free roll' }`. */
  title: z.record(z.string(), z.string()).optional(),
  /**
   * Как воспользоваться — по шагам. Приходит с сервера, а не собирается
   * на клиенте: иначе четыре языка разъедутся (docs/02, раздел 2.1).
   */
  howTo: z.record(z.string(), z.array(z.string())).optional(),
})

export type OfferI18n = z.infer<typeof OfferI18n>

/** Языки, на которые падаем, если нужного нет. Порядок намеренный. */
const FALLBACK_LOCALES = ['ru', 'en'] as const

/**
 * Достать текст на нужном языке.
 *
 * ЦЕПОЧКА ЗАПАСНЫХ ВАРИАНТОВ, А НЕ ПУСТАЯ СТРОКА. Гость-китаец, которому
 * не перевели название, должен увидеть его по-английски, а не пустоту:
 * пустое название превращает подарок в загадку, а перевод — дело поправимое
 * и заведомо отстающее.
 *
 * `null` — текста нет ни на одном языке. Это честный ответ, и вызывающий
 * обязан его обработать: подставить своё или не показывать поле вовсе.
 */
const pick = (map: Record<string, string> | undefined, locale: string): string | null => {
  if (map === undefined) {
    return null
  }

  const exact = map[locale]

  if (typeof exact === 'string' && exact.trim() !== '') {
    return exact
  }

  for (const fallback of FALLBACK_LOCALES) {
    const value = map[fallback]

    if (typeof value === 'string' && value.trim() !== '') {
      return value
    }
  }

  const any = Object.values(map).find((value) => value.trim() !== '')

  return any ?? null
}

/** Название акции на нужном языке. `null` — названия нет вовсе. */
export const offerTitle = (i18n: unknown, locale: string): string | null => {
  const parsed = OfferI18n.safeParse(i18n)

  return parsed.success ? pick(parsed.data.title, locale) : null
}

/** Название для владельца: своё, а если его нет — то, что видит гость. */
export const offerName = (i18n: unknown, locale: string): string | null => {
  const parsed = OfferI18n.safeParse(i18n)

  return (parsed.success ? parsed.data.name : undefined) ?? offerTitle(i18n, locale)
}

/** Шаги «как воспользоваться». Пустой список — шагов нет. */
export const offerHowTo = (i18n: unknown, locale: string): readonly string[] => {
  const parsed = OfferI18n.safeParse(i18n)

  if (!parsed.success || parsed.data.howTo === undefined) {
    return []
  }

  const map = parsed.data.howTo
  const exact = map[locale]

  if (Array.isArray(exact) && exact.length > 0) {
    return exact
  }

  for (const fallback of FALLBACK_LOCALES) {
    const value = map[fallback]

    if (Array.isArray(value) && value.length > 0) {
      return value
    }
  }

  return []
}

// ─── Список акций в бэк-офисе ────────────────────────────────────────────────

export const OfferStatus = z.enum(['DRAFT', 'SCHEDULED', 'LIVE', 'PAUSED', 'ENDED'])
export type OfferStatus = z.infer<typeof OfferStatus>

/** Фильтры чипами из docs/03, раздел 4: Все · Идут · Запланированы · Завершены. */
export const OfferListFilter = z.enum(['ALL', 'LIVE', 'SCHEDULED', 'ENDED'])
export type OfferListFilter = z.infer<typeof OfferListFilter>

export const AdminOffersQuery = z
  .object({
    filter: OfferListFilter.default('ALL'),
    locale: z.enum(['ru', 'en', 'th', 'zh']).default('ru'),
    /** 1 — добавить отчёт (`report`). Открытая вкладка прежней сборки его не знает. */
    report: z.enum(['0', '1']).optional(),
  })
  .strict()

export type AdminOffersQuery = z.infer<typeof AdminOffersQuery>

/** Отчёт по акции. Деньги — минорные единицы; чеки без суммы от кассы в деньги не входят. */
export const OfferReport = z
  .object({
    /** Ещё действуют или начнут. */
    active: z.number().int().nonnegative(),
    /** Срок вышел, никто не пришёл. */
    expired: z.number().int().nonnegative(),
    /** Погашены отменой чека, за который выданы. */
    voided: z.number().int().nonnegative(),
    /** Сколько отдали скидкой или ценой блюда. */
    given: z.number().int().nonnegative(),
    /** Сколько заплатили гости в чеках, где предложение использовано. */
    revenue: z.number().int().nonnegative(),
    /** «Купил в одном — скидка в другом»: кто перешёл. null — действует там же, где купили. */
    crossed: z
      .object({
        /** Гостей пришло по предложению. */
        guests: z.number().int().nonnegative(),
        /** Из них стали гостями этого заведения впервые. */
        newcomers: z.number().int().nonnegative(),
        /** Сколько всего заплатили здесь, начиная с этого прихода. */
        spent: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
  })
  .strict()

export type OfferReport = z.infer<typeof OfferReport>

const OfferRules = z
  .object({ limits: OfferLimits, reward: OfferReward, schedule: OfferSchedule })
  .strict()

/**
 * Акция глазами владельца: что идёт и работает ли.
 *
 * Партнёрская приходит с `partner`: её условия меняются только через
 * партнёрство (docs/10, раздел 5.3), и экран ведёт туда, а не в редактор.
 *
 * Статус — тот, что видит владелец: запущенная акция, чьё начало впереди,
 * приходит запланированной, чей конец позади, — завершённой.
 */
export const AdminOfferCard = z
  .object({
    id: z.uuid(),
    status: OfferStatus,
    title: z.string().nullable(),
    /** Условие словами — те же шаги, что видят гость и кассир. */
    howTo: z.array(z.string()),
    partner: z.object({ partnershipId: z.uuid(), name: z.string().nullable() }).strict().nullable(),
    issued: z.number().int().nonnegative(),
    redeemed: z.number().int().nonnegative(),
    /** Гости, пришедшие снова после погашения: другой чек и позже, чем через час. */
    returned: z.number().int().nonnegative(),
    /**
     * Что можно сделать с акцией сейчас. Считает сервер: он знает роль,
     * партнёрство и то, умеет ли касса эту акцию считать. У менеджера и у
     * партнёрской акции всё false.
     */
    actions: z.object({ publish: z.boolean(), pause: z.boolean(), end: z.boolean() }).strict(),
    createdAt: z.iso.datetime(),
    /** Что принесла акция. Только по запросу `?report=1`. */
    report: OfferReport.optional(),
    /** Правила — «сделать похожее». Только по `?report=1` и только у спецпредложения. */
    rules: OfferRules.optional(),
    /** Покупают и действует в разных своих заведениях. Только по `?report=1`. */
    flow: z.object({ buyIn: z.string(), validIn: z.string() }).strict().optional(),
  })
  .strict()

export type AdminOfferCard = z.infer<typeof AdminOfferCard>

export const AdminOfferList = z.object({ items: z.array(AdminOfferCard) }).strict()
export type AdminOfferList = z.infer<typeof AdminOfferList>
