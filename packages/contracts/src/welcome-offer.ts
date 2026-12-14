import { z } from 'zod'

/**
 * Приветственные баллы: когда дарятся и что гостю обещают при вступлении.
 *
 * Отдельным модулем: настройка (`WelcomeBonus`, tenant.ts) и два ответа гостю —
 * превью приглашения (referral.ts) и список заведений (venue-directory.ts) — иначе
 * замкнули бы импорты по кругу (tenant.ts уже импортирует referral.ts).
 */
export const WelcomeTrigger = z.enum(['ON_JOIN', 'ON_FIRST_PURCHASE'])
export type WelcomeTrigger = z.infer<typeof WelcomeTrigger>

export const WelcomeOffer = z
  .object({
    amount: z.number().int().positive(),
    trigger: WelcomeTrigger,
  })
  .strict()

export type WelcomeOffer = z.infer<typeof WelcomeOffer>
