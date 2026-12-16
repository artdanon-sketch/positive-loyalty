import { z } from 'zod'

import { HUMAN_CODE_LENGTH, HumanCode } from './code.js'
import { WelcomeOffer } from './welcome-offer.js'

/**
 * Приглашения друзей. docs/02, разделы 2.5 и 5.6.2 · docs/11, У6 · docs/05, раздел 6.2.
 *
 * ДВЕ НАГРАДЫ, ОБЕ ДОЗРЕВАЮТ ПОКУПКОЙ:
 *
 * - разовая (`reward`) — пригласившему, когда друг впервые купил, а не когда
 *   вступил: ферма аккаунтов, которая только регистрируется, ничего не получает;
 * - процент с покупок (`levels`) — с каждой покупки друга, до трёх кругов вглубь:
 *   пригласившему, его пригласившему и следующему. Как у UDS.
 *
 * ТРИ УРОВНЯ — РЕШЕНИЕ ВЛАДЕЛЬЦА 08.10.2026, вопреки первоначальному «не повторяем,
 * это MLM» (docs/05, раздел 6.2). Поэтому по умолчанию проценты нулевые: заведение
 * включает их само, видя, что делает. Отменённый чек забирает проценты обратно.
 */

/** Потолок награды: 10 000 ฿ за одного друга — опечатка, а не щедрость. */
export const REFERRAL_REWARD_MAX = 1_000_000

/** Потолок наград на одного гостя. Сотня друзей в одном заведении — уже не друзья. */
export const REFERRAL_LIMIT_MAX = 100

/** Сколько кругов вглубь платит процент с покупок: друг, друг друга, третий круг. */
export const REFERRAL_LEVELS = 3

/** Потолок процента на одном круге. Больше — заведение раздаёт выручку, а не баллы. */
export const REFERRAL_LEVEL_PCT_MAX = 20

/** Проценты с покупок по кругам — первый, второй, третий. */
export const ReferralLevels = z
  .array(z.number().min(0).max(REFERRAL_LEVEL_PCT_MAX))
  .length(REFERRAL_LEVELS)

export type ReferralLevels = z.infer<typeof ReferralLevels>

/** Проценты выключены: так у заведения, которое их не включало. */
export const NO_REFERRAL_LEVELS: ReferralLevels = [0, 0, 0]

/** Восемь знаков: код диктуют и набирают руками, а перебирать его бессмысленно. */
export const REFERRAL_CODE_LENGTH = HUMAN_CODE_LENGTH

/**
 * Код приглашения. Алфавит без 0, O, 1, I и L — тот же, что у промокодов.
 * Регистр не важен: «7kq2mx4p», набранный с телефона, — тот же код.
 */
export const ReferralCode = HumanCode

/** Настройки приглашений, как их сохраняет владелец. */
export const ReferralSettings = z
  .object({
    enabled: z.boolean(),
    /** Баллы пригласившему за друга, в минорных единицах. */
    reward: z.number().int().nonnegative().max(REFERRAL_REWARD_MAX),
    /** Сколько разовых наград может получить один гость. На проценты не влияет. */
    limit: z.number().int().min(1).max(REFERRAL_LIMIT_MAX),
    /**
     * Процент с каждой покупки друга по кругам. НЕОБЯЗАТЕЛЬНОЕ ПОЛЕ: клиент, который
     * о процентах не знает, сохраняет остальное и включённые проценты не сбрасывает.
     */
    levels: ReferralLevels.optional(),
  })
  .strict()
  .refine(
    (settings) =>
      !settings.enabled ||
      settings.reward > 0 ||
      (settings.levels ?? NO_REFERRAL_LEVELS).some((pct) => pct > 0),
    {
      error: 'Включённые приглашения должны что-то давать: разовую награду или процент',
      path: ['reward'],
    },
  )

export type ReferralSettings = z.infer<typeof ReferralSettings>

