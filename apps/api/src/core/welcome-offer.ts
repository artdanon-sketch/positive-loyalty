import type { WelcomeBonus, WelcomeOffer } from '@positive/contracts'

/**
 * Приветственный подарок, который стоит обещать гостю: включён и не нулевой.
 * Одно правило для превью приглашения (docs/02, 2.5) и списка заведений (2.4).
 */
export const welcomeOffer = (bonus: WelcomeBonus): WelcomeOffer | null =>
  bonus.enabled && bonus.amount > 0 ? { amount: bonus.amount, trigger: bonus.trigger } : null

/**
 * Приветственные, которые гостю ещё положены по участию: заведение их обещает, а
 * визитов не было и гость не в группе сравнения (docs/01, раздел 4.2). Без журнала —
 * чистое правило. Касса (`MembershipRulesService.welcomeDue`) сверх него сверяет журнал
 * перед выдачей; карта гостя («฿50 начислим после первой покупки») обходится им одним.
 */
export const welcomeAwaiting = (
  bonus: WelcomeBonus,
  membership: { readonly visitsTotal: number; readonly isControlGroup: boolean },
): WelcomeOffer | null =>
  membership.isControlGroup || membership.visitsTotal > 0 ? null : welcomeOffer(bonus)
