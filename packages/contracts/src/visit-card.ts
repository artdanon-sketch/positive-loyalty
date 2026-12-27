import { z } from 'zod'

import { specialLang } from './special-offer.js'
import type { SpecialLang } from './special-offer.js'
import { BrandColor } from './tenant-brand.js'

/**
 * Карточка посещений: N услуг — следующая в подарок. docs/02, раздел 3.13.
 *
 * Владелец 27.12.2026: «подарок будет считаться так 9 массажей 10 в подарок / дарится тот
 * массаж каких массажей было больше». Механика общая: сколько нужно, что считается и считать
 * ли длительность, решает заведение.
 */

/** Слово на трёх языках гостя. Обязателен английский: он подменяет пропущенные. */
export const VisitText = z
  .object({
    ru: z.string().trim().max(120).default(''),
    en: z.string().trim().min(1).max(120),
    th: z.string().trim().max(120).default(''),
  })
  .strict()

export type VisitText = z.infer<typeof VisitText>

/** Язык экрана или гостя → слово. Китайскому гостю — английское. */
export const visitText = (text: VisitText, locale: string): string => {
  const own = text[specialLang(locale)]
  return own === '' ? text.en : own
}

/** Вариант услуги: длительность («60 мин») либо своя подпись («для мужчин»). */
export const VisitOption = z
  .object({
    /** Постоянный внутри услуги: по нему складываются отметки. */
    key: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]{1,24}$/, 'Ключ варианта — латиница, цифры и дефис'),
    minutes: z.number().int().positive().max(1440).nullable(),
    label: VisitText.nullable(),
    /** Цена в минорных единицах. */
    price: z.number().int().nonnegative().max(2_147_483_647),
  })
  .strict()

export type VisitOption = z.infer<typeof VisitOption>

const Options = z
  .array(VisitOption)
  .min(1)
  .max(10)
  .refine(
    (options) => new Set(options.map((option) => option.key)).size === options.length,
    'Варианты услуги не должны повторяться',
  )

export const VisitServiceInput = z
  .object({
    /** Раздел прейскуранта: «Масляный массаж». */
    section: VisitText,
    name: VisitText,
    options: Options,
    /** Идёт ли в карточку. */
    counts: z.boolean(),
    isActive: z.boolean(),
    sortOrder: z.number().int().min(0).max(9999),
  })
  .strict()

export type VisitServiceInput = z.infer<typeof VisitServiceInput>

export const VisitService = VisitServiceInput.extend({ id: z.uuid() }).strict()
export type VisitService = z.infer<typeof VisitService>

/** Что считать одинаковым: пару «вид + длительность» или только вид. */
export const VisitCountBy = z.enum(['OPTION', 'SERVICE'])
export type VisitCountBy = z.infer<typeof VisitCountBy>

export const VisitCardSettings = z
  .object({
    isActive: z.boolean(),
    /** Сколько отметок до подарка. */
    needed: z.number().int().min(2).max(50),
    countBy: VisitCountBy,
    /** false — баллов в заведении нет: касса не спрашивает сумму чека, гость не видит баланса. */
    withPoints: z.boolean(),
  })
  .strict()

export type VisitCardSettings = z.infer<typeof VisitCardSettings>

/** Что о карточке знают списки заведений: есть ли баллы и какое по счёту — в подарок. */
export const VenueVisits = VisitCardSettings.omit({ countBy: true })
export type VenueVisits = z.infer<typeof VenueVisits>

/** Она же у участника: сколько отметок и готовых подарков. */
export const WalletVisits = VenueVisits.extend({
  done: z.number().int().nonnegative(),
  gifts: z.number().int().nonnegative(),
}).strict()
export type WalletVisits = z.infer<typeof WalletVisits>

/** Снимок услуги в отметке и подарке: переименование прошлого не меняет. */
export const VisitItem = z
  .object({
    serviceId: z.uuid(),
    optionKey: z.string(),
    name: VisitText,
    minutes: z.number().int().positive().nullable(),
    label: VisitText.nullable(),
    price: z.number().int().nonnegative(),
  })
  .strict()

export type VisitItem = z.infer<typeof VisitItem>

const MINUTES: Readonly<Record<SpecialLang, string>> = { ru: 'мин', en: 'min', th: 'นาที' }

/** «60 мин», «для мужчин», «60 мин, для мужчин» — или пусто: вариант единственный и без слов. */
export const visitOptionWords = (
  option: Pick<VisitOption, 'minutes' | 'label'>,
  locale: string,
): string =>
  [
    ...(option.minutes === null ? [] : [`${option.minutes} ${MINUTES[specialLang(locale)]}`]),
    ...(option.label === null ? [] : [visitText(option.label, locale)]),
  ].join(', ')

/** «Традиционный тайский массаж, 60 мин» — одинаково на кассе, у гостя и в сообщении. */
export const visitItemWords = (
  item: Pick<VisitItem, 'name' | 'minutes' | 'label'>,
  locale: string,
): string => {
  const option = visitOptionWords(item, locale)
  const name = visitText(item.name, locale)
  return option === '' ? name : `${name}, ${option}`
}

export const VisitGiftView = z
  .object({ id: z.uuid(), item: VisitItem, issuedAt: z.iso.datetime() })
  .strict()
export type VisitGiftView = z.infer<typeof VisitGiftView>

export const VisitMarkView = z
  .object({ id: z.uuid(), item: VisitItem, at: z.iso.datetime() })
  .strict()
export type VisitMarkView = z.infer<typeof VisitMarkView>