/** «Пригласить друга» в приложении гостя — по одному заведению. */
export const GuestReferral = z
  .object({
    tenantId: z.uuid(),
    brandName: z.string(),
    /**
     * Приглашать можно: программа включена и гостю положены баллы. false — кода
     * нет, и экран не показывает ссылку, которая ничего не принесёт.
     */
    enabled: z.boolean(),
    code: z.string().nullable(),
    /** Разовые баллы за друга, в минорных единицах. 0 — разовой награды нет. */
    reward: z.number().int().nonnegative(),
    limit: z.number().int().nonnegative(),
    /** Процент с покупок друзей по кругам. Нули — процентов нет. */
    levels: ReferralLevels,
    /** Сколько друзей пришло по ссылке. */
    invited: z.number().int().nonnegative(),
    /** За скольких уже получена разовая награда. */
    rewarded: z.number().int().nonnegative(),
  })
  .strict()

export type GuestReferral = z.infer<typeof GuestReferral>

/**
 * То же с итогом «заработано на друзьях» — `?detail=1` (круг 3, В1).
 *
 * Отдельной схемой, а не новым полем GuestReferral: ответ строгий, и сборка карты,
 * уже лежащая в приложении на телефоне, упала бы на незнакомом поле.
 */
export const GuestReferralDetail = z
  .object({
    ...GuestReferral.shape,
    /**
     * Всё, что пришло за друзей, в минорных единицах: разовые награды и проценты
     * с их покупок, за вычетом отменённого. Сумма журнала, а не счётчик наград:
     * «наград: 1 из 10» молчал про проценты, и гость складывал историю сам.
     */
    earned: z.number().int(),
  })
  .strict()

export type GuestReferralDetail = z.infer<typeof GuestReferralDetail>

/**
 * Что видит друг по ссылке ДО входа (круг 3, В1): куда зовут, кто и что он получит.
 * Публичный ответ — поэтому имя пригласившего сокращено («Somchai K.»), телефона нет.
 */
export const InvitePreview = z
  .object({
    tenantId: z.uuid(),
    brandName: z.string(),
    /** Имя пригласившего сокращённо; null — не представился или ссылка источника. */
    inviterName: z.string().nullable(),
    /** Приветственный подарок новому гостю; null — заведение его не дарит. */
    welcome: WelcomeOffer.nullable(),
  })
  .strict()

export type InvitePreview = z.infer<typeof InvitePreview>

export const AcceptReferralInput = z
  .object({
    code: ReferralCode,
  })
  .strict()

export type AcceptReferralInput = z.infer<typeof AcceptReferralInput>

export const AcceptReferralResult = z
  .object({
    tenantId: z.uuid(),
    brandName: z.string(),
    /** false — гость уже был гостем заведения: приглашение ничего не меняет. */
    joined: z.boolean(),
  })
  .strict()

export type AcceptReferralResult = z.infer<typeof AcceptReferralResult>

/** Приглашения в карточке гостя в бэк-офисе. */
export const AdminGuestReferral = z
  .object({
    /** Кто привёл этого гостя. null — пришёл сам. */
    invitedBy: z
      .object({
        guestId: z.uuid(),
        displayName: z.string().nullable(),
      })
      .strict()
      .nullable(),
    /** Сколько друзей пришло по его ссылке. */
    invited: z.number().int().nonnegative(),
    /** За скольких он получил разовую награду. */
    rewarded: z.number().int().nonnegative(),
  })
  .strict()

export type AdminGuestReferral = z.infer<typeof AdminGuestReferral>

/*
 * ─── НАГРАДА ДЕНЬГАМИ И «СКОЛЬКО ЗАРАБОТАЛ» ────────────────────────────────
 *
 * Владелец 07.12.2026: тот, кто привёл гостя, «должен увидеть, сколько он
 * заработал», а награду получает «либо в реальных деньгах, либо в кэшбэке, либо
 * в баллах» — «в зависимости кому что я выберу». Способ — у каждого гостя свой,
 * по умолчанию баллы. Деньги копятся к выплате и гасятся отметкой «Выплачено».
 *
 * ОТДЕЛЬНЫЕ МАРШРУТЫ, А НЕ НОВЫЕ ПОЛЯ В GuestReferral И AdminGuestReferral: обе
 * схемы `.strict()`, и приложение гостя, собранное до этого релиза, отбросило бы
 * ответ с незнакомым полем целиком. docs/02, раздел 5.6.9.
 */

