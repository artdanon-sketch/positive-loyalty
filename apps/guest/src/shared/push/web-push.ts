import { PushSubscribed } from '@positive/contracts'

import type { SessionContextValue } from '../session/session-context'
import { insideTelegram } from '../telegram/mini-app'

import { subscriptionBody } from './push-support'

/**
 * Чья подписка у этого браузера. docs/02, раздел 2.10.
 *
 * Подписка живёт в браузере, а не во входе: вышел один гость, вошёл другой — она та же.
 * Поэтому при выходе её снимаем, а при входе закрепляем за вошедшим — как телефон с APK
 * (native-push.ts).
 */

type AuthPost = SessionContextValue['authPost']

const RELEASE_TIMEOUT_MS = 2_000

export const webPushSupported = (): boolean =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window &&
  !insideTelegram()

/** Подписка, если она есть. `ready` здесь нельзя: без служебного потока он не ответит никогда. */
const currentSubscription = async (): Promise<PushSubscription | null> => {
  if (!webPushSupported()) {
    return null
  }
  const registration = await navigator.serviceWorker.getRegistration()
  return (await registration?.pushManager.getSubscription()) ?? null
}

/** Гость вошёл: браузер, подписанный прежним гостем, теперь его. */
export async function claimWebPush(authPost: AuthPost): Promise<void> {
  const subscription = await currentSubscription()
  const body = subscription === null ? null : subscriptionBody(subscription)
  if (body !== null) {
    await authPost('/guest/push/subscribe', body, PushSubscribed)
  }
}

/**
 * Гость выходит. Снимаем и на сервере, и в самом браузере: сети нет — хватит второго,
 * служба доставки такую подписку больше не примет. Выход дольше двух секунд не держим.
 */
export async function releaseWebPush(authPost: AuthPost): Promise<void> {
  const release = async (): Promise<void> => {
    const subscription = await currentSubscription()
    if (subscription !== null) {
      await Promise.allSettled([
        authPost('/guest/push/unsubscribe', { endpoint: subscription.endpoint }, PushSubscribed),
        subscription.unsubscribe(),
      ])
    }
  }
  await Promise.race([
    release().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, RELEASE_TIMEOUT_MS)),
  ])
}