/** Карточка гостя прямо сейчас. */
export const VisitCardState = z
  .object({
    needed: z.number().int().positive(),
    /** Сколько отметок копится. Больше `needed` бывает, если владелец снизил порог. */
    done: z.number().int().nonnegative(),
    /** Что подарят, если карточка заполнится сейчас. null — отметок нет. */
    leader: VisitItem.nullable(),
    /** Готовые подарки, от старых к новым. */
    gifts: z.array(VisitGiftView),
  })
  .strict()

export type VisitCardState = z.infer<typeof VisitCardState>

// ─── Касса ───────────────────────────────────────────────────────────────────

/**
 * `GET /pos/visit-card`. Отдельно от `GET /pos/config`: у того строгая схема, и прежние
 * сборки кассы с новым полем перестали бы открываться.
 */
export const PosVisitCard = z
  .object({
    /** null — заведение карточкой не пользуется. */
    card: VisitCardSettings.nullable(),
    /** Только то, что отмечают: включённое и идущее в карточку. */
    services: z.array(VisitService),
    /**
     * Услуги прейскуранта, которые в карточку НЕ идут: мастер видит, почему скраба нет в списке.
     * Поля нет — сервер старше кассы.
     */
    notCounted: z.array(VisitText).optional(),
  })
  .strict()

export type PosVisitCard = z.infer<typeof PosVisitCard>

export const PosVisitGuest = VisitCardState.extend({
  /** Последние отметки, новые сверху. */
  marks: z.array(
    VisitMarkView.extend({
      /** Может ли отменить именно этот сотрудник и сейчас. */
      canVoid: z.boolean(),
    }).strict(),
  ),
}).strict()

export type PosVisitGuest = z.infer<typeof PosVisitGuest>

export const VisitMarkInput = z
  .object({
    membershipId: z.uuid(),
    serviceId: z.uuid(),
    optionKey: z.string().min(1).max(24),
  })
  .strict()

export type VisitMarkInput = z.infer<typeof VisitMarkInput>

export const VisitMarkResult = z
  .object({
    guest: PosVisitGuest,
    /** Подарок, который принесла эта отметка. */
    gift: VisitGiftView.nullable(),
    /** Повтор того же нажатия: второй отметки нет. */
    replayed: z.boolean(),
  })
  .strict()

export type VisitMarkResult = z.infer<typeof VisitMarkResult>

export const VisitGiftRedeemResult = z
  .object({ guest: PosVisitGuest, item: VisitItem, replayed: z.boolean() })
  .strict()

export type VisitGiftRedeemResult = z.infer<typeof VisitGiftRedeemResult>

// ─── Гость ───────────────────────────────────────────────────────────────────

export const GuestVisitCard = VisitCardState.extend({
  /** false — новых отметок не ставят, но накопленный подарок остаётся за гостем. */
  isActive: z.boolean(),
  withPoints: z.boolean(),
  /** Что копится: чего сколько, от частого к редкому. */
  tally: z.array(z.object({ item: VisitItem, count: z.number().int().positive() }).strict()),
}).strict()

export type GuestVisitCard = z.infer<typeof GuestVisitCard>

export const GuestVisitCardResult = z.object({ card: GuestVisitCard.nullable() }).strict()
export type GuestVisitCardResult = z.infer<typeof GuestVisitCardResult>

// ─── Бэк-офис ────────────────────────────────────────────────────────────────

export const AdminVisitCard = z
  .object({ card: VisitCardSettings.nullable(), services: z.array(VisitService) })
  .strict()
export type AdminVisitCard = z.infer<typeof AdminVisitCard>

const Person = z.object({ guestId: z.uuid(), name: z.string().nullable() }).strict()

export const VisitActivity = z
  .object({
    /** Отметки за 30 дней, без отменённых. */
    marks30: z.number().int().nonnegative(),
    giftsWaiting: z.number().int().nonnegative(),
    giftsGiven: z.number().int().nonnegative(),
    /** Кто копит, ближе к подарку — выше. */
    guests: z.array(
      z
        .object({
          guest: Person,
          done: z.number().int().nonnegative(),
          giftsWaiting: z.number().int().nonnegative(),
          lastAt: z.iso.datetime(),
        })
        .strict(),
    ),
    /** Последние отметки, вместе с отменёнными. */
    marks: z.array(
      VisitMarkView.extend({
        guest: Person,
        staff: z.string().nullable(),
        voidedAt: z.iso.datetime().nullable(),
        canVoid: z.boolean(),
      }).strict(),
    ),
    gifts: z.array(
      VisitGiftView.extend({
        guest: Person,
        state: z.enum(['ISSUED', 'REDEEMED', 'VOID']),
        redeemedAt: z.iso.datetime().nullable(),
        /** Кто выдал. */
        staff: z.string().nullable(),
      }).strict(),
    ),
  })
  .strict()

export type VisitActivity = z.infer<typeof VisitActivity>

/** Файл для `pnpm setup:visit-card`: правила и прайс нового заведения. */
export const VisitPriceList = z
  .object({
    card: VisitCardSettings,
    /** Паспорт заведения; уже заполненное не трогаем. */
    profile: z
      .object({ phone: z.string().max(32), hours: z.string().max(120) })
      .partial()
      .strict()
      .default({}),
    color: BrandColor.nullable().default(null),
    services: z.array(VisitServiceInput.omit({ sortOrder: true })).min(1),
  })
  .strict()

export type VisitPriceList = z.infer<typeof VisitPriceList>
