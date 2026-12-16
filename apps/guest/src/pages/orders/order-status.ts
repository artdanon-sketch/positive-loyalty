import type { GuestOrderView } from '@positive/contracts'
import { GuestOrderStatus } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'

/** Как показать статус заказа. Незнакомый (сервер новее приложения) — нейтрально. */

const LABEL: Readonly<Record<GuestOrderStatus, TranslationKey>> = {
  NEW: 'orders.status.NEW',
  READ: 'orders.status.READ',
  PICK_PAY: 'orders.status.PICK_PAY',
  AWAIT_PAY: 'orders.status.AWAIT_PAY',
  CONFIRMED: 'orders.status.CONFIRMED',
  COOKING: 'orders.status.COOKING',
  COURIER: 'orders.status.COURIER',
  DONE: 'orders.status.DONE',
  CANCELLED: 'orders.status.CANCELLED',
}

export const statusLabel = (status: string): TranslationKey => {
  const known = GuestOrderStatus.safeParse(status)
  return known.success ? LABEL[known.data] : 'orders.status.other'
}

const FINISHED: ReadonlySet<string> = new Set(['DONE', 'CANCELLED'])

/**
 * Заказ в работе. Старше двух суток — уже нет, чем бы он ни кончился: сайт мог не
 * прислать последний статус, и забытый заказ висел бы «в работе» вечно. Предзаказ
 * считаем от его срока, а не от дня оформления.
 */
const STALE_MS = 48 * 60 * 60 * 1000
export const isActiveOrder = (order: GuestOrderView): boolean =>
  !FINISHED.has(order.status) &&
  Date.now() - new Date(order.dueAt ?? order.placedAt).getTime() < STALE_MS

/** Сколько из четырёх шагов пройдено: отправлен → принят → готовится → в пути. */
const STEP: Readonly<Record<string, number>> = {
  NEW: 1,
  READ: 1,
  PICK_PAY: 2,
  AWAIT_PAY: 2,
  CONFIRMED: 2,
  COOKING: 3,
  COURIER: 4,
}
export const ORDER_STEPS = 4
export const orderStep = (status: string): number => STEP[status] ?? 1

/** Что гостю сделать с заказом — подпись главной кнопки карточки. */
export const actionLabel = (order: GuestOrderView): TranslationKey => {
  if (order.needsReply) {
    return 'orders.reply'
  }
  if (order.status === 'PICK_PAY') {
    return 'orders.pay'
  }
  return order.status === 'AWAIT_PAY' && !order.paid ? 'orders.payNow' : 'orders.open'
}

/** Гость должен что-то сделать сам — кнопка заметная. */
export const needsGuest = (order: GuestOrderView): boolean =>
  isActiveOrder(order) && actionLabel(order) !== 'orders.open'
