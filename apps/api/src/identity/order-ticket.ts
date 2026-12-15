import { randomBytes } from 'node:crypto'

import { ORDER_TICKET_FRAGMENT } from '@positive/contracts'

/**
 * Билет «Заказать» из приложения. docs/02, раздел 5.6.11.
 * 32 случайных байта base64url; в базе — только `hashSecret` от него.
 */
export const newOrderTicket = (): string => randomBytes(32).toString('base64url')

/**
 * Адрес сайта с билетом во фрагменте. Прежний фрагмент адреса заменяется:
 * адрес «Заказать» — главная или страница меню, якорь в нём не нужен.
 */
export const withOrderTicket = (url: string, ticket: string): string => {
  const target = new URL(url)
  target.hash = `${ORDER_TICKET_FRAGMENT}=${ticket}`
  return target.toString()
}
