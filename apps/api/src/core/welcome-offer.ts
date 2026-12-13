import type { WelcomeBonus, WelcomeOffer } from '@positive/contracts'

/**
 * Приветственный подарок, который стоит обещать гостю: включён и не нулевой.
 * Одно правило для превью приглашения (docs/02, 2.5) и списка заведений (2.4).
 */
export const welcomeOffer = (bonus: WelcomeBonus): WelcomeOffer | null =>
  bonus.enabled && bonus.amount > 0 ? { amount: bonus.amount, trigger: bonus.trigger } : null