/** Чем гость получает награду за друзей. */
export const ReferralRewardMode = z.enum(['POINTS', 'CASH'])

export type ReferralRewardMode = z.infer<typeof ReferralRewardMode>

/** Сколько друзей отдаём списком: дальше — только общим числом. */
export const REFERRAL_FRIENDS_LIST_MAX = 50

/** Друг в «Мои друзья». Имя — сокращённое, телефона нет: это чужой гость. */
export const GuestReferralFriend = z
  .object({
    /** «Анна К.» — первое слово и инициал второго. null — имени гость не указал. */
    name: z.string().nullable(),
    /** Покупок у друга в заведении. 0 — пришёл, но ещё не покупал. */
    purchases: z.number().int().nonnegative(),
    /** Сколько принёс этот друг, в минорных единицах (баллы или деньги). */
    earned: z.number().int(),
    joinedAt: z.iso.datetime(),
  })
  .strict()

export type GuestReferralFriend = z.infer<typeof GuestReferralFriend>

/** «Заработано на друзьях» в приложении гостя — по одному заведению. */
export const GuestReferralEarnings = z
  .object({
    tenantId: z.uuid(),
    mode: ReferralRewardMode,
    /** Всего заработано за друзей — баллы и деньги вместе, без отменённого. Минорные единицы. */
    earned: z.number().int(),
    /** Из них за последние 30 дней. */
    earnedRecent: z.number().int(),
    /** Деньги, которые заведение ещё не выплатило. Отмена чека после выплаты уводит в минус. */
    toPay: z.number().int(),
    /** Уже выплачено деньгами. */
    paidOut: z.number().int().nonnegative(),
    /** Сколько друзей всего пришло по ссылке — список ниже обрезан до REFERRAL_FRIENDS_LIST_MAX. */
    friendsTotal: z.number().int().nonnegative(),
    friends: z.array(GuestReferralFriend).max(REFERRAL_FRIENDS_LIST_MAX),
  })
  .strict()

export type GuestReferralEarnings = z.infer<typeof GuestReferralEarnings>

/** Строка истории денег за друзей в бэк-офисе. */
export const AdminReferralCashEntry = z
  .object({
    id: z.uuid(),
    type: z.enum(['EARN', 'REVERSAL', 'PAYOUT']),
    amount: z.number().int(),
    comment: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict()

export type AdminReferralCashEntry = z.infer<typeof AdminReferralCashEntry>

/** Сколько последних строк истории отдаёт карточка. */
export const REFERRAL_CASH_HISTORY_MAX = 20

/** Награда за друзей в карточке гостя: способ, к выплате, история. */
export const AdminReferralCash = z
  .object({
    mode: ReferralRewardMode,
    /** Всего заработано за друзей — баллы и деньги вместе. */
    earned: z.number().int(),
    toPay: z.number().int(),
    paidOut: z.number().int().nonnegative(),
    history: z.array(AdminReferralCashEntry).max(REFERRAL_CASH_HISTORY_MAX),
  })
  .strict()

export type AdminReferralCash = z.infer<typeof AdminReferralCash>

export const SetReferralModeInput = z.object({ mode: ReferralRewardMode }).strict()

export type SetReferralModeInput = z.infer<typeof SetReferralModeInput>

/** Потолок одной выплаты: ฿100 000 — опечатка, а не выплата за друзей. */
export const REFERRAL_PAYOUT_MAX = 10_000_000

export const ReferralPayoutInput = z
  .object({
    /** Сколько выплатили, минорные единицы. Не больше, чем к выплате. */
    amount: z.number().int().positive().max(REFERRAL_PAYOUT_MAX),
    /** Как выплатили: «наличными», «переводом». Без этого через месяц строку не объяснить. */
    comment: z.string().trim().min(1).max(200),
  })
  .strict()

export type ReferralPayoutInput = z.infer<typeof ReferralPayoutInput>

export const ReferralPayoutResult = z
  .object({
    entryId: z.uuid(),
    amount: z.number().int(),
    toPay: z.number().int(),
    replayed: z.boolean(),
  })
  .strict()

export type ReferralPayoutResult = z.infer<typeof ReferralPayoutResult>
