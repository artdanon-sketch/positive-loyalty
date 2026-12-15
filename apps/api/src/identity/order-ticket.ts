import { randomBytes } from 'node:crypto'

import { ORDER_TICKET_FRAGMENT } from '@positive/contracts'

/**
 * Билет «Заказать» из приложения. docs/02, раздел 5.6.11.
 * 32 случайных байта base64url; в базе — только `hashSecret` от него.
 */
export const newOrderTicket = (): string => randomBytes(32).toString('base64url')

/**
 * Адрес сайта с билетом во фрагменте. Прежний фрагмент адреса сохраняется, билет
 * дописывается через `&` (`#dish=12&lt=…`): сайт делит фрагмент по `&`, забирает
 * `lt=` и возвращает остальное в адрес.
 */
export const withOrderTicket = (url: string, ticket: string): string => {
  const target = new URL(url)
  const kept = target.hash.replace(/^#/, '')
  target.hash = `${kept === '' ? '' : `${kept}&`}${ORDER_TICKET_FRAGMENT}=${ticket}`
  return target.toString()
}
