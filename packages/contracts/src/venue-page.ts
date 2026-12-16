import { z } from 'zod'

import { VenueVertical } from './partnership.js'
import { ReferralRewardMode } from './referral.js'
import { VenueBrand } from './tenant-brand.js'
import { ProgramMode } from './tenant.js'
import { WelcomeOffer } from './welcome-offer.js'

/**
 * Страница заведения глазами его гостя: вывеска, рейтинг, ставки и лестница статусов.
 * docs/02, раздел 2.16 · макеты 3 и 4, утверждены владельцем 16.12.2026.
 *
 * ОТДЕЛЬНЫЙ ОТВЕТ, А НЕ ПОЛЯ КОШЕЛЬКА. Кошелёк читают все сборки на телефонах, и его схема
 * строгая: каждое новое поле требовало бы ещё одного `?detail=`. Эти схемы без `.strict()`
 * намеренно — дальше поля можно добавлять, никого не ломая.
 */
export const VenueTier = z.object({
  name: z.string(),
  /** Процент возврата баллами или, в режиме DISCOUNT, скидки. */
  earnRate: z.number(),
  /** Какую долю чека можно оплатить баллами. */
  redeemRate: z.number(),
  /** Условия — «любое из»; все null — статус с первого дня. Сумма в минорных единицах. */
  spentOver: z.number().int().nullable(),
  visitsOver: z.number().int().nullable(),
  friendsOver: z.number().int().nullable(),
  state: z.enum(['DONE', 'CURRENT', 'NEXT', 'AHEAD']),
})

export type VenueTier = z.infer<typeof VenueTier>

export const VenuePage = z.object({
  tenantId: z.uuid(),
  brand: VenueBrand,
  vertical: VenueVertical,
  address: z.string().nullable(),
  mode: ProgramMode,
  /** Ставки гостя сейчас — по его статусу, как посчитает касса. */
  earnRate: z.number(),
  redeemRate: z.number(),
  /** null — отзывов нет: строки рейтинга на странице тоже нет. */
  rating: z.object({ average: z.number(), count: z.number().int().positive() }).nullable(),
  /** Баллами или деньгами заведение награждает этого гостя за друзей. */
  friendReward: ReferralRewardMode,
  /** Что получит приглашённый; null — заведение новичкам не дарит. */
  welcome: WelcomeOffer.nullable(),
  /** Доля пути до следующего статуса, 0…1; null — выше некуда или статус назначен вручную. */
  progress: z.number().min(0).max(1).nullable(),
  /** Лестница снизу вверх без скрытых статусов; пустая — статусов нет или гость в контрольной
   * группе: её проценты ему не начисляются. */
  tiers: z.array(VenueTier),
})

export type VenuePage = z.infer<typeof VenuePage>

/** «Друзья» по одному заведению: выгода обоих и сколько принёс каждый круг. Раздел 2.5. */
export const VenueFriends = z.object({
  tenantId: z.uuid(),
  /** Баллами или деньгами заведение награждает этого гостя. */
  mode: ReferralRewardMode,
  /** Разовая награда гостю за друга; 0 — только процент. */
  reward: z.number().int().nonnegative(),
  /** Что получит друг; null — заведение новичкам не дарит. */
  welcome: WelcomeOffer.nullable(),
  /** Сколько друзей пришло по ссылке и у скольких уже есть покупка. Только свой круг. */
  invited: z.number().int().nonnegative(),
  came: z.number().int().nonnegative(),
  /** Разовую награду дают за стольких друзей, не больше; процент не ограничен. */
  rewardLimit: z.number().int().nonnegative(),
  /** Круги с настроенным процентом, ближний первым. Баллы и деньги вместе, без отменённого. */
  circles: z.array(
    z.object({
      level: z.number().int().positive(),
      pct: z.number(),
      friends: z.number().int(),
      earned: z.number().int(),
    }),
  ),
  /** Разовые награды за друзей — не процент, в круги не входят. */
  rewards: z.number().int(),
  /** Всего за друзей: круги и разовые награды. */
  earned: z.number().int(),
})

export type VenueFriends = z.infer<typeof VenueFriends>
